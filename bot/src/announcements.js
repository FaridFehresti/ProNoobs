const { randomUUID } = require('node:crypto');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  RoleSelectMenuBuilder,
  UserSelectMenuBuilder,
  StringSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  EmbedBuilder,
  MessageFlags,
  ChannelType,
  PermissionFlagsBits,
} = require('discord.js');
const { base, plain } = require('./community-posts');
const { pagedMenu } = require('./paged-menu');
const { staffReply } = require('./admin-navigation');
const row = (...controls) => new ActionRowBuilder().addComponents(...controls);
const button = (id, label, style = ButtonStyle.Secondary) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
const privateReply = { flags: MessageFlags.Ephemeral };
const endpoint = (guild) => '/discord/guilds/' + guild + '/announcements';
function counts(results) {
  return ['delivered', 'failed', 'skipped', 'unknown']
    .map((s) => Object.values(results).filter((v) => v === s).length + ' ' + s)
    .join(' · ');
}
function createAnnouncements(api) {
  const drafts = new Map();
  return async function handle(i) {
    const [, section, action, id] = i.customId.split(':');
    if (section === 'history' || (section === 'dashboard' && action === 'history')) {
      const page = section === 'history' ? Number(action) : 0;
      if (section === 'history') await i.deferUpdate();
      else await i.deferReply(privateReply);
      const { entry, more } = await api(endpoint(i.guildId) + '?page=' + page);
      const nav = row(button('admin:dashboard:home', 'Admin panel'));
      if (page) nav.addComponents(button('admin:history:' + (page - 1), 'Newer'));
      if (more) nav.addComponents(button('admin:history:' + (page + 1), 'Older'));
      return staffReply(i, 'editReply', {
        content: entry
          ? `Sent by <@${entry.sender_id}> · <t:${Math.floor(Date.parse(entry.created_at) / 1000)}:f>\n${entry.audience.label}\n${counts(entry.results)}`
          : 'No announcements sent yet.',
        embeds: entry ? [new EmbedBuilder().setTitle(entry.title).setDescription(entry.message)] : [],
        components: [nav],
        allowedMentions: { parse: [] },
      });
    }
    if (section === 'dashboard') {
      const key = randomUUID();
      drafts.set(key, { guild: i.guildId, user: i.user.id });
      setTimeout(() => drafts.delete(key), 15 * 60_000).unref();
      const menu = new StringSelectMenuBuilder()
        .setCustomId('admin:broadcast:mode:' + key)
        .setPlaceholder('Choose an audience')
        .addOptions(
          [
            ['channel', 'Post in a channel'],
            ['role', 'Mention a role'],
            ['users', 'DM selected members'],
            ['team', 'Message a team'],
          ].map(([value, label]) => ({ value, label })),
        );
      return staffReply(i, 'reply', {
        ...privateReply,
        content: 'Who should receive this announcement?',
        components: [row(menu), row(button('admin:broadcast:cancel:' + key, 'Cancel'))],
      });
    }
    const d = drafts.get(id);
    if (!d || d.guild !== i.guildId || d.user !== i.user.id)
      return staffReply(i, 'reply', {
        ...privateReply,
        content: 'This draft has closed. Start a new announcement from the admin panel.',
      });
    const key = (step) => 'admin:broadcast:' + step + ':' + id;
    const cancel = row(button(key('cancel'), 'Cancel'));
    const choose = (content, control) => staffReply(i, 'update', { content, components: [row(control), cancel] });
    const channel = () =>
      choose(
        'Choose the destination channel.',
        new ChannelSelectMenuBuilder()
          .setCustomId(key('channel'))
          .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
      );
    const compose = () =>
      i.showModal(
        new ModalBuilder()
          .setCustomId(key('preview'))
          .setTitle('Write announcement')
          .addComponents(
            row(
              new TextInputBuilder()
                .setCustomId('title')
                .setLabel('Title')
                .setStyle(TextInputStyle.Short)
                .setMaxLength(200)
                .setRequired(true),
            ),
            row(
              new TextInputBuilder()
                .setCustomId('message')
                .setLabel('Message')
                .setStyle(TextInputStyle.Paragraph)
                .setMaxLength(3500)
                .setRequired(true),
            ),
          ),
      );
    if (action === 'cancel') {
      drafts.delete(id);
      return staffReply(i, 'update', {
        content: 'Draft cancelled.',
        components: [row(button('admin:dashboard:home', 'Admin panel'))],
        embeds: [],
      });
    }
    if (action === 'mode') {
      delete d.role;
      delete d.team;
      delete d.users;
      delete d.channel;
      d.mode = i.values[0];
      if (d.mode === 'channel') return channel();
      if (d.mode === 'role')
        return choose('Choose the role to mention.', new RoleSelectMenuBuilder().setCustomId(key('role')));
      if (d.mode === 'users')
        return choose(
          'Choose up to 25 recipients.',
          new UserSelectMenuBuilder().setCustomId(key('users')).setMinValues(1).setMaxValues(25),
        );
      const teams = await api('/teams');
      return staffReply(i, 'update', {
        content: teams.length ? 'Choose a team.' : 'No teams yet.',
        components: teams.length
          ? [
              ...pagedMenu(
                i.user.id,
                key('team'),
                'Choose a team',
                teams.map((t) => ({ label: t.name.slice(0, 100), value: String(t.id) })),
              ),
              cancel,
            ]
          : [cancel],
      });
    }
    if (action === 'team') {
      d.team = await api('/discord/teams/' + i.values[0]);
      return choose(
        'How should ' + d.team.name + ' receive this?',
        new StringSelectMenuBuilder()
          .setCustomId(key('team-mode'))
          .addOptions(
            { label: 'Mention team in channel', value: 'role' },
            { label: 'DM linked members', value: 'users' },
          ),
      );
    }
    if (action === 'team-mode') {
      d.mode = i.values[0];
      if (d.mode === 'users') {
        d.users = d.team.members.filter((m) => m.discordId).map((m) => m.discordId);
        return compose();
      }
      const roles = await i.guild.roles.fetch();
      const suffix = ' (#' + d.team.id + ')';
      const matches = roles.filter((r) => r.name.startsWith('Team · ') && r.name.endsWith(suffix));
      if (matches.size !== 1)
        return staffReply(i, 'reply', {
          ...privateReply,
          content: 'Could not identify one team role. Choose a role directly or DM the roster.',
        });
      d.role = matches.first().id;
      return channel();
    }
    if (action === 'role') {
      if (i.values[0] === i.guildId) return staffReply(i, 'reply', { ...privateReply, content: 'Choose a specific role.' });
      d.role = i.values[0];
      return channel();
    }
    if (action === 'users') {
      d.users = i.values;
      return compose();
    }
    if (action === 'channel') {
      d.channel = i.values[0];
      return compose();
    }
    if (action === 'preview') {
      const title = i.fields.getTextInputValue('title').trim(),
        message = i.fields.getTextInputValue('message').trim();
      if (!title || !message) return staffReply(i, 'reply', { ...privateReply, content: 'Enter a title and message.' });
      const direct = d.mode === 'users';
      const skipped = direct && d.team ? d.team.members.filter((m) => !m.discordId) : [];
      const label =
        (d.team ? d.team.name + ' · ' : '') +
        (direct
          ? 'DM ' + (d.users.map((u) => '<@' + u + '>').join(', ') || '(no linked members)')
          : (d.role ? '<@&' + d.role + '> in ' : '') + '<#' + d.channel + '>') +
        (skipped.length ? ' · ' + skipped.length + ' unlinked, skipped' : '');
      const targets = (direct ? d.users : [d.channel]).map((target) => ({ id: target, outcome: 'unknown' }));
      targets.push(...skipped.map((m) => ({ id: 'player-' + m.id, outcome: 'skipped' })));
      const previewId = randomUUID();
      const audience = { label, mode: d.mode, teamId: d.team?.id, roleId: d.role, channelId: d.channel };
      drafts.set(previewId, {
        guild: d.guild,
        user: d.user,
        title,
        message,
        audience,
        targets,
        role: d.role,
        direct,
      });
      setTimeout(() => drafts.delete(previewId), 15 * 60_000).unref();
      drafts.delete(id);
      return staffReply(i, 'reply', {
        ...privateReply,
        content: 'Review audience · ' + label,
        embeds: [new EmbedBuilder().setTitle(title).setDescription(message)],
        components: [
          row(
            button('admin:broadcast:send:' + previewId, 'Send announcement', ButtonStyle.Success),
            button('admin:broadcast:prizes:' + previewId, 'Include prizes'),
            button('admin:broadcast:cancel:' + previewId, 'Cancel'),
          ),
        ],
        allowedMentions: { parse: [] },
      });
    }
    if (action === 'prizes') {
      const event = await api(base(i.guildId) + '/current');
      const prizes = event ? await api(base(i.guildId) + '/' + event.id + '/prizes') : [];
      const awards = [...new Map(prizes.map((p) => [p.award, p.name])).entries()];
      if (!awards.length)
        return staffReply(i, 'reply', { ...privateReply, content: 'No approved prizes for the current event.' });
      const menu = pagedMenu(
        i.user.id,
        key('attach'),
        'Choose an award',
        awards.map(([value, label]) => ({ value: event.id + '-' + value, label: label.slice(0, 100) })),
      );
      return staffReply(i, 'reply', {
        ...privateReply,
        content: 'Choose an award to include. You can add another from the updated preview.',
        components: menu,
      });
    }
    if (action === 'attach') {
      const [event, award] = i.values[0].split('-');
      const prizes = (await api(base(i.guildId) + '/' + event + '/prizes')).filter((p) => p.award === award);
      if (!prizes.length)
        return staffReply(i, 'reply', { ...privateReply, content: 'That award no longer has approved prizes.' });
      const message =
        d.message +
        '\n\n**' +
        plain(prizes[0].name) +
        '**\n' +
        prizes.map((p) => plain(p.description)).join(' · ');
      if (message.length > 3500)
        return staffReply(i, 'reply', {
          ...privateReply,
          content: 'This award would exceed the message length. Use a shorter announcement.',
        });
      const next = randomUUID();
      drafts.set(next, { ...d, message });
      setTimeout(() => drafts.delete(next), 15 * 60_000).unref();
      drafts.delete(id);
      return staffReply(i, 'update', {
        content: 'Review audience · ' + d.audience.label,
        embeds: [new EmbedBuilder().setTitle(d.title).setDescription(message)],
        components: [
          row(
            button('admin:broadcast:send:' + next, 'Send announcement', ButtonStyle.Success),
            button('admin:broadcast:prizes:' + next, 'Include prizes'),
            button('admin:broadcast:cancel:' + next, 'Cancel'),
          ),
        ],
        allowedMentions: { parse: [] },
      });
    }
    if (action === 'send') {
      await i.deferUpdate();
      const path = endpoint(i.guildId);
      const { claimed } = await api(path, {
        method: 'POST',
        body: JSON.stringify({
          id,
          sender: d.user,
          title: d.title,
          message: d.message,
          audience: d.audience,
          targets: d.targets,
        }),
      });
      if (!claimed)
        return staffReply(i, 'followUp', {
          ...privateReply,
          content: 'Already submitted. Check announcement history for results.',
        });
      drafts.delete(id);
      const results = {};
      for (const t of d.targets) {
        let outcome = t.outcome;
        if (outcome === 'unknown') {
          try {
            const dest = d.direct ? await i.client.users.fetch(t.id) : await i.guild.channels.fetch(t.id);
            if (!dest) throw Object.assign(new Error('Destination unavailable'), { definite: true });
            if (!d.direct) {
              const permissions = dest.permissionsFor(await i.guild.members.fetchMe());
              if (
                !dest.isTextBased() ||
                !permissions?.has(PermissionFlagsBits.ViewChannel) ||
                !permissions.has(PermissionFlagsBits.SendMessages) ||
                !permissions.has(PermissionFlagsBits.EmbedLinks)
              ) {
                throw Object.assign(new Error('Channel unavailable'), { definite: true });
              }
              if (d.role) {
                const role = await i.guild.roles.fetch(d.role);
                if (!role || (!role.mentionable && !permissions.has(PermissionFlagsBits.MentionEveryone))) {
                  throw Object.assign(new Error('Role unavailable'), { definite: true });
                }
              }
            }
            await dest.send({
              content: d.role ? '<@&' + d.role + '>' : undefined,
              embeds: [new EmbedBuilder().setTitle(d.title).setDescription(d.message)],
              allowedMentions: { parse: [], roles: d.role ? [d.role] : [] },
            });
            outcome = 'delivered';
          } catch (error) {
            outcome = error.definite || (error.status >= 400 && error.status < 500) ? 'failed' : 'unknown';
          }
          if (outcome !== 'unknown')
            await api(path + '/' + id + '/deliveries/' + t.id, {
              method: 'PATCH',
              body: JSON.stringify({ outcome }),
            });
        }
        results[t.id] = outcome;
      }
      return staffReply(i, 'editReply', {
        content: counts(results),
        embeds: [],
        components: [row(button('admin:dashboard:history', 'Announcement history'))],
      });
    }
    return false;
  };
}
module.exports = { createAnnouncements };
