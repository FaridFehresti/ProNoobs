const express = require('express');
const { pool } = require('./db');
const { requireAdminKey } = require('./middleware/admin-key');

const router = express.Router({ mergeParams: true });
router.use(requireAdminKey);
const snowflake = (value) => typeof value === 'string' && /^\d{1,20}$/.test(value);
const uuid = (value) =>
  typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
router.use((req, res, next) => (snowflake(req.params.guild) ? next() : res.sendStatus(400)));

router.post('/', async (req, res) => {
  const { id, sender, title, message, audience, targets } = req.body;
  if (
    !uuid(id) ||
    !snowflake(sender) ||
    typeof title !== 'string' ||
    !title.trim() ||
    title.length > 200 ||
    typeof message !== 'string' ||
    !message.trim() ||
    message.length > 3500 ||
    !audience ||
    typeof audience.label !== 'string' ||
    audience.label.length > 1500 ||
    !Array.isArray(targets) ||
    !targets.length ||
    targets.length > 25 ||
    targets.some(
      (t) =>
        !t ||
        !(snowflake(t.id) || (t.outcome === 'skipped' && /^player-\d+$/.test(t.id))) ||
        !['unknown', 'skipped'].includes(t.outcome),
    ) ||
    new Set(targets.map((t) => t.id)).size !== targets.length
  )
    return res.sendStatus(400);
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const claim = await db.query(
      'INSERT INTO announcements(id,guild_id,sender_id,title,message,audience) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING',
      [id, req.params.guild, sender, title, message, audience],
    );
    if (claim.rowCount) {
      for (const t of targets)
        await db.query('INSERT INTO announcement_deliveries VALUES ($1,$2,$3)', [id, t.id, t.outcome]);
    }
    await db.query('COMMIT');
    res.status(claim.rowCount ? 201 : 200).json({ claimed: Boolean(claim.rowCount) });
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
});

router.patch('/:id/deliveries/:target', async (req, res) => {
  const { id, target, guild } = req.params;
  if (!uuid(id) || !snowflake(target) || !['delivered', 'failed'].includes(req.body.outcome))
    return res.sendStatus(400);
  const result = await pool.query(
    `UPDATE announcement_deliveries d SET outcome=$4 FROM announcements a
    WHERE a.id=d.announcement_id AND a.guild_id=$1 AND a.id=$2 AND d.target=$3 AND d.outcome IN ('unknown',$4)`,
    [guild, id, target, req.body.outcome],
  );
  res.status(result.rowCount ? 200 : 404).json({ updated: Boolean(result.rowCount) });
});

router.get('/', async (req, res) => {
  const page = Number(req.query.page || 0);
  if (!Number.isSafeInteger(page) || page < 0 || page > 1000000) return res.sendStatus(400);
  const { rows } = await pool.query(
    `SELECT a.*, (SELECT jsonb_object_agg(d.target,d.outcome)
    FROM announcement_deliveries d WHERE d.announcement_id=a.id) AS results FROM announcements a
    WHERE guild_id=$1 ORDER BY created_at DESC,id DESC LIMIT 2 OFFSET $2`,
    [req.params.guild, page],
  );
  res.json({ entry: rows[0] || null, more: rows.length > 1 });
});
module.exports = router;
