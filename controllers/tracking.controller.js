import { EmailJob } from '../models/Campaigns/emailJob.model.js';

// ---------------------------------------------------------------------------
// GET /track/open/:jobId
// Called by the invisible 1×1 pixel in the email body.
// Must respond instantly with a 1×1 GIF — do the DB update in the background.
// ---------------------------------------------------------------------------
export async function trackOpen(req, res) {
  // Respond immediately so the email client isn't kept waiting
  const PIXEL = Buffer.from(
    'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
    'base64'
  );
  res.set('Content-Type', 'image/gif');
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.end(PIXEL);

  // Fire-and-forget tracking update
  setImmediate(async () => {
    try {
      const job = await EmailJob.findById(req.params.jobId);
      if (job) await job.recordOpen();
    } catch (e) {
      console.error('[trackOpen] error:', e.message);
    }
  });
}


// ---------------------------------------------------------------------------
// GET /track/click/:jobId/:linkId?redirect=<encodedUrl>
// Records the click then redirects the user to the original URL.
// ---------------------------------------------------------------------------
export async function trackClick(req, res) {
  const { jobId, linkId } = req.params;
  const redirectUrl       = req.query.redirect;

  // Redirect immediately — record async
  if (redirectUrl) {
    res.redirect(302, decodeURIComponent(redirectUrl));
  } else {
    res.status(400).json({ message: 'Missing redirect URL' });
  }

  setImmediate(async () => {
    try {
      const job = await EmailJob.findById(jobId);
      if (!job) return;

      await job.recordClick({
        linkId,
        ip:        req.ip,
        userAgent: req.headers['user-agent'] ?? null,
        country:   req.headers['cf-ipcountry'] ?? null // works if behind Cloudflare
      });
    } catch (e) {
      console.error('[trackClick] error:', e.message);
    }
  });
}