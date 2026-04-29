import bcrypt from 'bcryptjs';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { User } from '../models/userModel.js';
import jwt from 'jsonwebtoken';
import { OAuth2Client } from "google-auth-library";
import { sendEmail } from '../services/email.service.js';
import crypto from "crypto";
import Organization from '../models/organization.model.js';
import { PlatformAccount } from '../models/platformAccountModel.js';
import { PlatformConnection } from '../models/platformConnectionModel.js';
import { catchAsync } from './fanController.js';
import { encrypt } from '../utils/crypto.js';

const client = new OAuth2Client(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  'postmessage'
);

const sendTokenResponse = async (user, statusCode, res, message = 'Success', extraData = {}) => {
  // Generate tokens
  const token = user.generateAuthToken();
  const refreshToken = user.generateRefreshToken();

  // Save user to persist the refresh token in database
  await user.save({ validateBeforeSave: false });

  // Cookie options
  const options = {
    expires: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: process.env.NODE_ENV === 'production' ? 'strict' : 'lax'
    };


  // Remove password from output
  user.password = undefined;

  console.log("JWT_SECRET (login):", process.env.JWT_SECRET);

  res.status(statusCode)
  .cookie('token', token, options)
    .json({
      success: true,
      message,
      token,
      refreshToken,
      user,
      ...extraData
    });
};

const createResetToken = (userId) => {
  return jwt.sign(
    { id: userId, type: "password-reset" },
    process.env.JWT_SECRET,
    { expiresIn: "15m" }
  );
};

export const login = asyncHandler(async (req, res, next) => {
  const { emailOrPhone, password } = req.body;

  console.log(emailOrPhone, password);

  // Validate input
  if (!emailOrPhone || !password) {
    return next(new AppError('Please provide email/phone and password', 400));
  }

  // Find user
  const user = await User.findOne({
    $or: [
      { email: emailOrPhone },
      { phone: emailOrPhone }
    ]
  }).select('+password');

  if (!user) {
    return next(new AppError('Invalid credentials', 401));
  }

  // Check password
  const isPasswordMatch = await user.comparePassword(password);

  if (!isPasswordMatch) {
    return next(new AppError('Invalid credentials', 401));
  }

  // Check if account is active
  if (!user.accountStatus.isActive) {
    return next(new AppError('Your account has been suspended by Tixmojo admin. Please contact support for assistance.', 403));
  }

  // Update last login
  user.accountStatus.lastLoginAt = new Date();
  await user.save({ validateBeforeSave: false });

  const organizations = await Organization.find({
    $or: [
      { owner: user._id },
      { "members.userId": user._id }
    ]
  }).select("_id name");

  await sendTokenResponse(user, 200, res, 'Login successful', { organizations });
});

export const register = asyncHandler(async (req, res, next) => {
  const {
    email,
    phone,
    password,
    firstName,
    lastName,
    displayName,
    role,
  } = req.body;

  // Validate — at least one contact method required
  if (!email && !phone) {
    return next(new AppError('Please provide an email or phone number', 400));
  }

  if (!password) {
    return next(new AppError('Please provide a password', 400));
  }

  // Check for existing user
  if (email || phone) {
    const orConditions = [];
    if (email) orConditions.push({ email: email.toLowerCase().trim() });
    if (phone) orConditions.push({ phone: phone.trim() });

    const existingUser = await User.findOne({ $or: orConditions });

    if (existingUser) {
      const conflict =
        email && existingUser.email === email.toLowerCase().trim()
          ? 'Email'
          : 'Phone number';
      return next(new AppError(`${conflict} is already registered`, 409));
    }
  }

  // Validate role if provided
  const allowedRoles = ['user', 'organizer'];
  const assignedRole = role && allowedRoles.includes(role) ? role : 'user';

  // Build user object
  const userData = {
    password,
    role: assignedRole,
    authSettings: {
      authMethods: ['password'],
      loginMethods: [],
      passwordEnabled: true,
      otpEnabled: true,
    },
    profile: {
      firstName: firstName?.trim(),
      lastName: lastName?.trim(),
      displayName: displayName?.trim() || firstName?.trim() || null,
    },
    accountStatus: {
      isActive: true,
      isComplete: false,
      onboardingStep: 0,
    },
  };

  // Attach contact fields + login methods
  if (email) {
    userData.email = email.toLowerCase().trim();
    userData.authSettings.loginMethods.push('email');
    userData.authSettings.preferredLoginMethod = 'email';
    userData.verification = { emailVerified: false };
  }

  if (phone) {
    userData.phone = phone.trim();
    userData.authSettings.loginMethods.push('phone');
    if (!email) userData.authSettings.preferredLoginMethod = 'phone';
    userData.verification = { ...userData.verification, phoneVerified: false };
  }

  // Create user (password hashing handled by pre-save hook)
  const user = await User.create(userData);

  // Mark profile complete if minimum fields are present
  user.checkProfileComplete();
  await user.save({ validateBeforeSave: false });

  await sendTokenResponse(user, 201, res, 'Registration successful');
});

// auth/me controller
export const getMe = asyncHandler(async (req, res, next) => {
  let token;
  
  if (req.cookies && req.cookies.token) {
    token = req.cookies.token;
  }

  if (!token) {
    return next(new AppError("Not authenticated", 401));
  }

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch (err) {
    return next(new AppError("Invalid or expired token", 401));
  }

  const user = await User.findById(decoded._id)
    .select("-password -refreshTokens -twoFactor.secret -twoFactor.backupCodes");

  if (!user) {
    return next(new AppError("User no longer exists", 401));
  }

  if (!user.accountStatus?.isActive) {
    return next(new AppError("Your account has been suspended.", 403));
  }

  // ─── ADD THIS SECTION ───
  // Fetch organizations associated with this user
  const organizations = await Organization.find({
    $or: [
      { owner: user._id },
      { "members.userId": user._id }
    ]
  }).select("_id name");
  // ────────────────────────

  res.status(200).json({
    success: true,
    message: "User authenticated",
    user,
    organizations // Return them here just like in login
  });
});

export const logout = asyncHandler(async (req, res) => {
  const refreshToken = req.cookies?.refreshToken;

  if (refreshToken) {
    try {
      const decoded = jwt.verify(
        refreshToken,
        process.env.JWT_REFRESH_SECRET
      );

      const user = await User.findById(decoded._id);

      if (user) {
        user.refreshTokens = user.refreshTokens.filter(
          (rt) => rt.token !== refreshToken
        );

        await user.save({ validateBeforeSave: false });
      }
    } catch (err) {
      // ignore invalid refresh token
    }
  }

  const cookieOptions = {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: process.env.NODE_ENV === "production" ? "strict" : "lax"
  };

  res
    .clearCookie("token", cookieOptions)
    .clearCookie("refreshToken", cookieOptions)
    .status(200)
    .json({
      success: true,
      message: "Logged out successfully"
    });
});

// export const googleAuth = asyncHandler(async (req, res, next) => {

//   const { token } = req.body;

//   if (!token) {
//     return next(new AppError("Google token missing", 400));
//   }

//   // Verify token with Google
//   const ticket = await client.verifyIdToken({
//     idToken: token,
//     audience: process.env.GOOGLE_CLIENT_ID
//   });

//   const payload = ticket.getPayload();

//   const googleId = payload.sub;
//   const email = payload.email;
//   const firstName = payload.given_name;
//   const lastName = payload.family_name;
//   const avatar = payload.picture;

//   // 1️⃣ Check if OAuth already linked
//   let user = await User.findOne({
//     "oauthProviders.provider": "google",
//     "oauthProviders.providerId": googleId
//   });

//   // 2️⃣ If not found, check if email exists
//   if (!user) {
//     user = await User.findOne({ email });

//     if (user) {
//       console.log(user);
//       // Link Google account
//       user.oauthProviders.push({
//         provider: "google",
//         providerId: googleId,
//         email
//       });

//       if (!user.authSettings.authMethods.includes("oauth")) {
//         user.authSettings.authMethods.push("oauth");
//       }

//       await user.save();
//     } else {

//       // 3️⃣ Create new user
//       user = await User.create({
//         email,
//         profile: {
//           firstName,
//           lastName,
//           avatar
//         },
//         verification: {
//           emailVerified: true
//         },
//         oauthProviders: [
//           {
//             provider: "google",
//             providerId: googleId,
//             email
//           }
//         ],
//         authSettings: {
//           authMethods: ["oauth"],
//           loginMethods: ["email"]
//         }
//       });
//     }
//   }

//   // 4️⃣ Check account status
//   if (!user.accountStatus.isActive) {
//     return next(
//       new AppError(
//         "Your account has been suspended by admin",
//         403
//       )
//     );
//   }

//   // Update last login
//   user.accountStatus.lastLoginAt = new Date();
//   await user.save({ validateBeforeSave: false });

//   const organizations = await Organization.find({
//     $or: [
//       { owner: user._id },
//       { "members.userId": user._id }
//     ]
//   }).select("_id name");

//   // 5️⃣ Send JWT (same as normal login)
//   await sendTokenResponse(user, 200, res, "Google login successful", { organizations});

// });

export const googleAuth = catchAsync(async (req, res, next) => {
  const { code } = req.body;

  if (!code) {
    return next(new AppError("Google authorization code missing", 400));
  }

  console.log("Received Code:", req.body.code);

  // 1️⃣ Exchange the auth code for all tokens
  const { tokens } = await client.getToken(code);
  const { id_token, access_token, refresh_token } = tokens;

  console.log("Tokens :", tokens);

  // 2️⃣ Verify identity using the extracted id_token
  const ticket = await client.verifyIdToken({
    idToken: id_token,
    audience: process.env.GOOGLE_CLIENT_ID
  });

  const payload = ticket.getPayload();
  const googleId = payload.sub;
  const email = payload.email;
  const firstName = payload.given_name;
  const lastName = payload.family_name;
  const avatar = payload.picture;

  // 2️⃣ Check if a PlatformAccount already exists for this Google ID
  let platformAcc = await PlatformAccount.findOne({
    platform: "google",
    platformAccountId: googleId
  });

  let user;

  if (platformAcc) {
    // User exists and is already linked via PlatformAccount
    user = await User.findById(platformAcc.userId);
  } else {
    // 3️⃣ If no PlatformAccount, check if a User exists with this email
    user = await User.findOne({ email });

    if (!user) {
      // Create entirely new user (Removed oauthProviders array as requested)
      user = await User.create({
        email,
        profile: { firstName, lastName, avatar },
        verification: { emailVerified: true },
        authSettings: {
          authMethods: ["oauth"],
          loginMethods: ["email"]
        }
      });
    } else {
      // Update existing user auth settings if needed
      if (!user.authSettings.authMethods.includes("oauth")) {
        user.authSettings.authMethods.push("oauth");
        await user.save({ validateBeforeSave: false });
      }
    }
  }

  // 4️⃣ Account status check
  if (!user.accountStatus?.isActive) {
    return next(new AppError("Your account has been suspended by admin", 403));
  }

  // Update last login
  user.accountStatus.lastLoginAt = new Date();
  await user.save({ validateBeforeSave: false });

  // 5️⃣ Manage Platform Connection & Account (Only if API tokens are provided)
  // If you only want to log them in without API access, you will need to make 
  // the token fields non-required in your Mongoose Schemas.
  if (access_token) {
    // Encrypt tokens before saving (Requires your custom encryption logic)
    const encryptedAccess = encrypt(access_token);
    const encryptedRefresh = refresh_token ? encrypt(refresh_token) : null;

    // Upsert the Platform Connection (User-level API access)
    await PlatformConnection.findOneAndUpdate(
      { userId: user._id, platform: "google" },
      {
        userAccessToken: encryptedAccess,
        ...(encryptedRefresh && { refreshToken: encryptedRefresh }),
        status: "active",
        updatedAt: new Date()
      },
      { upsert: true, new: true }
    );

    // Upsert the Platform Account (Specific Google Profile)
    await PlatformAccount.findOneAndUpdate(
      { platform: "google", platformAccountId: googleId },
      {
        userId: user._id,
        accountName: `${firstName} ${lastName}`,
        profilePicture: avatar,
        accessToken: encryptedAccess,
        isPrimary: true,
        status: "active"
      },
      { upsert: true, new: true }
    );
  }

  // 6️⃣ Fetch organizations
  const organizations = await Organization.find({
    $or: [
      { owner: user._id },
      { "members.userId": user._id }
    ]
  }).select("_id name");

  // 7️⃣ Send JWT response
  await sendTokenResponse(user, 200, res, "Google login successful", { organizations });
});

export const forgotPassword = async (req, res) => {
  try {

    const { email } = req.body;

    const user = await User.findOne({ email });

    if (!user) {
      return res.json({
        message: "If the email exists, a reset link was sent"
      });
    }

    const resetToken = crypto.randomBytes(32).toString("hex");

    const hashedToken = crypto
      .createHash("sha256")
      .update(resetToken)
      .digest("hex");

    user.resetPasswordToken = hashedToken;
    user.resetPasswordExpires = Date.now() + 15 * 60 * 1000; // 15 minutes

    await user.save();

    const resetLink = `${process.env.FRONTEND_URL}/reset-password?token=${resetToken}`;

    await sendEmail({
      to: user.email,
      template: "passwordReset",
      data: {
        name: user.profile.firstName,
        resetUrl: resetLink,
        expiresIn: "15 minutes"
      }
    });

    res.json({
      message: "Reset email sent"
    });

  } catch (error) {
    res.status(500).json({ message: "Failed to send reset email" });
  }
};

export const resetPassword = async (req, res) => {

  try {

    const { token, password } = req.body;

    const hashedToken = crypto
      .createHash("sha256")
      .update(token)
      .digest("hex");

    const user = await User.findOne({
      resetPasswordToken: hashedToken,
      resetPasswordExpires: { $gt: Date.now() }
    });

    if (!user) {
      return res.status(400).json({
        message: "Invalid or expired reset token"
      });
    }

    user.password = password;

    // 🔥 invalidate token after use
    user.resetPasswordToken = undefined;
    user.resetPasswordExpires = undefined;

    await user.save();

    res.json({
      message: "Password reset successful"
    });

  } catch (error) {
    res.status(400).json({
      message: "Invalid or expired token"
    });
  }

};