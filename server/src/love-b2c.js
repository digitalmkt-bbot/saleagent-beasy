// Monthly display aliases only. Never infer membership from a "Love" prefix.
const normalize = s => String(s || '').toLowerCase().replace(/[\s'’]/g, '').replace('paopiao', 'powpiao');
const team = new Set(`andaman b2c powpiao paopiao ning rung nun may boom nina kwang mind
  oil&praew tai sun mam iris ying mikhail anastasiya anastasia anastasiia neena jin
  bogdan zoom film flim noi toey nana music neem harry kwan mild nym`.split(/\s+/).map(s => 'love' + s));

// Look up accounts even when they had no sales in either month. Do not change
// CRM ownership or use inferred name matches to grant access to sales rows.
function accountIndex(accounts) {
  const index = new Map();
  for (const account of accounts) {
    for (const name of [account.name, account.ref_code]) {
      const key = normalize(name);
      if (!team.has(key)) continue;
      if (!index.has(key)) index.set(key, account);
      else if (index.get(key)?.id !== account.id) index.set(key, null);
    }
  }
  return index;
}

// Verified historical nicknames mapped to Ops sales_people IDs, never CRM permissions.
const staffIds = { loveiris: 's01', lovemam: 's02', lovenym: 's03', lovenana: 's04', lovemikhail: 's05' };
const sharedAliases = new Set(['loveandaman', 'loveb2c']);
function compareMonthly(rowsA, rowsB, agentQuery, accounts = [], roster = [], rateOwners = []) {
  const typeOwners = new Set(rateOwners.map(r => r.sales_id));
  const directory = accountIndex(accounts);
  const merged = new Map();
  const members = new Map();
  const owners = new Set();
  const group = { agent_key: 'group:love-b2c', agent_name: 'Love Andaman B2C', rate_agent_id: null,
    program: '', amount_a: null, amount_b: null, children: [] };
  const add = (row, key, amount) => { row[key] = (row[key] ?? 0) + Number(amount); };
  function put(r, key) {
    const name = normalize(r.agent_name);
    const alias = r.imported && !r.rate_agent_id && team.has(name);
    const account = alias && directory.get(name);
    if (account) r = { ...r, agent_key: String(account.id), rate_agent_id: account.rate_agent_id,
      agent_code: account.ref_code };
    // Ambiguous matches stay separate; only genuinely unmatched staff aliases fall back to B2C.
    const shared = r.rate_agent_id === 'a_b2c' || (alias && !directory.has(name) && sharedAliases.has(name));
    const ownsType = alias && typeOwners.has(staffIds[name]);
    const internal = alias && !shared && !ownsType && !directory.has(name);
    if (shared) r = { ...r, agent_key: 'shared:a_b2c', agent_name: 'Love Andaman (ไม่ระบุผู้ขาย)' };
    const agent = internal ? group : r;
    const k = `${agent.agent_key}|${r.program}`;
    if (!merged.has(k)) merged.set(k, { agent_key: agent.agent_key, rate_agent_id: agent.rate_agent_id || null,
      agent_name: agent.agent_name, owner_id: r.owner_id || null, owner_name: r.owner_name || 'Unassigned',
      channel: shared ? 'shared' : ownsType ? 'B2B' : undefined,
      program: r.program, amount_a: null, amount_b: null });
    const row = merged.get(k);
    add(row, key, r.amount);
    if (!row.rate_agent_id && r.rate_agent_id) row.rate_agent_id = r.rate_agent_id;
    if (!row.owner_id && r.owner_id) { row.owner_id = r.owner_id; row.owner_name = r.owner_name; }
    if (internal) {
      const id = name;
      if (!members.has(id)) members.set(id, {
        agent_key: `member:${id}`, agent_name: r.agent_name, rate_agent_id: r.rate_agent_id,
        owner_name: r.owner_name, program: '', amount_a: null, amount_b: null, trips: new Map(),
      });
      const member = members.get(id);
      if (!member.trips.has(r.program)) member.trips.set(r.program, {
        agent_key: member.agent_key, agent_name: member.agent_name, rate_agent_id: r.rate_agent_id,
        owner_name: r.owner_name, program: r.program, amount_a: null, amount_b: null,
      });
      add(member, key, r.amount);
      add(member.trips.get(r.program), key, r.amount);
      owners.add(r.owner_name || 'Unassigned');
      add(group, key, r.amount);
    }
    if ([r.agent_name, r.agent_code, r.rate_agent_id].some(matches) ||
        (internal && normalize(r.agent_name).includes(normalize(agentQuery)))) row.match = true;
  }
  const matches = value => String(value || '').toLowerCase().includes(agentQuery);
  const order = (x,y) => y.amount_b - x.amount_b || y.amount_a - x.amount_a ||
    x.agent_name.localeCompare(y.agent_name) || x.program.localeCompare(y.program);
  function finish(row) {
    const a = row.amount_a || 0, difference = (row.amount_b || 0) - a;
    return { ...row, difference, change_pct: a ? Math.round(difference / a * 1000) / 10 : null };
  }
  rowsA.forEach(r => put(r, 'amount_a'));
  rowsB.forEach(r => put(r, 'amount_b'));
  const rows = [];
  const names = new Map();
  for (const { source_name: name, programs } of roster) {
    const id = normalize(name);
    if (!team.has(id) || directory.has(id) || sharedAliases.has(id) || typeOwners.has(staffIds[id])) continue;
    if (!names.has(id)) names.set(id, { agent_key: `member:${id}`, agent_name: name.trim().replace(/\s+/g, ' '), programs: new Set() });
    for (const program of programs) names.get(id).programs.add(program);
  }
  group.historical_members = [...names.values()].map(({ programs, ...member }) => ({
    ...member, children: [...programs].sort().map(program => ({ ...member, program })),
  }));
  let groupMatch = [group.agent_name, 'Love B2C'].some(matches)
    || [...names.keys()].some(id => id.includes(normalize(agentQuery)));
  for (const { match, ...row } of merged.values()) {
    if (row.agent_key === group.agent_key) {
      groupMatch ||= match;
      group.children.push(finish(row));
    } else if (match) rows.push(finish(row));
  }
  if (!group.children.length && names.size && [...merged.values()].some(r => r.channel === 'shared')) {
    group.rosterOnly = true;
    group.children = [...new Set(group.historical_members.flatMap(m => m.children.map(t => t.program)))]
      .map(program => ({ agent_name: group.agent_name, agent_key: group.agent_key, program }));
  }
  if (groupMatch && group.children.length) {
    if (group.rosterOnly) group.unavailableA = group.unavailableB = true;
    group.owner_name = group.rosterOnly ? 'Unassigned' : owners.size === 1 ? [...owners][0] : '—';
    group.members = [...members.values()].map(({ trips, ...member }) =>
      finish({ ...member, children: [...trips.values()].map(finish).sort(order) })).sort(order);
    group.children.sort(order);
    rows.push(finish(group));
  }
  return rows.sort(order);
}

module.exports = { compareMonthly };
