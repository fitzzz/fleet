// Serves the built website on this machine as GitHub Pages does, compressed and with its own page for a missing address:
//   node site/preview.mjs [port] [folder]
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const folder = resolve(process.argv[3] ?? join(import.meta.dirname, 'dist'));
const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml',
};

const kindOf = (path) => {
  const found = statSync(path, { throwIfNoEntry: false });
  return found?.isFile() ? 'file' : found?.isDirectory() ? 'folder' : null;
};

// The URL parser has already taken every ".." out of the path, so it cannot leave the folder.
function serve(request, response) {
  const { pathname } = new URL(request.url, 'http://localhost');
  const path = join(folder, pathname);
  if (kindOf(path) === 'folder' && !pathname.endsWith('/')) {
    response.writeHead(301, { location: `${pathname}/` }).end();
    return;
  }
  const file = pathname.endsWith('/') ? join(path, 'index.html') : path;
  if (kindOf(file) === 'file') send(request, response, 200, file);
  else send(request, response, 404, join(folder, '404.html'));
}

function send(request, response, status, file) {
  const type = TYPES[extname(file)] ?? 'application/octet-stream';
  const headers = { 'content-type': type };
  let body = readFileSync(file);
  if (/text|svg|xml/.test(type) && /\bgzip\b/.test(request.headers['accept-encoding'] ?? '')) {
    headers['content-encoding'] = 'gzip';
    body = gzipSync(body);
  }
  response.writeHead(status, headers).end(body);
}

if (!existsSync(join(folder, 'index.html'))) {
  console.error(`There is no website in ${folder}. Run npm run site:build first.`);
  process.exit(1);
}
const port = Number(process.argv[2] ?? 4791);
createServer(serve).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/`));
