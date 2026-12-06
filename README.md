# Triage Agent — Codegeist 2026

A Rovo agent that triages the Jira backlog **safely**. Every sprint, a tech lead burns
hours on a noisy backlog: which issues are stale, blocked, ready to close, need action
now. Teams hand-roll JQL + automation + dashboards; it is fragmented, manual, and
repeated weekly. Triage Agent answers one question — *"What needs attention before
sprint planning?"* — and never changes anything until you confirm.

## What it does

- **Rovo agent** (`rovo:agent`) with four actions:
  - `triage-backlog` (GET) — deterministic rules sort a project's open issues into
    **Needs action now / Stale or blocked / Ready to close**, each with a one-line
    reason. Read-only.
  - `bottleneck-view` (GET) — cross-project view of the statuses where work is stuck
    longest, with the oldest issue in each. Read-only.
  - `issue-triage` (GET) — triage one work item, with a suggested next action.
    Read-only.
  - `apply-triage-action` (UPDATE) — applies **one** confirmed action to **one**
    work item (transition / assign / comment). Rovo asks you to confirm before it
    runs, and the agent prompt forbids calling it without your explicit confirmation
    of that specific action. Nothing changes speculatively or in bulk.
- **Jira issue panel** — the triage verdict for the open work item, its signals, and
  the suggested next step.
- **Jira project page ("Triage Dashboard")** — the full backlog triage, the bottleneck
  view, and the stale-threshold setting.
- **MCP** (`rovo:mcp`) — the same four actions exposed as MCP tools for Rovo Studio
  and MCP-compatible AI clients.

## The triage rules (deterministic, no model)

1. **Needs action now** — overdue (due date passed); blocked by an issue that is now
   done (ready to unblock); High/Highest priority but unassigned; unassigned for
   more than 7 days.
2. **Stale or blocked** — status is Blocked, or blocked by an open issue; no update
   for more than 14 days (configurable).
3. **Ready to close** — resolved but status is still not Done; sitting in a review
   state for more than 7 days with no activity.
4. Anything else is **healthy** and is not flagged.

## Why this is different

The core insight: **a triage that quietly closes tickets has failed.** Triage Agent
is read-only by default and confirm-first by design — it proposes, you confirm each
action. The bottleneck view (issues stuck in one status for weeks) is the second
differentiator: most triage tools list issues, none show where work is stuck.

## Install

1. Install from the [installation link](https://developer.atlassian.com/console) (see
   the Devpost submission for the link) on a Jira Cloud site (Standard/Premium trial
   works — Rovo needs a paid plan or trial).
2. Open Rovo Chat in Jira, switch to the **Triage Agent**, and ask:
   *"What needs attention before sprint planning?"*
3. Or open a project and go to the **Triage Dashboard** tab.

## Development

```bash
npm install
forge lint
forge deploy -e development
forge install -e development --site <your-site>.atlassian.net --product jira
```

Forge CLI 16.0.0, Node 24.x, runtime `nodejs22.x`. No paid services, no Forge LLM.

## License

MIT
