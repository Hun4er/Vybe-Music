import { Router } from 'express';
export function healthRoutes(database) {
  const router = Router();
  router.get('/health', (_req, res) =>
    res.json({ success: true, data: { status: 'ok', service: 'vybe-api' } }),
  );
  router.get('/ready', async (_req, res) => {
    let connected = false;
    try {
      connected = await database.ready();
    } catch {
      /* Dependency failure is not readiness. */
    }
    res.status(connected ? 200 : 503).json({
      success: connected,
      data: {
        status: connected ? 'ready' : 'not_ready',
        dependencies: { mongodb: connected ? 'connected' : 'unavailable' },
      },
    });
  });
  return router;
}
