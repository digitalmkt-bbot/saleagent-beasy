// Historical daily sales and live Rate bookings, with one source per date.
const router = require('express').Router();
const { q } = require('../db');
const { wrap, isIsoDay } = require('./_util');
const { bookingSales } = require('../rate-report-api');
const { rateReportScopeFor } = require('../rate-scope');

const shift = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0,10);
async function rangeSales(company, from, to, scope, agent) {
  if (from > to) return [];
  // Only Rate can enforce the live sales assignment for a restricted user.
  if (!scope.all) return bookingSales(from, to, { salesId: scope.code, agent });
  const { rows } = await q(`SELECT d.trip_day::text AS day, d.source_name,
      coalesce(nullif(c.rate_agent_id,''),nullif(a.rate_agent_id,''),'excel:'||lower(d.source_name)) AS agent_id,
      c.ref_code AS agent_code, coalesce(c.name,d.source_name) AS agent_name,
      u.display_name AS sales_name, d.sales_amount::float AS revenue
    FROM agent_daily_performance d
    LEFT JOIN agent_name_alias a ON a.company_id=d.company_id
      AND a.normalized_name=lower(regexp_replace(d.source_name,'[[:space:]]+',' ','g'))
    LEFT JOIN customer c ON c.company_id=d.company_id AND c.id=a.customer_id
    LEFT JOIN app_user u ON u.company_id=d.company_id AND u.id=c.owner_user_id
    WHERE d.company_id=$1 AND d.trip_day BETWEEN $2 AND $3 ORDER BY d.trip_day`, [company,from,to]);
  if (!rows.length) return bookingSales(from, to, { agent });
  // Find uncovered intervals before filtering agents, including days where an agent sold nothing.
  const gaps = [];
  let start = from;
  for (const day of new Set(rows.map(r => r.day))) {
    if (start < day) gaps.push([start, shift(day,-1)]);
    start = shift(day,1);
  }
  if (start <= to) gaps.push([start,to]);
  const needle = agent.toLowerCase();
  const selected = rows.filter(r => !needle || [r.source_name,r.agent_name,r.agent_code,r.agent_id]
    .some(v => v?.toLowerCase().includes(needle)));
  const live = await Promise.all(gaps.map(([a,b]) => bookingSales(a,b,{ agent })));
  return selected.concat(...live);
}

router.get('/agent-performance-weekly', wrap(async (req, res) => {
  const { aFrom, aTo, bFrom, bTo } = req.query;
  if (![aFrom, aTo, bFrom, bTo].every(isIsoDay))
    return res.json({ rows: [], summary: {}, labelA: '', labelB: '', weekly: true });
  const agent = typeof req.query.agent === 'string' ? req.query.agent.trim() : '';

  const scope = await rateReportScopeFor(req.user);
  if (!scope.all && !scope.code) return res.json({ rows: [], summary: {}, labelA: `${aFrom}~${aTo}`, labelB: `${bFrom}~${bTo}`, weekly: true });

  const rangeRows = (from, to) => rangeSales(req.user.company_id, from, to, scope, agent);
  const sameRange = aFrom === bFrom && aTo === bTo;
  const [wa, wb] = await Promise.all([rangeRows(aFrom, aTo), sameRange ? [] : rangeRows(bFrom, bTo)]);
  const map = new Map();
  const put = ({ agent_id, agent_name, agent_code, sales_name, revenue }, key) => {
    const k = String(agent_id);
    if (!map.has(k)) map.set(k, { agent_key: k, agent_name: agent_name || ('#' + k), rate_agent_id: agent_code || '', owner_name: sales_name || 'Unassigned', program: '', amount_a: 0, amount_b: 0 });
    const o = map.get(k);
    o[key] = Math.round((o[key] + revenue) * 100) / 100;
    if (agent_name) o.agent_name = agent_name;
    if (sales_name) o.owner_name = sales_name;
    if (agent_code) o.rate_agent_id = agent_code;
  };
  wa.forEach(r => put(r, 'amount_a'));
  (sameRange ? wa : wb).forEach(r => put(r, 'amount_b'));

  const rows = [...map.values()].map(o => {
    const diff = o.amount_b - o.amount_a;
    return { ...o, difference: diff, change_pct: o.amount_a ? Math.round((diff / o.amount_a) * 1000) / 10 : null };
  }).sort((x, y) => (y.amount_b || 0) - (x.amount_b || 0) || (y.amount_a || 0) - (x.amount_a || 0));

  const amountA = rows.reduce((n, x) => n + (+x.amount_a || 0), 0);
  const amountB = rows.reduce((n, x) => n + (+x.amount_b || 0), 0);
  res.json({
    weekly: true, archiveEnabled: scope.all, labelA: `${aFrom}~${aTo}`, labelB: `${bFrom}~${bTo}`, rows,
    summary: { amountA, amountB, difference: amountB - amountA, changePct: amountA ? Math.round((amountB - amountA) / amountA * 1000) / 10 : null, agents: rows.length },
  });
}));

module.exports = router;
