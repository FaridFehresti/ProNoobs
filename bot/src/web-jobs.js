const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { publishPanel } = require('./admin-panel');
const { postPrizeDonation, sendCountdown } = require('./community-posts');

const definite = (message) => Object.assign(new Error(message), { definite: true });
const outcome = (error) => error.definite || (error.status >= 400 && error.status < 500) ? 'failed' : 'unconfirmed';

async function broadcast(client, guild, api, job, write) {
  const { direct, targets, role, title, message, audience } = job.payload;
  const path = '/discord/guilds/' + guild.id + '/announcements';
  const { claimed } = await write(path, 'POST', { id: job.id, sender: job.actor, title, message, audience, targets });
  if (!claimed) return { status: 'unconfirmed', detail: 'Existing announcement. Check its delivery history.' };
  const results = [];
  for (const target of targets) {
    if (target.outcome === 'skipped') continue;
    let status;
    try {
      const destination = direct ? await client.users.fetch(target.id) : await guild.channels.fetch(target.id);
      if (!destination?.send) throw definite('Destination unavailable.');
      if (!direct) {
        const permissions = destination.permissionsFor(await guild.members.fetchMe());
        if (!permissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
          throw definite('Channel permissions are missing.');
        }
        if (role) {
          const selected = await guild.roles.fetch(role);
          if (!selected || (!selected.mentionable && !permissions.has(PermissionFlagsBits.MentionEveryone))) {
            throw definite('Role cannot be mentioned.');
          }
        }
      }
      await destination.send({
        content: role ? '<@&' + role + '>' : undefined,
        embeds: [new EmbedBuilder().setTitle(title).setDescription(message)],
        allowedMentions: { parse: [], roles: role ? [role] : [] },
      });
      status = 'delivered';
    } catch (error) {
      status = outcome(error);
    }
    results.push(status);
    if (status !== 'unconfirmed') await write(path + '/' + job.id + '/deliveries/' + target.id, 'PATCH', { outcome: status });
  }
  const status = results.includes('unconfirmed') ? 'unconfirmed' : results.includes('failed') || !results.length ? 'failed' : 'delivered';
  const delivered = results.filter((result) => result === 'delivered').length;
  return { status, detail: delivered + ' of ' + results.length + ' attempted deliveries confirmed.' };
}

function startWebJobs(client, api, assignRoles, activity) {
  if (process.env.WEB_DASHBOARD_JOBS !== 'true') return;
  const path = '/discord/web-jobs';
  const write = (url, method, body) => api(url, { method, body: JSON.stringify(body) });
  let working = false;
  async function poll() {
    if (working) return;
    working = true;
    try {
      const job = await write(path + '/claim', 'POST', {});
      if (!job) return;
      let result = { status: 'delivered' };
      try {
        const guild = await client.guilds.fetch(job.guild);
        const payload = job.payload;
        if (job.kind === 'announcement') {
          result = await broadcast(client, guild, api, job, write);
        } else if (job.kind === 'panel') {
          const channel = await guild.channels.fetch(payload.channel);
          if (!channel?.send) throw definite('Choose a text channel in this server.');
          await publishPanel(api, guild.id, channel, payload.panel);
        } else if (job.kind === 'countdown') {
          if (!await sendCountdown(client, api, guild.id, true)) throw definite('No countdown is available. Check the tournament and registration panel.');
        } else if (job.kind === 'activity') {
          const roles = payload.syncRoles ? await assignRoles(guild, payload.recordId, payload.previousDiscordId) : null;
          if (payload.postPrize) await postPrizeDonation(client, api, guild.id, payload.eventId, payload.recordId);
          await activity({ client, guildId: guild.id, user: { id: job.actor } },
            { ...payload, description: 'Updated from the web dashboard.' }, { strict: true });
          if (roles?.failed) result = { status: 'failed', detail: roles.failed + ' Discord role updates failed.' };
        }
      } catch (error) {
        console.error('Discord web job failed:', job.kind, error.message);
        result = { status: outcome(error), detail: error.definite ? error.message : 'Discord delivery could not be completed.' };
      }
      await write(path + '/' + job.id, 'PATCH', result);
    } catch (error) {
      console.error('Could not process Discord web jobs:', error.message);
    } finally {
      working = false;
    }
  }
  void poll();
  setInterval(poll, 3000).unref();
}

module.exports = { startWebJobs };
