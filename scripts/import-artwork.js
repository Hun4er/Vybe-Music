import fs from 'node:fs/promises';
import path from 'node:path';
const root = process.cwd();
const output = path.join(root, 'client/public/artwork');
await fs.mkdir(output, { recursive: true });
const manifest = {};
for (const [key, filename] of Object.entries({
  home: 'a1-cinematic-immersive-home.html',
  session: 'a2-cinematic-immersive-vibe-session.html',
})) {
  const html = await fs.readFile(
    path.join(
      root,
      'docs/design/references/stitch-exploration/concept-a',
      filename,
    ),
    'utf8',
  );
  manifest[key] = [];
  const tags = [...html.matchAll(/<img\b[^>]+>/g)];
  for (const [index, match] of tags.entries()) {
    const src = match[0].match(/src="([^"]+)"/)?.[1];
    const alt = match[0].match(/alt="([^"]*)"/)?.[1].replaceAll('&amp;', '&');
    if (!src || !src.startsWith('https://lh3.googleusercontent.com/')) continue;
    const name = key + '-' + index + '.jpg';
    const response = await fetch(src, { signal: AbortSignal.timeout(20000) });
    if (
      !response.ok ||
      !response.headers.get('content-type')?.startsWith('image/')
    )
      throw new Error('Artwork download failed for ' + name);
    await fs.writeFile(
      path.join(output, name),
      Buffer.from(await response.arrayBuffer()),
    );
    manifest[key].push({ src: '/artwork/' + name, alt, source: src });
  }
}
await fs.mkdir(path.join(root, 'client/src/data'), { recursive: true });
await fs.writeFile(
  path.join(root, 'client/src/data/artwork.json'),
  JSON.stringify(manifest, null, 2) + '\n',
);
console.log(
  'Imported selected Concept A artwork:',
  Object.values(manifest).flat().length,
);
