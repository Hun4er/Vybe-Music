import { createServer } from 'node:http';

export function startHttpServer({ app, port, logger = console, onError }) {
  const server = createServer(app);
  server.once('listening', () =>
    logger.info('VYBE API listening on port ' + server.address().port),
  );
  server.on('error', (error) => {
    logger.error(
      error.code === 'EADDRINUSE'
        ? `HTTP server could not start: port ${port} is already in use (EADDRINUSE). Run only one VYBE API instance; npm run dev already starts the API.`
        : error.code === 'EACCES'
          ? `HTTP server could not start: permission denied for port ${port} (EACCES).`
          : 'HTTP server encountered a listener error.',
    );
    onError(error);
  });
  server.listen(port);
  return server;
}
