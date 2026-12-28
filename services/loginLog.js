/**
 * Member login log (V053 member_login_logtab).
 *
 * Records each successful member portal login so login can later count as activity for the
 * dormant rule. Writing the row must never block or fail a login: the member is already
 * authenticated when this runs, and a missing table or a DB hiccup only costs one log row.
 */
const { pool } = require('../config/database');

const USER_AGENT_MAX = 255;
const IP_MAX = 45;
const PAGE_SIZE_MAX = 100;

function clip(value, max) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text ? text.slice(0, max) : null;
}

async function recordMemberLogin({ uid, ipAddress, userAgent }, { db = pool, logger = console } = {}) {
  const memberUid = Number(uid);
  if (!Number.isInteger(memberUid) || memberUid <= 0) return false;
  try {
    await db.query(
      'INSERT INTO member_login_logtab (uid, ip_address, user_agent) VALUES (?, ?, ?)',
      [memberUid, clip(ipAddress, IP_MAX), clip(userAgent, USER_AGENT_MAX)]
    );
    return true;
  } catch (error) {
    if (error?.code === 'ER_NO_SUCH_TABLE') {
      logger.warn('[LoginLog] member_login_logtab missing; run npm run db:migrate to start recording logins.');
    } else {
      logger.error('[LoginLog] could not record login:', error?.code || error?.message);
    }
    return false;
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Admin read: newest first, filtered by member uid and/or a Manila calendar date range
 * (inclusive). Returns { rows, total, page, perPage }. Throws a 400-style error object
 * for bad filters so the route can answer without guessing.
 */
async function listMemberLogins({ uid, from, to, page = 1, perPage = 50 } = {}, { db = pool } = {}) {
  const filters = [];
  const params = [];

  if (uid !== undefined && uid !== null && uid !== '') {
    const memberUid = Number(uid);
    if (!Number.isInteger(memberUid) || memberUid <= 0) throw Object.assign(new Error('uid must be a positive whole number'), { status: 400 });
    filters.push('l.uid = ?');
    params.push(memberUid);
  }
  if (from) {
    if (!DATE_RE.test(String(from))) throw Object.assign(new Error('from must be YYYY-MM-DD'), { status: 400 });
    filters.push('l.logged_in_at >= ?');
    params.push(`${from} 00:00:00`);
  }
  if (to) {
    if (!DATE_RE.test(String(to))) throw Object.assign(new Error('to must be YYYY-MM-DD'), { status: 400 });
    filters.push('l.logged_in_at < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(`${to} 00:00:00`);
  }

  const size = Math.min(PAGE_SIZE_MAX, Math.max(1, Number(perPage) || 50));
  const current = Math.max(1, Number(page) || 1);
  const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';

  const [[countRow]] = await db.query(`SELECT COUNT(*) AS total FROM member_login_logtab l ${where}`, params);
  const [rows] = await db.query(
    `SELECT l.id, l.uid, m.username,
            DATE_FORMAT(l.logged_in_at, '%Y-%m-%d %H:%i:%s') AS logged_in_at,
            l.ip_address, l.user_agent
       FROM member_login_logtab l
       LEFT JOIN memberstab m ON m.uid = l.uid
       ${where}
      ORDER BY l.logged_in_at DESC, l.id DESC
      LIMIT ?, ?`,
    [...params, (current - 1) * size, size]
  );
  return { rows, total: Number(countRow?.total || 0), page: current, perPage: size };
}

module.exports = { recordMemberLogin, listMemberLogins };
