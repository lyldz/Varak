const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { once } = require('node:events');

const types = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.woff2': 'font/woff2', '.epub': 'application/epub+zip',
};

async function serveVarak(root, options = {}) {
  const prefix = '/Varak/';
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith(prefix)) {
      res.writeHead(404).end();
      return;
    }
    const name = url.pathname.slice(prefix.length) || 'index.html';
    if (options.intercept?.(name, req, res)) return;
    try {
      const data = await fs.readFile(path.join(root, name));
      const body = options.transform?.(name, data) ?? data;
      res.writeHead(200, {
        'Content-Type': types[path.extname(name)] || 'application/octet-stream',
        'Cache-Control': options.cacheControl || 'no-store',
      }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: `http://127.0.0.1:${server.address().port}${prefix}`,
    async close() {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    },
  };
}

module.exports = { serveVarak };
