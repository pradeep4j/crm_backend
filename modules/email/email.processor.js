import { ProcessedEmail } from "../../models/emailProcess.model.js";
import { Message } from "../../models/emailProcess.model.js";
import { findOrCreateFanProfile } from "../../services/leads.service.js";

export async function processEmails(emails, organizerId) {
  for (const email of emails) {
    try {
      // 🧪 Only process test emails
      if (!email.subject?.toLowerCase().startsWith("lead_test")) {
        continue;
      }

      console.log("New Lead!");

      // 🚫 Skip if no sender
      if (!email.from) continue;

      const normalizedEmail = email.from.toLowerCase().trim();

      // 🔁 Deduplication
      const exists = await ProcessedEmail.findOne({
        messageId: email.messageId
      });
      if (exists) continue;

      // 👤 Create / Find FanProfile
      const fan = await findOrCreateFanProfile({
        organizerId,
        email: normalizedEmail
      });

      if (!fan) continue;

      // 📝 Store message
      await Message.create({
        lead_id: fan._id,
        channel: "email",
        subject: email.subject,
        message_text: email.text,
        raw_text: email.text
      });

      // ✅ Mark processed
      await ProcessedEmail.create({
        messageId: email.messageId
      });

    } catch (err) {
      console.error("Error processing email:", err);
    }
  }
}