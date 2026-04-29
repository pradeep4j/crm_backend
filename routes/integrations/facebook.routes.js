import express from "express";
import {
  getFacebookStatus,
  getFacebookAuthUrl,
  disconnectFacebook,
  getFacebookPages,
  getPageAnalytics,
  getPageLeads,
  getPagePosts,
  getPostInsights,
  getPostComments,
  replyToComment,
  likeComment,
  unlikeComment,
  editComment,
  deleteComment
} from "../../controllers/integrations/facebook.controller.js";

import { protect, requireEmailVerification } from "../../middleware/auth.middleware.js";

const router = express.Router();

router.get("/status", protect, requireEmailVerification, getFacebookStatus);
router.get("/auth-url", protect, requireEmailVerification, getFacebookAuthUrl);
router.post("/disconnect", protect, requireEmailVerification, disconnectFacebook);

router.get("/pages", protect, getFacebookPages);
router.get("/pages/:pageId/analytics", protect, getPageAnalytics);
router.get("/pages/:pageId/leads", protect, getPageLeads);

router.get("/pages/:pageId/posts", protect, getPagePosts);
router.get("/pages/:pageId/posts/:postId/insights", protect, getPostInsights);

router.get("/pages/:pageId/posts/:postId/comments", protect, getPostComments);

router.post("/pages/:pageId/comments/:commentId/reply", protect, replyToComment);
router.post("/pages/:pageId/comments/:commentId/like", protect, likeComment);
router.delete("/pages/:pageId/comments/:commentId/like", protect, unlikeComment);

router.post("/pages/:pageId/comments/:commentId", protect, editComment);
router.delete("/pages/:pageId/comments/:commentId", protect, deleteComment);

export default router;