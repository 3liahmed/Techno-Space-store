// The Express app (no server start here) – used by src/server.js locally and api/index.js on Vercel.
const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');

const config = require('./config');
const { forceHttps, securityHeaders } = require('./middleware/security');
const { locals } = require('./middleware/locals');
const { loadUser } = require('./middleware/userAuth');

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(forceHttps);
app.use(securityHeaders());
app.use(cookieParser());
app.use(express.json({ limit: '50kb' }));
app.use(express.urlencoded({ extended: false, limit: '50kb' }));
// Local picture uploads (only used when Vercel Blob is not configured)
if (!config.blobEnabled) {
  app.use(
    '/uploads',
    express.static(config.uploadDir, { maxAge: config.isProd ? '30d' : 0, dotfiles: 'deny', index: false })
  );
}
app.use(
  express.static(path.join(__dirname, '..', 'public'), {
    maxAge: config.isProd ? '7d' : 0,
    dotfiles: 'deny',
    index: false,
  })
);
app.use(locals);
app.use(loadUser);
app.use(require('./services/stats').trackVisits);

app.use('/api', require('./routes/api'));
app.use('/admin', require('./routes/admin'));
app.use('/account', require('./routes/account'));
app.use('/', require('./routes/shop'));

app.get('/robots.txt', (req, res) => res.type('text/plain').send('User-agent: *\nDisallow: /admin\nDisallow: /order/\nDisallow: /account\n'));

// 404
app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Not found' });
  res.status(404).render('shop/error', { code: 404 });
});

// 500 – never leak stack traces to visitors
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  if (req.path.startsWith('/api/')) return res.status(500).json({ error: 'Server error' });
  res.status(500).render('shop/error', { code: 500 });
});

module.exports = app;
