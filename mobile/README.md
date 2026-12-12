# Runner mobile delivery

Only the Salmananb fork publishes these files. The workflow checks mobs3288/jm-knowledge-hub main at minutes 17 and 47 of each UTC hour, on changes to mobile tooling, and on manual dispatch. Scheduled jobs can be delayed. Re-enable the workflow after GitHub inactivity suspension if needed.

The build job uses JETRO_MOBILE_SUPABASE_URL and JETRO_MOBILE_SUPABASE_ANON_KEY repository variables. It runs upstream tests and build.py in a separate job from signing. The publish job reads JETRO_MOBILE_SIGNING_KEY (P-256 PKCS8 PEM), checks the package hash, signs the manifest and verifies it against public.pem. Do not commit the private key. Restrict write access to main and review changes to workflows and upstream code.

The mobile-live branch contains version.json, <sha256>.zip, bundle.zip and source.txt. The client verifies SHA256withECDSA on the exact decoded payload bytes, checks channel jetro-runner-v1, bridge 1, version, size, ZIP digest and signed byte ranges. ZIP entries use STORE. No arbitrary path is accepted. The client activates on next eligible cold start and keeps the latest confirmed bundle until a successful health signal. Only trusted web releases should be published.

For new web features edit the upstream web project. For mobile-only changes keep transform.mjs and the compiled jetro-mobile.js aligned with the WebView project. Run the workflow manually to retry a previously rejected version with a fresh version number. A new signing key or incompatible contract requires a new native binary. Do not merge the mobile-live branch into main.
