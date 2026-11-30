# Hosted reader proxy

The Living Tarot's Gemini readings run through this thin proxy so no tester
or user is ever asked for an API key. The proxy holds the key server-side,
enforces the grounded prompt, and the local deterministic reader in the app
stays the offline fallback.

## What it is

Two Vercel serverless functions (Node runtime, CommonJS), no framework
build, no other service:

- `api/reader/gemini.js` — POST a reading / follow-up / distill request,
  returns `{ text, suggestedSpread?, pulledCard? }` or `{ error }`.
- `api/reader/gemini-key.js` — GET returns `{ configured: true }` iff
  `GEMINI_API_KEY` is set, else `{ configured: false }`. POST returns 405:
  this endpoint never accepts a user key.

Both reuse the dev middleware's logic (`server/src/gemini-reader.mjs`)
verbatim where it matters: the same `readingContext` validation, the same
grounded system prompt (book-only knowledge, no-cite rule, true arc, one
personal closing question), the same 40KB body cap, the same clarifier-pull
and `Suggested spread:` extraction, the same `{ text, suggestedSpread?,
pulledCard? }` contract. The knowledge JSONs
(`server/src/knowledge/*.json`, round 3) are loaded via static `require()`
imports so Vercel's bundler traces them into the function bundle.

Differences from the dev middleware (all deliberate):

- **No loopback guard.** Auth is a shared secret instead (beta, per P1-4).
  Every request needs `Authorization: Bearer <PROXY_SHARED_SECRET>`.
  If `PROXY_SHARED_SECRET` is unset, the proxy refuses everything with
  503 — it never serves open.
- **No user keys.** The Gemini key comes only from env `GEMINI_API_KEY`.
- **Quotas (beta-grade, in-memory per warm instance):** a global daily cap
  (`DAILY_READING_CAP`, default 200, resets at UTC midnight) plus a per-IP
  sliding window (20 readings/hour). Over cap returns 429 *before* any
  Gemini call, so abuse never spends the key budget. In-memory means a
  cold start resets the counters — good enough for a closed beta of
  15–20 testers, not a release guarantee.
- **Upstream timeout is 9s** (Vercel Hobby functions cap at 10s; the
  `maxDuration: 10` in `vercel.json` matches). A timeout returns 502 with
  a human message ("Gemini took too long to answer. Try again shortly.").
- **No single-flight flag.** Serverless scales by instances; quotas are
  the throttle.
- **CORS:** requests with no `Origin` header are allowed (native/WebView
  clients send none). A present `Origin` must be on `TAROT_ALLOWED_ORIGINS`
  or the request is refused with 403. This is a beta posture: the list is
  an allowlist, not a wildcard, and the shared secret is still required
  on every request — an allowed origin alone grants nothing.

## Deploy (Vercel)

1. In Vercel, **Add New → Project → Import** this repository.
   Root directory is the repo root. There is no framework and no build
   command: the repo has no root `package.json`, so Vercel deploys only
   the `api/` functions. (The `client/` app is a separate Vite project
   with its own `package.json`; it is not built by this deployment.)
2. Set the environment variables below (Production).
3. Deploy. Note the deployment URL, e.g.
   `https://the-living-tarot.vercel.app`.
4. In the client build, set `VITE_TAROT_API_URL` to that URL (no trailing
   slash) and `VITE_TAROT_PROXY_SECRET` to the same shared secret, then
   build the app. The client sends the secret as a `Bearer` token on both
   endpoints.
5. Smoke test: `GET /api/reader/gemini-key` with the `Authorization`
   header should return `{ "configured": true }`. Without the header it
   must return 401; with no secret configured at all it returns 503.

## Environment variables

| Variable | Required | Purpose / default |
| --- | --- | --- |
| `GEMINI_API_KEY` | **yes** | The Gemini API key. Held server-side only; never ships in the app, never crosses to clients. Without it, `gemini-key` reports `configured: false` and readings return 503. |
| `PROXY_SHARED_SECRET` | **yes** | Beta auth secret. The client sends it as `Authorization: Bearer <secret>`; the proxy compares it in constant time. If unset, the proxy refuses everything with 503 (fail closed). Use a long random value; rotate it if it ever leaks. |
| `GEMINI_MODEL` | no | Model id. Default `gemini-3.5-flash-lite` (same as the dev middleware). |
| `DAILY_READING_CAP` | no | Global daily reading cap. Default `200`. Resets at UTC midnight. Over cap returns 429. |
| `TAROT_ALLOWED_ORIGINS` | no | Comma-separated allowlist of browser origins, e.g. `https://the-living-tarot.vercel.app,https://mabbit.example.com`. Empty means no browser origin is allowed (requests with no `Origin` header, e.g. native/WebView, are still allowed). |

Client build-time variables (set where the app is built, not on Vercel):

| Variable | Purpose |
| --- | --- |
| `VITE_TAROT_API_URL` | Base URL of this proxy (no trailing slash). Empty means the same-origin dev server. |
| `VITE_TAROT_PROXY_SECRET` | Same value as `PROXY_SHARED_SECRET`. Baked into the client bundle at build time for closed-test builds only. |

## Privacy / data safety

- The proxy forwards the reading context (cards, question, recent
  messages, confirmed memories when the user opts in) to Google's
  Gemini API and nothing else. No third parties beyond Google's API.
- Logs are counts only: the functions log HTTP status codes, never
  prompt or response contents.
- No prompt/response logging by default. Do not enable request logging
  without updating the Play data-safety answers.
- The Gemini key never appears in the app bundle, in responses, or in
  logs. The shared secret is baked into closed-test client builds by
  design (beta auth per P1-4); release moves to per-install identity,
  at which point `VITE_TAROT_PROXY_SECRET` goes away.

## Tests

`client/src/lib/proxy.test.js` (vitest) covers auth 401, fail-closed 503,
key-endpoint configured true/false and POST 405, a reading against a
mocked Gemini fetch (grounded prompt sent, suggestion extracted, contract
held), distill mode, daily-cap and per-IP 429s, malformed-body 400, and
upstream timeout 502. Run from `client/`:

```sh
npm test -- src/lib/proxy.test.js
```

## Known limits (verify at deploy time)

- **The Vercel bundle including the knowledge JSONs can only be proven by
  a real deploy.** The static `require()` imports are written so the
  bundler traces them, and the tests import the same paths, but a first
  deploy must be smoke-tested end to end (see step 5 above) before
  testers are pointed at it.
- Quotas are in-memory per warm instance, so they reset on cold starts
  and are not shared across instances. Fine for a closed beta; release
  needs a shared store.
- The shared secret rides in the closed-test client bundle. Anyone who
  extracts it can spend the daily cap (200 readings) until the secret is
  rotated. That is the accepted beta trade-off from P1-4.
