const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../src/db');
const rate = require('../src/rate-report-api');
db.q = async () => ({ rows: [] });
rate.tripSales = async () => [
  { agent_id: null, route_name: 'Krabi + Phang Nga', allocated_revenue: 150 },
  { agent_id: null, route_name: 'Airport transfer', allocated_revenue: 25 },
];
const { liveRows } = require('../src/live-performance');
const { compareMonthly } = require('../src/love-b2c');

test('monthly comparison retains anonymous bookings for supported programs only', async () => {
  const rows = await liveRows(1, '2026-12', '2026-12', { includeAnonymous: true });
  const result = compareMonthly([], rows, '');
  assert.deepEqual(result.map(r => [r.channel, r.program, r.amount_b]), [['unassigned', 'Krabi + Phang Nga', 150]]);
  assert.deepEqual(await liveRows(1, '2026-12'), []);
});
