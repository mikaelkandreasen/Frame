# Changelog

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
