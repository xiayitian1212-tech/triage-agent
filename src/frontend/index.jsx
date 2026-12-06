// Triage Agent — UI Kit frontend (one entry for both surfaces).
// The issue panel renders when the context has an issue key; the project page
// renders when it has a project key and no issue. Both call the same resolver.
import ForgeReconciler, {
  Text,
  Heading,
  Section,
  Button,
  Spinner,
  EmptyState,
  Lozenge,
  DynamicTable,
  Box,
  Stack,
  Form,
  TextField,
  ErrorMessage,
  useProductContext,
} from "@forge/react";
import { invoke } from "@forge/bridge";
import { useState, useEffect } from "react";

const BUCKET_APPEARANCE = { action: "removed", stale: "inprogress", close: "success" };
const BUCKET_LABEL = { action: "Needs action now", stale: "Stale or blocked", close: "Ready to close" };

const fmtTime = (iso) => {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return String(iso || "");
  }
};

const issueTable = (rows) => ({
  head: {
    cells: [{ content: "Issue" }, { content: "Summary" }, { content: "Status" }, { content: "Why" }],
  },
  rows: rows.map((r) => ({
    key: r.key,
    cells: [
      { content: r.key },
      { content: r.summary },
      { content: r.status },
      { content: r.reason || "" },
    ],
  })),
});

// --- Issue panel: one work item, its verdict, and what to do about it ---
function IssuePanel({ issueKey }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await invoke("getIssuePanelData", { issueKey });
      if (res?.error) setError(res.error);
      else setData(res);
    } catch (e) {
      setError(String(e?.message || e));
    }
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, [issueKey]);

  if (loading) return <Spinner size="medium" label="Checking triage…" />;
  if (error) return <ErrorMessage>{error}</ErrorMessage>;
  if (!data) return <EmptyState header="No triage data" />;

  return (
    <Stack space="space.200">
      <Heading size="medium">
        {data.issue.key} — {data.issue.summary}
      </Heading>
      {data.healthy ? (
        <Section>
          <Lozenge appearance="success">Healthy</Lozenge>
          <Text>Nothing flagged — this work item is not overdue, blocked, stale, or ready to close.</Text>
        </Section>
      ) : (
        <Section>
          <Lozenge appearance={BUCKET_APPEARANCE[data.verdict.bucket]}>{data.verdict.label}</Lozenge>
          <Text>{data.verdict.reason}</Text>
          <Text>Signals: {data.verdict.signals.join(" · ")}</Text>
        </Section>
      )}
      {data.suggestedActions.length > 0 && (
        <Section>
          <Heading size="small">Suggested next step</Heading>
          {data.suggestedActions.map((a) => (
            <Text key={a.label}>
              {a.label} — ask the Triage Agent in Rovo chat to confirm it first. Nothing changes until you confirm.
            </Text>
          ))}
        </Section>
      )}
      <Box>
        <Text>
          Status: {data.issue.status}
          {data.issue.assignee ? ` · Assignee: ${data.issue.assignee}` : " · Unassigned"}
          {data.lastTriagedAt ? ` · Last triaged: ${fmtTime(data.lastTriagedAt)}` : ""}
        </Text>
        <Button appearance="subtle" onClick={load}>
          Refresh triage
        </Button>
      </Box>
    </Stack>
  );
}

// --- Project page: the full backlog triage dashboard + bottleneck view + settings ---
function Dashboard({ projectKey }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [staleDays, setStaleDays] = useState("14");
  const [saved, setSaved] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await invoke("getDashboardData", { projectKey });
      if (res?.error) setError(res.error);
      else {
        setData(res);
        setStaleDays(String(res.settings?.staleDays ?? 14));
      }
    } catch (e) {
      setError(String(e?.message || e));
    }
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, [projectKey]);

  const onSaveSettings = async () => {
    setSaved(false);
    try {
      const res = await invoke("saveSettings", { staleDays: Number(staleDays) });
      setStaleDays(String(res?.staleDays ?? staleDays));
      setSaved(true);
      load();
    } catch (e) {
      setError(String(e?.message || e));
    }
  };

  if (loading) return <Spinner size="large" label="Running triage…" />;
  if (error) return <ErrorMessage>{error}</ErrorMessage>;
  if (!data) return <EmptyState header="No triage data" />;

  const bucketSection = (key) => {
    const rows = data.buckets[key] || [];
    return (
      <Section>
        <Heading size="medium">
          {BUCKET_LABEL[key]} ({rows.length})
        </Heading>
        {rows.length === 0 ? (
          <Text>Nothing here — good.</Text>
        ) : (
          <DynamicTable head={issueTable(rows).head} rows={issueTable(rows).rows} />
        )}
      </Section>
    );
  };

  return (
    <Stack space="space.300">
      <Heading size="large">Triage Dashboard — {data.projectKey}</Heading>
      <Text>
        {data.counts.total} open issues · {data.counts.action} need action now · {data.counts.stale} stale or
        blocked · {data.counts.close} ready to close · {data.counts.healthy} healthy
        {data.lastTriagedAt ? ` · Last run: ${fmtTime(data.lastTriagedAt)}` : ""}
      </Text>
      {data.notes.map((n) => (
        <Text key={n}>{n}</Text>
      ))}

      <Section>
        <Heading size="medium">Settings</Heading>
        <Form onSubmit={onSaveSettings}>
          <TextField
            name="staleDays"
            label="Stale after (days without an update)"
            value={staleDays}
            onChange={(e) => setStaleDays(e.target.value)}
          />
          <Button type="submit" appearance="primary">
            Save settings
          </Button>
        </Form>
        {saved && <Text>Saved. Run triage again to apply the new threshold.</Text>}
      </Section>

      <Button appearance="primary" onClick={load}>
        Run triage now
      </Button>

      {bucketSection("action")}
      {bucketSection("stale")}
      {bucketSection("close")}

      <Section>
        <Heading size="medium">Bottlenecks — where work is stuck longest</Heading>
        {data.bottlenecks.length === 0 ? (
          <Text>No status has an issue stuck longer than {data.settings.bottleneckDays} days.</Text>
        ) : (
          <DynamicTable
            head={{
              cells: [
                { content: "Project" },
                { content: "Status" },
                { content: "Stuck issues" },
                { content: "Oldest" },
                { content: "Oldest issue" },
              ],
            }}
            rows={data.bottlenecks.map((g) => ({
              key: `${g.projectKey}-${g.status}`,
              cells: [
                { content: g.projectKey },
                { content: g.status },
                { content: String(g.count) },
                { content: `${g.oldestDays} days` },
                { content: g.oldestKey || "" },
              ],
            }))}
          />
        )}
      </Section>

      <Text>
        Tip: ask the Triage Agent in Rovo chat — “What needs attention before sprint planning?” — and it will
        propose actions. Nothing changes until you confirm each one.
      </Text>
    </Stack>
  );
}

function App() {
  const context = useProductContext();
  const issueKey = context?.extension?.issue?.key;
  const projectKey = context?.extension?.project?.key;

  if (issueKey) return <IssuePanel issueKey={issueKey} />;
  if (projectKey) return <Dashboard projectKey={projectKey} />;

  return (
    <EmptyState header="Triage Agent">
      Open this from a Jira work item or a project to see its triage.
    </EmptyState>
  );
}

ForgeReconciler.render(<App />);
