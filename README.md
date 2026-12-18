# Learning Farm · 小小学科农场

A 阶段多科目学习农场：家长创建账号和学生档案，学生用家庭码进入自己的农场；种下知识点，按到期日复习，订正错题，完成小测后收获。两门科目达到准备度并取得家长确认后，开放综合农场。

## Architecture

- `src/`: React 18 + Phaser 3 + TypeScript + Vite frontend.
- `worker/`: Cloudflare Worker API, Web Crypto password/session hashing, and D1 access.
- `migrations/`: D1 schema for accounts, profiles, farms, cards, review evidence, unlocks, projects, usage, and action receipts.
- `shared/`: frontend/Worker contracts and cross-subject project definitions.
- `src/systems/`: pure game rules; `FarmStore` emits idempotent actions to the Worker.

This build uses a dependency-free Web Crypto auth implementation with Better Auth-compatible table names. It does not vendor the Better Auth package.

## Local Development

```bash
npm ci
cp worker/.dev.vars.example worker/.dev.vars   # set AUTH_SECRET and WAZOBIA_API_KEY
npm run migrate:local                           # initialize the local D1 database
npm run dev:api                                 # http://127.0.0.1:8787
npm run dev                                      # http://localhost:5173, /api proxied to Worker
```

Replace `database_id` in `worker/wrangler.toml` with the Cloudflare D1 id. `APP_ORIGIN` is `http://localhost:5173` for local development.

## Checks

```bash
npm run typecheck   # frontend and Worker TypeScript
npm test            # game rules + real Worker routes against SQLite/D1-compatible schema
npm run check       # mechanics.json and MECHANICS.md stay aligned
npm run build       # production frontend build
npm run test:self   # headless Chrome core-loop test (needs a loopback-capable environment)
```

The browser driver can also run a local game without accounts through `?driver=selftest` or `?driver=screenshot`.

## Parent Verification

New parent registration requests a 6-digit email code before creating the account. The code expires after 10 minutes, can be retried five times, and is sent through WazobiaMail from `no-reply@qqbaby.dpdns.org`. If email cannot be delivered, the same flow offers TOTP setup for Microsoft Authenticator, Google Authenticator, or another compatible app. TOTP setup includes a manual key and eight one-time recovery codes; no QR library or runtime image fetch is required.

Existing parent accounts created before this flow are unverified. Their active sessions remain valid until expiry, but a fresh login must complete email or authenticator verification.

## Deployment

The repository URL and `main` branch stay unchanged. Cloudflare Workers Builds can keep deploying the existing `learning-farm` project on every push with:

- Build command: `npm ci && npm run build`
- Deploy command: `npx wrangler deploy`

The root `wrangler.jsonc` publishes the frontend from `dist/` and the API from `worker/src/index.ts` as one Worker, so `/api/*` and static assets share the same origin.

One-time setup:

1. Create D1: `npx wrangler d1 create learning-farm`.
2. Put the returned id in both `wrangler.jsonc` and `worker/wrangler.toml` (the latter is only for local API development).
3. Apply migrations: `npm run migrate:remote`.
4. Set the API secrets: `npx wrangler secret put AUTH_SECRET` and `npx wrangler secret put WAZOBIA_API_KEY`.

The WazobiaMail sending domain must authorize `no-reply@qqbaby.dpdns.org`. Keep `AUTH_SECRET` stable because encrypted authenticator secrets are derived from it. Never commit `worker/.dev.vars`, the API key, or verification codes.

If Cloudflare Pages is already connected instead, keep the existing build command and `dist` output for the frontend; the API still needs a Worker deployment or its own Git integration.

Online play writes through `/api/student/actions` with an idempotent action id and optimistic revision. A cached snapshot opens read-only when the API is unavailable; offline writes are never queued. Daily time limits are recorded and surfaced at 80% and 100%, but A stage does not block play.
