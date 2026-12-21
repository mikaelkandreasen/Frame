# SAEM Frame

A fullscreen photo frame in the browser, like a Frameo. It shows a slideshow of photos from

- a **Jottacloud folder**, copied to the server automatically (nothing to upload by hand), and
- **your phone**, through the management page (photos are shrunk to 2560 px in the browser first, so it takes seconds).

Built like Photobooth: plain Node.js with no npm dependencies, Docker image, deployed with Dockhand from GitHub,
SAEM design (navy, gold, SAEM Hand / SAEM Normal), English and Danish UI.

## Set it up (about 15 minutes)

1. **Brand files.** The SAEM logos and fonts from the start kit are already in `public/brand` and `public/fonts`.
2. **GitHub.** Put the files in your local `Frame` folder, commit, and push with GitHub Desktop
   (repo `mikaelkandreasen/Frame`). Every push to `main` (and every `v*` tag) makes GitHub Actions build the image
   `ghcr.io/mikaelkandreasen/frame` (takes about 2 minutes). Compose also contains a `build:` section, the same
   as Photobooth, so Dockhand can build it itself if the image is not there.
3. **Dockhand.** Add a stack from Git: repo `Frame`, branch `main`, compose file `docker-compose.yml`.
   Set `FRAME_PASSWORD` (and optionally `FRAME_OWNER`, default `owner`) and deploy. On the **first start only**, this
   creates the first account, the owner. Open `http://<server>:3070` and sign in with user name + password. After
   that, `FRAME_PASSWORD` is ignored: users and passwords are managed in the app. Without `FRAME_PASSWORD` a
   password is generated and written to the log and to `initial-password.txt` in the data volume.
   The health check is `/healthz`.
4. **Photo sources (cloud folders).** Frame shows the photos that the `jotta-sync` service copies to the server, one
   folder per source. It works with everything rclone can read: **Jottacloud, Google Drive, Dropbox, iCloud Drive**, OneDrive,
   a NAS and more. Nothing in the cloud is ever changed (one-way copy), and a source that suddenly looks empty is not synced,
   so a wrong path or an expired login cannot wipe the local copy. Do this once per source, in a shell on the server:
   1. Create the login (an rclone "remote"): `docker run --rm -it -v frame-rclone-config:/config/rclone rclone/rclone config`
      (or `scripts/rclone-config.sh`), choose *New remote*, give it a short name, and follow the provider's steps below.
   2. Look inside it to find the folder: `docker run --rm -v frame-rclone-config:/config/rclone rclone/rclone lsd <remote>:`
      (add a folder name to the command to look deeper).
   3. In the stack environment set `SYNC_SOURCES` to a comma separated list of `Name=remote:path` and redeploy, for example
      `Jottacloud=jotta:Archive/Billeder,Drive=gdrive:Familiebilleder,Dropbox=dropbox:Camera Uploads`.
      Each source is copied to its own folder (`Jottacloud`, `Drive`, `Dropbox`) every `SYNC_MINUTES` (default 15), and each
      one can be chosen per frame under *Users > Photos*. The management page shows the state of every source.
      (Old setups with `JOTTA_PATH` keep working: it is used only while `SYNC_SOURCES` is empty.)

   | Provider | rclone type | Login | Notes |
   |---|---|---|---|
   | Jottacloud | `jottacloud` | In Jottacloud: Settings, Security, *Personal login token*; choose *standard* authentication and paste it | Turn on photo backup in the Jottacloud app and point the source at the backup folder |
   | Google Drive | `drive` | Scope `drive.readonly`. Answer *no* to "use web browser" on the server, then run the `rclone authorize "drive" "..."` command it prints on a computer with a browser and paste the result back | Only files in Drive. **Google Photos cannot be used:** since 2025 Google only lets apps read photos they uploaded themselves. Put the photos in a Drive folder (or a shared album exported there) |
   | Dropbox | `dropbox` | Same browser step as Google Drive (`rclone authorize "dropbox"`) | The Dropbox app's *Camera Uploads* folder works well: `Dropbox=dropbox:Camera Uploads` |
   | iCloud Drive | `iclouddrive` | Apple ID, password and the 2FA code | **Experimental.** Needs a recent rclone (`rclone version` in the image, 1.69 or newer). Only the *iCloud Drive* folders are readable, **not the iCloud Photos library**. *Advanced Data Protection* must be off. Apple's login expires every few weeks, then repeat the login step. Copy photos into an iCloud Drive folder from the Files/Photos app |
   | Other | `rclone config` lists them all | | `rclone lsd` works the same way |

   Adding a source, step by step: `rclone config` > `n` > name `gdrive` > type `drive` > client id/secret empty >
   scope `2` (read only) > leave the rest empty > "Use web browser": `n` > on a computer run the printed
   `rclone authorize "drive" "..."` command, sign in, paste the token > finish. Then `lsd gdrive:` and set `SYNC_SOURCES`.
   Logins and tokens are stored in the `frame-rclone-config` volume (included in `scripts/backup.sh`).
5. **Internet access (optional).** Add a hostname in your Cloudflare tunnel, for example `frame.saem.dk`,
   pointing at `http://<server>:3070`. The cookie is marked `Secure` when the tunnel sends `X-Forwarded-Proto: https`.
   **Also set `TRUST_PROXY=true`** in the stack so login throttling and the activity log see the real visitor IP
   (from `CF-Connecting-IP`) and not the tunnel's. If the browser reports "bad origin" after that, add the host name
   to `ALLOWED_ORIGINS` (for example `frame.saem.dk`). Only turn `TRUST_PROXY` on when everything reaches Frame through
   the proxy: with it on, anyone who can reach the port directly could fake their IP. Set `FRAME_BIND=127.0.0.1`
   if cloudflared runs on the same host as Frame; when it runs on another host (nuc14 to nuc10), keep the default and
   close the port to everything except that host in your firewall.
6. **The frame.** Open the address in any browser on a tablet or an old PC, sign in, then double-click
   (or tap the fullscreen button that shows when you touch the screen). The screen stays on while the page is open
   (Wake Lock, needs https or localhost). The device stays signed in for more than a year.

## Using it

- **Roles.** `owner` can do everything, including managing admins. `admin` manages photos, settings, family and
  frame accounts. `family` can add photos and delete their own. `viewer` can only see the slideshow, use it for
  each frame/tablet (long session, no access to management). Create accounts under *Users* on `/admin`.
  **Upgrading from v0.2.x:** everybody must sign in once more (the old shared password is now the owner's password,
  user name `owner`). Create a `viewer` account for each frame and sign the tablet in with it.
- **Guest links.** `/admin` > *Guest links*: name the link (e.g. "Birthday"), choose days and max photos, press
  *Create link*. You get a link and a QR code, shown only once. Guests open it on their phone, pick photos and send.
  Their photos land in the **Inbox** on `/admin` and appear on the frame only after you press *Approve*. A link can be
  disabled at any time. **Behind Cloudflare Access** the paths `/g/*` and `/api/guest/*` must be reachable without login:
  add an Access application (or policy) with action *Bypass* for `frame.example.com/g/*` and `frame.example.com/api/guest/*`.
  Everything else stays behind Access and the Frame login.
- **One selection per frame.** Create a *Frame screen* account for each screen. In *Users*, press *Photos* on that account
  and choose which Jottacloud folders (top level) and/or phone photos it shows. Slideshow settings, favourites and the
  night mode are shared by all frames. Folders are the sources from step 4 (`Jottacloud`, `Drive`, `Dropbox` ...) and the
  folders inside them.
- **Collage.** Choose it for all frames under *Settings > Display* (*One photo at a time* or *Collage*, several photos at once). A frame
  account follows that by default; in the *Photos* panel of the account its *Display* can be set to its own choice. The collage is made of photos from the **same day**, the **same folder** or **random**
  ones; a day or folder with only one photo is topped up with the next photos. The layout (two or three side by side, one
  large and two small, 2x2, 2x3 ...) is chosen from the orientation of the photos and the screen, so portrait photos stand
  upright next to each other, each one whole and centred in its tile, with its own caption in the corner of the tile. Every *seconds per photo* one photo is replaced
  (with a fade), after all have changed once a new collage appears. Previous/next, favourites, "on this day", pause, the
  calendar and the black screen at night work as before. *Fit* "Contain" shows whole photos in the cells.
- **Calendar.** Swipe up on the frame (or press `C`, or the calendar button) to see the month and the next days. Add calendars
  under *Settings > Calendar on the frame*, one per line as `Name | address` (Google Calendar: Settings of the calendar,
  *Secret address in iCal format*; iCloud: share the calendar publicly and use the `webcal://` address). Swipe down on the top edge or
  press the x to go back. The server must be able to reach the calendar address.
- **Rotate and react on the frame.** Touch the frame and use the controls: the two round arrows turn the photo a quarter
  turn (stored per photo, so it stands correctly the next time; the file itself is not changed), and the heart, thumbs up and
  thumbs down buttons give the photo a reaction (touch again to remove it). A heart is shown about 3 times as often, a
  thumbs up 2 times, a thumbs down about a third as often as a normal photo. In a collage, touch a photo first, then use the
  buttons. Rotation and reactions are shared by all frames.
- **Favourites.** Open a photo in the gallery and press the star. *Settings > Favourites on the frame* chooses whether
  they are shown more often or exclusively.
- Under *Devices* you see where each account is signed in and can sign a device out. *Activity* shows the latest
  logins, uploads and changes. Too many wrong passwords from one address or for one name makes login wait 10 minutes.
- `/` is the frame. Touch or move the mouse for the controls (previous, pause, next, fullscreen, manage).
  Keys: arrows, space (pause), `F` (fullscreen).
- `/admin` shows how many photos were found, lets you add photos from the device you are on, change the
  slideshow (seconds per photo, fade or slide, fit, order, clock, caption with place and date, black screen at night) and
  delete photos you added from phones. Photos from the Jottacloud folder are managed in Jottacloud.
- `/gallery` shows every photo (from phones and from the Jottacloud folder) with thumbnails. Click a photo for the
  full-size viewer. "Delete all uploaded photos" removes everything that was added from phones, so you can add
  them again. The Jottacloud folder is never touched.
- Uploading the same photo twice is skipped (the server compares file content). A photo that is both in the Jottacloud
  folder and uploaded from a phone cannot be compared byte for byte (phone photos are shrunk), so the management page
  lists *Possible duplicates* by date taken (same second) and can delete the phone copies or hide them on the frame.
- Settings apply to all frames within a minute. The photo list refreshes every minute and a new version of the
  app reloads the frame by itself.

## Settings and environment

| Variable | Default | Meaning |
|---|---|---|
| `FRAME_PASSWORD` | empty | Password of the first account, used on the very first start only. Empty: one is generated. |
| `FRAME_OWNER` | `owner` | User name of that first account. |
| `TRUST_PROXY` | `false` | `true` behind Cloudflare Tunnel / a reverse proxy: use the visitor IP from proxy headers. |
| `ALLOWED_ORIGINS` | empty | Extra host names allowed to send changes, comma separated. Normally not needed. |
| `HEIC_CONVERTER` | auto | Program for HEIC conversion, called as `tool input.heic output.jpg`. `none` turns HEIC off. |
| `FRAME_PORT` / `FRAME_BIND` | `3070` / `0.0.0.0` | Port and address on the host. |
| `LIBRARY_DIR` | `/photos` | Read-only folder with photos (any folder works, it is scanned recursively). |
| `SYNC_SOURCES` | empty | Cloud folders to copy, `Name=remote:path` comma separated (see step 4). Empty means the sync service is idle. |
| `JOTTA_PATH` | empty | Old single-source setting, `jotta:<path>` copied straight into the library. Only used while `SYNC_SOURCES` is empty. |
| `SYNC_MINUTES` | `15` | How often the sync runs. |
| `GEOCODER_URL` | OpenStreetMap Nominatim | Where GPS positions are turned into place names for the caption (only when "show place" is on). Point it at your own Nominatim, or set it empty to never look anything up. |
| `IMAGE_RESIZER` | auto | Program for the scaled collage copies (ImageMagick `magick` or `convert`). `none` turns scaling off, the full photos are sent. |
| `DATA_DIR` | `/data` | Settings, uploads, cookie key (volume `frame-data`). |

To use another folder than Jottacloud, bind-mount it at `/photos` in the `frame` service and drop the `jotta-sync` service.

## Limits to know

- JPEG, PNG, WebP, GIF and AVIF, and **HEIC/HEIF** (converted on the server, see below). Phone uploads through `/admin`
  are converted to JPEG in the browser when the browser can read them, otherwise the server converts them.
- HEIC needs a converter on the server: the Docker image has `heif-convert`; outside Docker install `libheif-examples` /
  `libheif-tools` or ImageMagick with HEIC support, or set `HEIC_CONVERTER`. The first view of a new HEIC photo waits for its conversion
  (a few seconds), after that it is cached; conversions run one at a time in the background after a sync.
- A single photo is shown in its original size, from the server. Phone photos from Jottacloud are 3 to 8 MB each.
  That is fine at home, over the internet the next photo is loaded in advance to hide the wait. **In the collage** each photo is
  sent scaled to the size of its tile (a few hundred KB instead of several MB; ImageMagick makes one copy per photo and size,
  kept in `DATA_DIR/thumbs` and removed again after 90 days without use). The photo files are never changed.
- "Newest first", "On this day" and the date in the caption use the date the photo was taken (EXIF) when the file has
  one, otherwise the file's modification date. Photos added from phones keep their date taken, the browser strips
  location and other metadata when it shrinks the photo. Jottacloud photos are read in the background after sync.
- **Caption with place** (admin, slideshow settings: "show place or folder name, and date"): the GPS position saved in the
  photo becomes a name like "Tory Island, Ireland" next to the date (year, month or day). It is off by default because it
  sends positions out: each position is rounded to about 1 km and sent to OpenStreetMap's Nominatim, once per spot,
  and the name is kept in the database, so 300 photos from one trip cost a few lookups. Nothing else about the photo
  is sent. Photos without a position show the folder name. Photos added from phones by a signed-in user keep their
  position in the database (the file itself is still stripped); photos from guest links keep none.
- **Typing a caption yourself**: open a photo in `/gallery` and press *Caption* (owner, admin and family). Enter city, country and year (if the photo has a GPS position and "show place" is on, the form starts with what Frame found, to correct),
  for this photo or for every photo in the same folder (a trip). It is shown on the frame in place of the GPS place or the folder
  name, and the year replaces the date. It is saved in Frame's database and **not written into the photo file**: the library
  folders are never changed, and a cloud sync would overwrite a changed file anyway. Deleting an uploaded photo removes its caption.
- **The caption list** (`/captions`, menu *Captions*) shows every photo with city, country and year in one editable table. Sort by
  the date added (upload time of a phone photo, the file's date for a synced one), by date taken or by folder and name, hide photos
  that already have a typed caption (or a GPS place), and show one folder only. Grey values are what Frame found in the photo.
  Type in a row, press **↓** or Ctrl+D to copy a row into the next, tick rows (shift+click for a range) and **Apply to selected** to give
  them the same text, and save everything at once. Rows are only saved when you changed them.
- Thumbnails are generated by the browser the first time you open the gallery, so the very first view of a large
  Jottacloud folder is slow, after that they come from the cache.
- Passwords are hashed with scrypt (Node 22 has no built-in Argon2id and the app has no npm dependencies; scrypt is
  accepted by OWASP). Owner and admin sessions last 7 days, family 30, frame (viewer) accounts 365.
- Google Photos and the iCloud Photos library cannot be used as sources (Google and Apple do not allow it); use a Drive / iCloud Drive folder instead (step 4).
- Not built yet: free-form albums (frames pick top-level Jottacloud folders), Home Assistant, server-side re-encoding of uploads. Guest photos are shrunk by the guest's browser, so a
  modified client could send an unshrunk (but still valid, size-limited) image; it still has to be approved by you.

## Backup

`scripts/backup.sh` writes `backups/frame-<date>.tar.gz` with users/settings/uploads (`frame-data`) and the
Jottacloud login (`frame-rclone-config`); `INCLUDE_LIBRARY=1` adds the Jottacloud copy. `scripts/restore.sh <file>`
puts it back (stop the stack first). The scripts are untested against a live Docker host, try a restore on a spare
machine before you rely on them. The archive contains secrets, keep it private. Upgrading never touches the volumes,
and the database file is copied to `frame.db.before-vN` before a migration changes it.

## Develop

```
npm test        # unit and API tests, no dependencies to install
npm start       # http://localhost:3000, uses ./data and /photos
```

## Licence

Code: MIT (`LICENSE`). Design: proprietary, see `LICENSE-DESIGN.md` (the stylesheet, logo and visual design are not covered by MIT).
Fonts: SIL Open Font License (`public/fonts/OFL.txt`).

Colours and fonts are CSS variables at the top of `public/assets/style.css` (light, dark and system mode, as in the
SAEM design; the button in the header switches). Versions follow `package.json`
and `CHANGELOG.md`; every release is delivered as a zip including `.git`.
