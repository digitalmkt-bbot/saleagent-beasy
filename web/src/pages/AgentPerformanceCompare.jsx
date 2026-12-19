import { useEffect, useMemo, useState } from 'react';
import { api, baht } from '../api.js';
import { useI18n } from '../i18n.jsx';
import MonthRangeBar from '../components/MonthRangeBar.jsx';
import { memberEntries, monthlyDisplay } from '../salesOwnerGroups.js';

const money = n => '฿' + Math.round(+n || 0).toLocaleString('th-TH');
const pct = n => n == null ? 'New' : `${n > 0 ? '+' : ''}${(+n).toFixed(1)}%`;
// สัปดาห์: จันทร์ของวันที่กำหนด + บวกวัน (YYYY-MM-DD)
const mondayOf = (d) => { const x = new Date(d); const day = x.getDay() || 7; x.setDate(x.getDate() - (day - 1)); return x.toISOString().slice(0, 10); };
const addDays = (s, n) => { const x = new Date(s); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };

// Pairs of months to compare, anchored to the newest month that actually has data.
// Each chip compares two single months (A vs B), never a range — the labels say so.
function monthPresets(months) {
  if (months.length < 2) return [];
  const back = n => months.at(-1 - n) || '';
  const last = months.at(-1);
  const [y, m] = last.split('-').map(Number);
  const sameMonthLastYear = `${y - 1}-${String(m).padStart(2, '0')}`;
  const list = [
    ['ล่าสุด vs เดือนก่อน', back(1), last],
    ['เดือนก่อน vs 2 เดือนก่อน', back(2), back(1)],
    ['ล่าสุด vs 3 เดือนก่อน', back(3), last],
  ];
  if (months.includes(sameMonthLastYear)) list.push(['ปีก่อน (เดือนเดียวกัน)', sameMonthLastYear, last]);
  return list.filter(([, a, b]) => a && b && a !== b);
}

export default function AgentPerformanceCompare() {
  const { t, lang } = useI18n();
  const L = (th, en) => (lang === 'en' ? en : th);
  const [data, setData] = useState(null);
  const [monthA, setMonthA] = useState('');
  const [monthB, setMonthB] = useState('');
  const [program, setProgram] = useState('');
  const [owner, setOwner] = useState('');
  const [agentInput, setAgentInput] = useState('');
  const [agent, setAgent] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [byMember, setByMember] = useState(false);
  const [openMember, setOpenMember] = useState('');
  const [view, setView] = useState('owner');
  const [split, setSplit] = useState(false);
  const [openAgents, setOpenAgents] = useState(new Set());
  const [openOwners, setOpenOwners] = useState(new Set());
  function toggle(setOpen, key) {
    setOpen(previous => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }
  const [sort, setSort] = useState('');           // '' | 'diff_desc' | 'diff_asc'
  const [mode, setMode] = useState('monthly');    // 'monthly' | 'range' (เลือกช่วงวันที่ วัน/สัปดาห์)
  const _mon = mondayOf(new Date());
  const [aFrom, setAFrom] = useState(addDays(_mon, -7));  // ช่วง A เริ่ม (สัปดาห์ก่อน จ.)
  const [aTo, setATo] = useState(addDays(_mon, -1));      // ช่วง A ถึง (อา.)
  const [bFrom, setBFrom] = useState(_mon);               // ช่วง B เริ่ม (สัปดาห์นี้ จ.)
  const [bTo, setBTo] = useState(addDays(_mon, 6));       // ช่วง B ถึง (อา.)
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const request = mode === 'range'
      ? api('/reports/agent-performance-weekly', { params: { aFrom, aTo, bFrom, bTo, agent } })
      : api('/reports/agent-performance-monthly', { params: { monthA, monthB, program, owner, agent } });
    request
      .then(r => {
        if (!active) return;
        setData(r);
        if (mode === 'monthly') {
          // The API falls back to its own months when a requested one has no data — follow it.
          if (r.monthA && r.monthA !== monthA) setMonthA(r.monthA);
          if (r.monthB && r.monthB !== monthB) setMonthB(r.monthB);
        }
      })
      .catch(e => { if (active) setError(e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [mode, monthA, monthB, aFrom, aTo, bFrom, bTo, program, owner, agent]);

  const rows = data?.rows || [];
  const sortedRows = useMemo(() => {
    if (!sort) return rows;
    const s = [...rows];
    s.sort((x, y) => sort === 'diff_desc'
      ? (+y.difference || 0) - (+x.difference || 0)   // บวกมาก → บวกน้อย → ลบ
      : (+x.difference || 0) - (+y.difference || 0));  // ลบมาก → ลบน้อย → บวก
    return s;
  }, [rows, sort]);
  const grouped = mode === 'monthly' && view !== 'agent';
  const channels = grouped && view === 'channel';
  const summary = data?.summary || {};
  const labelA = mode === 'range' ? (data?.labelA || `${aFrom}~${aTo}`) : (monthA || '-');
  const labelB = mode === 'range' ? (data?.labelB || `${bFrom}~${bTo}`) : (monthB || '-');
  const liveA = data?.sources?.[monthA] === 'live';
  const liveB = data?.sources?.[monthB] === 'live';
  const display = useMemo(() => mode === 'monthly' && !data?.weekly
    ? monthlyDisplay(sortedRows, view, split, sort, liveA, liveB) : sortedRows,
    [mode, data, sortedRows, view, split, sort, liveA, liveB]);
  const groups = grouped ? display.filter(g => g.entries) : [];
  const allOpen = groups.length > 0 && groups.every(g => openOwners.has(g.ownerKey));
  const max = Math.max(1, ...display.map(r => Math.max(+r.amount_a || 0, +r.amount_b || 0)));
  function memberRows(group) {
    const members = memberEntries(group, liveA, liveB);
    return members.flatMap(m => {
      const trips = openMember === m.agent_key ? m.children : [];
      return [{ ...m, expandedMember: trips.length > 0 }, ...trips];
    });
  }

  // ---- Export (CSV / Excel) จากแถวที่กรอง+เรียงแล้ว ----
  function exportTable() {
    const head = ['Agent', 'Agent ID', L('เซลส์ผู้รับผิดชอบ', 'Sales owner'), L('โปรแกรม', 'Program'), labelA, labelB, L('เปลี่ยนแปลง', 'Change'), '%'];
    // Export either the group total or its program rows, never both.
    if (channels) head.unshift(L('กลุ่ม', 'Group'));
    const exportRows = grouped ? groups.flatMap(g => channels
      ? g.entries.map(r => ({ ...r, channel: groupName(g) })) : g.entries) : display;
    const body = exportRows.flatMap(r => {
      if (!expanded || !r.members) return [r];
      if (!byMember) return r.children;
      const members = memberRows(r).filter(m => !m.expandedMember);
      return members;
    }).map(r =>
      [...(channels ? [r.channel] : []), r.agent_name || '', r.rate_agent_id || '', ownerLabel(r.owner_name) || '', r.program || '',
        r.unavailableA ? '' : +r.amount_a || 0, r.unavailableB ? '' : +r.amount_b || 0,
        r.unavailableA || r.unavailableB ? '' : +r.difference || 0,
        r.unavailableA || r.unavailableB || r.change_pct == null ? '' : +r.change_pct]);
    return { head, body };
  }
  function dl(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); }
  const fname = `agent-performance-${(labelA || 'A').replace(/[^\w-]/g, '')}_vs_${(labelB || 'B').replace(/[^\w-]/g, '')}`;
  function exportCsv() {
    const { head, body } = exportTable();
    const lines = [head, ...body].map(row => row.map(c => `"${String(c).replace(/"/g, '""')}"`).join(','));
    dl(new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }), fname + '.csv');
  }
  function exportXls() {
    const { head, body } = exportTable();
    const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const cell = v => (typeof v === 'number' && isFinite(v)) ? `<Cell><Data ss:Type="Number">${v}</Data></Cell>` : `<Cell><Data ss:Type="String">${esc(v)}</Data></Cell>`;
    const rowsXml = [`<Row>${head.map(h => `<Cell ss:StyleID="h"><Data ss:Type="String">${esc(h)}</Data></Cell>`).join('')}</Row>`,
      ...body.map(r => `<Row>${r.map(cell).join('')}</Row>`)].join('');
    const xml = `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Styles><Style ss:ID="h"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#FF4B26" ss:Pattern="Solid"/></Style></Styles><Worksheet ss:Name="Agent performance"><Table>${rowsXml}</Table></Worksheet></Workbook>`;
    dl(new Blob(['﻿' + xml], { type: 'application/vnd.ms-excel;charset=utf-8' }), fname + '.xls');
  }
  const diffColor = +summary.difference >= 0 ? '#15803D' : '#BE123C';
  const control = { background: 'var(--glass)', border: '1px solid var(--glass-border)', borderRadius: 10, padding: '8px 10px', color: 'var(--ink)', fontSize: 12.5, fontWeight: 600 };
  const months = data?.months || [];
  const apply = (a, b) => { setMonthA(a); setMonthB(b); };
  function visibleRows(row, parent = '') {
    if (!row.children) return [row];
    if (!row.members) {
      const key = `${parent}:${row.agent_key}`;
      return [{ ...row, expandKey: key }, ...(openAgents.has(key)
        ? row.children.map(child => ({ ...child, detail: true })) : [])];
    }
    if (!expanded) return [row];
    const details = byMember ? memberRows(row) : row.children;
    return [row, { groupControls: true }, ...details.map(r => ({ ...r, detail: true }))];
  }
  const tableRows = grouped ? groups.flatMap(g => openOwners.has(g.ownerKey)
    ? [g, ...g.entries.flatMap(row => visibleRows(row, g.ownerKey))] : [g]) : display.flatMap(row => visibleRows(row));
  const sourceNote = L('รายชื่อและโปรแกรมจาก Excel ย้อนหลัง · — หมายถึงไม่มียอดรายบุคคล ยอดบัญชี Love Andaman (a_b2c) แสดงแยกต่างหาก',
    'Historical names and trips come from Excel. A dash means individual sales are unavailable. The shared Love Andaman account (a_b2c) is shown separately.');
  const ownerLabel = name => mode === 'monthly' && name === 'Unassigned'
    ? L('OTA/ช่องทางที่อื่น ๆ', 'OTA/Other channels') : name;
  const groupName = g => channels && g.owner_name === 'shared' ? L('บัญชีรวม · ไม่ระบุผู้ขาย', 'Shared account · seller unknown')
    : channels && g.owner_name === 'Unclassified' ? L('ยังไม่จัดกลุ่ม', 'Unclassified') : ownerLabel(g.owner_name);

  return (
    <div className="card" style={{ marginTop: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>{t('เปรียบเทียบ Agent × โปรแกรม × เดือน')}</h3>
          <div style={{ color: 'var(--muted)', fontSize: 11.5, marginTop: 3 }}>{t('กรองตามเซลส์ผู้รับผิดชอบ เช่น IRIS แล้วเปรียบเทียบยอดของ Agent A / Agent B')}</div>
        </div>
        {loading && <span style={{ color: 'var(--muted)', fontSize: 12 }}>{t('กำลังโหลด...')}</span>}
      </div>

      {/* โหมด: รายเดือน (booking ระบบ rate ตั้งแต่ liveFrom, ก่อนหน้านั้นจาก import) / ตามวันที่ วัน-สัปดาห์ (booking ระบบ rate) */}
      <div style={{ display: 'flex', gap: 6, margin: '14px 0 8px' }}>
        <button type="button" onClick={() => setMode('range')} style={{ ...control, cursor: 'pointer', ...(mode === 'range' ? { background: '#1A191D', color: '#fff' } : {}) }}>{L('ตามวันที่ (วัน/สัปดาห์)', 'By date (day/week)')}</button>
        <button type="button" onClick={() => setMode('monthly')} style={{ ...control, cursor: 'pointer', ...(mode === 'monthly' ? { background: '#1A191D', color: '#fff' } : {}) }}>{L('รายเดือน', 'Monthly')}</button>
      </div>

      {mode === 'range' ? (
        <div style={{ margin: '4px 0 10px' }}>
          <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 6 }}>{data?.archiveEnabled
            ? L('เปรียบเทียบ 2 ช่วงวันที่ — ใช้ยอดรายวันจาก Excel และใช้ระบบ Rate สำหรับวันที่ไม่มีข้อมูลนำเข้า', 'Compare two date ranges — daily Excel sales where available, Rate bookings for other dates.')
            : L('เปรียบเทียบ 2 ช่วงวันที่ — ยอดจาก booking ระบบ Rate', 'Compare two date ranges — bookings from Rate.')}</div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
            {(() => {
              const today = new Date().toISOString().slice(0, 10);
              const mon = mondayOf(today);
              const setR = (af, at, bf, bt) => { setAFrom(af); setATo(at); setBFrom(bf); setBTo(bt); };
              const presets = [
                [L('วันนี้ / เมื่อวาน', 'Today / Yesterday'), () => setR(addDays(today, -1), addDays(today, -1), today, today)],
                [L('สัปดาห์นี้ / ก่อน', 'This / last week'), () => setR(addDays(mon, -7), addDays(mon, -1), mon, addDays(mon, 6))],
                [L('7 วันล่าสุด / ก่อนหน้า', 'Last 7d / prev 7d'), () => setR(addDays(today, -13), addDays(today, -7), addDays(today, -6), today)],
              ];
              return presets.map(([lbl, fn]) => <button key={lbl} type="button" onClick={fn} style={{ ...control, cursor: 'pointer', fontSize: 11.5 }}>{lbl}</button>);
            })()}
          </div>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div>
              <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 3 }}>{L('ช่วง A', 'Range A')}</div>
              <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input type="date" value={aFrom} max={aTo} onChange={e => setAFrom(e.target.value)} style={control} />
                <span style={{ color: 'var(--muted)' }}>→</span>
                <input type="date" value={aTo} min={aFrom} onChange={e => setATo(e.target.value)} style={control} />
              </span>
            </div>
            <div>
              <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 3 }}>{L('ช่วง B', 'Range B')}</div>
              <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input type="date" value={bFrom} max={bTo} onChange={e => setBFrom(e.target.value)} style={control} />
                <span style={{ color: 'var(--muted)' }}>→</span>
                <input type="date" value={bTo} min={bFrom} onChange={e => setBTo(e.target.value)} style={control} />
              </span>
            </div>
          </div>
        </div>
      ) : (
        <div style={{ margin: '4px 0 10px' }}>
          <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 5 }}>{t('ช่วงเดือนเปรียบเทียบ')}</div>
          <MonthRangeBar months={months} from={monthA} to={monthB} presets={monthPresets(months)} onApply={apply} t={t} />
          {data?.liveFrom && <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 5 }}>{L(`ตั้งแต่ ${data.liveFrom}: ยอดจริงจาก booking ระบบ rate (confirmed · ตามวันเดินทาง) · ก่อนหน้านั้น: จากไฟล์ import`, `From ${data.liveFrom}: live confirmed bookings from the rate system, by trip date · earlier months: Excel import`)}</div>}
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
        {mode !== 'range' && <>
        <label style={{ fontSize: 11, color: 'var(--muted)' }}>{t('โปรแกรม')}<br />
          <select value={program} onChange={e => setProgram(e.target.value)} style={{ ...control, maxWidth: 190 }}>
            <option value="">{t('ทุกโปรแกรม')}</option>
            {(data?.programs || []).map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        <label style={{ fontSize: 11, color: 'var(--muted)' }}>{t('เซลส์ผู้รับผิดชอบ')}<br />
          <select value={owner} onChange={e => setOwner(e.target.value)} style={{ ...control, maxWidth: 240 }}>
            <option value="">{t('ทุกเซลส์')}</option>
            {(data?.owners || []).map(o => <option key={o.id} value={o.id}>{o.display_name}{o.assigned_agents != null ? ` (${o.assigned_agents})` : ''}</option>)}
            <option value="unassigned">{ownerLabel('Unassigned')}</option>
          </select>
        </label>
        </>}
        <label style={{ fontSize: 11, color: 'var(--muted)', flex: '1 1 210px' }}>{t('ค้นหา Agent')}<br />
          <span style={{ display: 'flex', gap: 6 }}>
            <input value={agentInput} onChange={e => setAgentInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && setAgent(agentInput.trim())} placeholder="Agent name / ID" style={{ ...control, width: '100%' }} />
            <button className="btn" onClick={() => setAgent(agentInput.trim())}>{t('กรอง')}</button>
          </span>
        </label>
        {(program || owner || agent) && <button type="button" onClick={() => { setProgram(''); setOwner(''); setAgent(''); setAgentInput(''); }} style={{ ...control, alignSelf: 'flex-end', cursor: 'pointer' }}>{t('ล้าง')}</button>}
      </div>

      {error ? <div role="alert" style={{ color: '#BE123C', padding: 12 }}>{error}</div> : loading || !data ? null : <>
        <div className="ap-kpis" style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 10, marginBottom: 14 }}>
          <div style={{ background: '#1C1B1F', color: '#fff', borderRadius: 14, padding: 13 }}><small style={{ color: '#A0A0A8' }}>{labelA}</small><div style={{ fontSize: 20, fontWeight: 800, marginTop: 5 }}>{money(summary.amountA)}</div></div>
          <div style={{ background: '#FF4B26', color: '#fff', borderRadius: 14, padding: 13 }}><small style={{ opacity: .8 }}>{labelB}</small><div style={{ fontSize: 20, fontWeight: 800, marginTop: 5 }}>{money(summary.amountB)}</div></div>
          <div style={{ border: '1px solid var(--glass-border)', borderRadius: 14, padding: 13 }}><small style={{ color: 'var(--muted)' }}>{t('ผลต่าง')}</small><div style={{ fontSize: 20, fontWeight: 800, marginTop: 5, color: diffColor }}>{summary.difference >= 0 ? '+' : ''}{money(summary.difference)}</div><div style={{ color: diffColor, fontSize: 11 }}>{pct(summary.changePct)}</div></div>
          <div style={{ border: '1px solid var(--glass-border)', borderRadius: 14, padding: 13 }}><small style={{ color: 'var(--muted)' }}>{t('Agent ที่แสดง')}</small><div style={{ fontSize: 20, fontWeight: 800, marginTop: 5 }}>{(+summary.agents || 0).toLocaleString()}</div></div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
          {mode === 'monthly' && <>
            <div className="ap-switch" role="group" aria-label={L('รูปแบบการแสดงผล', 'Display mode')}>
              {[['owner',L('แยกตาม Sales Agent','By sales owner')],['agent',L('ราย Agent','By agent')],['channel',L('แยกตาม B2C / B2B','By B2C / B2B')]].map(([key,label]) =>
                <button key={key} type="button" aria-pressed={view === key} onClick={() => {
                  if (view === key) return;
                  setView(key);
                  setOpenOwners(new Set(key === 'channel' ? ['channel:Love Andaman B2C'] : []));
                  setOpenAgents(new Set());
                }}>{label}</button>)}
            </div>
            <div className="ap-switch" role="group" aria-label={L('รูปแบบโปรแกรม', 'Program display')}>
              <button type="button" aria-pressed={!split} onClick={() => setSplit(false)}>{L('รวมทุกโปรแกรม','Combined programs')}</button>
              <button type="button" aria-pressed={split} onClick={() => setSplit(true)}>{L('แยกตามโปรแกรม','Separate programs')}</button>
            </div>
            {grouped && groups.length > 0 && <button type="button" style={{ ...control, cursor: 'pointer' }}
              onClick={() => setOpenOwners(new Set(allOpen ? [] : groups.map(g => g.ownerKey)))}>
              {allOpen ? L('ยุบทุกกลุ่ม', 'Collapse all groups') : L('ขยายทุกกลุ่ม', 'Expand all groups')}
            </button>}
          </>}
          <span style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
            <button type="button" className="btn" onClick={exportCsv} disabled={!sortedRows.length} style={{ opacity: sortedRows.length ? 1 : .5 }}>{L('ส่งออก CSV', 'Export CSV')}</button>
            <button type="button" className="btn" onClick={exportXls} disabled={!sortedRows.length} style={{ opacity: sortedRows.length ? 1 : .5 }}>{L('ส่งออก Excel', 'Export Excel')}</button>
          </span>
        </div>

        {channels && (liveA || liveB) && groups.some(g => g.b2c) &&
          <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 8 }}>{sourceNote}</div>}
        <div key={`${mode}-${view}-${split}`} style={{ overflow: 'auto', maxHeight: 560 }}>
          <table>
            <thead><tr><th>{channels ? L('กลุ่ม / Agent','Group / Agent') : grouped ? t('เซลส์ผู้รับผิดชอบ') : t('Agent')}</th><th>{channels ? L('จำนวนรายชื่อ','Names') : grouped ? L('จำนวน Agent', 'Agents') : t('เซลส์ผู้รับผิดชอบ')}</th><th>{t('โปรแกรม')}</th><th style={{ textAlign: 'right' }}>{labelA}</th><th style={{ textAlign: 'right' }}>{labelB}</th><th style={{ textAlign: 'right', cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }} onClick={() => setSort(x => x === 'diff_desc' ? 'diff_asc' : 'diff_desc')} title={L('คลิกเพื่อเรียงตามการเปลี่ยนแปลง', 'Click to sort by change')}>{t('เปลี่ยนแปลง')} <span style={{ fontSize: 10, color: (sort === 'diff_desc' || sort === 'diff_asc') ? '#FF4B26' : 'var(--muted)' }}>{sort === 'diff_asc' ? '▲' : sort === 'diff_desc' ? '▼' : '↕'}</span></th></tr></thead>
            <tbody>{tableRows.length ? tableRows.map((r, i) => {
              if (r.groupControls) return <tr key="love-controls"><td colSpan={6}>
                <div style={{ display: 'flex', gap: 6 }}>
                  {[L('โปรแกรม B2C', 'B2C programs'), L('แยกตามรายชื่อ', 'By team member')].map((label, index) =>
                    <button type="button" key={label} aria-pressed={byMember === !!index} onClick={() => setByMember(!!index)}
                      style={{ ...control, cursor: 'pointer', ...(byMember === !!index ? { background: '#FF4B26', color: '#fff' } : {}) }}>{label}</button>)}
                </div>
                {byMember && (liveA || liveB) &&
                  <div style={{ marginTop: 8, maxWidth: 'min(75vw, 680px)', whiteSpace: 'normal', fontSize: 12, color: 'var(--muted)' }}>
                    {sourceNote}
                  </div>}
              </td></tr>;
              const isOpen = r.ownerKey ? openOwners.has(r.ownerKey) : r.expandKey ? openAgents.has(r.expandKey)
                : r.detail ? openMember === r.agent_key : expanded;
              const a = +r.amount_a || 0, b = +r.amount_b || 0, positive = +r.difference >= 0;
              return <tr key={r.ownerKey || `${r.agent_key}-${r.program}-${i}`} style={r.ownerKey
                ? { background: isOpen ? 'var(--brand-tint)' : 'var(--glass)', fontWeight: 700 }
                : r.detail ? { background: 'rgba(255,75,38,.045)' } : undefined}>
                {r.ownerKey ? <>
                  <td><button type="button" aria-expanded={isOpen} onClick={() => toggle(setOpenOwners, r.ownerKey)}
                    style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', cursor: 'pointer',
                      color: 'inherit', background: 'none', border: 0, font: 'inherit', padding: '8px 0' }}>
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"
                      style={{ flexShrink: 0, transform: isOpen ? 'rotate(90deg)' : 'none' }}>
                      <path d="M6 3l5 5-5 5" stroke="var(--brand)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    {groupName(r)}
                  </button></td>
                  <td>{r.agentCount.toLocaleString()}</td>
                  <td>{r.programCount} {L('โปรแกรม', 'programs')}</td>
                </> : <>
                <td colSpan={grouped ? 2 : 1} style={grouped ? { paddingInlineStart: r.detail ? 48 : 32 } : undefined}>{r.children ? <button type="button" aria-expanded={isOpen}
                  onClick={() => r.expandKey ? toggle(setOpenAgents, r.expandKey) : r.detail ? setOpenMember(isOpen ? '' : r.agent_key) : setExpanded(x => !x)}
                  style={{ ...control, whiteSpace: 'normal', textAlign: 'left', cursor: 'pointer', padding: '8px 6px' }}>
                  <span aria-hidden="true" style={{ color: '#FF4B26' }}>{isOpen ? '▾' : '▸'}</span> {r.agent_name}
                </button> : r.detail ? <span style={{ display: 'flex', alignItems: 'center', gap: 8, paddingInlineStart: 12 }}>
                  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none"
                    stroke="var(--brand)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                    <path d="M4 3v5a5 5 0 0 0 5 5h7m-4-4 4 4-4 4" />
                  </svg>
                  {r.program}
                </span> : <>
                  <b>{r.agent_name}</b>{r.rate_agent_id && <div style={{ fontSize: 10.5, color: 'var(--muted)' }}>{r.rate_agent_id}</div>}
                </>}</td>
                {!grouped && <td style={{ fontSize: 12 }}>{r.detail && !r.children ? '' : ownerLabel(r.owner_name)}</td>}
                <td>{r.children ? `${r.children.length} ${r.unavailableA && r.unavailableB
                  ? L('โปรแกรมย้อนหลัง', 'historical programs') : L('โปรแกรม', 'programs')}` : r.detail ? '' : r.program}</td>
                </>}
                {[a,b].map((amount,index) => <td key={index} style={{ textAlign: 'right', minWidth: 125 }}>
                  {(index ? r.unavailableB : r.unavailableA) ? '—' : <>
                    <div>{baht(amount)}</div>
                    <div style={{ height: 4, background: 'var(--line)', borderRadius: 4, marginTop: 4 }}>
                      <div style={{ height: 4, width: amount / max * 100 + '%', background: index ? '#FF4B26' : '#1A191D', borderRadius: 4 }} />
                    </div>
                  </>}
                </td>)}
                {r.unavailableA || r.unavailableB ? <td style={{ textAlign: 'right' }}>—</td> :
                  <td style={{ textAlign: 'right', color: positive ? '#15803D' : '#BE123C', fontWeight: 800 }}>{r.difference >= 0 ? '+' : ''}{money(r.difference)}<div style={{ fontSize: 10.5 }}>{pct(r.change_pct)}</div></td>}
              </tr>;
            }) : <tr><td colSpan="6" className="empty">{t('ไม่พบข้อมูล')}</td></tr>}</tbody>
          </table>
        </div>
      </>}
      <style>{`
        .ap-switch{display:flex;flex-wrap:wrap;gap:2px;background:var(--glass);border:1px solid var(--glass-border);border-radius:11px;padding:3px}
        .ap-switch button{font:inherit;font-size:12px;font-weight:600;padding:7px 10px;cursor:pointer;border:0;border-radius:8px;background:transparent;color:var(--ink)}
        .ap-switch button:hover{background:var(--brand-tint)}
        .ap-switch button[aria-pressed=true]{background:#1c1b1f;color:white;box-shadow:0 0 0 1px var(--glass-border)}
        @media(max-width:760px){.ap-kpis{grid-template-columns:repeat(2,1fr)!important}.ap-switch button{padding:7px 6px}}
      `}</style>
    </div>
  );
}
