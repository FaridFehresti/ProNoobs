# ProNoobs Dota

A static landing page for the ProNoobs Dota community. Keep `index.html`, `index.js`, and `styles.css` together in the document root, along with the `assets/` directory. A small JavaScript module loads tournament status and Discord account controls. The page content and Discord links work without JavaScript.

The theme colors, typography, and glass styles are CSS custom properties at the top of `styles.css`.

## Tournament API

The Express API lives in `backend/` and uses PostgreSQL. The Discord bot in `bot/` and the static website use the same API. It stores tournaments, teams, player identities and MMR, team rosters, and tournament registrations.

Requirements: Node.js 20 or later and PostgreSQL. From the repository root, create the database and apply the initial schema:

```bash
createdb pronoobs
psql -d pronoobs -f backend/migrations/001_initial_schema.sql
psql -d pronoobs -f backend/migrations/002_team_signup_fields.sql
psql -d pronoobs -f backend/migrations/003_team_logos.sql
psql -d pronoobs -f backend/migrations/004_discord_team_flows.sql
psql -d pronoobs -f backend/migrations/005_announcements.sql
psql -d pronoobs -f backend/migrations/006_tournament_community.sql
psql -d pronoobs -f backend/migrations/007_staff_activity_channel.sql
psql -d pronoobs -f backend/migrations/008_single_active_tournament.sql
cd backend
pnpm install
```

Copy `backend/.env.example` to `backend/.env`, set `DATABASE_URL` and replace `ADMIN_API_KEY` with a long random secret, then start the API:

```bash
pnpm dev
```

The API listens on port `3000` by default. `GET /health` checks the database connection. Set `CORS_ORIGINS` to the website's origin(s), separated by commas.

### API routes

Public read routes:

- `GET /api/tournaments`, `GET /api/tournaments/current`, and `GET /api/tournaments/:id`
- `GET /api/teams` and `GET /api/teams/:id` (include team name, captain's Discord name, agreement acceptance, and roster with player MMR)

Write routes require the `X-API-Key` header set to `ADMIN_API_KEY`:

- `POST /api/tournaments` — create a tournament. Set status to `registration_open` to accept entries.
- `PATCH /api/tournaments/:id` — update tournament details or status.
- `DELETE /api/tournaments/:id` — permanently remove a tournament and its related records after staff confirmation.
- `POST /api/teams` — create a team with its captain's Discord name, accepted captain agreement, and exactly five members. Each member needs `displayName` (Steam/Dota name) and integer `mmr`.
- Discord bot routes (all require the bot's `X-API-Key`): `GET /api/discord/tournaments/open`, `GET /api/discord/teams/mine?discordId=...`, `POST /api/discord/teams`, and captain-owned `PATCH /api/discord/teams/:id`, `POST /api/discord/teams/:id/members`, `PATCH /api/discord/teams/:id/members/:playerId`, `DELETE /api/discord/teams/:id/members/:playerId`, and `POST /api/discord/teams/:id/registrations`.
- `PUT /api/teams/:id/logo` — upload one PNG, JPEG, or WebP logo (multipart file field `logo`, maximum 5 MB). Team responses include a relative `logoUrl` when uploaded.
- `PATCH /api/players/:id` — update a player's name, MMR, Discord ID, or Steam ID.
- `GET /api/tournaments/:id/registrations` — list entries for staff review.
- `POST /api/tournaments/:id/registrations` with `{ "teamId": 1 }` — register a team while the tournament is open and has capacity.
- `PATCH /api/registrations/:id` with `{ "status": "approved" }` — update a registration (`pending`, `approved`, `rejected`, or `withdrawn`).

The Discord route creates a recruiting team from one captain and zero to four teammates. Each teammate only needs a Dota name and MMR, so a captain can add people who have not joined the server yet; `discordId` can be left out and linked later. Responses include `memberCount`, `maxMembers`, and `recruiting`. The captain's Discord user ID is stored for ownership checks and is omitted from public team responses. Roster changes are limited to that captain, and the captain cannot remove themselves. Teams with fewer than five players can register through the Discord team registration route and continue recruiting afterward.

Example Discord team payload:

```json
{
  "name": "Ancient Stack",
  "captainDiscordId": "123456789012345678",
  "captainDiscordName": "farid",
  "captainDisplayName": "FaridDota",
  "captainMmr": 4200,
  "captainAgreementAccepted": true,
  "members": [
    { "displayName": "PlayerTwo", "mmr": 3500 },
    { "displayName": "PlayerThree", "mmr": 2800 }
  ]
}
```

### Discord registration experience

`/register` opens the current tournament directly. A captain can register an existing team or create one with a modal for team name, Dota name, and MMR. The bot shows the captain agreement before it saves the team. A new team can be registered immediately or continue recruiting; `/team` displays its roster and lets the captain add an unlinked teammate by Dota name and MMR. `/help` lists member and admin commands. Admins run `/admin panel setup` once to post a persistent admin dashboard in a private staff channel; tournament, registration, team, and player controls then use buttons, modals, and dropdowns without manual record IDs. A separate setup posts the persistent registration button in the public register channel. Discord account identity supplies the captain's Discord ID and display name. The bot uses `ADMIN_API_KEY` only on the server and returns API errors to the captain.

The legacy admin endpoint's example team payload remains:

```json
{
  "name": "Ancient Stack",
  "captainDiscordName": "farid#1234",
  "captainAgreementAccepted": true,
  "members": [
    { "displayName": "PlayerOne", "mmr": 4200, "isCaptain": true },
    { "displayName": "PlayerTwo", "mmr": 3500 },
    { "displayName": "PlayerThree", "mmr": 2800 },
    { "displayName": "PlayerFour", "mmr": 3100 },
    { "displayName": "PlayerFive", "mmr": 2500 }
  ]
}
```

Keep the API key on a trusted server or bot. Do not put it in browser code; public website writes need a user authentication flow or a server-side form handler before enabling registration from the page.

The captain agreement records acceptance of team participation and organization responsibilities, tournament rules and fair-play MMR cap, a non-toxic environment, and communication with organizers.

## Web dashboard

The landing page links to Discord sign-in and to the web registration flow at `/dashboard/register`. The dashboard uses the same server membership, staff permissions, and tournament records as the Discord bot.

1. Apply the migrations in `backend/migrations/` in order through `011_recruiting_contact.sql`.
2. Set `WEB_ORIGIN` to the HTTPS website origin with no trailing slash. Set the ProNoobs `DISCORD_GUILD_ID`, and put the Discord application ID, client secret, and bot token in the backend environment. In Discord's Developer Portal, register the exact redirect URL `https://example.com/auth/callback` for that application.
3. Set `WEB_DASHBOARD_JOBS=true` in the bot environment and restart the API and bot during rollout. The dashboard's Discord tools list queued and confirmed actions. An interrupted send is recorded as unconfirmed to avoid reposting it after a restart.
4. Run `pnpm --dir dashboard install --frozen-lockfile` and `pnpm --dir dashboard build`. Serve the contents of `dashboard/dist` from the directory assigned to `/dashboard/` below. Keep the existing landing files and assets in the site document root.

Add these locations to the site's HTTPS Nginx server. Use the actual build directory, API host, and port for your deployment.

```nginx
location = /dashboard { return 308 /dashboard/$is_args$args; }
location ^~ /dashboard/assets/ {
    alias /var/www/pronoobs/dashboard/dist/assets/;
}
location ^~ /dashboard/ {
    root /var/www/pronoobs;
    try_files /dashboard/dist/index.html =404;
}
location ~ ^/(auth|api|uploads)/ {
    client_max_body_size 6m;
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

To preview the landing page and dashboard together, build the dashboard using `pnpm --dir dashboard build`, then run `node preview.mjs` from the repository root. Open [http://localhost:3000](http://localhost:3000). Rebuild the dashboard after dashboard changes.

For tournament data and Discord sign-in in this preview, run the configured API on port 3001 with `WEB_ORIGIN=http://localhost:3000`. In PowerShell, set `$env:PORT = '3001'` and `$env:WEB_ORIGIN = 'http://localhost:3000'` before running `pnpm --dir backend start`. Add `http://localhost:3000/auth/callback` to the local Discord app's redirect URLs. The preview forwards `/api/`, `/auth/`, and `/uploads/` to that API.

For dashboard-only development, run `pnpm --dir dashboard dev` with the API on port 3000. Use `WEB_ORIGIN=http://localhost:5173` and add that origin's `/auth/callback` redirect in Discord. The Vite server proxies dashboard API requests to Express.

See [`bot/README.md`](bot/README.md) for Discord application setup and Ubuntu service deployment.

Logo upload example:

```bash
curl -X PUT http://localhost:3000/api/teams/1/logo \
  -H "X-API-Key: your-admin-api-key" \
  -F "logo=@team-logo.png"
```

## Deploy on an Ubuntu Droplet

Replace `example.com` with your domain in the Nginx configuration and Certbot command below. The Cloudflare `@` and `www` A records should point to the Droplet IPv4, and remain **DNS only** while issuing the certificate. Allow inbound TCP ports 80 and 443 in the Droplet firewall.

```bash
sudo apt update
sudo apt install -y nginx git
sudo git clone https://github.com/FaridFehresti/ProNoobs.git /var/www/pronoobs
```

Configure Nginx for the domain:

```bash
sudo tee /etc/nginx/sites-available/pronoobs >/dev/null <<'EOF'
server {
    listen 80;
    listen [::]:80;
    server_name example.com www.example.com;
    root /var/www/pronoobs;
    index index.html;

    location / {
        try_files $uri $uri/ =404;
    }
}
EOF

sudo ln -s /etc/nginx/sites-available/pronoobs /etc/nginx/sites-enabled/pronoobs
sudo nginx -t && sudo systemctl reload nginx
```

After `http://example.com` loads, install a free Let's Encrypt certificate with Certbot:

```bash
sudo snap install --classic certbot
sudo ln -s /snap/bin/certbot /usr/local/bin/certbot
sudo certbot --nginx -d example.com -d www.example.com
sudo certbot renew --dry-run
```

To publish an update later:

```bash
cd /var/www/pronoobs
sudo git pull
```
