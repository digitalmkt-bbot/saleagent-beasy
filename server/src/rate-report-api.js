const REPORTS_PATH = '/v1/crm-reports/';

class RateReportError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const incomplete = () => new RateReportError('Rate API returned an incomplete Agent Performance report.', 502);
const nonempty = value => typeof value === 'string' && value.length > 0;
const nullableText = value => value === null || typeof value === 'string';
const validAgent = row => row && (row.agent_id === null || nonempty(row.agent_id))
  && nullableText(row.agent_name) && nullableText(row.agent_code);

async function get(path, params = {}) {
  const key = process.env.RATE_API_KEY?.trim();
  const base = process.env.RATE_API_BASE_URL?.trim();
  if (!key || !base) throw new RateReportError('Rate API is not configured for Agent Performance.', 503);
  let url;
  try {
    url = new URL(REPORTS_PATH + path, base);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error();
  } catch {
    throw new RateReportError('Rate API base URL is invalid.', 503);
  }
  for (const [name, value] of Object.entries(params)) if (value != null) url.searchParams.set(name, value);
  const signal = AbortSignal.timeout(15000);
  try {
    const response = await fetch(url, {
      headers: { 'X-Api-Key': key, Accept: 'application/json' },
      redirect: 'error',
      signal,
    });
    if (response.status !== 200) {
      const status = response.status === 429 || response.status === 503 ? 503 : 502;
      throw new RateReportError(`Rate API could not load Agent Performance (HTTP ${response.status}).`, status);
    }
    return await response.json();
  } catch (error) {
    if (error instanceof RateReportError) throw error;
    if (signal.aborted) throw new RateReportError('Rate API timed out loading Agent Performance.', 504);
    throw new RateReportError('Rate API could not load Agent Performance.', 502);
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

async function tripMonths(from, to) {
  const data = await get('trip-months', { from, to });
  if (data?.from !== from || data?.to !== to) throw incomplete();
  return completeList(data, 'months', m => typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m)
    && (!from || m >= from.slice(0, 7)) && m <= to.slice(0, 7), m => m).sort();
}

async function tripSales(from, to) {
  const data = await get('trip-sales', { from, to });
  if (data?.from !== from || data?.to !== to) throw incomplete();
  return completeList(data, 'rows', r => validAgent(r) && nullableText(r.route_name)
    && typeof r.trip_month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(r.trip_month)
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

module.exports = { RateReportError, tripMonths, tripSales, bookingSales, salesReps };
