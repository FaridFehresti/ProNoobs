const express = require('express');
const { createHash, randomUUID } = require('node:crypto');
const { pool, withTransaction } = require('./db');
const { accessUnavailable, discord, guild, sameOrigin, session } = require('./web-auth');
const { requireAdminKey, trustedDashboard } = require('./middleware/admin-key');

const router = express.Router();
const bot = express.Router();
const snowflake = (value) => typeof value === 'string' && /^\d{17,20}$/.test(value);
const uuid = (value) => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const fail = (res, status, error) => res.status(status).json({ error });
const community = () => '/discord/community/' + guild();
const announcements = () => '/discord/guilds/' + guild() + '/announcements';

async function queue(actor, kind, payload, id = randomUUID()) {
  await pool.query(
    'INSERT INTO web_discord_jobs(id,guild,actor,kind,payload) VALUES ($1,$2,$3,$4,$5) ON CONFLICT(id) DO NOTHING',
    [id, guild(), actor, kind, payload],
  );
  return id;
}

bot.use(requireAdminKey);
bot.post('/claim', async (_req, res) => {
  const { rows } = await pool.query(`
    WITH expired AS (
      UPDATE web_discord_jobs SET status='unconfirmed' WHERE status='running' AND started_at<now()-interval '15 minutes'
    ), next_job AS (
      SELECT id FROM web_discord_jobs WHERE status='pending' AND guild=$1 ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE web_discord_jobs SET status='running',started_at=now() FROM next_job
      WHERE web_discord_jobs.id=next_job.id RETURNING web_discord_jobs.*`, [guild()]);
  res.json(rows[0] || null);
});
bot.patch('/:job', async (req, res) => {
  if (!uuid(req.params.job) || !['delivered', 'failed', 'unconfirmed'].includes(req.body.status)) return res.sendStatus(400);
  await pool.query("UPDATE web_discord_jobs SET status=$2,detail=$3 WHERE id=$1 AND status='running'",
    [req.params.job, req.body.status, String(req.body.detail || '').slice(0, 200)]);
  res.sendStatus(204);
});

router.use(sameOrigin, (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
async function verify(req, res, next, fresh) {
  if (req.web) return next();
  try {
    req.web = await session(req, { fresh });
  } catch (error) {
    return accessUnavailable(error, res, next);
  }
  if (!req.web) return fail(res, 401, 'Log in with Discord to continue.');
  if (!req.web.member) return res.status(403).json({ code: 'membership_required', error: 'Join the ProNoobs Discord server to continue.' });
  next();
}
function staff(req, res, next) {
  if (!req.web.admin) return res.status(403).json({ code: 'staff_required', error: 'This action requires tournament staff permissions.' });
  next();
}
router.use(['/staff', '/jobs'], (req, res, next) => verify(req, res, next, true), staff);
router.use((req, res, next) => verify(req, res, next, !['GET', 'HEAD'].includes(req.method)));
const actor = (req) => req.web.identity.id;
const botRequest = (path) => discord(path, process.env.DISCORD_BOT_TOKEN, true);
const memberOption = (member) => ({
  id: member.user.id,
  name: member.nick || member.user.global_name || member.user.username,
  username: member.user.username,
});
router.get('/members', async (req, res) => {
  const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  if (query.length < 2) return res.json([]);
  const route = '/guilds/' + guild() + '/members/';
  try {
    const result = snowflake(query)
      ? [await botRequest(route + query)]
      : await botRequest(route + 'search?limit=15&query=' + encodeURIComponent(query));
    res.json(result.filter((member) => member.user && !member.user.bot).map(memberOption));
  } catch (error) {
    if (error.discordStatus === 404) return res.json([]);
    return fail(res, 503, 'Server member lookup is unavailable.');
  }
});
router.get('/staff/destinations', staff, async (_req, res) => {
  const [channels, roles] = await Promise.all(['channels', 'roles'].map((type) => botRequest('/guilds/' + guild() + '/' + type)));
  const option = ({ id, name }) => ({ id, name });
  res.json({ channels: channels.filter((channel) => [0, 5].includes(channel.type)).map(option), roles: roles.filter((role) => role.id !== guild()).map(option) });
});

router.get('/jobs', staff, async (_req, res) => {
  const { rows } = await pool.query('SELECT id,kind,status,detail,created_at FROM web_discord_jobs WHERE guild=$1 ORDER BY created_at DESC LIMIT 25', [guild()]);
  res.json(rows);
});

router.post('/staff/publish', staff, async (req, res) => {
  const { panel, channel, id } = req.body;
  if (!['admin', 'registration', 'prizes'].includes(panel) || !snowflake(channel) || !uuid(id)) return fail(res, 400, 'Choose a panel and channel.');
  res.status(202).json({ job: await queue(actor(req), 'panel', { panel, channel }, id) });
});
router.post('/staff/countdown', staff, async (req, res) => {
  if (!uuid(req.body.id)) return res.sendStatus(400);
  res.status(202).json({ job: await queue(actor(req), 'countdown', {}, req.body.id) });
});

async function announcement(req, res, send) {
  const { mode, title, channel, role, team, members, award, id } = req.body;
  let { message } = req.body;
  if (!['channel', 'role', 'members', 'teamRole', 'teamDm'].includes(mode) ||
      typeof title !== 'string' || !title.trim() || title.length > 200 ||
      typeof message !== 'string' || !message.trim() || message.length > 3500 || (send && !uuid(id))) {
    return fail(res, 400, 'Provide a title, message, and audience.');
  }
  const inGuild = '/guilds/' + guild() + '/';
  const direct = ['members', 'teamDm'].includes(mode);
  const target = (id, name, outcome = 'unknown') => ({ id, name, outcome });
  let targets;
  let roleId;
  let label;
  let teamName;
  if (['teamRole', 'teamDm'].includes(mode)) {
    if (!/^\d{1,18}$/.test(team)) return fail(res, 400, 'Choose a team.');
    const { rows } = await pool.query(`SELECT t.name,p.id,p.display_name,p.discord_id FROM teams t
      LEFT JOIN team_members m ON m.team_id=t.id LEFT JOIN players p ON p.id=m.player_id WHERE t.id=$1`, [team]);
    if (!rows.length) return fail(res, 404, 'Team not found.');
    teamName = rows[0].name;
    if (direct) targets = rows.filter((entry) => entry.id).map((entry) => target(entry.discord_id || 'player-' + entry.id, entry.display_name, entry.discord_id ? 'unknown' : 'skipped'));
  }
  if (mode === 'members') {
    if (!Array.isArray(members) || !members.length || members.length > 25 || new Set(members).size !== members.length || !members.every(snowflake)) {
      return fail(res, 400, 'Choose up to 25 different server members.');
    }
    const selected = await Promise.all(members.map(async (id) => {
      try { return memberOption(await botRequest(inGuild + 'members/' + id)); }
      catch (error) { if (error.discordStatus === 404) return null; throw error; }
    }));
    if (selected.some((entry) => !entry)) return fail(res, 400, 'A selected account is no longer a server member.');
    targets = selected.map((entry) => target(entry.id, entry.name));
  }
  if (direct) {
    if (!targets?.length) return fail(res, 400, 'No team members are available.');
    label = teamName ? teamName + ' · Direct messages' : 'Selected members · Direct messages';
  } else {
    if (!snowflake(channel)) return fail(res, 400, 'Choose a channel.');
    const channels = await botRequest(inGuild + 'channels');
    const destination = channels.find((entry) => entry.id === channel && [0, 5].includes(entry.type));
    if (!destination) return fail(res, 400, 'Choose a text channel in this server.');
    targets = [target(channel, '#' + destination.name)];
    label = targets[0].name;
    if (mode !== 'channel') {
      const roles = await botRequest(inGuild + 'roles');
      const selected = mode === 'teamRole'
        ? roles.find((entry) => entry.name.startsWith('Team · ') && entry.name.endsWith(' (#' + team + ')'))
        : roles.find((entry) => entry.id === role && entry.id !== guild());
      if (!selected) return fail(res, 400, 'The selected role is unavailable.');
      roleId = selected.id;
      label += ' · @' + selected.name;
    }
  }
  if (award) {
    if (!/^\d{1,18}$/.test(award)) return fail(res, 400, 'Choose an approved award.');
    const { rows } = await pool.query(`SELECT a.name,p.approved FROM tournament_awards a
      JOIN prize_pledges p ON p.award=a.id JOIN tournaments t ON t.id=a.event
      WHERE a.guild=$1 AND a.id=$2 AND p.approved IS NOT NULL AND t.status IN ('upcoming','registration_open','in_progress') ORDER BY p.id`, [guild(), award]);
    if (!rows.length) return fail(res, 409, 'The award is no longer available.');
    message += '\n\n' + rows[0].name + '\n' + rows.map((row) => row.approved).join('\n');
    if (message.length > 3500) return fail(res, 400, 'Shorten the message to include this award.');
  }
  const preview = { title, message, audience: { label }, direct, role: roleId, targets };
  const previewHash = createHash('sha256').update(JSON.stringify(preview)).digest('hex');
  if (!send) return res.json({ ...preview, previewHash });
  if (req.body.previewHash !== previewHash) return fail(res, 409, 'The audience or included prize changed. Preview the announcement again.');
  res.status(202).json({ job: await queue(actor(req), 'announcement', preview, id) });
}

router.post('/staff/announcements/preview', staff, (req, res) => announcement(req, res, false));
router.post('/staff/announcements/send', staff, (req, res) => announcement(req, res, true));

function sendThrough(api, req, res, url) {
  req.url = url;
  req[trustedDashboard] = true;
  return new Promise((resolve, reject) => {
    const original = res.send;
    res.send = function capture(body) {
      res.send = original;
      resolve({ body, status: res.statusCode });
      return res;
    };
    api(req, res, (error) => {
      res.send = original;
      reject(error || Object.assign(new Error('Unknown dashboard route.'), { status: 404 }));
    });
  });
}

function dashboard(api) {
  function shared(method, path, destination, options = {}) {
    router[method](path, ...(options.staff ? [staff] : []), async (req, res) => {
      const id = actor(req);
      const params = req.params;
      if (Object.values(params).some((value) => !/^\d{1,18}$/.test(value))) return res.sendStatus(400);
      if (options.captain) {
        const { rowCount } = await pool.query('SELECT 1 FROM teams WHERE id=$1 AND captain_discord_id=$2', [params.team, id]);
        if (!rowCount) return fail(res, 403, 'This action is limited to the team captain.');
      }
      if (options.body) req.body = options.body(req);
      const links = options.verifyLinks ? [req.body.discordId, ...((Array.isArray(req.body.members) ? req.body.members : []).map((member) => member?.discordId))].filter((v) => v != null) : [];
      for (const link of links) {
        if (!snowflake(link)) return fail(res, 400, 'Choose a valid Discord member.');
        try { await botRequest('/guilds/' + guild() + '/members/' + link); }
        catch (error) { return fail(res, error.discordStatus === 404 ? 400 : 503, 'Could not verify the linked server member.'); }
      }
      const run = async () => {
        let previousDiscordId;
        if (options.reconcileLink && (method === 'delete' || Object.hasOwn(req.body, 'discordId'))) {
          const { rows } = await pool.query(
            `SELECT p.discord_id,m.is_captain FROM teams t JOIN team_members m ON m.team_id=t.id
              JOIN players p ON p.id=m.player_id WHERE t.id=$1 AND p.id=$2 AND t.captain_discord_id=$3 FOR UPDATE OF t`,
            [params.team, params.player, id],
          );
          if (rows[0]?.is_captain) return { status: 400, body: JSON.stringify({ error: 'The captain’s Discord account cannot be changed here.' }), json: true };
          if (rows[0]?.discord_id !== req.body.discordId) previousDiscordId = rows[0]?.discord_id;
        }
        const result = await sendThrough(api, req, res, destination(params, req));
        if (result.status < 300 && options.effect) {
          const value = typeof result.body === 'string' ? JSON.parse(result.body) : result.body;
          const [kind, payload] = options.effect(params, req.body, value);
          await queue(id, kind, { ...payload, previousDiscordId });
        }
        return result;
      };
      const result = await (options.effect && !options.file ? withTransaction(run) : run());
      if (result.json) res.type('json');
      res.status(result.status).send(result.body);
    });
  }
  const signedBody = (req) => ({ ...req.body, actorDiscordId: actor(req), actor: actor(req) });
  const teamPath = ({ team }) => '/discord/teams/' + team;
  const eventPath = ({ event }) => community() + '/' + event;
  const teamEffect = (title, syncRoles = false) => (p, _body, value) =>
    ['activity', { kind: 'team', title, recordId: p.team || value.id, syncRoles }];
  const eventEffect = (kind, title) => (p, body, value) =>
    ['activity', { kind, title, eventId: p.event || body.tournamentId || value.tournament_id,
      recordId: p.pledge || p.id || value.id, postPrize: kind === 'prize' && body.action === 'approve' }];

  shared('get', '/current', () => '/tournaments/current');
  router.get('/my-registrations', async (req, res) => {
    const { rows } = await pool.query(
      'SELECT r.* FROM tournament_registrations r JOIN teams t ON t.id=r.team_id WHERE t.captain_discord_id=$1',
      [actor(req)],
    );
    res.json(rows);
  });
  shared('get', '/open', () => '/discord/tournaments/open');
  shared('get', '/teams', () => '/teams');
  shared('get', '/teams/mine', (_p, req) => '/discord/teams/mine?discordId=' + actor(req));
  shared('get', '/teams/:team', teamPath, { captain: true });
  shared('post', '/teams', () => '/discord/teams', {
    body: (req) => ({
      name: req.body.name, captainDisplayName: req.body.captainDisplayName, captainMmr: req.body.captainMmr,
      captainAgreementAccepted: req.body.captainAgreementAccepted, captainDiscordId: actor(req),
      captainDiscordName: req.web.identity.username,
      members: Array.isArray(req.body.members) ? req.body.members.map((member) => ({
        displayName: member?.displayName, mmr: member?.mmr, discordId: member?.discordId,
      })) : req.body.members,
    }), verifyLinks: true, effect: teamEffect('Team created', true),
  });
  shared('patch', '/teams/:team', teamPath, { body: signedBody, effect: teamEffect('Team updated') });
  shared('post', '/teams/:team/members', (p) => teamPath(p) + '/members', { body: signedBody, verifyLinks: true, effect: teamEffect('Teammate added', true) });
  for (const [method, title] of [['patch', 'Teammate updated'], ['delete', 'Teammate removed']]) {
    shared(method, '/teams/:team/members/:player', (p) => teamPath(p) + '/members/' + p.player,
      { body: signedBody, verifyLinks: method === 'patch', reconcileLink: true, effect: teamEffect(title, true) });
  }
  shared('put', '/teams/:team/logo', (p) => '/teams/' + p.team + '/logo', { captain: true, file: true, effect: teamEffect('Team logo updated') });
  shared('post', '/teams/:team/register', (p) => teamPath(p) + '/registrations',
    { body: signedBody, effect: eventEffect('registration', 'Team registered') });
  shared('get', '/history', () => community() + '/history');
  for (const section of ['directory', 'prizes', 'categories']) shared('get', '/events/:event/' + section, (p) => eventPath(p) + '/' + section);
  for (const method of ['put', 'delete']) shared(method, '/events/:event/solo', (p) => eventPath(p) + '/solo',
    { body: signedBody, effect: eventEffect('solo', method === 'put' ? 'Solo listing saved' : 'Solo listing removed') });
  shared('get', '/events/:event/pledges', (p, req) => eventPath(p) + '/manage?actor=' + actor(req));
  shared('post', '/events/:event/pledges', (p) => eventPath(p) + '/pledges', { body: signedBody, effect: eventEffect('prize', 'Prize pledged') });
  shared('patch', '/events/:event/pledges/:pledge', (p) => eventPath(p) + '/pledges/' + p.pledge,
    { body: (req) => ({ ...signedBody(req), action: 'edit' }), effect: eventEffect('prize', 'Prize pledge updated') });

  shared('get', '/staff/tournaments', () => '/tournaments', { staff: true });
  shared('get', '/staff/teams', () => '/teams', { staff: true });
  shared('post', '/staff/tournaments', () => '/tournaments', { staff: true });
  for (const method of ['patch', 'delete']) shared(method, '/staff/tournaments/:event', (p) => '/tournaments/' + p.event, { staff: true });
  shared('get', '/staff/tournaments/:event/registrations', (p) => '/tournaments/' + p.event + '/registrations', { staff: true });
  shared('patch', '/staff/registrations/:id', (p) => '/registrations/' + p.id,
    { staff: true, effect: eventEffect('registration', 'Registration decision saved') });
  shared('patch', '/staff/players/:id', (p) => '/players/' + p.id,
    { staff: true, body: (req) => ({ displayName: req.body.displayName, mmr: req.body.mmr }) });
  shared('get', '/staff/events/:event/pledges', (p) => eventPath(p) + '/manage', { staff: true });
  shared('patch', '/staff/events/:event/pledges/:pledge', (p) => eventPath(p) + '/pledges/' + p.pledge,
    { staff: true, body: (req) => ({ ...req.body, action: ['approve', 'reject', 'remove'].includes(req.body.action) ? req.body.action : null }),
      effect: eventEffect('prize', 'Prize decision saved') });
  shared('put', '/staff/events/:event/awards/:award', (p) => eventPath(p) + '/awards/' + p.award + '/winner', { staff: true });
  shared('get', '/staff/announcements', (_p, req) => announcements() + '?page=' + encodeURIComponent(req.query.page || '0'), { staff: true });
  return router;
}

module.exports = { bot, dashboard };
