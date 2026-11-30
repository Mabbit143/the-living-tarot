'use strict';

/**
 * Hosted reader proxy — GET/POST /api/reader/gemini-key (Vercel serverless).
 *
 * The hosted proxy holds the Gemini key server-side, so this endpoint never
 * accepts a user key:
 * - GET returns { configured: true } iff GEMINI_API_KEY is set, else
 *   { configured: false }.
 * - POST (or any other method) returns 405.
 *
 * Same auth and CORS posture as /api/reader/gemini: a shared secret
 * (PROXY_SHARED_SECRET) is required on every request, and an unset secret
 * fails closed with 503. See api/reader/gemini.js and proxy/README.md.
 */

const crypto = require('node:crypto');

function send(res, status, body) {
  // Count-only logging: status codes, never request or response contents.
  console.log(`reader-proxy status=${status}`);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function proxySecret() {
  return process.env.PROXY_SHARED_SECRET || '';
}

/** Returns null when the request is authorized, else { status, error }.
 * Unset secret fails closed: everything is refused with 503, never open. */
function checkAuth(req) {
  const secret = proxySecret();
  if (!secret) return { status: 503, error: 'The reader proxy is not configured.' };
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
  const a = Buffer.from(token, 'utf8');
  const b = Buffer.from(secret, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { status: 401, error: 'Unauthorized.' };
  }
  return null;
}

function allowedOrigins() {
  return (process.env.TAROT_ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
}

/** Returns true when the request's Origin is acceptable. Requests with no
 * Origin header are allowed (native/WebView clients send none). A present
 * Origin not on the allowlist is refused; when allowed it is reflected back.
 * Call before auth so preflights (which carry no Authorization) can answer. */
function applyCors(req, res) {
  const origin = req.headers.origin;
  if (!origin) return true;
  if (allowedOrigins().includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    return true;
  }
  return false;
}

async function handler(req, res) {
  if (!applyCors(req, res)) return send(res, 403, { error: 'Origin not allowed.' });
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Max-Age', '86400');
    res.writeHead(204);
    return res.end();
  }
  const authError = checkAuth(req);
  if (authError) return send(res, authError.status, { error: authError.error });
  if (req.method === 'GET') {
    return send(res, 200, { configured: Boolean(process.env.GEMINI_API_KEY) });
  }
  return send(res, 405, { error: 'Gemini keys are managed on the server. This endpoint does not accept keys.' });
}

module.exports = handler;
