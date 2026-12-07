import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

const TRANSIENT_DB_ERROR_NAMES = new Set([
  'MongoNetworkError',
  'MongoServerSelectionError',
  'MongoTimeoutError',
  'MongoNetworkTimeoutError',
]);

export function notFoundHandler(req, res, next) {
  next(new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`));
}

export function errorHandler(err, req, res, next) {
  let statusCode = err.statusCode || 500;
  let message = err.message || 'Internal server error';
  let errors = err.errors || null;

  if (err.name === 'ValidationError') {
    statusCode = 400;
    const msgs = Object.values(err.errors || {}).map((e) => e.message);
    message = msgs[0] || 'Database validation failed';
    errors = msgs;
  } else if (err.code === 11000) {
    statusCode = 409;
    const field = Object.keys(err.keyValue || {})[0] || 'field';
    message = `Duplicate value for ${field}. Please use a different value.`;
  } else if (err.name === 'CastError') {
    statusCode = 400;
    message = `Invalid ${err.path || 'identifier'} format.`;
  } else if (err.name === 'MulterError') {
    statusCode = 400;
    message = err.message || 'File upload error';
  } else if (TRANSIENT_DB_ERROR_NAMES.has(err.name) || err.name === 'MongoServerError') {
    statusCode = TRANSIENT_DB_ERROR_NAMES.has(err.name) ? 503 : 500;
    message =
      statusCode === 503
        ? 'Database service temporarily unavailable. Please try again.'
        : 'A database error occurred while processing your request.';
  }

  // Never leak raw DB internals or URIs to clients on unexpected 500s
  if (statusCode >= 500 && !err.isOperational && env.NODE_ENV === 'production') {
    message =
      statusCode === 503
        ? 'Database service temporarily unavailable. Please try again.'
        : 'Internal server error';
  }

  if (env.NODE_ENV !== 'test' && statusCode >= 500) {
    console.error('[ServerError]', {
      name: err.name,
      code: err.code,
      statusCode,
      message: String(err.message || '').replace(
        /mongodb(\+srv)?:\/\/[^@\s]+@/gi,
        'mongodb$1://<redacted>@'
      ),
    });
  }

  res.status(statusCode).json({
    success: false,
    message,
    ...(errors ? { errors } : {}),
    ...(env.NODE_ENV === 'development' && statusCode >= 500 ? { stack: err.stack } : {}),
  });
}
