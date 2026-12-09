"""Build the public Knowledge Hub shell and environment configuration.

The learning content is not part of this repository or the generated HTML.
In production, it lives in Supabase `public.hub_state` and is only readable by
an approved, authenticated user through RLS.
In local mode (the default when running locally), the app connects to the local
development simulation server instead of production Supabase.

Usage:
    python build.py                     # local mode (default)
    python build.py --env local         # explicit local mode
    python build.py --env production    # production mode (requires SUPABASE_URL & SUPABASE_ANON_KEY)
"""
import argparse
import base64
import datetime
import json
import os
import sys
import urllib.parse

BASE = os.path.dirname(os.path.abspath(__file__))
VALID_ENVS = ("local", "production")
DEFAULT_LOCAL_URL = "http://127.0.0.1:4173"
DEFAULT_LOCAL_KEY = "local-dev-anon-key"


def is_local_url(url):
    parsed = urllib.parse.urlparse(url)
    host = (parsed.hostname or "").lower()
    return parsed.scheme in ("http", "https") and host in ("127.0.0.1", "localhost", "::1")


def resolve_config(env_name, environ=None):
    env = os.environ if environ is None else environ
    if env_name not in VALID_ENVS:
        raise ValueError(f"Environment tidak valid: {env_name!r}. Pilih 'local' atau 'production'.")

    if env_name == "local":
        prod_url = env.get("SUPABASE_URL", "").strip()
        if prod_url and not is_local_url(prod_url):
            raise ValueError(
                "SUPABASE_URL produksi terdeteksi saat build mode 'local'. "
                "Mode local tidak boleh menggunakan URL produksi. "
                "Unset SUPABASE_URL atau jalankan dengan --env production."
            )
        url = env.get("LOCAL_SUPABASE_URL", DEFAULT_LOCAL_URL).strip() or DEFAULT_LOCAL_URL
        key = env.get("LOCAL_SUPABASE_KEY", DEFAULT_LOCAL_KEY).strip() or DEFAULT_LOCAL_KEY
        if not is_local_url(url) or "supabase.co" in url.lower():
            raise ValueError(f"LOCAL_SUPABASE_URL harus menunjuk ke host lokal, bukan: {url!r}")
        csp_connect = "'self' http://127.0.0.1:* http://localhost:*"
        return {"env": "local", "url": url.rstrip("/"), "key": key, "csp_connect": csp_connect}

    # production
    url = env.get("SUPABASE_URL", "").strip()
    key = env.get("SUPABASE_ANON_KEY", "").strip()
    if not url or not key:
        raise ValueError(
            "SUPABASE_URL dan SUPABASE_ANON_KEY wajib diisi untuk build production. "
            "Build dibatalkan."
        )
    if is_local_url(url) or "local-dev" in key.lower():
        raise ValueError("Konfigurasi local/mock tidak boleh dipakai pada build production.")
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != "https" or not parsed.netloc:
        raise ValueError(f"SUPABASE_URL production harus HTTPS yang valid, bukan: {url!r}")
    service_key = env.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if (service_key and key == service_key) or "service_role" in key.lower():
        raise ValueError("SUPABASE_SERVICE_ROLE_KEY tidak boleh dimasukkan ke build frontend!")
    origin = f"{parsed.scheme}://{parsed.netloc}"
    csp_connect = f"'self' {origin} https://api.github.com https://api.ipify.org"
    return {"env": "production", "url": url.rstrip("/"), "key": key, "csp_connect": csp_connect}


def build(env_name=None):
    chosen = (env_name or os.environ.get("APP_ENV") or "local").strip().lower()
    try:
        cfg = resolve_config(chosen)
    except ValueError as exc:
        sys.exit(str(exc))

    meta = {
        "title": "Jetro Knowledge Hub",
        "subtitle": "Jetro Learning Knowledge Platform",
        "version": "2.0.0",
        "env": cfg["env"],
        "builtAt": datetime.datetime.now().isoformat(),
        "description": (
            "Knowledge hub lokal (simulasi terisolasi)."
            if cfg["env"] == "local"
            else "Knowledge hub internal. Konten dimuat dari Supabase setelah login."
        ),
        "sourceCount": 0,
        "supabase": {"url": cfg["url"], "key": cfg["key"]},
    }
    shell = {
        "meta": meta,
        "categories": [],
        "sessions": [],
        "paths": [],
        "glossary": [],
        "cheatsheets": [],
        "sources": [],
    }

    logo_path = os.path.join(BASE, "assets", "logo.png")
    with open(logo_path, "rb") as f:
        logo64 = base64.b64encode(f.read()).decode()

    with open(os.path.join(BASE, "template.html"), encoding="utf-8") as f:
        template = f.read()
    with open(os.path.join(BASE, "app.css"), encoding="utf-8") as f:
        css = f.read()
    with open(os.path.join(BASE, "app.js"), encoding="utf-8") as f:
        js = f.read()

    html = (
        template.replace("__CSP_CONNECT__", cfg["csp_connect"])
        .replace("__CSS__", css)
        .replace("__JS__", js)
        .replace("__LOGO__", "data:image/png;base64," + logo64)
        .replace("__DATA__", json.dumps(shell, ensure_ascii=False))
    )
    with open(os.path.join(BASE, "index.html"), "w", encoding="utf-8") as handle:
        handle.write(html)

    env_payload = {
        "env": cfg["env"],
        "supabaseUrl": cfg["url"],
        "supabaseKey": cfg["key"],
    }
    env_js = (
        "// Generated by build.py — do not edit or commit.\n"
        f"window.__JM_ENV__ = {json.dumps(env_payload, ensure_ascii=False)};\n"
    )
    with open(os.path.join(BASE, "env-config.js"), "w", encoding="utf-8") as handle:
        handle.write(env_js)

    print(f"Built index.html and env-config.js (env={cfg['env']}).")
    print("Backend:", cfg["url"])
    if cfg["env"] == "local":
        print("Mode: LOCAL isolated simulation (no production credentials or requests).")
    else:
        print("Mode: PRODUCTION (content fetched from Supabase after login).")


def main():
    parser = argparse.ArgumentParser(description="Build Jetro Knowledge Hub shell.")
    parser.add_argument(
        "--env",
        choices=VALID_ENVS,
        default=None,
        help="Target environment: 'local' (default) or 'production'.",
    )
    args = parser.parse_args()
    build(args.env)


if __name__ == "__main__":
    main()
