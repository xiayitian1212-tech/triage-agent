#!/usr/bin/env python3
"""Offline manifest cross-check for Triage Agent (no login, no forge CLI).
Mirrors what `forge lint` checks locally: every agent action -> declared action ->
declared function -> exported handler; MCP tools -> actions; UI modules -> resource
+ resolver; resources exist; name/tag/description limits; scopes well-formed.
Run: python3 check-manifest.py
Exit 0 only when all checks pass.
"""
import re
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent
manifest = yaml.safe_load((ROOT / "manifest.yml").read_text())

passed = 0
failures = []


def check(name, ok, detail=""):
    global passed
    if ok:
        passed += 1
        print(f"ok - {name}")
    else:
        failures.append(name)
        print(f"FAIL - {name} {detail}")


def src_exports(path):
    text = (ROOT / path).read_text()
    # export async function NAME / export function NAME / export const NAME
    return set(re.findall(r"export\s+(?:async\s+)?function\s+(\w+)", text)) | set(
        re.findall(r"export\s+const\s+(\w+)\s*=", text)
    )


modules = manifest.get("modules", {})
resources = {r["key"]: r["path"] for r in manifest.get("resources", [])}
functions = {f["key"]: f["handler"] for f in modules.get("function", [])}
actions = {a["key"]: a for a in modules.get("action", [])}

# --- rovo:agent ---
agents = modules.get("rovo:agent", [])
check("one rovo:agent", len(agents) == 1)
agent = agents[0] if agents else {}
check("agent name <= 30 chars", len(agent.get("name", "")) <= 30, agent.get("name", ""))
for akey in agent.get("actions", []):
    check(f"agent action {akey} declared", akey in actions)
    check(f"agent action {akey} has function", actions.get(akey, {}).get("function") in functions)
prompt_ref = str(agent.get("prompt", ""))
check("agent prompt resource exists", prompt_ref.startswith("resource:agent-prompt;") and (ROOT / "prompts" / "prompt.md").exists())

# --- action -> function -> handler export ---
for akey, a in actions.items():
    fn_key = a.get("function")
    check(f"action {akey} function declared", fn_key in functions)
    handler = functions.get(fn_key, "")
    if "." in handler:
        mod, fn = handler.rsplit(".", 1)
        src = ROOT / "src" / f"{mod}.js"
        check(f"action {akey} handler file exists", src.exists())
        if src.exists():
            check(f"action {akey} handler {fn} exported", fn in src_exports(f"src/{mod}.js"))
    check(f"action {akey} has actionVerb", a.get("actionVerb") in ("GET", "CREATE", "UPDATE", "DELETE", "TRIGGER"))
    check(f"action {akey} has description", bool(a.get("description", "").strip()))

# --- rovo:mcp ---
mcps = modules.get("rovo:mcp", [])
check("at most one rovo:mcp", len(mcps) <= 1)
for m in mcps:
    check("mcp name <= 30 chars", len(m.get("name", "")) <= 30, m.get("name", ""))
    for tool in m.get("tools", []):
        check(f"mcp tool {tool} is a declared action", tool in actions)

# --- UI modules ---
for mod_name in ("jira:issuePanel", "jira:projectPage"):
    for mod in modules.get(mod_name, []):
        res = mod.get("resource")
        check(f"{mod_name} resource {res} declared", res in resources)
        if res in resources:
            check(f"{mod_name} resource path exists", (ROOT / resources[res]).exists())
        check(f"{mod_name} render is native", mod.get("render") == "native")
        rfn = (mod.get("resolver") or {}).get("function")
        check(f"{mod_name} resolver function declared", rfn in functions)
        check(f"{mod_name} has title", bool(mod.get("title")))

# --- app.rovo metadata (enforced 2027-01-05 for rovo:mcp / rovo:skill) ---
rovo = (manifest.get("app") or {}).get("rovo") or {}
if mcps:
    check("app.rovo.tag <= 8 chars", len(str(rovo.get("tag", ""))) <= 8, str(rovo.get("tag", "")))
    check("app.rovo.description <= 100 chars", len(str(rovo.get("description", ""))) <= 100)
    kws = rovo.get("keywords", []) or []
    check("app.rovo.keywords combined <= 50 chars", sum(len(str(k)) for k in kws) <= 50)

# --- permissions / runtime ---
scopes = (manifest.get("permissions") or {}).get("scopes", [])
check("scopes non-empty", len(scopes) > 0)
for s in scopes:
    check(f"scope {s} well-formed", re.match(r"^(read|write|manage|delete):[a-z0-9:-]+$", s) is not None)
check("write:jira-work present (apply action needs it)", "write:jira-work" in scopes)
runtime = ((manifest.get("app") or {}).get("runtime") or {}).get("name", "")
check("runtime is a supported nodejs", runtime in ("nodejs22.x", "nodejs24.x"), runtime)
check("app.id is a placeholder (filled by forge register after login)",
      str((manifest.get("app") or {}).get("id", "")).endswith("/<your-app-id>"))

print(f"\n{passed} passed, {len(failures)} failed")
if failures:
    print("failures:", ", ".join(failures))
    sys.exit(1)
