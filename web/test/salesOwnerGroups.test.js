import test from 'node:test';
import assert from 'node:assert/strict';
import { salesOwnerGroups } from '../src/salesOwnerGroups.js';

const rows = [
  { owner_id: 1, owner_name: 'Misha', agent_key: 'A', program: 'Similan', amount_a: 100, amount_b: 130 },
  { owner_id: 1, owner_name: 'Misha', agent_key: 'A', program: 'Surin', amount_a: 50, amount_b: 20 },
  { owner_id: '1', owner_name: 'Misha', agent_key: 'B', program: 'Surin', amount_a: 50, amount_b: 100 },
  { owner_name: 'Unassigned', agent_key: 'B2C', amount_a: 400, amount_b: 300,
    children: [{ program: 'Surin', amount_a: 250 }, { program: 'Similan', amount_a: 150 }] },
];

test('counts agents and programs once, and calculates change from owner totals', () => {
  const [unassigned, misha] = salesOwnerGroups(rows);
  assert.deepEqual([misha.agentCount, misha.programCount, misha.amount_a, misha.amount_b, misha.change_pct],
    [2, 2, 200, 250, 25]);
  assert.deepEqual([unassigned.agentCount, unassigned.programCount, unassigned.amount_a, unassigned.amount_b],
    [1, 2, 400, 300]);
  assert.deepEqual([misha, unassigned].flatMap(g => g.entries), rows);
});

test('keeps distinct IDs separate and sorts by owner difference', () => {
  const extra = { ...rows[0], owner_id: 2, amount_a: null, amount_b: 500 };
  const result = salesOwnerGroups([...rows, extra], 'diff_desc');
  assert.deepEqual(result.map(g => g.difference), [500, 50, -100]);
  assert.equal(result[0].change_pct, null);
  assert.deepEqual(salesOwnerGroups(rows, 'diff_asc').map(g => g.difference), [-100, 50]);
  assert.deepEqual(salesOwnerGroups([]), []);
});
