import jwt from 'jsonwebtoken';
import { User } from '../models/userModel.js';
import { AppError, asyncHandler } from './errorHandler.js';

// Protect routes - require authentication
export const protect = asyncHandler(async (req, res, next) => {
  let token;

  // Check for token in headers or cookies
  if (req.headers.authorization && typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer')) {
    const parts = req.headers.authorization.split(' ');
    if (parts.length === 2) {
      token = parts[1];
      // console.log('  ✅ Token found in Authorization header (length:', token ? token.length : 0, ')');
    }
  } else if (req.cookies && req.cookies.token) {
    token = req.cookies.token;
    // console.log('  ✅ Token found in cookies');
  }

  if (!token) {
    console.log('  ❌ No token found');
    return next(new AppError('Not authorized to access this route', 401));
  }

  try {
    // Verify token
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    console.log('  ✅ Token verified, user ID:', decoded._id);

    // Find user
    req.user = await User.findById(decoded._id).select('-password');

    if (!req.user) {
      console.log('  ❌ User not found for ID:', decoded._id);
      return next(new AppError('User not found', 401));
    }

    console.log('  ✅ User found:', req.user.email, '| Role:', req.user.role);

    // Check if user is active
    if (!req.user.accountStatus.isActive) {
      console.log('  ❌ User account is inactive');
      return next(new AppError('Account is deactivated', 401));
    }

    // Update last activity
    req.user.accountStatus.lastActivityAt = new Date();
    await req.user.save({ validateBeforeSave: false });

    // console.log('  ✅ Protect middleware passed');
    next();
  } catch (error) {
    console.log('  ❌ Token verification failed:', error.message);
    if (error.name === 'TokenExpiredError') {
      return next(new AppError('Token expired, please login again', 401));
    }
    return next(new AppError('Not authorized', 401));
  }
});

// Optional authentication - doesn't require token but adds user if present
export const optionalAuth = asyncHandler(async (req, res, next) => {
  let token;

  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    token = req.headers.authorization.split(' ')[1];
  } else if (req.cookies && req.cookies.token) {
    token = req.cookies.token;
  }

  if (token) {
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      req.user = await User.findById(decoded._id).select('-password');
    } catch (error) {
      // Token invalid or expired, continue without user
      req.user = null;
    }
  }

  next();
});

// Authorize based on roles
export const authorize = (...roles) => {
  return (req, res, next) => {
    console.log('🔐 Authorize Middleware');
    console.log('  Required roles:', roles);
    console.log('  User:', req.user ? req.user.email : 'No user');
    console.log('  User role:', req.user ? req.user.role : 'N/A');

    if (!req.user) {
      console.log('  ❌ No user in request');
      return next(new AppError('Authentication required', 401));
    }

    if (!roles.includes(req.user.role)) {
      console.log('  ❌ User role not authorized');
      return next(new AppError(`User role '${req.user.role}' is not authorized to access this route`, 403));
    }

    console.log('  ✅ Authorization passed');
    next();
  };
};

// Check if email is verified
export const requireEmailVerification = (req, res, next) => {
  if (!req.user.verification.emailVerified) {
    return next(new AppError('Please verify your email to access this feature', 403));
  }
  next();
};

// Check if profile is complete
export const requireCompleteProfile = (req, res, next) => {
  if (!req.user.accountStatus.isComplete) {
    return next(new AppError('Please complete your profile to access this feature', 403));
  }
  next();
};

// Refresh token middleware
export const refreshToken = asyncHandler(async (req, res, next) => {
  const { refreshToken } = req.body;

  if (!refreshToken) {
    return next(new AppError('Refresh token required', 400));
  }

  try {
    // Verify refresh token
    const decoded = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET);

    // Find user and verify refresh token exists
    const user = await User.findById(decoded._id);

    if (!user || !user.verifyRefreshToken(refreshToken)) {
      return next(new AppError('Invalid refresh token', 401));
    }

    // Generate new tokens
    const newAccessToken = user.generateAuthToken();
    const newRefreshToken = user.generateRefreshToken();

    // Remove old refresh token
    user.refreshTokens = user.refreshTokens.filter(rt => rt.token !== refreshToken);
    await user.save({ validateBeforeSave: false });

    // Remove password from user output
    user.password = undefined;

    res.json({
      success: true,
      token: newAccessToken,
      refreshToken: newRefreshToken,
      user
    });
  } catch (error) {
    return next(new AppError('Invalid refresh token', 401));
  }
});

// Rate limiting for auth routes
export const authRateLimit = (maxAttempts = 5, windowMs = 15 * 60 * 1000) => {
  const attempts = new Map();

  return (req, res, next) => {
    const key = req.ip + ':' + req.originalUrl;
    const now = Date.now();
    const windowStart = now - windowMs;

    // Clean old entries
    for (const [k, v] of attempts.entries()) {
      if (v.firstAttempt < windowStart) {
        attempts.delete(k);
      }
    }

    // Check attempts
    const userAttempts = attempts.get(key);
    
    if (userAttempts && userAttempts.count >= maxAttempts) {
      const timeLeft = Math.ceil((userAttempts.firstAttempt + windowMs - now) / 1000 / 60);
      return next(new AppError(`Too many attempts. Please try again in ${timeLeft} minutes`, 429));
    }

    // Update attempts
    if (userAttempts) {
      userAttempts.count++;
    } else {
      attempts.set(key, { count: 1, firstAttempt: now });
    }

    next();
  };
};

// Check resource ownership
export const checkOwnership = (model, paramName = 'id') => {
  return asyncHandler(async (req, res, next) => {
    const resource = await model.findById(req.params[paramName]);

    if (!resource) {
      return next(new AppError('Resource not found', 404));
    }

    // Check if user owns the resource or is admin
    const ownerId = resource.organizer || resource.user || resource.createdBy || resource.purchaser;
    
    if (ownerId?.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
      return next(new AppError('You do not have permission to access this resource', 403));
    }

    req.resource = resource;
    next();
  });
};

// Validate request body
export const validateBody = (schema) => {
  return (req, res, next) => {
    const { error } = schema.validate(req.body);
    
    if (error) {
      const message = error.details.map(detail => detail.message).join(', ');
      return next(new AppError(message, 400));
    }
    
    next();
  };
};