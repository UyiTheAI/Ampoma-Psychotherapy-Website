const defaultAllowedOrigins = [
  'https://ampomapsychotherapy.ca',
  'https://www.ampomapsychotherapy.ca',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

const submissionsByIp = new Map();
const submissionWindowMs = 10 * 60 * 1000;
const submissionLimit = 5;

function getAllowedOrigins(request) {
  const allowed = new Set([
    ...defaultAllowedOrigins,
    ...(process.env.ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  ]);

  const host = request.headers?.host;
  if (typeof host === 'string' && host.trim()) {
    allowed.add(`https://${host.trim()}`);
  }

  return allowed;
}

function getClientIp(request) {
  const forwarded = request.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return request.socket?.remoteAddress || 'unknown';
}

function parseBody(body) {
  if (typeof body === 'string') {
    if (Buffer.byteLength(body, 'utf8') > 20 * 1024) {
      return { error: 'payload_too_large' };
    }
    try {
      return { data: JSON.parse(body) };
    } catch {
      return { error: 'invalid_submission' };
    }
  }
  return { data: body };
}

export default async function handler(request, response) {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('X-Frame-Options', 'DENY');
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  response.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  if (request.headers?.['x-forwarded-proto'] === 'https') {
    response.setHeader('Strict-Transport-Security', 'max-age=31536000');
  }

  const origin = request.headers?.origin;
  const allowedOrigins = getAllowedOrigins(request);

  if (origin && !allowedOrigins.has(origin)) {
    return response.status(403).json({ error: 'origin_not_allowed' });
  }

  if (origin) {
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Vary', 'Origin');
    response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }

  if (request.method === 'OPTIONS') {
    return response.status(204).end();
  }

  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST, OPTIONS');
    return response.status(405).json({ error: 'method_not_allowed' });
  }

  const parsed = parseBody(request.body);
  if (parsed.error === 'payload_too_large') {
    return response.status(413).json({ error: 'payload_too_large' });
  }
  const details = parsed.data;
  if (parsed.error || !details || typeof details !== 'object' || Array.isArray(details)) {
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
  const ipAddress = getClientIp(request);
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
        subject: `New website contact message from ${name}`,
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
}
