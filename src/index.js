// Triage Agent — Rovo actions.
//
// Read-only by default: triageBacklog, bottleneckView and issueTriage only READ.
// applyTriageAction is the single mutation, actionVerb UPDATE, and Rovo asks the user
// to confirm before it runs. The agent prompt forbids calling it without an explicit
// user confirmation of one specific action on one specific work item.
//
// Responses stay small (buckets capped at 25 rows each) — Rovo actions have a ~1 MB
// response limit and ~20 s in chat. Partial reads are surfaced as `notes`, never as
// "nothing there".
import { searchIssues, getIssue, listProjects, getProject, findPerson, getTransitions, doTransition, assignIssue, addComment, log } from "./jira.js";
import { triageIssues, bottleneckGroups, classifyIssue, issueRow, suggestedActions, BUCKETS } from "./triage.js";
import { getSettings, saveLastTriage, saveIssueVerdict } from "./storage.js";

const MAX_BUCKET_ROWS = 25;
const MAX_PROJECTS_BOTTLENECK = 5;
const MAX_ISSUES_PER_PROJECT = 100;

const capRows = (rows) => rows.slice(0, MAX_BUCKET_ROWS);

// Resolve which project to triage: explicit key > project open on screen > first visible project.
async function resolveProject(payload) {
  const asked = String(payload?.projectKey || "").trim().toUpperCase();
  if (asked) {
    const r = await getProject(asked);
    if (!r.ok) return { error: `Project ${asked} does not exist or you cannot see it.` };
    return { project: r.project };
  }

  const onScreen = String(payload?.context?.jira?.projectKey || "").trim().toUpperCase();
  if (onScreen) {
    const r = await getProject(onScreen);
    if (r.ok) return { project: r.project };
  }

  const list = await listProjects();
  if (!list.ok || list.projects.length === 0) {
    return { error: "I could not find any Jira project you can see. Create a project first, or give me a project key." };
  }

  if (list.projects.length === 1) return { project: list.projects[0] };

  return {
    error: `Which project? You can see: ${list.projects.map((p) => p.key).join(", ")}. Give me a project key.`,
  };
}

// Action 1: triage a project's open backlog into the three buckets.
export async function triageBacklog(payload) {
  const t0 = Date.now();
  const notes = [];

  const settings = await getSettings();
  const staleDays = Number(payload?.staleDays) || settings.staleDays;
  const rules = { ...settings, staleDays };

  const resolved = await resolveProject(payload);
  if (resolved.error) return { error: resolved.error };

  const { project } = resolved;
  const jql = `project = ${project.key} AND statusCategory != Done ORDER BY updated ASC`;
  const found = await searchIssues(jql, 2, 100);

  if (!found.ok) return { error: `Could not read ${project.key} (${found.error}).` };
  if (!found.complete) notes.push(`showing the first ${found.issues.length} open issues; there are more`);

  const { buckets, healthyCount, total } = triageIssues(found.issues, rules);

  await saveLastTriage(project.key, {
    counts: {
      action: buckets.action.length,
      stale: buckets.stale.length,
      close: buckets.close.length,
      healthy: healthyCount,
      total,
    },
  });

  log("triage-backlog", { ms: Date.now() - t0, project: project.key, total, notes: notes.length });

  return {
    project: { key: project.key, name: project.name },
    counts: {
      action: buckets.action.length,
      stale: buckets.stale.length,
      close: buckets.close.length,
      healthy: healthyCount,
      total,
    },
    buckets: {
      action: capRows(buckets.action),
      stale: capRows(buckets.stale),
      close: capRows(buckets.close),
    },
    bucketLabels: { action: BUCKETS.action.label, stale: BUCKETS.stale.label, close: BUCKETS.close.label },
    truncated:
      buckets.action.length > MAX_BUCKET_ROWS ||
      buckets.stale.length > MAX_BUCKET_ROWS ||
      buckets.close.length > MAX_BUCKET_ROWS,
    notes,
  };
}

// Action 2: cross-project bottleneck view — which statuses have work stuck longest.
export async function bottleneckView(payload) {
  const t0 = Date.now();
  const notes = [];

  const settings = await getSettings();
  const days = Number(payload?.days) || settings.bottleneckDays;
  const rules = { ...settings, bottleneckDays: days };

  let projectKeys = String(payload?.projectKeys || "")
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);

  if (projectKeys.length === 0) {
    const list = await listProjects();
    if (!list.ok || list.projects.length === 0) {
      return { error: "I could not find any Jira project you can see." };
    }
    projectKeys = list.projects.slice(0, MAX_PROJECTS_BOTTLENECK).map((p) => p.key);
    if (list.projects.length > MAX_PROJECTS_BOTTLENECK) {
      notes.push(`showing the first ${MAX_PROJECTS_BOTTLENECK} projects; give me project keys to see others`);
    }
  }

  const groups = [];
  let totalIssues = 0;

  for (const key of projectKeys.slice(0, MAX_PROJECTS_BOTTLENECK)) {
    const found = await searchIssues(`project = ${key} AND statusCategory != Done ORDER BY updated ASC`, 1, MAX_ISSUES_PER_PROJECT);
    if (!found.ok) {
      notes.push(`could not read ${key}: ${found.error}`);
      continue;
    }
    if (!found.complete) notes.push(`${key}: showing the first ${found.issues.length} open issues`);
    totalIssues += found.issues.length;
    groups.push(...bottleneckGroups(found.issues, rules));
  }

  groups.sort((a, b) => b.oldestDays - a.oldestDays);

  log("bottleneck-view", { ms: Date.now() - t0, projects: projectKeys.length, totalIssues, groups: groups.length });

  return {
    thresholdDays: days,
    groups: groups.slice(0, 15),
    totalIssues,
    projects: projectKeys,
    notes,
  };
}

// Action 3: triage one work item — bucket, reason, and what action is suggested.
export async function issueTriage(payload) {
  const key = String(payload?.issueKey || payload?.context?.jira?.issueKey || "").trim().toUpperCase();

  if (!key) return { error: "Which work item? Give me a key such as KAN-3." };

  const settings = await getSettings();
  const got = await getIssue(key);

  if (!got.ok) return { error: got.error };

  const verdict = classifyIssue(got.issue, settings);
  await saveIssueVerdict(key, verdict);

  const row = issueRow(got.issue, verdict);

  return {
    issue: row,
    verdict: verdict ? { bucket: verdict.bucket, label: BUCKETS[verdict.bucket].label, reason: verdict.reason, signals: verdict.signals } : null,
    healthy: !verdict,
    suggestedActions: suggestedActions(key, verdict),
  };
}

// Action 4 (UPDATE): apply ONE confirmed triage action to ONE work item.
// The agent must only call this after the user explicitly confirmed the specific action.
// It performs exactly one change and returns the new state — never bulk, never speculative.
export async function applyTriageAction(payload) {
  const t0 = Date.now();

  const key = String(payload?.issueKey || "").trim().toUpperCase();
  const actionType = String(payload?.actionType || "").trim().toLowerCase();
  const target = String(payload?.target || "").trim();

  if (!key) return { error: "Which work item? Give me a key such as KAN-3." };
  if (!["transition", "assign", "comment"].includes(actionType)) {
    return { error: `Unknown action "${payload?.actionType}". Use transition, assign, or comment.` };
  }
  if (!target) return { error: "What is the target? For transition, a status name; for assign, a person; for comment, the comment text." };

  // Confirm the issue exists and the user can see it before changing anything.
  const got = await getIssue(key);
  if (!got.ok) return { error: got.error };

  if (actionType === "transition") {
    const list = await getTransitions(key);
    if (!list.ok) return { error: `Could not read the available transitions for ${key} (${list.error}).` };

    const match = list.transitions.find((t) => t.to?.toLowerCase() === target.toLowerCase() || t.name.toLowerCase() === target.toLowerCase());

    if (!match) {
      return {
        error: `${key} cannot move to "${target}" from "${got.issue.fields.status?.name}". Available: ${list.transitions.map((t) => t.to).filter(Boolean).join(", ") || "none"}.`,
      };
    }

    const done = await doTransition(key, match.id);
    if (!done.ok) return { error: `Transition failed (${done.error}).` };

    log("apply-action", { ms: Date.now() - t0, key, actionType, target });
    return { issueKey: key, action: "transition", to: match.to, status: "done" };
  }

  if (actionType === "assign") {
    const person = await findPerson(target);
    if (person.error) return { error: person.error };

    const done = await assignIssue(key, person.accountId);
    if (!done.ok) return { error: `Assign failed (${done.error}).` };

    log("apply-action", { ms: Date.now() - t0, key, actionType, target: person.name });
    return { issueKey: key, action: "assign", to: person.name, status: "done" };
  }

  // comment
  const done = await addComment(key, target);
  if (!done.ok) return { error: `Comment failed (${done.error}).` };

  log("apply-action", { ms: Date.now() - t0, key, actionType });
  return { issueKey: key, action: "comment", status: "done" };
}
