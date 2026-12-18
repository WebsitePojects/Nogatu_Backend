const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..', '..');
const servicePath = path.join(repoRoot, 'services', 'voucher.js');
const dbPath = path.join(repoRoot, 'config', 'database.js');

function loadServiceWithPool(pool) {
  const savedDb = require.cache[dbPath];
  delete require.cache[servicePath];
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { pool } };
  try {
    return require(servicePath);
  } finally {
    delete require.cache[servicePath];
    if (savedDb) require.cache[dbPath] = savedDb; else delete require.cache[dbPath];
  }
}

function recordingPool(affectedRows = 0) {
  const calls = [];
  return {
    calls,
    pool: {
      query: async (sql, params) => {
        calls.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params });
        return [{ affectedRows }];
      },
    },
  };
}

test('expireDueVouchers with no uid expires every due Active voucher on both clocks', async () => {
  const { calls, pool } = recordingPool(3);
  const { expireDueVouchers } = loadServiceWithPool(pool);

  const expired = await expireDueVouchers();

  assert.equal(expired, 3);
  assert.equal(calls.length, 1);
  const { sql, params } = calls[0];
  assert.match(sql, /^UPDATE voucherstab SET status = 2 WHERE status = 1 /);
  assert.match(sql, /first_used_at IS NULL AND expiry_date < NOW\(\)/);
  assert.match(sql, /first_used_at IS NOT NULL AND use_expires_at IS NOT NULL AND use_expires_at < NOW\(\)/);
  assert.doesNotMatch(sql, /uid = \?/);
  assert.deepEqual(params, []);
});

test('expireDueVouchers with a uid touches only that member', async () => {
  const { calls, pool } = recordingPool(1);
  const { expireDueVouchers } = loadServiceWithPool(pool);

  assert.equal(await expireDueVouchers({ uid: 7001 }), 1);
  assert.match(calls[0].sql, /WHERE status = 1 AND uid = \?/);
  assert.deepEqual(calls[0].params, [7001]);
});

test('expireDueVouchers with uid null matches nobody instead of everybody', async () => {
  const { calls, pool } = recordingPool(0);
  const { expireDueVouchers } = loadServiceWithPool(pool);

  await expireDueVouchers({ uid: null });
  assert.match(calls[0].sql, /uid = \?/);
  assert.deepEqual(calls[0].params, [null]);
});
