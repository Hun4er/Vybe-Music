import { randomUUID } from 'node:crypto';
export function requestLogger(logger) {
  return (req, res, next) => {
    req.id = randomUUID();
    const start = performance.now();
    res.setHeader('X-Request-Id', req.id);
    res.on('finish', () =>
      logger.info({
        event: 'request',
        requestId: req.id,
        method: req.method,
        status: res.statusCode,
        durationMs: Math.round(performance.now() - start),
      }),
    );
    next();
  };
}
