---
name: release-readiness-review
description: Decide whether a Jira release (fix version) is ready to ship by combining open Jira work, Confluence decision pages and Teamwork Graph signals (comments, blocked-by links). Use when someone asks "can we ship?", "is the release ready?", "what could block v2.4?" or wants a go/no-go.
allowed-tools: shipgate-readiness shipgate-issue-context shipgate-decisions
---

# Release readiness review

Use this skill whenever a user wants a go/no-go on a release, a risk list, or the history behind a specific issue.

## Steps

1. Identify the Jira project key (for example `ORB`). If the user did not give a version, omit it: the tool picks the next unreleased version.
2. Call `shipgate-readiness` first. It returns a verdict (GO, CAUTION, NO-GO), a readiness score, ranked risks and any decision drift.
3. For the top two or three risks, call `shipgate-issue-context` with the issue key to pull the Confluence decisions and recent comments behind it.
4. If the user asks why something was scoped in or out, call `shipgate-decisions` with the project key and a topic word.

## How to answer

1. Lead with the verdict and readiness score in one line.
2. Then list at most five risks, riskiest first, each as: issue key, what is wrong, evidence (quote the Confluence sentence or comment).
3. Call out "decision drift" explicitly: a Confluence decision says a feature was deferred or dropped, yet its Jira issue is still open in the release. Recommend either removing the fix version or updating the decision page.
4. Never invent issues or decisions. If a tool returns an error or `teamworkGraph.used` is false, say which source was unavailable.
5. End with one concrete next step, such as which issue to unblock first.
