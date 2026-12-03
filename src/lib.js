import api, { route, getAppContext } from '@forge/api';

const RISK_WORDS = /\b(risk|risky|blocked|blocker|not sure|unclear|can'?t|cannot|regression|flaky|fails?|failing|waiting (on|for)|tbd|workaround|slip|slipping|delay(ed)?|unresolved|rollback|crash(es|ing)?|not ready|broken)\b/i;
const DEFER_WORDS = /(postpon|defer|de-?scop|drop(ped)?|out of scope|not (include|part of)|pushed to|moved to|removed from|cut from|will not|won'?t|no longer)/i;
const GATE_WORDS = /(must|required|do not ship|don'?t ship|only ship if|blocked until|before (the )?release|go\/no-go|sign-?off)/i;
const GATE_ONLY = /(unless|until|must|required|sign-?off|do not ship|don'?t ship)/i;
const DONE_RE = /^(done|closed|resolved|released|complete(d)?)$/i;

const strip = (html = '') =>
  html
    .replace(/<ac:[^>]*>|<\/ac:[^>]*>|<ri:[^>]*>/g, ' ')
    .replace(/<\/(p|li|h[1-6]|tr|div)>/g, '. ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/([.!?])\s*\./g, '$1')
    .trim();

async function jira(path) {
  const res = await api.asUser().requestJira(path);
  if (!res.ok) throw new Error(`Jira ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

export async function getCloudId() {
  try {
    const c = getAppContext().installation?.contexts?.find((x) => x.cloudId);
    if (c) return c.cloudId;
  } catch (e) { /* fall through */ }
  try {
    const res = await api.asUser().requestJira(route`/_edge/tenant_info`);
    if (!res.ok) return null;
    return (await res.json()).cloudId;
  } catch (e) {
    return null;
  }
}

export async function resolveVersion(projectKey, version) {
  const versions = await jira(route`/rest/api/3/project/${projectKey}/versions`);
  let v = version ? versions.find((x) => x.name.toLowerCase() === String(version).toLowerCase()) : null;
  if (!v) {
    const open = versions.filter((x) => !x.released && !x.archived);
    open.sort((a, b) => (a.releaseDate || '9999').localeCompare(b.releaseDate || '9999'));
    v = open[0] || null;
  }
  return v;
}

export async function loadReleaseIssues(projectKey, versionName) {
  const q = (v) => String(v).replace(/["\\]/g, '');
  const jql = `project = "${q(projectKey)}" AND fixVersion = "${q(versionName)}" ORDER BY priority DESC, updated ASC`;
  const fields = 'summary,status,priority,assignee,duedate,updated,issuelinks,labels,issuetype';
  const data = await jira(route`/rest/api/3/search/jql?jql=${jql}&fields=${fields}&maxResults=100`);
  return data.issues || [];
}

function localRisk(issue, daysToRelease) {
  const f = issue.fields;
  const reasons = [];
  let score = 0;
  const done = f.status?.statusCategory?.key === 'done';
  if (done) return { score: 0, reasons, done };
  const prio = f.priority?.name || '';
  if (/blocker|highest/i.test(prio)) { score += 3; reasons.push(`${prio} priority still open`); }
  else if (/high/i.test(prio)) { score += 1; reasons.push('High priority still open'); }
  if (!f.assignee) { score += 2; reasons.push('Nobody is assigned'); }
  if (f.status?.statusCategory?.key === 'new' && daysToRelease !== null && daysToRelease <= 10) {
    score += 2; reasons.push(daysToRelease >= 0 ? `Not started with ${daysToRelease} day(s) to release` : 'Not started and the release date has passed');
  }
  if (f.duedate && new Date(f.duedate) < new Date()) { score += 2; reasons.push(`Overdue since ${f.duedate}`); }
  const idle = Math.floor((Date.now() - new Date(f.updated).getTime()) / 86400000);
  if (f.status?.statusCategory?.key === 'indeterminate' && idle >= 5) { score += 1; reasons.push(`In progress but untouched for ${idle} days`); }
  for (const l of f.issuelinks || []) {
    if (l.type?.inward === 'is blocked by' && l.inwardIssue && l.inwardIssue.fields?.status?.statusCategory?.key !== 'done') {
      score += 3; reasons.push(`Blocked by ${l.inwardIssue.key} (${l.inwardIssue.fields.status.name})`);
    }
  }
  if ((f.labels || []).some((x) => /block/i.test(x))) { score += 2; reasons.push('Labelled blocked'); }
  return { score, reasons, done };
}

// Teamwork Graph: one aliased query for comments + blocked-by chain of the riskiest issues
async function twgSignals(cloudId, issues) {
  const out = {};
  if (!issues.length) return { signals: out, ok: true };
  const body = issues
    .map((it, i) => {
      const id = `ari:cloud:jira:${cloudId}:issue/${it.id}`;
      return `i${i}_c: jiraWorkItemComments(id: "${id}", since: "P30D", first: 10) { edges { node { ... on JiraWorkItemComment { content createdAt author { name } webUrl } } } }
      i${i}_b: jiraWorkItemHierarchy(id: "${id}", kinds: [BLOCKED_BY], first: 10) { edges { node { ... on JiraWorkItem { key summary status { name } } } } }`;
    })
    .join('\n');
  const text = `query shipgate_releaseSignals { ${body} }`;
  try {
    const res = await api.asUser().requestTeamworkGraph(text, {}, 'shipgate_releaseSignals');
    const json = await res.json();
    if (json.errors?.length || !json.data) return { signals: out, ok: false, error: json.errors?.[0]?.message || `http ${res.status}` };
    issues.forEach((it, i) => {
      const comments = (json.data[`i${i}_c`]?.edges || []).map((e) => e.node).filter((n) => n?.content);
      const blockers = (json.data[`i${i}_b`]?.edges || []).map((e) => e.node).filter(Boolean);
      out[it.key] = { comments, blockers };
    });
    return { signals: out, ok: true };
  } catch (e) {
    return { signals: out, ok: false, error: String(e.message || e) };
  }
}

export async function findDecisionPages(projectKey, limit = 12) {
  const cql = `type = page AND (label = "decision" OR title ~ "decision" OR title ~ "RFC") ORDER BY lastmodified DESC`;
  const res = await api.asUser().requestConfluence(route`/wiki/rest/api/content/search?cql=${cql}&limit=${limit}&expand=body.storage,version,space`);
  if (!res.ok) throw new Error(`Confluence ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  const keyRe = new RegExp(`\\b${projectKey}-\\d+\\b`, 'g');
  return (data.results || []).map((p) => {
    const text = strip(p.body?.storage?.value || '');
    const keys = [...new Set(text.match(keyRe) || [])];
    const sentences = text.split(/(?<=[.!?])\s+/);
    const stances = [];
    for (const key of keys) {
      const s = sentences.find((x) => x.includes(key) && DEFER_WORDS.test(x) && !GATE_ONLY.test(x));
      if (s) stances.push({ key, stance: 'deferred', sentence: s.slice(0, 220) });
      else {
        const g = sentences.find((x) => x.includes(key) && GATE_WORDS.test(x));
        if (g) stances.push({ key, stance: 'gate', sentence: g.slice(0, 220) });
      }
    }
    return {
      id: p.id,
      title: p.title,
      space: p.space?.name,
      updated: p.version?.when,
      url: `${data._links?.base || ''}${p._links?.webui || ''}`,
      issueKeys: keys,
      stances,
      excerpt: text.slice(0, 280),
    };
  }).filter((p) => p.issueKeys.length || /decision|rfc/i.test(p.title));
}

export async function scanRelease(projectKey, versionName) {
  const v = await resolveVersion(projectKey, versionName);
  if (!v) return { error: `No unreleased version found in project ${projectKey}. Create a version and set Fix versions on issues.` };
  const daysToRelease = v.releaseDate ? Math.ceil((new Date(v.releaseDate) - Date.now()) / 86400000) : null;
  const issues = await loadReleaseIssues(projectKey, v.name);
  const scored = issues.map((it) => ({ it, ...localRisk(it, daysToRelease) }));
  const open = scored.filter((s) => !s.done);
  const doneCount = scored.length - open.length;

  const [cloudId, pages] = await Promise.all([getCloudId(), findDecisionPages(projectKey).catch(() => [])]);
  const top = [...open].sort((a, b) => b.score - a.score).slice(0, 8).map((s) => s.it);
  const twg = cloudId ? await twgSignals(cloudId, top) : { signals: {}, ok: false, error: 'cloudId unavailable' };

  const decisionByKey = {};
  for (const p of pages) for (const s of p.stances) (decisionByKey[s.key] ||= []).push({ ...s, page: p.title, url: p.url });

  const risks = open.map((s) => {
    const f = s.it.fields;
    const reasons = [...s.reasons];
    let score = s.score;
    const sig = twg.signals[s.it.key];
    const evidence = [];
    if (sig) {
      for (const c of sig.comments) {
        if (RISK_WORDS.test(c.content)) {
          score += 2; reasons.push(`Recent comment flags a concern: "${c.content.replace(/\s+/g, ' ').slice(0, 110)}"`);
          evidence.push({ type: 'comment', text: c.content.slice(0, 200), url: c.webUrl });
          break;
        }
      }
      for (const b of sig.blockers) {
        if (!DONE_RE.test(b.status?.name || '') && !reasons.some((r) => r.includes(b.key))) {
          score += 3; reasons.push(`Blocked by ${b.key} "${b.summary}" (${b.status?.name})`);
        }
      }
    }
    const drift = (decisionByKey[s.it.key] || []).filter((d) => d.stance === 'deferred');
    for (const d of drift) {
      score += 4; reasons.push(`DECISION DRIFT: "${d.page}" says this was deferred, but it is still in the release`);
      evidence.push({ type: 'decision', text: d.sentence, page: d.page, url: d.url });
    }
    const gates = (decisionByKey[s.it.key] || []).filter((d) => d.stance === 'gate');
    for (const g of gates) evidence.push({ type: 'gate', text: g.sentence, page: g.page, url: g.url });
    return {
      key: s.it.key, summary: f.summary, status: f.status?.name, priority: f.priority?.name,
      assignee: f.assignee?.displayName || null, score, reasons, evidence, drift: drift.length > 0,
    };
  }).filter((r) => r.score > 0).sort((a, b) => b.score - a.score);

  const penalty = risks.reduce((n, r) => n + Math.min(r.score, 8), 0);
  const readiness = Math.max(0, Math.round(100 - penalty * 0.85));
  const verdict = risks.some((r) => r.score >= 6) ? 'NO-GO' : risks.some((r) => r.score >= 3) ? 'CAUTION' : 'GO';
  return {
    project: projectKey, version: v.name, releaseDate: v.releaseDate || null, daysToRelease,
    totalIssues: issues.length, doneCount, openCount: open.length,
    verdict, readinessScore: readiness,
    decisionDrift: risks.filter((r) => r.drift).map((r) => r.key),
    risks: risks.slice(0, 12),
    decisionsConsidered: pages.map((p) => ({ title: p.title, url: p.url, updated: p.updated, issueKeys: p.issueKeys })),
    teamworkGraph: { used: twg.ok, issuesAnalysed: top.map((i) => i.key), error: twg.error || null },
  };
}

export async function getIssueContext(issueKey) {
  const key = String(issueKey).toUpperCase();
  const issue = await jira(route`/rest/api/3/issue/${key}?fields=summary,status,priority,assignee,fixVersions,project`);
  const projectKey = issue.fields.project.key;
  const [cloudId, pages] = await Promise.all([getCloudId(), findDecisionPages(projectKey, 20).catch(() => [])]);
  const related = pages.filter((p) => p.issueKeys.includes(key));
  const twg = cloudId ? await twgSignals(cloudId, [{ id: issue.id, key }]) : { signals: {}, ok: false };
  const sig = twg.signals[key] || { comments: [], blockers: [] };
  return {
    key, summary: issue.fields.summary, status: issue.fields.status?.name, priority: issue.fields.priority?.name,
    assignee: issue.fields.assignee?.displayName || null,
    fixVersions: (issue.fields.fixVersions || []).map((v) => v.name),
    decisions: related.map((p) => ({ page: p.title, url: p.url, updated: p.updated, stances: p.stances.filter((s) => s.key === key) })),
    recentComments: sig.comments.map((c) => ({ author: c.author?.name, text: c.content.slice(0, 300), at: c.createdAt })),
    blockedBy: sig.blockers.map((b) => ({ key: b.key, summary: b.summary, status: b.status?.name })),
    teamworkGraphUsed: twg.ok,
  };
}

export async function listDecisions(projectKey, topic) {
  const pages = await findDecisionPages(projectKey, 20);
  const t = (topic || '').toLowerCase();
  return pages
    .filter((p) => !t || `${p.title} ${p.excerpt}`.toLowerCase().includes(t))
    .map((p) => ({ title: p.title, url: p.url, updated: p.updated, issueKeys: p.issueKeys, stances: p.stances, excerpt: p.excerpt }));
}

export async function draftReleaseNote(projectKey, versionName) {
  const r = await scanRelease(projectKey, versionName);
  if (r.error) return r;
  const issues = await loadReleaseIssues(projectKey, r.version);
  const done = issues.filter((i) => i.fields.status?.statusCategory?.key === 'done');
  const held = r.risks.map((x) => `${x.key} ${x.summary} [${x.status}]`);
  return {
    version: r.version, verdict: r.verdict,
    shipped: done.map((i) => `${i.key}: ${i.fields.summary}`),
    knownIssues: held,
    note: `Release ${r.version}: ${done.length} items complete. ${held.length} open item(s) carry risk; verdict ${r.verdict}.`,
  };
}
