import { ApiError } from '../utils/ApiError.js';
export function notFound(_req, res) {
  res.status(404).json({
    success: false,
    error: { code: 'NOT_FOUND', message: 'Endpoint not found' },
  });
}
export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  if (error instanceof ApiError) {
    return res.status(error.status).json({
      success: false,
      error: { code: error.code, message: error.message },
    });
  }
  if (error.code === 11000)
    return res.status(409).json({
      success: false,
      error: { code: 'CONFLICT', message: 'Resource already exists' },
    });
  const status =
    error.type === 'entity.too.large'
      ? 413
      : error.type === 'entity.parse.failed'
        ? 400
        : error.status === 403
          ? 403
          : 500;
  const messages = {
    400: ['INVALID_JSON', 'Request body is not valid JSON'],
    403: ['ORIGIN_NOT_ALLOWED', 'Origin not allowed'],
    413: ['PAYLOAD_TOO_LARGE', 'Request body exceeds the limit'],
    500: ['INTERNAL_ERROR', 'An unexpected error occurred'],
  };
  const [code, message] = messages[status];
  req.app.locals.logger.error({
    event: 'request_failed',
    requestId: req.id,
    status,
    code,
  });
  res.status(status).json({ success: false, error: { code, message } });
}
