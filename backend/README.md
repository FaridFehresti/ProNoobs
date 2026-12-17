# ProNoobs Tournament API

Express and PostgreSQL API for managing Dota 2 tournaments, teams, player identities and MMR, rosters, and registrations. It is shared by the website and the Discord bot in `../bot/`.

## Requirements and setup

- Node.js 20 or later
- PostgreSQL

From this directory, create the database and apply the schema:

```bash
createdb pronoobs
psql -d pronoobs -f migrations/001_initial_schema.sql
psql -d pronoobs -f migrations/002_team_signup_fields.sql
psql -d pronoobs -f migrations/003_team_logos.sql
psql -d pronoobs -f migrations/004_discord_team_flows.sql
psql -d pronoobs -f migrations/005_announcements.sql
psql -d pronoobs -f migrations/006_tournament_community.sql
psql -d pronoobs -f migrations/007_staff_activity_channel.sql
psql -d pronoobs -f migrations/008_single_active_tournament.sql
psql -d pronoobs -f migrations/009_web_dashboard.sql
psql -d pronoobs -f migrations/010_solo_listing_mmr.sql
psql -d pronoobs -f migrations/011_recruiting_contact.sql
pnpm install
```

Copy `.env.example` to `.env`. Set `DATABASE_URL`, create a long random `ADMIN_API_KEY`, and configure `CORS_ORIGINS` with the website's full origin(s), comma-separated. Set `UPLOAD_DIR` to a persistent directory if the deployment filesystem is ephemeral. Start the API with `pnpm dev` for development or `pnpm start` for production. It listens on port 3000 by default.

`GET /health` and `GET /api/health` check the API and database connection.

## Routes

Public read routes:

- `GET /api/tournaments`, `GET /api/tournaments/current`, and `GET /api/tournaments/:id`
- `GET /api/teams` and `GET /api/teams/:id` (include team name, captain's Discord name, agreement acceptance, and five roster members with MMR)

All write routes require `X-API-Key: <ADMIN_API_KEY>`:

- `POST /api/tournaments` — create a tournament. Use status `registration_open` to accept entries.
- `PATCH /api/tournaments/:id` — update tournament details, dates, team limit, or status.
- `DELETE /api/tournaments/:id` — permanently remove a tournament and its registrations, awards, prize pledges, solo listings, countdowns, and archive. Teams and players remain.
- `POST /api/teams` — create a team with `name`, `captainDiscordName`, `captainAgreementAccepted: true`, and exactly five members. Each member needs a `displayName` (the Steam/Dota name) and non-negative integer `mmr`. Optional fields: `discordId`, `steamId`, `position`, and `isCaptain`. The first member is always the captain.
- `GET /api/discord/tournaments/open` — list tournaments accepting registrations, with remaining capacity.
- `GET /api/discord/teams/mine?discordId=...` — list teams captained by the Discord user.
- `GET /api/discord/teams/:id` — bot-only full team roster, including Discord IDs for role assignment; public team routes omit these IDs.
- `POST /api/discord/teams` — create a recruiting team with captain details, agreement acceptance, and zero to four teammates. Teammates need only a Dota name and MMR; Discord IDs can be linked later.
- `PATCH /api/discord/teams/:id` — edit a team's name or captain Discord name. Include `actorDiscordId` in the JSON body.
- `POST /api/discord/teams/:id/members` — add a teammate. Include `actorDiscordId`, `displayName`, and `mmr`; `discordId` is optional.
- `PATCH /api/discord/teams/:id/members/:playerId` and `DELETE /api/discord/teams/:id/members/:playerId` — edit or remove a teammate, with `actorDiscordId` in the body. Only the captain can manage the roster, and the captain cannot remove themselves.
- `POST /api/discord/teams/:id/registrations` — register that captain's team with `{ "actorDiscordId": "...", "tournamentId": 1 }`, including while the roster is incomplete.
- `PUT /api/teams/:id/logo` — upload one PNG, JPEG, or WebP image as multipart form field `logo` (maximum 5 MB). Returns the team's `logoUrl`; uploading again replaces the previous logo.
- `PATCH /api/players/:id` — update a player's display name, MMR, Discord ID, or Steam ID.
- `POST /api/tournaments/:id/registrations` with `{ "teamId": 1 }` — register an existing team while registration is open and capacity remains.
- `GET /api/tournaments/:id/registrations` — list entries for staff review.
- `PATCH /api/registrations/:id` with `{ "status": "approved" }` — set registration status to `pending`, `approved`, `rejected`, or `withdrawn`.

Keep the API key on a trusted server or bot. Do not place it in browser code. Direct website writes need user authentication or a server-side form handler first.

Discord team responses include `memberCount`, `maxMembers`, and `recruiting`. Incomplete teams may register and continue recruiting afterward. The Discord routes store the captain's Discord user ID for ownership checks, but public team responses omit it. The bot should show a review card before registration, explain when a tournament is full or closed, and let captains reopen their team with `/team` to edit it later. Keep `ADMIN_API_KEY` on the bot server only; pass the interaction user's Discord ID as `actorDiscordId` when editing or registering.

## Data model

The first migration creates tournaments, teams, players, team memberships, and tournament registrations. The second adds the captain's Discord name and agreement acceptance timestamp/version. Agreement timestamps are generated by the API and use version `pronoobs-captain-agreement-v1`. The third adds the team's logo storage path. The fourth adds the captain's Discord user ID for bot authorization. Public team responses return names and MMR but omit player Discord and Steam IDs. Those IDs remain optional and unique in storage. A player can belong to one team roster at a time; each team can have one captain. Registration capacity is checked transactionally.

The captain agreement covers responsibility for the team's participation and organization, best efforts to follow tournament rules including the fair-play MMR cap and a non-toxic environment, and communication with organizers about questions or changes.

## Discord integration architecture

The Discord bot is the always-on process that maintains the Discord Gateway connection and performs role, channel, and message actions. The API stores tournament/team state and serves HTTP requests; it should not hold the bot token or impersonate the Gateway connection. The bot calls the API for reads and writes. When the future website admin panel needs to trigger Discord actions, add a durable job/outbox for the bot to consume, acknowledge, and retry safely. Keep guild IDs, channel IDs, category IDs, and role IDs in bot configuration until the admin panel stores them as editable settings. Bot setup and deployment instructions are in `../bot/README.md`.

Upload a logo with:

```bash
curl -X PUT http://localhost:3000/api/teams/1/logo \
  -H "X-API-Key: your-admin-api-key" \
  -F "logo=@team-logo.png"
```

Team responses include a relative `logoUrl`, such as `/uploads/teams/1/<generated-name>.png`; resolve it against the API origin.

Logo files are stored on disk under `UPLOAD_DIR` (defaults to `backend/uploads`) and served from `/uploads/...`. Keep that directory on persistent storage and include it in deployment backups; the database stores only the file path.

### Same-domain Nginx proxy

For the production URL `https://pronoobs.com/api`, add these locations inside the existing HTTPS `server` block. They send API and uploaded-logo requests to the API on localhost while leaving the static website root in place:

```nginx
location /api/ {
    client_max_body_size 6m;
    proxy_pass http://127.0.0.1:3000;
    include proxy_params;
}

location /uploads/ {
    proxy_pass http://127.0.0.1:3000;
    include proxy_params;
}
```

Example team payload:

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

The bot uses keyed `GET` and `POST /api/discord/guilds/:guild/announcements` for staff history and send claims. Each confirmation has a unique ID. Only a successful new claim should send. Record each confirmed result with `PATCH /api/discord/guilds/:guild/announcements/:id/deliveries/:target`. An unknown delivery may have reached Discord and is never automatically resent.

For the integration checks, set `TEST_DATABASE_URL` to an empty disposable PostgreSQL database. From the repository root run `node backend/test/operations.cjs` followed by `node bot/test/panels.cjs` against the same database. The second check uses the first check’s fixtures and simulates Discord without logging in. Use a fresh database for each run.

Run `node bot/test/community.cjs` after the panel checks to exercise event updates, solo consent, moderated pledges, and historical outcomes. The community endpoints under `/api/discord/community` require the bot API key.
