const express = require('express');
const { randomBytes, createHash, createHmac, timingSafeEqual } = require('node:crypto');
const { pool } = require('./db');

const auth = express.Router();
const sessionCookie = 'pronoobs_session';
const stateCookie = 'pronoobs_oauth';
const token = () => randomBytes(32).toString('base64url');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const guild = () => process.env.DISCORD_GUILD_ID;
const origin = () => process.env.WEB_ORIGIN;
const cookieOptions = () => ({ httpOnly: true, sameSite: 'lax', secure: origin()?.startsWith('https:'), path: '/' });
const enabled = () => Boolean(origin() && guild() && process.env.DISCORD_CLIENT_ID && process.env.DISCORD_CLIENT_SECRET);
const target = (value) => typeof value === 'string' && /^\/dashboard(?:\/[a-z][a-z-]*){0,2}\/?$/.test(value) ? value : '/dashboard';
const cookie = (req, name) => req.headers.cookie?.split(/;\s*/).find((item) => item.startsWith(name + '='))?.slice(name.length + 1);
const sign = (value) => createHmac('sha256', process.env.DISCORD_CLIENT_SECRET).update(value).digest('hex');

async function discord(path, accessToken, bot = false, options = {}) {
  const response = await fetch('https://discord.com/api/v10' + path, {
    ...options,
    headers: { ...options.headers, Authorization: (bot ? 'Bot ' : 'Bearer ') + accessToken },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw Object.assign(new Error('Discord request failed'), { discordStatus: response.status });
  return response.json();
}

async function membership(accessToken) {
  let after = '';
  for (;;) {
    const guilds = await discord('/users/@me/guilds?limit=200' + (after ? '&after=' + after : ''), accessToken);
    const match = guilds.find((entry) => entry.id === guild());
    if (match) return { member: true, admin: Boolean(match.owner || (BigInt(match.permissions) & 40n)) };
    if (guilds.length < 200) return { member: false, admin: false };
    after = guilds.at(-1).id;
  }
}

async function session(req) {
  const value = cookie(req, sessionCookie);
  if (!enabled() || !value || !/^[\w-]{43}$/.test(value)) return null;
  const { rows } = await pool.query('SELECT * FROM web_sessions WHERE token_hash=$1 AND expires_at>now()', [hash(value)]);
  if (!rows[0]) return null;
  try {
    return { ...rows[0], ...await membership(rows[0].access_token) };
  } catch (error) {
    if (error.discordStatus === 401) return null;
    throw error;
  }
}

function sameOrigin(req, res, next) {
  if (['GET', 'HEAD'].includes(req.method) || req.get('Origin') === origin() && origin()) return next();
  return res.status(403).json({ error: 'Request must originate from the ProNoobs website.' });
}

auth.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
auth.get('/login', (req, res) => {
  if (!enabled()) return res.status(503).send('Discord sign-in is unavailable.');
  const state = token();
  const verifier = token();
  const value = Buffer.from(JSON.stringify({ state, verifier, next: target(req.query.next), expires: Date.now() + 600000 })).toString('base64url');
  res.cookie(stateCookie, value + '.' + sign(value), { ...cookieOptions(), maxAge: 600000 });
  const params = new URLSearchParams({
    client_id: process.env.DISCORD_CLIENT_ID, response_type: 'code', scope: 'identify guilds',
    redirect_uri: origin() + '/auth/callback', state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
  });
  return res.redirect('https://discord.com/oauth2/authorize?' + params);
});

auth.get('/callback', async (req, res) => {
  if (!enabled()) return res.sendStatus(503);
  const [value, signature] = (cookie(req, stateCookie) || '').split('.');
  res.clearCookie(stateCookie, cookieOptions());
  if (!value || !/^[a-f0-9]{64}$/.test(signature || '') ||
    !timingSafeEqual(Buffer.from(signature), Buffer.from(sign(value)))) return res.redirect('/dashboard?login=expired');
  const flow = JSON.parse(Buffer.from(value, 'base64url').toString());
  if (req.query.state !== flow.state || flow.expires < Date.now()) return res.redirect(target(flow.next) + '?login=expired');
  if (typeof req.query.code !== 'string') return res.redirect(target(flow.next) + '?login=cancelled');
  try {
    const result = await fetch('https://discord.com/api/v10/oauth2/token', {
      method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.DISCORD_CLIENT_ID, client_secret: process.env.DISCORD_CLIENT_SECRET,
        grant_type: 'authorization_code', code: req.query.code, code_verifier: flow.verifier,
        redirect_uri: origin() + '/auth/callback',
      }),
    });
    if (!result.ok) throw new Error('Discord exchange failed.');
    const { access_token: accessToken, expires_in: expiresIn } = await result.json();
    const { id, username, global_name: displayName, avatar } = await discord('/users/@me', accessToken);
    const value = token();
    const ttl = Math.min(expiresIn, 8 * 3600) * 1000;
    await pool.query('DELETE FROM web_sessions WHERE expires_at<=now() OR token_hash=$1', [hash(cookie(req, sessionCookie) || '')]);
    await pool.query('INSERT INTO web_sessions VALUES ($1,$2,$3,$4)', [hash(value), { id, username, displayName, avatar }, accessToken, new Date(Date.now() + ttl)]);
    res.cookie(sessionCookie, value, { ...cookieOptions(), maxAge: ttl });
    return res.redirect(target(flow.next));
  } catch {
    return res.redirect(target(flow.next) + '?login=unavailable');
  }
});

auth.get('/session', async (req, res) => {
  const current = await session(req);
  res.json(current ? { user: current.identity, admin: current.admin, member: current.member } : { user: null });
});

auth.post('/logout', sameOrigin, async (req, res) => {
  const value = cookie(req, sessionCookie);
  if (value) await pool.query('DELETE FROM web_sessions WHERE token_hash=$1', [hash(value)]);
  res.clearCookie(sessionCookie, cookieOptions()).sendStatus(204);
});

module.exports = { auth, discord, guild, sameOrigin, session };
