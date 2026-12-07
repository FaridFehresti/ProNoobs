// Run after operations.cjs against the same disposable database.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const express = require('express');

if (!process.env.TEST_DATABASE_URL) throw new Error('Provide TEST_DATABASE_URL for the disposable operations fixture.');
const origin = 'http://localhost:5173';
const guild = '123456789012345678';
const user = '123456789012345680';
const other = '123456789012345681';
const channel = '123456789012345682';
Object.assign(process.env, {
  DATABASE_URL: process.env.TEST_DATABASE_URL, ADMIN_API_KEY: 'test', WEB_ORIGIN: origin,
  DISCORD_CLIENT_ID: guild, DISCORD_GUILD_ID: guild, DISCORD_CLIENT_SECRET: 'mock', DISCORD_BOT_TOKEN: 'mock',
});

const { pool } = require('../src/db');
const { auth } = require('../src/web-auth');
const { bot, dashboard } = require('../src/web-dashboard');
const api = require('../src/routes');
const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.body ||= {}; next(); });
app.use('/auth', auth);
app.use('/api/dashboard', dashboard(api));
app.use('/api/discord/web-jobs', bot);
app.use('/api', api);
app.use((error, _req, res, _next) => {
  console.error(error);
  res.sendStatus(500);
});
const localFetch = global.fetch;
let permissions = '32';
let joined = false;
let guildRequests = 0;
let guildStatus = null;
global.fetch = async (url, options) => {
  if (!String(url).startsWith('https://discord.com/api/v10/')) return localFetch(url, options);
  const path = new URL(url).pathname.replace('/api/v10', '');
  if (path === '/oauth2/token') {
    assert.ok(options.body.get('code_verifier'));
    return Response.json({ access_token: options.body.get('code'), expires_in: 3600 });
  }
  if (path === '/users/@me') return Response.json({ id: options.headers.Authorization.endsWith('first') ? user : other, username: 'test-registrant' });
  if (path === '/users/@me/guilds') {
    guildRequests++;
    await new Promise((resolve) => setTimeout(resolve, 40));
    if (guildStatus === 429) {
      guildStatus = null;
      return Response.json({ retry_after: 0.1 }, { status: 429, headers: { 'Retry-After': '0.1' } });
    }
    if (guildStatus) return new Response(null, { status: guildStatus });
    return Response.json(joined ? [{ id: guild, permissions }] : []);
  }
  if (path.endsWith('/channels')) return Response.json([{ id: channel, name: 'announcements', type: 0 }]);
  return new Response(null, { status: 404 });
};

const server = app.listen(0, '127.0.0.1');
async function main() {
  await new Promise((resolve) => server.once('listening', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  async function login(code) {
    const login = await fetch(base + '/auth/login?next=/dashboard/register', { redirect: 'manual' });
    const state = new URL(login.headers.get('location')).searchParams.get('state');
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const callback = await fetch(base + '/auth/callback?' + new URLSearchParams({ code, state }), { redirect: 'manual', headers: { cookie } });
    assert.equal(callback.headers.get('location'), '/dashboard/register');
    return callback.headers.getSetCookie().find((item) => item.startsWith('pronoobs_session=')).split(';')[0];
  }
  const first = await login('first');
  const second = await login('second');
  async function send(path, { status = 200, method = 'GET', body, cookie = first, key, site = origin } = {}) {
    const result = await fetch(base + path, { method, headers: {
      cookie, origin: site, ...(key ? { 'x-api-key': key } : {}), ...(body ? { 'content-type': 'application/json' } : {}),
    }, body: body && JSON.stringify(body) });
    const text = await result.text();
    assert.equal(result.status, status, path + ': ' + text);
    return result.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text;
  }
  const web = (path, opts) => send('/api/dashboard' + path, opts);
  assert.equal((await send('/auth/session')).member, false);
  await web('/teams', { status: 403 });
  joined = true;
  assert.equal((await send('/auth/session?refresh=1')).admin, true);
  const before = guildRequests;
  await Promise.all([web('/teams'), web('/teams/mine'), web('/current')]);
  assert.equal(guildRequests, before, 'Member reads share a recent access check');
  guildStatus = 429;
  await Promise.all([web('/staff/tournaments'), web('/staff/teams'), web('/jobs')]);
  assert.equal(guildRequests, before + 2, 'Concurrent staff reads share one check and one retry');
  const identity = await send('/auth/session?identity=1');
  assert.equal(identity.user.id, user);
  assert.equal(guildRequests, before + 2, 'Landing page reads the existing session without a Discord request');
  assert.equal(identity.admin, undefined);
  const existingLogin = await fetch(base + '/auth/login?next=/dashboard/register', { redirect: 'manual', headers: { cookie: first } });
  assert.equal(existingLogin.headers.get('location'), '/dashboard/register');
  await web('/staff/tournaments', { status: 401, cookie: '', key: 'test' });
  await web('/staff/tournaments', { method: 'POST', status: 403, site: 'https://other.invalid' });
  permissions = '0';
  for (const [path, method] of [
    ['/staff/tournaments', 'GET'], ['/staff/teams', 'GET'], ['/STAFF/tournaments', 'GET'],
    ['/jobs', 'GET'], ['/staff/players/1', 'PATCH'], ['/staff/announcements/send', 'POST'],
    ['/staff/tournaments/1/registrations', 'GET'], ['/staff/events/1/pledges', 'GET'],
  ]) {
    const denied = await web(path, { status: 403, method });
    assert.equal(denied.code, 'staff_required');
  }
  const team = await web('/teams', { status: 201, method: 'POST', body: {
    name: 'Web roster', captainDisplayName: 'Web captain', captainMmr: 2000, captainAgreementAccepted: true, captainDiscordId: other,
  } });
  assert.equal((await send('/api/discord/teams/' + team.id, { key: 'test' })).members[0].discordId, user);
  await web('/teams/' + team.id, { status: 403, cookie: second });
  await web('/teams/' + team.id, { status: 403, method: 'PATCH', cookie: second, body: { name: 'Wrong captain', actorDiscordId: user } });
  const updated = await web('/teams/' + team.id + '/members', { status: 201, method: 'POST', body: { displayName: 'No Discord', mmr: 1000 } });
  assert.equal(updated.memberCount, 2);

  permissions = '8';
  const active = await web('/current');
  if (active) await web('/staff/tournaments/' + active.id, { method: 'PATCH', body: { status: 'completed' } });
  const event = await web('/staff/tournaments', { status: 201, method: 'POST', body: { name: 'Web tournament', status: 'registration_open', maxTeams: 1 } });
  await send('/api/tournaments/' + event.id + '/registrations', { status: 401 });
  const registration = { method: 'POST', body: { tournamentId: event.id } };
  await web('/teams/' + team.id + '/register', { ...registration, status: 201 });
  await web('/teams/' + team.id + '/register', { ...registration, status: 409 });
  assert.equal((await web('/my-registrations'))[0].status, 'pending');
  assert.equal((await web('/events/' + event.id + '/directory')).teams[0].name, team.name);
  const path = '/events/' + event.id + '/pledges';
  await web(path, { status: 201, method: 'POST', body: { category: 'First place', description: 'A trophy', actor: other } });
  assert.equal((await web(path))[0].donor, user);
  assert.deepEqual(await web(path, { cookie: second }), []);

  const draft = { id: randomUUID(), mode: 'channel', channel, title: 'Update', message: 'Tournament starts tomorrow.' };
  const preview = await web('/staff/announcements/preview', { method: 'POST', body: draft });
  assert.equal(preview.audience.label, '#announcements');
  await web('/staff/announcements/send', { method: 'POST', status: 409, body: draft });
  draft.previewHash = preview.previewHash;
  for (let i = 0; i < 2; i++) await web('/staff/announcements/send', { method: 'POST', status: 202, body: draft });
  const jobs = await web('/jobs');
  assert.equal(jobs.filter((job) => job.kind === 'announcement').length, 1);
  assert.equal(jobs.filter((job) => job.kind === 'activity').length, 4);
  const job = await send('/api/discord/web-jobs/claim', { method: 'POST', key: 'test' });
  assert.equal(job.status, 'running');
  await send('/api/discord/web-jobs/' + job.id, { method: 'PATCH', key: 'test', status: 204, body: { status: 'delivered' } });
  assert.equal((await web('/jobs')).find((item) => item.id === job.id).status, 'delivered');
  await send('/auth/logout', { method: 'POST', status: 204 });
  assert.equal((await send('/auth/session?identity=1')).user, null);
  await web('/teams/mine', { status: 401 });
  console.log('PASS: web OAuth, membership, staff revocation, captain ownership, registration, pledges, and Discord jobs');
}
main().catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(async () => { server.close(); await pool.end(); });
