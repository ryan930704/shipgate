import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, Heading, Inline, Lozenge, ProgressBar, SectionMessage, Stack, Text, Link, Strong, Em, DynamicTable, useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const tone = { 'NO-GO': 'removed', CAUTION: 'inprogress', GO: 'success' };

const App = () => {
  const ctx = useProductContext();
  const projectKey = ctx?.extension?.project?.key;
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);

  const run = async () => {
    setLoading(true);
    setData(await invoke('report', { projectKey }));
    setLoading(false);
  };
  useEffect(() => { if (projectKey) run(); }, [projectKey]);

  if (!projectKey || (loading && !data)) return <Text>Scanning release readiness...</Text>;
  if (!data) return null;
  if (data.error) return <SectionMessage appearance="error" title="ShipGate could not scan this project"><Text>{data.error}</Text></SectionMessage>;

  const head = { cells: ['Issue', 'Risk', 'Why it is flagged'].map((c) => ({ key: c, content: c })) };
  const rows = data.risks.map((r) => ({
    key: r.key,
    cells: [
      { key: 'i', content: <Text><Strong>{r.key}</Strong> {r.summary}</Text> },
      { key: 's', content: <Lozenge appearance={r.score >= 6 ? 'removed' : 'inprogress'} isBold>{String(r.score)}</Lozenge> },
      { key: 'w', content: (
        <Stack space="space.050">
          {r.reasons.map((x, i) => <Text key={i}>{x}</Text>)}
          {r.evidence.filter((e) => e.type === 'decision').map((e, i) => (
            <Text key={'e' + i}><Em>"{e.text}"</Em> <Link href={e.url}>{e.page}</Link></Text>
          ))}
        </Stack>
      ) },
    ],
  }));

  return (
    <Stack space="space.200">
      <Inline space="space.200" alignBlock="center">
        <Heading size="large">{data.project} {data.version}</Heading>
        <Lozenge appearance={tone[data.verdict]} isBold>{data.verdict}</Lozenge>
        <Text>{data.doneCount}/{data.totalIssues} done{data.daysToRelease !== null ? `, ${data.daysToRelease} day(s) to release` : ''}</Text>
        <Button onClick={run} isDisabled={loading}>{loading ? 'Scanning...' : 'Re-scan'}</Button>
      </Inline>
      <Box>
        <Text>Readiness {data.readinessScore}/100</Text>
        <ProgressBar value={data.readinessScore / 100} appearance={data.verdict === 'GO' ? 'success' : data.verdict === 'CAUTION' ? 'default' : 'success'} />
      </Box>
      {data.decisionDrift.length > 0 && (
        <SectionMessage appearance="warning" title={`Decision drift: ${data.decisionDrift.join(', ')}`}>
          <Text>Confluence decisions say these were deferred or dropped, but they are still in this release.</Text>
        </SectionMessage>
      )}
      <DynamicTable head={head} rows={rows} />
      <Text>
        Evidence: {data.decisionsConsidered.length} Confluence decision page(s); Teamwork Graph {data.teamworkGraph.used ? `analysed ${data.teamworkGraph.issuesAnalysed.length} issues (comments and blocked-by links)` : `unavailable (${data.teamworkGraph.error})`}.
      </Text>
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
