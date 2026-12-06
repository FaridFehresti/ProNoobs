const {base, board, sendCountdown} = require('./community-posts');
const { createAnnouncements } = require('./announcements');
const { pagedMenu } = require('./paged-menu');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');

const EPHEMERAL = MessageFlags.Ephemeral;

function clean(value, limit = 100) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').slice(0, limit);
}

function dateText(value) {
  if (!value) return 'Not set';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Invalid date' : date.toLocaleString('en-GB', { timeZone: 'UTC', timeZoneName: 'short' });
}

function tournamentEmbed(tournament) {
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`#${tournament.id} · ${clean(tournament.name, 200)}`)
    .setDescription(tournament.description || 'No description.')
    .addFields(
      { name: 'Status', value: tournament.status, inline: true },
      { name: 'Team limit', value: tournament.max_teams == null ? 'Unlimited' : String(tournament.max_teams), inline: true },
      { name: 'Starts', value: dateText(tournament.starts_at), inline: true },
      { name: 'Registration deadline', value: dateText(tournament.registration_deadline), inline: true },
    );
}

function createTournamentModal() {
  return new ModalBuilder()
    .setCustomId('admin:tournament:create:submit')
    .setTitle('Create tournament')
    .addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('name').setLabel('Tournament name').setStyle(TextInputStyle.Short).setMaxLength(120).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('description').setLabel('Description (optional)').setStyle(TextInputStyle.Paragraph).setMaxLength(1000).setRequired(false)),
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('startsAt').setLabel('Start time (ISO 8601, optional)').setStyle(TextInputStyle.Short).setMaxLength(45).setRequired(false)
        .setPlaceholder('2026-12-20T16:00:00Z')),
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('deadline').setLabel('Registration deadline (optional)').setStyle(TextInputStyle.Short).setMaxLength(45).setRequired(false)
        .setPlaceholder('2026-12-19T23:59:00Z')),
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('maxTeams').setLabel('Team limit (optional)').setStyle(TextInputStyle.Short).setMaxLength(5).setRequired(false)
        .setPlaceholder('16')),
    );
}

function editTournamentModal(tournament) {
  const textInput = (customId, label, value, style = TextInputStyle.Short, maxLength = 120) => {
    const input = new TextInputBuilder()
      .setCustomId(customId).setLabel(label).setStyle(style).setMaxLength(maxLength).setRequired(false);
    if (value !== null && value !== undefined && String(value).length) input.setValue(String(value).slice(0, maxLength));
    return input;
  };
  return new ModalBuilder()
    .setCustomId(`admin:tournament:edit:submit:${tournament.id}`)
    .setTitle('Edit tournament')
    .addComponents(
      new ActionRowBuilder().addComponents(textInput('name', 'Tournament name', tournament.name)),
      new ActionRowBuilder().addComponents(textInput('description', 'Description', tournament.description, TextInputStyle.Paragraph, 1000)),
      new ActionRowBuilder().addComponents(textInput('startsAt', 'Start time (ISO 8601)', tournament.starts_at, TextInputStyle.Short, 45)),
      new ActionRowBuilder().addComponents(textInput('deadline', 'Registration deadline (ISO 8601)', tournament.registration_deadline, TextInputStyle.Short, 45)),
      new ActionRowBuilder().addComponents(textInput('maxTeams', 'Team limit (number or unlimited)', tournament.max_teams ?? 'unlimited', TextInputStyle.Short, 12)),
    );
}

function editPlayerModal(teamId, playerId) {
  return new ModalBuilder()
    .setCustomId(`admin:player:save:${teamId}:${playerId}`)
    .setTitle('Edit player details')
    .addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('displayName').setLabel('Dota name').setStyle(TextInputStyle.Short).setMaxLength(120).setRequired(true)
        .setPlaceholder('Enter the player’s Dota name')),
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('mmr').setLabel('MMR').setStyle(TextInputStyle.Short).setMaxLength(8).setRequired(true)
        .setPlaceholder('Enter the player’s current MMR')),
    );
}

function dashboardMessage() {
  return {
    content: '',
    embeds: [new EmbedBuilder()
      .setColor(0x9b7de4)
      .setAuthor({ name: 'PRONOOBS  •  STAFF CONTROL' })
      .setTitle('🛡️ Tournament command center')
      .setDescription('Keep the bracket moving. Manage entries, rally the server, and share the next tournament update from here.')
      .setFooter({ text: 'Controls and previews are visible only to staff.' })],
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('admin:dashboard:tournaments').setLabel('Manage tournaments').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('admin:dashboard:registrations').setLabel('Review registrations').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('admin:dashboard:teams').setLabel('Teams and players').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('admin:dashboard:create').setLabel('Create tournament').setStyle(ButtonStyle.Success),
      ),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('admin:dashboard:broadcast').setLabel('Send announcement').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('admin:club:review').setLabel('Manage prizes').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('admin:dashboard:history').setLabel('Announcement history').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('admin:dashboard:countdown').setLabel('Post tournament update').setStyle(ButtonStyle.Success),
      ),
    ],
    allowedMentions: { parse: [] },
  };
}

function statusButtons(tournament) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`admin:tournament:status:${tournament.id}:registration_open`).setLabel('Open registration').setStyle(ButtonStyle.Success).setDisabled(tournament.status === 'registration_open'),
      new ButtonBuilder().setCustomId(`admin:tournament:status:${tournament.id}:upcoming`).setLabel('Pause').setStyle(ButtonStyle.Secondary).setDisabled(tournament.status === 'upcoming'),
      new ButtonBuilder().setCustomId(`admin:tournament:status:${tournament.id}:in_progress`).setLabel('Start event').setStyle(ButtonStyle.Primary).setDisabled(tournament.status === 'in_progress'),
      new ButtonBuilder().setCustomId(`admin:tournament:status:${tournament.id}:completed`).setLabel('Complete').setStyle(ButtonStyle.Secondary).setDisabled(tournament.status === 'completed'),
      new ButtonBuilder().setCustomId(`admin:tournament:status:${tournament.id}:cancelled`).setLabel('Cancel').setStyle(ButtonStyle.Danger).setDisabled(tournament.status === 'cancelled'),
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`admin:tournament:edit:${tournament.id}`).setLabel('Edit details').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('admin:dashboard:tournaments').setLabel('Back to tournaments').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('admin:dashboard:home').setLabel('Dashboard').setStyle(ButtonStyle.Secondary),
    ),
  ];
}

function registrationButtons(registrationId, tournamentId, status) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`admin:registration:set:${registrationId}:${tournamentId}:approved`).setLabel('Approve').setStyle(ButtonStyle.Success).setDisabled(status === 'approved'),
    new ButtonBuilder().setCustomId(`admin:registration:set:${registrationId}:${tournamentId}:rejected`).setLabel('Reject').setStyle(ButtonStyle.Danger).setDisabled(status === 'rejected'),
    new ButtonBuilder().setCustomId(`admin:registration:set:${registrationId}:${tournamentId}:pending`).setLabel('Pending').setStyle(ButtonStyle.Secondary).setDisabled(status === 'pending'),
    new ButtonBuilder().setCustomId(`admin:registration:set:${registrationId}:${tournamentId}:withdrawn`).setLabel('Withdraw').setStyle(ButtonStyle.Secondary).setDisabled(status === 'withdrawn'),
  );
}

function teamComponents(team) {
  const rows = [];
  const editButtons = (team.members || []).slice(0, 5).map((member) => new ButtonBuilder()
    .setCustomId(`admin:player:edit:${team.id}:${member.id}`)
    .setLabel(`Edit ${clean(member.displayName, 65)}`)
    .setStyle(ButtonStyle.Secondary));
  if (editButtons.length) rows.push(new ActionRowBuilder().addComponents(...editButtons));
  rows.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('admin:dashboard:teams').setLabel('Back to teams').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('admin:dashboard:home').setLabel('Dashboard').setStyle(ButtonStyle.Secondary),
  ));
  return rows;
}

function datePayload(value, label) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`${label} must be a valid date and time, such as 2026-12-20T16:00:00Z.`);
  return date.toISOString();
}

function positiveLimit(value) {
  if (!value) return null;
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1) throw new Error('Team limit must be a positive whole number.');
  return limit;
}

function tournamentOptions(tournaments) {
  return tournaments.map((tournament) => ({
    label: clean(tournament.name, 100) || `Tournament ${tournament.id}`,
    description: `#${tournament.id} · ${tournament.status}`.slice(0, 100),
    value: String(tournament.id),
  }));
}

function registrationPanelMessage() {
  const embed = new EmbedBuilder()
    .setColor(0xe86d42)
    .setAuthor({ name: 'PRONOOBS  •  THE BRACKET STARTS HERE' })
    .setTitle('⚔️ Ready to queue?')
    .setDescription('Bring your five or build a stack as you go. Choose an event, set up your roster, then confirm your place in the tournament.')
    .addFields({ name: 'Flying solo?', value: 'Find a recruiting team or let captains find you.' })
    .setFooter({ text: 'You can keep recruiting after you register.' });
  return {
    content: '',
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('register:panel-start').setLabel('Register for a tournament').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('register:panel-mine').setLabel('Manage my team').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('register:panel-teams').setLabel('Browse teams').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('register:panel-tournaments').setLabel('Open tournaments').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('register:panel-help').setLabel('Help').setStyle(ButtonStyle.Secondary),
    ), new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('club:find').setLabel('Find a team').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('club:history').setLabel('Tournament history').setStyle(ButtonStyle.Secondary),
    )],
    allowedMentions: { parse: [] },
  };
}

function createAdminPanel({ api, teamEmbed, activity = async () => {} }) {
  const announcements = createAnnouncements(api);
  async function publish(interaction) {
    await interaction.deferReply({ flags: EPHEMERAL });
    const channel = interaction.options.getChannel('channel', true);
    const type = interaction.options.getString('type', true);
    if (channel.guildId !== interaction.guildId || typeof channel.send !== 'function') {
      return interaction.editReply('Choose a text channel in this server.');
    }
    const message = type === 'admin' ? dashboardMessage() : type === 'prizes' ? await board(api, interaction.guildId) : registrationPanelMessage();
    const posted = await channel.send(message);
    if (['registration', 'prizes', 'admin'].includes(type)) await api(base(interaction.guildId) + '/panels/' + type, {
      method: 'PUT', body: JSON.stringify({channel: channel.id, message: posted.id}),
    });
    const label = type === 'admin' ? 'Admin dashboard' : type === 'prizes' ? 'Prize board' : 'Registration panel';
    return interaction.editReply(`${label} posted in <#${channel.id}>.`);
  }

  function dashboardBack() {
    return new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('admin:dashboard:home').setLabel('Admin panel').setStyle(ButtonStyle.Secondary));
  }
  async function showTournamentList(interaction, update = false) {
    const tournaments = await api('/tournaments');
    if (!tournaments.length) {
      const payload = {
        content: 'No tournaments yet. Create the first one with the button below.',
        components: [
          new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('admin:dashboard:create').setLabel('Create tournament').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId('admin:dashboard:home').setLabel('Dashboard').setStyle(ButtonStyle.Secondary),
          ),
        ],
        flags: EPHEMERAL,
      };
      if (update) return interaction.editReply(payload);
      return interaction.reply(payload);
    }
    const payload = {
      content: 'Choose a tournament to manage. Its current status is shown in the menu.',
      components: [
        ...pagedMenu(interaction.user.id, 'admin:tournament:select', 'Select a tournament', tournamentOptions(tournaments)),
        new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('admin:dashboard:create').setLabel('Create tournament').setStyle(ButtonStyle.Success)),
      ],
      flags: EPHEMERAL,
    };
    if (update) return interaction.editReply(payload);
    return interaction.reply(payload);
  }

  async function showRegistrationTournamentList(interaction, update = false) {
    const tournaments = await api('/tournaments');
    if (!tournaments.length) {
      const payload = { content: 'No tournaments exist yet. Create one from the Tournaments panel first.', flags: EPHEMERAL };
      if (update) return interaction.editReply(payload);
      return interaction.reply(payload);
    }
    const payload = {
      content: 'Choose a tournament to review its registrations.',
      components: [...pagedMenu(interaction.user.id, 'admin:registration:tournament', 'Select a tournament', tournamentOptions(tournaments)), dashboardBack()],
      flags: EPHEMERAL,
    };
    if (update) return interaction.editReply(payload);
    return interaction.reply(payload);
  }

  async function showTeamList(interaction, update = false) {
    const teams = await api('/teams');
    if (!teams.length) {
      const payload = { content: 'No teams have registered yet.', flags: EPHEMERAL };
      if (update) return interaction.editReply(payload);
      return interaction.reply(payload);
    }
    const payload = {
      content: 'Choose a team to view its roster or update a player.',
      components: [...pagedMenu(interaction.user.id, 'admin:team:select', 'Select a team', teams.map((team) => ({
        label: clean(team.name, 100) || `Team ${team.id}`,
        description: `#${team.id} · Captain: ${clean(team.captainDiscordName || 'Unknown', 55)} · ${team.memberCount}/5`.slice(0, 100),
        value: String(team.id),
      }))), dashboardBack()],
      flags: EPHEMERAL,
    };
    if (update) return interaction.editReply(payload);
    return interaction.reply(payload);
  }

  async function handle(interaction) {
    if (/^admin:(broadcast:|history:|dashboard:(broadcast|history)$)/.test(interaction.customId)) return announcements(interaction);
    if (interaction.isButton()) {
      const [scope, section, action, ...parts] = interaction.customId.split(':');
      if (scope !== 'admin') return false;
      if (section === 'dashboard') {
        if (action === 'home') return interaction.reply({ ...dashboardMessage(), flags: EPHEMERAL });
        if (action === 'create') return interaction.showModal(createTournamentModal());
        if (action === 'tournaments') return showTournamentList(interaction);
        if (action === 'registrations') return showRegistrationTournamentList(interaction);
        if (action === 'teams') return showTeamList(interaction);
        if (action === 'countdown') {
          await interaction.deferReply({ flags: EPHEMERAL });
          const sent = await sendCountdown(interaction.client, api, interaction.guildId, true);
          return interaction.editReply(sent
            ? `Tournament update posted in <#${sent.channelId}>.`
            : 'Set up the registration panel and a future tournament start time first.');
        }
      }
      if (section === 'team' && action === 'open') {
        await interaction.deferReply({ flags: EPHEMERAL });
        const team = await api(`/teams/${parts[0]}`);
        return interaction.editReply({ content: 'Team roster', embeds: [teamEmbed(team)], components: teamComponents(team) });
      }
      if (section === 'registration' && action === 'open') {
        const [tournamentId, registrationId] = parts;
        await interaction.deferReply({ flags: EPHEMERAL });
        const entries = await api(`/tournaments/${tournamentId}/registrations`);
        const entry = entries.find((item) => String(item.id) === registrationId);
        if (!entry) return interaction.editReply('This registration is no longer available.');
        return interaction.editReply({ content: `**${clean(entry.team_name)}** · ${entry.status}`,
          components: [registrationButtons(entry.id, tournamentId, entry.status)] });
      }
      if (section === 'tournament' && action === 'status') {
        const [id, status] = parts;
        await interaction.deferUpdate();
        const tournament = await api(`/tournaments/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
        return interaction.editReply({ content: 'Tournament updated.', embeds: [tournamentEmbed(tournament)], components: statusButtons(tournament) });
      }
      if (section === 'tournament' && action === 'edit') {
        const tournament = await api(`/tournaments/${parts[0]}`);
        return interaction.showModal(editTournamentModal(tournament));
      }
      if (section === 'registration' && action === 'set') {
        const [id, tournamentId, status] = parts;
        await interaction.deferUpdate();
        const registration = await api(`/registrations/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
        await activity(interaction, { title: `📋 Registration ${status}`, description: `Team #${registration.team_id} · tournament #${tournamentId}`, kind: 'registration', eventId: tournamentId, recordId: id });
        return interaction.editReply({
          content: `Registration #${registration.id} · **${clean(registration.team_name || `Team ${registration.team_id}`, 100)}** is now **${registration.status}**.`,
          components: [
            new ActionRowBuilder().addComponents(new ButtonBuilder()
              .setCustomId(`admin:registration:back:${tournamentId}`).setLabel('Choose tournament').setStyle(ButtonStyle.Secondary)),
            new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('admin:dashboard:home').setLabel('Dashboard').setStyle(ButtonStyle.Secondary)),
          ],
        });
      }
      if (section === 'registration' && action === 'back') {
        await interaction.deferUpdate();
        return showRegistrationTournamentList(interaction, true);
      }
      if (section === 'team' && action === 'back') {
        await interaction.deferUpdate();
        return showTeamList(interaction, true);
      }
      if (section === 'player' && action === 'edit') {
        const [teamId, playerId] = parts;
        return interaction.showModal(editPlayerModal(teamId, playerId));
      }
    }

    if (interaction.isStringSelectMenu()) {
      if (interaction.customId === 'admin:tournament:select') {
        await interaction.deferUpdate();
        const tournament = await api(`/tournaments/${interaction.values[0]}`);
        return interaction.editReply({ content: 'Manage this tournament with the buttons below.', embeds: [tournamentEmbed(tournament)], components: statusButtons(tournament) });
      }
      if (interaction.customId === 'admin:registration:tournament') {
        await interaction.deferUpdate();
        const tournamentId = interaction.values[0];
        const registrations = await api(`/tournaments/${tournamentId}/registrations`);
        if (!registrations.length) return interaction.editReply({ content: 'No registrations for this tournament yet.', components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('admin:dashboard:registrations').setLabel('Back').setStyle(ButtonStyle.Secondary))] });
        return interaction.editReply({
          content: 'Choose a team to review its registration.',
          components: [
            ...pagedMenu(interaction.user.id, `admin:registration:entry:${tournamentId}`, 'Select a registration', registrations.map((registration) => ({
              label: clean(registration.team_name, 100) || `Team ${registration.team_id}`,
              description: `Registration #${registration.id} · ${registration.status}`.slice(0, 100),
              value: String(registration.id),
            }))),
            new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('admin:dashboard:registrations').setLabel('Back to tournaments').setStyle(ButtonStyle.Secondary)),
          ],
        });
      }
      if (interaction.customId.startsWith('admin:registration:entry:')) {
        await interaction.deferUpdate();
        const tournamentId = interaction.customId.split(':')[3];
        const registrations = await api(`/tournaments/${tournamentId}/registrations`);
        const registration = registrations.find((entry) => String(entry.id) === interaction.values[0]);
        if (!registration) return interaction.editReply('That registration was not found.');
        return interaction.editReply({
          content: `**${clean(registration.team_name, 100)}** · Registration #${registration.id} · Current status: **${registration.status}**`,
          components: [
            registrationButtons(registration.id, tournamentId, registration.status),
            new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`admin:registration:back:${tournamentId}`).setLabel('Choose tournament').setStyle(ButtonStyle.Secondary)),
          ],
        });
      }
      if (interaction.customId === 'admin:team:select') {
        await interaction.deferUpdate();
        const team = await api(`/teams/${interaction.values[0]}`);
        return interaction.editReply({ content: 'Team roster. Choose a player button to edit their Dota name or MMR.', embeds: [teamEmbed(team)], components: teamComponents(team) });
      }
    }

    if (interaction.isModalSubmit()) {
      if (interaction.customId === 'admin:tournament:create:submit') {
        const name = interaction.fields.getTextInputValue('name').trim();
        const startsAt = datePayload(interaction.fields.getTextInputValue('startsAt'), 'Start time');
        const deadline = datePayload(interaction.fields.getTextInputValue('deadline'), 'Registration deadline');
        const maxTeams = positiveLimit(interaction.fields.getTextInputValue('maxTeams').trim());
        const tournament = await api('/tournaments', {
          method: 'POST',
          body: JSON.stringify({
            name,
            description: interaction.fields.getTextInputValue('description').trim(),
            status: 'upcoming',
            startsAt,
            registrationDeadline: deadline,
            maxTeams,
          }),
        });
        await activity(interaction, { title: '🏆 Tournament created', description: tournament.name });
        return interaction.reply({
          content: `Created **${clean(tournament.name, 100)}** as an upcoming tournament. Open registration when you are ready.`,
          components: [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`admin:tournament:status:${tournament.id}:registration_open`).setLabel('Open registration now').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId('admin:dashboard:tournaments').setLabel('Manage tournaments').setStyle(ButtonStyle.Secondary),
          )],
          flags: EPHEMERAL,
        });
      }
      if (interaction.customId.startsWith('admin:tournament:edit:submit:')) {
        const id = interaction.customId.split(':').at(-1);
        const payload = {};
        const name = interaction.fields.getTextInputValue('name').trim();
        const description = interaction.fields.getTextInputValue('description').trim();
        const startsAt = interaction.fields.getTextInputValue('startsAt').trim();
        const deadline = interaction.fields.getTextInputValue('deadline').trim();
        const maxTeamsInput = interaction.fields.getTextInputValue('maxTeams').trim();
        if (name) payload.name = name;
        if (description) payload.description = description;
        if (startsAt) payload.startsAt = startsAt.toLowerCase() === 'none' ? null : datePayload(startsAt, 'Start time');
        if (deadline) payload.registrationDeadline = deadline.toLowerCase() === 'none' ? null : datePayload(deadline, 'Registration deadline');
        if (maxTeamsInput) payload.maxTeams = maxTeamsInput.toLowerCase() === 'unlimited' ? null : positiveLimit(maxTeamsInput);
        const tournament = await api(`/tournaments/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
        await activity(interaction, { title: '✏️ Tournament updated', description: tournament.name });
        return interaction.reply({ content: 'Tournament details saved.', embeds: [tournamentEmbed(tournament)], components: statusButtons(tournament), flags: EPHEMERAL });
      }
      if (interaction.customId.startsWith('admin:player:save:')) {
        const [, , , teamId, playerId] = interaction.customId.split(':');
        const displayName = interaction.fields.getTextInputValue('displayName').trim();
        const mmr = Number(interaction.fields.getTextInputValue('mmr'));
        if (!Number.isInteger(mmr) || mmr < 0) throw new Error('MMR must be a non-negative whole number.');
        await interaction.deferReply({ flags: EPHEMERAL });
        const player = await api(`/players/${playerId}`, { method: 'PATCH', body: JSON.stringify({ displayName, mmr }) });
        const team = await api(`/teams/${teamId}`);
        return interaction.editReply({ content: `✅ Updated **${clean(player.display_name, 100)}** to ${player.mmr.toLocaleString()} MMR.`, embeds: [teamEmbed(team)], components: teamComponents(team) });
      }
    }
    return false;
  }

  return { publish, handle };
}

module.exports = { createAdminPanel };
