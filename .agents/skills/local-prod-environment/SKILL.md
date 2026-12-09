---
name: local-prod-environment
description: Permanent rules for maintaining strict LOCAL vs PRODUCTION environment isolation in kejasamargaan-apps.
---

# Local vs Production Environment Isolation Rules

These rules are **mandatory** for all future development, testing, and deployment work in `kejasamargaan-apps`.

## 1. Core Principle

- **`local` is the default** when running or building locally (`python build.py` or `node scripts/local_server.mjs`).
- **`production` is explicit** (`python build.py --env production` or `APP_ENV=production`) and is only used for production builds/deployments (`.github/workflows/pages.yml`).
- **Never** connect local development, local tests, or local builds to the production Supabase project (`*.supabase.co`).

## 2. Configuration & Hardcoding Rules

- **Never hardcode** production Supabase URLs (`https://*.supabase.co`) or publishable/anon keys in `app.js`, `admin.js`, `admin.html`, `jh.html`, `template.html`, or `build.py`.
- **Never commit** `.env`, `env-config.js`, `index.html`, or `.local-db.json` (all are in `.gitignore`).
- **Never expose** `SUPABASE_SERVICE_ROLE_KEY` in any frontend file, `build.py` output, or `env-config.js`.
- All frontend apps (`index.html`, `jh.html`, `admin.html`) must read their backend URL and key from the generated environment config (`meta.supabase` in `index.html` and `window.__JM_ENV__` in `env-config.js`).

## 3. Adding or Modifying Backend Integrations

Whenever you add a new Supabase table query, Auth call, RPC, Storage call, Edge Function, or external API call:

1. Route it through the environment-configured base URL (`sbBase()` / `ENV_CFG.supabaseUrl`), never a hardcoded URL.
2. Add the corresponding handler and role/status RLS simulation to `scripts/local_server.mjs` and fixtures in `scripts/local_fixtures.mjs`.
3. Guard any third-party network calls (like `api.ipify.org` or `api.github.com`) with `if (appEnv() === "local") ...` so local mode remains 100% offline-capable and isolated.
4. Update `tests/local-server-check.mjs` and `tests/env-isolation-check.py` to cover the new integration point.

## 4. Verification Before Finishing Any Change

Always run:

```powershell
python tests/env-isolation-check.py
node tests/local-server-check.mjs
node tests/xss-check.js
python tests/publish-materi-check.py
```

And ensure `git status` does not include generated secrets or local DB files (`.env`, `env-config.js`, `index.html`, `.local-db.json`).
