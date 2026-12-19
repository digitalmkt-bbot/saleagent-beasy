// node scripts/import-daily.js COMPANY_ID FROM TO FILE... [--apply]
// Gaps require --allow-gaps and stay on Rate. Never replace existing dates.
const fs = require('node:fs');
const crypto = require('node:crypto');
const ExcelJS = require('exceljs');
const { pool, tx } = require('../src/db');
const { dailySchema } = require('../src/performance-init');
const { isIsoDay } = require('../src/routes/_util');

const months = 'ม.ค. ก.พ. มี.ค. เม.ย. พ.ค. มิ.ย. ก.ค. ส.ค. ก.ย. ต.ค. พ.ย. ธ.ค.'.split(' ');
const pad = n => String(n).padStart(2, '0');
async function main() {
  const [company, from, to, ...args] = process.argv.slice(2);
  if (!/^\d+$/.test(company) || !isIsoDay(from) || !isIsoDay(to) || from > to) throw Error('Invalid company or dates');
  const rows = new Map(), days = new Map();
  for (const file of args.filter(f => !['--apply','--allow-gaps'].includes(f))) {
    const bytes = fs.readFileSync(file);
    const hash = crypto.createHash('sha256').update(bytes).digest('hex');
    const wb = await new ExcelJS.Workbook().xlsx.load(bytes);
    const sheet = wb.getWorksheet('Data');
    const fileDays = new Set();
    sheet.eachRow((row, i) => {
      if (i === 1) return;
      const v = row.values;
      const [token, year] = String(v[1]).trim().split(/\s+/);
      const day = `${year}-${pad(months.indexOf(token)+1)}-${pad(v[4])}`;
      if (!isIsoDay(day) || !['OK','CXL'].includes(v[16])) throw Error(`Invalid row ${file}:${i}`);
      if (day < from || day > to || v[16] === 'CXL') return;
      if (days.has(day)) throw Error(`Overlapping files on ${day}`);
      const name = String(v[6] ?? '').trim();
      if (!name || !Number.isFinite(v[15]) || v[17] === 'รอราคา') throw Error(`Missing name or price ${file}:${i}`);
      fileDays.add(day);
      const key = `${day}:${name}`;
      const r = rows.get(key) || { day, name, bookings: 0, amount: 0, hash };
      r.bookings++;
      r.amount += v[15];
      rows.set(key, r);
    });
    for (const day of fileDays) days.set(day, hash);
  }
  const missing = [];
  for (let t=Date.parse(from); t<=Date.parse(to); t+=86400000) {
    const day = new Date(t).toISOString().slice(0,10);
    if (!days.has(day)) missing.push(day);
  }
  if (missing.length) console.log('Dates without confirmed bookings:', missing);
  if (missing.length && !args.includes('--allow-gaps')) throw Error(`Incomplete archive: ${days.size} days`);
  const data = [...rows.values()];
  if (!data.length) throw Error('No sales records');
  const bookings = data.reduce((n,r)=>n+r.bookings,0);
  const sales = data.reduce((n,r)=>n+Math.round(r.amount*100),0)/100;
  console.log({ days: days.size, rows: data.length, bookings, sales });
  if (!args.includes('--apply')) return;
  await tx(async client => {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query(dailySchema);
    await client.query('LOCK TABLE agent_daily_performance IN SHARE ROW EXCLUSIVE MODE');
    const range = [company,from,to];
    const where = 'company_id=$1 AND trip_day BETWEEN $2 AND $3';
    if ((await client.query(`SELECT 1 FROM agent_daily_performance WHERE ${where} LIMIT 1`,range)).rowCount)
      throw Error('Archive already contains dates in this range');
    for (let i=0; i<data.length; i+=10000) {
      await client.query(`INSERT INTO agent_daily_performance(company_id,trip_day,source_name,bookings,sales_amount,file_hash)
        SELECT $1,day,name,bookings,amount,hash FROM jsonb_to_recordset($2::jsonb)
        AS x(day date,name text,bookings integer,amount numeric,hash text)`, [company,JSON.stringify(data.slice(i,i+10000))]);
    }
    const result = (await client.query(`SELECT count(*) AS n, count(distinct trip_day) AS days,
      sum(bookings) AS bookings, sum(sales_amount) AS sales FROM agent_daily_performance WHERE ${where}`,range)).rows[0];
    if (+result.n !== data.length || +result.days !== days.size ||
        +result.bookings !== bookings || +result.sales !== sales) throw Error('Archive validation failed');
  });
  console.log('Committed');
}
main().catch(e => { console.error(e.message); process.exitCode=1; }).finally(()=>pool.end());
