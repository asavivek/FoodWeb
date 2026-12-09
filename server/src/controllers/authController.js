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
import { isEmailConfigured } from '../services/emailService.js';
import { enqueueEmail } from '../services/emailOutboxService.js';
import { isOutboxEncryptionConfigured } from '../utils/cryptoBox.js';
import { claimEmailCooldown, seedEmailCooldown } from '../services/cooldownService.js';
import { env } from '../config/env.js';
import { runWithOptionalTransaction } from '../config/db.js';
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

  const emailQueueRes = await enqueueEmail({
    dedupeKey: `verify_email:${user._id.toString()}:initial`,
    templateKey: 'VERIFY_EMAIL',
    recipientUserId: user._id,
    recipientEmail: user.email,
    recipientName: user.name,
    subject: 'Verify your FoodWeb email address',
    sensitivePayload: { rawToken: rawVerifyToken },
  });
  if (emailQueueRes.queued) {
    await seedEmailCooldown('EMAIL_VERIFICATION', user.email).catch(() => {});
  }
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
      emailVerificationQueued: Boolean(emailQueueRes.queued),
      emailVerificationSent: false,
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

  await enqueueEmail({
    dedupeKey: `security:password_changed:${user._id.toString()}:${new Date(
      user.updatedAt || Date.now()
    ).getTime()}`,
    templateKey: 'ACCOUNT_SECURITY',
    recipientUserId: user._id,
    recipientEmail: user.email,
    recipientName: user.name,
    subject: 'Your FoodWeb password was changed',
    templateData: {
      title: 'Password Changed',
      message:
        'Your FoodWeb account password was updated and all previous sessions have been signed out.',
      eventType: 'PASSWORD_CHANGED',
      accountStatus: user.accountStatus,
      ctaPath: '/login',
    },
  }).catch(() => ({ queued: false }));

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

  const cooldown = await claimEmailCooldown('EMAIL_VERIFICATION', user.email);
  if (!cooldown.allowed) {
    res.set('Retry-After', String(cooldown.retryAfterSeconds));
    throw new ApiError(429, 'Please wait before requesting another verification email.');
  }

  const rawVerifyToken = generateSecureRandomToken(24);
  user.emailVerificationTokenHash = hashToken(rawVerifyToken);
  user.emailVerificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await user.save();

  const emailQueueRes = await enqueueEmail({
    dedupeKey: `verify_email:${user._id.toString()}:${hashToken(rawVerifyToken).slice(0, 16)}`,
    templateKey: 'VERIFY_EMAIL',
    recipientUserId: user._id,
    recipientEmail: user.email,
    recipientName: user.name,
    subject: 'Verify your FoodWeb email address',
    sensitivePayload: { rawToken: rawVerifyToken },
  });

  const smtpConfigured = isEmailConfigured();
  const encryptionConfigured = isOutboxEncryptionConfigured();
  const queued = Boolean(emailQueueRes.queued);

  let statusMessage = 'Verification email could not be queued.';
  if (queued) {
    statusMessage = smtpConfigured
      ? 'Verification email queued for delivery.'
      : 'Verification email queued. Configure SMTP credentials to deliver emails.';
  } else if (!encryptionConfigured) {
    statusMessage = 'Verification token generated. Email encryption is not configured.';
  }

  return sendSuccess(res, {
    statusCode: 200,
    message: statusMessage,
    data: {
      emailQueued: queued,
      emailSent: false,
      emailConfigured: smtpConfigured,
      encryptionConfigured,
    },
  });
});

const FORGOT_PASSWORD_PUBLIC_RESPONSE = {
  statusCode: 200,
  message: 'If an active account with that email exists, password reset instructions have been processed.',
};

export const forgotPassword = asyncHandler(async (req, res) => {
  const normalizedEmail = String(req.body.email || '').trim().toLowerCase();

  // Enforce per-email cooldown for ALL addresses identically before querying/acting (prevents enumeration)
  const cooldown = await claimEmailCooldown('PASSWORD_RESET', normalizedEmail);
  if (!cooldown.allowed) {
    return sendSuccess(res, FORGOT_PASSWORD_PUBLIC_RESPONSE);
  }

  const user = await User.findOne({ email: normalizedEmail });

  // Return identical public response for nonexistent and suspended accounts
  if (!user || user.accountStatus === ACCOUNT_STATUS.SUSPENDED) {
    return sendSuccess(res, FORGOT_PASSWORD_PUBLIC_RESPONSE);
  }

  try {
    // Invalidate any previously issued unused reset tokens for this account
    await PasswordResetToken.updateMany(
      { userId: user._id, usedAt: null, invalidatedAt: null },
      { $set: { invalidatedAt: new Date() } }
    );

    const rawToken = generateSecureRandomToken(32);
    await PasswordResetToken.create({
      userId: user._id,
      tokenHash: hashToken(rawToken),
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    });

    const emailQueueRes = await enqueueEmail({
      dedupeKey: `password_reset:${user._id.toString()}:${hashToken(rawToken).slice(0, 16)}`,
      templateKey: 'PASSWORD_RESET',
      recipientUserId: user._id,
      recipientEmail: user.email,
      recipientName: user.name,
      subject: 'Reset your FoodWeb password',
      sensitivePayload: { rawToken },
    });
    if (!emailQueueRes.queued && env.NODE_ENV !== 'test') {
      console.warn('[AuthEmailWarning] Password reset email was not queued', {
        userId: user._id.toString(),
        reason: emailQueueRes.reason || 'UNKNOWN',
      });
    }

    await recordActivity({
      actorId: user._id,
      actorRole: user.role,
      action: 'PASSWORD_RESET_REQUESTED',
      targetType: 'User',
      targetId: user._id,
      req,
    });
  } catch (err) {
    if (env.NODE_ENV !== 'test') {
      console.error('[AuthEmailError] Failed processing password reset request', {
        code: err?.code || 'INTERNAL',
      });
    }
  }

  return sendSuccess(res, FORGOT_PASSWORD_PUBLIC_RESPONSE);
});

export const resetPassword = asyncHandler(async (req, res) => {
  const { email, token, password } = req.body;
  const claimedAt = new Date();
  const tokenHash = hashToken(token);

  const user = await runWithOptionalTransaction(async (session) => {
    const sessionOpts = session ? { session } : {};
    const targetUser = await User.findOne({ email }, null, sessionOpts).select('+refreshTokens');
    if (!targetUser || targetUser.accountStatus === ACCOUNT_STATUS.SUSPENDED) {
      throw new ApiError(400, 'Invalid or expired password reset request.');
    }

    const resetRecord = await PasswordResetToken.findOneAndUpdate(
      {
        userId: targetUser._id,
        tokenHash,
        usedAt: null,
        invalidatedAt: null,
        expiresAt: { $gt: claimedAt },
      },
      { $set: { usedAt: claimedAt } },
      { new: true, ...sessionOpts }
    );

    if (!resetRecord) {
      throw new ApiError(400, 'Invalid or expired password reset token.');
    }

    try {
      targetUser.password = password;
      targetUser.refreshTokens = []; // Revoke all active sessions on password reset
      await targetUser.save(sessionOpts);
    } catch (saveErr) {
      if (!session) {
        await PasswordResetToken.updateOne(
          { _id: resetRecord._id, usedAt: claimedAt },
          { $set: { usedAt: null } }
        ).catch(() => {});
      }
      throw saveErr;
    }

    return targetUser;
  });

  await enqueueEmail({
    dedupeKey: `security:password_reset_completed:${user._id.toString()}:${new Date(
      user.updatedAt || Date.now()
    ).getTime()}`,
    templateKey: 'ACCOUNT_SECURITY',
    recipientUserId: user._id,
    recipientEmail: user.email,
    recipientName: user.name,
    subject: 'Your FoodWeb password was reset',
    templateData: {
      title: 'Password Reset Completed',
      message:
        'Your FoodWeb password was reset successfully and all previous sessions have been revoked.',
      eventType: 'PASSWORD_RESET_COMPLETED',
      accountStatus: user.accountStatus,
      ctaPath: '/login',
    },
  }).catch(() => ({ queued: false }));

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
