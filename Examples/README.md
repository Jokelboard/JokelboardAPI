# Board API Usage Examples

This directory contains language- and tool-specific examples for the Jokelboard Board API v1.

All examples are **self-contained** — they use only standard library HTTP clients or very common packages (requests, curl, jq). None of them import or depend on any code from the main Jokelboard repository.

## Quick Start

> **No paid plan yet?** Run [`sandbox-smoke.sh`](sandbox-smoke.sh) or [`node-sandbox-resilience.js`](node-sandbox-resilience.js) first. They use the [Sandbox API](../README.md#sandbox-api) and only need a free sandbox key: mint one in **User Settings -> Security -> API Keys** (type **Sandbox API**, any plan) and `export JKB_SANDBOX_KEY="jkb_sbx_..."`. The steps below are for the real API.

1. Create an API key from one of the current key-management surfaces:
   - Board key: board **Automations** menu, or `POST /api/v1/boards/:id/tokens`
   - Profile key: **User Settings -> Security -> API Keys**, or `POST /api/me/tokens`
   - Organisation key: organisation **API Keys** tab, or `POST /api/organisations/:id/tokens`
2. For an organisation automation that should appear as an official bot, configure the key from the **API Keys** tab or `PATCH /api/organisations/:id/tokens/:tokenId/bot`. This changes attribution, not scopes or reach.
3. Copy the secret **immediately** — it is shown only once.
4. Export the token and a board ID:

   ```bash
   export JKB_TOKEN="jkb_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
   export BOARD_ID="board-abc123def456"
   ```

5. Run the example of your choice.

## Examples

| File                        | Language / Tool          | What it demonstrates                              | Requirements          |
|-----------------------------|--------------------------|---------------------------------------------------|-----------------------|
| `curl-basic.sh`             | bash + curl + jq         | Auth check, list boards, create list+card+comment | curl, jq, bash        |
| `vault-flow.sh`             | bash + curl + jq         | List, vault, restore, and purge soft-deleted cards | curl, jq, bash        |
| `node-full-flow.js`         | Node.js 18+ (native fetch) | Bot-aware identity, revision retry, PATCH, MOVE, bulk import | Node 18+             |
| `python-client.py`          | Python 3 + requests      | CSV-style import, fieldValues + descriptionMode=fields, 409 handling | `pip install requests` |
| `github-action-sync.yml`    | GitHub Actions           | React to `issues` webhooks, create cards, resolve the card's shareable link | A GitHub repo with Actions + two secrets |
| `plugin-checklist.sh`       | bash + curl + jq         | Board Plugin API: access probe, checklist summary, item toggle | curl, jq, bash, `plugin:checklist` key |
| `sandbox-smoke.sh`          | bash + curl + jq         | **Sandbox API**: manifest, create/comment/move with chained revisions, forced 409/429/500/502 | curl, jq, bash, `JKB_SANDBOX_KEY` |
| `node-sandbox-resilience.js` | Node.js 18+ (native fetch) | **Sandbox API**: checks that a client retries 409 and 429, never retries a 400, and survives non-JSON 5xx | Node 18+, `JKB_SANDBOX_KEY` |
| `node-event-stream.js`      | Node.js 22+ (built-in WebSocket) | **Events**: follows boards over the event stream, reconnects with backoff, catches up after each connect | Node 22+ |
| `node-webhook-receiver.js`  | Node.js 18+ (http, crypto) | **Events**: a webhook receiver that verifies the signature, answers first and de-duplicates by revision | Node 18+, `JKB_WEBHOOK_SECRET`, a public HTTPS address |

## Tips for Writing Your Own Client

- Develop against the [Sandbox API](../README.md#sandbox-api) first: change `BASE`, the key, and the board and list ids (the sandbox's are fixed) when you go live. Try other kinds of key with `X-Sandbox-Persona` (`readonly`, `org`, `org_limited`, ...) and force the failures your code must survive with `X-Sandbox-Scenario` (`revision_conflict`, `rate_limited`, `server_error`, `bad_gateway`, ...), then re-run your tests against a scratch board you own, since the sandbox stores nothing.

- Always send the latest `revision` on mutating calls to avoid 409s. `GET /api/v1/boards/:id/revision` is the cheap probe.
- Prefer [events](../README.md#events) to a poll loop. An event only says a board changed: compare its `revision` with yours, then read the board. After connecting, reconnecting, or re-enabling a webhook, read each board's revision once, since nothing is replayed.
- Handle `429 rate_limited` (HTTP budget) and `429 card_rate_limited` (card-create burst). Honour `RateLimit-*` / `retryAfter`.
- Repeat GETs with `If-None-Match` from the previous `ETag` (replay the header verbatim). Unchanged boards return 304.
- Use `?projection=cards` when you do not need comments, attachments, or cover images. The server still loads the stored document; this only shrinks the response.
- Send `Accept-Encoding: gzip` on the tunnel host for JSON ≥ 4 KiB. Do not expect a gzip body for smaller payloads.
- On organisation boards, every write appears in the audit log. A configured organisation bot key appears as `actor_bot`, while the human key creator remains attached for accountability.
- `GET /api/v1/me` returns `user` for a board or profile key and `organisation` (no `user`) for an organisation key; the optional official identity is in `token.bot`.
- A write reply carries `board` only for a key that may read the board. Otherwise it carries a top-level `revision`; read the next revision from whichever is present.
- Send board writes one at a time. Several large bodies in flight from one key can get `429 rate_limited`, and a busy service answers `503 server_busy` with `Retry-After`.
- Bot-authored comments are server-stamped with the bot identity. Cards created without `assignees` default to unassigned for bot keys.
- Use the narrowest key reach that works: board key before profile or organisation key.
- Use `categoryId` for the card category. `severity` is still accepted as a legacy alias.
- Set custom `fieldValues` with `PATCH /api/v1/boards/:id/cards/:cardId`; card creation does not apply them. Values are stored as strings (max 64 characters each, 64 keys per card).
- Set `dateType` to `due` for deadlines, `static` for neutral dates, or `employee` with `dueJoin`/`dueDepart` for employment dates. Switching modes preserves the other stored dates.
- The `ticket` field on cards is a short human-friendly identifier (e.g. `PROD-1842`). It is generated server-side if you omit it.
- Plugin keys (`plugin:checklist`) only work with the `/api/v1/plugin/*` endpoints, and organisation-owned keys cannot use the Plugin API at all.

## Need an SDK?

None exist yet. The API is deliberately small and stable, so most teams just use the HTTP client built into their language.

Happy automating!
