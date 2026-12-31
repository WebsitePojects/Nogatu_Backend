/**
 * Dormant accounts (management rule, confirmed 2026-12-11): an account is dormant only when NONE of
 * these happened in the last 6 months: encashment, repurchase, upgrade, income received, direct
 * sponsor, code transfer. Logins are left out until six months of login records exist. Registration
 * date is the floor, so a younger account is never dormant.
 *
 * Read-only and computed on each request: what happens to a dormant account is still undecided, so
 * nothing is stored, blocked or moved. An account leaves the list by itself once it has activity.
 */
const { pool } = require('../config/database');

const NEVER_DORMANT = Object.freeze([
  'nogatumain', 'Nogatu01', 'Nogatu02', 'Nogatu03', 'Nogatu04', 'Nogatu05', 'Nogatu06', 'Nogatu07',
]);
const PAGE_SIZE_DEFAULT = 50;
const PAGE_SIZE_MAX = 200;
const SEARCH_MAX_LENGTH = 64;

// Parameters, in order: never-dormant usernames, search pattern (twice), reference time.
const DORMANT_SQL = `
  SELECT a.*
    FROM (
      SELECT u.uid,
             m.username,
             u.account_status,
             DATE_FORMAT(u.datereg, '%Y-%m-%d') AS registered,
             DATE_FORMAT(enc.last_at, '%Y-%m-%d') AS last_encashment,
             DATE_FORMAT(rep.last_at, '%Y-%m-%d') AS last_repurchase,
             DATE_FORMAT(upg.last_at, '%Y-%m-%d') AS last_upgrade,
             DATE_FORMAT(inc.last_at, '%Y-%m-%d') AS last_income,
             DATE_FORMAT(dir.last_at, '%Y-%m-%d') AS last_direct_sponsor,
             DATE_FORMAT(cod.last_at, '%Y-%m-%d') AS last_code_transfer,
             DATE_FORMAT(GREATEST(COALESCE(u.datereg, '1970-01-01'), COALESCE(enc.last_at, '1970-01-01'),
                                  COALESCE(rep.last_at, '1970-01-01'), COALESCE(upg.last_at, '1970-01-01'),
                                  COALESCE(inc.last_at, '1970-01-01'), COALESCE(dir.last_at, '1970-01-01'),
                                  COALESCE(cod.last_at, '1970-01-01')), '%Y-%m-%d') AS last_activity,
             ROUND(COALESCE(p.ttlcashbalance, 0), 2) AS cash_balance
        FROM usertab u
        JOIN memberstab m ON m.uid = u.uid
        LEFT JOIN payouttotaltab p ON p.uid = u.uid
        LEFT JOIN (SELECT uid, MAX(transdate) last_at FROM payouthistorytab
                    WHERE transactiontype = 10 GROUP BY uid) enc ON enc.uid = u.uid
        LEFT JOIN (SELECT uid, MAX(transdate) last_at FROM repurchasetab GROUP BY uid) rep ON rep.uid = u.uid
        LEFT JOIN (SELECT uid, MAX(transdate) last_at FROM upgradetab GROUP BY uid) upg ON upg.uid = u.uid
        LEFT JOIN (SELECT uid, MAX(transdate) last_at FROM payouthistorytab
                    WHERE transactiontype = 1
                      AND (income1 + income2 + income3 + income4 + income5 + income6) > 0
                    GROUP BY uid) inc ON inc.uid = u.uid
        LEFT JOIN (SELECT drefid AS uid, MAX(datereg) last_at FROM usertab
                    WHERE drefid IS NOT NULL AND drefid <> uid GROUP BY drefid) dir ON dir.uid = u.uid
        LEFT JOIN (SELECT x.uid, MAX(x.at) last_at FROM (
                     SELECT from_uid AS uid, created_at AS at FROM activation_code_usagetab
                      WHERE event_type = 'transfer' AND from_uid IS NOT NULL
                     UNION ALL
                     SELECT to_uid, created_at FROM activation_code_usagetab
                      WHERE event_type IN ('transfer', 'release', 'admin_transfer') AND to_uid IS NOT NULL
                   ) x GROUP BY x.uid) cod ON cod.uid = u.uid
       WHERE m.username NOT IN (?)
         AND (? = '' OR m.username LIKE ?)
    ) a
   WHERE a.last_activity < DATE_FORMAT(COALESCE(?, NOW()) - INTERVAL 6 MONTH, '%Y-%m-%d')`;

function toSearchPattern(search) {
  if (search === undefined || search === null) return '';
  if (typeof search !== 'string') throw Object.assign(new Error('search must be text'), { status: 400 });
  const text = search.trim().slice(0, SEARCH_MAX_LENGTH);
  return text ? `%${text.replace(/[\\%_]/g, '\\$&')}%` : '';
}

/** `asOf` exists for verification against a fixed date; the admin route never passes it. */
async function listDormantAccounts({ search, page, perPage, asOf = null } = {}, { db = pool } = {}) {
  const pattern = toSearchPattern(search);
  const size = Math.min(PAGE_SIZE_MAX, Math.max(1, Math.trunc(Number(perPage)) || PAGE_SIZE_DEFAULT));
  const current = Math.max(1, Math.trunc(Number(page)) || 1);
  const params = [NEVER_DORMANT, pattern, pattern, asOf];

  const [[summary]] = await db.query(
    `SELECT COUNT(*) AS total, SUM(d.cash_balance > 0) AS with_cash, SUM(d.cash_balance) AS total_cash
       FROM (${DORMANT_SQL}) d`,
    params
  );
  const [rows] = await db.query(
    `SELECT d.* FROM (${DORMANT_SQL}) d ORDER BY d.cash_balance DESC, d.uid LIMIT ?, ?`,
    [...params, (current - 1) * size, size]
  );

  return {
    total: Number(summary?.total || 0),
    withCash: Number(summary?.with_cash || 0),
    totalCash: Number(summary?.total_cash || 0),
    rows,
    page: current,
    perPage: size,
  };
}

module.exports = { listDormantAccounts, NEVER_DORMANT };
