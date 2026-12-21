FROM node:24-alpine
LABEL org.opencontainers.image.licenses="MIT AND LicenseRef-SAEM-Design"

ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data \
    LIBRARY_DIR=/photos

WORKDIR /app
# No npm dependencies: the app uses only Node built-ins, so there is no install step.
COPY package.json CHANGELOG.md ./
COPY src ./src
COPY public ./public
COPY scripts ./scripts

ARG GIT_SHA=dev
ENV GIT_SHA=$GIT_SHA

# libheif-tools: HEIC (iPhone) photos are converted to JPEG with heif-convert.
# imagemagick: scaled copies of photos for the collage (see src/thumbs.js).
# rclone: the sync service (scripts/sync.sh) copies cloud folders (Jottacloud, Google Drive, Dropbox, ...) to the server.
RUN apk add --no-cache libheif-tools rclone imagemagick imagemagick-jpeg imagemagick-webp

RUN mkdir -p /data /photos && chown -R node:node /data /app
USER node
VOLUME /data
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/healthz" >/dev/null || exit 1

CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.js"]
