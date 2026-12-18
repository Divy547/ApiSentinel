import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { openApiSpec } from '../openapi/spec.js';

// Swagger UI is loaded from a CDN, pinned to one version and checked against these hashes: the browser
// refuses a file that differs by a single byte. To upgrade, change the version and recompute the hashes
// (`openssl dgst -sha384 -binary <file> | openssl base64 -A`).
const SWAGGER_UI_VERSION = '5.36.0';
const CDN = `https://cdn.jsdelivr.net/npm/swagger-ui-dist@${SWAGGER_UI_VERSION}`;
const CSS_INTEGRITY = 'sha384-z/AtSaOHGn5MJ5auAHXUypohywlIWLBZo1jeGmhdpVIbCnFhxAH92cwdV41oyINc';
const JS_INTEGRITY = 'sha384-fUpRgC19yPykTqzdrUbdAg8NTiu16NEKf9U12J+IJWCg8/1mEI8f2+PEIz60Wyd+';

// The page runs no inline script, so scripts may come only from this server and the pinned CDN.
const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self' https://cdn.jsdelivr.net",
  "style-src https://cdn.jsdelivr.net 'unsafe-inline'", // Swagger UI sets inline styles
  "img-src 'self' data:",
  "font-src https://cdn.jsdelivr.net data:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>API Sentinel API docs</title>
  <link rel="stylesheet" href="${CDN}/swagger-ui.css" integrity="${CSS_INTEGRITY}" crossorigin="anonymous">
</head>
<body>
  <div id="swagger-ui"></div>
  <noscript>The API description is at <a href="/api/openapi.json">/api/openapi.json</a>.</noscript>
  <script src="${CDN}/swagger-ui-bundle.js" integrity="${JS_INTEGRITY}" crossorigin="anonymous"></script>
  <script src="/api/docs/init.js"></script>
</body>
</html>
`;

const INIT_SCRIPT = `window.ui = SwaggerUIBundle({
  url: '/api/openapi.json',
  dom_id: '#swagger-ui',
  deepLinking: true,
  validatorUrl: null,
  docExpansion: 'list',
});
`;

/** The API description and its docs page: public, cheap and cacheable. Mounted at /api. */
export function createDocsRouter() {
  const router = Router();
  router.use(
    ['/openapi.json', '/docs'],
    rateLimit({
      windowMs: 60 * 1000,
      limit: 120,
      standardHeaders: true,
      legacyHeaders: false,
      message: { message: 'Too many requests. Please slow down.' },
    })
  );

  router.get('/openapi.json', (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300').json(openApiSpec);
  });
  router.get('/docs', (_req, res) => {
    res.set({ 'Content-Security-Policy': CONTENT_SECURITY_POLICY, 'Cache-Control': 'public, max-age=300' }).type('html').send(PAGE);
  });
  router.get('/docs/init.js', (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300').type('js').send(INIT_SCRIPT);
  });
  return router;
}
