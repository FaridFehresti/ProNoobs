const { Pool } = require('pg'),
  fs = require('node:fs'),
  assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL)
  throw new Error('Provide TEST_DATABASE_URL pointing to an empty disposable PostgreSQL database.');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.ADMIN_API_KEY = 'test';
process.env.UPLOAD_DIR = fs.mkdtempSync(
  require('node:path').join(require('node:os').tmpdir(), 'pronoobs-test-'),
);
const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL }),
  app = require('express')();
app.use(require('express').json());
app.use('/api', require('../src/routes'));
let server;
(async () => {
  const migrations = require('node:path').join(__dirname, '../migrations');
  assert.equal(
    (await pool.query("SELECT to_regclass('tournaments') AS existing")).rows[0].existing,
    null,
    'Use an empty test database.',
  );
  for (const file of fs.readdirSync(migrations).sort())
    await pool.query(fs.readFileSync(require('node:path').join(migrations, file), 'utf8'));
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const request = async (path, method = 'GET', body, status = 200) => {
    const multipart = body instanceof FormData;
    const r = await fetch('http://127.0.0.1:' + server.address().port + '/api' + path, {
      method,
      headers: { 'X-API-Key': 'test', ...(multipart ? {} : { 'content-type': 'application/json' }) },
      body: multipart ? body : JSON.stringify(body),
    });
    const data = await r.json();
    assert.equal(r.status, status, JSON.stringify(data));
    return data;
  };
  const t = await request('/tournaments', 'POST', { name: 'Cup', maxTeams: 1 }, 201);
  await request('/tournaments/' + t.id, 'PATCH', { status: 'registration_open' });
  assert.equal((await request('/tournaments/current')).id, t.id);
  await request('/tournaments', 'POST', { name: 'Another active cup' }, 409);
  const past = await request('/tournaments', 'POST', { name: 'Old Cup', status: 'completed' }, 201);
  await request('/tournaments/' + past.id, 'PATCH', { status: 'upcoming' }, 409);
  const { rows: [award] } = await pool.query(
    'INSERT INTO tournament_awards(guild,event,name) VALUES($1,$2,$3) RETURNING id', ['1', past.id, 'First place']);
  await pool.query('INSERT INTO prize_pledges(guild,event,donor,award,description) VALUES($1,$2,$3,$4,$5)',
    ['1', past.id, '11', award.id, 'Old trophy']);
  await request('/tournaments/' + past.id, 'DELETE', undefined);
  await request('/tournaments/' + past.id, 'GET', undefined, 404);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM prize_pledges WHERE event=$1', [past.id])).rows[0].n, 0);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM tournament_archives WHERE event=$1', [past.id])).rows[0].n, 0);
  const teams = [];
  for (const captain of ['11', '22'])
    teams.push(
      await request(
        '/discord/teams',
        'POST',
        {
          name: 'Team ' + captain,
          captainDiscordId: captain,
          captainDiscordName: 'captain',
          captainDisplayName: 'Player',
          captainMmr: 5,
          captainAgreementAccepted: true,
        },
        201,
      ),
    );
  const path = '/discord/teams/' + teams[0].id;
  const player = { actorDiscordId: '22', displayName: 'Test', mmr: 10 };
  await request(path + '/members', 'POST', player, 403);
  player.actorDiscordId = '11';
  const edited = await request(path + '/members', 'POST', player, 201);
  const member = edited.members.find((m) => !m.isCaptain);
  await request(path + '/members/' + member.id, 'PATCH', { ...player, mmr: 15 });
  assert.equal((await request(path)).members[1].mmr, 15);
  await request(path + '/members/' + member.id, 'DELETE', { actorDiscordId: '11' });
  const form = new FormData();
  form.append('logo', new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' }), 'logo.png');
  await request('/teams/' + teams[0].id + '/logo', 'PUT', form);
  assert.ok((await request(path)).logoUrl);
  const register = (i) =>
    fetch(
      'http://127.0.0.1:' + server.address().port + '/api/discord/teams/' + teams[i].id + '/registrations',
      {
        method: 'POST',
        headers: { 'X-API-Key': 'test', 'content-type': 'application/json' },
        body: JSON.stringify({ actorDiscordId: ['11', '22'][i], tournamentId: t.id }),
      },
    );
  const res = await Promise.all([register(0), register(1)]);
  assert.deepEqual(res.map((r) => r.status).sort(), [201, 409]);
  const win = res.findIndex((r) => r.status === 201);
  const entry = await res[win].json();
  await request('/registrations/' + entry.id, 'PATCH', { status: 'withdrawn' });
  assert.equal((await register(1 - win)).status, 201);
  await request('/registrations/' + entry.id, 'PATCH', { status: 'approved' }, 409);
  const list = await request('/tournaments/' + t.id + '/registrations');
  assert.equal(list.length, 2);
  await request('/registrations/' + list.find((x) => x.status === 'pending').id, 'PATCH', {
    status: 'approved',
  });
  const p = '/discord/guilds/1/announcements',
    id = require('crypto').randomUUID(),
    draft = {
      id,
      sender: '11',
      title: 'Cup',
      message: 'Starts soon',
      audience: { label: 'Team' },
      targets: [
        { id: '12', outcome: 'unknown' },
        { id: '13', outcome: 'skipped' },
      ],
    };
  assert.equal((await request(p, 'POST', draft, 201)).claimed, true);
  assert.equal((await request(p, 'POST', draft)).claimed, false);
  assert.equal((await request(p)).entry.results['12'], 'unknown');
  await request(p + '/' + id + '/deliveries/12', 'PATCH', { outcome: 'delivered' });
  assert.deepEqual((await request(p)).entry.results, { 12: 'delivered', 13: 'skipped' });
  assert.equal((await request(p.replace('/1/', '/2/'))).entry, null);
  console.log(
    'PASS: migrations, tournament/roster/logo HTTP, last-slot race, reactivation, history and idempotency',
  );
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    server?.close();
    await pool.end();
    await require('../src/db').pool.end();
    fs.rmSync(process.env.UPLOAD_DIR, { recursive: true, force: true });
  });
