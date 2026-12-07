import { ApiError } from '../utils/ApiError.js';

export function validateRequest(schemas = {}) {
  return (req, res, next) => {
    try {
      if (schemas.body) {
        const result = schemas.body.safeParse(req.body);
        if (!result.success) {
          const details = result.error.issues.map((i) => ({
            field: i.path.join('.'),
            message: i.message,
          }));
          return next(new ApiError(400, details[0]?.message || 'Validation failed', details));
        }
        req.body = result.data;
      }

      if (schemas.query) {
        const result = schemas.query.safeParse(req.query);
        if (!result.success) {
          const details = result.error.issues.map((i) => ({
            field: i.path.join('.'),
            message: i.message,
          }));
          return next(new ApiError(400, details[0]?.message || 'Invalid query parameters', details));
        }
        req.query = result.data;
      }

      if (schemas.params) {
        const result = schemas.params.safeParse(req.params);
        if (!result.success) {
          const details = result.error.issues.map((i) => ({
            field: i.path.join('.'),
            message: i.message,
          }));
          return next(new ApiError(400, details[0]?.message || 'Invalid route parameters', details));
        }
        req.params = result.data;
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}
