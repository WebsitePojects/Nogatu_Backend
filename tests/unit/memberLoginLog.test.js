const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const bcrypt = require('bcryptjs');

const repoRoot = path.resolve(__dirname, '..', '..');
const { recordMemberLogin, listMemberLogins } = require('../../services/loginLog');

const quietLogger = { warn() {}, error() {} };

function recordingDb(behaviour = () => [{ affectedRows: 1 }]) {
  const calls = [];
  return { calls, db: { query: async (sql, params) => { calls.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params }); return behaviour(sql, params); } } };
}

// ── recordMemberLogin ─────────────────────────────────────────────────────

test('recordMemberLogin writes one row with uid, ip and a clipped user agent', async () => {
  const { calls, db } = recordingDb();
  const ok = await recordMemberLogin({ uid: 7001, ipAddress: '203.0.113.9', userAgent: 'x'.repeat(400) }, { db, logger: quietLogger });
  assert.equal(ok, true);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /^INSERT INTO member_login_logtab \(uid, ip_address, user_agent\)/);
  assert.equal(calls[0].params[0], 7001);
  assert.equal(calls[0].params[1], '203.0.113.9');
  assert.equal(calls[0].params[2].length, 255);
});

test('recordMemberLogin never writes for a missing or invalid uid', async () => {
  for (const uid of [undefined, null, 0, -5, 'abc', 1.5]) {
    const { calls, db } = recordingDb();
    assert.equal(await recordMemberLogin({ uid }, { db, logger: quietLogger }), false, `uid ${uid}`);
    assert.equal(calls.length, 0, `uid ${uid}`);
  }
});

test('recordMemberLogin swallows DB errors (missing table, timeout): a login is never failed by its log', async () => {
  for (const code of ['ER_NO_SUCH_TABLE', 'PROTOCOL_CONNECTION_LOST']) {
    const { db } = recordingDb(() => { throw Object.assign(new Error('boom'), { code }); });
    assert.equal(await recordMemberLogin({ uid: 7001 }, { db, logger: quietLogger }), false);
  }
});

// ── listMemberLogins ──────────────────────────────────────────────────────

test('listMemberLogins filters by uid and an inclusive date range, newest first, capped page size', async () => {
  const { calls, db } = recordingDb((sql) => (/COUNT\(\*\)/.test(sql) ? [[{ total: 3 }]] : [[{ id: 1 }]]));
  const result = await listMemberLogins({ uid: '7001', from: '2026-12-01', to: '2026-12-18', page: 2, perPage: 9999 }, { db });
  assert.equal(result.total, 3);
  assert.equal(result.perPage, 100);
  const list = calls[1];
  assert.match(list.sql, /WHERE l\.uid = \? AND l\.logged_in_at >= \? AND l\.logged_in_at < DATE_ADD\(\?, INTERVAL 1 DAY\)/);
  assert.match(list.sql, /ORDER BY l\.logged_in_at DESC, l\.id DESC LIMIT \?, \?$/);
  assert.deepEqual(list.params, [7001, '2026-12-01 00:00:00', '2026-12-18 00:00:00', 100, 100]);
});

test('listMemberLogins rejects bad filters with status 400 before any query', async () => {
  for (const filters of [{ uid: 'abc' }, { uid: -1 }, { from: '12/01/2026' }, { to: "2026-12-18' OR 1=1" }]) {
    const { calls, db } = recordingDb();
    await assert.rejects(listMemberLogins(filters, { db }), (e) => e.status === 400, JSON.stringify(filters));
    assert.equal(calls.length, 0);
  }
});

// ── POST /api/auth/login records only successful logins ─────────────────

function loadLoginHandler({ member, recorded }) {
  const routePath = path.join(repoRoot, 'routes', 'auth.js');
  const stubs = {
    [path.join(repoRoot, 'config', 'database.js')]: {
      pool: {
        query: async (sql) => (/FROM memberstab m, usertab u/.test(sql) ? [[member]] : [[]]),
      },
    },
    [path.join(repoRoot, 'services', 'audit.js')]: { writeAuditLog: async () => {} },
    [path.join(repoRoot, 'services', 'mailer.js')]: { sendPasswordResetEmail: async () => ({ sent: true }) },
    [path.join(repoRoot, 'services', 'loginLog.js')]: { recordMemberLogin: async (entry) => { recorded.push(entry); return true; } },
  };
  const saved = new Map();
  delete require.cache[routePath];
  for (const [p, exports] of Object.entries(stubs)) {
    saved.set(p, require.cache[p]);
    require.cache[p] = { id: p, filename: p, loaded: true, exports };
  }
  try {
    const router = require(routePath);
    const layer = router.stack.find((l) => l.route && l.route.path === '/login' && l.route.methods.post);
    return layer.route.stack[layer.route.stack.length - 1].handle;
  } finally {
    for (const [p, s] of saved) { if (s) require.cache[p] = s; else delete require.cache[p]; }
    delete require.cache[routePath];
  }
}

async function login(handler, password) {
  const session = {
    regenerate(cb) { cb(); },
    save(cb) { cb(); },
  };
  const res = {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
  await handler({ body: { username: 'ana01', password }, session, ip: '203.0.113.9', headers: { 'user-agent': 'UA' } }, res);
  return res;
}

const PASSWORD = 'CorrectHorse9';
async function memberRow(overrides = {}) {
  return {
    uid: 7001, public_uid: 'P7001', mainid: 7001, accttype: 10, currentaccttype: 10, cdstatus: 0, codeid: 1,
    datereg: '2026-01-01', position: 1, account_status: 'active', account_status_reason: null,
    mUid: 7001, username: 'ana01', password: await bcrypt.hash(PASSWORD, 4), firstname: 'Ana', lastname: 'Cruz',
    ...overrides,
  };
}

test('login: a successful login records exactly one row with the member uid, ip and user agent', async () => {
  const recorded = [];
  const handler = loadLoginHandler({ member: await memberRow(), recorded });
  const res = await login(handler, PASSWORD);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(recorded, [{ uid: 7001, ipAddress: '203.0.113.9', userAgent: 'UA' }]);
});

test('login: a wrong password records nothing', async () => {
  const recorded = [];
  const handler = loadLoginHandler({ member: await memberRow(), recorded });
  const res = await login(handler, 'WrongPassword1');
  assert.equal(res.statusCode, 401);
  assert.equal(recorded.length, 0);
});

test('login: a suspended account (423) records nothing', async () => {
  const recorded = [];
  const handler = loadLoginHandler({ member: await memberRow({ account_status: 'suspended' }), recorded });
  const res = await login(handler, PASSWORD);
  assert.equal(res.statusCode, 423);
  assert.equal(recorded.length, 0);
});
