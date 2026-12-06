const { ActionRowBuilder, ButtonBuilder, ButtonStyle, escapeMarkdown } = require('discord.js');
const base = (guild) => '/discord/community/' + guild;
const quiet = { parse: [] };
const plain = (s) =>
  escapeMarkdown(
    String(s)
      .replace(/[\r\n]+/g, ' ')
      .replace(/@/g, '@\u200b')
      .replace(/[<>]/g, ''),
  );
const btn = (action, label, style = ButtonStyle.Secondary) =>
  new ButtonBuilder().setCustomId(action).setLabel(label).setStyle(style);
const row = (...components) => new ActionRowBuilder().addComponents(...components);
function sample(items, sequence) {
  if (items.length <= 3) return items;
  return Array.from({ length: 3 }, (_, i) => items[(sequence * 3 + i) % items.length]);
}
function countdown(post, now = Date.now()) {
  const { event, panel, sequence, players, teamCount } = post;
  const start = Date.parse(event.starts_at);
  const open =
    event.status === 'registration_open' &&
    (!event.registration_deadline || Date.parse(event.registration_deadline) > now);
  const openings = ['The lanes are calling', 'Time to rally your stack', 'Smoke up, squad'];
  const title = start - now < 86400000 ? 'Final call before the horn' : openings[sequence % openings.length];
  const lines = [
    `**${title}!** ${plain(event.name)} starts <t:${Math.floor(start / 1000)}:R> (<t:${Math.floor(start / 1000)}:F>).`,
  ];
  if (!players)
    lines.push(
      open
        ? 'First pick is still on the table. Who’s bringing the first stack?'
        : 'The lobby is quiet for now. Team registration is closed.',
    );
  else
    lines.push(
      `${players} player${players === 1 ? '' : 's'} across ${teamCount} team${teamCount === 1 ? '' : 's'} already have a spot in the lobby.${open ? '' : ' Team registration is closed.'}`,
    );
  const teams = sample(post.recruiting, sequence);
  if (teams.length)
    lines.push(
      'Room in the party: ' +
        teams.map((t) => plain(t.name.slice(0, 60)) + ' needs ' + (5 - t.players) + ' more').join(' · ') +
        '.',
    );
  else if (teamCount)
    lines.push('Every registered stack has its five. Looks like everyone found their lane.');
  if (post.soloCount) {
    const names = sample(post.featured, sequence).map((name) => plain(name.slice(0, 60)));
    lines.push(
      `${post.soloCount} solo player${post.soloCount === 1 ? ' is' : 's are'} looking for a stack.${names.length ? ' Watch for ' + names.join(', ') + ' in Find a team.' : ''}`,
    );
  }
  lines.push(
    'Meet the teams → https://discord.com/channels/' +
      panel.guild +
      '/' +
      panel.channel +
      '/' +
      panel.message,
  );
  return { content: lines.join('\n\n'), allowedMentions: quiet };
}
function prizePanel(event, prizes = []) {
  const lines = [
    '**Tournament prizes**',
    event ? plain(event.name) : 'The next event hasn’t been announced yet.',
  ];
  if (event && !prizes.length) lines.push('The prize pool is open for its first pledge.');
  for (const p of prizes) {
    const line =
      '**' +
      plain(p.name) +
      '** · ' +
      plain(p.description) +
      (p.winner ? ' · Winner: ' + plain(p.winner) : '');
    if (lines.join('\n').length + line.length > 1750) {
      lines.push('Open View prizes for the full board.');
      break;
    }
    lines.push(line);
  }
  return {
    content: lines.join('\n'),
    allowedMentions: quiet,
    components: [
      row(
        btn('club:prizes', 'View prizes'),
        btn('club:donate', 'Donate a prize', ButtonStyle.Primary),
        btn('club:mine', 'My pledges'),
        btn('club:history', 'Tournament history'),
      ),
    ],
  };
}
async function board(api, guild) {
  const event = await api(base(guild) + '/current');
  return prizePanel(event, event ? await api(base(guild) + '/' + event.id + '/prizes') : []);
}
async function tick(client, api) {
  const panels = await api('/discord/community/panels');
  for (const panel of panels) {
    try {
      if (!client.guilds.cache.has(panel.guild)) continue;
      const channel = await client.channels.fetch(panel.channel);
      if (!channel?.isTextBased()) continue;
      if (panel.kind === 'prizes') {
        const payload = await board(api, panel.guild);
        const msg = await channel.messages.fetch(panel.message);
        if (msg.content !== payload.content) await msg.edit(payload);
        continue;
      }
      const path = base(panel.guild) + '/countdown';
      const due = await api(path, { method: 'POST' });
      if (!due) continue;
      // Resolve the destination from the claim if staff moved the panel during this poll.
      let sent;
      try {
        const dest =
          due.panel.channel === channel.id ? channel : await client.channels.fetch(due.panel.channel);
        sent = await dest.send(countdown(due));
      } catch (e) {
        if (e.status >= 400 && e.status < 500)
          await api(path + '/' + due.post, { method: 'PATCH', body: JSON.stringify({ failed: true }) });
        throw e;
      }
      await api(path + '/' + due.post, { method: 'PATCH', body: JSON.stringify({ message: sent.id }) });
    } catch (e) {
      console.error('Community panel update failed', panel.guild, panel.kind, e.message);
    }
  }
}
function startCommunityPosts(client, api) {
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try {
      await tick(client, api);
    } catch (e) {
      console.error('Community schedule:', e.message);
    } finally {
      busy = false;
    }
  };
  void run();
  setInterval(run, 60_000).unref();
}
module.exports = { base, btn, row, plain, quiet, countdown, prizePanel, board, tick, startCommunityPosts };
