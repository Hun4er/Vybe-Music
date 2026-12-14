import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const archive = path.join(root, 'docs/design/references/stitch-exploration');
let htmlCount = 0;
let pngCount = 0;
for (const concept of ['a', 'b', 'c', 'd']) {
  const files = await fs.readdir(path.join(archive, 'concept-' + concept));
  htmlCount += files.filter((file) => file.endsWith('.html')).length;
  pngCount += files.filter((file) => file.endsWith('.png')).length;
}
assert.equal(htmlCount, 8);
assert.equal(pngCount, 8);
await fs.access(
  path.join(root, 'docs/design/references/approved/vybe-approved-design.png'),
);
const index = await fs.readFile(path.join(archive, 'index.html'), 'utf8');
const links = [...index.matchAll(/(?:href|src)="(concept-[^"]+)"/g)];
for (const [, link] of links) await fs.access(path.join(archive, link));
const artwork = JSON.parse(
  await fs.readFile(path.join(root, 'client/src/data/artwork.json'), 'utf8'),
);
for (const asset of Object.values(artwork).flat()) {
  await fs.access(path.join(root, 'client/public', asset.src));
}
for (const directory of ['client/src', 'server/src']) {
  const files = await fs.readdir(path.join(root, directory), {
    recursive: true,
  });
  assert.equal(files.filter((file) => /\.tsx?$/.test(file)).length, 0);
}
console.log(
  'References verified: 8 HTML, 8 PNG, approved image, ' +
    links.length +
    ' gallery links.',
);
console.log(
  'Local artwork verified: ' +
    Object.values(artwork).flat().length +
    ' images. Application source is JavaScript/JSX only.',
);
for (const endpoint of ['health', 'ready']) {
  const response = await fetch('http://127.0.0.1:5000/api/v1/' + endpoint, {
    signal: AbortSignal.timeout(5000),
  });
  console.log(
    'GET /api/v1/' + endpoint + ': ' + response.status,
    await response.json(),
  );
}
