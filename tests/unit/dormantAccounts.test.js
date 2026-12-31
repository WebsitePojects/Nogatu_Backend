const test = require('node:test');
const assert = require('node:assert');
const { listDormantAccounts, NEVER_DORMANT } = require('../../services/dormantAccounts');

function fakeDb({ summary = { total: 2, with_cash: 1, total_cash: '150.50' }, rows = [] } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      return [calls.length === 1 ? [summary] : rows];
    },
  };
}

test('returns the totals of the whole list and one page of rows', async () => {
  const db = fakeDb({ rows: [{ uid: 9, username: 'a', cash_balance: '150.50' }] });
  const result = await listDormantAccounts({}, { db });

  assert.strictEqual(result.total, 2);
  assert.strictEqual(result.withCash, 1);
  assert.strictEqual(result.totalCash, 150.5);
  assert.strictEqual(result.page, 1);
  assert.strictEqual(result.perPage, 50);
  assert.strictEqual(result.rows.length, 1);
  assert.deepStrictEqual(db.calls[1].params.slice(-2), [0, 50]);
});

test('only reads: every statement is a SELECT', async () => {
  const db = fakeDb();
  await listDormantAccounts({}, { db });
  for (const { sql } of db.calls) assert.match(sql.trim(), /^SELECT/);
});

test('company accounts are excluded by name', async () => {
  const db = fakeDb();
  await listDormantAccounts({}, { db });
  assert.strictEqual(NEVER_DORMANT.length, 8);
  for (const call of db.calls) assert.ok(call.params.some((p) => p === NEVER_DORMANT));
});

test('page and page size are clamped', async () => {
  const db = fakeDb();
  const result = await listDormantAccounts({ page: '-3', perPage: '100000' }, { db });
  assert.strictEqual(result.page, 1);
  assert.strictEqual(result.perPage, 200);

  const third = fakeDb();
  await listDormantAccounts({ page: '3', perPage: '10' }, { db: third });
  assert.deepStrictEqual(third.calls[1].params.slice(-2), [20, 10]);
});

test('search is literal text, never a LIKE wildcard or SQL', async () => {
  const db = fakeDb();
  await listDormantAccounts({ search: " 50%_'x\\ " }, { db });
  for (const call of db.calls) {
    assert.ok(call.params.includes("%50\\%\\_'x\\\\%"));
    assert.ok(!call.sql.includes("50%_'x"));
  }
});

test('an array or object search value is refused', async () => {
  await assert.rejects(listDormantAccounts({ search: ['a', 'b'] }, { db: fakeDb() }), { status: 400 });
});
