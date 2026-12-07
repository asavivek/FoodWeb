import { User } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { ACCOUNT_STATUS } from '../utils/constants.js';
import { verifyAccessToken } from '../utils/jwt.js';

function extractToken(req) {
  if (req.cookies?.accessToken) {
    return req.cookies.accessToken;
  }
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return null;
}

export async function authenticateUser(req, res, next) {
  try {
    const token = extractToken(req);
    if (!token) {
      throw new ApiError(401, 'Authentication required. Please log in.');
    }

    let decoded;
    try {
      decoded = verifyAccessToken(token);
    } catch {
      throw new ApiError(401, 'Invalid or expired access token.');
    }

    const user = await User.findById(decoded.sub);
    if (!user) {
      throw new ApiError(401, 'User account no longer exists.');
    }

    if (user.accountStatus === ACCOUNT_STATUS.SUSPENDED) {
      throw new ApiError(403, 'Your account has been suspended. Please contact support.');
    }

    if (decoded.role && decoded.role !== user.role) {
      throw new ApiError(401, 'Session role mismatch. Please log in again.');
    }

    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

export async function optionalAuth(req, res, next) {
  try {
    const token = extractToken(req);
    if (!token) return next();
    const decoded = verifyAccessToken(token);
    const user = await User.findById(decoded.sub);
    if (user && user.accountStatus !== ACCOUNT_STATUS.SUSPENDED) {
      req.user = user;
    }
  } catch {
    // Ignore invalid optional token
  }
  next();
}

export function authorizeRoles(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return next(new ApiError(401, 'Authentication required.'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new ApiError(403, `Access denied. Required role: ${allowedRoles.join(' or ')}.`)
      );
    }
    next();
  };
}
