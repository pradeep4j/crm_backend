import express from 'express';
import eventRoutes from './eventsPage.route.js';
import { generateFormUrl, getAutofillData, submitFormResponse } from "../controllers/missingDataCampaign.controller.js";

const router = express.Router();

// Protect this route — only your internal systems / admins should call it
// Attach your auth middleware here (e.g. requireAdminAuth)
router.post("/generate", generateFormUrl);

// Called by the frontend on page load to decode the token and get fan data
router.post("/auto-fill", getAutofillData);

router.post("/missing-data-response", submitFormResponse);

router.use("/events", eventRoutes);

export default router;

// --- Mount in your main app.js like so: ---
// const formRoutes = require("./routes/form.routes");
// app.use("/api/forms", formRoutes);