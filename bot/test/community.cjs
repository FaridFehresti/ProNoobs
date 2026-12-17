// Run after operations.cjs on the same disposable database.
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL)
  throw Error('Provide TEST_DATABASE_URL for the disposable operations fixture.');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.ADMIN_API_KEY = 'test';
const express = require('../../backend/node_modules/express');
const { pool } = require('../../backend/src/db');
const { createCommunityPanel } = require('../src/community-panel');
const { countdown, tick, board, sendCountdown } = require('../src/community-posts');
const { createAnnouncements } = require('../src/announcements');
const { createActivityLog } = require('../src/activity-log');
const app = express();
app.use(express.json());
app.use('/api', require('../../backend/src/routes'));
let server;
(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const api = async (path, options = {}) => {
    const r = await fetch('http://127.0.0.1:' + server.address().port + '/api' + path, {
      ...options,
      headers: { 'X-API-Key': 'test', 'Content-Type': 'application/json' },
    });
    const data = await r.json();
    if (!r.ok) throw Error(JSON.stringify(data));
    return data;
  };
  const write = (url, method, body) => api(url, { method, body: JSON.stringify(body) });
  const root = '/discord/community/321',
    due = () => write(root + '/countdown', 'POST', {});
  await write('/tournaments/1', 'PATCH', { status: 'completed' });
  const event = await write('/tournaments', 'POST', { name: 'Radiant Cup', status: 'registration_open' }),
    url = root + '/' + event.id;
  const setup = (channel) => write(root + '/panels/registration', 'PUT', { channel, message: '123' });
  await setup('111');
  assert.equal(await due(), null);
  await write('/tournaments/' + event.id, 'PATCH', {
    startsAt: new Date(Date.now() + 864000000).toISOString(),
  });
  await write('/tournaments/' + event.id + '/registrations', 'POST', { teamId: 1 });
  let soloWrites = 0;
  let failSoloWrite = false;
  const panel = createCommunityPanel(async (path, options) => {
    if (path === url + '/solo' && options?.method === 'PUT') {
      soloWrites++;
      if (failSoloWrite) throw Error('Temporary service failure.');
    }
    return api(path, options);
  }),
    announcements = createAnnouncements(api);
  let actor = '781';
  const guildId = '321';
  await write(root + '/panels/admin', 'PUT', { channel: '999', message: '888' });
  const activityMessages = [];
  await createActivityLog(api)({ guildId, user: { id: '781' }, client: { channels: {
    fetch: async () => ({ send: async (message) => activityMessages.push(message) }),
  } } }, { title: 'Prize pledged', description: 'Clutch save', kind: 'prize', eventId: '1', recordId: '2' });
  assert.equal(activityMessages[0].components[0].toJSON().components[0].custom_id, 'admin:club:detail:1:2');
  assert.equal(activityMessages[0].components[0].toJSON().components[1].custom_id, 'admin:dashboard:home');
  await createActivityLog(api)({ guildId, user: { id: '781' }, client: { channels: {
    fetch: async () => ({ send: async (message) => activityMessages.push(message) }),
  } } }, { title: 'Award winner recorded', description: 'Moon', kind: 'prize', eventId: '1' });
  assert.equal(activityMessages[1].components[0].toJSON().components[0].custom_id, 'admin:club:review');
  const prizeMessages = [];
  async function click(id, values = [], fields = {}) {
    let out;
    const i = {
      customId: id,
      guildId,
      user: { id: actor },
      client: { channels: { fetch: async () => ({ isTextBased: () => true,
        send: async (message) => { prizeMessages.push(message); } }) } },
      values,
      fields: { getTextInputValue: (k) => fields[k] },
      deferReply: async () => {},
      deferUpdate: async () => { i.deferred = true; },
    };
    for (const method of ['reply', 'update', 'editReply', 'showModal'])
      i[method] = async (p) => {
        out = p;
      };
    await (id.startsWith('admin:broadcast') || id === 'admin:dashboard:broadcast' ? announcements : panel)(i);
    assert.ok(out, id);
    return out;
  }
  const controls = (p) => p.components.flatMap((r) => r.toJSON().components);
  const key = (p, part) => controls(p).find((c) => c.custom_id.includes(part)).custom_id;
  let p = await click('club:find');
  const recruiting = await click(key(p, 'club:recruiting:'));
  const teamSelect = key(recruiting, 'recruitingTeam');
  let detail = await click(teamSelect, ['1']);
  assert.match(detail.content, /Team 11.*open slots/);
  assert.doesNotMatch(detail.content, /Captain contact/);
  await assert.rejects(() => write(root + '/teams/1/contact', 'PUT', { actor, enabled: true }), /Only the captain/);
  actor = '11';
  const settings = await click('club:contact:1');
  assert.match(settings.content, /private/);
  const shared = await click(key(settings, 'setContact'));
  actor = '781';
  detail = await click(teamSelect, ['1']);
  assert.match(detail.content, /Captain contact · <@11>/);
  assert.deepEqual(detail.allowedMentions, { parse: [] });
  assert.equal((await api('/discord/community/322/' + event.id + '/recruiting/1')).captainContact, null);
  assert.equal((await api(url + '/directory')).teams[0].captainContact, undefined);
  actor = '11';
  await click(key(shared, 'setContact'));
  actor = '781';
  assert.doesNotMatch((await click(teamSelect, ['1'])).content, /Captain contact/);
  p = await click(key(p, 'listSolo'));
  const soloForm = p.toJSON();
  assert.equal(controls(p).find((field) => field.custom_id === 'mmr').required, true);
  const invalid = await click(soloForm.custom_id, [], { name: 'Quiet carry', position: 'Mid', mmr: '-1' });
  assert.match(invalid.content, /whole-number MMR/);
  const retryForm = await click(key(invalid, 'editSolo'));
  assert.deepEqual(controls(retryForm).map((field) => field.value), ['Quiet carry', '-1', 'Mid']);
  p = await click(retryForm.toJSON().custom_id, [], { name: 'Quiet carry', position: 'Mid', mmr: '0' });
  assert.match(p.content, /Quiet carry · 0 MMR/);
  failSoloWrite = true;
  p = await click(key(p, 'saveSolo'));
  assert.match(p.content, /Could not publish.*Temporary service failure/);
  failSoloWrite = false;
  const results = await Promise.all([click(key(p, 'saveSolo')), click(key(p, 'saveSolo'))]);
  assert.equal(results.filter((result) => result.content.includes('visible in Find a team')).length, 1);
  assert.equal(soloWrites, 2);
  const solo = (await api(url + '/directory')).solos[0];
  assert.equal(solo.feature, false);
  assert.equal(solo.mmr, 0);
  p = await click('club:listSolo:' + event.id);
  assert.equal(controls(p).find((field) => field.custom_id === 'mmr').value, '0');
  p = await click('club:directory:' + event.id + ':0');
  assert.match(p.content, /Quiet carry · <@781> · 0 MMR/);
  actor = '782';
  p = await click('club:listSolo:' + event.id);
  p = await click(p.toJSON().custom_id, [], { name: 'Moon', position: 'Support', mmr: '3200' });
  p = await click(key(p, 'toggleSolo'));
  const edit = await click(key(p, 'editSolo'));
  assert.deepEqual(controls(edit).map((field) => field.value), ['Moon', '3200', 'Support']);
  p = await click(edit.toJSON().custom_id, [], { name: 'Moon', position: 'Support', mmr: '3200' });
  assert.match(p.content, /may appear in countdowns/);
  await click(key(p, 'saveSolo'));
  const claims = await Promise.all([due(), due()]);
  assert.equal(claims.filter(Boolean).length, 1);
  const post = claims.find(Boolean);
  assert.equal(post.players, post.recruiting[0].players);
  assert.equal(post.soloCount, 2);
  const msg = countdown(post);
  assert.match(msg.embeds[0].toJSON().description, /Moon/);
  assert.doesNotMatch(msg.embeds[0].toJSON().description, /Quiet carry/);
  assert.deepEqual(msg.allowedMentions, { parse: [] });
  const many = { ...post, featured: ['Ada', 'Bex', 'Cyd', 'Dex', 'Eve', 'Fox'], soloCount: 6 };
  assert.match(countdown({ ...many, sequence: 0 }).embeds[0].toJSON().description, /Ada, Bex, Cyd/);
  assert.match(countdown({ ...many, sequence: 1 }).embeds[0].toJSON().description, /Dex, Eve, Fox/);
  await setup('222');
  assert.equal(await due(), null);
  await write(url + '/solo', 'PUT', { actor, name: 'Moon', position: 'Support', feature: false, mmr: 3250 });
  assert.equal((await api(url + '/directory')).solos.find((s) => s.actor === actor).mmr, 3250);
  await pool.query("UPDATE countdown_posts SET claimed_at=now()-interval '71 hours' WHERE id=$1", [
    post.post,
  ]);
  assert.equal(await due(), null);
  await pool.query("UPDATE countdown_posts SET claimed_at=now()-interval '73 hours' WHERE id=$1", [
    post.post,
  ]);
  const delivered = [];
  const discord = {
    guilds: { cache: new Set([guildId]) },
    channels: {
      fetch: async (id) => ({
        id,
        isTextBased: () => true,
        send: async (m) => {
          delivered.push(m);
          return { id: '444' };
        },
      }),
    },
  };
  await tick(discord, api);
  await tick(discord, api);
  assert.equal(delivered.length, 1);
  assert.doesNotMatch(delivered[0].embeds[0].toJSON().description, /Moon|Quiet carry/);
  assert.match(delivered[0].components[0].toJSON().components[2].url, /222\/123/);
  assert.ok(await sendCountdown(discord, api, guildId, true));
  assert.equal(delivered.length, 2);
  await tick(discord, api);
  assert.equal(delivered.length, 2);
  await write(root + '/panels/prizes', 'PUT', { channel: '777', message: '666' });
  p = await click('club:donate');
  p = await click(key(p, 'category'), ['custom']);
  p = await click(p.toJSON().custom_id, [], { category: 'Clutch save', description: 'Guild trophy' });
  await click(key(p, 'club:save'));
  assert.equal(prizeMessages.length, 0);
  assert.equal((await api(url + '/prizes')).length, 0);
  assert.doesNotMatch(JSON.stringify((await board(api, guildId)).embeds[0].toJSON()), /Guild trophy/);
  p = await click('admin:club:review');
  assert.ok(controls(p).some((control) => control.custom_id === 'admin:dashboard:home'));
  let menu = controls(p)[0];
  const pledge = menu.options[0].value;
  p = await click(menu.custom_id, [pledge]);
  assert.ok(controls(p).some((control) => control.custom_id === 'admin:dashboard:home'));
  p = await click(key(p, ':approve:'));
  assert.match(p.content, /celebrated/);
  assert.equal(prizeMessages.length, 1);
  assert.equal(prizeMessages[0].embeds[0].toJSON().title, '🎁 A new bounty enters the game');
  assert.match(prizeMessages[0].embeds[0].toJSON().description, /Guild trophy/);
  assert.ok(controls(prizeMessages[0]).some((control) => control.custom_id === 'club:donate'));
  assert.deepEqual(prizeMessages[0].allowedMentions, { parse: [] });
  assert.equal((await api(url + '/prizes'))[0].description, 'Guild trophy');
  const prizeCard = (await board(api, guildId)).embeds[0].toJSON();
  assert.equal(prizeCard.title, '👑 The spoils of war');
  assert.match(prizeCard.description, /1 award · 1 prize on the line/);
  assert.match(prizeCard.fields[0].value, /🎁.*Guild trophy/);
  const second = await write(url + '/pledges', 'POST', { actor, category: 'Most kills', description: 'Courier plush' });
  await click(`admin:club:approve:${event.id}:${second.id}:1`);
  assert.equal(prizeMessages.length, 2);
  assert.match(prizeMessages[1].embeds[0].toJSON().description, /Courier plush/);
  assert.match(prizeMessages[1].embeds[0].toJSON().fields[0].value, /Guild trophy/);
  p = await click('club:prizes');
  assert.match(JSON.stringify(p.embeds[0].toJSON()), /Guild trophy/);
  p = await click('club:mine');
  p = await click(key(p, 'detail'), [pledge]);
  p = await click(key(p, 'editPrize'));
  await click(p.toJSON().custom_id, [], { description: 'New trophy' });
  assert.equal((await api(url + '/prizes'))[0].description, 'Guild trophy');
  p = await click('admin:club:detail:' + event.id, [pledge]);
  await click(key(p, ':approve:'));
  p = await click('admin:dashboard:broadcast');
  p = await click(key(p, ':mode:'), ['users']);
  p = await click(key(p, ':users:'), ['42']);
  p = await click(p.toJSON().custom_id, [], { title: 'Cup', message: 'Community awards' });
  p = await click(key(p, ':prizes:'));
  menu = controls(p)[0];
  p = await click(menu.custom_id, [menu.options[0].value]);
  assert.match(p.embeds[0].toJSON().description, /New trophy/);
  assert.doesNotMatch(delivered[0].embeds[0].toJSON().description, /trophy/);
  await write('/discord/teams/1/members', 'POST', {
    actorDiscordId: '11',
    displayName: 'Moon',
    mmr: 5,
    discordId: actor,
  });
  assert.equal((await api(url + '/directory')).solos.length, 1);
  await write('/tournaments/' + event.id, 'PATCH', { startsAt: new Date(Date.now() - 10000).toISOString() });
  assert.equal(await due(), null);
  assert.equal((await api(url + '/directory')).solos.length, 0);
  assert.match((await click(teamSelect, ['1'])).content, /no longer recruiting/);
  await write('/tournaments/' + event.id, 'PATCH', { status: 'completed' });
  const old = (await api(root + '/history')).find((e) => e.event === event.id).teams[0];
  await write('/discord/teams/1', 'PATCH', { actorDiscordId: '11', name: 'Renamed stack' });
  p = await click('admin:club:detail:' + event.id, [pledge]);
  p = await click(key(p, 'winnerForm'));
  await click(p.toJSON().custom_id, [], { name: 'Moon' });
  p = await click('club:past', [event.id]);
  assert.ok(p.content.includes(old));
  assert.match(p.content, /Winner: Moon/);
  assert.doesNotMatch(p.content, /Renamed stack/);
  const next = await write('/tournaments', 'POST', {
    name: 'Dire Cup',
    status: 'registration_open',
    startsAt: new Date(Date.now() + 86400000).toISOString(),
  });
  assert.equal((await due()).event.id, next.id);
  const fullTeam = await write('/discord/teams', 'POST', {
    name: 'Full stack', captainDiscordId: '606', captainDiscordName: 'Full captain',
    captainDisplayName: 'Full captain', captainMmr: 2000, captainAgreementAccepted: true,
    members: ['One', 'Two', 'Three', 'Four'].map((displayName) => ({ displayName, mmr: 2000 })),
  });
  await write('/discord/teams/' + fullTeam.id + '/registrations', 'POST', { actorDiscordId: '606', tournamentId: Number(next.id) });
  await write(root + '/teams/' + fullTeam.id + '/contact', 'PUT', { actor: '606', enabled: true });
  assert.equal(await api(root + '/' + next.id + '/recruiting/' + fullTeam.id), null);
  await write('/tournaments/' + next.id, 'PATCH', { status: 'cancelled' });
  assert.equal(await due(), null);
  const removable = await write('/tournaments', 'POST', { name: 'Temporary Cup' });
  assert.equal((await api('/tournaments/current')).id, removable.id);
  await api('/tournaments/' + removable.id, { method: 'DELETE' });
  assert.equal(await api('/tournaments/current'), null);
  console.log(
    'PASS: countdown cadence, replacement, rotation inputs, consent, rosters, prize review and revision, announcements and archived winners.',
  );
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    server?.close();
    await pool.end();
  });
