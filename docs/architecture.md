# Architecture

- `src/server.js`: HTTP server, routes, sessions (server side), roles owner/admin/family/viewer, audit log.
- `src/db.js`: SQLite via `node:sqlite`, numbered migrations (each preceded by a database copy).
- `src/places.js`: reverse geocoding (OpenStreetMap Nominatim, opt-in, cached). `src/thumbs.js`: scaled copies (ImageMagick) for the collage.
- `src/dates.js`: EXIF date and GPS cache. `src/settings.js`: settings and defaults.
- `public/`: pages, `assets/` (frame.js, collage.js, exif.js, ...), `i18n/` (en, da), `fonts/`.
- Photos come from `uploads` (in `/data`) and from the read-only library `/photos`, filled by the sync service (rclone) from the cloud.
- Data: volume `frame-data` (database, uploads, scaled copies), `frame-rclone-config` (cloud logins), `frame-library`.
