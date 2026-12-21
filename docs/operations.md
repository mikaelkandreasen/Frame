# Operations

- Deploy: Dockhand stack from Git (repo `Frame.git`, branch `main`, file `docker-compose.yml`). Push, wait for green Actions, Redeploy.
- Image: `ghcr.io/mikaelkandreasen/frame` with tags `X.Y.Z`, `sha-...`, `latest`. Rebuilt every Monday for security fixes.
- Health: `GET /healthz` returns `{ok, version}`.
- Environment (Dockhand): `FRAME_PASSWORD` (first start only), `FRAME_OWNER`, `TRUST_PROXY`, `ALLOWED_ORIGINS`, `SYNC_SOURCES`, see README.
- Upgrades keep photos, settings and volumes; the database is copied to `frame.db.before-vN` before each migration.
