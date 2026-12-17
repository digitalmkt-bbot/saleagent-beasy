const REPORTS_PATH = '/v1/crm-reports/';

class RateReportError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const incomplete = () => new RateReportError('Rate API returned an incomplete report.', 502);
const nonempty = value => typeof value === 'string' && value.length > 0;
const nullableText = value => value === null || typeof value === 'string';
const validAgent = row => row && (row.agent_id === null || nonempty(row.agent_id))
  && nullableText(row.agent_name) && nullableText(row.agent_code);
const count = value => Number.isSafeInteger(value) && value >= 0;
const volume = row => row && count(row.bookings) && Number.isSafeInteger(row.revenue);
const validMonth = month => typeof month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month);

async function get(path, params = {}, timeoutMs = 15000) {
  const key = process.env.RATE_API_KEY?.trim();
  const base = process.env.RATE_API_BASE_URL?.trim();
  if (!key || !base) throw new RateReportError('Rate API is not configured for live reports.', 503);
  let url;
  try {
    url = new URL(REPORTS_PATH + path, base);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error();
  } catch {
    throw new RateReportError('Rate API base URL is invalid.', 503);
  }
  for (const [name, value] of Object.entries(params)) if (value != null) url.searchParams.set(name, value);
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const response = await fetch(url, {
      headers: { 'X-Api-Key': key, Accept: 'application/json' },
      redirect: 'error',
      signal,
    });
    if (response.status !== 200) {
      const status = response.status === 429 || response.status === 503 ? 503 : 502;
      throw new RateReportError(`Rate API could not load the report (HTTP ${response.status}).`, status);
    }
    return await response.json();
  } catch (error) {
    if (error instanceof RateReportError) throw error;
    if (signal.aborted) throw new RateReportError('Rate API timed out loading the report.', 504);
    throw new RateReportError('Rate API could not load the report.', 502);
  }
}

function completeList(data, key, validRow, uniqueKey) {
  if (!Array.isArray(data?.[key]) || data.next_cursor != null || data.has_more === true) throw incomplete();
  const seen = new Set();
  for (const row of data[key]) {
    if (!validRow(row)) throw incomplete();
    const id = uniqueKey(row);
    if (seen.has(id)) throw incomplete();
    seen.add(id);
  }
  return data[key];
}

async function tripMonths(from, to, timeoutMs) {
  const data = await get('trip-months', { from, to }, timeoutMs);
  if (data?.from !== from || data?.to !== to) throw incomplete();
  return completeList(data, 'months', m => validMonth(m)
    && (!from || m >= from.slice(0, 7)) && m <= to.slice(0, 7), m => m).sort();
}

async function tripSales(from, to) {
  const data = await get('trip-sales', { from, to });
  if (data?.from !== from || data?.to !== to) throw incomplete();
  return completeList(data, 'rows', r => validAgent(r) && nullableText(r.route_name)
    && validMonth(r.trip_month)
    && r.trip_month >= from.slice(0, 7) && r.trip_month <= to.slice(0, 7) && Number.isFinite(r.allocated_revenue),
  r => JSON.stringify([r.trip_month, r.agent_id, r.route_name]));
}

async function bookingSales(from, to, { salesId, agent }) {
  const data = await get('booking-sales', { from, to, sales_id: salesId, agent });
  if (data?.from !== from || data?.to !== to) throw incomplete();
  return completeList(data, 'rows', r => validAgent(r) && nullableText(r.sales_id) && nullableText(r.sales_name)
    && (!salesId || r.sales_id === salesId) && Number.isSafeInteger(r.revenue), r => r.agent_id);
}

async function salesReps() {
  return completeList(await get('sales-reps'), 'sales', r => r && nonempty(r.id) && typeof r.name === 'string'
    && nullableText(r.code) && nullableText(r.email), r => r.id);
}

async function overview(from, to) {
  const data = await get('overview', { from, to });
  if (data?.from !== from || data?.to !== to) throw incomplete();
  const agents = completeList(data, 'agents', r => volume(r) && nonempty(r.agent_id)
    && typeof r.name === 'string' && nullableText(r.code), r => r.agent_id);
  const products = completeList(data, 'products', r => volume(r) && nullableText(r.route_id) && nullableText(r.name), r => r.route_id);
  const sales = completeList(data, 'sales', r => volume(r) && nonempty(r.sales_id)
    && typeof r.name === 'string' && nullableText(r.full_name), r => r.sales_id);
  const monthly = completeList(data, 'monthly', r => r && validMonth(r.month) && count(r.deals)
    && Number.isSafeInteger(r.value) && (!from || r.month >= from.slice(0, 7))
    && (!to || r.month <= to.slice(0, 7)), r => r.month);
  const win = data.win;
  if (agents.length > 100 || products.length > 10 || !count(win?.won) || !count(win.total) || win.won > win.total
      || !Number.isSafeInteger(win.won_value) || !Number.isSafeInteger(win.total_value)) throw incomplete();
  return { agents, products, sales, monthly, win };
}

module.exports = { RateReportError, tripMonths, tripSales, bookingSales, salesReps, overview };
