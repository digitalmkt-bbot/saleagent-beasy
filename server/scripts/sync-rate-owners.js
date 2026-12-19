// Run with OPS_DATABASE_URL (current Ops, read-only), DATABASE_URL (CRM) and a company ID.
// node scripts/sync-rate-owners.js 1 [--apply]
const { Client } = require('pg');
const { pool, tx } = require('../src/db');
const { rateOwnerSchema } = require('../src/performance-init');

async function sync() {
  const company = process.argv[2];
  if (!/^[1-9]\d*$/.test(company) || !process.env.OPS_DATABASE_URL || !process.env.DATABASE_URL)
    throw Error('Provide the company ID, OPS_DATABASE_URL and DATABASE_URL');
  const ops = new Client({ connectionString: process.env.OPS_DATABASE_URL,
    options: '-c default_transaction_read_only=on', connectionTimeoutMillis: 10000 });
  await ops.connect();
  let rows;
  try {
    // Include inactive types: historical reports can predate deactivation.
    ({ rows } = await ops.query(`SELECT s.id AS sales_id, s.name AS sales_name, count(*)::int AS type_count
      FROM public.sales_people s JOIN public.rate_types t ON t.owner_sales_id=s.id
      GROUP BY s.id,s.name ORDER BY s.id`));
  } finally { await ops.end(); }
  if (!rows.length) throw Error('Empty Ops directory; preserving existing snapshot');
  console.table(rows);
  if (!process.argv.includes('--apply')) return;
  await tx(async client => {
    await client.query(rateOwnerSchema);
    await client.query('SELECT id FROM company WHERE id=$1 FOR UPDATE', [company]);
    await client.query('DELETE FROM performance_rate_owner WHERE company_id=$1', [company]);
    await client.query(`INSERT INTO performance_rate_owner(company_id,sales_id,sales_name,type_count)
      SELECT $1,sales_id,sales_name,type_count FROM jsonb_to_recordset($2::jsonb)
      AS r(sales_id text,sales_name text,type_count int)`, [company, JSON.stringify(rows)]);
  });
  console.log('Synced', rows.length, 'rate owners');
}
sync().catch(e => { console.error(e.message); process.exitCode=1; }).finally(() => pool.end());
