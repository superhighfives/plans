---
title: Post-launch follow-ups
status: Backlog
created: 2026-12-14
updated: 2026-12-14
---

# Post-launch follow-ups

## Goal

Pick up what was left when Plans went live as a read-only, multi-user viewer (`plans/done/2026-07-28-multi-user-and-launch.md`).

## Context

The launch work shipped per-repo access, D1 sessions with hourly access re-sync, security headers, and a rescan throttle (#22–#24). These items were out of scope, or were found along the way.

## Ideas

- **`audit_log`.** Nothing writes to it since editing was removed. Drop the table (this deletes its history for good), or keep it as a record. Remove `auditLog` from `src/db/schema.ts` either way if we drop it.
- **Org/team views.** For org installations: who else has access, and a view across the org's repos.
- **Server test harness.** There are no tests for the D1 + GitHub paths: `resolveAccessibleRepo`, `syncUserAccess`, the session re-sync, and the rescan throttle. They were tested by hand against local dev only.
- **Stricter CSP.** `script-src` allows `'unsafe-inline'` because TanStack Start's SSR uses inline scripts. A nonce would let us drop it.
- **Webhook-driven access changes.** `installation_repositories` and org membership events are ignored. The hourly re-sync covers them; a webhook could make removals take effect at once.
- **Per-repo error/empty/loading polish.** Carried over from the CMS plan.
- **Preview sign-in.** Register `https://plans-preview.superhighfives.com/api/auth/github/callback` on the GitHub App, then sign in on preview. Carried over from `plans/done/2026-07-29-branch-preview-deploys.md`.
- **Confirm the real sign-in path.** Check that GitHub user-token refresh works in prod. It only runs if the App has "Expire user authorization tokens" on.
