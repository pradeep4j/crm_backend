import { FanProfile } from "../../models/fanProfile.js";
import { parseCommand, sendTextMessage } from "../../services/whatsapp.services.js";

export const verifyWebhook = (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode === "subscribe" && token === process.env.WHATSAPP_VERIFY_TOKEN) {
    console.log("WhatsApp webhook verified");
    return res.status(200).send(challenge);
  }

  return res.sendStatus(403);
};

export const handleWebhook = async (req, res) => {
  try {
    const body = req.body;

    if (!body.entry) {
      return res.sendStatus(404);
    }

    for (const entry of body.entry) {
      for (const change of entry.changes) {

        if (change.field !== "messages") continue;

        const value = change.value;

        if (!value.messages) continue;

        for (const message of value.messages) {

          const phone = message.from;
          const text = message.text?.body;

          console.log("Incoming WhatsApp message:", phone, text);

          // 🔑 You must determine organizerId from your event / QR system
          const organizationId = "69c526aacce574ac7bd9d167";
          let fan = await FanProfile.findOne({
            organizationId,
            phone
          });

          const isFirstInteraction = !fan;

          if (!fan) {
            fan = await FanProfile.create({
              organizationId,
              phone,
              phones: [phone],
              source: "manual",
              status: "new_lead",
              consent: {
                smsOptIn: true,
                consentedAt: new Date()
              }
            });

            console.log("Created new FanProfile:", fan._id);
          }

          // 🚀 First-time texter onboarding prompt
          if (isFirstInteraction) {

            await sendTextMessage(
              phone,
              `Hey! 👋

You're now connected with us.

To stay updated about upcoming events and perks, please reply with:

Name + Email

Example:
John john@email.com`
            );

            console.log("Onboarding prompt sent to:", phone);
          }

        }

      }
    }

    res.sendStatus(200);

  } catch (err) {
    console.error("WhatsApp webhook error:", err);
    res.sendStatus(500);
  }
};