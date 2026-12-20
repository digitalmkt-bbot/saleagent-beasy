// Live trip-month sales from the Rate API, mapped to CRM customers and import programs.
const { q } = require('./db');
const { tripMonths, tripSales } = require('./rate-report-api');

// route name -> performance_program.code (the 7 programs of the Excel workbook); other routes
// (transfers, shows, parks) are not in the workbook either and are left out.
// Match on the code, never the name: the display name differs between environments (prod calls
// whale-shark "Whale Shark (PP+Maiton)"), and the page filters and merges rows by that exact name.
// Order matters: Whale Shark is a Phi Phi trip, and the Khao Lak airport transfer mentions Phang Nga.
const PROGRAM_RULES = [
  [/whale|maiton/i, 'whale-shark', 'Phi Phi Maiton (Whale Shark)'],
  [/similan/i, 'similan', 'Similan'],
  [/phi ?phi/i, 'phi-phi-special', 'Phi Phi Special'],
  [/surin/i, 'surin', 'Surin'],
  [/krabi/i, 'krabi-phang-nga', 'Krabi + Phang Nga'],
  [/nyaung/i, 'nyaung-oo-phee', 'Nyaung Oo Phee'],
  [/se ?la ?va/i, 'se-la-va', 'Se La Va'],
];
const programRule = route => PROGRAM_RULES.find(([re]) => re.test(route || '')) || null;

// Trips booked ahead would otherwise make a future month the default comparison.
const bangkokDay = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const bangkokMonth = () => bangkokDay().slice(0, 7);
const nextMonth = m => { const [y, mo] = m.split('-').map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; };
const monthEnd = m => new Date(Date.parse(`${nextMonth(m)}-01T00:00:00Z`) - 86400e3).toISOString().slice(0, 10);

async function checkOpsHealth() {
  const today = bangkokDay();
  await tripMonths(today, today, 4000);
}

// Months that have confirmed trips, from fromMonth up to the current month.
async function liveMonths(fromMonth) {
  const currentMonth = bangkokMonth();
  if (fromMonth && fromMonth > currentMonth) return [];
  return tripMonths(fromMonth ? `${fromMonth}-01` : null, monthEnd(currentMonth));
}

// Live sales per agent × program over fromMonth..toMonth (inclusive), in the row shape of the
// import queries in report7m.js. The revenue split is computed over every trip of a booking before
// the month filter, so a booking whose trips fall in two months is shared between them, not doubled.
async function liveRows(companyId, fromMonth, toMonth = fromMonth, { includeAnonymous = false } = {}) {
  const [rows, customers, programs] = await Promise.all([
    tripSales(`${fromMonth}-01`, monthEnd(toMonth)),
    // Same matching order as import-agency-performance.js: rate_agent_id (= sb_agents.id), then ref_code (= code).
    q(`SELECT c.id, c.name, c.rate_agent_id, c.ref_code, c.owner_user_id, u.display_name
       FROM customer c LEFT JOIN app_user u ON u.id = c.owner_user_id WHERE c.company_id = $1`, [companyId]),
    q('SELECT code, name FROM performance_program WHERE company_id = $1', [companyId]),
  ]);
  const programName = new Map(programs.rows.map(p => [p.code, p.name]));
  const byExternal = new Map();
  for (const c of customers.rows) if (c.rate_agent_id) byExternal.set(String(c.rate_agent_id), c);
  for (const c of customers.rows) if (c.ref_code && !byExternal.has(String(c.ref_code))) byExternal.set(String(c.ref_code), c);

  const out = new Map();
  for (const { agent_id: id, agent_code: code, agent_name: name, route_name, allocated_revenue } of rows) {
    const rule = programRule(route_name);
    if (!rule || (!id && !includeAnonymous)) continue;
    const program = programName.get(rule[1]) || rule[2];
    const c = byExternal.get(id) || (code ? byExternal.get(code) : null);
    // Key matches report7m's import key (customer id first, then rate agent id) so months line up.
    const agentKey = c ? String(c.id) : id || `anonymous:${code || name || 'unknown'}`;
    const k = `${agentKey}|${program}`;
    if (!out.has(k)) out.set(k, {
      agent_key: agentKey, customer_id: c?.id || null, rate_agent_id: id, agent_code: code || '',
      agent_name: c?.name || name || id || code || '—', source_name: name || id, owner_id: c?.owner_user_id || null,
      owner_name: c?.display_name || 'Unassigned', program, amount: 0,
    });
    out.get(k).amount += allocated_revenue;
  }
  return [...out.values()];
}

module.exports = { checkOpsHealth, nextMonth, liveMonths, liveRows };
