// Starts the store on your PC or on a normal server (Render, VPS…).
// On Vercel this file is NOT used – Vercel loads api/index.js instead.
const fs = require('fs');
const http = require('http');
const https = require('https');
const config = require('./config');
const prisma = require('./lib/prisma');
const app = require('./app');

function start() {
  const { keyPath, certPath, redirectPort } = config.ssl;
  if (keyPath && certPath) {
    // Node serves HTTPS itself; a small HTTP server only redirects to HTTPS.
    const creds = { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) };
    https.createServer(creds, app).listen(config.port, () => console.log(`HTTPS on port ${config.port}`));
    http
      .createServer((req, res) => {
        const target = new URL(req.url || '/', config.publicUrl);
        target.protocol = 'https:';
        res.writeHead(301, { Location: target.toString() });
        res.end();
      })
      .listen(redirectPort, () => console.log(`HTTP→HTTPS redirect on port ${redirectPort}`));
  } else {
    app.listen(config.port, () => {
      console.log(`${config.store.name} running on ${config.publicUrl} (port ${config.port})`);
      if (!config.forceHttps) console.log('⚠ FORCE_HTTPS is off – fine for local testing only.');
    });
  }
}

start();

process.on('SIGTERM', async () => {
  await prisma.$disconnect();
  process.exit(0);
});
