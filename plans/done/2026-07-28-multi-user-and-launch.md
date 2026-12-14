---
title: Multi-user hardening & launch
status: Complete
created: 2026-07-28
updated: 2026-12-14
---

# Multi-user hardening & launch

## Overview

Plans went live for other users on 2026-12-14, but not as this plan described. Before launch, the AI features and the Flue agent were removed (#21). Then the app became a read-only viewer (#22): editing, moves, new backlog items, and the "verify before done" sandbox were removed too. That removed most of this plan's scope: there are no AI calls to put quotas on and no writes to rate-limit or audit.

What shipped instead is the work needed to let other people sign in safely:

- **Per-repo access (#22).** At sign-in, the app stores the repos each user can access in each installation (`user_repos`) and checks that link on every read. Before, a user linked to an installation could read every repo in it.
- **Read-only App.** The GitHub App's Contents permission is now Read-only.
- **Rescan throttle (#23).** An installation is scanned at most once a minute, by any user, to protect its shared GitHub rate limit.
- **Hardening (#24).** Sessions are rows in D1 and can be ended. Each session re-syncs the user's access hourly with their GitHub token. Every response sends security headers and a CSP. PRs from forks are not shown, and error details stay on the server.
- **Launch.** The prod Cloudflare Access app was removed, so `plans.superhighfives.com`, `/start`, and GitHub webhooks are public. Preview stays behind Access.

What is left (org/team views, the `audit_log` decision, test coverage) moved to `plans/backlog/2026-12-14-post-launch-follow-ups.md`.

## Architecture

- `src/server/sessions.server.ts` owns sessions: create at sign-in, load per request, re-sync once an hour, delete at sign-out. Only one request in a page load re-syncs, because GitHub rotates the refresh token on each use.
- `src/server/users.server.ts` `syncUserAccess` replaces a user's `user_installations` and `user_repos` rows in one atomic D1 batch. Sign-in and the hourly re-sync both use it.
- `resolveAccessibleRepo` (`src/server/plans.server.ts`) and the dashboard query require a `user_repos` link, not only an installation link.
- `src/server/auth-middleware.ts` loads the session and replaces unexpected errors with a generic message. The router's error page does not render error text.
- `src/server.ts` wraps the TanStack Start handler and adds the security headers.
- `scanUserInstallations` (`src/server/scan.server.ts`) skips an installation scanned in the last 60 seconds, using the latest `repos.last_scanned_at`.

**Deviations, and why:**

- **No quotas or rate limits on AI or writes.** Both were removed, so there was nothing to limit. The only throttle is on rescans, and it lives in D1, not a Durable Object or the rate-limiting binding: the data it needs was already there.
- **No audit UI.** Nothing writes to `audit_log` now. The table and its history are kept until we decide what to do with them.
- **Sessions moved into D1.** The plan kept sessions as stateless cookies. A review before launch found that such sessions could not be ended and that repo access never changed after sign-in, so both were fixed before opening up.
- **Clerk stayed out.** GitHub App sign-in was enough.

## Original plan

The sections below are the plan as written before launch, kept for history. Much of it no longer applies: see Overview and Deviations above.

## Goal

Take the CMS from "works for me" to "safe for other people to use," and get it properly live. The auth model is already multi-tenant (GitHub App, per-user/org installations); this phase adds the guardrails, operational polish, and launch steps needed before anyone else is on it.

## Context

Today it's a single user (me). The read/edit/AI features (Phases 0–4, `plans/done/2026-07-19-plans-cms.md`) and the conversational **Flue agent** (Phase 5, `plans/done/2026-07-28-flue-agent.md`) are both shipped and working live. Before opening the app up beyond one user, it needs the things a single-user tool can skip: cost controls on the AI calls, rate limiting, an audit surface, and org/team niceties. **Clerk stays out of scope** — GitHub-App auth is expected to be enough — but the session layer stays thin/swappable in case that changes.

## Approach

- **Per-user AI quotas.** Cap AI spend per user/period across moves, new items, and especially Flue agent runs (heavier). Track usage; surface remaining quota.
- **Rate limits.** Per-user / per-installation limits on the mutating + AI endpoints to prevent runaway cost and abuse.
- **Audit UI.** Surface the existing `audit_log` (who triggered which bot-authored commit, when, which paths) as viewable history — per repo and per user.
- **Org / team support.** Niceties for org installations: seeing who else has access, team-level views.
- **Operational readiness / launch.** Turn the runtime config into documented settings (GitHub App Contents:write accepted; the `ai` binding + `CF_AI_GATEWAY_ID`; secrets), add health/observability, finish the per-repo error/empty/loading polish, and actually go live.

## Tasks

- [x] ~~Per-user AI usage tracking + quotas (including Flue agent runs).~~ Dropped: AI removed in #21.
- [x] Rate limiting: rescans throttled per installation (#23). Mutating and AI endpoints were removed instead.
- [x] ~~Audit-log UI (per repo, per user).~~ Dropped: no writes. The `audit_log` decision moved to the follow-ups plan.
- [x] ~~Org/team views for shared installations.~~ Moved to the follow-ups plan.
- [x] ~~Per-repo error/empty/loading-state polish.~~ Moved to the follow-ups plan.
- [x] ~~Broader server-orchestration test coverage.~~ Moved to the follow-ups plan.
- [x] Launch: per-repo access (#22), hardening (#24), README security notes, Access removed.

## Open questions (resolved)

- Where counters live: D1, using the existing `repos.last_scanned_at`.
- Quota model: not needed, because there are no AI calls.
- Clerk: not needed. GitHub App sign-in, plus per-repo access and D1 sessions, is enough.
- Bar for "live": public sign-up with a GitHub account. A user sees only repos they can access on GitHub.
