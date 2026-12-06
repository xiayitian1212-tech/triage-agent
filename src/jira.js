// Jira REST helpers — all calls run as the user (permission-filtered to what they can see).
// Pattern follows the tutorial app (src/index.js): api.asUser().requestJira(route`...`).
import api, { route } from "@forge/api";

const log = (event, data) => console.log(JSON.stringify({ triage: event, ...data }));

// One Jira call. Answers { ok, status, json } and never throws.
async function jiraCall(method, path, body) {
  let res;

  try {
    const opts = { method };

    if (body !== undefined) {
      opts.headers = { "Content-Type": "application/json" };
      opts.body = JSON.stringify(body);
    }

    res = await api.asUser().requestJira(route`${path}`, opts);
  } catch (e) {
    return { ok: false, status: 0, error: String(e?.message || e) };
  }

  const json = await res.json().catch(() => null);

  if (!res.ok) {
    const msg = json?.errorMessages?.[0] || json?.message || `http-${res.status}`;
    return { ok: false, status: res.status, error: String(msg).slice(0, 200) };
  }

  return { ok: true, status: res.status, json };
}

export const jiraGet = (path) => jiraCall("GET", path);
export const jiraPost = (path, body) => jiraCall("POST", path, body);
export const jiraPut = (path, body) => jiraCall("PUT", path, body);

// JQL search via the current POST endpoint (/rest/api/3/search/jql).
// Pages with nextPageToken. Answers { ok, issues, complete, error }.
// `complete` is false when we stopped early (maxPages) — callers surface that as a note,
// never as "nothing there".
const SEARCH_FIELDS = [
  "summary",
  "status",
  "priority",
  "assignee",
  "reporter",
  "created",
  "updated",
  "duedate",
  "resolution",
  "issuelinks",
];

export async function searchIssues(jql, maxPages = 2, maxPerPage = 100) {
  const issues = [];
  let nextPageToken = null;

  for (let page = 0; page < maxPages; page++) {
    const body = { jql, fields: SEARCH_FIELDS, maxResults: maxPerPage };
    if (nextPageToken) body.nextPageToken = nextPageToken;

    const r = await jiraPost("/rest/api/3/search/jql", body);

    if (!r.ok) return { ok: false, issues, complete: false, error: r.error };

    const found = Array.isArray(r.json?.issues) ? r.json.issues : [];
    issues.push(...found);

    if (r.json?.isLast || !r.json?.nextPageToken) {
      return { ok: true, issues, complete: true };
    }

    nextPageToken = r.json.nextPageToken;
  }

  return { ok: true, issues, complete: false, error: "stopped-after-max-pages" };
}

export async function getIssue(key, fields = SEARCH_FIELDS) {
  const r = await jiraGet(`/rest/api/3/issue/${encodeURIComponent(key)}?fields=${fields.join(",")}`);

  if (r.status === 404 || !r.ok) {
    return { ok: false, error: r.status === 404 ? `${key} does not exist or you cannot see it.` : r.error };
  }

  return { ok: true, issue: r.json };
}

export async function listProjects(maxResults = 50) {
  const r = await jiraGet(`/rest/api/3/project/search?maxResults=${maxResults}`);

  if (!r.ok) return { ok: false, error: r.error, projects: [] };

  const projects = (r.json?.values || []).map((p) => ({ key: p.key, name: p.name, id: p.id }));
  return { ok: true, projects };
}

export async function getProject(key) {
  const r = await jiraGet(`/rest/api/3/project/${encodeURIComponent(key)}`);

  if (!r.ok) return { ok: false, error: r.error };

  return { ok: true, project: { key: r.json.key, name: r.json.name, id: r.json.id } };
}

// Resolve a name or email to one active Jira user (same pattern as the tutorial app).
export async function findPerson(text) {
  const r = await jiraGet(`/rest/api/3/user/search?query=${encodeURIComponent(text)}&maxResults=5`);

  if (!r.ok) return { error: `user search failed (${r.status})` };

  const users = (r.json || []).filter((u) => u.accountType === "atlassian" && u.active);

  if (users.length === 0) return { error: `no active person matches "${text}"` };

  if (users.length > 1) {
    return { error: `"${text}" matches ${users.length} people: ${users.map((u) => u.displayName).join(", ")}. Ask which one.` };
  }

  return { accountId: users[0].accountId, name: users[0].displayName };
}

// --- Mutations (only ever called by applyTriageAction, after the user confirms) ---

export async function getTransitions(key) {
  const r = await jiraGet(`/rest/api/3/issue/${encodeURIComponent(key)}/transitions`);

  if (!r.ok) return { ok: false, error: r.error, transitions: [] };

  const transitions = (r.json?.transitions || []).map((t) => ({ id: t.id, name: t.name, to: t.to?.name }));
  return { ok: true, transitions };
}

export async function doTransition(key, transitionId) {
  const r = await jiraPost(`/rest/api/3/issue/${encodeURIComponent(key)}/transitions`, {
    transition: { id: transitionId },
  });

  if (!r.ok) return { ok: false, error: r.error };

  return { ok: true };
}

export async function assignIssue(key, accountId) {
  const r = await jiraPut(`/rest/api/3/issue/${encodeURIComponent(key)}/assignee`, { accountId });

  if (!r.ok) return { ok: false, error: r.error };

  return { ok: true };
}

export async function addComment(key, text) {
  const r = await jiraPost(`/rest/api/3/issue/${encodeURIComponent(key)}/comment`, {
    body: {
      type: "doc",
      version: 1,
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    },
  });

  if (!r.ok) return { ok: false, error: r.error };

  return { ok: true };
}

export { log };
