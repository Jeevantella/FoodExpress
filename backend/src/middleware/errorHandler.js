import { env } from '../config/env.js';

export function errorHandler(err, _req, res, _next) {
  console.error('[FoodExpress Error]', err.message);
  const status = err.statusCode || 500;
  const message =
    status >= 500 && env.isProduction
      ? 'An unexpected internal error occurred. Please try again.'
      : err.message || 'Internal server error';

  res.status(status).json({ error: message });
}
