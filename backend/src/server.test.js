import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, before, test } from 'node:test';

process.env.RESEND_API_KEY = 'test-key-not-a-real-credential';
process.env.CONTACT_FROM_EMAIL = 'Ampoma Psychotherapy <contact@example.org>';
process.env.ALLOWED_ORIGINS = 'http://localhost:5173';

const realFetch = globalThis.fetch;
const providerRequests = [];
let providerStatus = 200;

globalThis.fetch = async (url, options) => {
  if (String(url) !== 'https://api.resend.com/emails') {
    return realFetch(url, options);
  }

  providerRequests.push({
    url: String(url),
    options,
    body: JSON.parse(options.body),
  });
  return new Response('{}', { status: providerStatus });
};

const { app } = await import('./server.js');
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const serverUrl = `http://127.0.0.1:${server.address().port}`;

before(() => {
  providerRequests.length = 0;
  providerStatus = 200;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  globalThis.fetch = realFetch;
});

test('sends every contact field to Esther with the visitor as reply-to', async () => {
  const response = await realFetch(`${serverUrl}/api/contact`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:5173',
    },
    body: JSON.stringify({
      name: 'Avery Example',
      email: 'avery@example.com',
      message: 'Please contact me about a consultation.',
      phone: '555-0100',
      website: '',
    }),
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { success: true });
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.equal(response.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(providerRequests.length, 1);
  assert.deepEqual(providerRequests[0].body.to, ['estheraa.therapy@gmail.com']);
  assert.equal(providerRequests[0].body.reply_to, 'avery@example.com');
  assert.match(providerRequests[0].body.text, /Avery Example/);
  assert.match(providerRequests[0].body.text, /avery@example\.com/);
  assert.match(providerRequests[0].body.text, /Please contact me about a consultation\./);
  assert.match(providerRequests[0].body.text, /phone: 555-0100/);
  assert.doesNotMatch(providerRequests[0].body.text, /Leave this field empty|website:/);
});

test('rejects invalid contact details without sending an email', async () => {
  const requestCount = providerRequests.length;
  const response = await realFetch(`${serverUrl}/api/contact`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:5173',
    },
    body: JSON.stringify({
      name: 'Avery Example',
      email: 'not-an-email',
      message: 'Hello',
    }),
  });

  assert.equal(response.status, 400);
  assert.equal(providerRequests.length, requestCount);
});

test('reports provider delivery failures instead of showing success', async () => {
  providerStatus = 503;
  const response = await realFetch(`${serverUrl}/api/contact`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:5173',
    },
    body: JSON.stringify({
      name: 'Avery Example',
      email: 'avery@example.com',
      message: 'Hello',
    }),
  });

  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: 'email_delivery_failed' });
  providerStatus = 200;
});

test('blocks requests from origins that are not configured', async () => {
  const requestCount = providerRequests.length;
  const response = await realFetch(`${serverUrl}/api/contact`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://untrusted.example',
    },
    body: JSON.stringify({
      name: 'Avery Example',
      email: 'avery@example.com',
      message: 'Hello',
    }),
  });

  assert.equal(response.status, 403);
  assert.equal(providerRequests.length, requestCount);
});
