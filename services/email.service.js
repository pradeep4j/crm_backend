import nodemailer from 'nodemailer';

// Create transporter 
const createTransporter = () => {
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: process.env.SMTP_PORT,
    secure: process.env.SMTP_SECURE === 'true',
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS
    },
    tls: {
      rejectUnauthorized: false
    }
  });
};

// Email templates
const templates = {
  otp: (data) => ({
    subject: 'Your Tixmojo Login Code',
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <div style="background: linear-gradient(135deg, #8B5CF6 0%, #EC4899 100%); padding: 30px; text-align: center;">
          <h1 style="color: white; margin: 0;">Login Code</h1>
        </div>
        <div style="padding: 30px; background: #f9fafb;">
          <p>Your login code is:</p>
          <div style="background: white; border: 2px solid #8B5CF6; border-radius: 8px; padding: 20px; text-align: center; margin: 20px 0;">
            <h1 style="color: #8B5CF6; margin: 0; font-size: 36px; letter-spacing: 8px;">${data.otp}</h1>
          </div>
          <p>This code will expire in ${data.expiresIn}.</p>
          <p style="color: #6B7280; font-size: 14px;">If you didn't request this code, please ignore this email.</p>
        </div>
      </div>
    `
  }),

  passwordReset: (data) => ({
    subject: 'Reset Your Password',
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <div style="background: linear-gradient(135deg, #8B5CF6 0%, #EC4899 100%); padding: 30px; text-align: center;">
          <h1 style="color: white; margin: 0;">Password Reset</h1>
        </div>
        <div style="padding: 30px; background: #f9fafb;">
          <h2>Hi ${data.name},</h2>
          <p>We received a request to reset your password. Click the button below to create a new password:</p>
          <div style="text-align: center; margin: 30px 0;">
            <a href="${data.resetUrl}" style="background: #8B5CF6; color: white; padding: 12px 30px; text-decoration: none; border-radius: 6px; display: inline-block;">Reset Password</a>
          </div>
          <p>Or copy and paste this link into your browser:</p>
          <p style="color: #6B7280; word-break: break-all;">${data.resetUrl}</p>
          <p>This link will expire in ${data.expiresIn}.</p>
          <p style="color: #6B7280; font-size: 14px;">If you didn't request a password reset, please ignore this email.</p>
        </div>
      </div>
    `
  }),

  passwordChanged: (data) => ({
    subject: 'Password Changed Successfully',
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <div style="background: linear-gradient(135deg, #8B5CF6 0%, #EC4899 100%); padding: 30px; text-align: center;">
          <h1 style="color: white; margin: 0;">Password Changed</h1>
        </div>
        <div style="padding: 30px; background: #f9fafb;">
          <h2>Hi ${data.name},</h2>
          <p>Your password has been changed successfully.</p>
          <p>If you didn't make this change, please contact our support team immediately.</p>
          <div style="background: #FEF2F2; border: 1px solid #FCA5A5; border-radius: 6px; padding: 15px; margin: 20px 0;">
            <p style="color: #DC2626; margin: 0;"><strong>Security Tip:</strong> Never share your password with anyone.</p>
          </div>
        </div>
      </div>
    `
  })
};

// Send email function
export const sendEmail = async ({ to, subject, template, data, html, text, attachments }) => {
  try {
    const transporter = createTransporter();

    // Get template if specified
    let emailContent = {};
    if (template && templates[template]) {
      emailContent = templates[template](data);
    } else {
      emailContent = { subject, html, text };
    }

    // Send email
    const info = await transporter.sendMail({
      from: `Tixmojo <${process.env.EMAIL_FROM}>`,
      to,
      subject: emailContent.subject || subject,
      html: emailContent.html || html,
      text: emailContent.text || text,
      attachments
    });

    console.log('Email sent:', info.messageId);
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error('Email send error:', error);
    throw new Error(`Failed to send email: ${error.message}`);
  }
};

// Send bulk emails
export const sendBulkEmails = async (emails) => {
  const results = [];

  for (const email of emails) {
    try {
      const result = await sendEmail(email);
      results.push({ ...email, ...result });
    } catch (error) {
      results.push({ ...email, success: false, error: error.message });
    }
  }

  return results;
};

// Verify email configuration
export const verifyEmailConfig = async () => {
  try {
    const transporter = createTransporter();
    await transporter.verify();
    return { success: true, message: 'Email configuration is valid' };
  } catch (error) {
    return { success: false, error: error.message };
  }
};