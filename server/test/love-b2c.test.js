const test = require('node:test');
const assert = require('node:assert/strict');
const { compareMonthly } = require('../src/love-b2c');

const sale = (agent_name, amount = 10, extra = {}) => ({
  agent_key: agent_name, agent_name, program: 'Surin', amount, ...extra,
});
const owners = ['NA NA - Example Person', 'MISHA - Mikhail Example', 'Jane'].map(display_name => ({ display_name }));
const members = ['Love Nana', 'Love New', 'Love Powpiao', 'Love Kwang', 'Love Ning', 'Love Mikhail']
  .map(source_name => ({ source_name }));
const sales = [
  sale('Agency', 100, { owner_id: 1, owner_name: 'Jane' }), sale('Love Misha'), sale('LOVE NA NA'), sale('Love Jane'),
  sale('Love New', 50, { rate_agent_id: 'new' }), sale('Love PR'), sale('Love Ying'),
  sale('Trip . com'), sale('Love Andaman Website', 30, { owner_id: 1 }),
  sale('Love Andaman', 400, { rate_agent_id: 'a_b2c' }), sale('Unknown', 25, { rate_agent_id: 'id' }),
];

test('each booking contributes once, with CRM sales users, vouchers, shared and OTA exceptions', () => {
  const rows = compareMonthly(sales, sales, '', [], [], owners, { members });
  const names = channel => rows.filter(r => r.channel === channel).map(r => r.agent_name);
  assert.deepEqual(names('B2B'), ['Agency', 'Misha', 'NA NA', 'Jane']);
  assert.deepEqual(names('B2C'), ['Love New', 'Love PR (Voucher)', 'Love Ying (Voucher)']);
  assert.deepEqual(names('OTA'), ['Trip.com', 'Love Andaman Website']);
  assert.deepEqual(names('unassigned'), ['Love Andaman', 'Unknown']);
  for (const key of ['amount_a', 'amount_b']) {
    assert.equal(rows.reduce((sum, r) => sum + r[key], 0), sales.reduce((sum, r) => sum + r.amount, 0));
  }
});

test('Love PR and Love Ying are B2C vouchers even without market L or with a rate type', () => {
  const rows = compareMonthly([sale('Love PR'), sale('Love Ying')],
    [sale('LOVE PR (Voucher)'), sale('Love  Ying')], '', [], [],
    [{ display_name: 'Ying' }], { ratedAgents: [{ name: 'Love Ying' }] });
  assert.deepEqual(rows.map(r => [r.channel, r.agent_name, r.amount_a, r.amount_b]), [
    ['B2C', 'Love PR (Voucher)', 10, 10],
    ['B2C', 'Love Ying (Voucher)', 10, 10],
  ]);
});

test('OTA aliases merge across periods, empty platforms respect searches and owner restrictions', () => {
  const rows = compareMonthly([sale('Trip. com'), sale('TRIPCOM')], [sale('Trip.com', 40)], '', [], [], [], { includeOta: true });
  assert.equal(rows.length, 8);
  assert.deepEqual([rows[0].amount_a, rows[0].amount_b], [20, 40]);
  assert.equal(rows.filter(r => r.placeholder).length, 7);
  assert.deepEqual(compareMonthly([], [], 'kk day', [], [], [], { includeOta: true }).map(r => r.agent_name), ['KKday']);
  assert.deepEqual(compareMonthly(sales, [], '', [], [], owners, { members, unassigned: true }).map(r => r.agent_name),
    ['Love Andaman', 'Unknown']);
});

test('historical roster adds no revenue, excludes sales users and unmatched names and merges spelling variants', () => {
  const roster = ['Love Powpiao', 'Love  Paopiao', 'Love Ying', 'Love Nana', 'Love Andaman Website', 'Love Andaman', 'Love Khaolak Holiday']
    .map(source_name => ({ source_name, programs: ['Surin', 'Similan'] }));
  const rows = compareMonthly([], [sale('Love Andaman', 500, { rate_agent_id: 'a_b2c' })], '', [], roster, owners, { members });
  assert.equal(rows.filter(r => r.rosterOnly).length, 4);
  assert.ok(rows.filter(r => r.channel === 'B2C').every(r => r.amount_b === null));
  assert.equal(rows.reduce((sum, r) => sum + r.amount_b, 0), 500);
  assert.equal(compareMonthly([], [], 'paopiao', [], roster, owners, { members }).length, 2);
});

test('market L membership excludes sales users across both periods', () => {
  const input = [sale('Love Kwang'), sale('Love Khaolak Holiday'), sale('Love Film'),
    sale('Love Mikhail'), sale('Love Sea Tour', 20, { owner_id: 1 })];
  const rows = compareMonthly(input, input, '', [], [], owners, { members });
  assert.deepEqual(rows.map(r => r.channel), ['B2C', 'unassigned', 'unassigned', 'B2B', 'B2B']);
  assert.ok(rows.every(r => r.amount_a === r.amount_b));
});

test('Ning variants merge across months; Elephant stays unassigned and off the live roster', () => {
  const elephant = 'LOVE ELEPHANT(THAILAND)';
  const rows = compareMonthly([sale('Love Ning'), sale(elephant, 2700)], [sale('Love  Ning', 20)],
    '', [], [], [], { members });
  assert.deepEqual(rows.map(r => [r.agent_name, r.channel, r.amount_a, r.amount_b]), [
    ['Love Ning', 'B2C', 10, 20], [elephant, 'unassigned', 2700, null],
  ]);
  const roster = [elephant, 'Love  Ning', 'Love Ning'].map(source_name => ({ source_name, programs: ['Surin'] }));
  assert.deepEqual(compareMonthly([], [], '', [], roster, [], { members }).map(r => r.agent_name), ['Love Ning']);
});

test('rate types exclude market L names by name or linked ID, retaining assigned sales', () => {
  const ratedAgents = [{ name: 'LOVE NEW', id: 'a' }, { name: 'Other', id: 'b' }];
  const rows = compareMonthly([sale('Love New', 5, { owner_id: 2 }), sale('Love Kwang', 10, { rate_agent_id: 'b' })],
    [], '', [], [], [], { members, ratedAgents });
  assert.deepEqual(rows.map(r => r.channel), ['B2B', 'unassigned']);
});

test('unique account links historical CRM sales users to live sales; ambiguous names remain separate', () => {
  const account = { id: 42, name: 'Love Nana', rate_agent_id: 'nana' };
  const history = [sale('Love Nana')];
  const live = [sale('Love Nana', 20, { agent_key: '42', rate_agent_id: 'nana' })];
  const rows = compareMonthly(history, live, '', [account], [], owners);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].difference, 10);
  assert.equal(compareMonthly(history, live, '', [account, { ...account, id: 43 }], [], owners).length, 2);
});
