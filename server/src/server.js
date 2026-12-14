import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { parseEnv } from './config/env.js';
import { createDatabase } from './config/database.js';
import { createApp } from './app.js';
dotenv.config({
  path: fileURLToPath(new URL('../.env', import.meta.url)),
  quiet: true,
});
let config;
try {
  config = parseEnv(process.env);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
const database = createDatabase();
const connecting = database
  .connect(config.MONGODB_URI)
  .then((connected) => {
    console.info(
      connected
        ? 'MongoDB connected'
        : 'MongoDB not configured; readiness returns 503',
    );
  })
  .catch(() =>
    console.error(
      'MongoDB connection failed; readiness returns 503. Check server environment and database availability.',
    ),
  );
const app = createApp({ config, database });
const server = app.listen(config.PORT, () =>
  console.info('VYBE API listening on port ' + config.PORT),
);
server.on('error', () => {
  console.error('HTTP server could not start; check port availability.');
  shutdown(1);
});
let closing = false;
async function shutdown(code = 0) {
  if (closing) return;
  closing = true;
  const deadline = setTimeout(() => process.exit(1), 10_000);
  deadline.unref();
  server.close(async () => {
    await connecting;
    await database.close();
    clearTimeout(deadline);
    process.exit(code);
  });
  server.closeIdleConnections();
}
process.on('SIGINT', () => shutdown());
process.on('SIGTERM', () => shutdown());
