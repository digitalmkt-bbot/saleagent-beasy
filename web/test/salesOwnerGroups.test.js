import test from 'node:test';
import assert from 'node:assert/strict';
import { monthlyDisplay } from '../src/salesOwnerGroups.js';

const rows = [
  { channel: 'B2B', agent_key: 'a', program: 'Krabi + Phang Nga', amount_a: 50, amount_b: 100 },
  { channel: 'B2B', agent_key: 'a', program: 'Surin', amount_a: 50, amount_b: 20 },
  { channel: 'B2B', agent_key: 'b', program: 'Surin', amount_a: 10, amount_b: 5 },
  { channel: 'B2C', agent_key: 'Love Ning', program: 'Surin', amount_a: 30, unavailableB: true },
  { channel: 'OTA', agent_key: 'KKday', placeholder: true },
  { channel: 'OTA', agent_key: 'Trip.com', amount_a: 100, amount_b: 50 },
  { channel: 'unassigned', agent_key: 'shared', amount_b: 500 },
];

test('four tabs reconcile at both agent and program levels', () => {
  const agents = ['B2B', 'B2C', 'OTA', 'unassigned'].flatMap(view => monthlyDisplay(rows, view, ''));
  assert.equal(agents.length, 6);
  for (const list of [agents, agents.flatMap(a => a.children)]) {
    assert.equal(list.reduce((n, r) => n + (r.amount_a || 0), 0), 240);
    assert.equal(list.reduce((n, r) => n + (r.amount_b || 0), 0), 675);
  }
  assert.equal(agents[0].change_pct, 20);
  assert.deepEqual(agents[0].children.map(r => r.program), ['Krabi + Phang Nga', 'Surin']);
  assert.equal(agents[2].unavailableB, true);
});

test('sorts agents by change while keeping empty OTA platforms last', () => {
  assert.deepEqual(monthlyDisplay(rows, 'B2B', 'diff_asc').map(r => r.agent_key), ['b', 'a']);
  for (const sort of ['', 'diff_asc', 'diff_desc']) {
    const platforms = monthlyDisplay(rows, 'OTA', sort);
    assert.deepEqual(platforms.map(r => r.agent_key), ['Trip.com', 'KKday']);
    assert.deepEqual(platforms[1].children, []);
  }
});
