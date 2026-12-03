# ShipGate

**Release go/no-go for Jira teams, built on Atlassian Forge, Rovo and the Teamwork Graph.**

Built for Codegeist 2026 ("Build with context. Ship with confidence."). Individual entry by Yu-Cheng Wang.

Releases slip for a boring reason: the work lives in Jira, the decisions live in Confluence, and the warnings live in comment threads. Nobody joins them before the go/no-go meeting. ShipGate joins them for you and answers one question: **can we ship?**

It finds things a Jira filter cannot:

* **Decision drift.** A Confluence decision says "we postponed ORB-8 to v2.5", but ORB-8 is still open in the v2.4.0 release.
* **Hidden blockers.** A Highest-priority gate that nobody owns, a payments upgrade blocked by a review nobody started.
* **Buried warnings.** "I can't reproduce it, might be a regression" in a comment on an issue everybody thinks is fine.

## Install

Installation link (Jira and Confluence): see `INSTALL.md` for the current link.
You must be a site admin. ShipGate asks for read-only access to Jira, Confluence and the Teamwork Graph.

Try it with the demo data from `seed/` (a Jira project `ORB` and a Confluence space `ORBIT`), or on your own project: set a fix version on issues and write decision pages with the label `decision` (or "Decision" / "RFC" in the title).

## What you get

| Surface | What it does |
| --- | --- |
| Rovo agent **ShipGate** | Ask "Can we ship the next release of ORB?", "What decisions affect ORB-6?", "Draft release notes". |
| Jira project page **ShipGate** | One screen: verdict (GO / CAUTION / NO-GO), readiness score, ranked risks, decision drift. |
| Rovo skill `release-readiness-review` | Reusable instructions that let any agent run a release review with the same tools. |
| MCP server **ShipGate Release Tools** | The same four tools exposed through `rovo:mcp`, so Rovo Studio agents and external MCP clients can call them. |

## Architecture

```
                 +-------------------------------+
  Rovo chat ---> | rovo:agent  ShipGate          |--+
  Rovo Studio -> | rovo:skill  release-readiness |  |
  MCP clients -> | rovo:mcp    ShipGate tools    |  |  same 4 actions
  Jira page ---> | jira:projectPage (UI Kit)     |--+
                 +-------------------------------+  |
                                                    v
        shipgate-readiness   shipgate-issue-context   shipgate-decisions   shipgate-release-note
                                   (src/lib.js)
              |                         |                         |
        Jira REST (asUser)     Confluence REST (asUser)     Teamwork Graph (asUser)
        fix version issues     decision / RFC pages         comments + blocked-by
```

All code is in `src/lib.js`. The four Forge `action` modules are thin wrappers over it, so the agent, the skill, the MCP tools and the Jira page cannot disagree.

### Scoring

Each open issue in the release gets points: Highest priority open (+3), no assignee (+2), not started close to the release date (+2), overdue (+2), blocked by an unfinished issue (+3), a recent comment that flags a concern (+2), and **decision drift (+4)**. Any issue at 6 or more makes the release NO-GO, any at 3 or more makes it CAUTION. The agent explains every point with evidence (the quoted Confluence sentence or comment).

## How each bonus requirement is met

**Best Agents (Rovo agents, actions, skills).**
`rovo:agent` (`shipgate-agent`) with four `action` modules, plus a reusable `rovo:skill` (`release-readiness-review`, with a `SKILL.md`) whose `dependencies.tools` are those same actions, so other agents can invoke them.

**Best app with Atlassian MCP.**
`rovo:mcp` module `shipgate-mcp` exposes `shipgate-readiness`, `shipgate-issue-context`, `shipgate-decisions` and `shipgate-release-note` as MCP tools, with the required `app.rovo` metadata. External MCP clients connect at `https://mcp.atlassian.com/forge/<appId>` (the UUID part of `app.id`) once a site admin enables external MCP exposure for the app in Atlassian Administration.

**Best apps with Teamwork Graph integration.**
The app consumes the Teamwork Graph API (`requestTeamworkGraph`, curated queries `jiraWorkItemComments` and `jiraWorkItemHierarchy`) to read recent comments and blocked-by relationships of the riskiest issues, in a single aliased query. Scopes: `read:graph:issue:jira`, `read:graph:issue-comment:jira`, `read:graph:user:atlassian`. If the graph is unavailable the report says so instead of guessing.

## Develop

```bash
cd app            # or the repository root
npm install
forge login       # or set FORGE_EMAIL and FORGE_API_TOKEN
forge register    # gives you your own app id
forge deploy -e development
forge install -e development --site <your-site> --product jira
forge install -e development --site <your-site> --product confluence
```

Rovo chat needs a site with Rovo enabled. `forge site provision` creates a free demo site that has it; install with `forge install --demo-site`.

## License

MIT, see `LICENSE`.
