const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  EmbedBuilder,
  GatewayIntentBits,
  ModalBuilder,
  MessageFlags,
  PermissionFlagsBits,
  REST,
  Routes,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { createAdminPanel } = require('./admin-panel');

const required = ['DISCORD_BOT_TOKEN', 'DISCORD_CLIENT_ID', 'ADMIN_API_KEY'];
for (const name of required) {
  if (!process.env[name]) throw new Error(`Missing required environment variable: ${name}`);
}

const apiBase = (process.env.API_BASE_URL || 'http://127.0.0.1:3000/api').replace(/\/$/, '');
const pendingRegistrations = new Map();
const commands = [
  new SlashCommandBuilder().setName('help').setDescription('Show available ProNoobs bot commands.'),
  new SlashCommandBuilder().setName('register').setDescription('Register your team for an open tournament.'),
  new SlashCommandBuilder().setName('team').setDescription('View and manage your ProNoobs team.'),
  new SlashCommandBuilder()
    .setName('admin')
    .setDescription('Publish the admin or registration button panel.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommandGroup((group) => group.setName('panel').setDescription('Publish the public registration message.')
      .addSubcommand((subcommand) => subcommand.setName('setup').setDescription('Post a persistent registration button in a channel.')
        .addChannelOption((option) => option.setName('channel').setDescription('Text channel for the registration panel.')
          .addChannelTypes(ChannelType.GuildText).setRequired(true))
        .addStringOption((option) => option.setName('type').setDescription('Choose which panel to post.')
          .setRequired(true).addChoices(
            { name: 'Registration panel', value: 'registration' },
            { name: 'Admin dashboard', value: 'admin' },
          )))),
];

async function api(path, options = {}) {
  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': process.env.ADMIN_API_KEY,
      ...options.headers,
    },
    signal: AbortSignal.timeout(10_000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `API request failed (${response.status}).`);
  return data;
}

function errorMessage(error) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

function rosterText(team) {
  const members = (team.members || []).map((member) =>
    `${member.isCaptain ? '👑 ' : ''}${member.displayName} — ${member.mmr} MMR`,
  );
  return members.length ? members.join('\n') : 'No players on this team yet.';
}

function teamEmbed(team) {
  return new EmbedBuilder()
    .setTitle(team.name)
    .setDescription(`${team.memberCount}/${team.maxMembers} players${team.recruiting ? ' · recruiting' : ''}\n\n${rosterText(team)}`)
    .setColor(0x5865f2);
}

function isAdmin(interaction) {
  return Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) ||
    interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild));
}

function helpMessage() {
  return [
    '**ProNoobs bot commands**',
    '`/register` — choose an open tournament and register your team.',
    'Click **Start registration** in the register channel to begin without a slash command.',
    '`/team` — view your captain team and add an unlinked teammate.',
    '`/help` — show this command list.',
    '',
    '**Server admins** (Manage Server or Administrator): run `/admin panel setup` once in a private staff channel and choose **Admin dashboard**.',
    'After that, manage tournaments, registrations, teams, and player MMR with buttons and menus. No record IDs are needed.',
  ].join('\n');
}

async function beginRegistration(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const tournaments = await api('/discord/tournaments/open');
  if (!tournaments.length) {
    await interaction.editReply('There are no open tournaments right now. Check the tournament announcements and try again later.');
    return;
  }
  const select = new StringSelectMenuBuilder()
    .setCustomId('register:tournament')
    .setPlaceholder('Choose an open tournament')
    .addOptions(tournaments.slice(0, 25).map((tournament) => ({
      label: tournament.name.slice(0, 100),
      description: tournament.spotsRemaining === null
        ? 'Registration is open'
        : `${tournament.spotsRemaining} spots remaining`.slice(0, 100),
      value: String(tournament.id),
    })));
  await interaction.editReply({
    content: 'Choose a tournament to continue.',
    components: [new ActionRowBuilder().addComponents(select)],
  });
}

const adminPanel = createAdminPanel({ api, isAdmin, teamEmbed });

async function runAdminCommand(interaction) {
  if (!isAdmin(interaction)) {
    await interaction.reply({ content: 'This command is limited to server admins with Manage Server or Administrator permission.', flags: MessageFlags.Ephemeral });
    return;
  }
  return adminPanel.publish(interaction);
}

function registrationModal() {
  return new ModalBuilder()
    .setCustomId('register:team-details')
    .setTitle('Create your team')
    .addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('teamName').setLabel('Team name').setStyle(TextInputStyle.Short).setMaxLength(80).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('captainName').setLabel('Your Dota name').setStyle(TextInputStyle.Short).setMaxLength(80).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('captainMmr').setLabel('Your MMR').setStyle(TextInputStyle.Short).setMaxLength(8).setRequired(true)),
    );
}

function addMemberModal(teamId) {
  return new ModalBuilder()
    .setCustomId(`team:add-member:${teamId}`)
    .setTitle('Add a teammate')
    .addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('displayName').setLabel('Teammate Dota name').setStyle(TextInputStyle.Short).setMaxLength(80).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('mmr').setLabel('Teammate MMR').setStyle(TextInputStyle.Short).setMaxLength(8).setRequired(true)),
    );
}

async function registerTournamentCommands(client) {
  const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_BOT_TOKEN);
  const body = commands.map((command) => command.toJSON());
  const guildId = process.env.DISCORD_GUILD_ID;
  const route = guildId
    ? Routes.applicationGuildCommands(process.env.DISCORD_CLIENT_ID, guildId)
    : Routes.applicationCommands(process.env.DISCORD_CLIENT_ID);
  await rest.put(route, { body });
  console.log(`Registered ${body.length} slash commands${guildId ? ` in guild ${guildId}` : ' globally'}.`);
  console.log(`Logged in as ${client.user.tag}.`);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once('ready', (readyClient) => {
  registerTournamentCommands(readyClient).catch((error) => {
    console.error('Could not register Discord slash commands:', error.message);
    process.exitCode = 1;
  });
});

client.on('interactionCreate', async (interaction) => {
  try {
    if (interaction.isChatInputCommand() && interaction.commandName === 'help') {
      await interaction.reply({ content: helpMessage(), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === 'admin') {
      await runAdminCommand(interaction);
      return;
    }

    if ((interaction.isButton() || interaction.isStringSelectMenu() || interaction.isModalSubmit()) &&
        interaction.customId.startsWith('admin:')) {
      if (!isAdmin(interaction)) {
        await interaction.reply({ content: 'This admin panel is limited to server admins.', flags: MessageFlags.Ephemeral });
        return;
      }
      const handled = await adminPanel.handle(interaction);
      if (handled === false) await interaction.reply({ content: 'That panel action is no longer available. Reopen the admin dashboard.', flags: MessageFlags.Ephemeral });
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === 'register') {
      await beginRegistration(interaction);
      return;
    }

    if (interaction.isButton() && interaction.customId === 'register:panel-start') {
      await beginRegistration(interaction);
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === 'team') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const teams = await api(`/discord/teams/mine?discordId=${encodeURIComponent(interaction.user.id)}`);
      const team = teams[0];
      if (!team) {
        await interaction.editReply('You do not have a team yet. Use `/register` to create one.');
        return;
      }
      const addButton = new ButtonBuilder().setCustomId(`team:add:${team.id}`).setLabel('Add teammate').setStyle(ButtonStyle.Primary).setDisabled(team.memberCount >= 5);
      await interaction.editReply({ embeds: [teamEmbed(team)], components: [new ActionRowBuilder().addComponents(addButton)] });
      return;
    }

    if (interaction.isStringSelectMenu() && interaction.customId === 'register:tournament') {
      const tournamentId = Number(interaction.values[0]);
      const teams = await api(`/discord/teams/mine?discordId=${encodeURIComponent(interaction.user.id)}`);
      if (teams.length) {
        const team = teams[0];
        await interaction.update({
          content: `Use **${team.name}** for this tournament, or create a new team.`,
          embeds: [teamEmbed(team)],
          components: [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`register:existing:${tournamentId}:${team.id}`).setLabel('Register this team').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId(`register:create:${tournamentId}`).setLabel('Create a new team').setStyle(ButtonStyle.Primary),
          )],
        });
      } else {
        await interaction.showModal(registrationModal());
        pendingRegistrations.set(interaction.user.id, { tournamentId });
      }
      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith('register:create:')) {
      const tournamentId = Number(interaction.customId.split(':')[2]);
      pendingRegistrations.set(interaction.user.id, { tournamentId });
      await interaction.showModal(registrationModal());
      return;
    }

    if (interaction.isModalSubmit() && interaction.customId === 'register:team-details') {
      const pending = pendingRegistrations.get(interaction.user.id);
      if (!pending) {
        await interaction.reply({ content: 'This registration expired. Run `/register` again.', flags: MessageFlags.Ephemeral });
        return;
      }
      const captainMmr = Number(interaction.fields.getTextInputValue('captainMmr'));
      if (!Number.isInteger(captainMmr) || captainMmr < 0) {
        await interaction.reply({ content: 'MMR must be a non-negative whole number. Run `/register` again to retry.', flags: MessageFlags.Ephemeral });
        return;
      }
      pending.team = {
        name: interaction.fields.getTextInputValue('teamName').trim(),
        captainDisplayName: interaction.fields.getTextInputValue('captainName').trim(),
        captainMmr,
      };
      await interaction.reply({
        content: 'Please review the team agreement. By accepting, you take responsibility for your team, agree to follow tournament rules and fair-play MMR limits, keep a respectful environment, and communicate with organizers.',
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('register:accept-agreement').setLabel('Accept and continue').setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId('register:cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
        )],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (interaction.isButton() && interaction.customId === 'register:accept-agreement') {
      const pending = pendingRegistrations.get(interaction.user.id);
      if (!pending?.team) {
        await interaction.reply({ content: 'This registration expired. Run `/register` again.', flags: MessageFlags.Ephemeral });
        return;
      }
      await interaction.deferUpdate();
      const team = await api('/discord/teams', {
        method: 'POST',
        body: JSON.stringify({
          ...pending.team,
          captainDiscordId: interaction.user.id,
          captainDiscordName: interaction.user.globalName || interaction.user.username,
          captainAgreementAccepted: true,
          members: [],
        }),
      });
      pendingRegistrations.delete(interaction.user.id);
      await interaction.editReply({
        content: `Team created. Your roster is ${team.memberCount}/5. Register now or use `/team` to keep recruiting.`,
        embeds: [teamEmbed(team)],
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`register:existing:${pending.tournamentId}:${team.id}`).setLabel('Register team').setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId(`team:add:${team.id}`).setLabel('Add teammate').setStyle(ButtonStyle.Primary),
        )],
      });
      return;
    }

    if (interaction.isButton() && interaction.customId === 'register:cancel') {
      pendingRegistrations.delete(interaction.user.id);
      await interaction.update({ content: 'Registration cancelled.', components: [] });
      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith('register:existing:')) {
      const [, , tournamentId, teamId] = interaction.customId.split(':');
      await interaction.deferUpdate();
      const registration = await api(`/discord/teams/${teamId}/registrations`, {
        method: 'POST',
        body: JSON.stringify({ actorDiscordId: interaction.user.id, tournamentId: Number(tournamentId) }),
      });
      await interaction.editReply({
        content: `Team registered successfully. Registration status: **${registration.status}**.`,
        components: [],
      });
      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith('team:add:')) {
      const teamId = interaction.customId.split(':')[2];
      await interaction.showModal(addMemberModal(teamId));
      return;
    }

    if (interaction.isModalSubmit() && interaction.customId.startsWith('team:add-member:')) {
      const teamId = interaction.customId.split(':')[2];
      const mmr = Number(interaction.fields.getTextInputValue('mmr'));
      if (!Number.isInteger(mmr) || mmr < 0) {
        await interaction.reply({ content: 'MMR must be a non-negative whole number. Use `/team` to try again.', flags: MessageFlags.Ephemeral });
        return;
      }
      const team = await api(`/discord/teams/${teamId}/members`, {
        method: 'POST',
        body: JSON.stringify({
          actorDiscordId: interaction.user.id,
          displayName: interaction.fields.getTextInputValue('displayName').trim(),
          mmr,
        }),
      });
      await interaction.reply({ content: 'Teammate added.', embeds: [teamEmbed(team)], flags: MessageFlags.Ephemeral });
    }
  } catch (error) {
    console.error(`Interaction failed (${interaction.id}):`, errorMessage(error));
    const message = errorMessage(error);
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp({ content: message, flags: MessageFlags.Ephemeral }).catch(() => {});
    } else {
      await interaction.reply({ content: message, flags: MessageFlags.Ephemeral }).catch(() => {});
    }
  }
});

client.on('error', (error) => console.error('Discord client error:', error.message));
if (require.main === module) client.login(process.env.DISCORD_BOT_TOKEN);

module.exports = { commands };
