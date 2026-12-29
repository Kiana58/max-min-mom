// Builds the site and serves it on this computer, like GitHub Pages does.
// Always in demo mode, so trying things out never touches real comments or votes.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { build } from './build.mjs';

const port = Number(process.env.PORT ?? 4173);
const community = process.env.COMMUNITY_CONFIG ? JSON.parse(await readFile(process.env.COMMUNITY_CONFIG, 'utf8')) : { mode: 'demo' };
const { out, base } = await build({ out: process.env.OUT_DIR, community });
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain' };

createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (pathname === '/' && base !== '/') return res.writeHead(302, { location: base }).end();
  try {
    if (!pathname.startsWith(base)) throw new Error('outside the site');
    let file = join(out, normalize(decodeURIComponent(pathname.slice(base.length - 1))));
    if (!file.startsWith(out)) throw new Error('outside the site');
    if ((await stat(file)).isDirectory()) {
      if (!pathname.endsWith('/')) return res.writeHead(301, { location: `${pathname}/` }).end();
      file = join(file, 'index.html');
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(await readFile(file));
  } catch {
    res.writeHead(404, { 'content-type': TYPES['.html'] }).end(await readFile(join(out, '404.html')));
  }
}).listen(port, '127.0.0.1', () => console.log(`\nPreview ready: http://localhost:${port}${base}\nPress Ctrl+C to stop.`));
