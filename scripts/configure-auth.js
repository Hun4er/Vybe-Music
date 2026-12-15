import { randomBytes } from 'node:crypto';
import { readFile, appendFile, writeFile } from 'node:fs/promises';
import dotenv from 'dotenv';
const path = new URL('../server/.env', import.meta.url);
const existing = await readFile(path, 'utf8');
const parsed = dotenv.parse(existing);
if (parsed.JWT_ACCESS_SECRET) {
  console.info('JWT signing secret already configured; preserved unchanged.');
} else if (/^\s*JWT_ACCESS_SECRET\s*=/m.test(existing)) {
  await writeFile(
    path,
    existing.replace(
      /^\s*JWT_ACCESS_SECRET\s*=.*$/m,
      'JWT_ACCESS_SECRET=' + randomBytes(48).toString('hex'),
    ),
  );
  console.info(
    'Empty signing secret configured securely; value not displayed.',
  );
} else {
  await appendFile(
    path,
    '\nJWT_ACCESS_SECRET=' + randomBytes(48).toString('hex') + '\n',
  );
  console.info(
    'Cryptographically random JWT signing secret added to ignored server/.env; value not displayed.',
  );
}
