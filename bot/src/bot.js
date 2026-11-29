const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  EmbedBuilder,
  GatewayIntentBits,
  ModalBuilder,
  PermissionFlagsBits,
  REST,
  Routes,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');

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
    .setDescription('Admin-only tournament, team, registration, and player controls.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommandGroup((group) => group.setName('tournament').setDescription('Manage tournaments.')
      .addSubcommand((subcommand) => subcommand.setName('list').setDescription('List tournaments and their statuses.'))
      .addSubcommand((subcommand) => subcommand.setName('create').setDescription('Create a tournament.')
        .addStringOption((option) => option.setName('name').setDescription('Tournament name.').setMaxLength(120).setRequired(true))
        .addStringOption((option) => option.setName('status').setDescription('Initial status.').addChoices(
          { name: 'Upcoming', value: 'upcoming' },
          { name: 'Registration open', value: 'registration_open' },
        ))
        .addStringOption((option) => option.setName('description').setDescription('Short tournament description.').setMaxLength(500))
        .addStringOption((option) => option.setName('starts_at').setDescription('Start time in ISO 8601, e.g. 2026-12-20T16:00:00Z.'))
        .addStringOption((option) => option.setName('deadline').setDescription('Registration deadline in ISO 8601.'))
        .addIntegerOption((option) => option.setName('max_teams').setDescription('Maximum number of teams.').setMinValue(1)))
      .addSubcommand((subcommand) => subcommand.setName('update').setDescription('Update a tournament.')
        .addIntegerOption((option) => option.setName('id').setDescription('Tournament ID.').setMinValue(1).setRequired(true))
        .addStringOption((option) => option.setName('name').setDescription('New tournament name.').setMaxLength(120))
        .addStringOption((option) => option.setName('status').setDescription('New status.').addChoices(
          { name: 'Upcoming', value: 'upcoming' },
          { name: 'Registration open', value: 'registration_open' },
          { name: 'In progress', value: 'in_progress' },
          { name: 'Completed', value: 'completed' },
          { name: 'Cancelled', value: 'cancelled' },
        ))
        .addStringOption((option) => option.setName('description').setDescription('New description.').setMaxLength(500))
        .addStringOption((option) => option.setName('starts_at').setDescription('New start time in ISO 8601.'))
        .addStringOption((option) => option.setName('deadline').setDescription('New deadline in ISO 8601.'))
        .addIntegerOption((option) => option.setName('max_teams').setDescription('New team limit.').setMinValue(1))))
    .addSubcommandGroup((group) => group.setName('team').setDescription('View teams.')
      .addSubcommand((subcommand) => subcommand.setName('list').setDescription('List teams and roster sizes.'))
      .addSubcommand((subcommand) => subcommand.setName('view').setDescription('View a team roster.')
        .addIntegerOption((option) => option.setName('id').setDescription('Team ID.').setMinValue(1).setRequired(true))))
    .addSubcommandGroup((group) => group.setName('registration').setDescription('Manage tournament registrations.')
      .addSubcommand((subcommand) => subcommand.setName('list').setDescription('List registrations for a tournament.')
        .addIntegerOption((option) => option.setName('tournament_id').setDescription('Tournament ID.').setMinValue(1).setRequired(true)))
      .addSubcommand((subcommand) => subcommand.setName('add').setDescription('Register an existing team.')
        .addIntegerOption((option) => option.setName('tournament_id').setDescription('Tournament ID.').setMinValue(1).setRequired(true))
        .addIntegerOption((option) => option.setName('team_id').setDescription('Team ID.').setMinValue(1).setRequired(true)))
      .addSubcommand((subcommand) => subcommand.setName('status').setDescription('Change a registration status.')
        .addIntegerOption((option) => option.setName('registration_id').setDescription('Registration ID.').setMinValue(1).setRequired(true))
        .addStringOption((option) => option.setName('status').setDescription('New status.').setRequired(true).addChoices(
          { name: 'Pending', value: 'pending' },
          { name: 'Approved', value: 'approved' },
          { name: 'Rejected', value: 'rejected' },
          { name: 'Withdrawn', value: 'withdrawn' },
        ))))
    .addSubcommandGroup((group) => group.setName('player').setDescription('Update player records.')
      .addSubcommand((subcommand) => subcommand.setName('update').setDescription('Update a player name, MMR, or linked IDs.')
        .addIntegerOption((option) => option.setName('id').setDescription('Player ID.').setMinValue(1).setRequired(true))
        .addStringOption((option) => option.setName('display_name').setDescription('New Dota name.').setMaxLength(120))
        .addIntegerOption((option) => option.setName('mmr').setDescription('New MMR.').setMinValue(0))
        .addStringOption((option) => option.setName('discord_id').setDescription('Discord user ID.'))
        .addStringOption((option) => option.setName('steam_id').setDescription('Steam ID.'))))
    .addSubcommandGroup((group) => group.setName('panel').setDescription('Publish the public registration message.')
      .addSubcommand((subcommand) => subcommand.setName('setup').setDescription('Post a persistent registration button in a channel.')
        .addChannelOption((option) => option.setName('channel').setDescription('Text channel for the registration panel.')
          .addChannelTypes(ChannelType.GuildText).setRequired(true)))),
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

function parseIsoDate(value, label) {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`${label} must be a valid ISO 8601 date/time.`);
  return date.toISOString();
}

function safeText(value, maxLength = 500) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').slice(0, maxLength);
}

function helpMessage() {
  return [
    '**ProNoobs bot commands**',
    '`/register` — choose an open tournament and register your team.',
    'Click **Start registration** in the register channel to begin without a slash command.',
    '`/team` — view your captain team and add an unlinked teammate.',
    '`/help` — show this command list.',
    '',
    '**Server admins** (Manage Server or Administrator)',
    '`/admin tournament list|create|update` — create and manage tournaments.',
    '`/admin team list|view` — inspect teams and rosters.',
    '`/admin registration list|add|status` — review and manage entries.',
    '`/admin player update` — correct a player record.',
    '`/admin panel setup` — post the persistent registration button in a channel.',
  ].join('\n');
}

async function beginRegistration(interaction) {
  await interaction.deferReply({ ephemeral: true });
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

async function runAdminCommand(interaction) {
  if (!isAdmin(interaction)) {
    await interaction.reply({ content: 'This command is limited to server admins with Manage Server or Administrator permission.', ephemeral: true });
    return;
  }

  await interaction.deferReply({ ephemeral: true });
  const group = interaction.options.getSubcommandGroup();
  const subcommand = interaction.options.getSubcommand();

  if (group === 'tournament' && subcommand === 'list') {
    const tournaments = await api('/tournaments');
    if (!tournaments.length) return interaction.editReply('No tournaments exist yet. Create the first one with `/admin tournament create`.');
    const lines = tournaments.slice(0, 25).map((tournament) => {
      const deadline = tournament.registration_deadline
        ? ` · deadline ${new Date(tournament.registration_deadline).toISOString()}` : '';
      return `**#${tournament.id} ${safeText(tournament.name, 100)}** — \`${tournament.status}\`${deadline}`;
    });
    return interaction.editReply({ content: lines.join('\n').slice(0, 1900), allowedMentions: { parse: [] } });
  }

  if (group === 'tournament' && subcommand === 'create') {
    const payload = {
      name: interaction.options.getString('name', true),
      description: interaction.options.getString('description') || '',
      status: interaction.options.getString('status') || 'upcoming',
      startsAt: parseIsoDate(interaction.options.getString('starts_at'), 'Start time') || null,
      registrationDeadline: parseIsoDate(interaction.options.getString('deadline'), 'Registration deadline') || null,
      maxTeams: interaction.options.getInteger('max_teams'),
    };
    const tournament = await api('/tournaments', { method: 'POST', body: JSON.stringify(payload) });
    return interaction.editReply(`Created tournament **#${tournament.id} ${safeText(tournament.name, 100)}** with status \`${tournament.status}\`. Use \`/admin tournament update\` to open registration when ready.`);
  }

  if (group === 'tournament' && subcommand === 'update') {
    const id = interaction.options.getInteger('id', true);
    const payload = {};
    const name = interaction.options.getString('name');
    const description = interaction.options.getString('description');
    const status = interaction.options.getString('status');
    const startsAt = interaction.options.getString('starts_at');
    const deadline = interaction.options.getString('deadline');
    const maxTeams = interaction.options.getInteger('max_teams');
    if (name !== null) payload.name = name;
    if (description !== null) payload.description = description;
    if (status !== null) payload.status = status;
    if (startsAt !== null) payload.startsAt = parseIsoDate(startsAt, 'Start time');
    if (deadline !== null) payload.registrationDeadline = parseIsoDate(deadline, 'Registration deadline');
    if (maxTeams !== null) payload.maxTeams = maxTeams;
    if (!Object.keys(payload).length) return interaction.editReply('Choose at least one field to update.');
    const tournament = await api(`/tournaments/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
    return interaction.editReply(`Updated tournament **#${tournament.id} ${safeText(tournament.name, 100)}**. Status: \`${tournament.status}\`.`);
  }

  if (group === 'team' && subcommand === 'list') {
    const teams = await api('/teams');
    if (!teams.length) return interaction.editReply('No teams exist yet.');
    const lines = teams.slice(0, 25).map((team) => `**#${team.id} ${safeText(team.name, 100)}** — ${team.memberCount}/5 players`);
    return interaction.editReply({ content: lines.join('\n').slice(0, 1900), allowedMentions: { parse: [] } });
  }

  if (group === 'team' && subcommand === 'view') {
    const team = await api(`/teams/${interaction.options.getInteger('id', true)}`);
    return interaction.editReply({ embeds: [teamEmbed(team)], allowedMentions: { parse: [] } });
  }

  if (group === 'registration' && subcommand === 'list') {
    const tournamentId = interaction.options.getInteger('tournament_id', true);
    const registrations = await api(`/tournaments/${tournamentId}/registrations`);
    if (!registrations.length) return interaction.editReply(`No registrations for tournament #${tournamentId}.`);
    const lines = registrations.slice(0, 25).map((registration) =>
      `**#${registration.id} ${safeText(registration.team_name, 100)}** — \`${registration.status}\` (team #${registration.team_id})`,
    );
    return interaction.editReply({ content: lines.join('\n').slice(0, 1900), allowedMentions: { parse: [] } });
  }

  if (group === 'registration' && subcommand === 'add') {
    const tournamentId = interaction.options.getInteger('tournament_id', true);
    const teamId = interaction.options.getInteger('team_id', true);
    const registration = await api(`/tournaments/${tournamentId}/registrations`, {
      method: 'POST', body: JSON.stringify({ teamId }),
    });
    return interaction.editReply(`Registered team #${teamId} for tournament #${tournamentId}. Status: \`${registration.status}\`.`);
  }

  if (group === 'registration' && subcommand === 'status') {
    const id = interaction.options.getInteger('registration_id', true);
    const status = interaction.options.getString('status', true);
    const registration = await api(`/registrations/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
    return interaction.editReply(`Registration #${registration.id} is now \`${registration.status}\`.`);
  }

  if (group === 'player' && subcommand === 'update') {
    const id = interaction.options.getInteger('id', true);
    const payload = {};
    const displayName = interaction.options.getString('display_name');
    const mmr = interaction.options.getInteger('mmr');
    const discordId = interaction.options.getString('discord_id');
    const steamId = interaction.options.getString('steam_id');
    if (displayName !== null) payload.displayName = displayName;
    if (mmr !== null) payload.mmr = mmr;
    if (discordId !== null) payload.discordId = discordId;
    if (steamId !== null) payload.steamId = steamId;
    if (!Object.keys(payload).length) return interaction.editReply('Choose at least one player field to update.');
    const player = await api(`/players/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
    return interaction.editReply(`Updated player **#${player.id} ${safeText(player.display_name, 100)}** (${player.mmr} MMR).`);
  }

  if (group === 'panel' && subcommand === 'setup') {
    const channel = interaction.options.getChannel('channel', true);
    if (channel.guildId !== interaction.guildId || typeof channel.send !== 'function') {
      return interaction.editReply('Choose a text channel in this server.');
    }
    const panel = await channel.send({
      content: '**ProNoobs Tournament Registration**\nClick below to see open tournaments and register your team. The registration steps will be private to you.',
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('register:panel-start').setLabel('Start registration').setStyle(ButtonStyle.Primary),
      )],
      allowedMentions: { parse: [] },
    });
    return interaction.editReply(`Registration panel posted in <#${channel.id}>. Message ID: \`${panel.id}\`.`);
  }

  return interaction.editReply('That admin command is not implemented.');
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
      await interaction.reply({ content: helpMessage(), ephemeral: true, allowedMentions: { parse: [] } });
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === 'admin') {
      await runAdminCommand(interaction);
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
      await interaction.deferReply({ ephemeral: true });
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
        await interaction.reply({ content: 'This registration expired. Run `/register` again.', ephemeral: true });
        return;
      }
      const captainMmr = Number(interaction.fields.getTextInputValue('captainMmr'));
      if (!Number.isInteger(captainMmr) || captainMmr < 0) {
        await interaction.reply({ content: 'MMR must be a non-negative whole number. Run `/register` again to retry.', ephemeral: true });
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
        ephemeral: true,
      });
      return;
    }

    if (interaction.isButton() && interaction.customId === 'register:accept-agreement') {
      const pending = pendingRegistrations.get(interaction.user.id);
      if (!pending?.team) {
        await interaction.reply({ content: 'This registration expired. Run `/register` again.', ephemeral: true });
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
        await interaction.reply({ content: 'MMR must be a non-negative whole number. Use `/team` to try again.', ephemeral: true });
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
      await interaction.reply({ content: 'Teammate added.', embeds: [teamEmbed(team)], ephemeral: true });
    }
  } catch (error) {
    console.error(`Interaction failed (${interaction.id}):`, errorMessage(error));
    const message = errorMessage(error);
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp({ content: message, ephemeral: true }).catch(() => {});
    } else {
      await interaction.reply({ content: message, ephemeral: true }).catch(() => {});
    }
  }
});

client.on('error', (error) => console.error('Discord client error:', error.message));
client.login(process.env.DISCORD_BOT_TOKEN);
