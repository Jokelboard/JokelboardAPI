#!/usr/bin/env node
/**
 * node-webhook-receiver.js
 *
 * Receives Jokelboard webhooks. Node 18+, no dependencies.
 *
 * Usage:
 *   JKB_WEBHOOK_SECRET=whsec_xxx JKB_TOKEN=jkb_xxx node node-webhook-receiver.js
 *
 * Jokelboard only sends to an https:// address on the standard port, so put
 * this behind something that terminates TLS (a reverse proxy, or a tunnel such
 * as cloudflared or ngrok while you develop) and give the key's webhook that
 * public address with the path /jokelboard.
 *
 * What it shows:
 *   - Verifying the signature over the bytes that arrived, in constant time
 *   - Refusing an old timestamp, so a captured request cannot be replayed
 *   - Answering first and working afterwards (there are 10 seconds to answer)
 *   - Treating an event as "read this board again", once for each revision
 */

const http = require('node:http');
const crypto = require('node:crypto');

const BASE = process.env.JKB_BASE || 'https://api.jokelboard.com/api/v1';
const PORT = Number(process.env.PORT || 8787);
const secret = process.env.JKB_WEBHOOK_SECRET;
const token = process.env.JKB_TOKEN;

if (!secret || !token) {
  console.error('Usage: JKB_WEBHOOK_SECRET=whsec_... JKB_TOKEN=jkb_... node node-webhook-receiver.js');
  process.exit(1);
}

const MAX_BODY_BYTES = 64 * 1024; // a delivery of 50 events is under 8 KiB
const TOLERANCE_SECONDS = 300;

// X-Jokelboard-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">
function verified(signatureHeader, rawBody) {
  const match = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(signatureHeader || '');
  if (!match) return false;
  const [, t, v1] = match;
  if (Math.abs(Date.now() / 1000 - Number(t)) > TOLERANCE_SECONDS) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.`).update(rawBody).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(v1));
}

// ---------------------------------------------------------------------------
// Your work goes here, after the request has been answered.
// ---------------------------------------------------------------------------
async function onBoardChanged(boardId) {
  const res = await fetch(`${BASE}/boards/${boardId}?projection=cards`, {
    headers: { 'Authorization': `Bearer ${token}`, 'User-Agent': 'JokelboardAPI-Example/1.0 (node-webhook-receiver)' },
  });
  if (!res.ok) throw new Error(`reading ${boardId}: HTTP ${res.status}`);
  const { board } = await res.json();
  console.log(`[board] "${board.title}" is at revision ${board.revision}`);
  return board.revision;
}

/** boardId -> the newest revision already handled. Delivery is at least once. */
const seen = new Map();
let queue = Promise.resolve();

function handle(event) {
  if (event.type === 'ping') {
    console.log('[webhook] test received');
    return;
  }
  if (event.type !== 'board.changed') return; // more types may be added
  queue = queue.then(async () => {
    if ((seen.get(event.boardId) || 0) >= event.revision) return;
    seen.set(event.boardId, Math.max(event.revision, await onBoardChanged(event.boardId)));
  }).catch((err) => console.error('[error]', err.message));
}

const server = http.createServer((req, res) => {
  const answer = (status) => {
    res.writeHead(status);
    res.end();
  };
  if (req.method !== 'POST' || req.url !== '/jokelboard') return answer(404);

  const chunks = [];
  let size = 0;
  req.on('data', (chunk) => {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      answer(413);
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on('end', () => {
    if (res.writableEnded) return;
    // The signature is over these exact bytes. Parsing first and signing the
    // re-serialised object would not match.
    const rawBody = Buffer.concat(chunks);
    if (!verified(req.headers['x-jokelboard-signature'], rawBody)) return answer(401);

    let delivery;
    try {
      delivery = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return answer(400);
    }
    // Answer now. The work happens after: reading boards before answering
    // risks the 10 second limit, and a timeout is retried as a failure.
    answer(204);
    for (const event of Array.isArray(delivery.events) ? delivery.events : []) handle(event);
    return undefined;
  });
});

server.listen(PORT, () => {
  console.log(`Listening on http://127.0.0.1:${PORT}/jokelboard (put HTTPS in front of it)`);
});
