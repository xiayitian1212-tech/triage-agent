// Forge Storage (KVS) — in @forge/api 8.x storage moved to the separate @forge/kvs package.
// App-level storage (shared across users of the site) — settings are a team decision,
// and the last-triage record is what the issue panel and dashboard show.
import kvs from "@forge/kvs";
import { DEFAULT_RULES } from "./triage.js";

const SETTINGS_KEY = "triage-settings";

export async function getSettings() {
  const saved = await kvs.get(SETTINGS_KEY);
  return { ...DEFAULT_RULES, ...(saved || {}) };
}

export async function saveSettings(patch) {
  const current = await getSettings();
  const merged = { ...current };

  for (const key of ["staleDays", "closeDays", "unassignedDays", "bottleneckDays"]) {
    const v = Number(patch?.[key]);
    if (Number.isFinite(v) && v >= 1 && v <= 365) merged[key] = Math.floor(v);
  }

  await kvs.set(SETTINGS_KEY, merged);
  return merged;
}

export async function saveLastTriage(projectKey, summary) {
  await kvs.set(`last-triage:${projectKey}`, {
    at: new Date().toISOString(),
    ...summary,
  });
}

export async function getLastTriage(projectKey) {
  return kvs.get(`last-triage:${projectKey}`);
}

export async function saveIssueVerdict(issueKey, verdict) {
  await kvs.set(`issue-verdict:${issueKey}`, {
    at: new Date().toISOString(),
    bucket: verdict?.bucket || null,
    reason: verdict?.reason || null,
  });
}

export async function getIssueVerdict(issueKey) {
  return kvs.get(`issue-verdict:${issueKey}`);
}
