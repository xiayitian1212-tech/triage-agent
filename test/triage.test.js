// Offline unit tests for the deterministic triage rules (src/triage.js).
// No Forge runtime, no network, no login — pure logic with fixed dates.
// Run: node test/triage.test.js
import assert from "node:assert";
import { classifyIssue, triageIssues, bottleneckGroups, suggestedActions, DEFAULT_RULES } from "../src/triage.js";

const NOW = new Date("2026-12-06T12:00:00Z");

const mkIssue = (key, fields = {}) => ({
  key,
  fields: {
    summary: "test issue",
    status: { name: "To Do", statusCategory: { key: "new" } },
    priority: null,
    assignee: { displayName: "Someone", accountId: "aaa" },
    reporter: null,
    created: "2026-12-01T00:00:00.000Z",
    updated: "2026-12-05T00:00:00.000Z",
    duedate: null,
    resolution: null,
    issuelinks: [],
    ...fields,
  },
});

let passed = 0;
const check = (name, fn) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};

// 1. Overdue -> action
check("overdue is action", () => {
  const v = classifyIssue(mkIssue("KAN-1", { duedate: "2026-12-01" }), DEFAULT_RULES, NOW);
  assert.equal(v.bucket, "action");
  assert.match(v.reason, /Overdue by 5 days/);
});

// 2. Blocker done -> action (ready to unblock)
check("blocker done is action", () => {
  const v = classifyIssue(
    mkIssue("KAN-2", {
      issuelinks: [
        {
          type: { inward: "is blocked by", outward: "blocks" },
          inwardIssue: { key: "KAN-9", fields: { status: { name: "Done", statusCategory: { key: "done" } }, summary: "blocker" } },
        },
      ],
    }),
    DEFAULT_RULES,
    NOW
  );
  assert.equal(v.bucket, "action");
  assert.match(v.reason, /ready to unblock/);
});

// 3. High priority unassigned -> action
check("high priority unassigned is action", () => {
  const v = classifyIssue(mkIssue("KAN-3", { assignee: null, priority: { name: "High" } }), DEFAULT_RULES, NOW);
  assert.equal(v.bucket, "action");
  assert.match(v.reason, /High priority but unassigned/);
});

// 4. Unassigned for 10 days -> action
check("long unassigned is action", () => {
  const v = classifyIssue(mkIssue("KAN-4", { assignee: null, created: "2026-11-26T00:00:00.000Z" }), DEFAULT_RULES, NOW);
  assert.equal(v.bucket, "action");
  assert.match(v.reason, /Unassigned for 10 days/);
});

// 5. Blocked by an open issue -> stale
check("blocked by open issue is stale", () => {
  const v = classifyIssue(
    mkIssue("KAN-5", {
      issuelinks: [
        {
          type: { inward: "is blocked by", outward: "blocks" },
          inwardIssue: { key: "KAN-7", fields: { status: { name: "In Progress", statusCategory: { key: "indeterminate" } }, summary: "blocker" } },
        },
      ],
    }),
    DEFAULT_RULES,
    NOW
  );
  assert.equal(v.bucket, "stale");
  assert.match(v.reason, /Blocked by KAN-7/);
});

// 6. Status Blocked -> stale
check("status Blocked is stale", () => {
  const v = classifyIssue(mkIssue("KAN-6", { status: { name: "Blocked", statusCategory: { key: "indeterminate" } } }), DEFAULT_RULES, NOW);
  assert.equal(v.bucket, "stale");
  assert.match(v.reason, /Blocked/);
});

// 7. No update for 20 days -> stale
check("no update for 20 days is stale", () => {
  const v = classifyIssue(mkIssue("KAN-7", { updated: "2026-11-16T00:00:00.000Z" }), DEFAULT_RULES, NOW);
  assert.equal(v.bucket, "stale");
  assert.match(v.reason, /No update in 20 days/);
});

// 8. Resolved but not Done -> close
check("resolved but not Done is close", () => {
  const v = classifyIssue(
    mkIssue("KAN-8", { resolution: { name: "Done" }, status: { name: "In Review", statusCategory: { key: "indeterminate" } } }),
    DEFAULT_RULES,
    NOW
  );
  assert.equal(v.bucket, "close");
  assert.match(v.reason, /Resolved as Done/);
});

// 9. In Review for 10 days, no activity -> close (not stale — close is more specific)
check("review idle is close", () => {
  const v = classifyIssue(
    mkIssue("KAN-9", { status: { name: "In Review", statusCategory: { key: "indeterminate" } }, updated: "2026-11-26T00:00:00.000Z" }),
    DEFAULT_RULES,
    NOW
  );
  assert.equal(v.bucket, "close");
  assert.match(v.reason, /looks done/);
});

// 10. Healthy issue -> null (not flagged)
check("healthy issue is not flagged", () => {
  const v = classifyIssue(mkIssue("KAN-10"), DEFAULT_RULES, NOW);
  assert.equal(v, null);
});

// 11. Done issue -> null
check("done issue is not triaged", () => {
  const v = classifyIssue(mkIssue("KAN-11", { status: { name: "Done", statusCategory: { key: "done" } } }), DEFAULT_RULES, NOW);
  assert.equal(v, null);
});

// 12. Blocked beats close: In Review AND blocked -> stale, not close
check("blocked beats close", () => {
  const v = classifyIssue(
    mkIssue("KAN-12", {
      status: { name: "In Review", statusCategory: { key: "indeterminate" } },
      updated: "2026-11-26T00:00:00.000Z",
      issuelinks: [
        {
          type: { inward: "is blocked by", outward: "blocks" },
          inwardIssue: { key: "KAN-7", fields: { status: { name: "In Progress", statusCategory: { key: "indeterminate" } }, summary: "b" } },
        },
      ],
    }),
    DEFAULT_RULES,
    NOW
  );
  assert.equal(v.bucket, "stale");
});

// 13. triageIssues: counts + healthy
check("triageIssues counts", () => {
  const issues = [
    mkIssue("KAN-1", { duedate: "2026-12-01" }),
    mkIssue("KAN-7", { updated: "2026-11-16T00:00:00.000Z" }),
    mkIssue("KAN-8", { resolution: { name: "Done" }, status: { name: "In Review", statusCategory: { key: "indeterminate" } } }),
    mkIssue("KAN-10"),
  ];
  const r = triageIssues(issues, DEFAULT_RULES, NOW);
  assert.equal(r.buckets.action.length, 1);
  assert.equal(r.buckets.stale.length, 1);
  assert.equal(r.buckets.close.length, 1);
  assert.equal(r.healthyCount, 1);
  assert.equal(r.total, 4);
});

// 14. Bottleneck groups: two issues stuck in In Progress for 20 days
check("bottleneck groups", () => {
  const issues = [
    mkIssue("KAN-1", { status: { name: "In Progress", statusCategory: { key: "indeterminate" } }, updated: "2026-11-16T00:00:00.000Z" }),
    mkIssue("KAN-2", { status: { name: "In Progress", statusCategory: { key: "indeterminate" } }, updated: "2026-11-20T00:00:00.000Z" }),
    mkIssue("KAN-3", { status: { name: "To Do", statusCategory: { key: "new" } }, updated: "2026-12-05T00:00:00.000Z" }),
  ];
  const g = bottleneckGroups(issues, DEFAULT_RULES, NOW);
  assert.equal(g.length, 1);
  assert.equal(g[0].projectKey, "KAN");
  assert.equal(g[0].status, "In Progress");
  assert.equal(g[0].count, 2);
  assert.equal(g[0].oldestDays, 20);
  assert.equal(g[0].oldestKey, "KAN-1");
});

// 15. Suggested actions
check("suggested actions", () => {
  assert.equal(suggestedActions("KAN-1", { bucket: "action" }).length, 2);
  assert.equal(suggestedActions("KAN-8", { bucket: "close" }).length, 1);
  assert.equal(suggestedActions("KAN-8", { bucket: "close" })[0].type, "transition");
  assert.equal(suggestedActions("KAN-8", { bucket: "close" })[0].target, "Done");
  assert.equal(suggestedActions("KAN-10", null).length, 0);
});

console.log(`\n${passed}/15 triage tests passed`);
