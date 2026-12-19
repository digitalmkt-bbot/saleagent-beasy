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

test('historical staff aliases group with B2C but separate live accounts remain independent', () => {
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
  assert.deepEqual(sums(result.filter(r => r.children)), [18755, 5865300]);
  assert.equal(result.length, 5);
  const [group] = compareMonthly(live, live, 'love b2c');
  assert.deepEqual(group.members.map(m => m.agent_name), ['Love Andaman']);
  assert.deepEqual(compareMonthly(live, live, 'powpiao'), []);
  assert.deepEqual(compareMonthly([sale('Love Nym', 'Surin', 100)], [], 'love b2c'), []);
});

test('both breakdowns reconcile and preserve individual trips without attributing anonymous sales', () => {
  const rows = compareMonthly(a,b,'');
  assert.equal(rows.length,1);
  const [group] = rows;
  assert.equal(group.agent_name,'Love B2C');
  for (const view of [rows,group.children,group.members,group.members.flatMap(m=>m.children)]) {
    assert.deepEqual(sums(view),[355,425]);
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
  assert.equal(compareMonthly(rows,b,'').length,separate.length+1);
  for (const term of ['paopiao','love b2c','ning','a_b2c']) {
    assert.deepEqual(sums(compareMonthly(rows,b,term)),[355,425]);
  }
  assert.deepEqual(sums(compareMonthly(rows,b,'website')),[1,0]);
});
