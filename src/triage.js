// Deterministic triage rules — no model, no guessing, no hardcoded demo data.
// Every verdict cites the specific signal that produced it.
//
// Buckets (first match wins, in this order):
//   action — needs action now (overdue, blocker done, high-priority unassigned, old unassigned)
//   stale  — stale or blocked (blocked by an open issue, or no update for a long time)
//   close  — ready to close (resolved but not Done, or sitting in a review state with no activity)
//   null   — healthy: no rule fires, so the issue is not flagged at all.

export const DEFAULT_RULES = {
  staleDays: 14, // no update for longer than this -> stale
  closeDays: 7, // sitting in a review state longer than this, no activity -> ready to close
  unassignedDays: 7, // unassigned longer than this -> needs action
  bottleneckDays: 14, // stuck in one status longer than this -> bottleneck
};

export const BUCKETS = {
  action: { key: "action", label: "Needs action now" },
  stale: { key: "stale", label: "Stale or blocked" },
  close: { key: "close", label: "Ready to close" },
};

const DAY_MS = 24 * 60 * 60 * 1000;

export const daysSince = (iso, now = new Date()) =>
  Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / DAY_MS));

export const fmtDate = (iso) => {
  try {
    return new Date(iso).toISOString().slice(0, 10);
  } catch {
    return String(iso || "");
  }
};

// Today as YYYY-MM-DD (UTC) — due dates are date-only strings.
export const todayStr = (now = new Date()) => now.toISOString().slice(0, 10);

const statusCategoryOf = (issue) => issue?.fields?.status?.statusCategory?.key || "";
const statusNameOf = (issue) => issue?.fields?.status?.name || "";
const priorityOf = (issue) => issue?.fields?.priority?.name || "";
const assigneeOf = (issue) => issue?.fields?.assignee || null;

// Links of type "is blocked by": the issue is blocked by the linked issue.
// Jira represents them as inwardIssue with type.inward === "is blocked by".
function blockedByLinks(issue) {
  const links = issue?.fields?.issuelinks || [];
  const out = [];

  for (const l of links) {
    if (l?.type?.inward === "is blocked by" && l.inwardIssue) {
      out.push({
        key: l.inwardIssue.key,
        status: l.inwardIssue.fields?.status?.name || "",
        statusCategory: l.inwardIssue.fields?.status?.statusCategory?.key || "",
        summary: l.inwardIssue.fields?.summary || "",
      });
    }
  }

  return out;
}

// Classify ONE issue. Answers { bucket, reason, signals } or null when healthy.
// `now` is injectable so the rules are unit-testable with fixed dates.
export function classifyIssue(issue, rules = DEFAULT_RULES, now = new Date()) {
  const f = issue?.fields || {};

  // Done issues are not triaged (the JQL already excludes them; this is a guard).
  if (statusCategoryOf(issue) === "done") return null;

  const statusName = statusNameOf(issue);
  const updatedDays = daysSince(f.updated, now);
  const createdDays = daysSince(f.created, now);
  const assignee = assigneeOf(issue);
  const priority = priorityOf(issue);
  const due = f.duedate || null;
  const blockers = blockedByLinks(issue);
  const openBlockers = blockers.filter((b) => b.statusCategory !== "done");
  const doneBlockers = blockers.filter((b) => b.statusCategory === "done");
  const isBlockedStatus = /block/i.test(statusName);

  const signals = [];
  if (due) signals.push(`due ${due}`);
  if (!assignee) signals.push("unassigned");
  if (priority) signals.push(`priority ${priority}`);
  signals.push(`status ${statusName}`);
  signals.push(`last update ${updatedDays}d ago`);

  // --- 1. Needs action now ---
  if (due && due < todayStr(now)) {
    const overdueDays = Math.max(0, Math.floor((now.getTime() - new Date(`${due}T00:00:00Z`).getTime()) / DAY_MS));
    return { bucket: "action", reason: `Overdue by ${overdueDays} day${overdueDays === 1 ? "" : "s"} (due ${due})`, signals };
  }

  if (doneBlockers.length > 0) {
    return {
      bucket: "action",
      reason: `Blocked by ${doneBlockers[0].key}, which is now done — ready to unblock`,
      signals,
    };
  }

  if (!assignee && (priority === "Highest" || priority === "High")) {
    return { bucket: "action", reason: `${priority} priority but unassigned`, signals };
  }

  if (!assignee && createdDays > rules.unassignedDays) {
    return { bucket: "action", reason: `Unassigned for ${createdDays} days`, signals };
  }

  // --- 2. Blocked (stale) — a blocked issue is not ready to close, so this comes before close ---
  if (isBlockedStatus || openBlockers.length > 0) {
    if (openBlockers.length > 0) {
      return {
        bucket: "stale",
        reason: `Blocked by ${openBlockers[0].key} (${openBlockers[0].status || "open"})`,
        signals,
      };
    }
    return { bucket: "stale", reason: `Status is Blocked for ${updatedDays} days`, signals };
  }

  // --- 3. Ready to close ---
  if (f.resolution) {
    return {
      bucket: "close",
      reason: `Resolved as ${f.resolution.name} but status is still '${statusName}'`,
      signals,
    };
  }

  if (/review|qa|test|verif|done|shipped|deploy/i.test(statusName) && updatedDays > rules.closeDays) {
    return {
      bucket: "close",
      reason: `In '${statusName}' for ${updatedDays} days with no activity — looks done`,
      signals,
    };
  }

  // --- 4. Stale ---
  if (updatedDays > rules.staleDays) {
    return {
      bucket: "stale",
      reason: `No update in ${updatedDays} days (last activity ${fmtDate(f.updated)})`,
      signals,
    };
  }

  return null;
}

// One-line public row for an issue + its verdict.
export function issueRow(issue, verdict) {
  const f = issue?.fields || {};
  return {
    key: issue.key,
    summary: f.summary || "",
    status: statusNameOf(issue),
    priority: priorityOf(issue) || null,
    assignee: f.assignee?.displayName || null,
    due: f.duedate || null,
    updatedDays: daysSince(f.updated),
    bucket: verdict?.bucket || null,
    reason: verdict?.reason || null,
  };
}

// Triage a whole list. Answers { buckets, healthyCount, total }.
// Buckets are arrays of issueRow, sorted so the most urgent come first.
export function triageIssues(issues, rules = DEFAULT_RULES, now = new Date()) {
  const buckets = { action: [], stale: [], close: [] };
  let healthyCount = 0;

  for (const issue of issues) {
    const verdict = classifyIssue(issue, rules, now);

    if (!verdict) {
      healthyCount += 1;
      continue;
    }

    buckets[verdict.bucket].push(issueRow(issue, verdict));
  }

  // Most urgent first inside each bucket: overdue / longest-stuck on top.
  for (const key of Object.keys(buckets)) {
    buckets[key].sort((a, b) => b.updatedDays - a.updatedDays);
  }

  return { buckets, healthyCount, total: issues.length };
}

// Cross-project bottleneck view: for each (project, status), how many open issues are
// stuck there and how long the oldest one has been without an update.
// Answers groups sorted by oldest-stuck first, only groups past the threshold.
export function bottleneckGroups(issues, rules = DEFAULT_RULES, now = new Date()) {
  const byStatus = new Map();

  for (const issue of issues) {
    if (statusCategoryOf(issue) === "done") continue;

    const f = issue?.fields || {};
    const projectKey = (issue.key || "").split("-")[0];
    const statusName = statusNameOf(issue);
    const updatedDays = daysSince(f.updated, now);
    const groupKey = `${projectKey}::${statusName}`;

    const g = byStatus.get(groupKey) || {
      projectKey,
      status: statusName,
      count: 0,
      oldestDays: 0,
      oldestKey: null,
      sampleKeys: [],
    };

    g.count += 1;

    if (updatedDays > g.oldestDays) {
      g.oldestDays = updatedDays;
      g.oldestKey = issue.key;
    }

    if (g.sampleKeys.length < 5) g.sampleKeys.push(issue.key);

    byStatus.set(groupKey, g);
  }

  return [...byStatus.values()]
    .filter((g) => g.oldestDays > rules.bottleneckDays)
    .sort((a, b) => b.oldestDays - a.oldestDays);
}

// Suggested next actions for one verdict — the agent proposes these, the user confirms one,
// and only then is applyTriageAction called. Never applied speculatively.
export function suggestedActions(issueKey, verdict) {
  if (!verdict) return [];

  if (verdict.bucket === "action") {
    return [
      { type: "comment", target: "Could you give a quick status update on this one?", label: "Ask for a status update (comment)" },
      { type: "transition", target: "Done", label: "Move to Done (if it is actually finished)" },
    ];
  }

  if (verdict.bucket === "stale") {
    return [
      { type: "comment", target: "This has had no update for a while — is it still blocked, or can it move?", label: "Ask whether it is still blocked (comment)" },
    ];
  }

  if (verdict.bucket === "close") {
    return [{ type: "transition", target: "Done", label: "Move to Done" }];
  }

  return [];
}
