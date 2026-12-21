const normalize = value => String(value || '').toLowerCase().replace(/[\s.'’_-]/g, '')
  .replace('paopiao', 'powpiao');
const otaNames = ['GetYourGuide', 'Traveloka', 'Headout', 'Klook', 'Viator', 'Trip.com', 'KKday', 'Love Andaman Website'];
const ota = new Map(otaNames.map(name => [normalize(name), name]));
const vouchers = { lovepr: 'Love PR (Voucher)', loveying: 'Love Ying (Voucher)' };

// CRM sales names use "nickname - full name". Rate accounts only link periods.
function compareMonthly(rowsA, rowsB, query, accounts = [], roster = [], salesUsers = [], options = {}) {
  const byName = new Map();
  for (const { display_name } of salesUsers) {
    const [nickname, fullName] = display_name.trim().split(/\s+-\s+/);
    for (const name of [nickname, fullName?.split(/\s+/)[0]].filter(Boolean)) {
      byName.set(normalize(name).replace(/^love/, ''), display_name);
    }
  }
  const ratedIds = new Set((options.ratedAgents || []).map(a => a.id).filter(Boolean));
  const ratedNames = new Set((options.ratedAgents || []).flatMap(a => [a.name, a.code]).map(normalize));
  const memberNames = new Set();
  for (const member of options.members || []) {
    memberNames.add(normalize(member.source_name));
    if (ratedIds.has(member.rate_agent_id)) ratedNames.add(normalize(member.source_name));
  }
  const directory = new Map();
  for (const account of accounts) {
    for (const key of [account.name, account.ref_code].map(normalize).filter(k => k.startsWith('love'))) {
      if (ratedIds.has(account.rate_agent_id)) ratedNames.add(key);
      if (!directory.has(key)) directory.set(key, account);
      else if (directory.get(key)?.id !== account.id) directory.set(key, null);
    }
  }
  function classify(r) {
    const labels = [r.source_name, r.agent_name, r.agent_code];
    const names = labels.map(normalize);
    const platform = names.map(k => ota.get(k)).find(Boolean);
    if (platform) return { channel: 'OTA', agent_key: `ota:${normalize(platform)}`, agent_name: platform };
    const loveName = labels.find(n => normalize(n).startsWith('love'));
    const love = normalize(loveName).replace(/\(voucher\)$/, '');
    if (vouchers[love]) {
      return { channel: 'B2C', agent_key: `member:${love}`, agent_name: vouchers[love] };
    }
    const staff = love?.slice(4);
    const owner = staff && byName.get(staff);
    if (r.rate_agent_id === 'a_b2c' || ['loveandaman', 'loveb2c'].includes(love)) {
      return { channel: 'unassigned', agent_key: 'shared:a_b2c', agent_name: 'Love Andaman', owner_id: null, owner_name: 'Unassigned' };
    }
    if (love && !owner && memberNames.has(love) && !ratedNames.has(love) && !ratedIds.has(r.rate_agent_id)) {
      return { channel: 'B2C', agent_key: `member:${love}`,
        agent_name: loveName.trim().replace(/\s+/g, ' ') };
    }
    if (owner) {
      const account = directory.get(love);
      return { channel: 'B2B', agent_key: String(r.rate_agent_id ? r.agent_key : account?.id ?? r.agent_key),
        agent_name: r.agent_name.replace(/^love\s*/i, '') || owner,
        rate_agent_id: r.rate_agent_id || account?.rate_agent_id,
        owner_name: owner };
    }
    return { channel: r.owner_id ? 'B2B' : 'unassigned' };
  }

  const merged = new Map();
  const seen = new Set();
  const term = normalize(query);
  const matches = value => normalize(value).includes(term);
  function put(r, field) {
    const identity = classify(r);
    if (!field && identity.channel !== 'B2C') return;
    const { channel, agent_key, agent_name, rate_agent_id, owner_id, owner_name, program } = { ...r, ...identity };
    if (options.unassigned && channel !== 'unassigned') return;
    if (![agent_name, r.agent_name, r.agent_code, r.source_name, rate_agent_id, channel === 'B2C' && 'Love Andaman B2C'].some(matches)) return;
    const key = JSON.stringify([channel, agent_key, program]);
    if (!merged.has(key)) merged.set(key, {
      channel, agent_key, agent_name, rate_agent_id, owner_id, owner_name: owner_name || 'Unassigned',
      program, amount_a: null, amount_b: null, rosterOnly: !field,
    });
    const row = merged.get(key);
    if (field) {
      row[field] = (row[field] || 0) + Number(r.amount);
      seen.add(agent_key);
    }
  }
  rowsA.forEach(r => put(r, 'amount_a'));
  rowsB.forEach(r => put(r, 'amount_b'));
  for (const { source_name, programs } of roster) {
    for (const program of programs) put({ agent_name: source_name, program });
  }
  if (options.includeOta) {
    for (const name of otaNames) {
      const agent_key = `ota:${normalize(name)}`;
      if (!seen.has(agent_key) && matches(name)) merged.set(agent_key, {
        channel: 'OTA', agent_key, agent_name: name, program: '', amount_a: 0, amount_b: 0, placeholder: true,
      });
    }
  }
  return [...merged.values()].map(row => {
    const a = row.amount_a || 0, difference = (row.amount_b || 0) - a;
    return { ...row, difference, change_pct: a ? Math.round(difference / a * 1000) / 10 : null };
  });
}

module.exports = { compareMonthly };
