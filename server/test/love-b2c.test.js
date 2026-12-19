const { test } = require('node:test');
const assert = require('node:assert/strict');
const { compareMonthly } = require('../src/love-b2c');

const sale = (name, program, amount, id) => ({
  agent_name: name, agent_key: id || name, rate_agent_id: id, program, amount, imported: !id,
});
const a = [
  sale('Love Powpiao', 'Similan', 125),
  sale('Love powpiao', 'Surin', 175),
  sale('Love  Ning', 'Surin', 55),
];
const b = [sale('Love Andaman', 'Similan', 400, 'a_b2c'), sale('Love Ning', 'Surin', 25)];
const sums = rows => ['amount_a','amount_b'].map(k => rows.reduce((s,r) => s + r[k], 0));

test('live reports list historical names without allocating any new sales', () => {
  const live = [sale('Love Andaman','Similan',100,'a_b2c')];
  const roster = ['Love Powpiao','Love  powpiao','Love Ning','Love Mam','Love Andaman','Love PR','Love Andaman Website']
    .map((source_name,i) => ({ source_name, programs: i === 1 ? ['Similan','Surin'] : ['Similan'] }));
  const accounts = [{ id: 1, name: 'LOVE MAM', rate_agent_id: 'mam' }];
  for (const q of ['', 'paopiao', 'love b2c', 'love andaman b2c']) {
    const result = compareMonthly(live, live, q, accounts, roster);
    const group = result.find(r => r.members);
    assert.equal(group.agent_name, 'Love Andaman B2C');
    assert.deepEqual(group.historical_members.map(m=>m.agent_name), ['Love Powpiao','Love Ning']);
    assert.deepEqual(group.historical_members[0].children.map(t=>t.program), ['Similan','Surin']);
    assert.deepEqual(group.historical_members[1].children.map(t=>t.program), ['Similan']);
    assert.deepEqual(sums(group.members),[0,0]);
    assert.deepEqual(sums(result),q ? [0,0] : [100,100]);
  }
  assert.deepEqual(compareMonthly([], [], '', accounts, roster), []);
});

test('an existing Rate ID overrides a historical alias', () => {
  const live = [
    sale('Love Andaman', 'Similan', 5865300, 'a_b2c'),
    sale('LOVE IRIS', 'Similan', 62300, 'iris'),
    sale('Love Nym', 'Surin', 46800, 'nym'),
    sale('Love Neem', 'Similan', 10000, 'neem'),
    sale('Love Mam', 'Surin', 6100, 'mam'),
  ];
  const history = [...a, { ...sale('Love Iris', 'Similan', 18400, 'iris'), imported: true }];
  const result = compareMonthly(history, live, '');
  assert.deepEqual(sums(result), [18755, 5990500]);
  assert.deepEqual(sums(result.filter(r => r.children)), [355, 0]);
  assert.equal(result.length, 6);
  assert.deepEqual(compareMonthly(live, live, 'love b2c'), []);
  assert.deepEqual(compareMonthly(live, live, 'powpiao'), []);
});

test('match historical staff by name or code, including accounts with no live sales', () => {
  const accounts = [
    { id: 42, name: 'LOVE IRIS', rate_agent_id: 'iris' },
    { id: 45, name: 'Mam', ref_code: 'LOVEMAM', rate_agent_id: 'mam' },
    { id: 47, name: 'Love Nym', rate_agent_id: 'nym' },
    { id: 48, name: 'Love Neem', rate_agent_id: 'neem' },
  ];
  const history = [...a, ...['Love  Iris','Love Mam','Love Nym','Love Neem'].map(n=>sale(n,'Surin',100))];
  const live = [{ ...sale('LOVE IRIS','Surin',200,'iris'), agent_key:'42' }];
  const rows = compareMonthly(history,live,'',accounts);
  assert.deepEqual(sums(rows),[755,200]);
  assert.deepEqual(sums(rows.filter(r=>r.children)),[355,0]);
  assert.equal(rows.length,5);
  assert.deepEqual(sums(rows.filter(r=>r.rate_agent_id==='iris')),[100,200]);
  assert.deepEqual(sums(compareMonthly(history,[],'lovemam',accounts)),[100,0]);
  assert.deepEqual(sums(compareMonthly(history,[],'love b2c',accounts)),[355,0]);
});

test('ambiguous account names neither duplicate sales nor fall back to B2C', () => {
  const accounts = [1,2].map(id=>({ id, name:'Love Ning', rate_agent_id:`ning${id}` }));
  const rows = compareMonthly(a,[],'',accounts);
  assert.deepEqual(sums(rows),[355,0]);
  assert.deepEqual(sums(rows.filter(r=>r.children)),[300,0]);
});

test('both breakdowns reconcile and preserve individual trips without attributing anonymous sales', () => {
  const rows = compareMonthly(a,b,'');
  assert.equal(rows.length,2);
  const group = rows.find(r => r.members);
  assert.deepEqual(sums(rows),[355,425]);
  assert.equal(group.agent_name,'Love Andaman B2C');
  for (const view of [[group],group.children,group.members,group.members.flatMap(m=>m.children)]) {
    assert.deepEqual(sums(view),[355,25]);
  }
  const pow = group.members.find(m => m.agent_name === 'Love Powpiao');
  assert.equal(pow.children.length,2);
  assert.equal(pow.amount_a,300);
  assert.equal(pow.amount_b,null);
  assert.equal(group.children.find(r=>r.program==='Surin').amount_a,230);
});

test('separate channels and agencies stay outside the group; alias searches return the whole team', () => {
  const separate = ['Love Andaman Website','Love PR','Love Gift Voucher','Love Guide','Love Customer',
    'Love Sea Tour','Love Andaman · Company','Love Nine Andaman','Love Andaman Travel'];
  const rows = [...a,...separate.map(n=>sale(n,'Similan',1))];
  assert.equal(compareMonthly(rows,b,'').length,separate.length+2);
  assert.deepEqual(sums(compareMonthly(rows,b,'a_b2c')),[0,400]);
  for (const term of ['paopiao','love b2c','ning']) {
    assert.deepEqual(sums(compareMonthly(rows,b,term)),[355,25]);
  }
  assert.deepEqual(sums(compareMonthly(rows,b,'website')),[1,0]);
});

test('synced owners stay in B2B even without agent IDs; shared sales remain separate', () => {
  const owners = ['s04','s05'].map(sales_id => ({ sales_id }));
  const people = ['Love Nana','LOVE MIKHAIL','Love Ning'];
  const rows = compareMonthly(people.map(n => sale(n,'Surin',10)),b,'',[],[],owners);
  assert.deepEqual(sums(rows.filter(r => r.channel === 'B2B')),[20,0]);
  assert.deepEqual(sums(rows.filter(r => r.channel === 'shared')),[0,400]);
  const roster = people.map(source_name => ({ source_name, programs:['Surin'] }));
  const live = compareMonthly([b[0]],[b[0]],'',[],roster,owners);
  assert.deepEqual(live.find(r => r.members).historical_members.map(m=>m.agent_name),['Love Ning']);
});
