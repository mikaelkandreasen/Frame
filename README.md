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
   Set the environment variable `FRAME_PASSWORD` and deploy. Open `http://<server>:3070` and sign in.
   The health check is `/healthz`.
4. **Jottacloud.** Do this once, in a shell on the server:
   1. In Jottacloud's web app: Settings, Security, *Personal login token*. Create a token.
   2. `docker run --rm -it -v frame-rclone-config:/config/rclone rclone/rclone config`, choose *New remote*,
      name it `jotta`, type `jottacloud`, *standard* authentication, paste the token.
   3. List the folders: `docker run --rm -v frame-rclone-config:/config/rclone rclone/rclone lsd jotta:`
      and go down to the folder with your photos (add the folder name to the command to look inside it).
   4. Set `JOTTA_PATH` in the stack environment to that path (for example `Archive/Billeder`) and redeploy.
      The `jotta-sync` service then copies the folder to the frame every `SYNC_MINUTES` (default 15) minutes.
      It makes a local copy, the frame never changes anything in Jottacloud.
   To get photos from your phone into that folder without any upload: turn on photo backup in the Jottacloud
   app and point `JOTTA_PATH` at the folder it backs up to. Anything else you put in the folder shows up too.
5. **Internet access (optional).** Add a hostname in your Cloudflare tunnel, for example `frame.saem.dk`,
   pointing at `http://<server>:3070`. The cookie is marked `Secure` when the tunnel sends `X-Forwarded-Proto: https`.
6. **The frame.** Open the address in any browser on a tablet or an old PC, sign in, then double-click
   (or tap the fullscreen button that shows when you touch the screen). The screen stays on while the page is open
   (Wake Lock, needs https or localhost). The device stays signed in for more than a year.

## Using it

- `/` is the frame. Touch or move the mouse for the controls (previous, pause, next, fullscreen, manage).
  Keys: arrows, space (pause), `F` (fullscreen).
- `/admin` shows how many photos were found, lets you add photos from the device you are on, change the
  slideshow (seconds per photo, fade or slide, fit, order, clock, folder caption, black screen at night) and
  delete photos you added from phones. Photos from the Jottacloud folder are managed in Jottacloud.
- `/gallery` shows every photo (from phones and from the Jottacloud folder) with thumbnails. Click a photo for the
  full-size viewer. "Delete all uploaded photos" removes everything that was added from phones, so you can add
  them again. The Jottacloud folder is never touched.
- Uploading the same photo twice is skipped (the server compares file content). Note that a photo that is both in
  the Jottacloud folder and uploaded from a phone is shown twice, the two sources are not compared.
- Settings apply to all frames within a minute. The photo list refreshes every minute and a new version of the
  app reloads the frame by itself.

## Settings and environment

| Variable | Default | Meaning |
|---|---|---|
| `FRAME_PASSWORD` | required in compose | Login password. Without it the app generates one and prints it in the log. |
| `FRAME_PORT` | `3070` | Port on the host. |
| `LIBRARY_DIR` | `/photos` | Read-only folder with photos (any folder works, it is scanned recursively). |
| `JOTTA_PATH` | empty | Path inside Jottacloud for the sync service. Empty means the sync service is idle. |
| `SYNC_MINUTES` | `15` | How often the sync runs. |
| `DATA_DIR` | `/data` | Settings, uploads, cookie key (volume `frame-data`). |

To use another folder than Jottacloud, bind-mount it at `/photos` in the `frame` service and drop the `jotta-sync` service.

## Limits to know

- JPEG, PNG, WebP, GIF and AVIF. **HEIC is not supported** by Chrome, so convert it first (PicsConverter does it).
  Phone uploads through `/admin` are converted to JPEG in the browser, so they are fine.
- Photos are shown in their original size, from the server. Phone photos from Jottacloud are 3 to 8 MB each.
  That is fine at home, over the internet the next photo is loaded in advance to hide the wait.
- "Newest first" and the date in the caption use the file's modification date, not the date the photo was taken.
- Thumbnails are generated by the browser the first time you open the gallery, so the very first view of a large
  Jottacloud folder is slow, after that they come from the cache.
- One password for everything. Anyone with the password can open the management page.

## Develop

```
npm test        # unit and API tests, no dependencies to install
npm start       # http://localhost:3000, uses ./data and /photos
```

Colours and fonts are CSS variables at the top of `public/assets/style.css`. Versions follow `package.json`
and `CHANGELOG.md`; every release is delivered as a zip including `.git`.
