import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream';

const root = fileURLToPath(new URL('.', import.meta.url));
const dashboard = join(root, 'dashboard', 'dist');
const contentTypes = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.webp', 'image/webp'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.woff2', 'font/woff2'],
]);

function reply(res, status, message, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...headers });
  res.end(message);
}

function forward(req, res, path) {
  const upstream = request({
    hostname: '127.0.0.1',
    port: 3001,
    method: req.method,
    path,
    headers: req.headers,
  }, (response) => {
    res.writeHead(response.statusCode, response.headers);
    pipeline(response, res, () => {});
  });
  upstream.on('error', () => {
    if (!res.headersSent && !res.destroyed) {
      reply(res, 502, 'The local ProNoobs API is unavailable. Start it on port 3001.');
    } else {
      res.destroy();
    }
  });
  res.on('close', () => {
    if (!res.writableFinished) upstream.destroy();
  });
  req.pipe(upstream);
}

function staticFile(pathname) {
  if (pathname === '/' || pathname === '/index.html') return join(root, 'index.html');
  if (/^\/(?:index\.js|styles\.css|assets\/[\w-]+\.[\w]+)$/.test(pathname)) return join(root, pathname);
  if (/^\/dashboard\/assets\/[\w.-]+\.[\w]+$/.test(pathname)) {
    return join(dashboard, pathname.slice('/dashboard/'.length));
  }
  if (pathname.startsWith('/dashboard/') && !pathname.startsWith('/dashboard/assets/')) {
    return join(dashboard, 'index.html');
  }
}

async function serve(req, res) {
  const { pathname, search } = new URL(req.url, 'http://localhost:3000');
  if (/^\/(?:api|auth|uploads)(?:\/|$)/.test(pathname)) {
    return forward(req, res, pathname + search);
  }
  if (!['GET', 'HEAD'].includes(req.method)) {
    return reply(res, 405, 'Method not allowed.', { Allow: 'GET, HEAD' });
  }
  if (pathname === '/dashboard') return reply(res, 308, '', { Location: '/dashboard/' + search });

  const file = staticFile(pathname);
  if (!file) return reply(res, 404, 'Not found.');
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) {
    if (file === join(dashboard, 'index.html')) {
      return reply(res, 503, 'Build the dashboard with pnpm --dir dashboard build.');
    }
    return reply(res, 404, 'Not found.');
  }
  res.writeHead(200, {
    'Cache-Control': 'no-store',
    'Content-Length': info.size,
    'Content-Type': contentTypes.get(extname(file)) || 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') return res.end();
  pipeline(createReadStream(file), res, () => {});
}

createServer((req, res) => {
  serve(req, res).catch(() => {
    if (!res.headersSent) reply(res, 500, 'Could not serve the request.');
    else res.destroy();
  });
}).listen(3000, '127.0.0.1', () => console.log('ProNoobs preview at http://localhost:3000'));
