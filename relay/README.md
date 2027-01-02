# CheapBuddy Go Relay

Railway-only, API-first optional Relay for CheapBuddy. It is implemented in Go with Chi and `httputil.ReverseProxy`; it fronts Sub2API text APIs and an independently deployable NewAPI media API.

The Relay does not provide a creative UI, media storage, provider adapter, custom task protocol, webhook, WebSocket, queue, or automatic media-submit retry. Provider adaptation belongs to the NewAPI Task Plugin. The Relay preserves the approved upstream contracts and streams Responses SSE without buffering. Video multipart inputs use NewAPI request-scoped file placeholders; no persistent file API is added.

The pinned NewAPI release is in [NEWAPI_PIN.md](NEWAPI_PIN.md). Do not use a floating `latest` tag in staging or production.

## Runtime configuration

All values below are Railway secrets/configuration, never frontend variables:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Relay-owned PostgreSQL schema connection. |
| `REDIS_URL` | Relay Redis ACL/prefix connection. |
| `SUB2API_INTERNAL_URL` | Railway-private Sub2API base URL. |
| `RELAY_SUB2API_BILLING_INTERNAL_URL` | Private Sub2API listener for identity, model permissions, and credit operations. These calls use `SUB2API_INTERNAL_URL` when this is empty. |
| `RELAY_SUBSCRIPTION_MEDIA_BILLING_ENABLED` | Defaults to `false`. Requires the private credit listener and membership media decision service. |
| `MEMBERSHIP_SUBSCRIPTION_NEWAPI_MEDIA_ENABLED` | Defaults to `false`. Enables membership to approve NewAPI media for supported models on eligible subscription windows. |
| `MEMBERSHIP_SUBSCRIPTION_NEWAPI_GROUP_IDS` | Optional comma-separated IDs of partner plan groups that can use both supported NewAPI media models. Every configured group must belong to a partner. |
| `NEWAPI_INTERNAL_URL` | Railway-private NewAPI base URL. |
| `SUB2API_RELAY_SERVICE_TOKEN` | Sub2API private identity and credit bridge credential. |
| `NEWAPI_ADMIN_TOKEN` | Server-only NewAPI admin credential. |
| `RELAY_TOKEN_ENCRYPTION_KEY` | Encrypts stored NewAPI shadow tokens. |
| `RELAY_INTERNAL_ADMIN_TOKEN` | Restricts internal targeted cache purge. |
| `RELAY_MODEL_ALIASES_FILE` | JSON file mapping public/catalog model IDs to downstream routing IDs. The target can be an internal Sub2API ID rather than a provider-native ID. The production image includes `config/model-aliases.json` at `/etc/cheapbuddy/config/model-aliases.json`. |
| `RELAY_MODEL_ALIASES` | Optional JSON object override for the aliases file. When set, it takes precedence over `RELAY_MODEL_ALIASES_FILE`; set to `{}` to disable all aliases. |
| `RELAY_MODEL_CATALOG_ALLOWLIST` | Optional comma-separated exact model IDs returned by `/v1/models`. This filters discovery only; request routing and media capability configuration remain unchanged. |
| `RELAY_ENFORCE_MEDIA_MODEL_PERMISSIONS` | Optional boolean, default `false`. When `true`, Relay checks the customer's Sub2API group allowlist through the private CheapBuddy permission endpoint before exposing media discovery, detail, submission or pricing. |
| `RELAY_PUBLIC_URL` | Optional public origin used for short-lived media URLs; when omitted, Relay derives the origin from the request and trusted proxy headers. |
| `RELAY_VERIFIED_MODELS` | Comma-separated media models allowed by Relay. |
| `RELAY_VISIBLE_MEDIA_MODELS` | Optional subset of verified media models shown by `/v1/models`; omitted means all verified models are shown. Hidden verified models remain callable by ID. |
| `RELAY_MEDIA_CAPABILITIES_BY_MODEL` | Optional JSON capability overrides for verified models whose upstream API endpoint metadata does not describe media actions (for example, a video task exposed through an OpenAI Responses endpoint). |
| `RELAY_RESERVATION_QUOTA_BY_MODEL` | JSON bounded reservation per media model. |
| `RELAY_MEDIA_MULTIPLIER_BY_MODEL` | JSON customer multiplier applied once to the final NewAPI quota. |
| `RELAY_MEDIA_BILLING_MODE_BY_MODEL` | Explicit `disabled`/`free`/`paid` mode per media model. Qingyan uses NewAPI final usage when enabled. |

For the first Hypit trial, add the exact NewAPI model IDs
`gpt-image-2`, `doubao-seedance-2-0-mini-260615`, `MiniMax-H3`,
`mimo-v2.5-tts-voicedesign`, `fishaudio/voice-design-1`,
`fishaudio/voice-clone`, and `victor-upmeet/whisperx` to the verified model,
reservation, multiplier, and billing maps. The corresponding public media
routes are `/v1/images/*`, `/v1/videos`, `/v1/audio/speech`, and
`/v1/audio/transcriptions`.

`RELAY_VERIFIED_MODELS` and billing mode must agree. `MiniMax-H3` requires an
explicit billing mode before it is routed; legacy verified media models retain
the paid default for compatibility. A model missing verification is neither
routed nor returned by `/v1/models`. `RELAY_VISIBLE_MEDIA_MODELS` can hide a
verified legacy model from discovery without removing its request route or
authenticated `/v1/models/{id}` detail lookup. Optional settings include route allowlists,
CORS, rate limits (including `RELAY_AUTH_RATE_LIMIT`), and cache TTLs. Identity
cache defaults to `180s`; mapping cache defaults to `30m`.
Relay reuses a cached identity only after Sub2API has authenticated the same
request through model discovery or media permissions. All other media paths
validate the key with Sub2API so rotation takes effect before the cache expires.

Before setting `RELAY_ENFORCE_MEDIA_MODEL_PERMISSIONS=true`, configure each
Sub2API group's exact media model allowlist while preserving its other
permissions. Relay checks the group allowlist through the authenticated private
`/api/internal/cheapbuddy/media-model-permissions` endpoint, independently of
the public text catalog and provider mappings. Global Relay verification and
billing maps still apply; they do not grant customer access. A media model
absent from the customer's group is excluded from discovery and rejected with
`403` for detail, submission (including `/v1/chat/completions`) and pricing
before shadow identity creation, NewAPI requests or wallet holds. Permission
lookup `401`, `403` and `429` responses retain their public error semantics;
all other failures fail closed with `502`. No authorized media IDs means model
discovery skips the NewAPI shadow catalog and preserves the existing text rows.
Hidden verified models still require an exact group allowlist ID to remain
callable.
The switch does not change task ownership checks, polling, downloads or media
uploads. Leave it unset or `false` to preserve legacy media access.

Set `RELAY_SUB2API_BILLING_INTERNAL_URL` to migrate identity and model permission
lookups, wallet reserve, capture, and release, including pending requests.
Retries continue to use the configured listener.

The opt-in membership contract is
`POST /internal/membership/media-decision`, authenticated with
`RELAY_MEMBERSHIP_MEDIA_TOKEN`. Relay sends `user_id`, `api_key_id`, `model`,
and `path` after authenticating the key and checking the existing membership
group guard. A JSON response with
`billing_mode` equal to `wallet`, `native`, or `subscription_newapi`
selects the route. `native` uses the existing Sub2API subscription image route.
Plan keys (HTTP `202` from the group guard) can discover
`gpt-image-2.6` for `/v1/images/generations` and `MiniMax-H3` for
`/v1/videos` when the exact Sub2API ACL and membership decision permit them.
Relay uses the catalog for the approved upstream and rejects wallet pricing
and wallet submission for plan keys.

Subscription NewAPI requests use
`/api/internal/cheapbuddy/subscription-billing/{reserve,capture,release}` on
the credit listener with the Sub2API service bearer. Reserve adds `model` to
the wallet request fields. Relay expects a JSON `billing_request_id` on
successful operations. Sub2API should use `request_id` to make retries
idempotent and match capture or release to the original hold, including
release after an uncertain reserve. Upgrade every Relay reconciler before
enabling admissions. To roll back admissions, turn off the flag and keep the
private listener and upgraded reconcilers running until pending requests
settle. Relay uses the stored billing mode and original user and key IDs.

`RELAY_MEDIA_CAPABILITIES_BY_MODEL` maps verified model IDs to explicit media
capabilities, for example
`{"MiniMax-H3":["text_to_video","image_to_video","reference_to_video"]}`.
Capabilities from text, media, model-detail, and override metadata are merged
so a model exposed through more than one API surface remains available in each
compatible ComfyUI node.

For `gemini-nano-banana-3`, append that exact NewAPI model ID to the existing
`RELAY_VERIFIED_MODELS`, reservation, multiplier, and billing maps. The
`.env.example` reservation of `100000` is an illustrative hold, not a confirmed
provider price; use the deployment's verified reservation and media multiplier.
If `RELAY_VISIBLE_MEDIA_MODELS` or `RELAY_MODEL_CATALOG_ALLOWLIST` is set, append
the same exact ID to those existing lists to make it discoverable. Preserve
their other entries. Generic upstream rows for this ID are classified as
`image` with `text_to_image`; provider capabilities and parameter schemas are
preserved. Classification does not enable an unverified or disabled model.

The 2026-12-10 production channel advertises `openai` and accepts
`/v1/chat/completions` for Nano image output. Do not advertise
`/v1/images/generations` for that channel. Production reserves `15000` quota
units (USD 0.03 at the default `500000` quota/USD) as an operational hold, not a
per-image price. The native baseline
pre-consume of `18750` only covers 500 input tokens at ratio 37.5; it does not
cover image output at completion ratio 4. Final settlement uses actual native
quota. The hold is not an output limit: unusually large requests can still
exceed it and require reconciliation. Review it alongside native pricing and
observed usage before changing the request defaults.

`gpt-6-astra`, `gpt-6.2-astra`, `gpt-6.2-sol`, and `gpt-6.3-astra` use the existing
Sub2API text routes, including `/v1/chat/completions` and `/v1/responses`.
Keep them out of the verified media registry and media billing maps. A custom
`RELAY_TEXT_PATHS` must include the text endpoints clients need. If a catalog
allowlist is configured, include these exact IDs alongside the
existing permitted models. The GPT `0.1` group ratio and its model
restriction belong to the configured Sub2API group; Relay forwards the
customer key and model unchanged and does not select or invent a group ID.

## Onesagent account admission

Set `MEMBERSHIP_ONESAGENT_ALLOW_ALL_ACCOUNTS=true` to admit verified Onesagent
accounts with an external ID of `onesagent:free:account_<id>`, where `<id>` is
32 lowercase hexadecimal characters. This override preserves the configured
`allowed` list for returning to pilot scope. The equivalent partner JSON
setting is `allow_all_accounts: true`.

Deploy Sub2API with `SUB2API_MANAGED_PARTNER_KEYS_ALLOW_PROVISIONED_ACCOUNTS=true`
before enabling membership admission. The signer uses the existing private
listener and confirms native user and group ownership before issuing keys.
Production continues to require the partner token and Cloudflare Access.
The 30-day Free allowance, wallet pricing, and the separate pilot overage
and NewAPI media settings keep their existing values.

## Public behavior

```text
api.cheapbuddy.cc
  -> Go Relay
       -> Sub2API: identity, text, wallet reservation/capture/release
       -> NewAPI: Qingyan MiniMax-H3 Task Plugin, polling, Responses SSE, result artifact
```

- Text uses the customer API Key with Sub2API.
- Media uses a lazy, encrypted NewAPI shadow token that never reaches clients.
- An active wallet Key can read `GET /v1/models` and `GET /v1/pricing` at zero
  balance. The assigned group still governs model access. Media submission
  requires enough balance for the reservation.
- `GET /v1/usage/dashboard/media` uses the customer API Key to return recent media usage grouped by model; it never exposes NewAPI identities or credentials.
- Routing is path-first and model-assisted for compatible completion routes.
- Only explicit user paths are accepted; admin, login, configuration, and unknown paths are rejected.
- A media `Idempotency-Key` is the retry key. `X-Request-ID` is trace-only. Without an idempotency key, each media write is independent.
- Same key plus the same canonical request returns the original task/response; same key plus a different request returns 409.
- Replays are served from the Relay correlation record; Relay never asks
  NewAPI to create a second task for an already accepted idempotency key.
- A clear NewAPI rejection releases the reservation. Ambiguous timeouts enter `accepted_unknown` and are never resubmitted by Relay.
- Qingyan MiniMax-H3 uses NewAPI's polled task observation. Provider callback, provider SSE, and provider WebSocket are not required.
- `POST /v1/media` accepts an authenticated image, video, or audio body up to the
  Relay body limit and returns a 30-minute public URL. `GET /v1/media/{token}`
  serves the temporary bytes without an API key so NewAPI's provider can fetch
  them. The store is process-local, bounded, and not a permanent asset store;
  clients must upload again after expiry or a Relay restart.

For multipart `/v1/videos` requests, put the `model` form field before file
parts. Requests without an idempotency key can be inspected up to that field
and then replayed byte-for-byte to NewAPI. Requests with an idempotency key use
an ephemeral bounded disk spool so Relay can compute the exact request hash
before reserving wallet quota; the spool is deleted when the request closes.
Once an idempotent multipart body is fully spooled, media submission runs on a
detached context so a client or edge disconnect after upload does not cancel
NewAPI task acceptance. Use a unique `Idempotency-Key` for large multipart
uploads; the public API remains the existing upload-then-poll task contract.

NewAPI owns asynchronous tasks and provider result URLs. Clients poll native task paths through this public domain and download results before provider URL expiry. For video artifacts, authenticated clients can call `GET /v1/videos/{id}/download-url`; Relay returns a short-lived capability URL bound to the task and CheapBuddy user, so browsers and media clients can download without receiving the API key. CheapBuddy stores only request-scoped input media in the bounded 30-minute Relay memory store described above; it does not retain a permanent asset copy. Raw `mm_file://` provider references are rejected because the current host has no ownership-checked persistent file registry.

Responses artifact URLs use NewAPI's host capability path
(`/v1/tasks/{task_id}/artifacts/{key}/content`). In Relay mode, set NewAPI
`TaskPublicAddress` to the Relay public origin so emitted URLs stay on the
public boundary; Relay checks task ownership before forwarding the capability
request with the encrypted shadow token. In standalone NewAPI mode, point
`TaskPublicAddress` at the standalone NewAPI origin.

## Billing, state, and capacity

Sub2API is the only customer wallet and recharge ledger for Relay users. Qingyan
MiniMax-H3 successful-task usage is priced by NewAPI from actual duration,
resolution, and Context IR facts. Customer settlement is `NewAPI final quota ×
RELAY_MEDIA_MULTIPLIER_BY_MODEL` exactly once. Failed and cancelled tasks
settle at zero; the multiplier is not applied in NewAPI or twice in Relay.

For every media submission, the integration record persists the NewAPI request
ID separately from the provider task ID. Unknown submissions retain their
reservation until they are resolved; the reconciler never guesses from a
time-window or silently retries a non-idempotent create.

PostgreSQL persists mappings, reservations, tasks, bills, and settlements. Redis is non-authoritative: it caches identity for 180 seconds and mappings for 30 minutes, and coordinates rate limits and short locks. Each cache operation has a 250ms deadline with no client retry, so Redis loss falls back to Sub2API/PostgreSQL instead of consuming the upstream request timeout; unavailable fact sources still fail closed.

The current release gate validates one Relay instance. A multi-instance Relay
deployment and cross-instance reconciliation failover are explicitly deferred;
do not enable a second Relay until the separate HA rehearsal proves leader-lock,
duplicate-capture, and disconnect recovery behavior.

## Local verification

```powershell
cd relay
go test ./...
go vet ./...
go build ./cmd/relay
```

For a Docker-only contract check with local PostgreSQL, Redis, and disposable
mock upstreams (no real provider credentials), run this from the repository
root:

```powershell
docker compose -f docker-compose.local.yml up --build -d
```

The Relay is available at `http://127.0.0.1:18080`; the mock is exposed only
for assertion at `http://127.0.0.1:18081`. Tear the stack down with
`docker compose -f docker-compose.local.yml down -v` after verification.

Run the repeatable local concurrency checks from `relay/` while that stack is
up. The local Compose file raises only its test rate limits; it never changes
production limits. The load client explicitly disables environment proxy use
and targets only `127.0.0.1`, so these checks do not traverse a VPN or proxy.

```powershell
go run ./test/integration/load -base http://127.0.0.1:18080 -mode text -requests 300 -concurrency 100
go run ./test/integration/load -base http://127.0.0.1:18080 -mode media -requests 100 -concurrency 50 -run-id local-run-001
```

The text workload verifies SSE first-event and `[DONE]` delivery without
cookies. The media workload uses unique idempotency keys and expects the local
mock's clear native rejection, which lets it verify exactly one reservation
and release per request without a provider call.

Railway builds `bin/relay` from `./cmd/relay` and starts it directly. The Relay applies its own PostgreSQL migrations at startup using only its service role.

## Boundaries

Only Relay is public for user API traffic. Sub2API and NewAPI user APIs use Railway private networking. Native admin UIs remain separate protected operator domains; `admin.cheapbuddy.cc` checks native Sub2API admin permission and links to them without forwarding sessions or implementing SSO.

Read [ROUTE_CONTRACT.md](ROUTE_CONTRACT.md), [STAGING.md](STAGING.md), and [RUNBOOK.md](RUNBOOK.md) before enabling a model or changing the public domain.
