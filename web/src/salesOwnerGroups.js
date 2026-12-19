// Only top-level comparison rows contribute to totals. B2C already includes its trips.
export function salesOwnerGroups(rows, sort) {
  const groups = new Map();
  for (const row of rows) {
    const name = row.owner_name?.trim() || 'Unassigned';
    const key = row.owner_id != null ? `id:${row.owner_id}` : `name:${name}`;
    if (!groups.has(key)) groups.set(key, { key, name, entries: [], agents: new Set(), programs: new Set(), a: 0, b: 0 });
    const group = groups.get(key);
    group.entries.push(row);
    group.agents.add(row.agent_key);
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
  })).sort((x, y) => {
    if (sort === 'diff_asc') return x.difference - y.difference;
    if (sort === 'diff_desc') return y.difference - x.difference;
    return y.amount_b - x.amount_b || y.amount_a - x.amount_a;
  });
}
