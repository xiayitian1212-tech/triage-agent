// UI Kit resolver — the backend behind the issue panel and the project page.
// Runs as the viewing user (api.asUser), so everything is permission-filtered.
// Reuses the same triage/jira modules as the Rovo actions — one engine, two surfaces.
//
// Uses @forge/resolver v2's makeResolver (named import — the CJS default import does
// not survive ESM interop; `import Resolver from "@forge/resolver"` binds the exports
// object, not the class).
import { makeResolver } from "@forge/resolver";
import { getIssue, searchIssues } from "./jira.js";
import { classifyIssue, triageIssues, bottleneckGroups, suggestedActions, issueRow, BUCKETS } from "./triage.js";
import { getSettings, saveSettings, getLastTriage, getIssueVerdict } from "./storage.js";

// Issue panel: verdict for the one open work item, plus what to do about it.
async function getIssuePanelData({ payload }) {
  const key = String(payload?.issueKey || "").trim().toUpperCase();
  if (!key) return { error: "No work item key." };

  const settings = await getSettings();
  const got = await getIssue(key);
  if (!got.ok) return { error: got.error };

  const verdict = classifyIssue(got.issue, settings);
  const last = await getIssueVerdict(key);

  return {
    issue: issueRow(got.issue, verdict),
    verdict: verdict
      ? { bucket: verdict.bucket, label: BUCKETS[verdict.bucket].label, reason: verdict.reason, signals: verdict.signals }
      : null,
    healthy: !verdict,
    suggestedActions: suggestedActions(key, verdict),
    lastTriagedAt: last?.at || null,
  };
}

// Project page: full backlog triage + bottleneck view + settings.
async function getDashboardData({ payload }) {
  const projectKey = String(payload?.projectKey || "").trim().toUpperCase();
  if (!projectKey) return { error: "No project key." };

  const settings = await getSettings();
  const found = await searchIssues(`project = ${projectKey} AND statusCategory != Done ORDER BY updated ASC`, 2, 100);

  if (!found.ok) return { error: found.error };

  const { buckets, healthyCount, total } = triageIssues(found.issues, settings);
  const bottlenecks = bottleneckGroups(found.issues, settings);
  const last = await getLastTriage(projectKey);

  return {
    projectKey,
    counts: {
      action: buckets.action.length,
      stale: buckets.stale.length,
      close: buckets.close.length,
      healthy: healthyCount,
      total,
    },
    buckets,
    bottlenecks,
    settings,
    lastTriagedAt: last?.at || null,
    notes: found.complete ? [] : [`showing the first ${found.issues.length} open issues; there are more`],
  };
}

async function getSettingsDef() {
  return getSettings();
}

async function saveSettingsDef({ payload }) {
  return saveSettings(payload || {});
}

export const uiResolver = makeResolver({
  getIssuePanelData,
  getDashboardData,
  getSettings: getSettingsDef,
  saveSettings: saveSettingsDef,
});
