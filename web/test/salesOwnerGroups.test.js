import test from 'node:test';
import assert from 'node:assert/strict';
import { salesOwnerGroups, monthlyDisplay } from '../src/salesOwnerGroups.js';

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

const trip = (key, program, a, b, id) => ({ agent_key: key, agent_name: key, program,
  amount_a: a, amount_b: b, difference: b - a, rate_agent_id: id });
const b2c = { ...trip('Love Andaman B2C','',70,100,'a_b2c'),
  children: [trip('Love Andaman B2C','Surin',70,100,'a_b2c')],
  members: [
    { ...trip('Love Ning','',70,null), children: [trip('Love Ning','Surin',70,null)] },
    { ...trip('Love Andaman','',null,100,'a_b2c'), children: [trip('Love Andaman','Surin',null,100,'a_b2c')] },
  ],
};
const sales = [b2c, trip('PEGAS','Similan',100,250,'a1'), trip('PEGAS','Surin',50,50,'a1'),
  trip('Unknown','Surin',20,5)];

test('shared revenue stays separate from unavailable named sales and rate owners', () => {
  const rows = [
    { ...trip('Shared','Similan',100,200,'a_b2c'), channel:'shared' },
    { ...trip('Love Nana','Surin',50,0), channel:'B2B' },
    { ...trip('Staff','',null,null), members:[], historical_members:[b2c.members[0]],
      children:[], unavailableA:true, unavailableB:true, rosterOnly:true },
  ];
  for (const split of [true,false]) {
    const groups = monthlyDisplay(rows,'channel',split,'',true,true);
    assert.deepEqual(groups.map(g=>[g.owner_name,g.amount_b]),[['Love Andaman B2C',0],['shared',200],['B2B',0]]);
    assert.ok(groups[0].unavailableA && groups[0].unavailableB);
    assert.equal(groups[2].entries[0].agent_name,'Love Nana');
  }
});

test('all six monthly layouts reconcile, including B2C and unclassified rows', () => {
  const totals = list => ['amount_a','amount_b'].map(k => list.reduce((n,r) => n + Number(r[k] || 0),0));
  for (const view of ['owner','agent','channel']) for (const split of [true,false]) {
    const result = monthlyDisplay(sales,view,split,'',false,true);
    const detail = result.flatMap(r => r.entries || [r]);
    assert.deepEqual(totals(result),[240,405]);
    assert.deepEqual(totals(detail),[240,405]);
    const pegas = detail.filter(r => r.agent_key === 'PEGAS');
    assert.equal(pegas.length,split ? 2 : 1);
    if (!split) {
      assert.equal(pegas[0].children.length,2);
      assert.equal(pegas[0].change_pct,100);
    }
    if (view === 'channel') {
      assert.deepEqual(result.map(g => g.owner_name), ['Love Andaman B2C','B2B','Unclassified']);
      assert.equal(result[2].entries[0].agent_key,'Unknown');
      assert.equal(detail.find(r => r.agent_key === 'Love Ning').unavailableB,true);
    }
  }
});

test('live historical names and their trips do not receive B2C revenue', () => {
  const live = { ...b2c, amount_a: 100, members: [{ ...b2c.members[1], amount_a: 100,
    children: [trip('Love Andaman','Surin',100,100,'a_b2c')] }],
    historical_members: [{ agent_key:'Love Ning', children:[{ agent_key:'Love Ning', program:'Surin' }] }] };
  for (const split of [true,false]) {
    const [g] = monthlyDisplay([live],'channel',split,'',true,true);
    const ning = g.entries.find(r=>r.agent_key==='Love Ning');
    assert.ok(ning.unavailableA && ning.unavailableB);
    assert.equal(g.entries.reduce((n,r)=>n+(r.amount_a||0),0),100);
  }
});
