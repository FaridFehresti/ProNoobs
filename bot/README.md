# ProNoobs Discord bot

This bot keeps a Discord Gateway connection and uses the ProNoobs API for tournament/team data. Members use `/register`, `/team`, and `/help`. Server admins with Manage Server or Administrator permission also get `/admin` controls for tournaments, teams, registrations, and player records.

The admin command tree is:

- `/admin tournament list|create|update`
- `/admin team list|view`
- `/admin registration list|add|status`
- `/admin player update`
- `/admin panel setup` — publish the persistent **Start registration** button in a selected text channel.

Admin access is restricted both by Discord's default command permission and a runtime permission check. Registration supports open-tournament selection, team creation, captain agreement, tournament registration, and adding unlinked teammates.

To publish the registration panel, run `/admin panel setup` and select the register channel. The bot needs View Channel and Send Messages in that channel. The panel message persists across bot restarts; clicking its button opens the registration flow privately. No channel ID environment variable is required.

## Discord application setup

Create an application in the Discord Developer Portal, add a bot user, and invite it to the server with the `bot` and `applications.commands` scopes. The bot only needs the `Send Messages` permission for ephemeral interaction responses. No privileged gateway intents are required.

Copy `.env.example` to `.env` and fill in:

- `DISCORD_BOT_TOKEN`: bot token from the Developer Portal
- `DISCORD_CLIENT_ID`: application ID
- `DISCORD_GUILD_ID`: optional server ID; setting it registers commands immediately in that server
- `ADMIN_API_KEY`: the same secret configured on `pronoobs-api.service`
- `API_BASE_URL`: defaults to the API on this same VPS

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
