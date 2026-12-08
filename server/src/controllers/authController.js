import { User } from '../models/User.js';
import { Restaurant } from '../models/Restaurant.js';
import { PasswordResetToken } from '../models/PasswordResetToken.js';
import { ApiError } from '../utils/ApiError.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ACCOUNT_STATUS, APPROVAL_STATUS, ROLES } from '../utils/constants.js';
import {
  clearAuthCookies,
  generateAccessToken,
  generateRefreshToken,
  generateSecureRandomToken,
  hashToken,
  setAuthCookies,
  verifyRefreshToken,
} from '../utils/jwt.js';
import { sendPasswordResetEmail, sendVerificationEmail } from '../services/emailService.js';
import { recordActivity } from '../services/activityLogService.js';
import { hydrateSignedKycDocuments } from '../services/assetService.js';

function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70);
}

async function generateUniqueSlug(name) {
  const base = slugify(name) || 'restaurant';
  let candidate = base;
  let suffix = 1;
  while (await Restaurant.exists({ slug: candidate })) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

function buildRefreshTokenEntry(rawRefreshToken) {
  return {
    tokenHash: hashToken(rawRefreshToken),
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  };
}

export const register = asyncHandler(async (req, res) => {
  const { name, email, phone, password, role, restaurantDetails, deliveryDetails } = req.body;

  if (role === ROLES.ADMIN) {
    throw new ApiError(403, 'Administrator accounts cannot be self-registered.');
  }

  const existing = await User.findOne({ email });
  if (existing) {
    throw new ApiError(409, 'An account with this email already exists.');
  }

  const rawVerifyToken = generateSecureRandomToken(24);
  const userData = {
    name,
    email,
    phone,
    password,
    role: role || ROLES.CUSTOMER,
    isEmailVerified: false,
    emailVerificationTokenHash: hashToken(rawVerifyToken),
    emailVerificationExpires: new Date(Date.now() + 24 * 60 * 60 * 1000),
    accountStatus: ACCOUNT_STATUS.ACTIVE,
  };

  if (userData.role === ROLES.DELIVERY) {
    userData.deliveryProfile = {
      approvalStatus: APPROVAL_STATUS.PENDING_APPROVAL,
      isOnline: false,
      vehicleType: deliveryDetails?.vehicleType || 'BIKE',
      vehicleNumber: deliveryDetails?.vehicleNumber || '',
      licenseNumber: deliveryDetails?.licenseNumber || '',
      aadharOrIdNumber: deliveryDetails?.aadharOrIdNumber || '',
    };
  }

  const user = new User(userData);
  const accessToken = generateAccessToken(user);
  const refreshToken = generateRefreshToken(user);
  user.refreshTokens.push(buildRefreshTokenEntry(refreshToken));
  await user.save();

  let restaurant = null;
  if (user.role === ROLES.RESTAURANT && restaurantDetails) {
    const slug = await generateUniqueSlug(restaurantDetails.restaurantName);
    restaurant = await Restaurant.create({
      ownerId: user._id,
      restaurantName: restaurantDetails.restaurantName,
      slug,
      description: restaurantDetails.description || '',
      cuisineTypes: restaurantDetails.cuisineTypes || [],
      address: restaurantDetails.address,
      phone: user.phone,
      email: user.email,
      approvalStatus: APPROVAL_STATUS.PENDING_APPROVAL,
    });
  }

  const emailResult = await sendVerificationEmail(user, rawVerifyToken);
  setAuthCookies(res, accessToken, refreshToken);

  await recordActivity({
    actorId: user._id,
    actorRole: user.role,
    action: 'USER_REGISTERED',
    targetType: 'User',
    targetId: user._id,
    metadata: { email: user.email, role: user.role },
    req,
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Registration successful.',
    data: {
      user: user.toSafeJSON(),
      restaurant,
      accessToken,
      emailVerificationSent: emailResult.sent,
    },
  });
});

export const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;

  const user = await User.findOne({ email }).select('+password +refreshTokens');
  if (!user) {
    throw new ApiError(401, 'Invalid email or password.');
  }

  if (user.accountStatus === ACCOUNT_STATUS.SUSPENDED) {
    throw new ApiError(403, 'Your account has been suspended. Please contact support.');
  }

  const isMatch = await user.comparePassword(password);
  if (!isMatch) {
    throw new ApiError(401, 'Invalid email or password.');
  }

  const accessToken = generateAccessToken(user);
  const refreshToken = generateRefreshToken(user);

  // Prune expired refresh tokens and limit active sessions to 5
  const now = new Date();
  user.refreshTokens = (user.refreshTokens || [])
    .filter((t) => t.expiresAt > now)
    .slice(-4);
  user.refreshTokens.push(buildRefreshTokenEntry(refreshToken));
  user.lastLoginAt = now;
  await user.save();

  let restaurant = null;
  if (user.role === ROLES.RESTAURANT) {
    restaurant = await Restaurant.findOne({ ownerId: user._id });
  }

  setAuthCookies(res, accessToken, refreshToken);

  await recordActivity({
    actorId: user._id,
    actorRole: user.role,
    action: 'USER_LOGGED_IN',
    targetType: 'User',
    targetId: user._id,
    req,
  });

  const safeLoginUser = user.toSafeJSON();
  if (safeLoginUser.deliveryProfile?.documents?.length) {
    safeLoginUser.deliveryProfile.documents = await hydrateSignedKycDocuments(
      safeLoginUser.deliveryProfile.documents
    );
  }

  return sendSuccess(res, {
    statusCode: 200,
    message: 'Logged in successfully.',
    data: {
      user: safeLoginUser,
      restaurant,
      accessToken,
    },
  });
});

export const refresh = asyncHandler(async (req, res) => {
  const incomingToken = req.cookies?.refreshToken || req.body?.refreshToken;
  if (!incomingToken) {
    throw new ApiError(401, 'Refresh token missing.');
  }

  let decoded;
  try {
    decoded = verifyRefreshToken(incomingToken);
  } catch {
    throw new ApiError(401, 'Invalid or expired refresh token.');
  }

  const user = await User.findById(decoded.sub).select('+refreshTokens');
  if (!user) {
    throw new ApiError(401, 'User no longer exists.');
  }

  if (user.accountStatus === ACCOUNT_STATUS.SUSPENDED) {
    throw new ApiError(403, 'Account is suspended.');
  }

  const incomingHash = hashToken(incomingToken);
  const now = new Date();
  const validIndex = (user.refreshTokens || []).findIndex(
    (t) => t.tokenHash === incomingHash && t.expiresAt > now
  );

  if (validIndex === -1) {
    // Reuse detection: valid signed refresh token that is no longer stored -> revoke all sessions
    user.refreshTokens = [];
    await user.save();
    clearAuthCookies(res);
    await recordActivity({
      actorId: user._id,
      actorRole: user.role,
      action: 'REFRESH_TOKEN_REUSE_DETECTED',
      targetType: 'User',
      targetId: user._id,
      req,
    });
    throw new ApiError(401, 'Refresh token is revoked or expired. Please log in again.');
  }

  // Rotate refresh token
  user.refreshTokens.splice(validIndex, 1);
  const newAccessToken = generateAccessToken(user);
  const newRefreshToken = generateRefreshToken(user);
  user.refreshTokens.push(buildRefreshTokenEntry(newRefreshToken));
  await user.save();

  setAuthCookies(res, newAccessToken, newRefreshToken);

  return sendSuccess(res, {
    statusCode: 200,
    message: 'Session refreshed.',
    data: {
      accessToken: newAccessToken,
    },
  });
});

export const logout = asyncHandler(async (req, res) => {
  const incomingToken = req.cookies?.refreshToken || req.body?.refreshToken;

  if (incomingToken) {
    try {
      const decoded = verifyRefreshToken(incomingToken);
      const user = await User.findById(decoded.sub).select('+refreshTokens');
      if (user) {
        const incomingHash = hashToken(incomingToken);
        user.refreshTokens = (user.refreshTokens || []).filter(
          (t) => t.tokenHash !== incomingHash
        );
        await user.save();
      }
    } catch {
      // Clear cookies even if token already expired
    }
  }

  clearAuthCookies(res);

  return sendSuccess(res, {
    statusCode: 200,
    message: 'Logged out successfully.',
  });
});

export const logoutAll = asyncHandler(async (req, res) => {
  await User.findByIdAndUpdate(req.user._id, { $set: { refreshTokens: [] } });
  clearAuthCookies(res);

  await recordActivity({
    actorId: req.user._id,
    actorRole: req.user.role,
    action: 'USER_LOGGED_OUT_ALL',
    targetType: 'User',
    targetId: req.user._id,
    req,
  });

  return sendSuccess(res, {
    statusCode: 200,
    message: 'All sessions have been invalidated.',
  });
});

export const changePassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  const user = await User.findById(req.user._id).select('+password +refreshTokens');
  if (!user) throw new ApiError(404, 'User not found.');

  const isMatch = await user.comparePassword(currentPassword);
  if (!isMatch) {
    throw new ApiError(401, 'Current password is incorrect.');
  }

  user.password = newPassword;
  // Revoke all previous sessions and issue a fresh session for this device
  const accessToken = generateAccessToken(user);
  const refreshToken = generateRefreshToken(user);
  user.refreshTokens = [buildRefreshTokenEntry(refreshToken)];
  await user.save();

  setAuthCookies(res, accessToken, refreshToken);

  await recordActivity({
    actorId: user._id,
    actorRole: user.role,
    action: 'PASSWORD_CHANGED',
    targetType: 'User',
    targetId: user._id,
    req,
  });

  return sendSuccess(res, {
    statusCode: 200,
    message: 'Password changed successfully. All previous sessions have been revoked.',
    data: { accessToken },
  });
});

export const getMe = asyncHandler(async (req, res) => {
  let restaurant = null;
  if (req.user.role === ROLES.RESTAURANT) {
    restaurant = await Restaurant.findOne({ ownerId: req.user._id });
  }

  const safeMeUser = req.user.toSafeJSON();
  if (safeMeUser.deliveryProfile?.documents?.length) {
    safeMeUser.deliveryProfile.documents = await hydrateSignedKycDocuments(
      safeMeUser.deliveryProfile.documents
    );
  }

  return sendSuccess(res, {
    statusCode: 200,
    message: 'Current user profile fetched.',
    data: {
      user: safeMeUser,
      restaurant,
    },
  });
});

export const verifyEmail = asyncHandler(async (req, res) => {
  const { email, token } = req.body;
  const tokenHash = hashToken(token);

  const user = await User.findOne({
    email,
    emailVerificationTokenHash: tokenHash,
    emailVerificationExpires: { $gt: new Date() },
  }).select('+emailVerificationTokenHash +emailVerificationExpires');

  if (!user) {
    throw new ApiError(400, 'Invalid or expired email verification link.');
  }

  user.isEmailVerified = true;
  user.emailVerificationTokenHash = undefined;
  user.emailVerificationExpires = undefined;
  await user.save();

  return sendSuccess(res, {
    statusCode: 200,
    message: 'Email verified successfully.',
    data: { verified: true },
  });
});

export const resendVerification = asyncHandler(async (req, res) => {
  const user = req.user;
  if (user.isEmailVerified) {
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Email is already verified.',
    });
  }

  const rawVerifyToken = generateSecureRandomToken(24);
  user.emailVerificationTokenHash = hashToken(rawVerifyToken);
  user.emailVerificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await user.save();

  const emailResult = await sendVerificationEmail(user, rawVerifyToken);
  return sendSuccess(res, {
    statusCode: 200,
    message: emailResult.sent
      ? 'Verification email sent.'
      : 'Verification token generated. Configure SMTP credentials to deliver emails.',
    data: { emailSent: emailResult.sent, emailConfigured: emailResult.configured },
  });
});

export const forgotPassword = asyncHandler(async (req, res) => {
  const { email } = req.body;
  const user = await User.findOne({ email });

  // Always return a generic response to prevent account enumeration
  if (!user || user.accountStatus === ACCOUNT_STATUS.SUSPENDED) {
    return sendSuccess(res, {
      statusCode: 200,
      message: 'If an account with that email exists, a password reset link has been generated.',
    });
  }

  const rawToken = generateSecureRandomToken(32);
  await PasswordResetToken.create({
    userId: user._id,
    tokenHash: hashToken(rawToken),
    expiresAt: new Date(Date.now() + 30 * 60 * 1000),
  });

  const emailResult = await sendPasswordResetEmail(user, rawToken);

  await recordActivity({
    actorId: user._id,
    actorRole: user.role,
    action: 'PASSWORD_RESET_REQUESTED',
    targetType: 'User',
    targetId: user._id,
    req,
  });

  return sendSuccess(res, {
    statusCode: 200,
    message: 'If an account with that email exists, a password reset link has been sent.',
    data: {
      emailConfigured: emailResult.configured,
      emailSent: emailResult.sent,
    },
  });
});

export const resetPassword = asyncHandler(async (req, res) => {
  const { email, token, password } = req.body;

  const user = await User.findOne({ email }).select('+refreshTokens');
  if (!user || user.accountStatus === ACCOUNT_STATUS.SUSPENDED) {
    throw new ApiError(400, 'Invalid or expired password reset request.');
  }

  const tokenHash = hashToken(token);
  const resetRecord = await PasswordResetToken.findOne({
    userId: user._id,
    tokenHash,
    usedAt: null,
    expiresAt: { $gt: new Date() },
  });

  if (!resetRecord) {
    throw new ApiError(400, 'Invalid or expired password reset token.');
  }

  user.password = password;
  user.refreshTokens = []; // Revoke all active sessions on password reset
  await user.save();

  resetRecord.usedAt = new Date();
  await resetRecord.save();

  await recordActivity({
    actorId: user._id,
    actorRole: user.role,
    action: 'PASSWORD_RESET_COMPLETED',
    targetType: 'User',
    targetId: user._id,
    req,
  });

  return sendSuccess(res, {
    statusCode: 200,
    message: 'Password has been reset successfully. Please log in with your new password.',
  });
});
