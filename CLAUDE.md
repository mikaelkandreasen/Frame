# Notes for Claude (and other agents)

SAEM Frame: self-hosted photo frame. Zero-npm Node app (`node:http`, `node:sqlite`), vanilla JS front end. Language of code, docs and
changelog is English; the owner (Mikael) is Danish and is answered in Danish.

## Delivery rules (the owner's, always)
1. Deliver a **complete zip including `.git`**, built with `scripts/package.sh <outdir>`. Never `git archive`, never a zip without `.git`.
2. The zip is **standalone**: one folder `Frame`, opened directly in GitHub Desktop (File > Add local repository > Push origin).
3. The **version is in the file name** (`frame-vX.Y.Z.zip`). `VERSION` and `package.json` must match (the workflow checks it).
4. The owner cannot use command-line git. Only describe GitHub Desktop and GitHub.com steps.
5. `origin` is `https://github.com/mikaelkandreasen/Frame.git`, branch `main`.
6. Commit messages end with the trailer lines the session gives (Co-Authored-By and Claude-Session).
7. Say plainly what was not tested (GitHub Actions, Docker build, Dockhand, Cloudflare, real tablet).

## Release steps
1. Change code, update `CHANGELOG.md` (new `## [X.Y.Z] - date` entry) and `README.md`.
2. `npm test` (about 11 s) and `python3 <saem-design>/scripts/check_brand.py public`.
3. Commit, then `scripts/release.sh X.Y.Z` (sets VERSION and package.json, commits, tags).
4. `scripts/package.sh /home/claude/out` builds and verifies the zip.
5. GitHub Actions (`release.yml`) tests, builds `ghcr.io/mikaelkandreasen/frame`, tags and creates the GitHub Release by itself; then Redeploy in Dockhand.

## Rules for the code
- Database changes are numbered migrations in `src/db.js`, each preceded by a `frame.db.before-vN` copy. No data may be lost on upgrade.
- The app never changes files in the cloud or library folders (read-only `/photos`).
- en and da language files must have the same keys; a test checks that used keys exist.
- SAEM design (skills `saem-design`, `saem-admin`): tokens, no shadows or gradients on surfaces, 2px corners, light and dark.
- Calendar feed URLs and the rclone config volume are secrets.
