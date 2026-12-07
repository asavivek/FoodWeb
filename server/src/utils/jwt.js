import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

function getAccessSecret() {
  if (env.NODE_ENV === 'production' && !env.JWT_ACCESS_SECRET) {
    throw new Error('JWT_ACCESS_SECRET must be configured in production.');
  }
  return env.JWT_ACCESS_SECRET || 'foodweb_dev_access_secret_do_not_use_in_prod';
}

function getRefreshSecret() {
  if (env.NODE_ENV === 'production' && !env.JWT_REFRESH_SECRET) {
    throw new Error('JWT_REFRESH_SECRET must be configured in production.');
  }
  return env.JWT_REFRESH_SECRET || 'foodweb_dev_refresh_secret_do_not_use_in_prod';
}

export function generateAccessToken(user) {
  return jwt.sign(
    {
      sub: user._id.toString(),
      role: user.role,
      email: user.email,
    },
    getAccessSecret(),
    { expiresIn: env.JWT_ACCESS_EXPIRES || '15m' }
  );
}

export function generateRefreshToken(user) {
  return jwt.sign(
    {
      sub: user._id.toString(),
      type: 'refresh',
      jti: crypto.randomUUID(),
    },
    getRefreshSecret(),
    { expiresIn: env.JWT_REFRESH_EXPIRES || '7d' }
  );
}

export function verifyAccessToken(token) {
  return jwt.verify(token, getAccessSecret());
}

export function verifyRefreshToken(token) {
  return jwt.verify(token, getRefreshSecret());
}

export function hashToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function generateSecureRandomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function setAuthCookies(res, accessToken, refreshToken) {
  const isProd = env.NODE_ENV === 'production';
  const common = {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    path: '/',
  };

  res.cookie('accessToken', accessToken, {
    ...common,
    maxAge: 15 * 60 * 1000, // 15 mins
  });

  res.cookie('refreshToken', refreshToken, {
    ...common,
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
  });
}

export function clearAuthCookies(res) {
  const isProd = env.NODE_ENV === 'production';
  const common = {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    path: '/',
  };
  res.clearCookie('accessToken', common);
  res.clearCookie('refreshToken', common);
}
