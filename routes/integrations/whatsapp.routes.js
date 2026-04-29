import express from "express"; 
import * as whatsappController from "../../controllers/integrations/whatsapp.controller.js";
const router = express.Router();

router.get("/webhook", whatsappController.verifyWebhook);
router.post("/webhook", whatsappController.handleWebhook);

export default router;