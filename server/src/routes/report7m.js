const router = require('express').Router();
const { q } = require('../db');
const { rq, rateReady } = require('../rate-db');
const { wrap, isIsoDay } = require('./_util');
const { checkOpsHealth, nextMonth, liveMonths, liveRows } = require('../live-performance');
const { overview } = require('../rate-report-api');
const { compareMonthly } = require('../love-b2c');

router.get('/ops-health', wrap(async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  await checkOpsHealth();
  res.json({ ok: true });
}));

router.get('/ops-overview', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { from, to } = req.query;
  if ([from, to].some(day => day !== undefined && !isIsoDay(day)) || (from && to && to < from)) {
    return res.status(400).json({ error: 'Choose a valid report date range. The end date cannot be before the start date.' });
  }
  res.json(await overview(from ?? null, to ?? null));
}));

// Months covered by the Excel import (agent_program_monthly_performance) keep using it; every month
// after the last imported one is read from live bookings in the rate system. See live-performance.js.
async function performanceMonths(companyId) {
  const monthResult = await q(`SELECT DISTINCT to_char(month,'YYYY-MM') AS month
    FROM agent_program_monthly_performance WHERE company_id=$1 ORDER BY month`, [companyId]);
  const imported = monthResult.rows.map(x => x.month);
  const liveFrom = imported.length ? nextMonth(imported.at(-1)) : null;
  const isLiveMonth = m => !!m && (!liveFrom || m >= liveFrom);
  const live = await liveMonths(liveFrom);
  const months = [...imported, ...live];
  return { months, isLiveMonth };
}

// Interactive agent × program × month comparison, linked to the CRM sales owner.
router.get('/agent-performance-monthly', wrap(async (req, res) => {
  const companyId = req.user.company_id;
  const { months, isLiveMonth } = await performanceMonths(companyId);
  const requestedA = /^\d{4}-\d{2}$/.test(req.query.monthA || '') ? req.query.monthA : '';
  const requestedB = /^\d{4}-\d{2}$/.test(req.query.monthB || '') ? req.query.monthB : '';
  const monthA = requestedA && months.includes(requestedA) ? requestedA : (months.at(-2) || months.at(-1) || '');
  const monthB = requestedB && months.includes(requestedB) ? requestedB : (months.at(-1) || '');

  const ownerFilter = req.user.role === 'sales' ? String(req.user.id)
    : req.query.owner === 'unassigned' ? 'unassigned'
    : /^\d+$/.test(req.query.owner || '') ? req.query.owner : '';
  const agentQ = String(req.query.agent || '').trim().toLowerCase();

  async function importedRows(month) {
    const where = ['m.company_id=$1', 'm.month=$2::date'];
    const args = [companyId, `${month}-01`];
    let i = 3;
    if (req.query.program) { where.push(`p.name=$${i++}`); args.push(req.query.program); }
    // Sales users only see their own assigned agents. Managers/admins can select any owner.
    if (ownerFilter === 'unassigned') where.push('c.owner_user_id IS NULL');
    else if (ownerFilter) { where.push(`c.owner_user_id=$${i++}`); args.push(+ownerFilter); }
    return (await q(`SELECT COALESCE(m.customer_id::text,NULLIF(m.rate_agent_id,''),'name:'||lower(trim(m.source_name))) AS agent_key,
        max(NULLIF(m.rate_agent_id,'')) AS rate_agent_id, max(COALESCE(c.name,m.source_name)) AS agent_name,
        m.source_name, max(c.ref_code) AS agent_code,
        max(c.owner_user_id) AS owner_id, max(COALESCE(u.display_name,'Unassigned')) AS owner_name,
        p.name AS program, sum(m.sales_amount)::float AS amount, true AS imported
      FROM agent_program_monthly_performance m
      JOIN performance_program p ON p.id=m.program_id
      LEFT JOIN customer c ON c.id=m.customer_id
      LEFT JOIN app_user u ON u.id=c.owner_user_id
      WHERE ${where.join(' AND ')}
      GROUP BY 1,p.name,m.source_name`, args)).rows;
  }
  async function liveMonthRows(month) {
    return (await liveRows(companyId, month, month, { includeAnonymous: true })).filter(r =>
      (!req.query.program || r.program === req.query.program) &&
      (ownerFilter === 'unassigned' ? !r.owner_id : !ownerFilter || String(r.owner_id) === ownerFilter));
  }
  const monthRows = m => !m ? [] : isLiveMonth(m) ? liveMonthRows(m) : importedRows(m);

  const liveOnly = isLiveMonth(monthA) && isLiveMonth(monthB);
  const [rowsA, rowsB, accounts, roster, salesUsers, members] = await Promise.all([
    monthRows(monthA), monthB === monthA ? [] : monthRows(monthB),
    q(`SELECT id, name, ref_code, rate_agent_id FROM customer
         WHERE company_id=$1 AND NULLIF(trim(rate_agent_id),'') IS NOT NULL
           AND (trim(name) ILIKE 'love%' OR trim(ref_code) ILIKE 'love%')`, [companyId]).then(r => r.rows),
    // Historical names are context only. Never carry amounts into a live month.
    liveOnly ? q(`SELECT m.source_name, array_agg(DISTINCT p.name ORDER BY p.name) AS programs
      FROM agent_program_monthly_performance m
      JOIN performance_program p ON p.id=m.program_id
      LEFT JOIN customer c ON c.id=m.customer_id AND c.company_id=m.company_id
      WHERE m.company_id=$1 AND trim(m.source_name) ILIKE 'love%'
        AND ($2::text='' OR p.name=$2)
        AND ($3::text='' OR ($3='unassigned' AND c.owner_user_id IS NULL) OR c.owner_user_id::text=$3)
      GROUP BY m.source_name ORDER BY sum(m.sales_amount) DESC, m.source_name`,
      [companyId, req.query.program || '', ownerFilter]).then(r => r.rows) : [],
    q(`SELECT display_name FROM app_user WHERE company_id=$1 AND role='sales' AND is_active`, [companyId]).then(r => r.rows),
    // Resolve missing markets across months and programs without importing their sales.
    q(`SELECT DISTINCT source_name, rate_agent_id FROM agent_program_monthly_performance
       WHERE company_id=$1 AND trim(source_name) ILIKE 'love%' AND upper(trim(market))='L'`,
       [companyId]).then(r => r.rows),
  ]);
  const rateIds = [...new Set([...members, ...accounts, ...rowsA, ...rowsB]
    .filter(r => [r.source_name, r.agent_name, r.agent_code, r.name, r.ref_code].some(n => /^\s*love/i.test(n)))
    .map(r => r.rate_agent_id).filter(Boolean))];
  const ratedAgents = rateReady() ? (await rq(`SELECT id, name, code FROM operation_schemas.sb_agents
    WHERE NULLIF(trim(ratetypeid),'') IS NOT NULL AND
      (trim(name) ILIKE 'love%' OR trim(code) ILIKE 'love%' OR id = ANY($1::text[]))`, [rateIds])).rows : [];
  const rows = compareMonthly(rowsA, monthB === monthA ? rowsA : rowsB, agentQ, accounts, roster, salesUsers, {
    members, ratedAgents,
    includeOta: !ownerFilter, unassigned: ownerFilter === 'unassigned',
  });
  for (const row of rows) {
    if (row.channel === 'B2C') {
      row.unavailableA = isLiveMonth(monthA) && row.amount_a == null;
      row.unavailableB = isLiveMonth(monthB) && row.amount_b == null;
    }
  }

  const [programResult, ownerResult] = await Promise.all([
    q('SELECT name FROM performance_program WHERE company_id=$1 AND is_active ORDER BY name', [companyId]),
    req.user.role === 'sales'
      ? q('SELECT id,display_name FROM app_user WHERE id=$1', [req.user.id])
      : q(`SELECT u.id,u.display_name,count(DISTINCT c.id)::int AS assigned_agents
          FROM app_user u LEFT JOIN customer c ON c.owner_user_id=u.id
          WHERE u.company_id=$1 AND u.role IN ('sales','manager')
          GROUP BY u.id ORDER BY u.display_name`, [companyId]),
  ]);
  const amountA = rows.reduce((n, x) => n + (+x.amount_a || 0), 0);
  const amountB = rows.reduce((n, x) => n + (+x.amount_b || 0), 0);
  res.json({
    months, monthA, monthB, programs: programResult.rows.map(x => x.name), owners: ownerResult.rows,
    liveFrom: months.find(isLiveMonth) || null,
    sources: { [monthA]: isLiveMonth(monthA) ? 'live' : 'import', [monthB]: isLiveMonth(monthB) ? 'live' : 'import' },
    rows, summary: { amountA, amountB, difference: amountB - amountA,
      changePct: amountA ? Math.round((amountB - amountA) / amountA * 1000) / 10 : null,
      agents: new Set(rows.filter(x => !x.rosterOnly && !x.placeholder).map(x => x.agent_key)).size },
  });
}));

router.get('/agent-sales-7m', wrap(async (req, res) => {
  const companyId = req.user.company_id;
  const { agent, program } = req.query;
  const tier = /^[ABCD]$/.test(req.query.tier || '') ? req.query.tier : '';

  // Every month (imported or live) is selectable; the default range covers all of them.
  const { months, isLiveMonth } = await performanceMonths(companyId);
  const requested = key => /^\d{4}-\d{2}$/.test(req.query[key] || '') && months.includes(req.query[key]) ? req.query[key] : '';
  let from = requested('from') || months[0] || '';
  let to = requested('to') || months.at(-1) || '';
  if (from > to) [from, to] = [to, from];
  if (!months.length) {
    return res.json({ months, from, to, total: { total: 0, agents: 0, programs: 0, rows: 0 },
      byProgram: [], topAgents: [], tierSummary: [], programs: [],
      tierMethod: { type: 'cumulative_revenue', A: 70, B: 20, C: 8, D: 2 } });
  }

  const args = [companyId, `${from}-01`, `${to}-01`];
  let i = 4;
  const baseWhere = [];
  if (program) { baseWhere.push(`p.name = $${i++}`); args.push(program); }

  // Live months in the range join the imported rows inside `base`, so the tiering below is unchanged.
  const firstLive = months.find(m => m >= from && m <= to && isLiveMonth(m));
  const live = firstLive ? await liveRows(companyId, firstLive, to) : [];
  const liveParam = i++;
  args.push(JSON.stringify(live.filter(r => !program || r.program === program).map(r => ({
    program: r.program, amount: r.amount, agent_key: r.agent_key, agent_id: r.rate_agent_id,
    agent_name: r.agent_name, source_name: r.source_name }))));

  const selectedWhere = [];
  if (agent) {
    selectedWhere.push(`(agent_code = $${i} OR agent_id = $${i} OR agent_name ILIKE '%'||$${i}||'%' OR source_name ILIKE '%'||$${i}||'%')`);
    args.push(agent); i++;
  }
  if (tier) { selectedWhere.push(`tier = $${i++}`); args.push(tier); }

  // Revenue-contribution tiers within the selected program. Agents are sorted
  // high-to-low; the row crossing a boundary remains in the tier it helped fill.
  // A = first 70%, B = next 20%, C = next 8%, D = remaining 2%.
  const cte = `WITH base AS (
    SELECT p.name AS program, m.sales_amount::float AS amount,
      COALESCE(m.customer_id::text,NULLIF(m.rate_agent_id,''),'name:'||lower(trim(m.source_name))) AS agent_key,
      NULLIF(m.rate_agent_id,'') AS agent_id,
      COALESCE(NULLIF(m.rate_agent_id,''),c.ref_code) AS agent_code,
      c.name AS agent_name, m.source_name, m.market AS agent_market,
      CASE WHEN NULLIF(m.rate_agent_id,'') IS NOT NULL THEN 'matched'
        WHEN m.customer_id IS NOT NULL THEN 'name-matched' ELSE 'unmatched' END AS match_status
    FROM agent_program_monthly_performance m
    JOIN performance_program p ON p.id = m.program_id
    LEFT JOIN customer c ON c.id = m.customer_id
    WHERE m.company_id = $1 AND m.month BETWEEN $2::date AND $3::date
      ${baseWhere.length ? `AND ${baseWhere.join(' AND ')}` : ''}
    UNION ALL
    SELECT x.program, x.amount, x.agent_key, x.agent_id, x.agent_id, x.agent_name, x.source_name, NULL, 'matched'
    FROM jsonb_to_recordset($${liveParam}::jsonb)
      AS x(program text, amount float, agent_key text, agent_id text, agent_name text, source_name text)
  ), agent_totals AS (
    SELECT b.agent_key AS key, max(b.agent_id) AS agent_id,
      max(b.agent_code) AS code,
      max(COALESCE(b.agent_name, b.source_name)) AS name,
      max(b.agent_code) AS agent_code, max(b.agent_name) AS agent_name,
      max(b.source_name) AS source_name, max(b.agent_market) AS market,
      max(b.match_status) AS match_status, sum(b.amount)::float AS total,
      count(DISTINCT b.program)::int AS programs
    FROM base b
    GROUP BY b.agent_key
  ), revenue_ranked AS (
    SELECT agent_totals.*,
      COALESCE(sum(total) OVER (ORDER BY total DESC, key ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0) AS revenue_before,
      sum(total) OVER () AS revenue_all
    FROM agent_totals
  ), ranked AS (
    SELECT revenue_ranked.*,
      CASE WHEN revenue_all <= 0 THEN 'D'
        WHEN revenue_before / revenue_all < 0.70 THEN 'A'
        WHEN revenue_before / revenue_all < 0.90 THEN 'B'
        WHEN revenue_before / revenue_all < 0.98 THEN 'C'
        ELSE 'D' END AS tier
    FROM revenue_ranked
  ), selected AS (
    SELECT * FROM ranked ${selectedWhere.length ? `WHERE ${selectedWhere.join(' AND ')}` : ''}
  )`;

  const [tot, byProg, topAg, tierSummary, progs] = await Promise.all([
    q(`${cte}, filtered AS (SELECT b.* FROM base b JOIN selected s ON s.key=b.agent_key)
      SELECT COALESCE(sum(amount),0)::float total,
        count(DISTINCT agent_key)::int agents, count(DISTINCT program)::int programs,
        count(*)::int rows FROM filtered`, args),
    q(`${cte}, filtered AS (SELECT b.* FROM base b JOIN selected s ON s.key=b.agent_key)
      SELECT program, sum(amount)::float amount FROM filtered GROUP BY program ORDER BY amount DESC`, args),
    q(`${cte} SELECT key, agent_id, code, name, market, match_status, total, programs, tier
      FROM selected ORDER BY total DESC, name`, args),
    q(`${cte} SELECT tier, count(*)::int agents, sum(total)::float total
      FROM ranked GROUP BY tier ORDER BY tier`, args),
    q(`SELECT DISTINCT p.name AS program FROM performance_program p
      JOIN agent_program_monthly_performance m ON m.program_id = p.id
      WHERE m.company_id = $1 ORDER BY 1`, [companyId]),
  ]);

  res.json({
    months, from, to,
    total: tot.rows[0],
    byProgram: byProg.rows,
    topAgents: topAg.rows,
    tierSummary: tierSummary.rows,
    programs: [...new Set([...progs.rows.map((x) => x.program), ...live.map((x) => x.program)])].sort(),
    tierMethod: { type: 'cumulative_revenue', A: 70, B: 20, C: 8, D: 2 },
  });
}));

module.exports = router;
