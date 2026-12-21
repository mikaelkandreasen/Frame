# Changelog

## [0.15.2] - 2026-12-21

### Changed
- **Photo captions are set in SAEM Hand**, on one line only (cut off with an ellipsis if too long) and small, as a quiet reminder of where
  the photo was taken.
- **New setting "Caption: show on a dark label"** (off by default): the caption is plain text, or sits on a dark label. Applies to the
  single-photo caption and to the collage tiles.

### Repository
- Complete repository layout: `VERSION`, `BACKLOG.md`, `CLAUDE.md`, `docs/`, `.gitattributes`, `scripts/package.sh` (builds the complete zip
  with `.git`), `scripts/release.sh`, `scripts/check-docker.py`.
- The workflow is now `release.yml`: it runs on every push to `main`, tests, builds the image (tags `X.Y.Z`, `sha-...`, `latest`) and creates
  the tag and GitHub Release itself, so it no longer depends on GitHub Desktop pushing tags. Weekly rebuild kept.

## [0.15.0] - 2026-12-21

### Added
- **A caption on every photo in the collage.** Each tile shows its own "Place · date" (your typed caption, else the GPS place, else the
  folder name) on a small dark label in the bottom left corner, at least 11 px and up to two lines, so it can be read on a small frame too.
  It fades in and out with the photo. The single caption at the bottom is used when one photo is shown at a time.

### Fixed
- **A caption typed in by hand (and place names found later) did not appear on the frame** until the page was reloaded: the frame
  compared its photo list without the captions. It now notices changes at the next refresh (once a minute) and updates what is on screen.

## [0.14.1] - 2026-12-21

### Changed
- **Collage: the whole photo, centred in its tile.** Photos are no longer cropped in the collage; each one sits in the middle of its
  tile, with empty space at the sides or above and below if the shape differs. This replaces the top-anchored crop for collage tiles
  (single photos with the "fill" fit are still anchored at the top). The collage asks for slightly smaller copies as nothing is cropped.

## [0.14.0] - 2026-12-21

### Added
- **Caption list** (`/captions`): all photos with city, country and year in one editable list. Sort by date added, date taken or folder
  and name; hide photos that have a typed caption or a GPS place; limit to one folder. Copy a row into the next with **↓** or Ctrl+D,
  tick rows (shift+click for a range) and apply one text to all of them, and save all changes in one go. Grey values are what Frame found
  in the photo and are saved only if you change them.
- `/api/photos` has `added`: the upload time of a phone photo, the file's modified date of a synced photo.

## [0.13.0] - 2026-12-21

### Changed
- **The caption form is filled in from the photo.** When a photo has no typed caption, *Caption* in the gallery starts with the city and
  country found from its GPS position and the year it was taken, so you only correct what is wrong. A note says where the values come
  from, or why there are none (no GPS position; no place name yet because "show where the photo was taken" is off).
- Place names are kept as city and country (migration 9). Names looked up before are shown as before and looked up once more in the
  background. `/api/photos` now says that a photo has a GPS position (`gps`), never the position itself.

## [0.12.0] - 2026-12-21

### Added
- **Typed caption: city, country and year.** Open a photo in the gallery and press *Caption* to add where and when it was taken, for one
  photo or for all photos in the same folder. The frame shows "City, Country · Year" instead of the GPS place or the folder name.
  Stored in the database (migration 8), the photo files are never changed. Allowed for owner, admin and family; removed with the photo.

## [0.11.0] - 2026-12-21

### Added
- **Collage photos are scaled to the size they are shown in.** The frame asks for each photo at the size of its tile (`/photo/<id>?w=`),
  and the server sends a scaled JPEG, typically 200 to 500 KB instead of 3 to 8 MB. A copy is made once per photo and size
  (sizes are rounded up to 400, 640, 960, 1440, 2160 or 3200 pixels on the long side), kept in `DATA_DIR/thumbs` and removed after
  90 days without use. Photos that are small already, larger than the biggest size, or where scaling fails are sent as they are.
  A single photo (not collage) is still sent in full size. The photo folders are never touched.
- The Docker image now includes ImageMagick (`imagemagick`, `imagemagick-jpeg`, `imagemagick-webp`). `IMAGE_RESIZER=none` turns scaling off.

## [0.10.0] - 2026-12-19

### Added
- **Caption with the place and the date.** The frame can show where a photo was taken ("Tory Island, Ireland · 2026"), read
  from the GPS position in the photo, with the date as year, month or day. Photos without a position show the folder name.
  The collage shows the caption of the selected photo.
- Off by default, switch it on in the slideshow settings. It sends each position, rounded to about 1 km, once to
  OpenStreetMap's Nominatim to get the name, and keeps the name; `GEOCODER_URL` points it at another server or switches
  lookups off. Place names follow the language of the screen (Danish or English).
- Photos added from phones by a signed-in user keep their position in the database for the caption (the file is still stripped
  of GPS data). Photos from guest links keep none.

### Changed
- The caption is sentence case in the light stone colour, a little larger, so it reads over any photo.
- Migration 7 (a copy of the database is made first). Existing photos are read again once in the background to find their positions.

## [0.9.4] - 2026-12-19

### Changed
- **Photos are anchored at the top.** When a photo is cropped to fill its space (collage tiles, the "fill" fit, thumbnails in the
  admin), the crop now takes from the bottom instead of the middle, so heads and faces stay in view, also on small screens.
  The "fit whole photo" setting is unchanged.

## [0.9.3] - 2026-12-17

### Security
- Docker image moved from `node:22-alpine` to `node:24-alpine` (Node 22 is in maintenance and ends 30 April 2027); the tests pass on Node 24.
- The image is rebuilt every Monday so it picks up the newest Node and Alpine security fixes.

## [0.9.2] - 2026-12-16

### Changed
- **Brought in line with the SAEM design guide.** Light, dark and system mode (button in the header, remembered in the
  browser) with the guide's semantic colours; dark mode is navy, never black. Primary buttons are navy on light and gold on dark.
  Focus ring is 3 px gold. No shadows or gradients in the interface, no emoji: the rotate and reaction buttons are line icons.
  The calendar colours, warning and success colours now come from the palette. On the frame screen itself the photo blur and the
  text shadow on the clock remain, they keep the text readable over photos.
- `LICENSE` (MIT for the code) and `LICENSE-DESIGN.md` (the SAEM design is proprietary), copyright line in the stylesheet,
  licence label in the Docker image.

## [0.9.1] - 2026-12-14

### Added
- **Collage in the slideshow settings.** *Settings > Display* chooses one photo at a time or a collage (and which photos are
  put together: same day, same folder, random) for all frames. A frame account follows these settings by default; under
  *Users > Photos > Display* it can still choose its own (*One photo at a time* or *Collage*). Existing accounts that
  had a choice of their own keep it; the others follow the slideshow settings (which start as one photo at a time, so
  nothing changes until you choose).

## [0.8.3] - 2026-12-14

### Changed
- **Management page with a side menu.** `/admin` now shows one category at a time: Overview, Photos, Slideshow and sources,
  Users and access, Account and activity. The menu button (top left, stays in view while scrolling) opens a menu that slides
  over the page; pick a category and the menu closes. Esc or a click outside closes it. The category is in the address
  (`/admin#users`), so it can be bookmarked. Roles only see the categories they may use.

### Fixed
- A stray "null" under the guest link form.

## [0.8.2] - 2026-12-14

### Added
- *Show password* checkbox on the sign-in page, to see typing mistakes.

## [0.8.1] - 2026-12-11

### Fixed
- The Docker build failed with `"/scripts": not found` because `scripts` was listed in `.dockerignore`, but the image
  needs `scripts/sync.sh` (cloud sync). `scripts` is no longer ignored.

## [0.8.0] - 2026-12-11

### Added
- **Collage mode per frame account.** *Users > Photos > Display*: one photo at a time (default, unchanged) or a collage of
  2 to 6 photos from the same day, the same folder or random ones. Layouts are chosen from the orientation of the photos and
  the screen (portrait photos side by side, one large + two small, 2x2, 2x3; a portrait screen stacks them). One photo is
  replaced at a time with a fade, then a new collage appears. Database migration 5 adds `users.view` (the existing database
  is copied to `frame.db.before-v5` first). `GET /api/photos?frame=1` returns the account's `view`.
- **More photo sources: Google Drive, Dropbox, iCloud Drive** (and any other rclone remote) next to Jottacloud. The sync
  service (service name `jotta-sync` kept) now runs from the Frame image with `scripts/sync.sh`; `SYNC_SOURCES=Name=remote:path,...`
  copies every source into its own top-level folder, which can be selected per frame. A source that suddenly lists no files
  never empties the local copy. The management page shows the state of every source. `scripts/rclone-config.sh` opens the
  rclone login dialog. Old setups with `JOTTA_PATH` keep working while `SYNC_SOURCES` is empty.

### Notes
- iCloud Drive support in rclone is experimental and needs a recent rclone; the iCloud Photos library and Google Photos
  cannot be read by third-party tools.
- Upgrade: no photos, settings or volumes are removed. The `frame-rclone-config` volume holds the cloud logins (OAuth tokens).

## [0.7.0] - 2026-12-11

### Added
- **HEIC / HEIF (iPhone photos).** The server converts them to JPEG with an external tool: `heif-convert` (installed in the
  Docker image from the Alpine package `libheif-tools`), else ImageMagick (`magick` / `convert`), or the program named in
  `HEIC_CONVERTER` (called as `tool input output.jpg`). HEIC photos in the Jottacloud folder are shown, converted once in the
  background and cached in `/data/heic` (the originals are never touched). HEIC photos added from phones or guest links are
  converted when they arrive and stored as JPEG. The date taken is read from the converted JPEG. Without a converter, HEIC files
  in the library are not listed (they would only show errors) and uploads are refused with a clear message. The management
  page says which converter is in use.
- **Calendar on the frame.** Swipe up on the picture (or press the calendar button, or the C key) to open a month view with
  week numbers and the day's events plus the next 7 days. Swipe down on the top edge, press x or Escape to go back; it also
  closes after 2 minutes, and the slideshow waits while it is open. Calendars are iCalendar addresses (Google Calendar's
  secret iCal address, a shared iCloud calendar, any `.ics`/`webcal://` address) added in the management page under
  *Settings*; the server reads them (cached 10 minutes) and understands time zones, all-day events, daily/weekly/monthly/yearly
  repeats, exceptions, moved and cancelled occurrences. The addresses are only visible to admins and are not written to the
  activity log.

## [0.6.0] - 2026-12-11

### Added
- **Several frames with their own photos.** Each frame account (role *Frame screen*) can be limited to chosen top-level
  Jottacloud folders and/or the photos added from phones (*Users > Photos*). Default is all photos. The slideshow
  asks the server for its own selection; the gallery and management pages still show everything. An empty selection
  shows an empty frame. It is a selection, not access control: any signed-in account can still open any photo by its address.
- Database migration 4 (adds the selection to users). Nothing is lost on upgrade.

### Fixed
- Nested lists of buttons in the management page were printed as text instead of buttons.

## [0.5.0] - 2026-12-11

### Added
- **Possible duplicates between phone and Jottacloud.** Phone photos are shrunk and re-encoded, so their bytes never equal
  the original. Instead, a phone photo is matched to a Jottacloud photo taken in the same second (EXIF date). The
  management page lists the matches and can delete the phone copies (the Jottacloud folder is never touched). New setting
  to hide such phone copies on the frame without deleting them. Photos shot in a burst can match by mistake, so it only
  suggests; hiding is off by default.

## [0.4.0] - 2026-12-11

### Added
- **Guest links with approval inbox.** Under *Guest links* an admin creates a link (name, valid 1-30 days, max photos) and
  gets the link plus a **QR code** to hand out. Guests need no account: they open the link, pick photos and send. The photos
  are shrunk and stripped of metadata in their browser, and wait in an **Inbox** until an admin approves or rejects them
  (one by one or all at once). Nothing reaches the frame before approval. The server stores only a hash of the link, so it can
  be shown only once; links can be disabled at any time. Limits: per link, per IP, and for the inbox as a whole (300 photos / 1.5 GB);
  wrong guesses of a link are throttled. Duplicates of photos already on the frame or in the inbox are skipped.
- **Favourites.** Family and admins star photos in the gallery. New setting: treat all alike, show favourites three times
  as often (shuffle), or only favourites.
- QR code generator without dependencies (`public/assets/qr.js`), checked against an independent QR reader.

### Changed
- Database migrations 2 and 3 (copy of `frame.db` is made first). Nothing is lost on upgrade.
- Photo preparation (shrink, strip metadata, date taken) moved to a shared helper used by the admin page and the guest page.

## [0.3.0] - 2026-12-11

### Added
- Accounts with roles (`owner`, `admin`, `family`, `viewer`) instead of one shared password. The first owner is created
  from `FRAME_PASSWORD` on first start. User management, password change and reset, disable/enable accounts.
- Devices: list of signed-in sessions with sign-out; sessions are stored server-side (revocable), tokens only as hash.
- Activity log (logins, failed logins, uploads, deletes, settings, user changes).
- Login throttling stored in the database (survives restarts), per address and per name.
- CSRF protection: `Origin` / `Sec-Fetch-Site` checked on every change.
- `TRUST_PROXY`, `ALLOWED_ORIGINS`, `FRAME_BIND` options for Cloudflare Tunnel / reverse proxy.
- Date taken (EXIF) is used for ordering and captions, and kept when photos are uploaded from phones.
- Setting "On this day": photos from today's date in earlier years are shown first.
- Management dashboard: sync status from the Jottacloud service, disk space, sizes, photos per folder.
- Orphaned thumbnails are cleaned up daily and on "Rescan".
- Backup and restore scripts (`scripts/`), untested against a live host.
- SQLite database (`frame.db`) with numbered migrations, a backup copy is made before a migration.

### Changed
- Uploads from phones always go through the browser's re-encoding, which removes GPS and other metadata.
- Passwords are hashed with scrypt. `FRAME_PASSWORD` is optional after the first start.
- Upgrading from 0.2.x: everyone signs in again once (user name `owner` + the old password); photos, uploads, settings
  and the duplicate index are kept. Create a `viewer` account for each frame.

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
