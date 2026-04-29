import express from 'express';
import { verifyWebhook, handleWebhook } from '../../controllers/meta.controller.js';
import axios from 'axios';
import { handleMetaCallback } from '../../controllers/integration.controller.js';

const router = express.Router();

router.get("/callback", handleMetaCallback);

// GET  /api/meta/webhook  — Meta verification handshake
router.get('/webhook', verifyWebhook);

// POST /api/meta/webhook  — Incoming lead events
router.post('/webhook', handleWebhook);

export default router;

// router.get("/subscribe-page", async (req, res) => {
//   try {
//     const PAGE_ID = "1067690496420933";
//     const PAGE_ACCESS_TOKEN = "EAAcxZCCcc5ZAABQ4MNhKdYZB5d8nK9MugSaaPNz3Q4H4k1SdiGaXAQZBmjXhhUmJ1RtnKes1W5EHZAvdcxUp2N0EZCDhdCr2lypjKjbnH6WD9piRsKCkqZBsMvZB0ybgDhEvWNZBBLVL7wp1lUVcOHUk8tncaspNZCOVlk4ZBHyQa0EPSXdpZAbFcAzKFNJ6GjlRoAqTwYhlryNxYfl8lJXEuf1sPfyt";

// EAAcxZCCcc5ZAABQZClafMSMyiGpXvzXWUlSbPk3EeWPhOoLbM02Rrgwz39oZAC8WoqzejZAGvo6yZBLXQds9DD0wKb2qGZCXs9wH1dbHq1KRNdxxcmR95KE43EjRJZBbNzUSCGjGo8rRyUyZCcRfuvBzldF0BFNZBzWVmWzLnJwgobHUZC0J5AM7PqpS1tKVBF2v7Mu5eZAh2Ovdx3wOtdfkZB19SYHMZC

//     const url = `https://graph.facebook.com/v25.0/${PAGE_ID}/subscribed_apps`;

//     const response = await axios.post(
//         url,
//         null,
//         {
//             params: {
//             subscribed_fields: "leadgen",
//             access_token: PAGE_ACCESS_TOKEN
//             }
//         }
//     );

//     res.json({
//       success: true,
//       message: "Page successfully subscribed to app",
//       data: response.data
//     });

//   } catch (error) {
//     console.error(error.response?.data || error);

//     res.status(500).json({
//       success: false,
//       error: error.response?.data || error.message
//     });
//   }
// });