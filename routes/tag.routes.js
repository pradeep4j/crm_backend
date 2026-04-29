import express from "express";
import { getTags } from "../controllers/tag.controller.js";

const router = express.Router();

router.get("/:organizerId", getTags);

export default router;