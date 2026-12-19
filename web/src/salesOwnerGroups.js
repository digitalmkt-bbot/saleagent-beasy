// Only top-level comparison rows contribute to totals. B2C already includes its trips.
export function salesOwnerGroups(rows, sort, byChannel = false) {
  const groups = new Map();
  for (const row of rows) {
    const name = byChannel ? (row.members ? 'Love Andaman B2C' : row.channel || (row.rate_agent_id?.trim() ? 'B2B' : 'Unclassified'))
      : row.owner_name?.trim() || 'Unassigned';
    const key = byChannel ? `channel:${name}` : row.owner_id != null ? `id:${row.owner_id}` : `name:${name}`;
    if (!groups.has(key)) groups.set(key, { key, name, entries: [], agents: new Set(), programs: new Set(), a: 0, b: 0 });
    const group = groups.get(key);
    group.entries.push(row);
    if (!row.rosterOnly) group.agents.add(row.agent_key);
    for (const entry of row.children || [row]) {
      if (entry.program) group.programs.add(entry.program);
    }
    group.a += Number(row.amount_a || 0);
    group.b += Number(row.amount_b || 0);
  }
  return [...groups.values()].map(({ key, name, entries, agents, programs, a, b }) => ({
    ownerKey: key, owner_name: name, entries, agentCount: agents.size, programCount: programs.size,
    amount_a: a, amount_b: b, difference: b - a,
    change_pct: a ? Math.round((b - a) / a * 1000) / 10 : null,
  })).sort(orderBy(sort));
}

function orderBy(sort) {
  if (sort === 'diff_asc') return (x,y) => (x.difference ?? 0) - (y.difference ?? 0);
  if (sort === 'diff_desc') return (x,y) => (y.difference ?? 0) - (x.difference ?? 0);
  return (x,y) => (y.amount_b ?? 0) - (x.amount_b ?? 0) || (y.amount_a ?? 0) - (x.amount_a ?? 0);
}

// A live B2C amount belongs to the account, never to the historical roster.
export function memberEntries(group, liveA, liveB) {
  const members = liveA && liveB ? [...group.members, ...(group.historical_members || [])] : group.members;
  return members.map(member => {
    const named = member.rate_agent_id !== 'a_b2c';
    const flags = { unavailableA: named && liveA, unavailableB: named && liveB };
    return { ...member, ...flags, children: member.children.map(trip => ({ ...trip, ...flags })) };
  });
}

function agentEntries(rows, split, sort) {
  if (split) return rows.flatMap(r => r.children || [r]).sort(orderBy(sort));
  const agents = new Map();
  for (const row of rows) {
    if (row.children) {
      agents.set(row.agent_key, row);
      continue;
    }
    if (!agents.has(row.agent_key)) agents.set(row.agent_key, {
      ...row, program: '', amount_a: 0, amount_b: 0, children: [],
    });
    const agent = agents.get(row.agent_key);
    agent.children.push(row);
    agent.amount_a += Number(row.amount_a || 0);
    agent.amount_b += Number(row.amount_b || 0);
    if (agent.owner_id !== row.owner_id) agent.owner_name = '—';
    agent.difference = agent.amount_b - agent.amount_a;
    agent.change_pct = agent.amount_a ? Math.round(agent.difference / agent.amount_a * 1000) / 10 : null;
  }
  return [...agents.values()].sort(orderBy(sort));
}

export function monthlyDisplay(rows, view, split, sort, liveA, liveB) {
  if (view === 'agent') return agentEntries(rows, split, sort);
  const channels = view === 'channel';
  const groups = salesOwnerGroups(rows, sort, channels);
  if (channels && !sort) {
    const order = ['Love Andaman B2C', 'shared', 'B2B', 'Unclassified'];
    groups.sort((a,b) => order.indexOf(a.owner_name) - order.indexOf(b.owner_name));
  }
  return groups.map(g => {
    if (g.entries.every(r => r.rosterOnly)) g.unavailableA = g.unavailableB = true;
    if (channels && g.entries[0].members) {
      const members = memberEntries(g.entries[0], liveA, liveB);
      const { unavailableA, unavailableB } = g.entries[0];
      return { ...g, b2c: true, unavailableA, unavailableB, agentCount: members.length, entries: agentEntries(members, split, sort) };
    }
    return { ...g, entries: agentEntries(g.entries, split, sort) };
  });
}
