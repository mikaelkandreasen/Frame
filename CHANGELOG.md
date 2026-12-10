# Changelog

## [0.2.1] - 2026-12-10

### Changed
- The GitHub Actions workflow now also runs on every push to `main` and publishes the image as `latest`.
  Pushing a `v*` tag still publishes the version tag as well.

## [0.2.0] - 2026-12-10

### Added
- Gallery (`/gallery`): all photos with filter (all / from phones / from Jottacloud), thumbnails, endless scroll,
  full-size viewer with arrow keys. Photos added from phones can be deleted there.
- Duplicate check on upload: a file with the same content as one already uploaded is skipped, and the page says
  how many were skipped. Deleting a photo makes it possible to add it again.
- "Delete all uploaded photos" (management page and gallery). The Jottacloud folder is never touched.
- Thumbnails are made once by the browser and cached on the server (`/data/thumbs`), so the gallery stays fast.

## [0.1.1] - 2026-12-10

### Added
- SAEM logos and fonts (from the SAEM start kit) bundled in `public/brand` and `public/fonts`.

## [0.1.0] - 2026-12-10

### Added
- Fullscreen slideshow at `/`: crossfade or slide, preloading of the next photo, whole photo on a blurred
  copy of itself (or fill / dark background), shuffle / newest / by name, optional clock and folder caption,
  black screen at night, wake lock, tap for controls, double-click or `F` for fullscreen, arrow keys.
- Photos from a read-only library folder (`LIBRARY_DIR`, normally a Jottacloud folder kept in sync by the
  `jotta-sync` rclone service) and from phones: uploads are shrunk to 2560 px in the browser first.
- Management page: library status, upload, slideshow settings, delete uploaded photos.
- Password login (`FRAME_PASSWORD`), the frame stays signed in for more than a year.
- SAEM design (same tokens as Photobooth), English and Danish UI.
- Docker image, compose file for Dockhand, GitHub Actions workflow that publishes the image on `v*` tags.
