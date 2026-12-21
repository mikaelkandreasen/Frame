# Security

- Login with scrypt-hashed passwords, server-side sessions, CSRF check on the Origin header, rate limiting, audit log.
- Put Cloudflare Access in front of `frame.saem.dk` and reach the port only through the tunnel (`TRUST_PROXY=true`).
- Secrets: calendar feed URLs, the `frame-rclone-config` volume (OAuth tokens), backups. Never commit `.env`.
- GPS positions leave the server only when "show place" is on (coordinates rounded to 2 decimals, sent to the geocoder).
- The app never writes into the cloud or library folders.
