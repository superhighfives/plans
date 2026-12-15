---
title: Branch preview deploys
status: Complete
created: 2026-07-29
updated: 2026-12-14
---

# Branch preview deploys

## Overview

A second Worker, `plans-preview`, serves any branch at `plans-preview.superhighfives.com`. Use it to try a branch on a real URL before it lands on `main`. It has its own D1 database, its own secrets, and its own Durable Object namespace, so it never touches prod. Deploys are manual: run `npm run deploy:preview`, or the "Deploy preview" GitHub Action on the branch to review. Preview stays behind Cloudflare Access; prod does not.

One step was dropped: the preview OAuth callback is not registered on the GitHub App, so sign-in does not work on preview. To sign in there, add `https://plans-preview.superhighfives.com/api/auth/github/callback` to the App's callback URLs.

## Architecture

- `wrangler.jsonc` `env.preview` declares the Worker name, the custom domain, the `plans-preview` D1 database, and the Durable Object migrations. Named environments do not inherit bindings, so each one is declared again there.
- `@cloudflare/vite-plugin` writes one resolved config into `dist/server/wrangler.json` at build time. So the environment is chosen at build time with `CLOUDFLARE_ENV=preview` (the `deploy:preview` script), not with `wrangler deploy --env preview`, which would deploy to prod. Commands that read the source `wrangler.jsonc` (`wrangler secret put`, `wrangler d1 migrations apply`) take `--env preview`.
- `.github/workflows/preview-deploy.yml` runs on `workflow_dispatch` and deploys the selected branch.
- `SESSION_SECRET` and `TOKEN_ENCRYPTION_KEY` on preview are different from prod. Preview runs unreviewed branch code, so a shared secret would let preview code sign prod session cookies or decrypt prod tokens. The GitHub App credentials are shared.

**Deviations, and why:**

- **Flue is gone.** The preview environment was first made to test the Flue agent, which needed a live Durable Object and Workers AI. Flue was removed in #21, and the `ai` binding with it. The `FlueAgent` and `Sandbox` classes stay in the migration list only as `deleted_classes`, to match prod.
- **Prod secrets were rotated.** The first setup copied prod's `SESSION_SECRET` and `TOKEN_ENCRYPTION_KEY` to preview. Both were replaced on preview, and prod's were rotated too.

## Original plan

The sections below are the plan as written, kept for history. The Flue notes no longer apply.

## Goal

A single, stable preview environment — `plans-preview.superhighfives.com` — that any branch can be deployed to, so a feature (especially the Flue agent, whose Durable Object + AI can't run in local dev) can be exercised on a real, visitable URL and reviewed — by me and by the claude review process — before it lands on `main`.

## Context

Local dev can't fully run the app: Workers AI has no local emulation (the `ai` binding is `remote: true`), and reviewing Flue means driving a live Durable Object + WebSocket. So "does this branch actually work" can only be answered on a deployed environment — and today `main`'s production deploy is the only one, so the only way to see a change live is to ship it to prod.

Two patterns in my other repos: **nylon-impossible** spins up an ephemeral per-PR Worker (`…-pr-<N>.domain`, torn down on close); **records** uses a single stable `-preview` subdomain. For plans the deciding factor is **GitHub OAuth**: login runs through the GitHub App, and GitHub Apps allow only a fixed list of callback URLs (no wildcards) — so per-PR dynamic subdomains can't complete login. A single stable `plans-preview` registers its callback once. → **single stable preview.**

## One-time setup

1. `wrangler d1 create plans-preview`, and put the id in `env.preview.d1_databases[0].database_id`. Done (`ea4b9f18…`).
2. `wrangler d1 migrations apply plans-preview --remote --env preview`.
3. Register the preview OAuth callback on the GitHub App: `https://plans-preview.superhighfives.com/api/auth/github/callback`. Callback URLs are a list, so the same App works for prod and preview.
4. Set preview secrets with `wrangler secret put <NAME> --env preview`. Generate new `SESSION_SECRET` and `TOKEN_ENCRYPTION_KEY` values; never copy them from prod. Set `APP_URL=https://plans-preview.superhighfives.com`.
5. `npm run deploy:preview`.

## Tasks

- [x] `env.preview` in `wrangler.jsonc` (name `plans-preview`, own domain, bindings and migrations declared again).
- [x] `deploy:preview` npm script and `preview-deploy.yml` (`workflow_dispatch`, deploys the chosen branch).
- [x] Create the preview D1 and apply migrations.
- [x] Set preview secrets and `APP_URL`. `SESSION_SECRET` and `TOKEN_ENCRYPTION_KEY` are distinct from prod.
- [x] Deploy a branch to preview and confirm it serves.
- [x] Rotate prod `SESSION_SECRET` and `TOKEN_ENCRYPTION_KEY`, which were briefly on preview.
- [x] ~~Register the preview OAuth callback on the GitHub App.~~ Dropped.

## Open questions (resolved)

- Prod GitHub App or a separate preview App: reuse the prod App and add the preview callback.
- Manual dispatch or auto-deploy on push: manual.
- Preview D1 seeding: start empty.
