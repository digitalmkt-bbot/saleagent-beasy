// Each tab owns its program rows. Expansion never changes totals or exports.
export function monthlyDisplay(rows, view, sort) {
  const agents = new Map();
  for (const row of rows) {
    if (row.channel !== view) continue;
    if (!agents.has(row.agent_key)) agents.set(row.agent_key, {
      ...row, program: '', amount_a: 0, amount_b: 0, children: [],
    });
    const agent = agents.get(row.agent_key);
    if (!row.placeholder) agent.children.push(row);
    agent.amount_a += Number(row.amount_a || 0);
    agent.amount_b += Number(row.amount_b || 0);
    agent.unavailableA &&= row.unavailableA;
    agent.unavailableB &&= row.unavailableB;
    agent.difference = agent.amount_b - agent.amount_a;
    agent.change_pct = agent.amount_a ? Math.round(agent.difference / agent.amount_a * 1000) / 10 : null;
  }
  return [...agents.values()].sort((a,b) =>
    Number(!!a.placeholder) - Number(!!b.placeholder) ||
    (sort === 'diff_asc' ? a.difference - b.difference : sort === 'diff_desc' ? b.difference - a.difference :
      b.amount_b - a.amount_b || b.amount_a - a.amount_a));
}
