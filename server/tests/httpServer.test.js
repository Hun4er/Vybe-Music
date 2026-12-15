import { once } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { startHttpServer } from '../src/httpServer.js';

describe('HTTP startup', () => {
  it('reports success only after binding and explains an occupied port', async () => {
    const logger = { info: vi.fn(), error: vi.fn() };
    const owner = startHttpServer({
      app: (_req, res) => res.end('ok'),
      port: 0,
      logger,
      onError: vi.fn(),
    });
    let duplicate;
    try {
      await once(owner, 'listening');
      expect(logger.info).toHaveBeenCalledOnce();
      const failedLogger = { info: vi.fn(), error: vi.fn() };
      const onError = vi.fn();
      duplicate = startHttpServer({
        app: (_req, res) => res.end('duplicate'),
        port: owner.address().port,
        logger: failedLogger,
        onError,
      });
      const [error] = await once(duplicate, 'error');
      expect(error.code).toBe('EADDRINUSE');
      expect(onError).toHaveBeenCalledWith(error);
      expect(failedLogger.info).not.toHaveBeenCalled();
      expect(failedLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('already in use (EADDRINUSE)'),
      );
      expect(owner.listening).toBe(true);
    } finally {
      duplicate?.close();
      await new Promise((resolve) => owner.close(resolve));
    }
  });
});
