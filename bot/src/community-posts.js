const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, escapeMarkdown } = require('discord.js');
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
  const lines = [];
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
  const link = `https://discord.com/channels/${panel.guild}/${panel.channel}/${panel.message}`;
  const embed = new EmbedBuilder()
    .setColor(0xe86d42)
    .setAuthor({ name: 'PRONOOBS  •  TOURNAMENT WATCH' })
    .setTitle(`🏆 ${plain(event.name.slice(0, 180))}`)
    .setDescription(`**${title}!**\n${lines.join('\n\n')}`.slice(0, 4096))
    .addFields({ name: '⚔️ The horn sounds', value: `<t:${Math.floor(start / 1000)}:F> · <t:${Math.floor(start / 1000)}:R>` })
    .setFooter({ text: open ? 'Build your stack. The bracket is waiting.' : 'Follow the action in the registration channel.' });
  return {
    content: `🏆 **${plain(event.name.slice(0, 100))}** · tournament update`,
    embeds: [embed],
    components: [row(btn('register:panel-start', 'Register', ButtonStyle.Primary), btn('club:find', 'Find a team'),
      new ButtonBuilder().setLabel('Open registration panel').setStyle(ButtonStyle.Link).setURL(link))],
    allowedMentions: quiet,
  };
}
function prizePanel(event, prizes = [], totals = {}) {
  const featured = totals.featured;
  const grouped = new Map();
  for (const prize of prizes.filter((item) => !featured || String(item.id) !== String(featured.id))) {
    const entries = grouped.get(prize.name) || [];
    entries.push(prize);
    grouped.set(prize.name, entries);
  }
  const awardCount = totals.awards ?? new Set(prizes.map((prize) => prize.name)).size;
  const prizeCount = totals.prizes ?? prizes.length;
  const embed = new EmbedBuilder()
    .setColor(0xf5bd55)
    .setAuthor({ name: featured ? 'PRONOOBS  •  FRESH BOUNTY' : 'PRONOOBS  •  THE BOUNTY BOARD' })
    .setTitle(featured ? '🎁 A new bounty enters the game' : '👑 The spoils of war')
    .setDescription(featured
      ? `**${plain(event.name.slice(0, 180))}**\nA generous supporter just added a reward for **${plain(featured.name.slice(0, 80))}**. Who is claiming this one?\n\n> 🎁 **${plain(featured.description.slice(0, 300))}**\n\n**${prizeCount} ${prizeCount === 1 ? 'prize' : 'prizes'} on the line**${grouped.size ? '\nMore bounties on the board ↓' : '\nThe first bounty is on the board. The next one could be yours.'}`
      : event
      ? `**${plain(event.name.slice(0, 180))}**\n${awardCount ? `**${awardCount} ${awardCount === 1 ? 'award' : 'awards'} · ${prizeCount} ${prizeCount === 1 ? 'prize' : 'prizes'} on the line**` : 'The treasury is open. The first bounty is waiting for its champion.'}\n\nFrom the first place crown to the wildest rampage, make a play worth remembering.`
      : 'The next battle is being prepared. The treasury opens when a tournament is announced.')
    .setFooter({ text: featured ? 'The full board is one tap away • Add your own bounty below' : 'Approved pledges appear here • Give a prize to write the next legend' });
  if (event) {
    if (!grouped.size) {
      if (!featured) embed.addFields({ name: '✨ No bounties claimed yet', value: '**Start the prize pool.** Offer something for first place, the biggest save, a rampage, or a moment only your stack could pull off.' });
    } else {
      let shown = 0;
      for (const [name, entries] of grouped) {
        if (shown === 6) break;
        const rewards = entries.map((prize) =>
          `🎁 **${plain(prize.description.slice(0, 280))}**${prize.winner ? `\n👑 Claimed by **${plain(prize.winner.slice(0, 120))}**` : ''}`);
        embed.addFields({ name: `⚔️ ${plain(name.slice(0, 75))}`, value: rewards.join('\n\n').slice(0, 700) });
        shown++;
      }
      if (grouped.size > shown) embed.addFields({ name: '✦ More rewards await', value: 'Choose **View prizes** to explore the full treasury.' });
    }
  }
  return {
    content: featured ? '🎁 **A new prize has joined the bounty board!**' : '',
    embeds: [embed],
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
async function postPrizeDonation(client, api, guild, eventId, pledgeId) {
  const event = await api(base(guild) + '/current');
  if (!event || String(event.id) !== String(eventId)) return null;
  const panels = await api('/discord/community/panels');
  const panel = panels.find((item) => item.guild === guild && item.kind === 'prizes');
  if (!panel) return null;
  const prizes = await api(base(guild) + '/' + event.id + '/prizes');
  const featured = prizes.find((prize) => String(prize.id) === String(pledgeId));
  if (!featured) return null;
  const channel = await client.channels.fetch(panel.channel);
  if (!channel?.isTextBased()) throw new Error('Prize channel is unavailable.');
  await channel.send(prizePanel(event, prizes, { featured }));
  return panel.channel;
}
async function sendCountdown(client, api, guild, force = false) {
  const path = base(guild) + '/countdown';
  const due = await api(path, { method: 'POST', body: JSON.stringify({ force }) });
  if (!due) return null;
  try {
    const channel = await client.channels.fetch(due.panel.channel);
    const sent = await channel.send(countdown(due));
    await api(path + '/' + due.post, { method: 'PATCH', body: JSON.stringify({ message: sent.id }) });
    return sent;
  } catch (error) {
    if (error.status >= 400 && error.status < 500)
      await api(path + '/' + due.post, { method: 'PATCH', body: JSON.stringify({ failed: true }) });
    throw error;
  }
}
async function tick(client, api) {
  const panels = await api('/discord/community/panels');
  for (const panel of panels) {
    try {
      if (!client.guilds.cache.has(panel.guild)) continue;
      if (panel.kind === 'admin') continue;
      const channel = await client.channels.fetch(panel.channel);
      if (!channel?.isTextBased()) continue;
      if (panel.kind === 'prizes') {
        const payload = await board(api, panel.guild);
        const msg = await channel.messages.fetch(panel.message);
        const displayed = msg.embeds[0];
        const desired = payload.embeds[0].toJSON();
        if (msg.content !== payload.content || displayed?.title !== desired.title ||
            displayed?.description !== desired.description || displayed?.color !== desired.color ||
            JSON.stringify(displayed?.fields.map(({ name, value }) => ({ name, value }))) !==
              JSON.stringify((desired.fields || []).map(({ name, value }) => ({ name, value }))) ||
            displayed?.footer?.text !== desired.footer?.text) await msg.edit(payload);
        continue;
      }
      await sendCountdown(client, api, panel.guild);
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
module.exports = { base, btn, row, plain, quiet, countdown, prizePanel, board, postPrizeDonation, sendCountdown, tick, startCommunityPosts };
