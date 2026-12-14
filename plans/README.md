# Plans

Implementation plans for the Planning CMS, one markdown file per unit of work,
managed with the [`plans`](../skills/plans/SKILL.md) workflow. Plans move through
four states, one per subdirectory:

- **backlog/** — rough ideas, unscoped. Not ready to work on.
- **ready/** — fully specced; anyone (human or agent) could pick it up.
- **in-progress/** — actively being implemented.
- **done/** — shipped, with a record of what was actually built.

Normal flow is one-directional: backlog → ready → in-progress → done.

## Naming

A creation-date prefix, then a kebab-case name that describes the work
(`2026-07-28-flue-agent.md`). The prefix is `YYYY-MM-DD` and matches the plan's
`created` date. Names stay stable across the lifecycle; only the directory
changes.

## Frontmatter

Every plan starts with YAML frontmatter:

    ---
    title: Flue agent
    status: Backlog        # Backlog | Ready | In Progress | Complete
    created: 2026-07-28
    updated: 2026-07-28
    ---

`status` mirrors the directory; keep `updated` current when you touch a file.

## Current plans

- **backlog/2026-12-14-post-launch-follow-ups.md** — what's left after the multi-user launch: the `audit_log` decision, org/team views, a server test harness, a stricter CSP.
- **done/2026-07-28-multi-user-and-launch.md** — per-repo access, D1 sessions, hardening, and going live as a read-only viewer.
- **done/2026-07-29-branch-preview-deploys.md** — the `plans-preview` environment for trying a branch before it lands.
- **done/2026-07-28-flue-agent.md** — the conversational agent. Shipped, then removed in #21.
- **done/2026-07-19-plans-cms.md** — the reader/editor/AI CMS. Editing and AI later removed; the reader remains.
- **done/2026-07-21-start-endpoint.md** — the `curl | sh` bootstrap endpoint.
