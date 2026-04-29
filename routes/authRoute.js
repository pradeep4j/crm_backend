import express from 'express';
import passport from 'passport';
import { protect, refreshToken, authRateLimit } from '../middleware/auth.middleware.js';
import { forgotPassword, getMe, googleAuth, login, logout, register, resetPassword } from '../controllers/auth.controller.js';

const router = express.Router();

// @route   POST /api/auth/login

router.post('/login', login);
router.post('/register', register);
router.post('/google-login', googleAuth);
router.get('/me', getMe);
router.post("/logout", logout);

router.post("/forgot-password", forgotPassword);
router.post("/reset-password", resetPassword);

export default router;