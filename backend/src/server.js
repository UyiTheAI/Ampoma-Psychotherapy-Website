import express from 'express';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { siteContent } from '../../shared/site-content.js';

const app = express();
app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS ?? 0));

app.use((request, response, next) => {
  response.set('X-Content-Type-Options', 'nosniff');
  response.set('X-Frame-Options', 'DENY');
  response.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  response.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  if (request.secure) {
    response.set('Strict-Transport-Security', 'max-age=31536000');
  }
  return next();
});

app.use(express.json({ limit: '20kb' }));

const defaultAllowedOrigins = ['http://localhost:5173', 'http://127.0.0.1:5173'];
const allowedOrigins = new Set([
  ...defaultAllowedOrigins,
  ...(process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
]);
const submissionsByIp = new Map();
const submissionWindowMs = 10 * 60 * 1000;
const submissionLimit = 5;

app.use((request, response, next) => {
  const origin = request.get('origin');
  if (origin && !allowedOrigins.has(origin)) {
    return response.status(403).json({ error: 'origin_not_allowed' });
  }

  if (origin) {
    response.set('Access-Control-Allow-Origin', origin);
    response.set('Vary', 'Origin');
    response.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    response.set('Access-Control-Allow-Headers', 'Content-Type');
  }

  if (request.method === 'OPTIONS') {
    return response.sendStatus(204);
  }

  return next();
});

app.get('/api/healthz', (_request, response) => {
  response.json({ status: 'ok' });
});

app.get('/api/site-content', (_request, response) => {
  response.json(siteContent);
});

app.post('/api/contact', async (request, response) => {
  const details = request.body;
  if (!details || typeof details !== 'object' || Array.isArray(details)) {
    return response.status(400).json({ error: 'invalid_submission' });
  }

  // Quietly accept automated honeypot submissions without sending email.
  if (typeof details.website === 'string' && details.website.trim()) {
    return response.status(200).json({ success: true });
  }

  const name = typeof details.name === 'string' ? details.name.trim() : '';
  const email = typeof details.email === 'string' ? details.email.trim() : '';
  const message = typeof details.message === 'string' ? details.message.trim() : '';
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

  if (!name || name.length > 150 || !validEmail || email.length > 254 || !message || message.length > 5000) {
    return response.status(400).json({ error: 'invalid_submission' });
  }

  const now = Date.now();
  const ipAddress = request.ip || request.socket.remoteAddress || 'unknown';
  const previousWindow = submissionsByIp.get(ipAddress);
  if (previousWindow && previousWindow.resetAt > now && previousWindow.count >= submissionLimit) {
    return response.status(429).json({ error: 'rate_limited' });
  }

  submissionsByIp.set(
    ipAddress,
    previousWindow && previousWindow.resetAt > now
      ? { count: previousWindow.count + 1, resetAt: previousWindow.resetAt }
      : { count: 1, resetAt: now + submissionWindowMs },
  );

  if (submissionsByIp.size > 2000) {
    for (const [key, window] of submissionsByIp) {
      if (window.resetAt <= now) submissionsByIp.delete(key);
    }
  }

  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.CONTACT_FROM_EMAIL;
  if (!apiKey || !from) {
    return response.status(503).json({ error: 'email_service_not_configured' });
  }

  const emailText = Object.entries(details)
    .filter(([key, value]) => key !== 'website' && typeof value === 'string' && value.trim())
    .map(([key, value]) => `${key === 'name' ? 'Name' : key === 'email' ? 'Email' : key === 'message' ? 'Message' : key}: ${value.trim()}`)
    .join('\n\n');

  try {
    const providerResponse = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: ['estheraa.therapy@gmail.com'],
        reply_to: email,
        subject: 'New website contact message',
        text: emailText,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!providerResponse.ok) {
      console.error(`Email provider rejected a contact message (HTTP ${providerResponse.status}).`);
      return response.status(502).json({ error: 'email_delivery_failed' });
    }

    return response.status(200).json({ success: true });
  } catch {
    console.error('Email provider request failed while sending a contact message.');
    return response.status(502).json({ error: 'email_delivery_failed' });
  }
});

const port = Number(process.env.PORT ?? 5000);
const isDirectRun =
  process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  app.listen(port, '0.0.0.0', () => {
    console.info(`Ampoma API listening on port ${port}`);
  });
}

export { app };
