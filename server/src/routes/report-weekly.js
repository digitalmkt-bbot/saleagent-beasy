// report-weekly.js — เปรียบเทียบยอด Agent รายสัปดาห์ จากยอด booking จริงในระบบ rate
// (คนละแหล่งกับยอด import รายเดือน — ตัวเลขอาจไม่ตรงกับหน้ารายเดือนเป๊ะ)
const router = require('express').Router();
const { wrap, isIsoDay } = require('./_util');
const { bookingSales } = require('../rate-report-api');
const { rateReportScopeFor } = require('../rate-scope');

router.get('/agent-performance-weekly', wrap(async (req, res) => {
  const { aFrom, aTo, bFrom, bTo } = req.query;
  if (![aFrom, aTo, bFrom, bTo].every(isIsoDay))
    return res.json({ rows: [], summary: {}, labelA: '', labelB: '', weekly: true });
  const agent = typeof req.query.agent === 'string' ? req.query.agent.trim() : '';

  const scope = await rateReportScopeFor(req.user);
  if (!scope.all && !scope.code) return res.json({ rows: [], summary: {}, labelA: `${aFrom}~${aTo}`, labelB: `${bFrom}~${bTo}`, weekly: true });

  const rangeRows = (from, to) => from > to ? [] : bookingSales(from, to, { salesId: scope.code, agent });
  const sameRange = aFrom === bFrom && aTo === bTo;
  const [wa, wb] = await Promise.all([rangeRows(aFrom, aTo), sameRange ? [] : rangeRows(bFrom, bTo)]);
  const map = new Map();
  const put = ({ agent_id, agent_name, agent_code, sales_name, revenue }, key) => {
    const k = String(agent_id);
    if (!map.has(k)) map.set(k, { agent_key: k, agent_name: agent_name || ('#' + k), rate_agent_id: agent_code || '', owner_name: sales_name || 'Unassigned', program: '', amount_a: 0, amount_b: 0 });
    const o = map.get(k);
    o[key] = revenue;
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
    weekly: true, labelA: `${aFrom}~${aTo}`, labelB: `${bFrom}~${bTo}`, rows,
    summary: { amountA, amountB, difference: amountB - amountA, changePct: amountA ? Math.round((amountB - amountA) / amountA * 1000) / 10 : null, agents: rows.length },
  });
}));

module.exports = router;
