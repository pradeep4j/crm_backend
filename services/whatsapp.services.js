import axios from "axios";
const API_URL = `https://graph.facebook.com/v25.0/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`;

export const sendTextMessage = async (to, message) => {

  await axios.post(
    API_URL,
    {
      messaging_product: "whatsapp",
      to,
      type: "text",
      text: {
        body: message
      }
    },
    {
      headers: {
        Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN_2}`,
        "Content-Type": "application/json"
      }
    }
  );

};

export const parseCommand = (text) => {

  if (!text) return { type: "UNKNOWN" };

  const parts = text.split("_");

  if (parts[0] === "JOIN" && parts[1] === "EVENT") {
    return {
      type: "JOIN_EVENT",
      eventId: parts[2]
    };
  }

  return {
    type: "TEXT",
    text
  };
};