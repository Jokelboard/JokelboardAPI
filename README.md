# Jokelboard API

Official documentation and examples for the Jokelboard Programmatic Board API and Board Plugin API.

- Preferred API base URL: `https://api.jokelboard.com/api/v1`
- Compatibility base URL: `https://jokelboard.com/api/v1`
- Sandbox base URL (no paid plan needed; any account can mint a sandbox key): `https://api.jokelboard.com/api/sandbox/v1`
- Status: Stable
- Last updated: 1 December 2026

The Programmatic Board API lets external applications, scripts, CI jobs, and automation agents read and update Jokelboard boards over HTTPS. Requests use bearer API keys and JSON payloads.

---

## Table of Contents

- [Overview](#overview)
- [Quick Start](#quick-start)
- [Access Requirements](#access-requirements)
- [Authentication](#authentication)
- [API Key Reach](#api-key-reach)
- [Managing API Keys](#managing-api-keys)
- [Official Bot Accounts](#official-bot-accounts)
- [Organisation key endpoint permissions](#organisation-key-endpoint-permissions)
- [Programmatic Board API](#programmatic-board-api)
- [Vault](#vault)
- [Events](#events)
- [Board Plugin API](#board-plugin-api)
- [Sandbox API](#sandbox-api)
- [Data Model](#data-model)
- [Optimistic Concurrency and Revisions](#optimistic-concurrency-and-revisions)
- [Rate Limits and Quotas](#rate-limits-and-quotas)
- [Error Handling](#error-handling)
- [Audit Logging and Mentions](#audit-logging-and-mentions)
- [Examples](#examples)
- [Security Best Practices](#security-best-practices)
- [License](#license)

---

## Overview

The current API has four related surfaces:

1. Session-authenticated key management endpoints for creating, listing, revoking, and configuring API keys.
2. Bearer-authenticated `/api/v1/*` Programmatic Board API endpoints for board, list, card, comment, and move operations.
3. Bearer-authenticated `/api/v1/plugin/*` endpoints for the smaller Board Plugin API checklist surface.
4. A [Sandbox API](#sandbox-api) under `/api/sandbox/v1/*`: the same routes on fake data, for building and testing an integration before you have a paid plan. It takes a free sandbox key that any account can mint.

[Events](#events) tell a key when a board it reads changes, over a WebSocket or a webhook, so an integration does not have to poll.

Programmatic Board API operations include:

- Inspect the token owner and token metadata.
- List boards reachable by the key.
- Fetch full board state.
- Replace entire board data.
- Create lists and cards.
- Patch card fields.
- Add card comments.
- Move cards between lists.
- Resolve a card's shareable web URL.
- List, vault, restore, and purge soft-deleted cards.

Organisation-owned keys can optionally carry an [official bot identity](#official-bot-accounts). This changes how the key is presented in comments and audit logs without changing its bearer token, scopes, reach, or underlying human accountability.

The API is intentionally small and JSON-first so it can be used from curl, any language HTTP client, CI jobs, or low-level integration tooling without an SDK.

---

## Quick Start

1. Mint an API key (see [Managing API Keys](#managing-api-keys)). For a single-board automation, create a **board key** from the board's Automations menu and copy the `jkb_...` secret — it is shown only once.
2. Verify the key and find your board:

   ```bash
   export JKB_TOKEN="jkb_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"

   curl -sS -H "Authorization: Bearer $JKB_TOKEN" \
     https://api.jokelboard.com/api/v1/me

   curl -sS -H "Authorization: Bearer $JKB_TOKEN" \
     https://api.jokelboard.com/api/v1/boards
   ```

3. Read the board and make your first write, sending the board's current `revision` to guard against concurrent edits:

   ```bash
   export BOARD_ID="board-abc123"

   REVISION=$(curl -sS -H "Authorization: Bearer $JKB_TOKEN" \
     "https://api.jokelboard.com/api/v1/boards/$BOARD_ID" | jq -r '.board.revision')

   curl -sS -X POST \
     -H "Authorization: Bearer $JKB_TOKEN" \
     -H "Content-Type: application/json" \
     -d "{\"title\": \"My first API list\", \"revision\": $REVISION}" \
     "https://api.jokelboard.com/api/v1/boards/$BOARD_ID/lists"
   ```

Complete runnable scripts live in the [`Examples/`](#examples) directory.

> **No paid plan yet?** Every call above also works against the [Sandbox API](#sandbox-api) with a free [sandbox key](#sandbox-keys) (User Settings -> Security -> API Keys, type **Sandbox API**; any account can mint one). Swap the base URL for `https://api.jokelboard.com/api/sandbox/v1` and use the board id `sbx-personal` (list ids `sbx-list-todo`, `sbx-list-doing`, `sbx-list-done`); nothing is stored.

---

## Access Requirements

The [Sandbox API](#sandbox-api) is the exception: it needs no paid plan, only a free [sandbox key](#sandbox-keys) that any account can mint. Everything below applies to the real `/api/v1` surfaces.

### Programmatic Access

Programmatic board access requires the `boards:read` and/or `boards:write` scope and the governing tier must include `apiAccess`. The [Vault](#vault) endpoints additionally require vault access as described in that section.

Personal boards:

- The user's personal plan must be `ULTRA`.
- Profile API keys only work on the user's own personal boards.

Organisation boards:

- The organisation tier must be one of `FL_PRO`, `BUSINESS`, `SME_BUSINESS`, or `ENTERPRISE`.
- Human users minting or using board-scoped keys on org boards must have the `USE_BOARD_API` organisation permission.
- Organisation-owned keys require the `CREATE_ORG_API_KEYS` permission to list, mint, revoke, or configure as an official bot. Once minted, an organisation-owned key is the credential and can operate across that organisation's boards until revoked.

### Plugin Access

The Board Plugin API is a reduced API for reading board checklist structure and toggling checklist items.

- Personal boards: `PLUS`, `PRO`, or `ULTRA`.
- Organisation boards: any organisation tier with `pluginChecklistApi`.
- Organisation-owned keys do not work with the Board Plugin API.

The tier check runs at request time, not only when the key is minted. If a personal or organisation plan later loses the required feature, existing keys return `403` until access is restored or the key is revoked.

---

## Authentication

All bearer-authenticated v1 requests must include:

```http
Authorization: Bearer jkb_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

Token facts:

- Prefix: `jkb_`
- Secret: 32 random bytes encoded URL-safely after the prefix
- Maximum accepted bearer token length: 256 characters
- Storage: server-side SHA-256 hash plus a short prefix preview
- Visibility: the raw secret is returned exactly once at creation time

Scopes:

| Scope | Purpose |
|-------|---------|
| `boards:read` | `GET /me`, board listing, and full board reads |
| `boards:write` | Board reads plus writes: replace board, create list/card, patch card, comment, move, vault/restore/purge |
| `plugin:checklist` | Board Plugin API checklist read/toggle surface |

Programmatic keys use both `boards:read` and `boards:write`. Plugin keys use `plugin:checklist`. A `boards:write` key can also call the plugin checklist endpoints for the same reachable board.

---

## API Key Reach

Every key has a `kind` that limits where it can be used.

| Kind | Reach | Typical mint location |
|------|-------|-----------------------|
| `board` | Exactly one board | Board Automations menu |
| `profile` | Personal boards owned by the user | User Settings -> Security -> API Keys |
| `org` | All boards in one organisation or sub-organisation | Organisation admin -> API Keys |

Reach is enforced before board access checks, so a key cannot probe unrelated boards. Reach misses return the same `404 not_found` as a missing board (no distinct error code that would let a key enumerate boards outside its reach). Organisation keys used on the Plugin API are the exception: they return `403 plugin_not_supported_for_org_tokens`.

Legacy, pre-v2 API keys were not reach-bound. They were migrated to the v2 schema and must be replaced with the appropriate key kind.

---

## Managing API Keys

Key management endpoints use the logged-in web session, not bearer token auth. Creation and bot-configuration endpoints also require fresh authentication and the normal session CSRF protection.

### Board Keys

Board keys are bound to one board.

```http
GET    /api/v1/boards/:id/tokens
POST   /api/v1/boards/:id/tokens
DELETE /api/v1/boards/:id/tokens/:tokenId
```

Create request:

```json
{
  "name": "CI deploy key",
  "type": "programmatic"
}
```

`type` can be:

- `programmatic` -> `boards:read`, `boards:write`
- `plugin` -> `plugin:checklist`

### Profile Keys

Profile keys are bound to the user's personal boards.

```http
GET    /api/me/tokens
POST   /api/me/tokens
DELETE /api/me/tokens/:tokenId
```

Create request:

```json
{
  "name": "Personal automation",
  "type": "programmatic"
}
```

`GET /api/me/tokens` also lists the board keys you minted yourself (from a board's Automations menu or by linking a desktop app), and `DELETE /api/me/tokens/:tokenId` revokes one of them, whatever your current rights on that board. The board-scoped endpoints under [Board Keys](#board-keys) need edit access to the board, so this is how you revoke a key after losing that access.

### Sandbox API Keys

Sandbox keys (`jkb_sbx_...`) only open the [Sandbox API](#sandbox-api). Any account can mint them, on every plan, and minting does not need fresh authentication. See [Sandbox keys](#sandbox-keys) for how many an account may hold and the request budget.

```http
GET    /api/me/sandbox-keys
POST   /api/me/sandbox-keys
DELETE /api/me/sandbox-keys/:keyId
```

Create request:

```json
{
  "name": "My bot (sandbox)"
}
```

The response carries the secret once in `token`. At the plan's cap, creation returns `409 sandbox_key_limit` with `limit` and `current`; revoke a key to mint another.

### Organisation Keys

Organisation keys are owned by the organisation and require `CREATE_ORG_API_KEYS`.

```http
GET    /api/organisations/:id/tokens
POST   /api/organisations/:id/tokens
DELETE /api/organisations/:id/tokens/:tokenId
PATCH  /api/organisations/:id/tokens/:tokenId/bot
GET    /api/organisations/:id/tokens/:tokenId/bot-avatar
```

Create request:

```json
{
  "name": "GitHub issue sync"
}
```

The key name is required. After trimming, `default key` and `organisation api key` are reserved case-insensitively; rejected names return `400 name_required` or `400 name_reserved`. Existing keys with legacy names remain valid.

Organisation keys are always Programmatic Board API keys. They cannot be plugin-only keys.

An organisation key belongs to the organisation, but it stays valid only while the member who minted it could still mint one. It is revoked when that member leaves or is removed, when a role or grant change takes `CREATE_ORG_API_KEYS` away from them, and when ownership of the organisation is transferred away from them, unless a role still gives them that permission. Keys minted by other members are not affected. For an enterprise the same applies to the keys in its sub-organisations. A revoked key returns `401 invalid_api_token`; mint a new one from an account that holds the permission.

### Official Bot Accounts

An organisation key may be configured with an official bot identity from the organisation's **API Keys** tab or through the session-authenticated bot endpoint. This is optional metadata on a `kind: "org"` key, not a separate key kind or authentication scheme. Bot identity does not grant additional scopes, board reach, or Plugin API access. Endpoint permissions on the same key are configured separately.

Configuring or renaming a bot requires `CREATE_ORG_API_KEYS`, fresh web authentication, session CSRF protection, and an organisation tier with `apiAccess`. Revoked keys return `404 not_found`.

```http
PATCH /api/organisations/:id/tokens/:tokenId/bot
Content-Type: application/json
```

```json
{
  "name": "GitHub Sync",
  "avatar": "data:image/webp;base64,UklGR..."
}
```

Configuration rules:

- `name` is sanitised plain text and must contain at least one character. It is truncated to 32 characters.
- `avatar` is optional. When present it must be a non-empty `data:image/webp;base64,...` value whose decoded payload is at most 16 KiB.
- Omitting `avatar` preserves the current image. Sending `"avatar": null` removes only the image.
- Sending `"name": null` removes the entire bot identity. Clearing remains available after an organisation loses API access so administrators can clean up a downgraded account.

Successful configuration returns:

```json
{
  "ok": true,
  "bot": {
    "name": "GitHub Sync",
    "avatarUrl": "/api/organisations/org-abc/tokens/tok-abc/bot-avatar"
  }
}
```

Removing the bot returns `{ "ok": true, "bot": null }`. Token inventory responses and `GET /api/v1/me` expose the same `bot` object, or `null` when the key has no bot identity. The member who minted the key stays attached to it for authorization and accountability, but `GET /api/v1/me` on an organisation key returns the organisation, not that member's profile (see [GET /api/v1/me](#get-apiv1me)).

The avatar URL uses the logged-in web session rather than bearer-token auth. It is visible to members of the organisation or its parent enterprise, returns `image/webp`, supports `ETag`/`If-None-Match`, and is cached privately for up to 300 seconds. A missing avatar returns `404`; an unrelated user receives `403`.

When a configured bot uses the Programmatic Board API:

- New comments are stamped with the bot name and server-owned bot identifiers and render with a `BOT` badge.
- Audit entries render the bot as `actor_bot` while retaining the human key creator underneath for accountability.
- New cards default to no assignees when `assignees` is omitted; explicit assignees are still honoured.
- Organisation-key restrictions are unchanged, including no access to the Board Plugin API.

### Organisation key endpoint permissions

Organisation-owned Programmatic Board API keys can be limited to specific endpoints from the organisation **API Keys** tab (Permissions) or:

```http
PATCH /api/organisations/:id/tokens/:tokenId/permissions
Content-Type: application/json
```

```json
{
  "permissions": [
    "me.read",
    "boards.list",
    "boards.read",
    "cards.create",
    "cards.comment"
  ]
}
```

Rules:

- Requires `CREATE_ORG_API_KEYS`, fresh web authentication, and an organisation tier with `apiAccess`.
- `permissions` must be an array of catalog keys. Unknown keys are dropped. An empty array denies every catalogued endpoint.
- A key with `endpointPermissions: null` (the default for existing keys) is unrestricted and may call every Programmatic Board API endpoint it already could.
- Board and profile keys are not limited by this catalog.
- Vault endpoints still require vault access in addition to the matching catalog key.
- A key without `boards.read` cannot read a board through a write either: its write replies carry the new revision and the entity it wrote, not the board (see [Write responses](#write-responses)).
- The Board Plugin API remains unavailable to organisation keys.

`GET /api/organisations/:id/tokens` returns `endpointPermissionCatalog` plus `endpointPermissions` on each organisation key. `GET /api/v1/me` exposes the same `token.endpointPermissions` field. A denied call returns `403` with `api_endpoint_permission_denied`.

Catalog keys:

| Key | Endpoint |
| --- | --- |
| `me.read` | `GET /api/v1/me` |
| `boards.list` | `GET /api/v1/boards` |
| `boards.read` | `GET /api/v1/boards/:id` and `GET /api/v1/boards/:id/revision` |
| `boards.replace` | `PUT /api/v1/boards/:id` |
| `lists.create` | `POST /api/v1/boards/:id/lists` |
| `cards.create` | `POST /api/v1/boards/:id/cards` |
| `cards.update` | `PATCH /api/v1/boards/:id/cards/:cardId` |
| `cards.comment` | `POST /api/v1/boards/:id/cards/:cardId/comments` |
| `cards.move` | `POST /api/v1/boards/:id/cards/:cardId/move` |
| `cards.link` | `GET /api/v1/boards/:id/cards/:cardId/link` |
| `vault.read` | `GET /api/v1/boards/:id/vault` |
| `vault.vault` | `POST /api/v1/boards/:id/cards/:cardId/vault` |
| `vault.restore` | `POST /api/v1/boards/:id/cards/:cardId/restore` |
| `vault.purge` | `DELETE /api/v1/boards/:id/vault/:cardId` |

### Create Response

All create endpoints return the raw token once:

```json
{
  "token": "jkb_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
  "tokenPreview": "jkb_xxxxxxxx",
  "apiToken": {
    "id": "tok_abc123",
    "kind": "board",
    "name": "CI deploy key",
    "tokenPrefix": "jkb_xxxxxxxx",
    "scopes": ["boards:read", "boards:write"],
    "boardId": "board-abc123",
    "orgId": null,
    "createdBySub": null,
    "created_at": 1715000000000,
    "last_used_at": null,
    "endpointPermissions": null,
    "bot": null
  }
}
```

Every public token row includes `bot` and `endpointPermissions`. `bot` is `{ "name": string, "avatarUrl": string | null }` only for a configured organisation key and `null` for every other key. `endpointPermissions` is a catalog-key array on restricted organisation keys and `null` when the key is unrestricted (or is not an organisation key).

### Legacy `/api/tokens`

The old generic token creation surface has been removed.

| Endpoint | Current behavior |
|----------|------------------|
| `GET /api/tokens` | Still works as a unified read aggregator for keys the logged-in user can see |
| `POST /api/tokens` | `410 Gone`; use the kind-specific create endpoints above |
| `DELETE /api/tokens/:id` | `410 Gone`; revoke through the matching kind-specific endpoint |

---

## Programmatic Board API

All endpoints below are relative to `https://api.jokelboard.com/api/v1`.

### GET /api/v1/me

Returns the token owner and token metadata.

```json
{
  "user": {
    "sub": "roblox-123",
    "username": "dylanjkl",
    "displayName": "Dylan",
    "picture": "https://example.com/avatar.png",
    "tier": "ULTRA"
  },
  "token": {
    "id": "tok_abc123",
    "kind": "board",
    "name": "CI deploy key",
    "tokenPrefix": "jkb_xxxxxxxx",
    "scopes": ["boards:read", "boards:write"],
    "boardId": "board-abc123",
    "orgId": null,
    "createdBySub": null,
    "created_at": 1715000000000,
    "last_used_at": 1715012345678,
    "bot": null
  }
}
```

A board or profile key returns its owner under `user`. An organisation key returns the organisation instead, with no `user` object: the member who minted the key, and that member's personal plan, are not exposed to whoever holds it.

```json
{
  "organisation": {
    "id": "org-abc",
    "name": "Acme Studios"
  },
  "token": {
    "id": "tok_def456",
    "kind": "org",
    "name": "GitHub issue sync",
    "tokenPrefix": "jkb_xxxxxxxx",
    "scopes": ["boards:read", "boards:write"],
    "boardId": null,
    "orgId": "org-abc",
    "createdBySub": "roblox-123",
    "created_at": 1715000000000,
    "last_used_at": 1715012345678,
    "endpointPermissions": null,
    "bot": { "name": "GitHub Sync", "avatarUrl": "/api/organisations/org-abc/tokens/tok_def456/bot-avatar" }
  }
}
```

Branch on `token.kind` (or on which of `user` / `organisation` is present) rather than assuming `user` exists. For a configured organisation key, `token.bot` contains its official `{ name, avatarUrl }` identity.

### GET /api/v1/boards

Lists boards reachable by the key.

- `kind: "board"` returns at most the bound board.
- `kind: "profile"` returns personal boards owned by the user.
- `kind: "org"` returns boards in the bound organisation.

```json
{
  "boards": [
    {
      "id": "board-abc123",
      "workspace": "personal",
      "name": "Sprint 42",
      "title": "Sprint 42",
      "created_at": 1714000000000,
      "updated_at": 1714990000000,
      "revision": 1714990000000,
      "url": "/api/v1/boards/board-abc123"
    }
  ]
}
```

### GET /api/v1/boards/:id

Fetches the board payload, including `data`. The default shape is the complete document (lists, cards, comments, attachments, cover images, presets).

Query parameters (all optional, additive — omit them and the response is unchanged):

| Parameter | Values | Effect |
|-----------|--------|--------|
| `projection` | `full` (default), `cards` | `cards` keeps list/card identity, titles, labels, assignees, due dates, field values, descriptions, and checklists. It drops comments, attachments, cover images, vaulted cards, and board presets. |
| `listId` | a list id | Return only that list. Unknown ids return `404 list_not_found`. |
| `lists` | comma-separated list ids | Return those lists in **board order**. Any unknown id returns `404 list_not_found`. Do not send `listId` and `lists` together (`400 invalid_list_filter`). |
| `images` | `embed`, `refs` | How a `full` document carries cover images. Unset: embedded while the board's covers total 2 MiB or less, references past that. `refs`: always references. `embed`: always data URLs, or `413 images_too_large_to_embed` (with `limit` and `current` in bytes) when the covers total more than 2 MiB. Any other value is `400 invalid_images`. Ignored for `projection=cards`. |

`projection=cards` is the right default for game servers, CI, and other clients that only need the kanban structure. List filters and projections shrink the **response**, not the server-side read: the stored document is still loaded, then filtered in memory. Cover images are not hydrated for `projection=cards`. List filters are a payload convenience, not an access-control boundary: a key that can read the board can still request any list.

A `full` response says how it carries cover images in `board.images`: `"embed"` or `"refs"`. Embedded, each card's `image` holds the picture as a `data:` URL. As a reference it holds the stored image's `mediaId` with its `mime`, `w`, `h` and `bytes`, and no `data`. The 2 MiB figure counts every cover on the board, vaulted cards' included, whichever lists you asked for. A board whose covers have grown past it switches from `embed` to `refs` without being asked, so check `board.images` (or the presence of `image.data`) rather than assuming data URLs. The API does not serve a referenced image's bytes. A document read with `images=refs` is a valid `PUT` body as it stands (see [PUT /api/v1/boards/:id](#put-apiv1boardsid)).

Successful responses send `ETag` and `Cache-Control: private, no-cache`. Repeat the request with `If-None-Match` set to the previous `ETag` value **verbatim** to get `304 Not Modified` and an empty body when the board (and the same projection, list filter, `images` choice, and vault-visibility of the caller) has not changed. The ETag is derived from `updated_at` plus those inputs, so a matching 304 does not serialize the document. Replay the header as returned; commas inside `?lists=` tags are part of the quoted ETag, not list separators.

```http
GET /api/v1/boards/board-abc123?projection=cards&listId=admin
Authorization: Bearer jkb_…
If-None-Match: W/"v1-board-board-abc123-1714990000000-cards-admin-nv"
```

```json
{
  "board": {
    "id": "board-abc123",
    "workspace": "org:org-xyz",
    "name": "Production Incidents",
    "title": "Production Incidents",
    "created_at": 1714000000000,
    "updated_at": 1714990000000,
    "revision": 1714990000000,
    "url": "/api/v1/boards/board-abc123",
    "data": {
      "title": "Production Incidents",
      "lists": []
    }
  }
}
```

On `https://api.jokelboard.com` (Cloudflare tunnel, no Caddy), JSON bodies of **4 KiB or larger** may be gzip-compressed when the client sends `Accept-Encoding: gzip` (not `gzip;q=0`). Compression is asynchronous, capped to one in-flight gzip on the origin, and skipped when it would not shrink the body. Apex `https://jokelboard.com/api/v1` is compressed by Caddy instead. Clients that auto-decode Content-Encoding, including Roblox `HttpService`, can send `Accept-Encoding: gzip`.

### GET /api/v1/boards/:id/revision

Cheap probe for polling. Returns only identity and the current `revision` (`updated_at`). Same auth, reach, and `boards.read` endpoint permission as the full GET. Also supports `ETag` / `If-None-Match`.

```json
{
  "id": "board-abc123",
  "revision": 1714990000000,
  "updated_at": 1714990000000
}
```

Recommended poll loop: store `revision`, call this endpoint (or send `If-None-Match` on the full GET), and only refetch `GET /api/v1/boards/:id` when the revision changes. To be told instead of asking, use [Events](#events).

### Write responses

Every successful write below answers `{ "ok": true, ... }` with the entity the call wrote (`list`, `card`, `comment`, and so on, as shown under each endpoint).

A key that may read the board also receives `board`: the board as stored after the write, in the same shape as `GET /api/v1/boards/:id`, including its new `revision`. Its cover images follow the unset `images` rule (embedded up to 2 MiB together, references past that), and `board.images` says which.

```json
{
  "ok": true,
  "board": {
    "id": "board-abc123",
    "name": "Production Incidents",
    "updated_at": 1715012345678,
    "revision": 1715012345678,
    "url": "/api/v1/boards/board-abc123",
    "images": "embed",
    "data": { "title": "Production Incidents", "lists": [] }
  },
  "list": { "id": "list-abc", "title": "Backlog", "cards": [] }
}
```

A key that may not read the board gets the new revision instead of the board. That is a token without the `boards:read` scope, or an organisation key whose [endpoint permissions](#organisation-key-endpoint-permissions) do not include `boards.read`, for example one limited to `cards.create` and `cards.comment`.

```json
{
  "ok": true,
  "revision": 1715012345678,
  "list": { "id": "list-abc", "title": "Backlog", "cards": [] }
}
```

To chain writes, take the next `revision` from `board.revision` when `board` is present and from the top-level `revision` otherwise.

### PUT /api/v1/boards/:id

Replaces the whole board `data` object.

```json
{
  "revision": 1714990000000,
  "data": {
    "title": "New Board Title",
    "lists": []
  }
}
```

Rules:

- `data` must be an object.
- `data.lists` must be an array.
- Unknown board data keys are preserved by clients that include them in the replacement payload.
- Server-side validation and quota checks are the same checks used by the web UI.
- Entries of the wrong type are dropped from what is stored, not rejected: lists, cards, comments, labels, attachments and checklist items that are not objects, and assignees that are not strings. A `title` or `subtitle` that is not a string is removed. In a whole-board `PUT`, labels must be label objects (`{ "name": ... }`); the string shorthand is only accepted by card create and patch.
- A key that may read the board gets it back as stored (see [Write responses](#write-responses)), so compare that with what you sent if you rely on a field surviving.
- A card's `image` may be a data URL or a reference (`mediaId`, `w`, `h`, `bytes`) to a cover already stored on **this** board, so a document read with `images=refs` round-trips unchanged. The server takes a reference's size and dimensions from the stored image, not from your payload. A reference to an image this board does not hold is dropped from the card. A new cover must be sent as a data URL of 25 KiB or less. Embedding every cover can push a large board past the 4 MiB body limit, so read with `images=refs` before a whole-board replace.

### POST /api/v1/boards/:id/lists

Creates a list at the end of the board.

```json
{
  "title": "Backlog",
  "id": "list-optional-custom-id",
  "revision": 1714990000000
}
```

Response status: `201 Created`. The response echoes the created list:

```json
{
  "ok": true,
  "list": {
    "id": "list-abc",
    "title": "Backlog",
    "cards": []
  }
}
```

### POST /api/v1/boards/:id/cards

Creates a card in an existing list.

```json
{
  "listId": "list-abc",
  "title": "Fix login redirect",
  "categoryId": "P1",
  "description": "Users on mobile get sent to the wrong domain.",
  "descriptionMode": "markdown",
  "descriptionSize": "large",
  "dateType": "due",
  "labels": [
    { "name": "bug", "color": "#ff5e5e" }
  ],
  "assignees": ["roblox-123"],
  "due": { "iso": "2026-06-01T09:00:00Z" },
  "checklist": {
    "items": [
      { "text": "Reproduce on staging", "done": true },
      { "text": "Deploy fix", "done": false }
    ]
  },
  "attachments": [
    { "name": "Screenshot", "url": "https://example.com/screenshot.png" }
  ],
  "revision": 1714990000000
}
```

Notes:

- `categoryId` is the canonical category field.
- `severity` is still accepted as a legacy alias and is normalized into `categoryId`.
- `ticket` is generated server-side if omitted.
- `id` may be supplied; otherwise the server generates a card id.
- `createdAt` is server-stamped at creation (Unix epoch milliseconds) and cannot be supplied by the client — implausible values are replaced or dropped at save time.
- `fieldValues` are applied through `PATCH /boards/:id/cards/:cardId`, not during card creation.
- If `assignees` is omitted or normalises to an empty list, a human-owned key defaults to the key owner's user id. A bot-configured organisation key instead defaults to `[]`; send explicit assignees when the bot should assign the card.
- `kind: "filler"` creates a minimal filler card with `id`, `kind`, `title`, and `comments`.
- Title cards (`kind: "title"`) cannot be created here; they are made on the board. A request that sends `kind: "title"` creates a normal card.

Card configuration can be set at creation with `descriptionSize`, `dateType`, `due`, `dueJoin`, and `dueDepart`. The date modes are:

- `due` (default) — `due` is a deadline and receives the normal due-soon/overdue treatment.
- `static` — `due` is displayed as a neutral calendar date without overdue semantics.
- `employee` — `dueJoin` and `dueDepart` are displayed as neutral join/depart dates. Either date may be omitted.

All date fields use `{ "iso": "<ISO-8601 timestamp>" }` or `null`. The three stored dates are independent: changing `dateType` does not discard dates from the other modes, so an integration can switch modes without losing them. Employee cards do not use a preserved `due` value for due-date search or overdue matching.

Response status: `201 Created`. The response echoes the created card, including the server-assigned `id` and `ticket`:

```json
{
  "ok": true,
  "card": {
    "id": "card-9f2c1a",
    "ticket": "PROD-1842",
    "createdAt": 1784620424303,
    "title": "Fix login redirect",
    "categoryId": "P1"
  }
}
```

After any successful write, take the board's new `revision` from the reply before the next mutation (see [Write responses](#write-responses)), or refetch `GET /api/v1/boards/:id/revision`.

### PATCH /api/v1/boards/:id/cards/:cardId

Partially updates a card.

Patchable fields:

- `title`
- `description`
- `descriptionMode`
- `descriptionSize`
- `fieldValues`
- `categoryId`
- `severity` as a legacy alias for `categoryId`
- `labels`
- `assignees`
- `dateType`
- `due`
- `dueJoin`
- `dueDepart`
- `checklist`
- `attachments`

Example:

```json
{
  "title": "Fix login redirect (hotfix)",
  "categoryId": "P0",
  "labels": ["bug", "hotfix", "mobile"],
  "fieldValues": {
    "owner-team": "platform",
    "ready-for-review": "true"
  },
  "dateType": "employee",
  "dueJoin": { "iso": "2026-08-03T09:00:00Z" },
  "dueDepart": { "iso": "2027-08-03T17:00:00Z" },
  "revision": 1714990000000
}
```

`fieldValues` are capped to 64 keys. Keys longer than 64 characters are ignored, and values are stored as strings capped to 64 characters. Send `"fieldValues": null` to clear the field values.

`descriptionSize` accepts `small`, `normal`, or `large`; `normal` is the default. `dateType` accepts `due`, `static`, or `employee`; `due` is the default. The API represents both defaults by omitting the corresponding property from stored card responses. Send the default value (or `null`) to reset a custom configuration. Send `null` for `due`, `dueJoin`, or `dueDepart` to clear that date.

Filler cards (`kind: "filler"`) and title cards (`kind: "title"`) accept only `title`; every other field in the patch is ignored. A title card draws its own `≪ ≫` chevrons, so the server removes any `≪` or `≫` from a new title and collapses runs of whitespace to one space. A title that is empty after that is rejected like any other empty title.

The response echoes the updated card under `card`.

### POST /api/v1/boards/:id/cards/:cardId/comments

Adds a comment to a card. Board and profile keys use the API key owner as the author. A bot-configured organisation key uses its official bot name and receives server-owned bot identity fields.

```json
{
  "text": "@alice can you take a look at this?",
  "revision": 1714990000000
}
```

Regular comments are capped at 3,000 characters. A request with `"kind": "docucomment"` creates a longer document-style comment capped at 15,000 characters. Bot identity is assigned by the server; client-supplied `botTokenId` and `botOrgId` values cannot forge or replace a bot stamp.

On organisation boards, `@username` mentions create in-app mention notifications for matching org members who can view the board. For a configured bot key, the notification names the bot while retaining the human key creator's user id for accountability. One write creates at most 25 mention notifications; mentions beyond that in the same write notify nobody.

### POST /api/v1/boards/:id/cards/:cardId/move

Moves a card to another list, or reorders it within a list.

```json
{
  "toListId": "list-done",
  "position": 0,
  "revision": 1714990000000
}
```

`position: 0` means top of the target list. Omit `position`, or send a value larger than the target list length, to place the card at the bottom.

### GET /api/v1/boards/:id/cards/:cardId/link

Returns the card's shareable web URL — the same link the board UI's **Share** button copies. Opening it in a browser loads the board and opens that card's detail modal.

Requires scope: `boards:read`.

```bash
curl -H "Authorization: Bearer $JKB_TOKEN" \
  https://api.jokelboard.com/api/v1/boards/$BOARD_ID/cards/taiga-us-213/link
```

Response:

```json
{
  "cardId": "taiga-us-213",
  "listId": "list-todo",
  "boardId": "board-a1b2c3",
  "canonical": true,
  "path": "/aegis/aia/management-board?card=taiga-us-213",
  "url": "https://jokelboard.com/aegis/aia/management-board?card=taiga-us-213"
}
```

| Field | Meaning |
| --- | --- |
| `url` | Absolute browser URL on the Jokelboard web app. This is the value to hand to end users. |
| `path` | The same link as an origin-relative path. |
| `canonical` | `true` when the board lives in an enterprise sub-organisation and the link uses its canonical `/<enterprise>/<sub-org>/<board-slug>` form; `false` when the link uses the `/board/<id>` fallback (personal and legacy organisation boards). |
| `cardId` / `listId` / `boardId` | The card, the list it currently sits in, and the board the link resolves through. |

Notes:

- `url` always points at the Jokelboard **web app** origin, never `api.jokelboard.com`.
- Only **live** cards resolve. A vaulted (soft-deleted) card returns `404` with `card_not_found`, exactly like an unknown card id — restore it first if you need a link.
- Whether the visitor can actually open the link is decided by the board's own access rules at click time; the endpoint does not mint any extra access.
- Canonical enterprise links can change when the board's slug is edited, the board is transferred, or its sub-organisation is renamed. Re-fetch the link when you need it instead of caching it long-term.

---

## Vault

Each board list may hold a per-list **vault**: the `vaultedCards` array stores soft-deleted cards that remain recoverable until purged. The four vault endpoints below require normal board authorization **and** separate **vault access** on top of view/edit rights. A principal who can read or write the board but lacks vault access receives `403` with `vault_access_required`.

On personal boards, vault access is the board owner. On organisation boards, vault access is granted by the `VAULT_ACCESS` organisation permission, a matching per-board vault ACL entry, or owner/admin/`MANAGE_BOARDS` roles. For `kind: "org"` API keys, vault access is granted by the key's vault endpoint permissions (`vault.read`, `vault.vault`, `vault.restore`, `vault.purge`). An unrestricted organisation key (`endpointPermissions: null`) includes those permissions and can use the vault. Organisation keys do not inherit the key creator's vault ACL. Official bot identity does not change this. Board and profile keys still use the human holder's vault access as described above.

Whole-board `PUT` can still persist `vaultedCards` for clients that manage the full board payload, but these granular endpoints are the recommended programmatic path.

### GET /api/v1/boards/:id/vault

Lists vaulted cards grouped by the list they were deleted from. Only lists with at least one vaulted card appear. Cover images are embedded while the board's covers total 2 MiB or less and are references past that, as in the board read; this response has no `images` field, so check each `image` for `data`.

Requires scope: `boards:read` and vault access.

```json
{
  "vault": [
    {
      "listId": "todo",
      "listTitle": "Todo",
      "cards": [
        {
          "id": "v1",
          "title": "Old task",
          "vaultedAt": 1715000000000,
          "vaultedBy": "roblox-123"
        }
      ]
    }
  ]
}
```

Errors:

- `403` `vault_access_required` — board/profile token can view the board but lacks vault access
- `403` `api_endpoint_permission_denied` — organisation key is locked without `vault.read`

### POST /api/v1/boards/:id/cards/:cardId/vault

Soft-deletes a **live** card into its list's vault. The server stamps `vaultedAt` (milliseconds since epoch) and `vaultedBy` (actor sub) on the card and **prepends** it to that list's `vaultedCards` (newest first).

Requires scope: `boards:write` and vault access.

Optional body:

```json
{
  "revision": 1714990000000
}
```

Response:

```json
{
  "ok": true,
  "board": { "id": "board-abc123", "revision": 1715012345678, "data": { "lists": [] } },
  "card": {
    "id": "v1",
    "title": "Old task",
    "vaultedAt": 1715000000000,
    "vaultedBy": "roblox-123"
  },
  "listId": "todo"
}
```

Notes:

- Vaulting removes the card from the live list, so it does not trip the card-creation burst guard.
- `404` `card_not_found` — `:cardId` is not a live card on the board
- `403` `vault_access_required`
- `409` `revision_conflict`

### POST /api/v1/boards/:id/cards/:cardId/restore

Restores a **vaulted** card to a live list. `vaultedAt` and `vaultedBy` are stripped. By default the card returns to the list it was vaulted in, appended at the end.

Requires scope: `boards:write` and vault access.

Optional body:

```json
{
  "toListId": "in-progress",
  "position": 3,
  "revision": 1714990000000
}
```

- `toListId` — restore into another list (`404` `list_not_found` if missing)
- `position` — integer index, clamped to `0..list.length`

Response:

```json
{
  "ok": true,
  "board": { "id": "board-abc123", "revision": 1715012345678, "data": { "lists": [] } },
  "card": { "id": "v1", "title": "Old task" },
  "listId": "todo",
  "position": 3
}
```

Notes:

- Restoring adds one live card and counts toward the card-creation burst guard (10 cards / 5 seconds per user and board).
- Moving between live and vaulted arrays does not change total card count on the board, so restore alone does not exceed the plan card cap.
- `404` `card_not_found` — `:cardId` is not in the vault
- `404` `list_not_found`
- `403` `vault_access_required`
- `409` `revision_conflict`

### DELETE /api/v1/boards/:id/vault/:cardId

Permanently deletes (purges) a vaulted card. **Irreversible.**

Requires scope: `boards:write` and vault access.

Accepts optional `revision` in the JSON body **or** as a `?revision=` query parameter (for clients that cannot send a `DELETE` body):

```http
DELETE /api/v1/boards/:id/vault/:cardId?revision=1714990000000
```

Response:

```json
{
  "ok": true,
  "board": { "id": "board-abc123", "revision": 1715012345678, "data": { "lists": [] } },
  "cardId": "v1",
  "purged": true
}
```

Errors:

- `404` `card_not_found` — card is not in the vault
- `403` `vault_access_required`
- `409` `revision_conflict`


---

## Events

A key can be told when a board it reads changes, instead of polling the revision. There are two ways, and they carry the same event:

| | Event stream | Webhook |
|---|---|---|
| How | A WebSocket your client opens | An HTTPS `POST` to your server |
| Use it when | You cannot receive requests: a bot behind NAT, a CI job, a desktop tool | You already run a public HTTPS service |
| Set up | Nothing: connect with the key | One webhook for each key, set where the key is managed |
| Delivery | While connected. Nothing is replayed after a reconnect | At least once, retried for up to 24 hours |

Both need a Programmatic Board API key with the `boards:read` scope. An organisation key also needs the `boards.read` and `boards.list` [endpoint permissions](#organisation-key-endpoint-permissions): events name every board of the organisation as it changes, so a key that may not list boards is not told of them either. The Sandbox API has neither.

### The event

```json
{
  "id": "evt_8XVZN0vOcvA94gAM",
  "type": "board.changed",
  "boardId": "board-abc123",
  "revision": 1796073991785,
  "at": 1796073991787
}
```

| Field | Meaning |
|---|---|
| `id` | Unique to the event. A webhook retry carries the same `id`, and an `id` always carries the same `revision`, on the stream and in a webhook. |
| `type` | `board.changed`. A webhook test sends `ping`, which has only `id`, `type` and `at`. Ignore types you do not know: more may be added. |
| `boardId` | The board that changed. |
| `revision` | The board's revision now: what `GET /api/v1/boards/:id/revision` returns and what a write takes. |
| `at` | When the change was announced, in milliseconds. |

An event says that a board changed, never what changed or who changed it. Read the board with your key to find out; the vault and the board's access rules then apply to what you are given, as on any read.

What to rely on:

- **You hear about a board exactly when your key could read it.** A board key hears about its board, a profile key about its owner's personal boards, an organisation key about that organisation's boards. This is checked each time an event is sent, so a key that loses a board, or whose plan lapses, stops hearing about it.
- **Changes are gathered.** A board being edited saves every few seconds. The first change is announced at once; changes in the following second are announced together, as one event with the revision the board has by then. Expect at most one event a second for a board.
- **Treat an event as "read this board again".** Compare `revision` with the one you hold and skip the read when they are equal. Your own writes are announced too: the `revision` in the event is the one your write was answered with.
- **Order is not guaranteed.** A higher `revision` is newer.
- Votes on cards produce no event. They are not part of the board document the API serves.
- Anything that moves a board's `revision` produces one, not only an edit to its cards: renaming its URL, or moving it into an organisation, for example.

### Event stream: GET /api/v1/events

Open a WebSocket and send the key in the `Authorization` header, as on any request:

```bash
npx wscat -c wss://api.jokelboard.com/api/v1/events \
  -H "Authorization: Bearer $JKB_TOKEN"
```

```text
< {"type":"hello","key":{"id":"tok_abc123","kind":"board"},"heartbeatSeconds":30}
< {"id":"evt_8XVZN0vOcvA94gAM","type":"board.changed","boardId":"board-abc123","revision":1796073991785,"at":1796073991787}
```

The key is accepted in the header only, not in the URL and not in a message. A browser's `WebSocket` cannot set that header, which is deliberate: an API key does not belong in a web page. Connect from a server, a script or a desktop tool.

Every message is one JSON object in a text frame.

| From | Message | Meaning |
|---|---|---|
| Server | `{ "type": "hello", "key": { "id", "kind" }, "heartbeatSeconds": 30 }` | First message after the handshake. |
| Server | `{ "type": "board.changed", ... }` | An [event](#the-event). |
| You | `{ "type": "ping" }` | Optional. Answered `{ "type": "pong" }`. |
| Server | `{ "type": "error", "error": "unknown_message" }` | You sent anything else. The stream stays open. |

The server sends a WebSocket ping every 30 seconds. WebSocket libraries answer it for you; a client that does not is disconnected after the next one.

**A stream has no history.** When you connect, and every time you reconnect, read the revision of each board you follow once (`GET /api/v1/boards/:id/revision`), then rely on events.

**Reconnect.** Streams are closed when the service is deployed, and now and then by the network in between. Reconnect with a delay that grows (1 s, 2 s, 4 s, up to a minute) and has some randomness in it, so that clients do not all return in the same instant. [`node-event-stream.js`](./Examples/node-event-stream.js) does this.

A handshake that is refused is answered as the REST call would be, with the same JSON errors:

| HTTP | `error` | Meaning |
|---|---|---|
| 401 | `api_token_required`, `invalid_api_token` | No key, or one that is unknown, revoked or expired |
| 403 | `api_scope_required`, `api_endpoint_permission_denied`, `api_access_blocked` | The key cannot list and read boards, or the plan behind it (the account's, or for an organisation key the organisation's) does not include the API |
| 426 | `upgrade_required` | The URL was fetched, not opened as a WebSocket |
| 429 | `too_many_streams` | The key, its account or organisation, or your address already holds as many streams as it may ([limits](#event-limits)) |
| 429 | `rate_limited` | Too many connection attempts ([limits](#event-limits)) |
| 503 | `server_restarting` | The service is restarting. Connect again after a moment |

Once open, a stream ends with one of these close codes:

| Code | Meaning | What to do |
|---|---|---|
| `1001` | The service is restarting | Reconnect |
| `1006` | The connection was lost | Reconnect |
| `1008` | You sent too many frames: messages, and WebSocket pings and pongs, count alike | Fix the client, then reconnect |
| `1009` | You sent a message over 1 KiB | Fix the client, then reconnect |
| `4401` | The key was revoked or has expired | Stop. Mint a new key |
| `4403` | The plan behind the key no longer includes the API | Stop until the plan is restored |

### Webhooks

> Webhooks are being rolled out. Until they are enabled the endpoints below answer `404 not_found` and the key pages show no **Webhook** control. The event stream is available now.

A key can have one webhook: an HTTPS address that is sent the events the key would hear on a stream. Set it where the key is managed:

- **A board key:** the board's **Automations** menu, **Programmatic Board API**, **Events**.
- **A profile key:** **User Settings -> Security -> API Keys**, the key's **Webhook** button.
- **An organisation key:** the organisation's **API Keys** tab, the key's **Webhook** button.

or with the session-authenticated endpoints beside the key's own:

| Keys | List | One key's webhook |
|---|---|---|
| A board's | `GET /api/v1/boards/:id/webhooks` | `/api/v1/boards/:id/tokens/:tokenId/webhook` |
| Profile | `GET /api/me/webhooks` | `/api/me/tokens/:tokenId/webhook` |
| An organisation's | `GET /api/organisations/:id/webhooks` | `/api/organisations/:id/tokens/:tokenId/webhook` |

Like the key endpoints, these take the website's session cookie and CSRF token, not a bearer key. `PUT` also needs a fresh sign-in, as minting a key does: a session older than five minutes is answered `401 reauth_required` with a `reauthPath` to sign in again. Listing, testing and removing do not.

**Only the member a key acts as can set or test its webhook:** whoever created a board or profile key, or the creator of an organisation key. Anyone else is answered `403 webhook_key_owner_required`. A key's events follow that member's access to the boards, so an address they set stops being told when they lose that access; if a colleague could point your key at an address of theirs, they would keep hearing about your boards after leaving. Anyone who manages the keys can see that a key has a webhook and can remove it. To send your own events somewhere, create a key of your own.

The list answers `{ "webhooks": [...], "ownTokenIds": [...] }`: every webhook on that surface, and the ids of the keys whose webhook you may set.

| Method | Body | Answer |
|---|---|---|
| `PUT .../webhook` | `{ "url": "https://..." }` | `201` `{ webhook, secret }` for a new webhook. The signing secret (`whsec_...`) is shown this once. |
| `PUT .../webhook` | `{ "url": "https://..." }` on an existing one | `200` `{ webhook }`. The address changes; the secret is kept. |
| `PUT .../webhook` | `{ "rotateSecret": true }` | `200` `{ webhook, secret }`. A new secret; the old one stops working at once. |
| `PUT .../webhook` | `{}` | `200` `{ webhook }`. Turns a disabled webhook back on where it is. |
| `DELETE .../webhook` | | `200` `{ "ok": true }` |
| `POST .../webhook/test` | | `200` `{ ok, status, error, durationMs }` after sending one `ping` event. `error` is `http_<status>`, `timeout` or `unreachable` (no answer could be had from the host). A host that does not resolve, or whose certificate is not trusted, may be reported instead as a `5xx` status of Cloudflare's, which makes the request, such as `http_526`. `429 webhook_busy` while a delivery to the webhook, or to its host, is in flight: try again in a moment. `503 webhooks_unavailable` when Jokelboard could not send the test at all, which says nothing about your address |

```json
{
  "webhook": {
    "tokenId": "tok_abc123",
    "host": "hooks.example.com",
    "urlPreview": "https://hooks.example.com/…a1b2",
    "status": "active",
    "disabledReason": null,
    "createdAt": 1796073000000,
    "updatedAt": 1796073000000,
    "failingSince": null,
    "retryAt": null,
    "lastAttemptAt": 1796073991800,
    "lastSuccessAt": 1796073991800,
    "lastStatus": 200,
    "lastError": null
  }
}
```

The address is never sent back in full, only its host and last characters: a webhook address often carries its own credential, and on a board everyone who manages the board's keys sees this. `status` is `active`, `failing` (the last attempt failed and it is being retried) or `disabled`.

A webhook address must be `https://` on the standard port, with no username or password, and must name a host that is reachable from the internet: a hostname, not an IP address. Anything else is refused with `400 invalid_webhook_url` and a `reason`: `invalid_url`, `insecure_scheme`, `blocked_port`, `credentials_in_url`, `blocked_hostname` or `blocked_address` (an IP address was given). A key that would never be sent an event cannot have one, or test one (`400 webhook_unsupported_key`): a plugin key, or an organisation key without the `boards.read` and `boards.list` permissions. The keys of one account, or of one organisation, can have 20 webhooks between them (`409 webhook_limit`); a profile or organisation key reaches many boards with one. Revoking a key removes its webhook.

#### A delivery

```http
POST /your/path HTTP/1.1
Content-Type: application/json
User-Agent: Jokelboard-Webhooks/1
X-Jokelboard-Delivery: whd_Zk3vJ0aUq1Yp9xNw
X-Jokelboard-Signature: t=1796073991,v1=5f2b...c9
```

```json
{
  "id": "whd_Zk3vJ0aUq1Yp9xNw",
  "sentAt": 1796073991800,
  "events": [
    { "id": "evt_8XVZN0vOcvA94gAM", "type": "board.changed", "boardId": "board-abc123", "revision": 1796073991785, "at": 1796073991787 }
  ]
}
```

`events` usually holds one event. It holds several (50 at most) when boards changed while an earlier request to you was in flight or being paced: you are sent one request at a time, at most one every 5 seconds, and a board appears in a request once, with its latest revision.

Answer with any `2xx` within 10 seconds. Do the work afterwards: a receiver that reads boards before it answers will time out. Anything else is a failure, including a redirect, which is never followed.

Deliveries arrive from Cloudflare's network, not from one fixed address. Do not allow-list them by IP address: [verify the signature](#verifying-a-webhook).

| What happens | What Jokelboard does |
|---|---|
| A failure | Tries again after 30 seconds, then 2 minutes, 10 minutes, 1 hour, and every 6 hours. The events keep their `id`; the delivery gets a new one. |
| `429` or `503` with `Retry-After` | Waits that long if it is longer than the step above (6 hours at most). |
| An event undelivered for 24 hours | Drops it. |
| `410 Gone` | Disables the webhook at once. |
| Every delivery failing for 3 days | Disables the webhook. |

A disabled webhook is sent nothing and nothing is queued for it. Save it again to turn it back on, then read your boards once, as after a reconnect. Saving a webhook that is waiting to retry sends what is queued straight away, so after fixing your receiver you do not have to wait out the delay.

#### Verifying a webhook

Anyone can POST to your address. The signature proves a request came from Jokelboard and was not altered.

`X-Jokelboard-Signature` is `t=<unix seconds>,v1=<hex>`, where `v1` is the HMAC-SHA256, keyed with the webhook's secret, of the text `<t>.<raw body>`. To verify:

1. Read the body as the bytes that arrived. Do not parse and re-serialise it first.
2. Compute `HMAC-SHA256(secret, t + "." + body)` as lowercase hex.
3. Compare it with `v1` in constant time.
4. Refuse a `t` more than 5 minutes from your clock, so a captured request cannot be replayed later.

```js
const crypto = require('node:crypto');

function verify(secret, signatureHeader, rawBody, toleranceSeconds = 300) {
  const match = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(signatureHeader || '');
  if (!match) return false;
  const [, t, v1] = match;
  if (Math.abs(Date.now() / 1000 - Number(t)) > toleranceSeconds) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(v1));
}
```

```python
import hashlib, hmac, re, time

def verify(secret: str, signature_header: str, raw_body: bytes, tolerance: int = 300) -> bool:
    match = re.fullmatch(r"t=(\d+),v1=([0-9a-f]{64})", signature_header or "")
    if not match:
        return False
    t, v1 = match.groups()
    if abs(time.time() - int(t)) > tolerance:
        return False
    expected = hmac.new(secret.encode(), t.encode() + b"." + raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, v1)
```

Delivery is at least once, so the same event can arrive twice. Keep the `id` of events you have handled, or simply compare `revision` with the one you hold. [`node-webhook-receiver.js`](./Examples/node-webhook-receiver.js) is a complete receiver.

### Event limits

| Limit | Value |
|---|---|
| Streams open at once for one key | 8 |
| Streams open at once for all the keys of one account, or of one organisation | 32 |
| Streams open at once from one IP address (an IPv6 /56 counts as one) | 32 |
| Connection attempts for one key | 30 in 5 minutes, on top of the [request budgets](#rate-limits-and-quotas) every request spends |
| Frames you send on a stream (messages, pings and pongs) | 20 in 10 seconds, 1 KiB each |
| Events for one board | 1 a second |
| Webhooks for one key | 1 |
| Webhooks for all the keys of one account, or of one organisation | 20 |
| Webhook requests to one address | 1 at a time, 1 every 5 seconds |
| Webhook requests in flight to one host, whoever they are for | 2 |
| Events in one webhook request | 50 |
| Saving or removing webhooks | 30 an hour for an account |
| Webhook tests | 10 in 10 minutes for an account |

---

## Board Plugin API

The Board Plugin API uses bearer auth and either `plugin:checklist` or `boards:write` scope.

### GET /api/v1/plugin/access-level

Capability probe used by plugin and in-product UI. With bearer auth, the response reflects the token scopes. With a logged-in web session, the response reflects the user's tier and organisations.

### GET /api/v1/plugin/boards/:id

Returns only the board/list/card/checklist shape needed by plugin clients. Cover images are not hydrated. Successful responses send `ETag` / `Cache-Control: private, no-cache` and honour `If-None-Match` with `304`. A matching 304 is answered from board metadata and does not parse the stored document.

```json
{
  "board": {
    "id": "board-abc123",
    "name": "Sprint 42",
    "lists": [
      {
        "id": "list-abc",
        "title": "Backlog",
        "cards": [
          {
            "id": "card-abc",
            "title": "Fix login redirect",
            "checklist": { "items": [] }
          }
        ]
      }
    ]
  }
}
```

### POST /api/v1/plugin/boards/:id/cards/:cardId/checklist-items/:itemId/toggle

Toggles one checklist item. The request needs no body:

```bash
curl -sS -X POST -H "Authorization: Bearer $JKB_TOKEN" \
  "https://api.jokelboard.com/api/v1/plugin/boards/$BOARD_ID/cards/$CARD_ID/checklist-items/$ITEM_ID/toggle"
```

Response:

```json
{
  "ok": true,
  "item": {
    "id": "cli_abc123",
    "text": "Deploy fix",
    "done": true
  }
}
```

---

## Sandbox API

The Sandbox API is a fake copy of the Programmatic Board API and Board Plugin API for building and testing bots and integrations **before** you have a paid plan or a real key. It needs a free [sandbox key](#sandbox-keys), which any account can mint. It has the same routes, request validation, error codes, status codes, and response shapes as `/api/v1/*`, but it runs on fake data and **stores nothing**: no database, no sessions, no live updates. Break it as much as you like.

```text
production   https://api.jokelboard.com/api/v1/...
sandbox      https://api.jokelboard.com/api/sandbox/v1/...     (also on https://jokelboard.com)
```

To move between them, change the base URL and the key, and use board and list ids that exist on that side: the sandbox's boards and lists are fixed (`sbx-personal`, `sbx-list-done`, ...), while a real key needs the ids of boards it can reach. Your request and response handling does not change.

```bash
# A self-describing manifest: personas, boards, scenarios and limits. No key needed.
curl -sS https://api.jokelboard.com/api/sandbox/v1

export JKB_SANDBOX_KEY="jkb_sbx_..."   # User Settings -> Security -> API Keys, type Sandbox API

curl -sS -H "Authorization: Bearer $JKB_SANDBOX_KEY" \
  https://api.jokelboard.com/api/sandbox/v1/boards/sbx-personal

curl -sS -X POST \
  -H "Authorization: Bearer $JKB_SANDBOX_KEY" -H "Content-Type: application/json" \
  -d '{"listId": "sbx-list-done", "title": "Hello from my bot"}' \
  https://api.jokelboard.com/api/sandbox/v1/boards/sbx-personal/cards

# The same key acting as an organisation key with a bot identity.
curl -sS -H "Authorization: Bearer $JKB_SANDBOX_KEY" -H "X-Sandbox-Persona: org" \
  https://api.jokelboard.com/api/sandbox/v1/boards/sbx-org
```

Every response the sandbox itself sends carries `X-Jokelboard-Sandbox: 1`. Runnable scripts: [`sandbox-smoke.sh`](./Examples/sandbox-smoke.sh) and [`node-sandbox-resilience.js`](./Examples/node-sandbox-resilience.js).

### Sandbox keys

Every sandbox call except the manifest needs a sandbox key (`jkb_sbx_...`). Mint one in **User Settings -> Security -> API Keys**, type **Sandbox API**, or with `POST /api/me/sandbox-keys` (see [Sandbox API Keys](#sandbox-api-keys)). The secret is shown once. Real API keys do not work in the sandbox, and sandbox keys do not work on `/api/v1`.

| Account | Sandbox keys | Request budget |
|---------|--------------|----------------|
| Free | 1 | 200 requests per 30 minutes |
| Personal subscription (any personal plan above Free) | 3 | 300 requests per 15 minutes |

The budget belongs to the **account** and is shared by all of its sandbox keys, so a second key does not add requests. The plan is checked on every call, so an upgrade or downgrade applies straight away; organisation plans do not count. A spent budget returns `429 rate_limited` with `Retry-After` and `RateLimit-*`, the same shape as production. The manifest reports these numbers under `keys.perAccount`.

Anything that is not a live sandbox key returns `401 invalid_api_token` (the sandbox adds a `message` hint that production's bare `{ "error" }` does not have). A missing header returns `401 api_token_required`.

### Personas: `X-Sandbox-Persona`

Your sandbox key can act as any of these personas. Each takes a different path through the real authentication chain, so you can test how your code reacts to each outcome. Pick one per request with `X-Sandbox-Persona: <name>`; without the header the key acts as `full`. An unknown name returns `400 unknown_sandbox_persona` and lists the valid names.

| Persona | Acts as | Use it to test |
|---------|---------|----------------|
| `full` | Personal key, Ultra, `boards:read` + `boards:write` | The happy path. Reaches the `sbx-personal` board only. |
| `readonly` | Personal key, `boards:read` | Reads work; every write returns `403 api_scope_required`. |
| `plugin` | Personal key, `plugin:checklist` | The Board Plugin API. Programmatic routes return `api_scope_required`. |
| `org` | Organisation key with an official bot identity | Reaches the `sbx-org` board only. Comments are signed as `Sandbox Bot`, new cards are unassigned, and the Plugin API is refused (`plugin_not_supported_for_org_tokens`). |
| `org_limited` | Organisation key limited to `me.read`, `boards.list`, `boards.read` | `403 api_endpoint_permission_denied` naming the missing `permission`; no vault access. |
| `tier_blocked` | A key whose plan was downgraded | `403 api_access_blocked` on every call. |
| `rate_limited` | A key that has spent its budget | `429 rate_limited` with `Retry-After` and `RateLimit-*` on every call. |

A board outside the persona's reach, such as `full` asking for `sbx-org`, is `404 not_found`, exactly like a missing board. Every call spends your account's budget, whichever persona it uses.

### Sandbox boards

`sbx-personal` (reached by personal keys) and `sbx-org` (reached by organisation keys) hold the same document:

- Lists `sbx-list-todo`, `sbx-list-doing`, `sbx-list-done`.
- Card `sbx-card-1` with a label, a comment, a due date, and a checklist (items `sbx-item-1` to `sbx-item-3`); card `sbx-card-2`; card `sbx-card-3`. Neither of the last two has a checklist, so the plugin toggle answers `no_checklist` for them.
- One vaulted card, `sbx-card-vaulted`.
- Board revision `1760000000000`.

Board documents are in their stored shape, exactly as on a real board: empty `labels`, `comments`, a `null` due date, or an empty checklist are absent rather than empty.

### Forcing a failure: `X-Sandbox-Scenario`

Send this header on any authenticated request to receive that response instead of the endpoint's normal one. It is applied after the key's own scope and permission checks, so a read-only key still gets its `api_scope_required`. An unknown name returns `400 unknown_sandbox_scenario` and lists the valid names.

| Scenario | Response |
|----------|----------|
| `revision_conflict` | `409 revision_conflict` with `currentRevision`. Re-read the board and retry. |
| `rate_limited` | `429 rate_limited` with `Retry-After` and `RateLimit-*`. |
| `card_rate_limited` | `429 card_rate_limited` with `Retry-After` (the 10-cards-per-5-seconds burst guard). |
| `card_limit` | `409 card_limit`. Quota errors are **409**, not 403. The numbers are illustrative. |
| `api_access_blocked` | `403 api_access_blocked`. A personal key gets the "requires personal Ultra" body; an organisation key gets the "organisation plan does not include API access" body, with `orgId`. |
| `forbidden` | `403 forbidden`. |
| `not_found` | `404 not_found`. |
| `vault_access_required` | `403 vault_access_required`. |
| `server_error` | `500` with a **plain-text** body (`Internal server error`), not JSON. |
| `bad_gateway` | `502` with an **HTML** body. Do not assume every error response is JSON. |

Because the header applies to one request, you can test a retry path by sending it on the first attempt only and omitting it on the retry. [`node-sandbox-resilience.js`](./Examples/node-sandbox-resilience.js) does exactly that.

### What a green sandbox run does not prove

The sandbox is deliberately simple. These are the differences from production:

- **It is stateless.** A write is validated and answered with the board as it would now be, but the next read is the pristine fixture again. A bot that creates a card and then asserts that it appears in `GET /boards/:id` fails in the sandbox and passes in production.
- **Revisions cannot go stale.** A `revision` is accepted if it equals the board revision (`1760000000000`) or is up to 1000 above it, and a write answers with the revision you sent **plus one**, so a client that chains revisions runs end to end. Any other value is `409 revision_conflict`. The sandbox cannot detect that *another writer* got in first; test that path with `X-Sandbox-Scenario: revision_conflict`. A write with no `revision` succeeds with the `Warning: 299` header, as in production.
- **Only ids the sandbox issued resolve.** A card or list you create gets an `sbx-new-card-*` / `sbx-new-list-*` id that ends in a short checksum, and later calls accept exactly those, so create, update, then move flows work. Any other id you invent (a typo, a stale id, a made-up `sbx-new-card-anything`, or a custom `id` you passed on create) is `404 card_not_found` or `list_not_found`. Vaulting and restoring work on any known card, as if you had just vaulted it.
- **Plan quotas and cover images are not simulated.** Use `X-Sandbox-Scenario: card_limit` to see the error shape. A full board read answers `board.images` as `"refs"` when you ask for `images=refs` and `"embed"` otherwise; the sandbox never sends `413 images_too_large_to_embed`.
- **Request bodies are capped at 256 KB.** Production accepts up to 4 MiB for board writes, so a large `PUT` that works in production returns `413 payload_too_large` here.
- **The plugin toggle always flips the fixture's value**, so toggling twice returns the same answer twice. `GET /plugin/access-level` needs a token (production also has a browser-session mode).
- **Rate limits are the sandbox's own:** your account's [sandbox budget](#sandbox-keys), plus a backstop of 1200 requests per IP per 15 minutes, reported in `RateLimit-*`. They say nothing about your production budget. The card-creation burst guard exists only as a scenario.
- **Bot identity on whole-board writes.** The `org` persona signs comments as the bot, but a whole-board `PUT` is not re-stamped, whereas production also overwrites forged bot stamps.
- **Every persona that can write can also read**, so the board-less write reply a restricted key gets in production (see [Write responses](#write-responses)) cannot be produced here.
- `board.url` points back into the sandbox, responses are not gzipped, and there are no side effects: no audit log, no @-mention notifications, no live updates.
- **There are no [events](#events).** The sandbox has no event stream and no webhooks, and nothing in it changes for one to report.

### Behaviour it reproduces

These catch real integrations out, and the sandbox returns the same errors:

- Card and list titles and comment text reject `<` and `>`, so a Discord mention such as `<@123456>` in a card title returns `400 title_required` (in a comment, `400 text_required`). A title containing a tab passes that check but is refused when the board is saved, with `400 invalid_card_title`. Labels are looser: an *object* label whose `name` contains `<` or `>` is silently dropped, while a *string* label such as `"<@123>"` is kept as is.
- Attachment URLs must be `http://` or `https://`; anything else returns `400 invalid_attachment_url`.
- A `PUT` replaces the whole board. A key without vault access keeps the stored vault regardless of the `vaultedCards` it sends.
- `GET /me` under the `org` and `org_limited` personas returns `organisation` (`sbx-org-1`, "Sandbox organisation") and no `user`, as production does for an organisation key.
- `ETag` / `If-None-Match` work on `GET /boards/:id`, `/revision`, and the plugin board. A `304` has no body.

### Moving to production

1. Change the base URL to `https://api.jokelboard.com/api/v1`, the token to a real key (see [Managing API Keys](#managing-api-keys); personal keys need Ultra, organisation keys need FL PRO or above), and the board and list ids to ones that key can reach. `sbx-personal` and the other sandbox ids return `404 not_found` on `/api/v1`.
2. Re-run your integration tests against a scratch board you own. That is the only way to cover what the sandbox cannot: persistence, real revision races, plan quotas, and large boards.

---

## Data Model

### BoardData

```ts
interface BoardData {
  title?: string;
  lists: BoardList[];
  presets?: {
    labels?: Array<{
      id: string;
      name: string;
      color: string;
      twoTone?: boolean;
      borderColor?: string;
    }>;
    checklists?: Array<{ id: string; name: string; items: string[] }>;
    fields?: Array<{ id: string; name: string; type: 'checkbox' | 'text' }>;
    cardCategory?: {
      name: string;
      defaultOptionId: string;
      options: Array<{ id: string; label: string; color: string }>;
    };
    cards?: {
      default?: Record<string, unknown>;
      templates?: Array<Record<string, unknown>>;
    };
  };
  [key: string]: unknown;
}
```

### BoardList

```ts
interface BoardList {
  id: string;
  title: string;
  cards: BoardCard[];
  vaultedCards?: BoardCard[]; // soft-deleted cards, see Vault
}
```

Soft-deleted cards live in each list's `vaultedCards` array rather than a single board-wide trash. Deleting a list removes that list and its vault together.

### BoardCard

```ts
interface BoardCard {
  id: string;
  kind?: 'filler' | 'title' | string;
  chevrons?: boolean; // title cards only; omitted means the chevrons are shown
  fillerStyle?: 'line' | 'text'; // filler cards only; omitted means text
  ticket?: string;
  createdAt?: number; // Unix epoch ms, server-stamped at creation (see below)
  title: string;
  categoryId?: string;
  severity?: string; // legacy fallback only
  description?: string;
  descriptionMode?: 'plain' | 'markdown' | 'fields';
  descriptionSize?: 'small' | 'large'; // omitted means normal
  fieldValues?: Record<string, string>;
  labels?: Array<{ id?: string; name: string; color?: string; twoTone?: boolean; borderColor?: string }>;
  assignees?: string[];
  comments?: Array<{
    id: string;
    author: string;
    authorSub?: string; // human-authored comment
    botTokenId?: string; // server-stamped official bot key
    botOrgId?: string; // organisation that owns the bot key
    text: string;
    ts: number;
    kind?: 'docucomment' | 'comment';
    reactions?: Record<'👍' | '🎉' | '👀' | '✅' | '🚀' | '🔥', string[]>; // emoji -> user ids
  }>;
  checklist?: {
    items: Array<{ id?: string; text: string; done: boolean }>;
  };
  attachments?: Array<{ id?: string; name: string; url: string }>;
  due?: { iso?: string; in?: string; overdue?: boolean } | null;
  dateType?: 'static' | 'employee'; // omitted means due
  dueJoin?: { iso: string } | null;
  dueDepart?: { iso: string } | null;
  image?: {
    data?: string; // data URL; absent when the document carries references
    mediaId?: string; // the stored image; present on every cover the server has stored
    mime?: string;
    w: number;
    h: number;
    bytes: number;
  } | null;
  components?: Record<string, boolean>;
  vaultedAt?: number; // set only while the card is in vaultedCards
  vaultedBy?: string | null; // set only while the card is in vaultedCards
}
```

`botTokenId` and `botOrgId` are read-only provenance fields. The server stamps them only on new comments written by a configured organisation bot key, strips forged stamps, and prevents later writes from changing an existing bot-stamped comment's identity.

A title card (`kind: "title"`) is a heading on a list, shown between `≪ ≫` chevrons unless `chevrons` is `false`. A filler card shows its title as text, or as a plain divider line when `fillerStyle` is `"line"`. Both fields are set in the board UI or by a whole-board `PUT`; `PATCH` cannot change them. A whole-board `PUT` that stores any other value is rejected with `invalid_chevrons` or `invalid_filler_style`. `projection=cards` keeps `kind` but drops `chevrons` and `fillerStyle`.

`reactions` holds the emoji reactions people leave under a comment, keyed by emoji, each with the user ids that reacted. Only the six emoji above are stored, and an emoji with no one left is omitted, as is `reactions` itself when a comment has none. Reactions are a person's own: an API key is not a person, so no API write can add, remove, or change them. A whole-board `PUT` keeps every stored reaction whatever its payload sends, so a client that round-trips the board cannot drop one. When a user's account is erased, their reactions are removed.

`createdAt` is the card's creation time in Unix epoch milliseconds. It is server-owned: stamped when the card is created (board UI or `POST /boards/:id/cards`), and implausible client-supplied values are replaced or dropped at save time. Cards created before the field existed have their timestamp recovered from the card id encoding where possible — both on API reads and via a persistent backfill on the board's next save. A card whose creation time is genuinely unknown omits the field; the API never fabricates a date.

Validation highlights:

- Card titles are capped at 200 characters.
- List titles are capped at 80 characters.
- Labels are capped at 50 per card.
- `description` is capped at 8,000 characters through card create/patch.
- `descriptionMode` must be `plain`, `markdown`, or `fields`.
- Checklist items are capped at 200 per patch.
- Attachment arrays are capped at 100 per patch.
- Plain-text title and label inputs reject control characters and angle brackets.
- Plan quotas still apply to lists, labels and storage bytes, and to total cards and cover-image cards on plans that cap them. Cover images count toward storage bytes at their own size.

---

## Optimistic Concurrency and Revisions

All mutating Programmatic Board API endpoints accept an optional `revision` field:

- `PUT /boards/:id`
- `POST /boards/:id/lists`
- `POST /boards/:id/cards`
- `PATCH /boards/:id/cards/:cardId`
- `POST /boards/:id/cards/:cardId/comments`
- `POST /boards/:id/cards/:cardId/move`
- `POST /boards/:id/cards/:cardId/vault`
- `POST /boards/:id/cards/:cardId/restore`
- `DELETE /boards/:id/vault/:cardId`

If supplied, `revision` must equal the board's current `updated_at` value. `DELETE /boards/:id/vault/:cardId` also accepts `revision` as a `?revision=` query parameter when a request body is impractical. A mismatch returns:

```json
{
  "error": "revision_conflict",
  "message": "Board was updated after the revision supplied with this request.",
  "currentRevision": 1715012345678
}
```

Recommended flow:

1. `GET /api/v1/boards/:id` (or `GET /api/v1/boards/:id/revision` when you only need the stamp)
2. Store `board.revision`
3. Send the write with that `revision`
4. On `409`, refetch and retry after merging your intended change

---

## Rate Limits and Quotas

`/api/v1` is **not** on the website session limiter. Bearer traffic uses three stacked budgets so shared egress IPs (Roblox game servers, CI) do not starve each other, while a leaked key still cannot flood the origin:

| Budget | Key | Window | Limit | Applies to |
|--------|-----|--------|-------|------------|
| Per token | SHA-256 of the presented `jkb_…` secret | 15 minutes | 3600 | Any well-formed `jkb_` bearer (including the first request of a new key) |
| Unauthenticated IP | Client IP | 15 minutes | 120 | Missing bearer, junk `jkb_…` values, and the first request of a key that has not yet authenticated on this process |
| Authenticated IP ceiling | Client IP | 15 minutes | 15000 | Keys that recently passed authentication, as a many-keys-from-one-IP backstop |

A bearer that only *looks* like `jkb_…` does **not** skip the 120 probe cap. After a key authenticates successfully it is remembered for the window, then uses the per-token 3600 budget plus the 15000 IP ceiling. Many real keys from one IP still share that 15000 ceiling; they do not stack 3600 each.

Exceeded budgets return HTTP `429` with `{ "error": "rate_limited" }` and standard `RateLimit-*` headers. Prefer `GET /boards/:id/revision` and `If-None-Match` so unchanged boards do not consume the token budget on a full document.

Website session routes remain at 3000 requests / 15 minutes per IP. The [Sandbox API](#sandbox-api) has its own per-account budgets, see [Sandbox keys](#sandbox-keys).

Opening an [event stream](#event-stream-get-apiv1events) spends these budgets like any request, once, when it connects. What streams and webhooks are limited to beyond that is in [Event limits](#event-limits). A stream costs far less than polling: one request for as long as it stays open.

### Request bodies

Bodies are limited by size, by shape, and by how many are being read at once.

| Limit | Value | When exceeded |
|-------|-------|---------------|
| Body size on board routes (`/boards`, `/boards/...`) | 4 MiB | `413 payload_too_large` with `maxBytes` |
| Body size on every other route | 256 KiB | `413 payload_too_large` with `maxBytes` |
| Body sent without a live API key | 16 KiB | `413 payload_too_large`, before the `401` |
| Objects and arrays in one JSON body | 4,096 plus one per 8 bytes of body, never more than 1,000,000 | `413 payload_too_complex` |
| Bodies in flight per key | 16, and 8 MiB in total when more than one is in flight | `429 rate_limited` |
| Bodies in flight across the whole service | shared budget | `503 server_busy` with `Retry-After: 1` |

A real board averages about one object or array per 60 bytes, so the shape limit only catches bodies that are almost entirely empty containers.

A single request is always admitted by the per-key rule, whatever its size, so a client that sends its board writes one at a time never sees that `429`. It differs from the request-budget `429` above: it carries no `RateLimit-*` headers, and it clears as soon as one of the key's requests finishes. Treat `503 server_busy` the same way: wait for `Retry-After` and resend.

Compressed request bodies (`Content-Encoding: gzip`, `deflate` or `br`) are accepted and must declare `Content-Length` (`411 content_length_required` otherwise; an unknown encoding is `415 unsupported_content_encoding`). What a compressed body may unpack to depends on its size on the wire:

| Compressed size | May unpack to |
|-----------------|---------------|
| up to 20 KiB | 1 MiB |
| up to 40 KiB | 2 MiB |
| larger | 4 MiB (the board-route limit) |

That allows about 50 times compression. For a body that compresses better than that, state its uncompressed size in bytes in an `X-Uncompressed-Length` header: the server then takes the limit from the stated size, rounded up to 256 KiB, 1 MiB, 2 MiB or 4 MiB, and never above 4 MiB. A body that unpacks past its limit is `413 payload_too_large`. Off the board routes a compressed body is still held to 256 KiB unpacked.

A request whose body takes more than 120 seconds to arrive is dropped.

### Card Creation Burst Guard

The v1 write surface limits new card creation to 10 cards per 5 seconds per user and board. This protects boards from runaway scripts and accidental import loops.

When exceeded:

```json
{
  "error": "card_rate_limited",
  "message": "Create at most 10 cards every 5 seconds.",
  "limit": 10,
  "windowMs": 5000,
  "retryAfter": 3,
  "attempted": 11,
  "current": 9
}
```

HTTP status: `429 Too Many Requests`.

### Plan Quotas

Every write is also checked against the governing tier's limits, including:

- Cards per board
- Lists per board
- Labels per card
- Cover-image cards per board
- Storage bytes, per board or per organisation depending on the plan

The plans that include the Programmatic Board API (personal Ultra; organisation FL Pro, Business, SME Business and Enterprise) do not cap cards or cover-image cards by count: storage bytes are their only ceiling, unless an enterprise has been given custom limits. Smaller plans keep their count caps.

Cover images count toward storage bytes on every plan, each at its own size (25 KiB at most), vaulted cards' covers included. The size is measured by the server from the image itself, never from the `bytes` a client sends.

Quota failures return a typed error such as `card_limit` or `list_limit` with upgrade metadata when available.

---

## Error Handling

Errors are JSON objects with a machine-readable `error` code. Many errors also include `message` and additional metadata.

A payload the server refuses for its content answers `400`. `403` means the key or its owner may not make the call, and `409` means a quota or a stale revision. Until November 2026 the whole-board content checks (`invalid_card_title`, `invalid_list_title`, `card_title_too_long`, `list_title_too_long`, `invalid_attachment_url`, `invalid_chevrons`, `invalid_filler_style` and the other `invalid_*` codes of a `PUT`) answered `403`; the codes and bodies are unchanged, so match on `error` rather than the status.

Common codes:

| Code | HTTP | Meaning |
|------|------|---------|
| `api_token_required` | 401 | Missing bearer token |
| `invalid_api_token` | 401 | Bad format, unknown token, revoked token, or unusable token owner |
| `api_scope_required` | 403 | Token lacks the route's required scope |
| `insufficient_scope` | 403 | Plugin route requires `plugin:checklist` or `boards:write` |
| `api_access_blocked` | 403 | Personal or org tier does not currently include Programmatic Board API access |
| `plugin_api_access_blocked` | 403 | Tier does not currently include Board Plugin API access |
| `plugin_not_supported_for_org_tokens` | 403 | Org key used on plugin endpoint |
| `forbidden` | 403 | User cannot access the board |
| `vault_access_required` | 403 | Board/profile token can view or edit the board but lacks vault access |
| `api_endpoint_permission_denied` | 403 | Organisation key is locked without the matching catalog key |
| `not_found` | 404 | Board or token not found, or the key's reach does not include that board |
| `list_not_found` | 404 | List not found |
| `card_not_found` | 404 | Card not found |
| `item_not_found` | 404 | Checklist item not found |
| `no_checklist` | 404 | Plugin toggle target card has no checklist |
| `revision_conflict` | 409 | Stale write revision |
| `list_exists` | 409 | Client-supplied list id already exists |
| `card_exists` | 409 | Client-supplied card id already exists |
| `invalid_projection` | 400 | `?projection=` was not `full` or `cards` |
| `invalid_list_filter` | 400 | `listId` and `lists` were both sent, or `lists` was empty |
| `invalid_images` | 400 | `?images=` was not `embed` or `refs` |
| `images_too_large_to_embed` | 413 | `?images=embed` on a board whose cover images total more than 2 MiB; carries `limit` and `current`. Read it with `images=refs` |
| `card_rate_limited` | 429 | Too many cards created in the burst window |
| `rate_limited` | 429 | Token or IP HTTP budget exceeded, or too many request bodies in flight for one key ([Request bodies](#request-bodies)) |
| `upgrade_required` | 426 | `GET /api/v1/events` was fetched, not opened as a WebSocket |
| `too_many_streams` | 429 | The key, its account or organisation, or the IP address already holds as many [event streams](#event-limits) as it may |
| `server_restarting` | 503 | An event stream was opened while the service was restarting; connect again |
| `webhook_key_owner_required` | 403 | A webhook was set or tested by someone other than the member the key acts as ([Webhooks](#webhooks)) |
| `invalid_webhook_url` | 400 | A webhook address was refused; `reason` says why ([Webhooks](#webhooks)) |
| `webhook_unsupported_key` | 400 | A webhook was set or tested on a key that would never be sent an event: no `boards:read` scope, or an organisation key without the `boards.read` and `boards.list` permissions |
| `webhook_busy` | 429 | A webhook test was asked for while a delivery to that webhook, or to its host, was in flight |
| `webhooks_unavailable` | 503 | A webhook test could not be sent at all; it says nothing about your address. Try again after `Retry-After` |
| `reauth_required` | 401 | A webhook was set with a session older than five minutes; sign in again at `reauthPath` |
| `webhook_limit` | 409 | The keys of the account or organisation already have 20 webhooks between them; carries `limit` |
| `payload_too_large` | 413 | Request body over the route's size limit, or a compressed body that unpacks past its limit; carries `maxBytes` |
| `payload_too_complex` | 413 | JSON body with far more objects and arrays than board data has |
| `content_length_required` | 411 | Compressed request body sent without `Content-Length` |
| `unsupported_content_encoding` | 415 | `Content-Encoding` other than `gzip`, `deflate` or `br` |
| `server_busy` | 503 | The service is reading too many request bodies at once; resend after `Retry-After` |
| `invalid_data` | 400 | Whole-board replacement payload is invalid |
| `invalid_card_patch` | 400 | Card patch payload failed validation |
| `invalid_card_title`, `invalid_list_title` | 400 | Whole-board payload has a title containing `<`, `>` or a control character |
| `card_title_too_long`, `list_title_too_long` | 400 | Whole-board payload has a card title over 200 characters or a list title over 80; carries `limit` |
| `invalid_attachment_url` | 400 | Whole-board payload has an attachment URL that is not `http://` or `https://` |
| `invalid_chevrons` | 400 | Whole-board payload set a title card's `chevrons` to something other than `true` or `false` |
| `invalid_filler_style` | 400 | Whole-board payload set a filler's `fillerStyle` to something other than `"line"` or `"text"` |
| `invalid_type` | 400 | Token creation type was not `programmatic` or `plugin` |
| `name_required` | 400 | Token/list/card name or title was empty after sanitisation |
| `name_reserved` | 400 | Organisation key name matched a reserved default name |
| `bot_name_invalid` | 400 | Bot name was missing or empty after sanitisation |
| `avatar_invalid` | 400 | Bot avatar was not a valid non-empty WebP data URL within the 16 KiB limit |
| `text_required` | 400 | Comment text was empty or rejected |
| `gone` | 410 | Legacy `POST /api/tokens` or `DELETE /api/tokens/:id` was called |
| `unknown_sandbox_scenario` | 400 | `X-Sandbox-Scenario` named a scenario that does not exist ([Sandbox API](#sandbox-api) only) |
| `unknown_sandbox_persona` | 400 | `X-Sandbox-Persona` named a persona that does not exist ([Sandbox API](#sandbox-api) only) |
| `sandbox_key_limit` | 409 | `POST /api/me/sandbox-keys` at the plan's sandbox-key cap |

Not every failure is a JSON object. An unhandled server error is a `500` with a plain-text body, and a proxy in front of the API can answer `502` with HTML when the origin is unreachable, so parse the body defensively. The [Sandbox API](#sandbox-api) can produce both on demand.

---

## Audit Logging and Mentions

On organisation and sub-organisation boards:

- Programmatic mutations are recorded in the board audit log.
- Vault, restore, and purge are audit-logged as `card.vaulted`, `card.restored`, and `card.purged`.
- Profile and board keys render the human API key owner as the actor.
- A configured organisation bot key renders an `actor_bot` object with `{ name, avatarUrl }` in board, organisation, and enterprise audit reads. The underlying `actor_sub`/`actor_username` remains present for human accountability.
- Audit bot identity is resolved at read time: configuring or renaming a bot changes how that key's older entries render. Revoking a configured key does not erase its historical bot attribution.
- Organisation key creation, revocation, bot update, and bot removal are recorded in the organisation audit log.
- Setting or removing an organisation key's [webhook](#webhooks), and a webhook being disabled after failing, are recorded there as `org_api_token.webhook_set`, `org_api_token.webhook_remove` and `org_api_token.webhook_disabled`, with the webhook's host and never its address.
- New comments written by a configured bot key are stamped with the bot name and show a `BOT` badge. Bot stamps are server-owned and cannot be forged through whole-board writes.
- Comment mentions (`@username`) create notification rows for matching org members who can view the board. Bot-authored notifications show the bot name while retaining the human creator's user id. One write creates at most 25 of them.
- One write lists at most 200 itemised audit entries. A larger change, such as a whole-board `PUT` touching hundreds of cards, is recorded as its first 200 entries plus one `board.changes_truncated` entry counting the rest.
- A write that changes the text of an existing comment is recorded as `card.comment_edited`.
- Plugin checklist toggles on org boards are also audit logged.

Personal boards do not write organisation audit entries.

---

## Examples

See the [`Examples/`](./Examples) directory:

- [`curl-basic.sh`](./Examples/curl-basic.sh) - minimal auth, board fetch, list/card/comment flow
- [`vault-flow.sh`](./Examples/vault-flow.sh) - list, vault, restore, and purge soft-deleted cards
- [`node-full-flow.js`](./Examples/node-full-flow.js) - Node.js 18+ flow with conflict retry, card patching, and move
- [`python-client.py`](./Examples/python-client.py) - Python `requests` client with field value patching and retries
- [`github-action-sync.yml`](./Examples/github-action-sync.yml) - GitHub Actions issue-to-card workflow
- [`plugin-checklist.sh`](./Examples/plugin-checklist.sh) - Board Plugin API: access probe, checklist listing, item toggle
- [`sandbox-smoke.sh`](./Examples/sandbox-smoke.sh) - tour of the [Sandbox API](#sandbox-api) with a free sandbox key: manifest, a create/comment/move flow, and forced failures
- [`node-sandbox-resilience.js`](./Examples/node-sandbox-resilience.js) - Node.js 18+ check that your client retries 409 and 429 and survives non-JSON 5xx, using sandbox scenarios
- [`node-event-stream.js`](./Examples/node-event-stream.js) - Node.js 22+ [event stream](#event-stream-get-apiv1events) client: reconnects with backoff, catches up after each connect, reads a board only when its revision moved
- [`node-webhook-receiver.js`](./Examples/node-webhook-receiver.js) - Node.js 18+ [webhook](#webhooks) receiver: verifies the signature over the raw body, answers first, de-duplicates by revision

---

## Security Best Practices

1. Treat API keys like passwords. A Programmatic Board API key with write scope can mutate every board in its reach.
2. Prefer the narrowest reach that works: board key before profile or organisation key.
3. Never commit keys to git. Use environment variables, GitHub Actions secrets, or a secrets manager.
4. Rotate and revoke unused keys.
5. Watch `last_used_at` in token lists.
6. Use HTTPS only.
7. Scan logs and `.env` files for the `jkb_` prefix before sharing them.
8. Give each organisation automation a descriptive key name and, when it acts publicly, a distinct bot identity so audit attribution stays legible.
9. Limit an organisation key to the endpoints its integration calls. A key without `boards.read` cannot read boards, including through the replies to its own writes.
10. Sandbox keys (`jkb_sbx_...`) reach only fake data, but they are tied to your account and spend its sandbox budget: keep them out of public repos and revoke a leaked one. Never send a real key to the Sandbox API.
11. [Verify every webhook](#verifying-a-webhook) before acting on it, and keep its signing secret (`whsec_...`) with your other secrets. If the secret leaks, replace it (`rotateSecret`). An unverified request to your webhook address tells you nothing.
12. Open the [event stream](#event-stream-get-apiv1events) from a server or a script, never from a web page: the key would be readable by anyone who opens the page.

---

## License

Jokelboard is proprietary commercial software. All rights reserved.

Documentation, examples, and API access are provided solely to customers with valid paid subscriptions in accordance with Jokelboard's terms of service. Unauthorized reproduction, modification, or distribution is prohibited.
