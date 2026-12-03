"""Seed demo data for ShipGate: Jira project ORB (release v2.4.0) and Confluence space ORBIT (decision pages).

Usage (Python 3, no dependencies):
  set ATLASSIAN_SITE=https://your-site.atlassian.net
  set ATLASSIAN_EMAIL=you@example.com
  set ATLASSIAN_API_TOKEN=<token from https://id.atlassian.com/manage-profile/security/api-tokens>
  python seed.py

Creates: 16 issues in project ORB (fix version v2.4.0, one week out), a blocked-by link, risk comments,
and 5 Confluence pages in space ORBIT (4 decision/RFC pages, 1 checklist).
"""
import base64, datetime, json, os, urllib.request, urllib.error

SITE = os.environ["ATLASSIAN_SITE"].rstrip("/")
AUTH = base64.b64encode(f"{os.environ['ATLASSIAN_EMAIL']}:{os.environ['ATLASSIAN_API_TOKEN']}".encode()).decode()


def call(method, path, body=None):
    req = urllib.request.Request(
        SITE + path, method=method, data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": "Basic " + AUTH, "Content-Type": "application/json", "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        print("ERROR", method, path, e.code, e.read()[:300])
        return None


def adf(text):
    return {"type": "doc", "version": 1, "content": [{"type": "paragraph", "content": [{"type": "text", "text": text}]}]}


me = call("GET", "/rest/api/3/myself")["accountId"]
today = datetime.date.today()

# ---- Jira ----
proj = call("POST", "/rest/api/3/project", {
    "key": "ORB", "name": "Orbit Mobile App", "projectTypeKey": "software",
    "projectTemplateKey": "com.pyxis.greenhopper.jira:gh-simplified-kanban-classic",
    "leadAccountId": me, "assigneeType": "UNASSIGNED", "description": "Demo data for ShipGate"})
pid = proj["id"] if proj else call("GET", "/rest/api/3/project/ORB")["id"]
call("POST", "/rest/api/3/version", {"name": "v2.3.0", "projectId": int(pid), "released": True,
                                      "releaseDate": str(today - datetime.timedelta(days=20))})
call("POST", "/rest/api/3/version", {"name": "v2.4.0", "projectId": int(pid),
                                      "releaseDate": str(today + datetime.timedelta(days=7))})
call("POST", "/rest/api/3/version", {"name": "v2.5.0", "projectId": int(pid),
                                      "releaseDate": str(today + datetime.timedelta(days=45))})

# (summary, type, priority, status, assigned, due, description)
ISSUES = [
    ("Habit streak widget redesign", "Story", "Medium", "Done", 1, None, "New streak widget for the home screen."),
    ("Smart push notification scheduling", "Story", "Medium", "Done", 1, None, "Schedule reminders by usual completion time."),
    ("Fix crash on launch on Android 13", "Bug", "Highest", "Done", 1, None, "Crash on cold start for Android 13."),
    ("Dark mode for all screens", "Story", "Low", "Done", 1, None, "Dark theme."),
    ("Sign in with Apple", "Story", "Medium", "Done", 1, None, "Required by App Store review."),
    ("Upgrade payments SDK to Stripe v12", "Task", "High", "In Progress", 1, None, "Stripe v11 is end-of-life. Needs PCI review before release."),
    ("Streak resets after timezone change", "Bug", "Highest", "To Do", 0, None, "Travelling users lose their streak."),
    ("Offline sync for habit check-ins", "Story", "High", "In Progress", 1, None, "Queue check-ins offline, sync later."),
    ("Layout fixes for Android 8 devices", "Task", "Medium", "To Do", 0, None, "Clipped buttons on small Android 8 screens."),
    ("App Store screenshots and release notes", "Task", "Medium", "To Do", 1, None, "Marketing assets."),
    ("Home widget flickers on iOS 17", "Bug", "High", "In Progress", 1, None, "Widget flickers when the streak updates."),
    ("Share streak to social", "Story", "Medium", "In Progress", 1, None, "Share streak card."),
    ("Load test the sync API", "Task", "High", "To Do", 1, str(today - datetime.timedelta(days=5)), "Verify the sync API at 10x traffic."),
    ("PCI security review for payments", "Task", "Highest", "To Do", 0, None, "Required before the payments SDK ships."),
    ("Onboarding v2 flow", "Story", "Medium", "Done", 1, None, "Shorter onboarding."),
    ("Referral program", "Story", "Low", "To Do", 1, None, "Invite a friend, both get a premium week."),
]
keys = []
for summary, itype, prio, status, assigned, due, desc in ISSUES:
    fields = {"project": {"key": "ORB"}, "summary": summary, "issuetype": {"name": itype}, "priority": {"name": prio},
              "fixVersions": [{"name": "v2.4.0"}], "description": adf(desc)}
    if assigned: fields["assignee"] = {"accountId": me}
    if due: fields["duedate"] = due
    issue = call("POST", "/rest/api/3/issue", {"fields": fields})
    if not issue:
        raise SystemExit("could not create issue; check issue type names of your project")
    keys.append(issue["key"])
    if status != "To Do":
        cat = {"In Progress": "indeterminate", "Done": "done"}[status]
        trs = call("GET", f"/rest/api/3/issue/{issue['key']}/transitions")["transitions"]
        tid = next((t["id"] for t in trs if t["to"]["statusCategory"]["key"] == cat), None)
        if tid: call("POST", f"/rest/api/3/issue/{issue['key']}/transitions", {"transition": {"id": tid}})
    print(issue["key"], summary)

K = lambda n: keys[n - 1]
# ORB-6 is blocked by ORB-14
call("POST", "/rest/api/3/issueLink", {"type": {"name": "Blocks"}, "inwardIssue": {"key": K(14)}, "outwardIssue": {"key": K(6)}})
COMMENTS = {
    6: "Still waiting on the PCI review. If security can't start this week we will slip past the release date.",
    11: "Flaky on CI, I can't reproduce it reliably. Might be a regression from the new widget code, not sure yet.",
    8: "Conflict resolution is still undesigned, so this is not ready. Pushing as far as I can but the risk is high.",
    13: "Staging environment is unavailable, load test is blocked until infra gives us a cluster.",
    7: "Reproduced with a device set to Tokyo time. Needs a fix in the streak calculation before we ship.",
    12: "Looks good, only polish left.",
}
for n, text in COMMENTS.items():
    call("POST", f"/rest/api/3/issue/{K(n)}/comment", {"body": adf(text)})

# ---- Confluence ----
call("POST", "/wiki/rest/api/space", {"key": "ORBIT", "name": "Orbit Engineering",
                                       "description": {"plain": {"value": "Decisions and release docs for Orbit (demo).", "representation": "plain"}}})


def page(title, html, label=None):
    p = call("POST", "/wiki/rest/api/content", {"type": "page", "title": title, "space": {"key": "ORBIT"},
                                                "body": {"storage": {"value": html, "representation": "storage"}}})
    if p and label:
        call("POST", f"/wiki/rest/api/content/{p['id']}/label", [{"prefix": "global", "name": label}])
    print("page:", title)


page("Decision: Defer offline sync to v2.5",
     f"<h2>Context</h2><p>Offline sync ({K(8)}) needs a conflict-resolution design that nobody has written yet.</p>"
     f"<h2>Decision</h2><p>We decided to postpone {K(8)} offline sync to v2.5. It is out of scope for v2.4.0 and must not block the release.</p>", "decision")
page("Decision: Drop Android 8 support",
     f"<h2>Context</h2><p>Android 8 is below 1.5% of active users.</p>"
     f"<h2>Decision</h2><p>We will drop Android 8 support starting v2.4.0. The layout work in {K(9)} is no longer needed and is removed from the release.</p>", "decision")
page("Decision: Payments SDK upgrade gate",
     f"<h2>Context</h2><p>Stripe v11 reaches end-of-life, so we are moving to v12 in {K(6)}.</p>"
     f"<h2>Decision</h2><p>{K(6)} must pass the PCI security review in {K(14)} before release. Do not ship v2.4.0 with {K(6)} unless {K(14)} is complete.</p>", "decision")
page("RFC: Referral program",
     f"<h2>Proposal</h2><p>Invite a friend and both get a premium week ({K(16)}).</p>"
     f"<h2>Open question</h2><p>{K(16)} requires legal sign-off on the promotion terms before release.</p>", "decision")
page("Release v2.4.0 checklist",
     f"<h2>Checklist</h2><ul><li>All Highest and High bugs closed</li><li>Load test passed ({K(13)})</li><li>Store assets ready ({K(10)})</li></ul>")
print("Done. Open the project ORB in Jira, then ask the ShipGate agent: Can we ship the next release of ORB?")
