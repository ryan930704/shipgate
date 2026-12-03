import Resolver from '@forge/resolver';
import { scanRelease, getIssueContext, listDecisions, draftReleaseNote } from './lib';

const wrap = (fn) => async (payload) => {
  try {
    return await fn(payload || {});
  } catch (e) {
    return { error: String(e.message || e) };
  }
};

// Rovo actions / MCP tools (shared)
export const releaseReadiness = wrap(({ projectKey, version }) => scanRelease(String(projectKey).toUpperCase(), version));
export const issueContext = wrap(({ issueKey }) => getIssueContext(issueKey));
export const findDecisions = wrap(({ projectKey, topic }) => listDecisions(String(projectKey).toUpperCase(), topic));
export const releaseNote = wrap(({ projectKey, version }) => draftReleaseNote(String(projectKey).toUpperCase(), version));

// Jira project page (UI Kit) resolver
const resolver = new Resolver();
resolver.define('report', ({ payload }) => releaseReadiness({ projectKey: payload.projectKey, version: payload.version }));
export const uiHandler = resolver.getDefinitions();
