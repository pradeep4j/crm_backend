import {
  SESv2Client,
  SendEmailCommand
} from '@aws-sdk/client-sesv2';
import { EmailJob } from '../../models/Campaigns/emailJob.model.js';
import { Campaign } from '../../models/Campaigns/campaign.model.js';

// SES is already configured — client picks up credentials from environment
// (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION)
const ses = new SESv2Client({ region: process.env.AWS_REGION || 'us-east-1' });

const TRACKING_BASE_URL = process.env.TRACKING_BASE_URL || 'https://yourdomain.com';


// ---------------------------------------------------------------------------
// Rewrite links in HTML for click tracking
// Each <a href="..."> becomes /track/click/:jobId/:linkId?redirect=<url>
// ---------------------------------------------------------------------------
export function rewriteLinksForTracking(html, jobId, declaredLinks) {
  // declaredLinks: Array<{ linkId, originalUrl }> — defined at campaign level
  // This rewrites only the URLs that match declared links.
  // Anything not declared (e.g. unsubscribe footer) is left untouched unless
  // it was also declared in the links array.
  let result = html;
  for (const { linkId, originalUrl } of declaredLinks) {
    const encoded     = encodeURIComponent(originalUrl);
    const trackingUrl = `${TRACKING_BASE_URL}/track/click/${jobId}/${linkId}?redirect=${encoded}`;
    // Replace href="<originalUrl>" globally in the HTML
    result = result.replaceAll(
      `href="${originalUrl}"`,
      `href="${trackingUrl}"`
    );
  }
  return result;
}


// ---------------------------------------------------------------------------
// Inject open-tracking pixel
// ---------------------------------------------------------------------------
export function injectOpenPixel(html, jobId) {
  const pixelUrl   = `${TRACKING_BASE_URL}/track/open/${jobId}`;
  const pixelTag   = `<img src="${pixelUrl}" width="1" height="1" style="display:none" alt="" />`;
  // Inject just before </body>
  return html.includes('</body>')
    ? html.replace('</body>', `${pixelTag}</body>`)
    : html + pixelTag;
}


// ---------------------------------------------------------------------------
// Send a single email via SES
// Returns the SES MessageId on success.
// ---------------------------------------------------------------------------
export async function sendEmail({ to, fromName, fromEmail, replyTo, subject, html }) {
  const command = new SendEmailCommand({
    Destination: { ToAddresses: [to] },
    FromEmailAddress: `${fromName} <${fromEmail}>`,
    ReplyToAddresses: replyTo ? [replyTo] : undefined,
    Content: {
      Simple: {
        Subject: { Data: subject, Charset: 'UTF-8' },
        Body:    { Html: { Data: html, Charset: 'UTF-8' } }
      }
    },
    // ConfigurationSetName ties into SNS for bounce/complaint notifications
    ConfigurationSetName: process.env.SES_CONFIGURATION_SET
  });

  const response = await ses.send(command);
  return response.MessageId;
}


// ---------------------------------------------------------------------------
// SNS Webhook handler — processes bounce / complaint / delivery notifications
// Route: POST /webhooks/ses
// ---------------------------------------------------------------------------
export async function handleSNSNotification(rawBody) {
  let envelope;
  try {
    envelope = JSON.parse(rawBody);
  } catch {
    return { handled: false, reason: 'invalid JSON' };
  }

  // SNS subscription confirmation — respond to it automatically
  if (envelope.Type === 'SubscriptionConfirmation') {
    const { default: fetch } = await import('node-fetch');
    await fetch(envelope.SubscribeURL);
    return { handled: true, type: 'subscription_confirmed' };
  }

  if (envelope.Type !== 'Notification') {
    return { handled: false, reason: 'unrecognised SNS type' };
  }

  let notification;
  try {
    notification = JSON.parse(envelope.Message);
  } catch {
    return { handled: false, reason: 'invalid notification message' };
  }

  const sesMessageId = notification.mail?.messageId;
  if (!sesMessageId) return { handled: false, reason: 'no messageId' };

  const job = await EmailJob.findOne({ sesMessageId });
  if (!job) return { handled: false, reason: 'job not found' };

  const notifType = notification.notificationType; // 'Bounce' | 'Complaint' | 'Delivery'

  if (notifType === 'Bounce') {
    const bounceType = notification.bounce?.bounceType; // 'Permanent' | 'Transient'
    job.status = 'bounced';
    job.failureReason = `SES bounce: ${bounceType} — ${notification.bounce?.bouncedRecipients?.[0]?.diagnosticCode || 'unknown'}`;
    await job.save();
    await Campaign.updateOne(
      { _id: job.campaignId },
      { $inc: { 'stats.bounced': 1, 'stats.sent': -1 } }
    );
  }

  if (notifType === 'Complaint') {
    // Treat complaints as soft bounces and flag for suppression
    job.status = 'bounced';
    job.failureReason = 'SES complaint';
    await job.save();
    await Campaign.updateOne(
      { _id: job.campaignId },
      { $inc: { 'stats.bounced': 1, 'stats.sent': -1 } }
    );
  }

  if (notifType === 'Delivery') {
    // SES confirmed delivery — status was already 'sent', nothing to change
    // Useful for logging/debugging if needed
  }

  return { handled: true, notifType, jobId: job._id };
}