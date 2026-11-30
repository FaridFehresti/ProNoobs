# ProNoobs Discord bot

This bot keeps a Discord Gateway connection and uses the ProNoobs API for tournament/team data. Members use `/register`, `/team`, and `/help`. Server admins with Manage Server or Administrator permission use a persistent button dashboard for tournament, registration, team, and player management.

Run `/admin panel setup` once. Choose **Admin dashboard** and select a private staff channel. The bot posts a permanent dashboard with buttons to create/manage tournaments, review registrations, inspect teams, and update player name/MMR. Dropdowns show record names, so admins don't need to look up or type IDs. Admin permissions are checked both by Discord and in the bot when each control is used.

The dashboard’s **Announcements** action can post an update in a selected channel, mention one targeted role in that channel, or send a direct message to up to 25 selected members. Every message is previewed before sending. Role notifications require the role to be mentionable or the bot to have **Mention Everyone** permission in the target channel. Direct messages that a member has disabled are reported in the delivery summary. Re-run `/admin panel setup` with **Admin dashboard** after upgrading to publish a dashboard message with the new button.

Run `/admin panel setup` again, choose **Registration panel**, and select the public register channel. The bot posts a welcome card with **Start registration**, **Browse teams**, **Open tournaments**, and **How it works** buttons. Directory and registration details open privately. Members can create or select their team, add teammates, review the roster, and confirm registration. Teams can keep recruiting after they register. Re-run setup after an update to post the latest card; older panel messages remain in the channel and can be removed manually. No channel ID environment variable is required.

When a team is created or a member is added, the bot creates/reuses a role named `Team · <team name> (#<team id>)` and assigns it to linked Discord members. It also creates/reuses `Team Captain` (or `DISCORD_CAPTAIN_ROLE_NAME`) and assigns it to the captain. The bot needs **Manage Roles** in the server, and its highest role must be above the team and captain roles it assigns. Unlinked teammates receive their team role after they link their Discord account.

## Discord application setup

Create an application in the Discord Developer Portal, add a bot user, and invite it to the server with the `bot` and `applications.commands` scopes. The bot needs **Manage Roles** to create and assign team/captain roles. No privileged gateway intents are required.

Copy `.env.example` to `.env` and fill in:

- `DISCORD_BOT_TOKEN`: bot token from the Developer Portal
- `DISCORD_CLIENT_ID`: application ID
- `DISCORD_GUILD_ID`: optional server ID; setting it registers commands immediately in that server
- `ADMIN_API_KEY`: the same secret configured on `pronoobs-api.service`
- `API_BASE_URL`: defaults to the API on this same VPS
- `DISCORD_CAPTAIN_ROLE_NAME`: optional; defaults to `Team Captain`

Keep `.env` private and out of Git. Never put the bot token or API key in website code or share them in chat.

## Install and run on Ubuntu

Requires Node.js 20.6 or newer. From the repository root:

```bash
cd /var/www/pronoobs/bot
pnpm install --prod --frozen-lockfile
sudo touch /var/www/pronoobs/bot/.env
sudo chown root:www-data /var/www/pronoobs/bot/.env
sudo chmod 0640 /var/www/pronoobs/bot/.env
sudo nano /var/www/pronoobs/bot/.env
sudo install -o root -g root pronoobs-discord-bot.service /etc/systemd/system/pronoobs-discord-bot.service
sudo systemctl daemon-reload
sudo systemctl enable --now pronoobs-discord-bot.service
sudo systemctl status pronoobs-discord-bot.service
sudo journalctl -u pronoobs-discord-bot.service -n 50 --no-pager
```

Use `DISCORD_GUILD_ID` for immediate command registration during launch. Without it, `/register` and `/team` are registered globally and may take time to appear.

The API key must match `ADMIN_API_KEY` in `/var/www/pronoobs/backend/.env`. The API service must remain running; the bot connects to `http://127.0.0.1:3000/api` by default.
