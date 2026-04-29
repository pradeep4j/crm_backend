// routes/organization.routes.js

import express from "express";
import { createOrganization } from "../controllers/organization.controller.js";
import { protect } from "../middleware/auth.middleware.js";

const router = express.Router();

router.post("/", protect, createOrganization);

export default router;