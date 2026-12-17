const { startCommunityPosts, plain } = require('./community-posts');
const { createCommunityPanel } = require('./community-panel');
const { pagedMenu, turnPage } = require('./paged-menu');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  EmbedBuilder,
  GatewayIntentBits,
  Partials,
  ModalBuilder,
  MessageFlags,
  PermissionFlagsBits,
  REST,
  Routes,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
} = require('discord.js');
const { createAdminPanel } = require('./admin-panel');
const { createActivityLog } = require('./activity-log');
const { startWebJobs } = require('./web-jobs');
const { withDashboard } = require('./admin-navigation');

const required = ['DISCORD_BOT_TOKEN', 'DISCORD_CLIENT_ID', 'ADMIN_API_KEY'];
for (const name of required) {
  if (!process.env[name]) throw new Error(`Missing required environment variable: ${name}`);
}

const apiBase = (process.env.API_BASE_URL || 'http://127.0.0.1:3000/api').replace(/\/$/, '');
const pendingRegistrations = new Map();
const pendingLinkedMembers = new Map();
const commands = [
  new SlashCommandBuilder().setName('help').setDescription('Show available ProNoobs bot commands.'),
  new SlashCommandBuilder().setName('register').setDescription('Register your team for an open tournament.'),
  new SlashCommandBuilder().setName('team').setDescription('View and manage your ProNoobs team.'),
  new SlashCommandBuilder().setName('team-logo').setDescription('Upload a logo for your team.')
    .addAttachmentOption((option) => option.setName('image').setDescription('PNG, JPEG, or WebP image up to 5 MB.').setRequired(true)),
  new SlashCommandBuilder()
    .setName('admin')
    .setDescription('Publish the admin or registration button panel.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommandGroup((group) => group.setName('panel').setDescription('Publish the staff or public panel.')
      .addSubcommand((subcommand) => subcommand.setName('setup').setDescription('Post a persistent tournament panel in a channel.')
        .addChannelOption((option) => option.setName('channel').setDescription('Text channel for the registration panel.')
          .addChannelTypes(ChannelType.GuildText).setRequired(true))
        .addStringOption((option) => option.setName('type').setDescription('Choose which panel to post.')
          .setRequired(true).addChoices(
            { name: 'Registration panel', value: 'registration' },
            { name: 'Admin dashboard', value: 'admin' },
            { name: 'Prize channel', value: 'prizes' },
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

async function uploadTeamLogo(teamId, attachment) {
  const image = await fetch(attachment.url, { signal: AbortSignal.timeout(10_000) });
  if (!image.ok) throw new Error('Could not download that image from Discord. Please try again.');
  const form = new FormData();
  form.append('logo', await image.blob(), attachment.name || 'team-logo');
  const response = await fetch(`${apiBase}/teams/${teamId}/logo`, {
    method: 'PUT',
    headers: { 'X-API-Key': process.env.ADMIN_API_KEY },
    body: form,
    signal: AbortSignal.timeout(20_000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Logo upload failed (${response.status}).`);
  return data;
}

function errorMessage(error) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

function teamEmbed(team, tournament = null) {
  const members = team.members || [];
  const captain = members.find((member) => member.isCaptain);
  const teammates = members.filter((member) => !member.isCaptain);
  const averageMmr = members.length
    ? Math.round(members.reduce((sum, member) => sum + member.mmr, 0) / members.length)
    : 0;
  const roster = [
    captain ? `👑 **Captain**\n**${captain.displayName}** · 🏅 ${captain.mmr.toLocaleString()} MMR` : null,
    `👥 **Teammates · ${teammates.length}**\n${teammates.length
      ? teammates.map((member) => `• **${member.displayName}** · 🏅 ${member.mmr.toLocaleString()} MMR`).join('\n')
      : '_No teammates added yet._'}`,
  ].filter(Boolean).join('\n\n');
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`🛡️ ${team.name}`)
    .setDescription(roster)
    .addFields(
      { name: '👥 Roster', value: `${team.memberCount}/${team.maxMembers} players`, inline: false },
      { name: '📊 Average MMR', value: members.length ? `${averageMmr.toLocaleString()} MMR` : '—', inline: false },
      { name: '🔎 Team status', value: team.recruiting ? '🟢 Recruiting teammates' : '✅ Full roster', inline: false },
    )
    .setFooter({ text: `Team #${team.id} · 👑 Captain · 👥 Teammates` });
  if (team.logoUrl) embed.setThumbnail(new URL(team.logoUrl, apiBase).toString());

  if (tournament) {
    const startsAt = tournament.startsAt || tournament.starts_at;
    const registrationDeadline = tournament.registrationDeadline || tournament.registration_deadline;
    const placesLeft = tournament.spotsRemaining !== undefined
      ? (tournament.spotsRemaining === null ? 'No team limit' : String(tournament.spotsRemaining))
      : (tournament.max_teams == null ? 'No team limit' : '—');
    embed.addFields(
      { name: '🏆 Tournament', value: tournament.name, inline: false },
      { name: '📅 Starts', value: startsAt ? new Date(startsAt).toLocaleString() : 'Date to be announced', inline: false },
      { name: '🎟️ Places left', value: placesLeft, inline: false },
      { name: '⏰ Registration closes', value: registrationDeadline ? new Date(registrationDeadline).toLocaleString() : 'No deadline', inline: false },
    );
  }
  return embed;
}

function registrationReviewPayload(team, tournament) {
  const rosterLines = (team.members || []).map((member) => `${member.isCaptain ? '👑 **Captain**' : '👥 Teammate'} · **${member.displayName}** · 🏅 ${member.mmr.toLocaleString()} MMR`);
  const description = rosterLines.length ? rosterLines.join('\n') : 'No roster members are listed yet.';
  const review = new EmbedBuilder()
    .setColor(0x22a06b)
    .setTitle('Review your registration')
    .setDescription(description)
    .addFields(
      { name: '🏆 Tournament', value: tournament.name, inline: false },
      { name: '👥 Roster', value: `${team.memberCount}/5 players`, inline: false },
      { name: '📜 Captain agreement', value: team.captainAgreementAccepted ? '✅ Accepted' : '⚠️ Not accepted', inline: false },
    )
    .setFooter({ text: 'Registration is submitted only when you press Confirm registration.' });
  return {
    content: 'Check the tournament and team details below.',
    embeds: [review],
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`register:submit:${team.id}:${tournament.id}`).setLabel('Confirm registration').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`register:review-roster:${team.id}:${tournament.id}`).setLabel('Edit roster').setStyle(ButtonStyle.Secondary),
      ),
    ],
  };
}

function registrationOpen(tournament) {
  return tournament?.status === 'registration_open' &&
    (!tournament.registration_deadline || Date.parse(tournament.registration_deadline) > Date.now());
}

async function getRegistrationStatus(interaction, teamId, tournamentId) {
  const { status } = await api(`/discord/teams/${teamId}/registrations/${tournamentId}?actorDiscordId=${encodeURIComponent(interaction.user.id)}`);
  return status;
}

function registrationStatusPayload(team, tournament, status, notice = '') {
  const label = { pending: 'Pending review', approved: 'Approved', rejected: 'Rejected', withdrawn: 'Withdrawn' }[status];
  return {
    content: [notice, `**Registration status · ${plain(tournament.name)}**`, `Status: **${label}**`].filter(Boolean).join('\n'),
    embeds: [teamEmbed(team, tournament)],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('register:panel-mine').setLabel('Manage roster').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`register:status:${team.id}:${tournament.id}`).setLabel('Refresh status').setStyle(ButtonStyle.Primary),
    )],
    allowedMentions: { parse: [] },
  };
}

function registrationClosedPayload() {
  return {
    content: 'Tournament registration is closed.', embeds: [],
    components: [new ActionRowBuilder().addComponents(new ButtonBuilder()
      .setCustomId('register:panel-mine').setLabel('Manage roster').setStyle(ButtonStyle.Secondary))],
  };
}

async function ensureGuildRole(guild, name, reason) {
  const existing = guild.roles.cache.find((role) => role.name.toLocaleLowerCase() === name.toLocaleLowerCase());
  return existing || guild.roles.create({ name, reason });
}

async function removeTeamRole(guild, teamId, discordId) {
  const member = await guild.members.fetch(discordId);
  const roles = member.roles.cache.filter((role) => role.name.startsWith('Team · ') && role.name.endsWith(` (#${teamId})`));
  for (const role of roles.values()) await member.roles.remove(role);
}

async function assignTeamRoles(guild, teamId, previousDiscordId) {
  const team = await api(`/discord/teams/${teamId}`);
  const safeTeamName = team.name.replace(/[\r\n]/g, ' ').slice(0, 65).trim();
  const roleName = `Team · ${safeTeamName} (#${team.id})`;
  const existing = guild.roles.cache.find(role => role.name.startsWith('Team · ') && role.name.endsWith(` (#${team.id})`));
  const teamRole = existing || await ensureGuildRole(guild, roleName, `ProNoobs team ${team.id}`);
  const captainRole = await ensureGuildRole(
    guild,
    process.env.DISCORD_CAPTAIN_ROLE_NAME || 'Team Captain',
    'ProNoobs team captain role',
  );
  const members = team.members || [];
  const roleResults = await Promise.allSettled(members
    .filter((member) => member.discordId)
    .map(async (member) => {
      const guildMember = await guild.members.fetch(member.discordId);
      await guildMember.roles.add(teamRole, `ProNoobs team ${team.id}`);
      if (member.isCaptain) await guildMember.roles.add(captainRole, 'ProNoobs team captain');
    }));
  if (previousDiscordId && !members.some((member) => member.discordId === previousDiscordId)) {
    roleResults.push(...await Promise.allSettled([removeTeamRole(guild, teamId, previousDiscordId)]));
  }
  const failed = roleResults.filter((result) => result.status === 'rejected');
  return { assigned: roleResults.length - failed.length, failed: failed.length };
}

function rosterStepComponents(team, tournamentId = '') {
  const context = tournamentId ? `:${tournamentId}` : '';
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`team:select-member:${team.id}${context}`).setLabel('Add server member').setStyle(ButtonStyle.Primary).setDisabled(team.memberCount >= 5),
    new ButtonBuilder().setCustomId(`team:add:${team.id}${context}`).setLabel('Add unlinked teammate').setStyle(ButtonStyle.Secondary).setDisabled(team.memberCount >= 5),
    new ButtonBuilder().setCustomId(`team:edit:${team.id}${context}`).setLabel('Edit team').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`team:logo-help:${team.id}${context}`).setLabel('Change logo').setStyle(ButtonStyle.Secondary),
    ...(tournamentId ? [new ButtonBuilder().setCustomId(`register:review:${team.id}:${tournamentId}`).setLabel('Review & register').setStyle(ButtonStyle.Success)] : []),
  ), new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`team:player:${team.id}${context}`)
    .setPlaceholder('Manage a roster member').addOptions(team.members.map(m => ({ label: m.displayName.slice(0,100), value: String(m.id) })))),
  new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`club:contact:${team.id}`)
    .setLabel('Recruiting contact').setStyle(ButtonStyle.Secondary))];
}

async function showRosterStep(interaction, teamId, tournamentId = '', notice = '') {
  const team = await api(`/discord/teams/${teamId}`);
  const tournament = tournamentId ? await api(`/tournaments/${tournamentId}`) : null;
  await interaction.editReply({
    content: `${notice ? `${notice}\n` : ''}${tournament
      ? '🧩 **Roster setup**\nAdd teammates from this server or enter off-server players by name. You can keep recruiting after registration.'
      : '🧩 **Team roster**\nAdd server members or enter teammates who are not in this server.'}`,
    embeds: [teamEmbed(team, tournament)],
    components: rosterStepComponents(team, tournamentId),
  });
}

function isAdmin(interaction) {
  return Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) ||
    interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild));
}

function helpMessage() {
  return [
    '👋 **Welcome to ProNoobs Dota!**',
    '**Register for the current tournament** — review your roster, then confirm.',
    '**Manage my team** — create a team, edit players, or upload a logo even when registration is closed.',
    '**Browse teams** — view rosters and recruiting status.',
    '**Find a team** — browse recruiting teams or list yourself as a solo player.',
    'Staff can publish the public and staff panels with `/admin panel setup`.',
  ].join('\n');
}

async function beginRegistration(interaction) {
  const [tournament, teams] = await Promise.all([
    api('/tournaments/current'),
    api(`/discord/teams/mine?discordId=${encodeURIComponent(interaction.user.id)}`),
  ]);
  const team = teams[0];
  if (tournament && team) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const status = await getRegistrationStatus(interaction, team.id, tournament.id);
    if (status) return interaction.editReply(registrationStatusPayload(team, tournament, status));
    if (registrationOpen(tournament)) return showRosterStep(interaction, team.id, tournament.id);
  }
  if (!registrationOpen(tournament)) {
    const method = tournament && team ? 'editReply' : 'reply';
    await interaction[method]({
      embeds: [new EmbedBuilder()
        .setColor(0xf0ad4e)
        .setTitle('No registrations open right now')
        .setDescription('The current tournament is not accepting teams right now. Please check back soon.')
        .setFooter({ text: 'Your team details have not been submitted.' })],
      components: [new ActionRowBuilder().addComponents(new ButtonBuilder()
        .setCustomId('register:panel-mine').setLabel('Manage my team').setStyle(ButtonStyle.Secondary))],
      ...(method === 'reply' ? { flags: MessageFlags.Ephemeral } : {}),
    });
    return;
  }
  pendingRegistrations.set(interaction.user.id, { tournamentId: tournament.id });
  await interaction.showModal(registrationModal(tournament.name));
}

const activity = createActivityLog(api);
const communityPanel = createCommunityPanel(api, activity);
const adminPanel = createAdminPanel({ api, teamEmbed, activity });

async function runAdminCommand(interaction) {
  if (!isAdmin(interaction)) {
    await interaction.reply({ content: 'This command is limited to server admins with Manage Server or Administrator permission.', flags: MessageFlags.Ephemeral });
    return;
  }
  return adminPanel.publish(interaction);
}

function registrationModal(tournamentName) {
  return new ModalBuilder()
    .setCustomId('register:team-details')
    .setTitle(tournamentName ? `Join ${String(tournamentName).slice(0, 38)}` : 'Create your team')
    .addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('teamName').setLabel('Team name').setStyle(TextInputStyle.Short).setMaxLength(80).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('captainName').setLabel('Your Dota name').setStyle(TextInputStyle.Short).setMaxLength(80).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('captainMmr').setLabel('Your MMR').setStyle(TextInputStyle.Short).setMaxLength(8).setRequired(true)),
    );
}

function agreementPrompt() {
  return {
    embeds: [new EmbedBuilder()
      .setColor(0xf0ad4e)
      .setTitle('Captain agreement')
      .setDescription('By continuing, you take responsibility for your team, agree to follow tournament rules and fair-play MMR limits, treat players respectfully, and communicate with organizers.')
      .setFooter({ text: 'Accepting saves your team. Tournament registration is a separate step.' })],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('register:accept-agreement').setLabel('Accept and continue').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('register:cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
    )],
    flags: MessageFlags.Ephemeral,
  };
}

function registrationMemberChoices(team) {
  const full = team.members.length >= 4;
  const roster = [`${plain(team.captainDisplayName)} · Captain`, ...team.members.map((member) => plain(member.displayName))];
  return {
    content: `**Draft roster · ${roster.length}/5 players**\n${roster.join('\n')}`,
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('register:add-server-member').setLabel('Search server members').setStyle(ButtonStyle.Primary).setDisabled(full),
      new ButtonBuilder().setCustomId('register:add-off-server-member').setLabel('Enter off-server teammate').setStyle(ButtonStyle.Secondary).setDisabled(full),
      new ButtonBuilder().setCustomId('register:finish-teammates').setLabel('Review captain agreement').setStyle(ButtonStyle.Success),
    )],
    allowedMentions: { parse: [] },
    flags: MessageFlags.Ephemeral,
  };
}

function registrationMemberSelect() {
  const select = new UserSelectMenuBuilder()
    .setCustomId('register:server-member-selected')
    .setPlaceholder('Search for a Discord server member')
    .setMinValues(1)
    .setMaxValues(1);
  return {
    content: 'Search for and select a server member. You’ll enter their Dota name, MMR, and optional Dota Friend ID next.',
    components: [new ActionRowBuilder().addComponents(select), new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('register:back-to-draft').setLabel('Back to roster').setStyle(ButtonStyle.Secondary),
    )],
  };
}

function registrationTeammateModal() {
  return new ModalBuilder()
    .setCustomId('register:first-teammate')
    .setTitle('Add a teammate (optional)')
    .addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('displayName').setLabel('Teammate Dota name').setStyle(TextInputStyle.Short).setMaxLength(80).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('mmr').setLabel('Teammate MMR').setStyle(TextInputStyle.Short).setMaxLength(8).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('dotaFriendId').setLabel('Dota Friend ID (optional)').setStyle(TextInputStyle.Short).setMaxLength(32).setRequired(false)),
    );
}

function addMemberModal(teamId, tournamentId = '') {
  return new ModalBuilder()
    .setCustomId(`team:add-member:${teamId}:${tournamentId}`)
    .setTitle('Add a teammate')
    .addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('displayName').setLabel('Teammate Dota name').setStyle(TextInputStyle.Short).setMaxLength(80).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('mmr').setLabel('Teammate MMR').setStyle(TextInputStyle.Short).setMaxLength(8).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('dotaFriendId').setLabel('Dota Friend ID (optional)').setStyle(TextInputStyle.Short).setMaxLength(32).setRequired(false)),
    );
}

function linkedMemberModal() {
  return new ModalBuilder()
    .setCustomId('team:add-linked-member-submit')
    .setTitle('Add selected teammate')
    .addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('displayName').setLabel('Teammate Dota name').setStyle(TextInputStyle.Short).setMaxLength(80).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('mmr').setLabel('Teammate MMR').setStyle(TextInputStyle.Short).setMaxLength(8).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('dotaFriendId').setLabel('Dota Friend ID (optional)').setStyle(TextInputStyle.Short).setMaxLength(32).setRequired(false)),
    );
}

function editTeamModal(team, tournamentId = '') {
  return new ModalBuilder()
    .setCustomId(`team:edit-submit:${team.id}${tournamentId ? `:${tournamentId}` : ''}`)
    .setTitle('Edit team details')
    .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder()
      .setCustomId('name').setLabel('Team name').setStyle(TextInputStyle.Short).setMaxLength(80).setRequired(true).setValue(team.name.slice(0, 80))));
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

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.DirectMessages], partials: [Partials.Channel] });

client.once('ready', (readyClient) => {
  startCommunityPosts(readyClient, api);
  startWebJobs(readyClient, api, assignTeamRoles, createActivityLog(api));
  registerTournamentCommands(readyClient).catch((error) => {
    console.error('Could not register Discord slash commands:', error.message);
    process.exitCode = 1;
  });
});

client.on('interactionCreate', async (interaction) => {
  try {
    if (interaction.isChatInputCommand() && interaction.commandName === 'help') {
      await interaction.reply({
        content: helpMessage(), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] },
        components: [new ActionRowBuilder().addComponents(new ButtonBuilder()
          .setCustomId('club:find').setLabel('Find a team').setStyle(ButtonStyle.Primary))],
      });
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === 'admin') {
      await runAdminCommand(interaction);
      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith('list:')) return await turnPage(interaction, isAdmin);

    if (interaction.customId?.startsWith('club:')) return await communityPanel(interaction);

    if ((interaction.isMessageComponent() || interaction.isModalSubmit()) &&
        interaction.customId.startsWith('admin:')) {
      if (!isAdmin(interaction)) {
        await interaction.reply({ content: 'This admin panel is limited to server admins.', flags: MessageFlags.Ephemeral });
        return;
      }
      const handled = interaction.customId.startsWith('admin:club:') ? await communityPanel(interaction) : await adminPanel.handle(interaction);
      if (handled === false) await interaction.reply(withDashboard({ content: 'That panel action is no longer available. Reopen the admin dashboard.', flags: MessageFlags.Ephemeral }));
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

    if (interaction.isButton() && interaction.customId === 'register:panel-teams') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const teams = await api('/teams');
      if (!teams.length) {
        await interaction.editReply({ content: 'No teams are listed yet. Be the first to register!', components: [] });
        return;
      }
      const menu = pagedMenu(interaction.user.id, 'register:panel:team-select', 'Choose a team to view its roster', teams.map((team) => ({
          label: String(team.name).slice(0, 100),
          description: `${team.memberCount}/5 players · ${team.recruiting ? 'Recruiting' : 'Full roster'}`.slice(0, 100),
          value: String(team.id),
        })));
      await interaction.editReply({
        embeds: [new EmbedBuilder().setColor(0x5865f2).setTitle('🛡️ Meet the teams').setDescription(`Browse ${teams.length} teams and their rosters.`)],
        components: menu,
      });
      return;
    }

    if (interaction.isButton() && interaction.customId === 'register:panel-tournaments') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const tournament = await api('/tournaments/current');
      if (!tournament) {
        await interaction.editReply({
          embeds: [new EmbedBuilder().setColor(0xf0ad4e).setTitle('No current tournament').setDescription('Check back soon, or browse teams while you wait.')],
          components: [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('register:panel-teams').setLabel('Browse teams').setStyle(ButtonStyle.Primary),
          )],
        });
        return;
      }
      await interaction.editReply({
        embeds: [new EmbedBuilder().setColor(0x5865f2).setTitle(`🏆 ${tournament.name.slice(0, 200)}`)
          .setDescription(tournament.description || 'The next battle is on the board.')
          .addFields({ name: 'Status', value: tournament.status.replace(/_/g, ' ') })],
        components: registrationOpen(tournament)
          ? [new ActionRowBuilder().addComponents(new ButtonBuilder()
            .setCustomId('register:panel-start').setLabel('Register now').setStyle(ButtonStyle.Success))]
          : [],
      });
      return;
    }

    if (interaction.isButton() && interaction.customId === 'register:panel-help') {
      await interaction.reply({
        embeds: [new EmbedBuilder().setColor(0x5865f2).setTitle('How tournament registration works')
          .setDescription('1️⃣ Create or open your team for the current tournament.\n2️⃣ Add server members or teammates by Dota name.\n3️⃣ Review your roster and confirm. You can keep recruiting afterward.')],
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('register:panel-start').setLabel('Start registration').setStyle(ButtonStyle.Success),
        )],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if ((interaction.isChatInputCommand() && interaction.commandName === 'team') || (interaction.isButton() && interaction.customId === 'register:panel-mine')) {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const teams = await api(`/discord/teams/mine?discordId=${encodeURIComponent(interaction.user.id)}`);
      const team = teams[0];
      if (!team) {
        await interaction.editReply({ content: 'You do not have a team yet.', components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('team:create').setLabel('Create my team').setStyle(ButtonStyle.Primary))] });
        return;
      }
      await showRosterStep(interaction, team.id);
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === 'team-logo') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const teams = await api(`/discord/teams/mine?discordId=${encodeURIComponent(interaction.user.id)}`);
      const team = teams[0];
      if (!team) {
        await interaction.editReply('You do not have a team yet. Choose Manage my team on the registration panel first.');
        return;
      }
      await uploadTeamLogo(team.id, interaction.options.getAttachment('image', true));
      await showRosterStep(interaction, team.id, '', `✅ Logo updated for **${team.name}**.`);
      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith('team:edit:')) {
      const [, , teamId, tournamentId = ''] = interaction.customId.split(':');
      const teams = await api(`/discord/teams/mine?discordId=${encodeURIComponent(interaction.user.id)}`);
      const team = teams.find((item) => String(item.id) === teamId);
      if (!team) {
        await interaction.reply({ content: 'Only the team captain can edit these details.', flags: MessageFlags.Ephemeral });
        return;
      }
      await interaction.showModal(editTeamModal(team, tournamentId));
      return;
    }

    if (interaction.isButton() && interaction.customId === 'team:create') {
      pendingRegistrations.set(interaction.user.id, {});
      await interaction.showModal(registrationModal());
      return;
    }
    if (interaction.isButton() && interaction.customId.startsWith('team:logo-help:')) {
      const [, , teamId, tournamentId = ''] = interaction.customId.split(':');
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const mine = await api('/discord/teams/mine?discordId=' + interaction.user.id);
      if (!mine.some(t => String(t.id) === teamId)) return await interaction.editReply('Only the captain can upload this logo.');
      const dm = await interaction.user.createDM();
      const prompt = await dm.send('Reply directly to this message within five minutes with one PNG, JPEG, or WebP logo (up to 5 MB).').catch(() => null);
      if (!prompt) return await interaction.editReply('Enable direct messages from this server and choose Change logo again, or use /team-logo with an attachment.');
      await interaction.editReply('Open your direct messages and reply to the logo request with an image.');
      const messages = await dm.awaitMessages({ filter: m => m.author.id === interaction.user.id && m.reference?.messageId === prompt.id, max: 1, time: 300000 });
      const file = messages.first()?.attachments.first();
      if (!file || messages.first().attachments.size !== 1 || file.size > 5 * 1024 * 1024) return await interaction.editReply('No valid image received. Choose Change logo to try again.');
      await uploadTeamLogo(teamId, file);
      await showRosterStep(interaction, teamId, tournamentId, 'Logo updated.');
      return;
    }
    if (interaction.isStringSelectMenu() && interaction.customId.startsWith('team:player:')) {
      const [, , teamId, event = ''] = interaction.customId.split(':');
      const playerId = interaction.values[0];
      const team = await api('/teams/' + teamId);
      const member = team.members.find(m => String(m.id) === playerId);
      if (!member) throw new Error('This player has left the team. Reopen Manage my team.');
      await interaction.reply({ flags: MessageFlags.Ephemeral, content: member.displayName + ' · ' + member.mmr + ' MMR', components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`team:modify:${teamId}:${playerId}:${event}`).setLabel('Edit player').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(`team:remove:${teamId}:${playerId}:${event}`).setLabel('Remove teammate').setStyle(ButtonStyle.Danger).setDisabled(member.isCaptain),
        new ButtonBuilder().setCustomId(`team:back:${teamId}:${event}`).setLabel('Back to roster').setStyle(ButtonStyle.Secondary))] });
      return;
    }
    if (interaction.isButton() && interaction.customId.startsWith('team:modify:')) {
      const [, , teamId, playerId, event = ''] = interaction.customId.split(':');
      const team = await api('/teams/' + teamId);
      const member = team.members.find(m => String(m.id) === playerId);
      if (!member) throw new Error('Reopen the roster to choose a current player.');
      await interaction.showModal(new ModalBuilder().setCustomId(`team:save-player:${teamId}:${playerId}:${event}`).setTitle('Edit player').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('name').setLabel('Dota name').setStyle(TextInputStyle.Short).setMaxLength(120).setValue(member.displayName).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('mmr').setLabel('MMR').setStyle(TextInputStyle.Short).setValue(String(member.mmr)).setRequired(true))));
      return;
    }
    if (interaction.isButton() && interaction.customId.startsWith('team:remove:')) {
      const [, , teamId, playerId, event = ''] = interaction.customId.split(':');
      await interaction.update({content:'Remove this teammate from the roster?', components:[new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`team:confirm-remove:${teamId}:${playerId}:${event}`).setLabel('Confirm removal').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(`team:back:${teamId}:${event}`).setLabel('Keep teammate').setStyle(ButtonStyle.Secondary))]});
      return;
    }
    if ((interaction.isModalSubmit() && interaction.customId.startsWith('team:save-player:')) ||
        (interaction.isButton() && interaction.customId.startsWith('team:confirm-remove:'))) {
      const [, , teamId, playerId, event = ''] = interaction.customId.split(':');
      await interaction.deferUpdate();
      const edit = interaction.isModalSubmit();
      const body = { actorDiscordId: interaction.user.id };
      if (edit) { body.displayName = interaction.fields.getTextInputValue('name').trim(); body.mmr = Number(interaction.fields.getTextInputValue('mmr')); }
      const before = edit ? null : await api('/discord/teams/' + teamId);
      const removed = before?.members.find(m => String(m.id) === playerId);
      await api(`/discord/teams/${teamId}/members/${playerId}`, {method: edit ? 'PATCH' : 'DELETE', body: JSON.stringify(body)});
      await activity(interaction, { title: edit ? '✏️ Roster player updated' : '➖ Teammate removed',
        description: `${edit ? body.displayName : removed?.displayName || 'Player'} · team #${teamId}`,
        kind: 'team', recordId: teamId });
      let notice = edit ? 'Player updated.' : 'Teammate removed.';
      if (removed?.discordId) {
        try {
          await removeTeamRole(interaction.guild, teamId, removed.discordId);
        } catch { notice += ' Ask staff to check the former teammate’s Discord role.'; }
      }
      await showRosterStep(interaction, teamId, event, notice);
      return;
    }
    if (interaction.isButton() && interaction.customId.startsWith('team:back:')) {
      const [, , teamId, event = ''] = interaction.customId.split(':');
      await interaction.deferUpdate(); await showRosterStep(interaction, teamId, event); return;
    }

    if (interaction.isModalSubmit() && interaction.customId.startsWith('team:edit-submit:')) {
      const [, , teamId, tournamentId = ''] = interaction.customId.split(':');
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      await api(`/discord/teams/${teamId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          actorDiscordId: interaction.user.id,
          name: interaction.fields.getTextInputValue('name').trim(),
        }),
      });
      await activity(interaction, { title: '✏️ Team renamed', description: interaction.fields.getTextInputValue('name').trim(), kind: 'team', recordId: teamId });
      await showRosterStep(interaction, teamId, tournamentId, '✅ Team name updated.');
      return;
    }

    if (interaction.isStringSelectMenu() && interaction.customId === 'register:tournament') {
      await beginRegistration(interaction);
      return;
    }

    if (interaction.isStringSelectMenu() && interaction.customId === 'register:panel:team-select') {
      await interaction.deferUpdate();
      const team = await api(`/teams/${interaction.values[0]}`);
      await interaction.editReply({
        content: 'Here’s the current roster. Team registration is started from the welcome card.',
        embeds: [teamEmbed(team)],
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('register:panel-teams').setLabel('Back to teams').setStyle(ButtonStyle.Secondary),
          new ButtonBuilder().setCustomId('register:panel-start').setLabel('Start registration').setStyle(ButtonStyle.Success),
        )],
      });
      return;
    }

    if (interaction.isStringSelectMenu() && interaction.customId === 'register:panel:tournament-select') {
      await beginRegistration(interaction);
      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith('register:create:')) {
      await beginRegistration(interaction);
      return;
    }

    if (interaction.isModalSubmit() && interaction.customId === 'register:team-details') {
      const pending = pendingRegistrations.get(interaction.user.id);
      if (!pending) {
        await interaction.reply({ content: 'This registration expired. Open the registration panel again.', flags: MessageFlags.Ephemeral });
        return;
      }
      const captainMmr = Number(interaction.fields.getTextInputValue('captainMmr'));
      if (!Number.isInteger(captainMmr) || captainMmr < 0) {
        await interaction.reply({ content: 'MMR must be a non-negative whole number. Open the registration panel again to retry.', flags: MessageFlags.Ephemeral });
        return;
      }
      pending.team = {
        name: interaction.fields.getTextInputValue('teamName').trim(),
        captainDisplayName: interaction.fields.getTextInputValue('captainName').trim(),
        captainMmr,
        members: [],
      };
      await interaction.reply(registrationMemberChoices(pending.team));
      return;
    }

    if (interaction.isButton() && interaction.customId === 'register:back-to-draft') {
      const team = pendingRegistrations.get(interaction.user.id)?.team;
      if (!team) return interaction.reply({ content: 'This registration expired. Open the registration panel again.', flags: MessageFlags.Ephemeral });
      const { flags, ...payload } = registrationMemberChoices(team);
      return interaction.update(payload);
    }

    if (interaction.isButton() && interaction.customId === 'register:add-server-member') {
      await interaction.update(registrationMemberSelect());
      return;
    }

    if (interaction.isButton() && interaction.customId === 'register:add-off-server-member') {
      await interaction.showModal(registrationTeammateModal());
      return;
    }

    if (interaction.isButton() && interaction.customId === 'register:finish-teammates') {
      await interaction.reply(agreementPrompt());
      return;
    }

    if (interaction.isUserSelectMenu() && interaction.customId === 'register:server-member-selected') {
      const pending = pendingRegistrations.get(interaction.user.id);
      if (!pending?.team) {
        await interaction.reply({ content: 'This registration expired. Open the registration panel again.', flags: MessageFlags.Ephemeral });
        return;
      }
      if (pending.team.members.length >= 4) {
        await interaction.reply({ content: 'Your team already has four teammates in addition to its captain.', flags: MessageFlags.Ephemeral });
        return;
      }
      const discordId = interaction.values[0];
      if (discordId === interaction.user.id) {
        await interaction.reply({ content: 'You are already listed as the captain. Choose another server member.', flags: MessageFlags.Ephemeral });
        return;
      }
      if (pending.team.members.some((member) => member.discordId === discordId)) {
        await interaction.reply({ content: 'That server member is already on this team. Choose someone else.', flags: MessageFlags.Ephemeral });
        return;
      }
      pendingLinkedMembers.set(interaction.user.id, { registration: true, discordId });
      await interaction.showModal(linkedMemberModal());
      return;
    }

    if (interaction.isModalSubmit() && interaction.customId === 'register:first-teammate') {
      const pending = pendingRegistrations.get(interaction.user.id);
      if (!pending?.team) {
        await interaction.reply({ content: 'This registration expired. Open the registration panel again.', flags: MessageFlags.Ephemeral });
        return;
      }
      const mmr = Number(interaction.fields.getTextInputValue('mmr'));
      const dotaFriendId = interaction.fields.getTextInputValue('dotaFriendId').trim();
      if (!Number.isInteger(mmr) || mmr < 0) {
        await interaction.reply({ content: 'Teammate MMR must be a non-negative whole number.', flags: MessageFlags.Ephemeral });
        return;
      }
      if (pending.team.members.length >= 4) {
        await interaction.reply({ content: 'A team can have up to four teammates in addition to its captain.', flags: MessageFlags.Ephemeral });
        return;
      }
      pending.team.members.push({
        displayName: interaction.fields.getTextInputValue('displayName').trim(),
        mmr,
        ...(dotaFriendId ? { steamId: dotaFriendId } : {}),
      });
      await interaction.reply(registrationMemberChoices(pending.team));
      return;
    }

    if (interaction.isModalSubmit() && interaction.customId === 'team:add-linked-member-submit' &&
        pendingLinkedMembers.get(interaction.user.id)?.registration) {
      const pending = pendingRegistrations.get(interaction.user.id);
      const selected = pendingLinkedMembers.get(interaction.user.id);
      if (!pending?.team || !selected) {
        pendingLinkedMembers.delete(interaction.user.id);
        await interaction.reply({ content: 'This registration expired. Open the registration panel again.', flags: MessageFlags.Ephemeral });
        return;
      }
      const mmr = Number(interaction.fields.getTextInputValue('mmr'));
      if (!Number.isInteger(mmr) || mmr < 0) {
        await interaction.reply({ content: 'Teammate MMR must be a non-negative whole number.', flags: MessageFlags.Ephemeral });
        return;
      }
      if (pending.team.members.length >= 4) {
        pendingLinkedMembers.delete(interaction.user.id);
        await interaction.reply({ content: 'A team can have up to four teammates in addition to its captain.', flags: MessageFlags.Ephemeral });
        return;
      }
      const dotaFriendId = interaction.fields.getTextInputValue('dotaFriendId').trim();
      pending.team.members.push({
        displayName: interaction.fields.getTextInputValue('displayName').trim(),
        mmr,
        discordId: selected.discordId,
        ...(dotaFriendId ? { steamId: dotaFriendId } : {}),
      });
      pendingLinkedMembers.delete(interaction.user.id);
      await interaction.reply(registrationMemberChoices(pending.team));
      return;
    }

    if (interaction.isButton() && interaction.customId === 'register:accept-agreement') {
      const pending = pendingRegistrations.get(interaction.user.id);
      if (!pending?.team) {
        await interaction.reply({ content: 'This registration expired. Open the registration panel again.', flags: MessageFlags.Ephemeral });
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
          members: pending.team.members,
        }),
      });
      await activity(interaction, { title: '🛡️ New team created', description: `${team.name} · ${team.memberCount}/5 players`, kind: 'team', recordId: team.id });
      pendingRegistrations.delete(interaction.user.id);
      let roleNote = 'Team and captain roles are ready.';
      try {
        const roles = await assignTeamRoles(interaction.guild, team.id);
        if (roles.failed) roleNote = 'Roles created; one or more member assignments need an admin to check Manage Roles and role order.';
      } catch (error) {
        console.error(`Role assignment failed for new team ${team.id}:`, error);
        roleNote = 'Discord roles could not be set up. Ask an admin to check Manage Roles and the bot role position.';
      }
      await interaction.editReply({
        content: `**Team created · ${team.memberCount}/5 players**\n${roleNote}\nYour team is saved. ${pending.tournamentId ? 'Review and confirm to enter the tournament.' : 'Choose Register for a tournament when an event opens.'}`,
        embeds: [teamEmbed(team, pending.tournamentId ? await api(`/tournaments/${pending.tournamentId}`) : null)],
        components: rosterStepComponents(team, pending.tournamentId),
      });
      return;
    }

    if (interaction.isButton() && interaction.customId === 'register:cancel') {
      pendingRegistrations.delete(interaction.user.id);
      await interaction.update({ content: 'Registration cancelled.', components: [] });
      return;
    }

    if (interaction.isButton() && /^register:(review|status):/.test(interaction.customId)) {
      const [, , teamId, tournamentId] = interaction.customId.split(':');
      await interaction.deferUpdate();
      const [status, team, tournament] = await Promise.all([
        getRegistrationStatus(interaction, teamId, tournamentId),
        api(`/teams/${teamId}`), api(`/tournaments/${tournamentId}`),
      ]);
      if (status) return interaction.editReply(registrationStatusPayload(team, tournament, status));
      if (!registrationOpen(tournament)) return interaction.editReply(registrationClosedPayload());
      await interaction.editReply(registrationReviewPayload(team, tournament));
      return;
    }

    // Older ephemeral registration prompts used this button to submit directly.
    // Keep it safe after deployment by routing it into the new roster/review flow.
    if (interaction.isButton() && interaction.customId.startsWith('register:existing:')) {
      const [, , tournamentId, teamId] = interaction.customId.split(':');
      await interaction.deferUpdate();
      await showRosterStep(interaction, teamId, tournamentId);
      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith('register:review-roster:')) {
      const [, , teamId, tournamentId] = interaction.customId.split(':');
      await interaction.deferUpdate();
      await showRosterStep(interaction, teamId, tournamentId);
      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith('register:submit:')) {
      const [, , teamId, tournamentId] = interaction.customId.split(':');
      await interaction.deferUpdate();
      const [status, team, tournament] = await Promise.all([
        getRegistrationStatus(interaction, teamId, tournamentId),
        api(`/teams/${teamId}`), api(`/tournaments/${tournamentId}`),
      ]);
      if (status) return interaction.editReply(registrationStatusPayload(team, tournament, status));
      if (!registrationOpen(tournament)) return interaction.editReply(registrationClosedPayload());
      let registration;
      try {
        registration = await api(`/discord/teams/${teamId}/registrations`, {
          method: 'POST',
          body: JSON.stringify({ actorDiscordId: interaction.user.id, tournamentId: Number(tournamentId) }),
        });
      } catch (error) {
        const saved = await getRegistrationStatus(interaction, teamId, tournamentId).catch(() => null);
        if (saved) return interaction.editReply(registrationStatusPayload(team, tournament, saved));
        throw error;
      }
      await activity(interaction, { title: '🏆 Tournament registration submitted', description: `Team #${teamId} · tournament #${tournamentId} · ${registration.status}`, kind: 'registration', eventId: tournamentId, recordId: registration.id });
      let roleStatus = 'Team and captain roles assigned.';
      try {
        const roles = await assignTeamRoles(interaction.guild, teamId);
        if (roles.failed) roleStatus = `Roles assigned to ${roles.assigned} member(s); ${roles.failed} member(s) could not be updated. Ask an admin to check the bot’s Manage Roles permission and role order.`;
      } catch (error) {
        console.error(`Role assignment failed for team ${teamId}:`, error);
        roleStatus = 'Registration was submitted, but Discord roles could not be assigned. Ask an admin to check Manage Roles and the bot role position.';
      }
      await interaction.editReply(registrationStatusPayload(team, tournament, registration.status,
        `✅ **Registration submitted**\n${roleStatus}`));
      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith('team:add:')) {
      const [, , teamId, tournamentId = ''] = interaction.customId.split(':');
      await interaction.showModal(addMemberModal(teamId, tournamentId));
      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith('team:select-member:')) {
      const [, , teamId, tournamentId = ''] = interaction.customId.split(':');
      const menu = new UserSelectMenuBuilder()
        .setCustomId(`team:member-selected:${teamId}:${tournamentId}`)
        .setPlaceholder('Choose a teammate from this server')
        .setMinValues(1)
        .setMaxValues(1);
      await interaction.reply({
        content: 'Choose the Discord member to link to this team. You’ll enter their Dota name and MMR next.',
        components: [new ActionRowBuilder().addComponents(menu)],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (interaction.isUserSelectMenu() && interaction.customId.startsWith('team:member-selected:')) {
      const [, , teamId, tournamentId] = interaction.customId.split(':');
      const discordId = interaction.values[0];
      if (discordId === interaction.user.id) {
        await interaction.update({ content: 'You are already listed as the captain.', components: [] });
        return;
      }
      pendingLinkedMembers.set(interaction.user.id, { teamId, tournamentId, discordId });
      await interaction.showModal(linkedMemberModal());
      return;
    }

    if (interaction.isModalSubmit() && interaction.customId.startsWith('team:add-member:')) {
      const [, , teamId, tournamentId = ''] = interaction.customId.split(':');
      const mmr = Number(interaction.fields.getTextInputValue('mmr'));
      if (!Number.isInteger(mmr) || mmr < 0) {
        await interaction.reply({ content: 'MMR must be a non-negative whole number. Reopen the teammate form to try again.', flags: MessageFlags.Ephemeral });
        return;
      }
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const team = await api(`/discord/teams/${teamId}/members`, {
        method: 'POST',
        body: JSON.stringify({
          actorDiscordId: interaction.user.id,
          displayName: interaction.fields.getTextInputValue('displayName').trim(),
          mmr,
          steamId: interaction.fields.getTextInputValue('dotaFriendId').trim() || null,
        }),
      });
      await activity(interaction, { title: '➕ Teammate added', description: `${interaction.fields.getTextInputValue('displayName').trim()} · ${team.name}`, kind: 'team', recordId: teamId });
      let roleNote = '';
      try {
        const roles = await assignTeamRoles(interaction.guild, teamId);
        if (roles.failed) roleNote = '\nSome Discord roles could not be assigned. Ask an admin to check bot permissions and role order.';
      } catch (error) {
        console.error(`Role assignment failed after adding a teammate to team ${teamId}:`, error);
        roleNote = '\nDiscord roles could not be synced. Ask an admin to check Manage Roles and role order.';
      }
      if (tournamentId) {
        await showRosterStep(interaction, teamId, tournamentId);
        if (roleNote) await interaction.followUp({ content: roleNote, flags: MessageFlags.Ephemeral });
      }
      else await interaction.editReply({ content: `✅ Teammate added to the roster.${roleNote}`, embeds: [teamEmbed(team)], components: rosterStepComponents(team) });
      return;
    }

    if (interaction.isModalSubmit() && interaction.customId === 'team:add-linked-member-submit') {
      const pending = pendingLinkedMembers.get(interaction.user.id);
      if (!pending) {
        await interaction.reply({ content: 'That teammate selection expired. Open the roster and select them again.', flags: MessageFlags.Ephemeral });
        return;
      }
      const mmr = Number(interaction.fields.getTextInputValue('mmr'));
      if (!Number.isInteger(mmr) || mmr < 0) {
        await interaction.reply({ content: 'MMR must be a non-negative whole number. Select the teammate again to retry.', flags: MessageFlags.Ephemeral });
        return;
      }
      pendingLinkedMembers.delete(interaction.user.id);
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const team = await api(`/discord/teams/${pending.teamId}/members`, {
        method: 'POST',
        body: JSON.stringify({
          actorDiscordId: interaction.user.id,
          discordId: pending.discordId,
          displayName: interaction.fields.getTextInputValue('displayName').trim(),
          mmr,
          steamId: interaction.fields.getTextInputValue('dotaFriendId').trim() || null,
        }),
      });
      await activity(interaction, { title: '➕ Linked teammate added', description: `${interaction.fields.getTextInputValue('displayName').trim()} · ${team.name}`, kind: 'team', recordId: pending.teamId });
      let roleNote = '';
      try {
        const roles = await assignTeamRoles(interaction.guild, pending.teamId);
        if (roles.failed) roleNote = '\nSome Discord roles could not be assigned. Ask an admin to check bot permissions and role order.';
      } catch (error) {
        console.error(`Role assignment failed after adding a teammate to team ${pending.teamId}:`, error);
        roleNote = '\nDiscord roles could not be synced. Ask an admin to check Manage Roles and role order.';
      }
      if (pending.tournamentId) {
        await showRosterStep(interaction, pending.teamId, pending.tournamentId);
        if (roleNote) await interaction.followUp({ content: roleNote, flags: MessageFlags.Ephemeral });
      }
      else await interaction.editReply({ content: `✅ Discord member linked to the team.${roleNote}`, embeds: [teamEmbed(team)], components: rosterStepComponents(team) });
    }
  } catch (error) {
    console.error(`Interaction failed (${interaction.id}):`, error);
    const message = errorMessage(error);
    const payload = { content: message, flags: MessageFlags.Ephemeral };
    const staffError = (interaction.customId?.startsWith('admin:') || interaction.commandName === 'admin') && isAdmin(interaction);
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp(staffError ? withDashboard(payload) : payload).catch(() => {});
    } else {
      await interaction.reply(staffError ? withDashboard(payload) : payload).catch(() => {});
    }
  }
});

client.on('error', (error) => console.error('Discord client error:', error.message));
if (require.main === module) client.login(process.env.DISCORD_BOT_TOKEN);

module.exports = { commands };
