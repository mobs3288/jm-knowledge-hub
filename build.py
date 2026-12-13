"""Build the deployable Knowledge Hub site into dist/.

The learning content is not part of this repository or the generated HTML.
In production, it lives in Supabase `public.hub_state` and is only readable by
an approved, authenticated user through RLS.
In local mode (the default when running locally), the app connects to the local
development simulation server instead of production Supabase.

Source files live in src/:
    src/pages/       HTML apps
    src/components/  reusable HTML fragments
    src/css/         page-shell styles
    src/js/          page-shell scripts
    assets/          shared feature modules, fonts, images and vendor files

Usage:
    python build.py                     # local mode (default)
    python build.py --env local         # explicit local mode
    python build.py --env production    # production mode (requires SUPABASE_URL & SUPABASE_ANON_KEY)
"""
import argparse
import os
import sys
import urllib.parse

BASE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(BASE, "scripts"))

from site_build import build_site  # noqa: E402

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
        csp_connect = "'self' http://127.0.0.1:* ws://127.0.0.1:* http://localhost:* ws://localhost:* https://open.er-api.com"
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
    ws_origin = f"wss://{parsed.netloc}"
    csp_connect = f"'self' {origin} {ws_origin} https://api.github.com https://api.ipify.org https://open.er-api.com"
    return {"env": "production", "url": url.rstrip("/"), "key": key, "csp_connect": csp_connect}


def build(env_name=None):
    chosen = (env_name or os.environ.get("APP_ENV") or "local").strip().lower()
    try:
        cfg = resolve_config(chosen)
    except ValueError as exc:
        sys.exit(str(exc))

    dist = build_site(cfg)
    print(f"Built deployable site in {dist} (env={cfg['env']}).")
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
