if (!process.env.TEST_DATABASE_URL)
  throw new Error(
    'Run the backend operations test on a disposable database first, then supply its TEST_DATABASE_URL.',
  );
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.ADMIN_API_KEY = 'test';
process.env.DISCORD_CLIENT_ID = '1';
process.env.DISCORD_BOT_TOKEN = 'simulation';
const assert = require('node:assert/strict');
const { Client, Collection } = require('discord.js');
const fs = require('node:fs');
process.env.UPLOAD_DIR = fs.mkdtempSync(
  require('node:path').join(require('node:os').tmpdir(), 'pronoobs-panel-test-'),
);
const express = require('../../backend/node_modules/express');
const app = express();
app.use(express.json());
app.use('/api', require('../../backend/src/routes'));
const server = app.listen(0, '127.0.0.1');
(async () => {
  await new Promise((r) => server.once('listening', r));
  process.env.API_BASE_URL = 'http://127.0.0.1:' + server.address().port + '/api';
  let dispatch;
  const original = Client.prototype.on;
  function loadBot() {
    delete require.cache[require.resolve('../src/bot')];
    Client.prototype.on = function (name, fn) {
      if (name === 'interactionCreate') dispatch = fn;
      return original.call(this, name, fn);
    };
    require('../src/bot');
    Client.prototype.on = original;
  }
  loadBot();
  const sent = [],
    guildId = '321',
    user = { id: '11', username: 'captain' },
    roles = new Collection([['88', { name: 'Team · Team 11 (#1)', id: '88', mentionable: true }]]);
  const guild = {
    id: guildId,
    roles: {
      fetch: async (id) => (id ? roles.get(id) : roles),
      cache: roles,
      create: async ({ name }) => ({ id: '55', name }),
    },
    channels: {
      fetch: async (id) => ({
        isTextBased: () => true,
        permissionsFor: () => ({ has: () => true }),
        send: async (m) => {
          if (id === '666') throw Object.assign(Error(), { status: 403 });
          sent.push(m);
        },
      }),
    },
    members: { fetchMe: async () => ({}), fetch: async () => ({ roles: { add: async () => {} } }) },
  };
  const client = {
    users: {
      fetch: async (id) => ({
        send: async (m) => {
          if (id === '99') throw Object.assign(Error(), { status: 403 });
          sent.push(m);
        },
      }),
    },
  };
  async function call(type, customId, values = [], fields = {}, admin = true) {
    let output;
    const i = {
      customId,
      user,
      guildId,
      guild,
      client,
      values,
      fields: { getTextInputValue: (k) => fields[k] },
      memberPermissions: { has: () => admin },
      isMessageComponent: () => type !== 'modal',
      isModalSubmit: () => type === 'modal',
      commandName: type === 'command' ? customId : undefined,
      isChatInputCommand: () => type === 'command',
      isButton: () => type === 'button',
      isStringSelectMenu: () => type === 'string',
      isRoleSelectMenu: () => type === 'role',
      isUserSelectMenu: () => type === 'user',
      isChannelSelectMenu: () => type === 'channel',
      deferUpdate: async () => {},
      deferReply: async () => {},
      ...Object.fromEntries(
        ['reply', 'update', 'editReply', 'showModal', 'followUp'].map((k) => [
          k,
          async (p) => {
            output = p;
          },
        ]),
      ),
    };
    await dispatch(i);
    assert.ok(output, customId);
    if (admin && customId.startsWith('admin:') && !output.toJSON?.().custom_id && customId !== 'admin:dashboard:home')
      assert.ok(output.components?.some((row) => row.toJSON().components.some((control) =>
        control.custom_id === 'admin:dashboard:home')), `${customId} needs a dashboard button`);
    return output;
  }
  const controls = (p) => p.components.flatMap((r) => r.toJSON().components);
  const key = (p, part) => controls(p).find((c) => c.custom_id.includes(part)).custom_id;
  assert.equal(key(await call('command', 'help'), 'club:find'), 'club:find');
  async function flow(mode, target, teamMode, cancel = false) {
    let p = await call('button', 'admin:dashboard:broadcast');
    p = await call('string', key(p, ':mode:'), [mode]);
    if (mode === 'team') {
      p = await call('string', key(p, ':team:'), ['1']);
      p = await call('string', key(p, ':team-mode:'), [teamMode]);
    }
    if (mode === 'role') p = await call('role', key(p, ':role:'), ['88']);
    if (mode === 'users') p = await call('user', key(p, ':users:'), ['11', '99']);
    if (p.components?.some((r) => r.toJSON().components.some((c) => c.custom_id?.includes(':channel:'))))
      p = await call('channel', key(p, ':channel:'), [target]);
    p = await call('modal', p.toJSON().custom_id, [], { title: 'Cup', message: 'Starts soon' });
    if (cancel) {
      p = await call('button', key(p, ':cancel:'));
      assert.match(p.content, /cancelled/);
      return;
    }
    const send = key(p, ':send:');
    const replies = await Promise.all([call('button', send), call('button', send)]);
    return replies.find((r) => r.content.includes('delivered')).content;
  }
  const denied = await call('role', 'admin:broadcast:role:abc', [], {}, false);
  assert.match(denied.content, /limited/);
  await flow('channel', '55', null, true);
  assert.equal(sent.length, 0);
  assert.match(await flow('channel', '55'), /1 delivered/);
  assert.match(await flow('channel', '666'), /1 failed/);
  assert.match(await flow('role', '55'), /1 delivered/);
  const savedRole = roles.get('88');
  roles.delete('88');
  assert.match(await flow('role', '55'), /1 failed/);
  roles.set('88', savedRole);
  assert.match(await flow('users'), /1 failed/);
  assert.match(await flow('team', '55', 'role'), /1 delivered/);

  const peer = await fetch(process.env.API_BASE_URL + '/discord/teams/1/members', {
    method: 'POST',
    headers: { 'X-API-Key': 'test', 'Content-Type': 'application/json' },
    body: JSON.stringify({ actorDiscordId: '11', displayName: 'Unlinked', mmr: 20 }),
  });
  assert.equal(peer.status, 201);
  assert.match(await flow('team', '', 'users'), /1 skipped/);
  assert.equal(sent.length, 5);
  loadBot(); // Rebuild all in-memory handlers while keeping the database.
  const history = await call('button', 'admin:dashboard:history');
  assert.match(history.content, /1 delivered/);
  let current = await call('button', 'admin:dashboard:tournaments');
  assert.match(current.embeds[0].toJSON().title, /Cup/);
  assert.ok(key(current, 'admin:tournament:delete:'));
  current = await call('button', 'admin:dashboard:create');
  assert.match(current.content, /still active/);
  await call('button', 'admin:dashboard:teams');
  let p = await call('button', 'register:panel-mine');
  const sel = key(p, 'team:player:');
  p = await call('string', sel, [String((await peer.json()).members[1].id)]);
  p = await call('button', key(p, 'team:modify:'));
  p = await call('modal', p.toJSON().custom_id, [], { name: 'Edited', mmr: '45' });
  assert.match(p.content, /Player updated/);
  p = await call('button', 'register:panel-start');
  assert.match(p.content, /Roster setup|Registration status/);
  user.id = '77';
  p = await call('button', 'register:panel-start');
  assert.equal(p.toJSON().custom_id, 'register:team-details');
  p = await call('button', 'register:panel-mine');
  p = await call('button', key(p, 'team:create'));
  p = await call('modal', p.toJSON().custom_id, [], {
    teamName: 'Panthers',
    captainName: 'Captain',
    captainMmr: '3000',
  });
  assert.match(p.content, /1\/5 players/);
  p = await call('button', key(p, 'add-server-member'));
  p = await call('button', key(p, 'back-to-draft'));
  assert.match(p.content, /1\/5 players/);
  p = await call('button', key(p, 'add-off-server-member'));
  p = await call('modal', p.toJSON().custom_id, [], {
    displayName: 'Panther support', mmr: '3000', dotaFriendId: '',
  });
  assert.match(p.content, /2\/5 players[\s\S]*Panther support/);
  p = await call('button', key(p, 'register:finish-teammates'));
  p = await call('button', key(p, 'register:accept-agreement'));
  assert.match(p.content, /Team created/);
  p = await call('button', 'register:panel-start');
  p = await call('button', key(p, 'register:review:'));
  assert.match(p.content, /Check/);
  const api = async (path, method, body) =>
    fetch(process.env.API_BASE_URL + path, {
      method,
      headers: { 'X-API-Key': 'test', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  await api('/tournaments/1', 'PATCH', { maxTeams: 2 });
  const confirm = key(p, 'register:submit:');
  p = await call('button', confirm);
  assert.match(p.content, /Registration submitted/);
  assert.match(p.content, /Pending review/);
  const refresh = key(p, 'register:status:');
  assert.match((await call('button', confirm)).content, /Pending review/);
  assert.match((await call('command', 'register')).content, /Pending review/);
  const [, , teamId, tournamentId] = confirm.split(':');
  const deniedStatus = await api(`/discord/teams/${teamId}/registrations/${tournamentId}?actorDiscordId=11`, 'GET');
  assert.equal(deniedStatus.status, 403);
  p = await call('button', 'register:panel-mine');
  assert.match(p.content, /Team roster/);
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  user.createDM = async () => ({
    send: async () => ({ id: '123' }),
    awaitMessages: async () => ({
      first: () => ({
        attachments: {
          size: 1,
          first: () => ({
            url: 'data:image/png;base64,' + png.toString('base64'),
            size: 8,
            name: 'logo.png',
          }),
        },
      }),
    }),
  });
  p = await call('button', key(p, 'team:logo-help:'));
  assert.match(p.content, /Logo updated/);
  p = await call('button', 'admin:dashboard:registrations');
  p = await call('string', key(p, 'admin:registration:entry'), ['3']);
  p = await call('button', key(p, ':approved'));
  assert.match(p.content, /approved/);
  assert.match((await call('button', refresh)).content, /Approved/);
  await api('/tournaments/1', 'PATCH', { status: 'in_progress' });
  assert.match((await call('button', 'register:panel-start')).content, /Approved/);
  for (const [status, label] of [['rejected', 'Rejected'], ['withdrawn', 'Withdrawn']]) {
    assert.ok((await api('/registrations/3', 'PATCH', { status })).ok);
    assert.match((await call('button', refresh)).content, new RegExp(label));
  }
  user.id = '79';
  let draft = await call('button', 'register:panel-mine');
  draft = await call('button', key(draft, 'team:create'));
  draft = await call('modal', draft.toJSON().custom_id, [], {
    teamName: 'Full draft', captainName: 'Draft captain', captainMmr: '2000',
  });
  for (const displayName of ['Draft one', 'Draft two', 'Draft three', 'Draft four']) {
    draft = await call('button', key(draft, 'add-off-server-member'));
    draft = await call('modal', draft.toJSON().custom_id, [], { displayName, mmr: '2000', dotaFriendId: '' });
  }
  assert.match(draft.content, /5\/5 players/);
  assert.ok(controls(draft).filter((control) => control.custom_id.startsWith('register:add-'))
    .every((control) => control.disabled));
  assert.equal(controls(draft).find((control) => control.custom_id === 'register:finish-teammates').label,
    'Review captain agreement');
  user.id = '77';
  await api('/tournaments/1', 'PATCH', { status: 'completed' });
  p = await call('button', 'register:panel-mine');
  assert.match(p.content, /Team roster/);
  const archived = await api('/tournaments', 'POST', { name: 'Archive to remove', status: 'completed' });
  const old = await archived.json();
  p = await call('button', 'admin:dashboard:past');
  p = await call('string', key(p, 'admin:tournament:select'), [String(old.id)]);
  p = await call('button', key(p, 'admin:tournament:delete:'));
  assert.match(p.content, /permanently removes/);
  p = await call('button', key(p, 'admin:tournament:cancelDelete'));
  assert.match(p.content, /kept/);
  p = await call('button', 'admin:dashboard:past');
  p = await call('string', key(p, 'admin:tournament:select'), [String(old.id)]);
  p = await call('button', key(p, 'admin:tournament:delete:'));
  p = await call('button', key(p, 'admin:tournament:confirmDelete'));
  assert.match(p.content, /Deleted/);
  assert.equal((await api('/tournaments/' + old.id, 'GET')).status, 404);
  const choices = Array.from({ length: 51 }, (_, i) => ({ label: 'Team ' + i, value: String(i) }));
  const paging = require('../src/paged-menu');
  const rows = paging.pagedMenu(user.id, 'register:panel:team-select', 'Teams', choices);
  let page;
  await paging.turnPage(
    {
      customId: rows[1].toJSON().components[1].custom_id,
      user,
      message: { components: [] },
      update: async (payload) => {
        page = payload;
      },
    },
    () => false,
  );
  assert.equal(page.components[0].toJSON().components[0].options[0].value, '25');
  let stale;
  await paging.turnPage({
    customId: 'list:expired:0', user, message: { components: history.components.map((row) => ({
      components: row.toJSON().components.map((control) => ({ customId: control.custom_id })),
    })) },
    reply: async (payload) => { stale = payload; },
  }, () => true);
  assert.ok(controls(stale).some((control) => control.custom_id === 'admin:dashboard:home'));
  console.log(
    'PASS: dispatcher, permission gate, announcement modes, cancel, concurrent confirmation, partial failure, team skips, history and roster editing',
  );
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    server.close();
    await require('../../backend/src/db').pool.end();
    fs.rmSync(process.env.UPLOAD_DIR, { recursive: true, force: true });
  });
