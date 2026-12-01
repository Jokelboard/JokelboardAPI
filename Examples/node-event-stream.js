#!/usr/bin/env node
/**
 * node-event-stream.js
 *
 * Follows boards over the event stream instead of polling them.
 * Node 22+ (built-in WebSocket and fetch, no dependencies).
 *
 * Usage:
 *   JKB_TOKEN=jkb_xxx node node-event-stream.js
 *
 * What it shows:
 *   - Opening the stream with the key in the Authorization header
 *   - Catching up after every connect: a stream replays nothing
 *   - Reading a board only when its revision has moved
 *   - Reconnecting with a delay that grows and has some randomness in it
 *   - Stopping for good when the key is revoked or its plan lapses
 */

const BASE = process.env.JKB_BASE || 'https://api.jokelboard.com/api/v1';
const token = process.env.JKB_TOKEN;

if (!token) {
  console.error('Usage: JKB_TOKEN=jkb_... node node-event-stream.js');
  process.exit(1);
}

const headers = {
  'Authorization': `Bearer ${token}`,
  'User-Agent': 'JokelboardAPI-Example/1.0 (node-event-stream)',
};

async function api(path) {
  const res = await fetch(`${BASE}${path}`, { headers });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.message || body.error || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return body;
}

// ---------------------------------------------------------------------------
// Your work goes here. It runs once for each change this script has not seen.
// An event says only that the board changed, so read the board to see what.
// Returns the revision it read, which can be newer than the event's.
// ---------------------------------------------------------------------------
async function onBoardChanged(boardId) {
  const { board } = await api(`/boards/${boardId}?projection=cards`);
  const cards = board.data.lists.reduce((n, list) => n + list.cards.length, 0);
  console.log(`[board] "${board.title}" is at revision ${board.revision}: ${board.data.lists.length} lists, ${cards} cards`);
  return board.revision;
}

/** boardId -> the newest revision this script has acted on. */
const seen = new Map();

// One thing at a time. Events can arrive while a board is being read, and two
// reads of the same board racing each other would do the work twice.
let queue = Promise.resolve();
const enqueue = (work) => {
  queue = queue.then(work).catch((err) => console.error('[error]', err.message));
};

async function handle(boardId, revision) {
  // Seen already: a repeat, or a change a read just before this one included.
  if ((seen.get(boardId) || 0) >= revision) return;
  seen.set(boardId, Math.max(revision, await onBoardChanged(boardId)));
}

// A stream carries no history. Whatever changed while this script was not
// connected has to be found by asking, once, after every connect.
let everConnected = false;
async function catchUp() {
  const { boards } = await api('/boards');
  for (const board of boards) {
    if (!everConnected) seen.set(board.id, board.revision); // the starting point
    else await handle(board.id, board.revision);            // anything that moved
  }
  console.log(`[stream] following ${boards.length} board(s)`);
  everConnected = true;
}

function connect(attempt = 0) {
  // Built-in WebSocket takes request headers as an option. With the `ws`
  // package the call is the same: new WebSocket(url, { headers }).
  const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/events`, { headers });
  let opened = false;

  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.type === 'hello') {
      opened = true;
      attempt = 0;
      console.log(`[stream] connected with ${message.key.kind} key ${message.key.id}`);
      enqueue(catchUp);
    } else if (message.type === 'board.changed') {
      enqueue(() => handle(message.boardId, message.revision));
    }
    // Anything else is ignored: more event types may be added.
  });

  // An error is always followed by 'close', where the reconnect is decided.
  ws.addEventListener('error', () => {});

  ws.addEventListener('close', async (event) => {
    // 4401: the key was revoked or expired. 4403: its plan no longer includes
    // the API. Reconnecting cannot fix either.
    if (event.code === 4401 || event.code === 4403) {
      console.error(`[stream] closed for good: ${event.code} ${event.reason}`);
      process.exitCode = 1;
      return; // nothing is left running, so the script ends
    }
    // A handshake that was refused (a bad key, too many streams) closes
    // without ever opening, and the built-in client does not say why. Ask
    // with an ordinary request, which does.
    if (!opened) {
      try {
        await api('/me');
      } catch (err) {
        if (err.status === 401 || err.status === 403) {
          console.error(`[stream] this key cannot be used: ${err.message}`);
          process.exitCode = 1;
          return;
        }
      }
    }
    // 1 s, 2 s, 4 s ... up to a minute, each cut by up to half at random so
    // that clients which lost the service together do not return together.
    const delay = Math.min(60_000, 1000 * 2 ** attempt) * (0.5 + Math.random() / 2);
    console.log(`[stream] closed (${event.code}); reconnecting in ${(delay / 1000).toFixed(1)} s`);
    setTimeout(() => connect(attempt + 1), delay);
  });
}

connect();
