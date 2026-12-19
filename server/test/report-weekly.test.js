const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../src/db');
const rate = require('../src/rate-report-api');
const scope = require('../src/rate-scope');

const dates = { aFrom: '2025-12-01', aTo: '2025-12-03', bFrom: '2026-12-01', bTo: '2026-12-03' };
const calls = [];
let reads = 0;
db.q = async (_, args) => {
  reads++;
  assert.equal(args[0], 1);
  return { rows: args[1] === dates.aFrom ? [
    { day: dates.aFrom, agent_id: 'a13', agent_name: 'SAYAMA', revenue: 125.55 },
    { day: dates.aTo, agent_id: 'a13', agent_name: 'SAYAMA', revenue: 75.45 },
  ] : [] };
};
scope.rateReportScopeFor = async user => user.scope;
rate.bookingSales = async (from, to, { salesId, agent }) => {
  calls.push([from, to, salesId]);
  return agent ? [] : [{ agent_id: 'a13', agent_name: 'SAYAMA', revenue: 300 }];
};
const handler = require('../src/routes/report-weekly').stack[0].route.stack[0].handle;
async function report(query, scope = { all: true }) {
  calls.length = reads = 0;
  let result;
  await handler({ user: { company_id: 1, scope }, query }, { json: x => { result = x; } }, e => { throw e; });
  return result;
}

test('adds archived days and only fills gaps from Rate, merging matching IDs', async () => {
  const r = await report(dates);
  assert.deepEqual(calls, [['2025-12-02','2025-12-02',undefined],[dates.bFrom,dates.bTo,undefined]]);
  assert.equal(r.rows.length, 1);
  assert.equal(r.summary.amountA, 501);
  assert.equal(r.summary.amountB, 300);
  assert.equal(r.summary.difference, -201);
});

test('filtered agents do not change coverage; identical ranges load once', async () => {
  const r = await report({ ...dates, bFrom: dates.aFrom, bTo: dates.aTo, agent: 'other' });
  assert.deepEqual(calls, [['2025-12-02','2025-12-02',undefined]]);
  assert.equal(reads, 1);
  assert.equal(r.rows.length, 0);
});

test('staff only receive their scoped Rate results', async () => {
  await report(dates, { all: false, code: 'staff1' });
  assert.equal(reads, 0);
  assert.deepEqual(calls, [[dates.aFrom,dates.aTo,'staff1'],[dates.bFrom,dates.bTo,'staff1']]);
  const denied = await report(dates, { all: false, code: null });
  assert.equal(reads + calls.length + denied.rows.length, 0);
});
