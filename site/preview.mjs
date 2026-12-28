// Serves the built website on this machine: node site/preview.mjs [port]
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';

const DIST = join(import.meta.dirname, 'dist');
const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

// The URL parser has already taken every ".." out of the path, so it cannot leave the folder.
function fileFor(url) {
  const { pathname } = new URL(url, 'http://localhost');
  const file = join(DIST, pathname.endsWith('/') ? `${pathname}index.html` : pathname);
  return statSync(file, { throwIfNoEntry: false })?.isFile() ? file : null;
}

function serve(request, response) {
  const file = fileFor(request.url);
  if (!file) {
    response.writeHead(404, { 'content-type': 'text/plain' }).end('Not found\n');
    return;
  }
  response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
}

if (!existsSync(join(DIST, 'index.html'))) {
  console.error('There is no site/dist yet. Run npm run site:build first.');
  process.exit(1);
}
const port = Number(process.argv[2] ?? 4791);
createServer(serve).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/`));
