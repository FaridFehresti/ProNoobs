# ProNoobs Discord bot

This bot keeps a Discord Gateway connection and uses the ProNoobs API for tournament/team data. Members use `/register`, `/team`, and `/help`. Server admins with Manage Server or Administrator permission use a persistent button dashboard for tournament, registration, team, and player management.

Run `/admin panel setup` once. Choose **Admin dashboard** and select a private staff channel. The bot posts a permanent dashboard with buttons to create/manage tournaments, review registrations, inspect teams, and update player name/MMR. Dropdowns show record names, so admins don't need to look up or type IDs. Admin permissions are checked both by Discord and in the bot when each control is used.

Apply backend migrations through 011 before updating the bot. Only one tournament may be upcoming, open for registration, or in progress at a time. Registration and staff review open that tournament directly. Returning captains can check their team's registration status with `/register`. Staff can delete a tournament after confirming removal of its related records. Staff can choose **Send announcement** to post in a channel, mention a role, DM selected members, or choose a team by name. Team announcements can mention its role or DM linked players. The preview identifies the audience and skipped players. **Announcement history** shows the message and delivery counts across restarts. Unknown means delivery could not be confirmed.

Use `/admin panel setup` to post the current admin dashboard in a staff channel and registration panel in a public channel. Repost each once after upgrading to show the new buttons. Members can open **Manage my team** even when registration is closed, edit their roster, or use **Change logo** and reply to the bot’s DM with an image. Registration and team management are available directly from the posted panel.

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

## Tournament updates and community panels

After upgrading, use `/admin panel setup` to publish the registration, prize, and staff panels. Re-running setup selects the new destination. The online bot checks once a minute for the closest upcoming event with a start time. It posts a shareable countdown immediately when eligible and every 72 hours after that, without catching up on missed posts in bulk.

**Find a team** lists recruiting registered teams and solo players. Players can open recruiting rosters and see how many slots are available. Captains can use **Manage my team → Recruiting contact** to share or hide their Discord profile in the current server's recruiting directory. Players preview their listing and can separately opt in to appear by name in countdowns. The bot never pings players in countdowns.

In the prize channel, members can pledge a prize under a standard or custom award and edit it under **My pledges**. Staff use **Manage prizes** to approve, reject, remove, or record winners. Each approved pledge for the current tournament posts a celebratory card in the chosen prize channel, featuring the new reward, other approved prizes, and the same prize buttons. Pending pledges stay private. The public board refreshes within a minute. Staff can include approved awards in a manual announcement preview. Past event rosters are recorded as team names at closure; approved prizes and recorded winners remain accessible through **Tournament history**.

The public registration and prize messages, the staff dashboard, and scheduled countdowns use Discord embed cards. Staff can press **Post tournament update** in the dashboard to send a countdown immediately. This uses the same registration channel and records the post, so the next automatic update follows 72 hours later. Repost the staff and registration panels after upgrading to show the revised cards and button.

After migration 007, repost the **Admin dashboard** with `/admin panel setup` in the staff channel. This saves the channel for activity cards when members create or edit teams, register, list themselves as looking for a team, or submit and revise prizes. Cards have buttons that open the related staff controls. Staff decisions also post activity cards. The bot needs Send Messages and Embed Links in that channel.
