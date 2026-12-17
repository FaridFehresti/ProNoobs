const express = require('express');
const { pool } = require('./db');
const { requireAdminKey } = require('./middleware/admin-key');
const router = express.Router();
router.use(requireAdminKey);
const defaults = ['First place', 'Most damage', 'Most healing', 'Most kills', 'Rampage'];
const current =
  "SELECT * FROM tournaments WHERE status IN ('upcoming','registration_open','in_progress') ORDER BY starts_at NULLS LAST,id LIMIT 1";
const eligible = "status IN ('upcoming','registration_open') AND (starts_at IS NULL OR starts_at>now())";
const rows = async (db, sql, args = []) => (await db.query(sql, args)).rows;
const one = async (db, sql, args = []) => (await rows(db, sql, args))[0];
const id = (v) => typeof v === 'string' && /^\d{1,20}$/.test(v);
const valid = (s, n) => typeof s === 'string' && s.trim() && s.trim().length <= n;
const fail = (res, msg) => res.status(409).json({ error: msg });
const tx = async (fn) => {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const value = await fn(db);
    await db.query('COMMIT');
    return value;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
};
router.param('guild', (req, res, next, v) => (id(v) ? next() : res.sendStatus(400)));
router.param('event', (req, res, next, v) => (/^\d{1,18}$/.test(v) ? next() : res.sendStatus(400)));
router.get('/panels', async (req, res) =>
  res.json(await rows(pool, 'SELECT * FROM tournament_panels ORDER BY guild,kind')),
);
router.put('/:guild/panels/:kind', async (req, res) => {
  const { channel, message } = req.body,
    { guild, kind } = req.params;
  if (!['registration', 'prizes', 'admin'].includes(kind) || !id(channel) || !id(message)) return res.sendStatus(400);
  await pool.query(
    'INSERT INTO tournament_panels VALUES ($1,$2,$3,$4) ON CONFLICT(guild,kind) DO UPDATE SET channel=$3,message=$4',
    [guild, kind, channel, message],
  );
  res.json({ saved: true });
});
const teamsSQL = `SELECT t.id,t.name,count(m.player_id)::int AS players FROM tournament_registrations r JOIN teams t ON t.id=r.team_id
 LEFT JOIN team_members m ON m.team_id=t.id WHERE r.tournament_id=$1 AND r.status IN ('pending','approved') GROUP BY t.id ORDER BY t.id`;
async function directory(db, guild, event) {
  const teams = await rows(db, teamsSQL, [event]);
  const solos = await rows(
    db,
    `SELECT s.actor,s.name,s.position,s.feature,s.mmr FROM tournament_solos s JOIN tournaments t ON t.id=s.event WHERE s.guild=$1 AND s.event=$2 AND ${eligible}
 AND NOT EXISTS(SELECT FROM players p JOIN team_members m ON m.player_id=p.id WHERE p.discord_id=s.actor) ORDER BY s.actor`,
    [guild, event],
  );
  return { teams, solos };
}
async function prizes(db, guild, event) {
  return rows(
    db,
    `SELECT p.id,p.award,a.name,a.winner,p.approved AS description FROM prize_pledges p JOIN tournament_awards a ON a.id=p.award
 WHERE p.guild=$1 AND p.event=$2 AND p.approved IS NOT NULL ORDER BY a.id,p.id`,
    [guild, event],
  );
}
router.get('/:guild/current', async (req, res) => res.json((await one(pool, current)) || null));
router.get('/:guild/history', async (req, res) =>
  res.json(
    await rows(pool, 'SELECT * FROM tournament_archives ORDER BY ended_at DESC NULLS LAST,event DESC'),
  ),
);
router.param('team', (req, res, next, value) => (/^\d{1,18}$/.test(value) ? next() : res.sendStatus(400)));
router.get('/:guild/teams/:team/contact', async (req, res) => {
  const { guild, team } = req.params;
  const { actor } = req.query;
  if (!id(actor)) return res.sendStatus(400);
  const settings = await one(pool,
    `SELECT COALESCE(c.enabled,false) AS enabled FROM teams t
     LEFT JOIN team_recruiting_contacts c ON c.team=t.id AND c.guild=$1
     WHERE t.id=$2 AND t.captain_discord_id=$3`, [guild, team, actor]);
  return settings ? res.json(settings) : res.status(403).json({ error: 'Only the captain can manage recruiting contact.' });
});
router.put('/:guild/teams/:team/contact', async (req, res) => {
  const { guild, team } = req.params;
  const { actor, enabled } = req.body;
  if (!id(actor) || typeof enabled !== 'boolean') return res.sendStatus(400);
  const settings = await one(pool,
    `INSERT INTO team_recruiting_contacts (guild,team,enabled)
     SELECT $1,id,$4 FROM teams WHERE id=$2 AND captain_discord_id=$3
     ON CONFLICT (guild,team) DO UPDATE SET enabled=EXCLUDED.enabled RETURNING enabled`,
    [guild, team, actor, enabled]);
  return settings ? res.json(settings) : res.status(403).json({ error: 'Only the captain can manage recruiting contact.' });
});
router.get('/:guild/:event/recruiting/:team', async (req, res) => {
  const { guild, event, team } = req.params;
  const roster = await one(pool,
    `SELECT t.name, count(m.player_id)::int AS players,
       COALESCE(json_agg(json_build_object('name',p.display_name,'mmr',p.mmr,'captain',m.is_captain)
         ORDER BY m.is_captain DESC,p.id) FILTER (WHERE p.id IS NOT NULL),'[]') AS roster,
       CASE WHEN c.enabled THEN t.captain_discord_id END AS "captainContact"
     FROM tournament_registrations r JOIN tournaments e ON e.id=r.tournament_id
     JOIN teams t ON t.id=r.team_id LEFT JOIN team_members m ON m.team_id=t.id
     LEFT JOIN players p ON p.id=m.player_id
     LEFT JOIN team_recruiting_contacts c ON c.team=t.id AND c.guild=$1
     WHERE e.id=$2 AND t.id=$3 AND r.status IN ('pending','approved')
       AND e.status IN ('upcoming','registration_open') AND (e.starts_at IS NULL OR e.starts_at>now())
     GROUP BY t.id,c.enabled HAVING count(m.player_id)<5`, [guild, event, team]);
  res.json(roster || null);
});
router.get('/:guild/:event/directory', async (req, res) =>
  res.json(await directory(pool, req.params.guild, req.params.event)),
);
router.get('/:guild/:event/prizes', async (req, res) =>
  res.json(await prizes(pool, req.params.guild, req.params.event)),
);
router.put('/:guild/:event/solo', async (req, res) => {
  const { actor, name, position, feature, mmr } = req.body,
    { guild, event } = req.params;
  if (
    !id(actor) ||
    !valid(name, 80) ||
    typeof position !== 'string' ||
    position.length > 60 ||
    typeof feature !== 'boolean'
  )
    return res.sendStatus(400);
  if (!Number.isInteger(mmr) || mmr < 0 || mmr > 2147483647)
    return res.status(400).json({ error: 'Enter a whole-number MMR between 0 and 2,147,483,647.' });
  const saved = await pool.query(
    `INSERT INTO tournament_solos (guild,event,actor,name,position,feature,mmr)
 SELECT $1,id,$3,$4,$5,$6,$7 FROM tournaments WHERE id=$2 AND ${eligible}
 AND NOT EXISTS(SELECT FROM players p JOIN team_members m ON m.player_id=p.id WHERE p.discord_id=$3)
 ON CONFLICT(guild,event,actor) DO UPDATE SET name=$4,position=$5,feature=$6,mmr=$7`,
    [guild, event, actor, name.trim(), position.trim(), feature, mmr],
  );
  return saved.rowCount ? res.json({ saved: true }) : fail(res, 'Listing closed or already on a team.');
});
router.delete('/:guild/:event/solo', async (req, res) => {
  await pool.query('DELETE FROM tournament_solos WHERE guild=$1 AND event=$2 AND actor=$3', [
    req.params.guild,
    req.params.event,
    req.body.actor,
  ]);
  res.json({ removed: true });
});
router.get('/:guild/:event/categories', async (req, res) => {
  const awards = await rows(
    pool,
    `SELECT DISTINCT ON(lower(a.name)) a.name FROM tournament_awards a
 WHERE a.guild=$1 AND EXISTS(SELECT FROM prize_pledges p WHERE p.award=a.id AND p.approved IS NOT NULL)
 ORDER BY lower(a.name),a.id`,
    [req.params.guild],
  );
  res.json([...new Set([...defaults, ...awards.map((a) => a.name)])]);
});
router.post('/:guild/:event/pledges', async (req, res) => {
  const { guild, event } = req.params,
    { actor, category, description } = req.body;
  if (!id(actor) || !valid(category, 80) || !valid(description, 300)) return res.sendStatus(400);
  const result = await tx(async (db) => {
    if (
      !(await one(
        db,
        "SELECT id FROM tournaments WHERE id=$1 AND status NOT IN ('completed','cancelled') FOR SHARE",
        [event],
      ))
    )
      return null;
    const name = defaults.find((n) => n.toLowerCase() === category.trim().toLowerCase()) || category.trim();
    const award = await one(
      db,
      'INSERT INTO tournament_awards(guild,event,name) VALUES($1,$2,$3) ON CONFLICT(guild,event,lower(name)) DO UPDATE SET name=tournament_awards.name RETURNING id',
      [guild, event, name],
    );
    return one(
      db,
      'INSERT INTO prize_pledges(guild,event,donor,award,description) VALUES($1,$2,$3,$4,$5) RETURNING id',
      [guild, event, actor, award.id, description.trim()],
    );
  });
  return result ? res.status(201).json(result) : fail(res, 'Donations for this event are closed.');
});
router.get('/:guild/:event/manage', async (req, res) => {
  const { guild, event } = req.params;
  res.json(
    await rows(
      pool,
      `SELECT p.*,a.name,a.winner FROM prize_pledges p JOIN tournament_awards a ON a.id=p.award
 WHERE p.guild=$1 AND p.event=$2 AND p.status!='removed' AND ($3::text IS NULL OR p.donor=$3) ORDER BY p.id`,
      [guild, event, req.query.actor || null],
    ),
  );
});
router.patch('/:guild/:event/pledges/:pledge', async (req, res) => {
  const { guild, event, pledge } = req.params,
    { action, revision, actor, description } = req.body;
  const setters = {
    approve: "approved=description,status='approved'",
    reject: "status='rejected'",
    remove: "approved=NULL,status='removed'",
    edit: "description=$5,status='pending'",
  };
  if (
    !/^\d+$/.test(pledge) ||
    !Object.hasOwn(setters, action) ||
    !Number.isInteger(revision) ||
    (action === 'edit' && (!id(actor) || !valid(description, 300)))
  )
    return res.sendStatus(400);
  const edit = action === 'edit';
  const result = await pool.query(
    `UPDATE prize_pledges SET ${setters[action]},revision=revision+1 WHERE guild=$1 AND event=$2 AND id=$3 AND revision=$4 AND status!='removed'
 AND EXISTS(SELECT FROM tournaments WHERE id=$2 AND status NOT IN ('completed','cancelled') FOR SHARE)
 ${edit ? 'AND donor=$6' : action === 'remove' ? '' : "AND status='pending'"} RETURNING id`,
    [guild, event, pledge, revision, ...(edit ? [description.trim(), actor] : [])],
  );
  return result.rowCount
    ? res.json({ saved: true })
    : fail(res, 'This pledge changed or closed. Reopen the board.');
});
router.put('/:guild/:event/awards/:award/winner', async (req, res) => {
  const { guild, event, award } = req.params;
  if (!/^\d+$/.test(award) || !valid(req.body.name, 120)) return res.sendStatus(400);
  const result = await pool.query(
    'UPDATE tournament_awards SET winner=$4 WHERE guild=$1 AND event=$2 AND id=$3 AND EXISTS(SELECT FROM prize_pledges WHERE award=$3 AND approved IS NOT NULL)',
    [guild, event, award, req.body.name.trim()],
  );
  return result.rowCount ? res.json({ saved: true }) : fail(res, 'Choose an approved award.');
});
router.post('/:guild/countdown', async (req, res) => {
  const { guild } = req.params;
  const result = await tx(async (db) => {
    const panel = await one(
      db,
      "SELECT * FROM tournament_panels WHERE guild=$1 AND kind='registration' FOR UPDATE",
      [guild],
    );
    if (!panel) return null;
    const event = await one(
      db,
      "SELECT * FROM tournaments WHERE status IN ('upcoming','registration_open') AND starts_at>now() ORDER BY starts_at,id LIMIT 1 FOR SHARE",
    );
    if (!event) return null;
    const prior = await one(
      db,
      `SELECT count(*) FILTER(WHERE NOT failed)::int AS count, bool_or(claimed_at>now()-CASE WHEN failed THEN interval '5 minutes' ELSE interval '72 hours' END) AS recent FROM countdown_posts WHERE guild=$1 AND event=$2`,
      [guild, event.id],
    );
    if (prior.recent && req.body.force !== true) return null;
    const { teams, solos } = await directory(db, guild, event.id);
    const post = await one(
      db,
      'INSERT INTO countdown_posts(guild,event,channel) VALUES($1,$2,$3) RETURNING id',
      [guild, event.id, panel.channel],
    );
    return {
      panel,
      event,
      post: post.id,
      sequence: prior.count,
      players: teams.reduce((n, t) => n + t.players, 0),
      teamCount: teams.length,
      recruiting: teams.filter((t) => t.players < 5),
      soloCount: solos.length,
      featured: solos.filter((s) => s.feature).map((s) => s.name),
    };
  });
  res.json(result || null);
});
router.patch('/:guild/countdown/:post', async (req, res) => {
  const { guild, post } = req.params,
    { message, failed } = req.body;
  if (!/^\d+$/.test(post) || (!id(message) && failed !== true)) return res.sendStatus(400);
  await pool.query(
    'UPDATE countdown_posts SET message=$3,failed=$4 WHERE guild=$1 AND id=$2 AND message IS NULL AND NOT failed',
    [guild, post, message || null, failed === true],
  );
  res.json({ saved: true });
});
module.exports = router;
