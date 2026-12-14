# Plans

A multi-tenant web app on Cloudflare that reads the `plans/` directories across
your GitHub repos (the ones that use the [`plans`](skills/plans/SKILL.md)
skill) and lets you browse them by state — **backlog, ready, in-progress, done** —
in one place. It is a read-only viewer: GitHub is the source of truth, and the
app only reads plans through the GitHub API.

The `plans` skill lives in this repo too — it's the spec this app reads, so
the two share one source of truth for the lifecycle. See
[The `plans` skill](#the-plans-skill) below.

Earlier versions could also edit, move, and create plans, and verify a move to
`done` in a sandbox. Those features were removed to keep the app a simple
viewer; see `plans/done/` for how they worked.

## What works today

- **Sign in with GitHub** (GitHub App user-OAuth), signed HttpOnly session cookies.
- **Installation linking** — at login the app snapshots which App installations
  you can access and stores the user→installation mapping in D1.
- **Automatic repo discovery** — scans each installation's repos for a top-level
  `plans/` folder (Git Trees API), caching results in D1.
- **Dashboard** — installations, and under each, the repos that have plans.
- **Repo view** — the four states as lists, populated from the plans.
- **Plan view** — rendered markdown body + parsed frontmatter (title, status, dates).
- **Branch activity** — open PRs that add, move, or change plans show on the
  board, and a plan's detail view has a tab per PR with a diff.
- **Freshness** — incremental cache keyed by git blob sha, a manual "Rescan"/
  "Refresh", and `push` / `installation` webhook handling.
- **One-command bootstrap** — `curl -fsSL plans.superhighfives.com/start | sh`
  turns any repo into a plans-enabled repo (see [Bootstrapping a repo](#bootstrapping-a-repo)).

Only top-level `plans/<state>/*.md` files with valid frontmatter (a non-empty
`title`) are recognized; anything else is silently skipped ("detect and skip").

## Bootstrapping a repo

Turn any repo into a plans-enabled repo with one command — no `npx`, no auth,
just this app:

```sh
curl -fsSL plans.superhighfives.com/start | sh
```

It installs the `plans` skill for your agents — both `.agents/skills/plans/`
(the shared convention opencode et al. read) and `.claude/skills/plans/` (Claude
Code) — adds a `plans` section to `AGENTS.md`, and creates
`plans/{backlog,ready,in-progress,done}/` with a seeded `README.md`. It's
idempotent and never clobbers existing files, so re-running it is safe. Working
with an agent, just say *"run `plans.superhighfives.com/start` in this repo"* —
it runs the same `curl`.

Refresh the skill later without re-bootstrapping:

```sh
curl -fsSL plans.superhighfives.com/start | sh -s -- update
```

Visiting the URL in a browser (or an agent fetching it) shows a readable page
instead of the script — `/start` content-negotiates on `Accept`. The app serves
its own skill at `/start/skill`, so `/start` has no dependency beyond the app.
See [`plans/done/2026-07-21-start-endpoint.md`](plans/done/2026-07-21-start-endpoint.md) for the design.

## The `plans` skill

[`skills/plans/SKILL.md`](skills/plans/SKILL.md) is the agent skill that
*writes* the `plans/` structure this app *reads* — the four states, the naming
convention, the frontmatter schema, and the `/plans` slash-command modes. It
lives here (rather than in a general skills collection) because the skill and the
app are two halves of one contract: change the lifecycle in one and you change it
in the other.

To keep that from drifting, the contract has a single source of truth in code —
[`src/lib/plans/states.ts`](src/lib/plans/states.ts) (`PLAN_STATE_DEFS`), from
which the state ids, UI labels, frontmatter `status` values, and the
`plans/<state>/*.md` path matcher are all derived. `states.skill.test.ts` reads
`SKILL.md` and fails if its documented lifecycle or status enum no longer matches
`PLAN_STATE_DEFS`.

Install the skill globally with the [`skills`](https://github.com/vercel-labs/skills)
CLI:

```sh
npx skills add superhighfives/plans --skill plans -g
```

## Stack

- **TanStack Start** (React 19) on **Cloudflare Workers** — server functions are
  the API boundary; tokens never reach the browser.
- **Cloudflare D1** (SQLite) + **Drizzle** for app state and caches.
- **WebCrypto** for the App JWT (RS256), installation-token encryption
  (AES-256-GCM), and cookie signing (HMAC).

## Architecture

```
Browser (TanStack Start / React)
      │  route loaders → server functions (RPC)
      ▼
Cloudflare Worker
      ├── GitHub App      → installation tokens → repo contents + PRs (read)
      ├── D1 (Drizzle)    → users, installations, repos, plan cache
      └── WebCrypto       → App JWT, token encryption, cookie signing
```

Source of truth is GitHub. D1 is a cache, rebuilt on demand and validated
against git blob shas; `push` webhooks evict stale entries.

### Project layout

```
src/
  env.ts                 Typed Worker bindings/secrets (per-request only)
  router.tsx             Router factory
  db/                    Drizzle schema + client
  lib/
    crypto.ts            WebCrypto: base64(url), HMAC, AES-GCM, ids
    github/              App JWT, REST client, installation tokens, OAuth, tree/blob reads
    plans/               Frontmatter parser, state/path rules, shared types
  server/                Server functions (RPC) + server-only helpers
    session.ts           Signed cookie sessions + OAuth state
    *.functions.ts       The RPC boundary (auth-guarded)
    *.server.ts          DB/GitHub logic
  routes/
    __root.tsx           Document shell + header
    index.tsx            Dashboard / landing
    repos/$owner/$repo/  Repo view + plan view
    api/                 OAuth login/callback, logout, GitHub webhook (server routes)
migrations/              D1 SQL migrations (drizzle-kit)
skills/
  plans/SKILL.md         The plans skill — the plans/ contract this app reads
```

## Setup

### 1. Register a GitHub App

Create one App (Settings → Developer settings → GitHub Apps → New):

- **Callback URL:** `https://plans.superhighfives.com/api/auth/github/callback`
  (and `http://localhost:5173/api/auth/github/callback` for local dev).
- **Webhook URL:** `https://plans.superhighfives.com/api/webhooks/github`, with a **webhook secret**.
- **Permissions:** Repository **Contents: Read-only**, **Metadata: Read-only**,
  **Pull requests: Read-only** (the last powers branch/PR plan activity on the
  board and the plan detail's branch tabs). The app never writes, so keep
  Contents read-only. Adding Pull requests to an existing App makes each installation
  owner re-approve; until they do, the board degrades to a "grant access"
  notice instead of erroring.
- **Subscribe to events:** `Push`, `Pull request`, `Installation`,
  `Installation repositories`.
- Enable **"Request user authorization (OAuth) during installation"** /
  generate a client secret so user login works.
- Generate a **private key** (downloads a `.pem`).

Then **Install** the App on your account or an org.

### 2. Create the D1 database

```bash
npx wrangler d1 create plans
# Copy the printed database_id into wrangler.jsonc (replace REPLACE_WITH_D1_DATABASE_ID)
npm run db:migrate:remote   # apply migrations to the remote D1
```

### 3. Configure secrets

Local dev: copy `.dev.vars.example` to `.dev.vars` and fill it in.
Production: set each as a Worker secret:

```bash
for s in GITHUB_APP_ID GITHUB_APP_CLIENT_ID GITHUB_APP_CLIENT_SECRET \
         GITHUB_APP_PRIVATE_KEY GITHUB_WEBHOOK_SECRET SESSION_SECRET \
         TOKEN_ENCRYPTION_KEY APP_URL; do npx wrangler secret put "$s"; done
```

- `SESSION_SECRET` — `openssl rand -base64 48`
- `TOKEN_ENCRYPTION_KEY` — `openssl rand -base64 32` (must decode to 32 bytes)
- `GITHUB_APP_PRIVATE_KEY` — paste the full `.pem` (PKCS#1 or PKCS#8 both work)
- `APP_URL` — the public origin, no trailing slash (`https://plans.superhighfives.com`)

### 4. Run locally

```bash
npm install
npm run db:migrate:local   # apply migrations to local D1
npm run dev                # http://localhost:5173
```

### 5. Deploy

Pushes to `main` deploy automatically via GitHub Actions
(`.github/workflows/deploy.yml`). The workflow waits for **CI** to pass on the
commit, then applies pending D1 migrations (`--remote`) and runs
`wrangler deploy`.

For CI deploys to work, add two **repository secrets** (Settings → Secrets and
variables → Actions):

- `CLOUDFLARE_API_TOKEN` — scoped token with **Workers Scripts: Edit** and
  **D1: Edit** permissions.
- `CLOUDFLARE_ACCOUNT_ID` — your Cloudflare account ID.

The Worker secrets from step 3 and the D1 `database_id` are set once (as above)
and persist across deploys — CI never touches them.

Production is served at **https://plans.superhighfives.com** via the
custom-domain route in `wrangler.jsonc`. Cloudflare provisions the DNS record
and TLS cert on the first deploy, so the `superhighfives.com` zone must be on
the same Cloudflare account.

To deploy by hand instead (e.g. the very first deploy, before the workflow is on
`main`):

```bash
npm run deploy             # build + wrangler deploy
```

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Local dev server (Vite + Workers runtime) |
| `npm run build` | Production build (also regenerates the route tree) |
| `npm run deploy` | Build and deploy to Cloudflare (manual; CI deploys on push to `main`) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Unit tests (frontmatter, plan paths, skill sync, crypto) |
| `npm run db:generate` | Generate a D1 migration from the schema |
| `npm run db:migrate:local` / `:remote` | Apply migrations |

## Security notes

- Every server function that touches private data runs `authMiddleware`; the
  RPC endpoint — not the route — is the auth boundary.
- Repo/plan access is checked on every request against the repos GitHub says
  the user can access (`user_repos`), not only the installation. A user can't
  read another repo by guessing owner/name.
- Sessions are rows in D1. The cookie holds only a signed session id, so
  signing out ends the session everywhere that cookie was copied. A session
  lasts 30 days and is not extended by use.
- Once an hour, a session re-syncs the user's installations and repos with
  their GitHub user token. Access removed on GitHub is removed here within the
  hour. If GitHub rejects the token, the session ends.
- Installation tokens and GitHub user tokens are stored **encrypted**
  (AES-256-GCM) in D1.
- Session and OAuth-state cookies are HttpOnly, SameSite=Lax, and use the
  `__Host-` prefix + Secure in production; OAuth uses a signed `state` cookie
  (GitHub OAuth doesn't support PKCE).
- Every response sends a Content-Security-Policy, `X-Frame-Options: DENY`,
  `nosniff`, a Referrer-Policy, and HSTS (see `src/server.ts`). Images in plans
  load only from GitHub.
- Server functions log unexpected errors and send a generic message, so
  GitHub and D1 details do not reach the browser.
- PRs from forks are not shown, so on a public repo a stranger's PR can't put
  content in front of the repo's users.
- The webhook verifies `X-Hub-Signature-256` before trusting any payload.
- `/start` serves a script that people pipe into `sh`. Anyone who can deploy
  this Worker can run code on their machines, so treat the CI
  `CLOUDFLARE_API_TOKEN` as the most sensitive secret: keep it scoped to this
  account's Workers and D1, and rotate it if it may have leaked.

## Deviations from the plan (v1 scope)

These are deliberate simplifications for the first shippable slice; each has a
clear upgrade path noted in the code:

- **Discovery runs inline, not on Queues.** The plan calls for Cloudflare Queues
  fan-out. v1 runs the scan on-demand (first dashboard load + manual "Rescan"),
  with bounded concurrency. `scanInstallation`/`scanRepo` are factored so they
  can be lifted into a queue consumer without change.
- **Discovery does a lightweight presence check** (a `plans/<state>/*.md` file
  exists); full frontmatter validation happens when a repo/plan is opened, and
  invalid plans are skipped there.

## License

Private / unreleased.
