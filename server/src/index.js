require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { login, authMiddleware } = require('./auth');
const { autoInit } = require('./auto-init');
const { RateReportError } = require('./rate-report-api');

const app = express();
app.use(cors());
app.use(express.json({ limit: '5mb' }));

app.get('/api/health', (req, res) => res.json({ ok: true, ts: Date.now() }));
app.post('/api/login', login);

// protected routes
app.use('/api', authMiddleware);
// Read-only role: block every mutating request (view-only access)
app.use('/api', (req, res, next) => {
  const ro = String((req.user && req.user.role) || '').toLowerCase() === 'readonly';
  if (ro && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return res.status(403).json({ error: 'บัญชีนี้เป็นสิทธิ์ดูอย่างเดียว (Read only) — แก้ไข/บันทึกข้อมูลไม่ได้' });
  }
  next();
});
app.use('/api/customers', require('./routes/customers'));
app.use('/api/activities', require('./routes/activities'));
app.use('/api/rates', require('./routes/rates'));
app.use('/api/users', require('./routes/users'));
app.use('/api/checkins', require('./routes/checkins'));
app.use('/api/projects', require('./routes/projects'));
app.use('/api/quotations', require('./routes/quotations'));
app.use('/api/saleorders', require('./routes/saleorders'));
app.use('/api/tags', require('./routes/tags'));
app.use('/api/meta', require('./routes/meta'));
app.use('/api/reports', require('./routes/reports'));
app.use('/api/reports', require('./routes/report7m'));
app.use('/api/reports', require('./routes/report-weekly'));
app.use('/api/sales-plans', require('./routes/sales-plan-reports'));
app.use('/api/sales-plans', require('./routes/sales-plans'));
app.use('/api/sales-plan-activities', require('./routes/sales-plan-activities'));
app.use('/api', require('./routes/sales-master'));

app.use((err, req, res, next) => { // eslint-disable-line
  if (err instanceof RateReportError) return res.status(err.status).json({ error: err.message });
  console.error(err);
  res.status(500).json({ error: err.message || 'server error' });
});

const PORT = process.env.PORT || 4000;

async function start() {
  try {
    await autoInit();               // สร้างตาราง + ข้อมูลตั้งต้นอัตโนมัติ (ครั้งแรก)
  } catch (e) {
    console.error('[auto-init] ผิดพลาด:', e.message);
    // ไม่ล้มเซิร์ฟเวอร์: ปล่อยให้สตาร์ทต่อ เผื่อ DB ยังไม่พร้อมชั่วคราว
  }
  app.listen(PORT, () => console.log(`Jubili-clone API running on :${PORT}`));
}

start();
