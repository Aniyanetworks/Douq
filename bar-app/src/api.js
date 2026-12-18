// Talks to the "Bartender Site API" n8n workflow. Without VITE_API_URL the site runs on demo data.
const API_URL = import.meta.env.VITE_API_URL || '';
export const DEMO = !API_URL;

export class AuthError extends Error {}

// Runs fn and, when the server hiccups (an empty or failed answer), waits 60 seconds and tries again, up to `tries` times,
// so a short blip never reaches the screen. A wrong PIN is not retried. Use it for reads only.
export async function withRetry(fn, { tries = 3, wait = 60_000, cancelled = () => false } = {}) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof AuthError || i >= tries || cancelled()) throw err;
      await new Promise((resolve) => setTimeout(resolve, wait));
      if (cancelled()) throw err;
    }
  }
}

// A list answer must hold the list it was asked for; anything else is treated as a failed request and retried.
const need = (data, field) => {
  if (!data || !Array.isArray(data[field])) throw new Error('Unexpected answer from the server');
  return data;
};

async function call(action, pin, extra = {}) {
  if (DEMO) return demo(action, pin, extra);
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, pin, ...extra }),
  });
  if (res.status === 401) throw new AuthError('Wrong PIN');
  if (!res.ok) throw new Error(`Server error ${res.status}`);
  const data = await res.json();
  if (data && data.error) throw new Error(String(data.error)); // an error written into the answer counts as a failure too
  return data;
}

// ---------- browser cache ----------
// Last answer per request, shown instantly on tab switches and page reloads while a fresh copy loads.
// Kept in memory and in localStorage; "Lock" clears it so member data does not stay on a shared tablet.
const CACHE_PREFIX = 'mugclub-cache:';
const memory = new Map();

export const cacheKey = {
  members: () => 'members',
  log: (from, to) => `log:${from}:${to}`,
  reminders: (from, to) => `reminders:${from}:${to}`,
};

export function readCache(key) {
  if (memory.has(key)) return memory.get(key);
  try {
    const saved = JSON.parse(localStorage.getItem(CACHE_PREFIX + key));
    if (saved) memory.set(key, saved);
    return saved || null;
  } catch {
    return null;
  }
}

function writeCache(key, data) {
  const entry = { at: Date.now(), data };
  memory.set(key, entry);
  try {
    localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(entry));
  } catch {
    // storage full or blocked: the in-memory copy still works for tab switches
  }
  return data;
}

export function clearCache() {
  memory.clear();
  try {
    Object.keys(localStorage).filter((k) => k.startsWith(CACHE_PREFIX)).forEach((k) => localStorage.removeItem(k));
  } catch {
    // storage blocked: nothing saved
  }
}

// The same request that is already on its way shares one answer, so a re-render, a double mount or two screens never fire it twice.
const inflight = new Map();
const shared = (key, fn) => {
  if (!inflight.has(key)) inflight.set(key, fn().finally(() => inflight.delete(key)));
  return inflight.get(key);
};
// maxAge: reuse an answer fetched less than this many milliseconds ago (for slow-changing lists such as one member's history)
const recent = (key, maxAge) => {
  const entry = maxAge ? readCache(key) : null;
  return entry && Date.now() - entry.at < maxAge ? entry.data : null;
};

export const getMembers = (pin) => shared('members', async () => writeCache(cacheKey.members(), need(await call('members', pin), 'members')));
export const getLog = async (pin, from, to, { maxAge = 0 } = {}) => {
  const key = cacheKey.log(from, to);
  return recent(key, maxAge) || shared(key, async () => writeCache(key, need(await call('log', pin, { from, to }), 'log')));
};
// Settings page (kept in n8n): the staff PIN and the GHL / webhook / Toast values. Needs the current PIN.
export const getSettings = (pin) => call('settings-get', pin);
export const saveSettings = (pin, settings, newPin) => call('settings-save', pin, { settings, newPin: newPin || '' });

export const MUG_STATUSES = ['Requested', 'Ordered', 'Received', 'Delivered', 'Cancelled'];

// What staff see. The saved GHL values stay Requested / Ordered / Received / Delivered / Cancelled.
// These names match the stages of the Member Mug pipeline in GHL.
export const MUG_STATUS_LABELS = {
  Requested: 'Ordered by Member',
  Ordered: 'Order Processing by Vendor',
  Received: 'Received by Bartender',
  Delivered: 'Delivered to Member',
  Cancelled: 'Cancelled',
};
export const mugStatusLabel = (s) => MUG_STATUS_LABELS[s] || s;

// Status only moves forward. Cancelled can be set until the mug is delivered, and a cancelled order can only be requested again.
export function canSetMugStatus(current, next) {
  if (!current) return true;
  if (current === next || current === 'Delivered') return false;
  if (current === 'Cancelled') return next === 'Requested';
  if (next === 'Cancelled') return true;
  return MUG_STATUSES.indexOf(next) > MUG_STATUSES.indexOf(current);
}

// Sets one member's mug status, then patches the cached member list so every screen shows it at once
export async function setMugStatus(pin, member, status) {
  await call('mug-status', pin, { contactId: member.id, status });
  const key = cacheKey.members();
  const cached = readCache(key);
  if (cached?.data?.members) {
    writeCache(key, { ...cached.data, members: cached.data.members.map((m) => (m.id === member.id ? { ...m, mugStatus: status } : m)) });
  }
}

// Saves a member's name, email and phone in GHL, then patches the cached member list. Returns what the server stored.
// tier: a letter (P, F, E, I, V) sets the member's tier tag, '' removes the tier tags, undefined leaves them alone
export async function updateMember(pin, member, { name, email, phone, mug, tier }) {
  const saved = await call('member-update', pin, { contactId: member.id, name, email, phone, mug, tier });
  const changes = { name: saved.name ?? name, email: saved.email ?? email, phone: saved.phone ?? phone, mug: saved.mug || mug || member.mug };
  if (tier !== undefined) changes.tier = tier;
  const key = cacheKey.members();
  const cached = readCache(key);
  if (cached?.data?.members) {
    writeCache(key, { ...cached.data, members: cached.data.members.map((m) => (m.id === member.id ? { ...m, ...changes } : m)) });
  }
  return changes;
}

export const getReminders = async (pin, from, to, { maxAge = 0 } = {}) => {
  const key = cacheKey.reminders(from, to);
  return recent(key, maxAge) || shared(key, async () => writeCache(key, need(await call('reminders', pin, { from, to }), 'reminders')));
};

// Text campaigns (workflow 12): 'founders' or 'christmas'. The batches with their progress, and starting one batch
export const getCampaign = (pin, campaign = 'founders') => call('campaign-status', pin, { campaign });
export const sendCampaignBatch = (pin, batch, campaign = 'founders') => call('campaign-send', pin, { batch, campaign });
// Texts (and for Christmas, emails) only one test contact (the email and phone given, or the default test contact), so the real messages can be checked first
// channel: 'email' | 'text' | 'both'
export const sendCampaignTest = (pin, { email = '', phone = '', channel = 'both', emailKind = 'first' } = {}, campaign = 'founders') => call('campaign-test', pin, { email, phone, channel, campaign, emailKind });
// New batch from contacts that are not in a batch yet: preview = just count them; otherwise create it with `size` contacts (batches are shared by all campaigns)
export const newCampaignBatch = (pin, { size = 0, preview = false } = {}, campaign = 'founders') => call('campaign-newbatch', pin, { size, preview, campaign });
// Christmas: emails everyone with an email address (once)
export const sendCampaignEmail = (pin, campaign = 'christmas') => call('campaign-email', pin, { campaign });

// Partner details reminders (workflow 16): members tagged partner-details-needed, and the reminder email (GHL "Partner Details Reminder - Email")
export const getPartnerReminders = async (pin) => need(await call('campaign-status', pin, { campaign: 'partner' }), 'members');
export const sendPartnerReminders = (pin, contactIds) => call('campaign-send', pin, { campaign: 'partner', contactIds });
export const sendPartnerReminderTest = (pin, { email = '', phone = '' } = {}) => call('campaign-test', pin, { campaign: 'partner', email, phone });

// ---------- demo data ----------
const demoBatches = (texts) => [1, 2, 3, 4, 5, 6].map((n) => ({ batch: n, total: n === 6 ? 475 : 480, texts: texts(n), started: false, startedAt: '', startedDate: '', queued: 0, finishedAt: '', sending: false }));
const demoCampaigns = {
  founders: { today: '2026-12-15', textLabels: ['Text 1', 'Text 2', 'Text 3'], batches: demoBatches((n) => (n === 1 ? [480, 470, 0] : [0, 0, 0])), email: null, enrolled: null, startDate: '', endDate: '' },
  christmas: { today: '2026-12-15', textLabels: ['Text'], batches: demoBatches(() => [0]), email: { started: false, startedAt: '', queued: 0, finishedAt: '', sending: false, sent: [0, 0], schedule: [['2026-12-18T08:00:00-07:00', 'First email'], ['2026-12-19T08:00:00-07:00', 'First email'], ['2026-12-22T07:30:00-07:00', 'First email'], ['2026-12-24T08:00:00-07:00', 'Last chance']].map(([at, email], i) => ({ send: i + 1, at, email, started: false, startedAt: '', queued: 0, finishedAt: '', sending: false, reached: 0, testAt: new Date(Date.parse(at) - 3600000).toISOString(), tests: ['manam.parves@gmail.com', 'dreed@reedcompanies.com'].map((e) => ({ email: e, sentAt: '' })) })) }, enrolled: 3, startDate: '2026-12-15', endDate: '2026-12-25' },
};
const demoCampaign = (c) => demoCampaigns[c === 'christmas' ? 'christmas' : 'founders'];
const demoPartners = [
  { contactId: 'p1', name: 'Jane Smith', hasEmail: true, sent: 0, registered: false, partner: '', status: 'due' },
  { contactId: 'p2', name: 'Carlos Rivera', hasEmail: true, sent: 2, registered: false, partner: '', status: 'due' },
  { contactId: 'p3', name: 'Doug Reed', hasEmail: true, sent: 1, registered: true, partner: 'Pat Reed', status: 'registered' },
  { contactId: 'p4', name: 'Sam Lee', hasEmail: false, sent: 0, registered: false, partner: '', status: 'no-email' },
];
let demoPin = '1234'; // the Settings page can change it while the demo runs
const demoSettings = { ghl: {}, urls: { signupFormUrl: 'https://example.com/join-the-mug-club' }, toast: {} };
const demoStatus = { d001: 'Delivered', d002: 'Received', d014: 'Ordered' };
const demoEdits = {}; // member edits made while the demo runs
const perks = (used) => [
  { key: 'free_pour', label: 'Free Monthly Pour', used: used.includes('free_pour'), date: used.includes('free_pour') ? '2026-09-12' : '' },
  { key: 'four_pack', label: '50% off 4-Pack', used: used.includes('four_pack'), date: used.includes('four_pack') ? '2026-09-20' : '' },
];

// Unlimited benefits: any visit, never used up. The server only logs them (event "used"), so the sites count them from the perk log.
export const UNLIMITED_PERKS = [
  { key: 'mug', label: 'Special Mug Pricing (24oz beer at the 16oz price)', text: '24oz beer at the 16oz price, on any visit' },
  { key: 'merch', label: 'Merchandise 10%', text: '10% off merchandise, on any visit' },
];

async function demo(action, pin, extra) {
  const { from, to, contactId, status } = extra;
  await new Promise((r) => setTimeout(r, 300));
  if (pin !== demoPin) throw new AuthError('Wrong PIN');
  if (action === 'settings-get' || action === 'settings-save') {
    if (action === 'settings-save') {
      const inc = extra.settings || {};
      for (const sec of Object.keys(demoSettings)) {
        for (const [k, v] of Object.entries(inc[sec] || {})) {
          if (v === '' || v === null) delete demoSettings[sec][k]; else demoSettings[sec][k] = v;
        }
      }
      if (extra.newPin) demoPin = extra.newPin;
    }
    return { ok: true, settings: JSON.parse(JSON.stringify(demoSettings)), defaults: { locationId: 'XTpY4DQ6CrYVvesFdX3K', memberTag: 'mug-club-member', mugNumberFieldId: 'vWklTcHjmQV1tW52XIAb', mugStatusFieldId: 'citZ7RA1sh8YIjMkfmhH', alertWebhookUrl: 'https://services.leadconnectorhq.com/hooks/example', newMemberWebhookUrl: 'https://n8n.example.com/webhook/new-member', restaurantGuid: 'ca749399-db34-462a-8792-f6de561b240f', benefits: { 'e9a3cfc6-example': 'free_pour' }, benefitKinds: { free_pour: 'monthly', four_pack: 'monthly', initial_pour: 'once', mug: 'log', merch: 'log', member_mug: 'log' }, benefitLabels: { free_pour: 'Free Monthly Pour', four_pack: '50% off 4-Pack' } }, pinChanged: demoPin !== '1234', updatedAt: '' };
  }
  if (action === 'mug-status') {
    demoStatus[contactId] = status;
    return { ok: true, status };
  }
  if (action === 'member-update') {
    const { name, email, phone, mug, tier } = extra;
    demoEdits[contactId] = { name, email, phone, ...(mug ? { mug } : {}), ...(tier !== undefined ? { tier } : {}) };
    return { ok: true, name, email, phone, mug, tier };
  }
  if (action === 'members') {
    return {
      period: '2026-09',
      updatedAt: new Date().toISOString(),
      members: [
        { id: 'd001', mug: '001', name: 'Test User', phone: '+14375293053', email: 'test.user01@mail.com', perks: perks(['free_pour', 'four_pack']), initialPour: '2026-09-28' },
        { id: 'd002', mug: '002', name: 'Jane Smith', phone: '+13035550102', email: 'jane@example.com', perks: perks(['free_pour']), initialPour: '2026-09-02' },
        { id: 'd014', mug: '014', name: 'Carlos Rivera', phone: '+13035550114', email: 'carlos@example.com', perks: perks([]), initialPour: '' },
        { id: 'd037', mug: '037', name: 'Doug Reed', phone: '+13035550137', email: 'doug@example.com', perks: perks(['four_pack']), initialPour: '2026-08-15' },
      ].map((m) => ({ ...m, ...demoEdits[m.id], mugStatus: demoStatus[m.id] || '' })),
    };
  }
  if (extra.campaign === 'partner') {
    if (action === 'campaign-status') return { ok: true, campaign: 'partner', max: 4, members: demoPartners.map((m) => ({ ...m })), updatedAt: new Date().toISOString() };
    if (action === 'campaign-test') return { ok: true, tested: [extra.email || 'test.user01@mail.com'] };
    if (action === 'campaign-send') {
      const due = demoPartners.filter((m) => (extra.contactIds || []).includes(m.contactId) && m.status === 'due');
      for (const m of due) { m.sent += 1; if (m.sent >= 4) m.status = 'limit'; }
      return { ok: true, count: due.length, sent: due.map((m) => m.name), skipped: (extra.contactIds || []).length - due.length };
    }
  }
  if (action === 'campaign-status') {
    const dc = demoCampaign(extra.campaign);
    const startedToday = Object.entries(demoCampaigns).map(([k, v]) => ({ campaign: k, b: v.batches.find((x) => x.startedDate === v.today) })).find((x) => x.b);
    return { status: true, campaign: extra.campaign || 'founders', ...dc, startedToday: startedToday ? { campaign: startedToday.campaign, batch: startedToday.b.batch } : null, updatedAt: new Date().toISOString() };
  }
  if (action === 'campaign-test') return { ok: true, channel: extra.channel || 'both', tested: [`${extra.email || 'test.user01@mail.com'} / ${extra.phone || '+14375293053'}`] };
  if (action === 'campaign-newbatch') {
    if (extra.preview) return { ok: true, preview: true, available: 37, max: 490 };
    for (const dc of Object.values(demoCampaigns)) {
      const n = dc.batches.length + 1;
      dc.batches.push({ batch: n, total: Number(extra.size), texts: dc.textLabels.map(() => 0), started: false, startedAt: '', startedDate: '', queued: 0, finishedAt: '', sending: false });
    }
    return { ok: true, created: true, batch: demoCampaigns.founders.batches.length, count: Number(extra.size) };
  }
  if (action === 'campaign-email') {
    const dc = demoCampaign(extra.campaign);
    if (!dc.email || dc.email.started) throw new Error('The email was already started');
    Object.assign(dc.email, { started: true, startedAt: new Date().toISOString(), queued: 2210, finishedAt: new Date().toISOString() });
    return { ok: true, created: true, batch: 0, count: 2210, email: true };
  }
  if (action === 'campaign-send') {
    const dc = demoCampaign(extra.campaign);
    const b = dc.batches.find((x) => x.batch === Number(extra.batch));
    if (!b || b.started) throw new Error('Batch already started');
    Object.assign(b, { started: true, startedAt: new Date().toISOString(), startedDate: dc.today, finishedAt: new Date().toISOString() });
    return { ok: true, queued: true, batch: b.batch };
  }
  if (action === 'reminders') {
    const reminders = [
      { sentAt: '2026-09-27T16:00:00Z', day: '2026-09-27', mug: '014', member: 'Carlos Rivera', kind: 'Last-chance reminder', unusedPerks: 'Free Monthly Pour and 50% off a 4-Pack', expiresOn: 'Sep 30' },
      { sentAt: '2026-09-27T16:00:00Z', day: '2026-09-27', mug: '002', member: 'Jane Smith', kind: 'Last-chance reminder', unusedPerks: '50% off a 4-Pack', expiresOn: 'Sep 30' },
      { sentAt: '2026-09-20T16:00:00Z', day: '2026-09-20', mug: '014', member: 'Carlos Rivera', kind: 'Reminder', unusedPerks: 'Free Monthly Pour and 50% off a 4-Pack', expiresOn: 'Sep 30' },
      { sentAt: '2026-09-20T16:00:00Z', day: '2026-09-20', mug: '037', member: 'Doug Reed', kind: 'Reminder', unusedPerks: 'Free Monthly Pour', expiresOn: 'Sep 30' },
    ].filter((r) => (!from || r.day >= from) && (!to || r.day <= to));
    return { from, to, reminders };
  }
  const log = [
    { loggedAt: '2026-09-29T17:25:00Z', businessDay: '2026-09-29', mug: '001', member: 'Test User', perk: 'Initial Member Pour', event: 'redeem', orderId: 'test-order-0010', checkNumber: '99', detail: 'Initial Member Pour redeemed – check #99' },
    { loggedAt: '2026-09-29T17:18:00Z', businessDay: '2026-09-29', mug: '001', member: 'Test User', perk: 'Merchandise 10%', event: 'used', orderId: 'test-order-0007', checkNumber: '99', detail: 'Merchandise 10% used (unlimited) – check #99' },
    { loggedAt: '2026-09-15T18:40:00Z', businessDay: '2026-09-15', mug: '001', member: 'Test User', perk: 'Special Mug Pricing (24oz beer at the 16oz price)', event: 'used', orderId: 'test-order-0005', checkNumber: '71', detail: 'Special Mug Pricing used (unlimited) – check #71' },
    { loggedAt: '2026-09-28T22:10:00Z', businessDay: '2026-09-28', mug: '999', member: '', perk: 'Free Monthly Pour', event: 'no_member', orderId: 'test-order-0011', checkNumber: '104', detail: 'No member found with mug number 999' },
    { loggedAt: '2026-09-28T21:02:00Z', businessDay: '2026-09-28', mug: '002', member: 'Jane Smith', perk: 'Free Monthly Pour', event: 'redeem', orderId: 'ord-1', checkNumber: '88', detail: 'Free Monthly Pour redeemed – period 2026-09' },
    { loggedAt: '2026-09-27T19:40:00Z', businessDay: '2026-09-27', mug: '037', member: 'Doug Reed', perk: 'Special Mug Pricing (24oz beer at the 16oz price)', event: 'used', orderId: 'ord-2', checkNumber: '61', detail: 'Special Mug Pricing used (unlimited) – check #61' },
    { loggedAt: '2026-09-20T18:12:00Z', businessDay: '2026-09-20', mug: '037', member: 'Doug Reed', perk: '50% off 4-Pack', event: 'redeem', orderId: 'ord-3', checkNumber: '40', detail: '50% off 4-Pack redeemed – period 2026-09' },
    { loggedAt: '2026-09-19T23:30:00Z', businessDay: '2026-09-19', mug: '', member: '', perk: 'Free Monthly Pour', event: 'no_mug', orderId: 'ord-4', checkNumber: '33', detail: 'Benefit rung up WITHOUT a mug number in the tab name' },
    { loggedAt: '2026-09-12T20:05:00Z', businessDay: '2026-09-12', mug: '002', member: 'Jane Smith', perk: 'Free Monthly Pour', event: 'void', orderId: 'ord-0', checkNumber: '21', detail: 'Free Monthly Pour REVERTED (voided in Toast)' },
  ].filter((r) => (!from || r.businessDay >= from) && (!to || r.businessDay <= to));
  return { from, to, log };
}
