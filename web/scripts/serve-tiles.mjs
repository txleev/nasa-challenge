// Tiny static server for local .pmtiles with HTTP Range + CORS. No dependencies.
// Usage: node scripts/serve-tiles.mjs <dir> <port>
// If <name>.pmtiles is missing but <name>-qs.pmtiles exists, serves the quick-start file instead.
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { join, resolve, normalize, sep } from 'node:path';

const dir = resolve(process.argv[2] ?? '../tiles/out');
const port = Number(process.argv[3] ?? 8787);

createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Range, If-Match');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, ETag');
  if (req.method === 'OPTIONS') return res.writeHead(204).end();
  // Sub-folders allowed (e.g. atmo/marci/<day>.pmtiles), but never outside `dir`.
  const name = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^[/\\]+/, '');
  let file = resolve(dir, name);
  if (!file.startsWith(resolve(dir) + sep)) return res.writeHead(403).end();
  if (!existsSync(file)) file = join(dir, name.replace(/\.pmtiles$/, '-qs.pmtiles'));
  if (!name.endsWith('.pmtiles') || !existsSync(file)) return res.writeHead(404).end();
  const size = statSync(file).size;
  const etag = `"${size}-${statSync(file).mtimeMs}"`;
  const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
  const headers = { 'Content-Type': 'application/octet-stream', 'Accept-Ranges': 'bytes', ETag: etag };
  if (!m) { res.writeHead(200, { ...headers, 'Content-Length': size }); return createReadStream(file).pipe(res); }
  const start = Number(m[1]);
  const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
  createReadStream(file, { start, end }).pipe(res);
}).listen(port, () => console.log(`tiles: ${dir} -> http://localhost:${port}`));
