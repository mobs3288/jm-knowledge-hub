"""Verify build-time and static environment isolation between local and production."""
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import build  # noqa: E402

passed = 0
failed = 0


def check(name, cond, detail=""):
    global passed, failed
    if cond:
        print(f"ok   {name}")
        passed += 1
    else:
        print(f"FAIL {name}" + (f": {detail}" if detail else ""))
        failed += 1


def expect_error(name, fn):
    try:
        fn()
        check(name, False, "expected ValueError, got success")
    except ValueError as exc:
        check(name, True, str(exc))


# 1. No hardcoded production URL or publishable key in source files
SOURCE_FILES = [
    os.path.join("src", "pages", "index.html"),
    os.path.join("src", "js", "app.js"),
    os.path.join("src", "pages", "admin.html"),
    os.path.join("src", "js", "admin.js"),
    os.path.join("src", "pages", "jh.html"),
    os.path.join("src", "js", "jh.js"),
    os.path.join("src", "pages", "capsule.html"),
    os.path.join("src", "js", "capsule.js"),
    os.path.join("src", "css", "capsule.css"),
    os.path.join("assets", "time-capsule.js"),
    os.path.join("assets", "time-capsule-admin.js"),
    os.path.join("src", "pages", "runner.html"),
    os.path.join("src", "js", "runner.js"),
    os.path.join("src", "pages", "runner-share.html"),
    os.path.join("src", "js", "runner-share-page.js"),
    os.path.join("assets", "runner", "runner-data.js"),
    os.path.join("assets", "runner", "runner-share-card.js"),
    os.path.join("assets", "runner", "runner-realtime.js"),
    os.path.join("assets", "runner", "tracking-contract.js"),
    os.path.join("assets", "runner", "native-provider.js"),
    "build.py",
    os.path.join("scripts", "site_build.py"),
    os.path.join("scripts", "local_server.mjs"),
    os.path.join("scripts", "local_capsules.mjs"),
    os.path.join("scripts", "local_fixtures.mjs"),
    os.path.join("scripts", "local_runner.mjs"),
    os.path.join("scripts", "runner_fixtures.mjs"),
]
FORBIDDEN_LITERALS = [
    "dqeldbwpvbujrpqnecws.supabase.co",
    "J6aSq9sZY0QHA70VVY9IgA_ZKMmENgi",
]
for rel in SOURCE_FILES:
    content = open(os.path.join(ROOT, rel), encoding="utf-8").read()
    for lit in FORBIDDEN_LITERALS:
        check(f"{rel} does not hardcode {lit[:16]}...", lit not in content)

# 2. resolve_config validation rules
local_cfg = build.resolve_config("local", {})
check("local default url is 127.0.0.1", "127.0.0.1" in local_cfg["url"])
check("local default key is local-dev", local_cfg["key"] == "local-dev-anon-key")
check("local csp has no supabase.co", "supabase.co" not in local_cfg["csp_connect"])
check("local csp has no ipify/github", "ipify" not in local_cfg["csp_connect"] and "github.com" not in local_cfg["csp_connect"])

expect_error(
    "local rejects production SUPABASE_URL in env",
    lambda: build.resolve_config("local", {"SUPABASE_URL": "https://prod.supabase.co"}),
)
expect_error(
    "local rejects supabase.co in LOCAL_SUPABASE_URL",
    lambda: build.resolve_config("local", {"LOCAL_SUPABASE_URL": "https://prod.supabase.co"}),
)
expect_error(
    "production fails loudly when SUPABASE_URL/ANON_KEY missing",
    lambda: build.resolve_config("production", {}),
)
expect_error(
    "production rejects localhost URL",
    lambda: build.resolve_config("production", {"SUPABASE_URL": "http://127.0.0.1:4173", "SUPABASE_ANON_KEY": "sb_pub_123"}),
)
expect_error(
    "production rejects local-dev key",
    lambda: build.resolve_config("production", {"SUPABASE_URL": "https://prod.supabase.co", "SUPABASE_ANON_KEY": "local-dev-anon-key"}),
)
expect_error(
    "production rejects non-HTTPS URL",
    lambda: build.resolve_config("production", {"SUPABASE_URL": "http://prod.supabase.co", "SUPABASE_ANON_KEY": "sb_pub_123"}),
)
expect_error(
    "production rejects service_role key",
    lambda: build.resolve_config("production", {"SUPABASE_URL": "https://prod.supabase.co", "SUPABASE_ANON_KEY": "eyJ_service_role_secret"}),
)

prod_cfg = build.resolve_config(
    "production",
    {"SUPABASE_URL": "https://example.supabase.co/", "SUPABASE_ANON_KEY": "sb_publishable_test_123"},
)
check("production accepts valid https supabase config", prod_cfg["env"] == "production" and prod_cfg["url"] == "https://example.supabase.co")
check("production csp includes exact supabase origin", "https://example.supabase.co" in prod_cfg["csp_connect"])

# 3. Running `python build.py` with clean env defaults to local and emits isolated artifacts
clean_env = {k: v for k, v in os.environ.items() if k not in ("APP_ENV", "SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY")}
proc = subprocess.run([sys.executable, "build.py"], cwd=ROOT, env=clean_env, capture_output=True, text=True)
check("default `python build.py` exits 0 without prod credentials", proc.returncode == 0, proc.stderr)

env_js = open(os.path.join(ROOT, "dist", "env-config.js"), encoding="utf-8").read()
m = re.search(r"window\.__JM_ENV__\s*=\s*(\{.*?\});", env_js, re.S)
check("env-config.js contains __JM_ENV__", bool(m))
if m:
    parsed = json.loads(m.group(1))
    check("env-config.js env is local", parsed.get("env") == "local")
    check("env-config.js supabaseUrl is local", "127.0.0.1" in parsed.get("supabaseUrl", ""))
    check("env-config.js does not contain supabase.co", "supabase.co" not in env_js)

index_html = open(os.path.join(ROOT, "dist", "index.html"), encoding="utf-8").read()
check("index.html built in local mode", '"env": "local"' in index_html)
check("index.html contains no supabase.co URL", not re.search(r"https?://[a-z0-9-]+\.supabase\.co", index_html, re.I))
check("index.html contains envBadge", 'id="envBadge"' in index_html)

print(f"\nEnvironment isolation check: {passed} passed, {failed} failed.")
sys.exit(1 if failed else 0)
