// Finanzplan — Null-Aufwand Ausgaben- & Fixkosten-Tracker
// Pre-loaded with Monatliche_Ausgaben.numbers data

const LEGACY_STORAGE_KEY = 'finanzplan_state_v1';
const LEGACY_SYNC_CONFIG_KEY = 'finanzplan_sync_v1';
const STORAGE_KEY_PREFIX = 'finanzplan_state_uid_';
const SYNC_CONFIG_KEY_PREFIX = 'finanzplan_sync_uid_';

let currentUser = null;

function getStorageKey() {
  return currentUser && currentUser.uid ? `${STORAGE_KEY_PREFIX}${currentUser.uid}` : LEGACY_STORAGE_KEY;
}

function getSyncConfigKey() {
  return currentUser && currentUser.uid ? `${SYNC_CONFIG_KEY_PREFIX}${currentUser.uid}` : LEGACY_SYNC_CONFIG_KEY;
}

const DEFAULT_FIXED_BILLS = [
  { id: 'tpl-miete', name: 'Miete', amount: 650.00, dayLabel: '01.' },
  { id: 'tpl-strom', name: 'Strom', amount: 70.00, dayLabel: '15.' },
  { id: 'tpl-internet', name: 'Internet', amount: 35.00, dayLabel: '20.' },
  { id: 'tpl-mobil', name: 'Mobilfunk', amount: 15.00, dayLabel: '16.' },
  { id: 'tpl-gez', name: 'Rundfunkbeitrag', amount: 55.08, dayLabel: '15.01.,15.04.,15.07.,15.10.', quarterlyActual: 55.08 },
  { id: 'tpl-dticket', name: 'Deutschlandticket', amount: 58.00, dayLabel: '02.' },
  { id: 'tpl-stream', name: 'Streaming / Cloud', amount: 12.99, dayLabel: 'Kreditkartenabrechnung' },
  { id: 'tpl-fit', name: 'Fitnessstudio', amount: 30.00, dayLabel: 'Alle 14 Tage', recurrence: 'interval', intervalDays: 14, anchorDate: '2026-12-01' },
  { id: 'tpl-sparplan', name: 'Sparplan / Rücklage', amount: 200.00, dayLabel: '01.' }
];

const DEFAULT_ANNUAL_BILLS = [
  { id: 'tpl-ann-haft', name: 'Haftpflichtversicherung', amount: 60.00, dateLabel: 'Januar', month: 1 },
  { id: 'tpl-ann-hausrat', name: 'Hausratversicherung', amount: 90.00, dateLabel: 'März', month: 3 },
  { id: 'tpl-ann-neben', name: 'Nebenkosten / Abfall', amount: 120.00, dateLabel: 'Juni', month: 6 },
  { id: 'tpl-ann-mitglied', name: 'Mitgliedschaft / BahnCard', amount: 60.00, dateLabel: 'September', month: 9 }
];

const eurFormatter = new Intl.NumberFormat('de-DE', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

function formatEUR(val) {
  return eurFormatter.format(Number.isFinite(val) ? val : 0);
}

/**
 * Parses German or English formatted currency strings (e.g. "12,50 €", "1.240,50", "14.50")
 */
function parseFlexibleAmount(raw) {
  if (typeof raw === 'number') return raw;
  if (!raw) return NaN;
  let cleaned = String(raw).replace(/[^0-9,.-]/g, '').trim();
  if (!cleaned) return NaN;
  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');
  if (lastComma > lastDot) {
    // German format: 1.234,56 -> 1234.56
    cleaned = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (lastDot > lastComma && lastComma !== -1) {
    // 1,234.56 -> 1234.56
    cleaned = cleaned.replace(/,/g, '');
  }
  const num = Number.parseFloat(cleaned);
  return Number.isFinite(num) ? Math.round(num * 100) / 100 : NaN;
}

/**
 * Strictly parses a string representing ONLY a currency amount (e.g. "12,50 €", "1.234,56 EUR",
 * "-4,99", "14.50"), rejecting merchant strings that happen to contain digits (e.g. "REWE 123").
 */
function parseStrictAmountToken(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw !== 0 ? Math.round(Math.abs(raw) * 100) / 100 : NaN;
  }
  if (!raw) return NaN;
  let s = String(raw)
    .replace(/\u00A0/g, ' ')
    .replace(/\b(?:EUR|USD|CHF|GBP)\b/gi, '')
    .replace(/[€$£]/g, '')
    .trim();
  s = s.replace(/^[+\-\u2212]\s*/, '').trim();
  if (!s) return NaN;

  let normalized = null;
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(s)) {
    // German thousands grouping (e.g. "1.250,00" or "1.250")
    normalized = s.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(s)) {
    // English thousands grouping (e.g. "1,250.00" or "1,250")
    normalized = s.replace(/,/g, '');
  } else if (/^\d+(?:[.,]\d{1,4})?$/.test(s)) {
    // Plain number with optional decimal separator (e.g. "12", "12,50", "12.50")
    normalized = s.replace(',', '.');
  } else {
    return NaN;
  }

  const num = Number.parseFloat(normalized);
  return Number.isFinite(num) && num > 0 ? Math.round(num * 100) / 100 : NaN;
}

/**
 * Parses a background POST Shortcut payload (Gist comment body) into an expense entry.
 * Supports:
 *  - Pipe format (recommended): "12,50 € | REWE" or "12,50 | REWE | Apple Pay"
 *  - Reversed pipe format: "REWE | 12,50 €"
 *  - JSON string: {"amount": "12,50 €", "merchant": "REWE", "source": "Apple Pay"}
 *  - Query string: "add=12,50&merchant=REWE"
 *  - Semicolon / newline format: "12,50 €; REWE" or "12,50 €\nREWE"
 *  - Space-separated leading amount + merchant: "12,50 € REWE Markt"
 *  - Amount only: "12,50 €"
 */
function parseShortcutExpensePayload(rawBody) {
  const text = String(rawBody || '').trim();
  if (!text) return null;

  // 1. JSON payload inside body
  if (text.startsWith('{') && text.endsWith('}')) {
    try {
      const obj = JSON.parse(text);
      if (obj && typeof obj === 'object') {
        const rawAmt = obj.amount ?? obj.betrag ?? obj.add ?? obj.value ?? obj.sum;
        const amount = parseStrictAmountToken(rawAmt);
        if (Number.isFinite(amount) && amount > 0) {
          const note = String(obj.merchant ?? obj.haendler ?? obj.note ?? obj.name ?? obj.title ?? '').trim() || 'Apple Pay';
          const source = String(obj.source ?? obj.quelle ?? 'Apple Pay').trim() || 'Apple Pay';
          const rawDate = obj.date ?? obj.timestamp ?? obj.createdAt ?? null;
          return { amount, note, source, rawDate };
        }
      }
    } catch {
      // Fall through to text parsers
    }
  }

  // 2. Query-string format (e.g. "add=12,50&merchant=REWE")
  if (/(?:^|[?&])(add|amount|betrag)=/i.test(text)) {
    const qs = new URLSearchParams(text.replace(/^\?/, ''));
    const rawAmt = qs.get('add') || qs.get('amount') || qs.get('betrag');
    const amount = parseStrictAmountToken(rawAmt);
    if (Number.isFinite(amount) && amount > 0) {
      const note = (qs.get('merchant') || qs.get('haendler') || qs.get('note') || qs.get('name') || '').trim() || 'Apple Pay';
      const source = (qs.get('source') || qs.get('quelle') || 'Apple Pay').trim() || 'Apple Pay';
      return { amount, note, source, rawDate: qs.get('date') || null };
    }
  }

  // 3. Delimited text: pipe "|", semicolon ";", or newline
  let parts = null;
  if (text.includes('|')) {
    parts = text.split('|').map((p) => p.trim());
  } else if (text.includes(';')) {
    parts = text.split(';').map((p) => p.trim());
  } else if (text.includes('\n')) {
    parts = text.split(/\r?\n/).map((p) => p.trim()).filter(Boolean);
  }

  if (parts && parts.length >= 1) {
    const firstAmt = parseStrictAmountToken(parts[0]);
    if (Number.isFinite(firstAmt) && firstAmt > 0) {
      const note = (parts[1] || '').trim() || 'Apple Pay';
      const source = (parts[2] || '').trim() || 'Apple Pay';
      return { amount: firstAmt, note, source, rawDate: null };
    }
    if (parts.length >= 2) {
      const secondAmt = parseStrictAmountToken(parts[1]);
      if (Number.isFinite(secondAmt) && secondAmt > 0) {
        const note = (parts[0] || '').trim() || 'Apple Pay';
        const source = (parts[2] || '').trim() || 'Apple Pay';
        return { amount: secondAmt, note, source, rawDate: null };
      }
    }
  }

  // 4. Amount only (e.g. "12,50 €")
  const soloAmt = parseStrictAmountToken(text);
  if (Number.isFinite(soloAmt) && soloAmt > 0) {
    return { amount: soloAmt, note: 'Apple Pay', source: 'Apple Pay', rawDate: null };
  }

  // 5. Space-separated leading amount + merchant (e.g. "12,50 € REWE Markt")
  const leadingMatch = text.match(/^([+\-\u2212]?\s*(?:€|EUR)?\s*\d+(?:[.,]\d{1,3})*(?:[.,]\d{1,2})?\s*(?:€|EUR)?)\s+(.+)$/i);
  if (leadingMatch) {
    const amount = parseStrictAmountToken(leadingMatch[1]);
    if (Number.isFinite(amount) && amount > 0) {
      const note = leadingMatch[2].trim() || 'Apple Pay';
      return { amount, note, source: 'Apple Pay', rawDate: null };
    }
  }

  return null;
}

function getCycleStartDay() {
  const d = Number(state?.settings?.salaryDay);
  return d >= 1 && d <= 28 ? d : 20;
}

function getCycleBounds(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  const startDay = getCycleStartDay();
  const start = new Date(y, m - 1, startDay, 0, 0, 0, 0);
  const end = new Date(y, m, startDay - 1, 23, 59, 59, 999);
  const nextStart = new Date(y, m, startDay, 0, 0, 0, 0);
  return { start, end, nextStart, startDay };
}

function getCycleKeyForTimestamp(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    return getTodayMonthKey();
  }
  const midnight = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
  // Check if this month's salary (20th, or previous business day if 20th is Sa/So/Feiertag) has arrived
  const thisMonthSalary = getEffectiveSalaryDate(date.getFullYear(), date.getMonth() + 1);
  const ref = midnight < thisMonthSalary.effective
    ? new Date(date.getFullYear(), date.getMonth() - 1, 1)
    : new Date(date.getFullYear(), date.getMonth(), 1);
  return `${ref.getFullYear()}-${String(ref.getMonth() + 1).padStart(2, '0')}`;
}

function getTodayMonthKey() {
  return getCycleKeyForTimestamp(new Date());
}

function formatMonthLabel(monthKey) {
  const { start, nextStart, startDay } = getCycleBounds(monthKey);
  const fmtShort = new Intl.DateTimeFormat('de-DE', { month: 'short' });
  const m1 = fmtShort.format(start);
  const m2 = fmtShort.format(nextStart);
  const y2 = nextStart.getFullYear();
  return `${startDay}. ${m1} – ${startDay}. ${m2} ${y2}`;
}

function shiftMonthKey(monthKey, delta) {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function getCycleKeyForDate(date, startDay = getCycleStartDay()) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return getTodayMonthKey();
  const ref = date.getDate() < startDay
    ? new Date(date.getFullYear(), date.getMonth() - 1, 1)
    : new Date(date.getFullYear(), date.getMonth(), 1);
  return `${ref.getFullYear()}-${String(ref.getMonth() + 1).padStart(2, '0')}`;
}

function parseGermanOrIsoDate(str) {
  if (!str) return null;
  const s = String(str).trim();
  const deMatch = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (deMatch) {
    const d = Number(deMatch[1]);
    const m = Number(deMatch[2]);
    const y = Number(deMatch[3]);
    return new Date(y, m - 1, d, 0, 0, 0, 0);
  }
  const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    return new Date(y, m - 1, d, 0, 0, 0, 0);
  }
  return null;
}

/**
 * Ensures any expected one-off income with a date (e.g. "10.12.2026" or "20.12.2026")
 * automatically lives in the 20.->20. cycle where that date actually falls.
 */
function normalizeExpectedIncomesAcrossCycles(stateObj) {
  if (!stateObj || !stateObj.months) return stateObj;
  const startDay = Number(stateObj?.settings?.salaryDay) || 20;
  const toMove = [];

  for (const [mk, monthRec] of Object.entries(stateObj.months)) {
    if (!monthRec || !Array.isArray(monthRec.expectedIncomes)) continue;
    const stay = [];
    for (const inc of monthRec.expectedIncomes) {
      const parsedDate = parseGermanOrIsoDate(inc.rawDate || inc.dateLabel);
      if (parsedDate) {
        const targetKey = getCycleKeyForDate(parsedDate, startDay);
        if (targetKey !== mk) {
          toMove.push({ targetKey, inc });
          continue;
        }
      }
      stay.push(inc);
    }
    monthRec.expectedIncomes = stay;
  }

  for (const { targetKey, inc } of toMove) {
    if (!stateObj.months[targetKey]) {
      stateObj.months[targetKey] = {
        expenses: [],
        expectedIncomes: [],
        paidOverrides: {},
        salaryReceivedOverride: null
      };
    }
    const targetList = stateObj.months[targetKey].expectedIncomes;
    if (!targetList.some((x) => x.id === inc.id)) {
      targetList.push(inc);
    }
  }
  return stateObj;
}

function getDaysRemainingInMonth(monthKey) {
  const { start, end } = getCycleBounds(monthKey);
  const totalDays = Math.max(1, Math.round((end - start) / 86400000));
  const todayKey = getTodayMonthKey();
  if (monthKey < todayKey) return 1;
  if (monthKey > todayKey) return totalDays;
  const now = new Date();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const endMidnight = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  return Math.max(1, Math.round((endMidnight - todayMidnight) / 86400000) + 1);
}

function createInitialPlan() {
  return {
    startCash: 0,
    targetAmount: 0,
    targetLabel: 'Sparziel',
    horizonMonths: 10,
    pauseScalable: false,
    items: []
  };
}

function normalizePlan(rawPlan) {
  const defaults = createInitialPlan();
  if (!rawPlan || typeof rawPlan !== 'object') return defaults;
  const horizon = Number(rawPlan.horizonMonths);
  return {
    startCash: Number.isFinite(Number(rawPlan.startCash)) ? Number(rawPlan.startCash) : defaults.startCash,
    targetAmount: Number.isFinite(Number(rawPlan.targetAmount)) ? Number(rawPlan.targetAmount) : defaults.targetAmount,
    targetLabel: typeof rawPlan.targetLabel === 'string' && rawPlan.targetLabel.trim() ? rawPlan.targetLabel.trim() : defaults.targetLabel,
    horizonMonths: [6, 8, 10, 12].includes(horizon) ? horizon : defaults.horizonMonths,
    pauseScalable: typeof rawPlan.pauseScalable === 'boolean' ? rawPlan.pauseScalable : defaults.pauseScalable,
    items: Array.isArray(rawPlan.items)
      ? rawPlan.items
          .filter((it) => it && typeof it === 'object' && it.id && it.title && /^\d{4}-\d{2}$/.test(it.monthKey || ''))
          .map((it) => ({
            id: String(it.id),
            title: String(it.title),
            amount: Math.max(0, Number(it.amount) || 0),
            type: it.type === 'income' ? 'income' : 'expense',
            monthKey: it.monthKey,
            optional: Boolean(it.optional)
          }))
      : defaults.items
  };
}

function createInitialState() {
  return {
    updatedAt: 0,
    deletedIds: [],
    settings: {
      baseSalary: 2500.00,
      monthlyBudget: 500.00,
      salaryDay: 20,
      creditCardDay: 28
    },
    fixedBills: DEFAULT_FIXED_BILLS.map((item) => ({ ...item })),
    annualBills: DEFAULT_ANNUAL_BILLS.map((item) => ({ ...item })),
    months: {},
    plan: createInitialPlan()
  };
}

function hydrateState(parsed) {
  if (!parsed || typeof parsed !== 'object') return createInitialState();
  const base = createInitialState();
  return normalizeExpectedIncomesAcrossCycles({
    ...base,
    ...parsed,
    deletedIds: Array.isArray(parsed.deletedIds) ? parsed.deletedIds : [],
    settings: { ...base.settings, ...(parsed.settings || {}) },
    fixedBills: Array.isArray(parsed.fixedBills) ? parsed.fixedBills : base.fixedBills,
    annualBills: Array.isArray(parsed.annualBills) ? parsed.annualBills : base.annualBills,
    months: parsed.months && typeof parsed.months === 'object' ? parsed.months : {},
    plan: normalizePlan(parsed.plan)
  });
}

function loadState() {
  try {
    const raw = localStorage.getItem(getStorageKey());
    if (!raw) return createInitialState();
    return hydrateState(JSON.parse(raw));
  } catch {
    return createInitialState();
  }
}

const DEFAULT_GIST_ID = '';

function loadSyncConfig() {
  try {
    const raw = localStorage.getItem(getSyncConfigKey());
    if (!raw) return { gistId: DEFAULT_GIST_ID, gistToken: '' };
    const parsed = JSON.parse(raw);
    return {
      gistId: parsed.gistId || DEFAULT_GIST_ID,
      gistToken: parsed.gistToken || ''
    };
  } catch {
    return { gistId: DEFAULT_GIST_ID, gistToken: '' };
  }
}

let state = createInitialState();
let syncConfig = { gistId: '', gistToken: '' };
let activeMonthKey = getTodayMonthKey();

function ensureMonthRecord(monthKey) {
  if (!state.months[monthKey]) {
    state.months[monthKey] = {
      expenses: [],
      expectedIncomes: [],
      paidOverrides: {},
      amountOverrides: {},
      salaryReceivedOverride: null
    };
  } else if (!state.months[monthKey].amountOverrides) {
    state.months[monthKey].amountOverrides = {};
  }
  return state.months[monthKey];
}

function saveState(triggerCloudSync = true) {
  normalizeExpectedIncomesAcrossCycles(state);
  state.updatedAt = Date.now();
  localStorage.setItem(getStorageKey(), JSON.stringify(state));
  renderApp();
  if (triggerCloudSync && currentUser && window.FinanzplanCloud && window.FinanzplanCloud.isReady()) {
    window.FinanzplanCloud.scheduleSaveUserState(currentUser.uid, state, currentUser);
  }
  if (triggerCloudSync && syncConfig.gistId && syncConfig.gistToken) {
    pushToGist();
  }
}

/**
 * Extracts numeric day of month from Monatstag string (e.g. "03.", "15.01.,15.04.", "Kreditkartenabrechnung")
 */
function resolveBillingDay(dayLabel) {
  if (!dayLabel) return null;
  const lower = dayLabel.toLowerCase();
  if (lower.includes('kreditkarte')) {
    return state.settings.creditCardDay || 28;
  }
  const match = dayLabel.match(/(\d{1,2})\./);
  if (match) {
    const day = Number.parseInt(match[1], 10);
    if (day >= 1 && day <= 31) return day;
  }
  return null;
}

/**
 * Checks whether a given Date falls on a weekend (Sa/So) or a German bank holiday (TARGET2 / BW)
 */
function getEasterSunday(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day, 0, 0, 0, 0);
}

function addDays(date, days) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return d;
}

function isSameCalendarDay(a, b) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function isBankHolidayOrWeekend(date) {
  const dow = date.getDay();
  if (dow === 0 || dow === 6) return true; // Sunday or Saturday

  const y = date.getFullYear();
  const m = date.getMonth() + 1;
  const d = date.getDate();

  // Fixed German / TARGET2 / BW bank holidays
  if (
    (m === 1 && d === 1) ||   // Neujahr
    (m === 1 && d === 6) ||   // Heilige Drei Könige (BW)
    (m === 5 && d === 1) ||   // Tag der Arbeit
    (m === 10 && d === 3) ||  // Tag der Deutschen Einheit
    (m === 11 && d === 1) ||  // Allerheiligen (BW)
    (m === 12 && (d === 24 || d === 25 || d === 26 || d === 31)) // Weihnachten & Bankfeiertage
  ) {
    return true;
  }

  // Moveable Easter-based holidays (Karfreitag, Ostermontag, Christi Himmelfahrt, Pfingstmontag, Fronleichnam)
  const easter = getEasterSunday(y);
  const movableOffsets = [-2, 1, 39, 50, 60];
  for (const offset of movableOffsets) {
    if (isSameCalendarDay(date, addDays(easter, offset))) {
      return true;
    }
  }
  return false;
}

/**
 * SEPA-Lastschriften / Daueraufträge: shift weekend/holiday forward to next banking day
 */
function shiftToNextBusinessDay(date) {
  let cur = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
  while (isBankHolidayOrWeekend(cur)) {
    cur = addDays(cur, 1);
  }
  return cur;
}

/**
 * Gehalt (Salary): shift weekend/holiday backward to previous banking day (e.g. Friday before weekend 20th)
 */
function shiftToPreviousBusinessDay(date) {
  let cur = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
  while (isBankHolidayOrWeekend(cur)) {
    cur = addDays(cur, -1);
  }
  return cur;
}

function getEffectiveSalaryDate(year, monthOneBased) {
  const startDay = getCycleStartDay();
  const maxDay = new Date(year, monthOneBased, 0).getDate();
  const nominal = new Date(year, monthOneBased - 1, Math.min(startDay, maxDay), 0, 0, 0, 0);
  const effective = shiftToPreviousBusinessDay(nominal);
  return { nominal, effective, shifted: !isSameCalendarDay(nominal, effective) };
}

function diffCalendarDays(a, b) {
  const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((utcA - utcB) / 86400000);
}

function formatLocalIsoDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatShortDeDate(d) {
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.`;
}

/**
 * Computes all nominal and effective (Werktag-adjusted) due dates for a bill within the active cycle.
 * Returns an array (0, 1, or multiple items for interval bills like every 14 days).
 */
function getBillSchedulesInCycle(bill, monthKey) {
  const { start, end } = getCycleBounds(monthKey);
  const [y, m] = monthKey.split('-').map(Number);
  const overrides = state.months?.[monthKey]?.amountOverrides;

  // 0. One-time bill (outside monthly spending budget, e.g. tuition fees in February)
  if (bill.recurrence === 'once') {
    const nominalDate = parseGermanOrIsoDate(bill.dueDate);
    if (!nominalDate || Number.isNaN(nominalDate.getTime())) return [];
    if (nominalDate < start || nominalDate > end) return [];

    const effectiveDate = shiftToNextBusinessDay(nominalDate);
    const defaultAmount = bill.amount;
    const hasAmountOverride = Boolean(
      overrides &&
      Object.prototype.hasOwnProperty.call(overrides, bill.id) &&
      Number.isFinite(Number(overrides[bill.id]))
    );
    const amount = hasAmountOverride ? Number(overrides[bill.id]) : defaultAmount;
    return [{
      key: bill.id,
      billId: bill.id,
      nominalDate,
      effectiveDate,
      amount,
      defaultAmount,
      hasAmountOverride,
      dayLabel: formatShortDeDate(nominalDate),
      isQuarterly: false,
      isInterval: false,
      isOnce: true,
      dueDateStr: formatLocalIsoDate(nominalDate),
      shifted: !isSameCalendarDay(nominalDate, effectiveDate)
    }];
  }

  // 0b. Interval-based recurring bill (e.g. every 14 days)
  if (bill.recurrence === 'interval') {
    const intervalDays = Math.max(1, Math.min(365, Math.round(Number(bill.intervalDays) || 14)));
    const anchor = parseGermanOrIsoDate(bill.anchorDate);
    if (!anchor || Number.isNaN(anchor.getTime())) return [];

    const daysToStart = diffCalendarDays(start, anchor);
    const stepsToFirst = Math.ceil(daysToStart / intervalDays);
    let cur = addDays(anchor, stepsToFirst * intervalDays);

    const occurrences = [];
    while (cur <= end) {
      if (cur >= start) {
        occurrences.push(new Date(cur.getFullYear(), cur.getMonth(), cur.getDate(), 0, 0, 0, 0));
      }
      cur = addDays(cur, intervalDays);
    }

    const defaultAmount = bill.amount;
    return occurrences.map((nominalDate, idx) => {
      const effectiveDate = shiftToNextBusinessDay(nominalDate);
      const isoDate = formatLocalIsoDate(nominalDate);
      const schedKey = `${bill.id}@${isoDate}`;
      const hasAmountOverride = Boolean(
        overrides &&
        Object.prototype.hasOwnProperty.call(overrides, schedKey) &&
        Number.isFinite(Number(overrides[schedKey]))
      );
      const amount = hasAmountOverride ? Number(overrides[schedKey]) : defaultAmount;
      return {
        key: schedKey,
        billId: bill.id,
        nominalDate,
        effectiveDate,
        amount,
        defaultAmount,
        hasAmountOverride,
        dayLabel: formatShortDeDate(nominalDate),
        isQuarterly: false,
        isInterval: true,
        intervalDays,
        occurrenceDateStr: isoDate,
        occurrenceIndex: idx,
        occurrenceCount: occurrences.length,
        shifted: !isSameCalendarDay(nominalDate, effectiveDate)
      };
    });
  }

  // 1. Check if bill specifies explicit quarterly or multi-month dates (e.g. "15.01.,15.04.,15.07.,15.10.")
  const multiDateMatches = Array.from((bill.dayLabel || '').matchAll(/(\d{1,2})\.(\d{1,2})\.?/g));
  if (multiDateMatches.length > 1) {
    const candidateYears = [y, y + 1, y - 1];
    let matchedDate = null;
    let matchedDayLabel = null;

    for (const match of multiDateMatches) {
      const d = Number.parseInt(match[1], 10);
      const mo = Number.parseInt(match[2], 10);
      for (const cy of candidateYears) {
        const candidate = new Date(cy, mo - 1, d, 0, 0, 0, 0);
        if (candidate >= start && candidate <= end) {
          matchedDate = candidate;
          matchedDayLabel = `${String(d).padStart(2, '0')}.${String(mo).padStart(2, '0')}.`;
          break;
        }
      }
      if (matchedDate) break;
    }

    if (!matchedDate) {
      // Not due in this cycle!
      return [];
    }

    const effectiveDate = shiftToNextBusinessDay(matchedDate);
    const defaultAmount = bill.quarterlyActual || bill.amount;
    const hasAmountOverride = Boolean(overrides && Object.prototype.hasOwnProperty.call(overrides, bill.id) && Number.isFinite(Number(overrides[bill.id])));
    const amount = hasAmountOverride ? Number(overrides[bill.id]) : defaultAmount;
    return [{
      key: bill.id,
      billId: bill.id,
      nominalDate: matchedDate,
      effectiveDate,
      amount,
      defaultAmount,
      hasAmountOverride,
      dayLabel: matchedDayLabel,
      isQuarterly: true,
      isInterval: false,
      shifted: !isSameCalendarDay(matchedDate, effectiveDate)
    }];
  }

  // 2. Regular monthly bill
  const billingDay = resolveBillingDay(bill.dayLabel);
  if (!billingDay) return [];
  const startDay = getCycleStartDay();
  let nominalDate;
  if (billingDay >= startDay) {
    const maxDay = new Date(y, m, 0).getDate();
    nominalDate = new Date(y, m - 1, Math.min(billingDay, maxDay), 0, 0, 0, 0);
  } else {
    const maxDayNext = new Date(y, m + 1, 0).getDate();
    nominalDate = new Date(y, m, Math.min(billingDay, maxDayNext), 0, 0, 0, 0);
  }
  const effectiveDate = shiftToNextBusinessDay(nominalDate);
  const defaultAmount = bill.amount;
  const hasAmountOverride = Boolean(overrides && Object.prototype.hasOwnProperty.call(overrides, bill.id) && Number.isFinite(Number(overrides[bill.id])));
  const amount = hasAmountOverride ? Number(overrides[bill.id]) : defaultAmount;
  return [{
    key: bill.id,
    billId: bill.id,
    nominalDate,
    effectiveDate,
    amount,
    defaultAmount,
    hasAmountOverride,
    dayLabel: bill.dayLabel,
    isQuarterly: false,
    isInterval: false,
    shifted: !isSameCalendarDay(nominalDate, effectiveDate)
  }];
}

function getBillScheduleInCycle(bill, monthKey) {
  const schedules = getBillSchedulesInCycle(bill, monthKey);
  return schedules.length > 0 ? schedules[0] : null;
}

function getBillDueDateInCycle(bill, monthKey) {
  const sched = getBillScheduleInCycle(bill, monthKey);
  return sched ? sched.effectiveDate : null;
}

/**
 * Determines whether a fixed bill (or a specific occurrence) is considered Paid ("Bezahlt?") in the given cycle.
 * Uses the Werktag-adjusted effectiveDate so weekend bills stay "Offen" until Monday.
 */
function isBillPaidInMonth(bill, monthKey, schedOverride = null) {
  const monthRec = ensureMonthRecord(monthKey);
  const sched = schedOverride || getBillScheduleInCycle(bill, monthKey);
  const overrideKey = sched ? sched.key : bill.id;
  if (Object.prototype.hasOwnProperty.call(monthRec.paidOverrides, overrideKey)) {
    return Boolean(monthRec.paidOverrides[overrideKey]);
  }
  const todayKey = getTodayMonthKey();
  if (monthKey < todayKey) return true;
  if (monthKey > todayKey) return false;

  if (!sched) return false;
  const now = new Date();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  return todayMidnight >= sched.effectiveDate;
}

/**
 * Determines if base salary is already received in the given 20.->20. cycle.
 * Since each cycle starts on payday (20.), salary is received from day 1 of the active cycle.
 */
function isSalaryReceivedInMonth(monthKey) {
  const monthRec = ensureMonthRecord(monthKey);
  if (monthRec.salaryReceivedOverride !== null && monthRec.salaryReceivedOverride !== undefined) {
    return Boolean(monthRec.salaryReceivedOverride);
  }
  const todayKey = getTodayMonthKey();
  if (monthKey <= todayKey) return true;
  return false;
}

function computeMonthMetrics(monthKey) {
  const monthRec = ensureMonthRecord(monthKey);

  // Only include fixed bills (and every occurrence of interval bills) scheduled in this cycle
  const activeBillsInCycle = [];
  for (const bill of state.fixedBills) {
    for (const sched of getBillSchedulesInCycle(bill, monthKey)) {
      activeBillsInCycle.push({ bill, sched });
    }
  }

  const fixedTotal = Math.round(activeBillsInCycle.reduce((acc, item) => acc + item.sched.amount, 0) * 100) / 100;
  const annualTotal = state.annualBills.reduce((acc, b) => acc + b.amount, 0);
  const annualMonthlyReserve = Math.round((annualTotal / 12) * 100) / 100;
  const fixedBaselineWithReserve = Math.round((fixedTotal + annualMonthlyReserve) * 100) / 100;

  let fixedPaidSoFar = 0;
  let fixedRestbetrag = 0;
  let paidCount = 0;

  for (const { bill, sched } of activeBillsInCycle) {
    const paid = isBillPaidInMonth(bill, monthKey, sched);
    if (paid) {
      fixedPaidSoFar += sched.amount;
      paidCount += 1;
    } else {
      fixedRestbetrag += sched.amount;
    }
  }
  fixedPaidSoFar = Math.round(fixedPaidSoFar * 100) / 100;
  fixedRestbetrag = Math.round(fixedRestbetrag * 100) / 100;

  const variableSpent = Math.round(monthRec.expenses.reduce((acc, e) => acc + e.amount, 0) * 100) / 100;
  const baseSalary = Number(state.settings.baseSalary) || 0;
  const monthlyBudget = Number.isFinite(Number(state.settings.monthlyBudget))
    ? Number(state.settings.monthlyBudget)
    : 500;
  const salaryReceived = isSalaryReceivedInMonth(monthKey);

  const extraIncomesReceived = monthRec.expectedIncomes
    .filter((inc) => inc.received)
    .reduce((acc, inc) => acc + inc.amount, 0);
  const extraIncomesPending = monthRec.expectedIncomes
    .filter((inc) => !inc.received)
    .reduce((acc, inc) => acc + inc.amount, 0);

  // 3-Konten-Modell:
  // 1) Gehaltskonto: Fixkosten + Jahres-Rücklage (÷12)
  //    -> muss jetzt noch draufbleiben: fixedRestbetrag + annualMonthlyReserve
  // 2) Ausgabenkonto: festes Monatsbudget (monthlyBudget)
  //    -> noch frei: monthlyBudget - variableSpent
  // 3) Scalable: kompletter Überschuss (Einnahmen - Fixkosten inkl. Rücklage - Monatsbudget)
  const totalMonthlyIncome = Math.round((baseSalary + extraIncomesReceived) * 100) / 100;
  const salaryAccountRemaining = Math.round((fixedRestbetrag + annualMonthlyReserve) * 100) / 100;
  const budgetRemaining = Math.round((monthlyBudget - variableSpent) * 100) / 100;
  const scalableTransfer = Math.round((totalMonthlyIncome - fixedBaselineWithReserve - monthlyBudget) * 100) / 100;

  const freeBudgetTotal = monthlyBudget;
  const safeToSpend = budgetRemaining;
  const totalUsedThisMonth = Math.round((fixedPaidSoFar + variableSpent) * 100) / 100;
  const pendingIncomeTotal = (salaryReceived ? 0 : baseSalary) + extraIncomesPending;

  return {
    fixedTotal,
    annualTotal,
    annualMonthlyReserve,
    fixedBaselineWithReserve,
    fixedPaidSoFar,
    fixedRestbetrag,
    salaryAccountRemaining,
    monthlyBudget,
    budgetRemaining,
    scalableTransfer,
    paidCount,
    activeBillsCount: activeBillsInCycle.length,
    variableSpent,
    baseSalary,
    salaryReceived,
    extraIncomesTotal: extraIncomesReceived,
    extraIncomesPending,
    pendingIncomeTotal,
    totalMonthlyIncome,
    freeBudgetTotal,
    safeToSpend,
    totalUsedThisMonth
  };
}

function showToast(message) {
  const banner = document.getElementById('toastBanner');
  if (!banner) return;
  banner.textContent = message;
  banner.hidden = false;
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    banner.hidden = true;
  }, 3800);
}

function renderApp() {
  const monthRec = ensureMonthRecord(activeMonthKey);
  const m = computeMonthMetrics(activeMonthKey);
  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  // Month label
  setTxt('currentMonthLabel', formatMonthLabel(activeMonthKey));

  // 3-Konten-Übersicht oben
  const openBillsCount = m.activeBillsCount - m.paidCount;
  setTxt('accSalaryRemaining', formatEUR(m.salaryAccountRemaining));
  setTxt(
    'accSalaryMeta',
    `Gesamt ${formatEUR(m.fixedBaselineWithReserve)}, ${m.paidCount} von ${m.activeBillsCount} bezahlt`
  );

  const budgetValEl = document.getElementById('accBudgetRemaining');
  if (budgetValEl) {
    budgetValEl.textContent = formatEUR(m.budgetRemaining);
    budgetValEl.classList.toggle('positive', m.budgetRemaining >= 0);
    budgetValEl.classList.toggle('negative', m.budgetRemaining < 0);
  }
  setTxt('accBudgetMeta', `von ${formatEUR(m.monthlyBudget)} Monatsbudget`);

  const scalableValEl = document.getElementById('accScalableTransfer');
  if (scalableValEl) {
    scalableValEl.textContent = formatEUR(m.scalableTransfer);
    scalableValEl.classList.toggle('negative', m.scalableTransfer < 0);
  }
  setTxt(
    'accScalableMeta',
    `${formatEUR(m.totalMonthlyIncome)} − ${formatEUR(m.fixedBaselineWithReserve)} − ${formatEUR(m.monthlyBudget)}`
  );

  // Proportional paycheck allocation bar
  const allocFixed = Math.max(0, m.fixedBaselineWithReserve);
  const allocBudget = Math.max(0, m.monthlyBudget);
  const allocScalable = Math.max(0, m.scalableTransfer);
  const allocTotal = Math.max(allocFixed + allocBudget + allocScalable, m.totalMonthlyIncome || 0);
  const setWidth = (id, part) => {
    const el = document.getElementById(id);
    if (!el) return;
    const pct = allocTotal > 0 ? (part / allocTotal) * 100 : 0;
    el.style.inlineSize = `${pct.toFixed(2)}%`;
  };
  setWidth('allocFixedSeg', allocFixed);
  setWidth('allocBudgetSeg', allocBudget);
  setWidth('allocScalableSeg', allocScalable);

  // Sidebar & Mobile Bottom Nav counts
  document.querySelectorAll('[data-fixed-open-count]').forEach((el) => {
    el.textContent = openBillsCount > 0 ? String(openBillsCount) : '';
    el.hidden = openBillsCount <= 0;
  });
  document.querySelectorAll('[data-variable-count]').forEach((el) => {
    el.textContent = monthRec.expenses.length > 0 ? String(monthRec.expenses.length) : '';
    el.hidden = monthRec.expenses.length <= 0;
  });

  // Hinweiszeile für fällige Jahreszahlungen im aktiven Zyklus
  const { start: cycStart, end: cycEnd } = getCycleBounds(activeMonthKey);
  const startMonthNum = cycStart.getMonth() + 1;
  const endMonthNum = cycEnd.getMonth() + 1;
  const dueNotices = [];
  for (const ann of state.annualBills) {
    if (ann.month === startMonthNum || ann.month === endMonthNum) {
      dueNotices.push(`${ann.name} (${formatEUR(ann.amount)}, ${ann.dateLabel})`);
    }
  }
  const bannerEl = document.getElementById('specialDebitBanner');
  if (bannerEl) {
    if (dueNotices.length > 0) {
      bannerEl.hidden = false;
      setTxt('specialDebitText', `Fällige Jahreszahlung aus Rücklage in diesem Zyklus: ${dueNotices.join(', ')}`);
    } else {
      bannerEl.hidden = true;
    }
  }

  const wdFmt = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });

  // TAB 1: Fixkosten-Tabelle (flach, ruhig, chronologisch nach 20. -> 20. Zyklus)
  const fixedListEl = document.getElementById('fixedBillsList');
  const activeFixed = [];
  for (const bill of state.fixedBills) {
    for (const sched of getBillSchedulesInCycle(bill, activeMonthKey)) {
      activeFixed.push({ bill, sched });
    }
  }
  activeFixed.sort((a, b) => a.sched.nominalDate.getTime() - b.sched.nominalDate.getTime());

  if (fixedListEl) {
    fixedListEl.innerHTML = '';
    if (activeFixed.length === 0) {
      const emptyLi = document.createElement('li');
      emptyLi.className = 'empty-row';
      emptyLi.textContent = 'Keine Fixkosten in diesem Zyklus.';
      fixedListEl.appendChild(emptyLi);
    } else {
      for (const { bill, sched } of activeFixed) {
        const paid = isBillPaidInMonth(bill, activeMonthKey, sched);
        const hasManualOverride = Object.prototype.hasOwnProperty.call(monthRec.paidOverrides, sched.key);
        const dayText = sched.shifted
          ? `${sched.dayLabel || '—'} → ${wdFmt.format(sched.effectiveDate)}`
          : (sched.dayLabel || '—');
        const notes = [];
        if (sched.isOnce) notes.push('einmalig');
        if (sched.isQuarterly) notes.push('Quartal');
        if (sched.isInterval) notes.push(`alle ${sched.intervalDays} Tg`);
        if (sched.hasAmountOverride) notes.push('angepasst');
        const nameExtra = notes.length > 0
          ? ` <span class="row-sub-inline" title="Standard: ${formatEUR(sched.defaultAmount)}">(${notes.join(', ')})</span>`
          : '';
        const overrideMark = hasManualOverride ? ' *' : '';

        const li = document.createElement('li');
        li.className = `sheet-row row-editable${paid ? ' row-paid' : ''}`;
        li.setAttribute('data-edit-type', 'fixed');
        li.setAttribute('data-edit-id', bill.id);
        li.setAttribute('data-edit-sched-key', sched.key);
        const chkId = `chk-bill-${sched.key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
        const ariaDay = sched.isInterval ? ` am ${sched.dayLabel}` : '';
        li.innerHTML = `
          <span class="col-check">
            <input type="checkbox" class="row-checkbox" id="${chkId}" data-toggle-bill="${escapeHtml(sched.key)}" ${paid ? 'checked' : ''} aria-label="${escapeHtml(bill.name)}${ariaDay} bezahlt">
          </span>
          <span class="col-name" title="${escapeHtml(bill.name)} — Tippen zum Bearbeiten">${escapeHtml(bill.name)}${nameExtra}${overrideMark}</span>
          <span class="col-day">${escapeHtml(dayText)}</span>
          <span class="col-amount">${formatEUR(sched.amount)}</span>
          <span class="col-action">
            <button type="button" class="row-delete-btn" data-del-fixed="${escapeHtml(bill.id)}" aria-label="${escapeHtml(bill.name)} löschen">&times;</button>
          </span>
        `;
        fixedListEl.appendChild(li);
      }
    }
  }

  // Jahres-Rücklage & Einzelposten
  setTxt('annualCountHint', `(${state.annualBills.length} Posten)`);
  setTxt('annualTotalCell', formatEUR(m.annualTotal));
  setTxt('annualMonthlyReserveCell', formatEUR(m.annualMonthlyReserve));

  const annualListEl = document.getElementById('annualBillsList');
  const sortedAnnualBills = [...state.annualBills].sort((a, b) => (a.month || 99) - (b.month || 99));
  if (annualListEl) {
    annualListEl.innerHTML = '';
    for (const ann of sortedAnnualBills) {
      const monthlyPart = ann.amount / 12;
      const li = document.createElement('li');
      li.className = 'sheet-row expense-row row-editable';
      li.setAttribute('data-edit-type', 'annual');
      li.setAttribute('data-edit-id', ann.id);
      li.innerHTML = `
        <span class="col-name" title="Tippen zum Bearbeiten">${escapeHtml(ann.name)} <span class="row-sub-inline">(${formatEUR(monthlyPart)}/Mo)</span></span>
        <span class="col-day">${escapeHtml(ann.dateLabel || '—')}</span>
        <span class="col-amount">${formatEUR(ann.amount)}</span>
        <span class="col-action">
          <button type="button" class="row-delete-btn" data-del-annual="${escapeHtml(ann.id)}" aria-label="${escapeHtml(ann.name)} löschen">&times;</button>
        </span>
      `;
      annualListEl.appendChild(li);
    }
  }

  // Summenzeile unten
  setTxt('fixedTotalWithReserveCell', formatEUR(m.fixedBaselineWithReserve));
  setTxt('fixedPaidAmountCell', formatEUR(m.fixedPaidSoFar));
  setTxt('fixedStayOnAccountCell', formatEUR(m.salaryAccountRemaining));

  // TAB 2: Ausgabenkonto (Variable Ausgaben)
  setTxt('budgetSpentSummary', `${formatEUR(m.variableSpent)} von ${formatEUR(m.monthlyBudget)} ausgegeben`);
  const expListEl = document.getElementById('variableExpenseList');
  if (expListEl) {
    expListEl.innerHTML = '';
    if (monthRec.expenses.length === 0) {
      const emptyLi = document.createElement('li');
      emptyLi.className = 'empty-row';
      emptyLi.textContent = 'Noch keine Ausgaben in diesem Zyklus. Zahlungen per Apple Pay oder Eingabe oben erscheinen hier.';
      expListEl.appendChild(emptyLi);
    } else {
      const sorted = [...monthRec.expenses].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      for (const item of sorted) {
        const li = document.createElement('li');
        li.className = 'sheet-row expense-row row-editable';
        li.setAttribute('data-edit-type', 'expense');
        li.setAttribute('data-edit-id', item.id);
        const srcHint = item.source && item.source !== 'Manuell'
          ? ` <span class="row-sub-inline">(${escapeHtml(item.source)})</span>`
          : '';
        li.innerHTML = `
          <span class="col-name" title="Tippen zum Bearbeiten">${escapeHtml(item.note || 'Ausgabe')}${srcHint}</span>
          <span class="col-day">${escapeHtml(item.dateLabel || '')}</span>
          <span class="col-amount">&minus;${formatEUR(item.amount)}</span>
          <span class="col-action">
            <button type="button" class="row-delete-btn" data-del-expense="${escapeHtml(item.id)}" aria-label="Eintrag löschen">&times;</button>
          </span>
        `;
        expListEl.appendChild(li);
      }
    }
  }

  // Einnahmen im Zyklus (Gehalt + eventuelle Einmaleinnahmen)
  const incListEl = document.getElementById('incomeList');
  if (incListEl) {
    incListEl.innerHTML = '';
    const [cycY, cycM] = activeMonthKey.split('-').map(Number);
    const salSched = getEffectiveSalaryDate(cycY, cycM);
    const salDayText = salSched.shifted
      ? `${state.settings.salaryDay}. → ${wdFmt.format(salSched.effective)}`
      : `${state.settings.salaryDay}.`;

    const salLi = document.createElement('li');
    salLi.className = 'sheet-row row-editable';
    salLi.setAttribute('data-edit-type', 'salary');
    salLi.innerHTML = `
      <span class="col-check">
        <input type="checkbox" class="row-checkbox" id="toggleSalaryReceivedChk" ${m.salaryReceived ? 'checked' : ''} aria-label="Gehalt erhalten">
      </span>
      <span class="col-name">Monatliches Gehalt</span>
      <span class="col-day">${escapeHtml(salDayText)}</span>
      <span class="col-amount col-amount-positive">+${formatEUR(m.baseSalary)}</span>
      <span class="col-action">
        <button type="button" class="row-delete-btn" id="editSalaryInlineBtn" aria-label="Gehalt ändern">&#9998;</button>
      </span>
    `;
    incListEl.appendChild(salLi);

    for (const inc of monthRec.expectedIncomes) {
      const li = document.createElement('li');
      li.className = 'sheet-row row-editable';
      li.setAttribute('data-edit-type', 'income');
      li.setAttribute('data-edit-id', inc.id);
      const incId = `chk-inc-${inc.id}`;
      li.innerHTML = `
        <span class="col-check">
          <input type="checkbox" class="row-checkbox" id="${incId}" data-toggle-income="${escapeHtml(inc.id)}" ${inc.received ? 'checked' : ''}>
        </span>
        <span class="col-name">${escapeHtml(inc.title)} <span class="row-sub-inline">${inc.received ? '' : '(offen)'}</span></span>
        <span class="col-day">${escapeHtml(inc.dateLabel || '')}</span>
        <span class="col-amount col-amount-positive">+${formatEUR(inc.amount)}</span>
        <span class="col-action">
          <button type="button" class="row-delete-btn" data-del-income="${escapeHtml(inc.id)}" aria-label="Einnahme löschen">&times;</button>
        </span>
      `;
      incListEl.appendChild(li);
    }
  }

  updateShortcutGuideUrls();
  renderPlanView();
}

function getShortcutPostEndpointUrl(gistIdOverride) {
  const gId = (gistIdOverride || syncConfig.gistId || DEFAULT_GIST_ID).trim();
  return `https://api.github.com/gists/${encodeURIComponent(gId)}/comments`;
}

function updateShortcutGuideUrls(gistIdOverride) {
  const postUrlEl = document.getElementById('shortcutPostUrlTemplate');
  if (postUrlEl) {
    postUrlEl.textContent = getShortcutPostEndpointUrl(gistIdOverride);
  }
  const baseUrl = window.location.origin + window.location.pathname;
  const tplEl = document.getElementById('shortcutUrlTemplate');
  if (tplEl) {
    tplEl.textContent = `${baseUrl}?add=[Betrag]&merchant=[Name/Händler]`;
  }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function addVariableExpense(amount, note, source = 'Manuell') {
  const num = parseFlexibleAmount(amount);
  if (!Number.isFinite(num) || num <= 0) {
    showToast('Bitte einen gültigen Betrag eingeben.');
    return false;
  }
  const monthRec = ensureMonthRecord(activeMonthKey);
  const now = new Date();
  const dateLabel = new Intl.DateTimeFormat('de-DE', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(now);

  monthRec.expenses.push({
    id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    amount: num,
    note: (note || '').trim() || (source === 'Apple Pay' ? 'Apple Pay Zahlung' : 'Ausgabe'),
    source,
    dateLabel,
    createdAt: Date.now()
  });

  saveState(true);
  return true;
}

/**
 * Checks URL query parameters for Apple Pay Shortcut auto-entries or Gist magic setup links
 */
async function handleIncomingUrlParams() {
  const url = new URL(window.location.href);
  const params = url.searchParams;
  const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));

  // 1. Check Magic Sync Setup Link (?gistId=...#gistToken=...)
  const incomingGistId = params.get('gistId') || hashParams.get('gistId');
  const incomingToken = hashParams.get('gistToken') || params.get('gistToken');
  if (incomingGistId && incomingToken) {
    syncConfig = { gistId: incomingGistId.trim(), gistToken: incomingToken.trim() };
    localStorage.setItem(getSyncConfigKey(), JSON.stringify(syncConfig));
    url.searchParams.delete('gistId');
    url.searchParams.delete('gistToken');
    url.hash = '';
    window.history.replaceState({}, document.title, url.pathname + url.search);
    showToast('☁️ Cloud-Sync verbunden! Synchronisiere…');
    await pullFromGist({ silent: false });
  }

  // 2. Check Apple Pay / Quick Add URL parameters (?add=12,50&merchant=Rewe)
  const rawAdd = params.get('add') || params.get('amount') || params.get('betrag');
  if (rawAdd) {
    const merchant = params.get('merchant') || params.get('note') || params.get('haendler') || 'Apple Pay';
    const amount = parseFlexibleAmount(rawAdd);
    url.searchParams.delete('add');
    url.searchParams.delete('amount');
    url.searchParams.delete('betrag');
    url.searchParams.delete('merchant');
    url.searchParams.delete('note');
    url.searchParams.delete('haendler');
    window.history.replaceState({}, document.title, url.pathname + (url.search ? url.search : ''));

    if (Number.isFinite(amount) && amount > 0) {
      if (syncConfig.gistId && syncConfig.gistToken) {
        await pullFromGist({ silent: true });
      }
      activeMonthKey = getTodayMonthKey();
      addVariableExpense(amount, merchant, 'Apple Pay');
      showToast(`✓ Apple Pay gebucht: ${formatEUR(amount)} (${merchant})`);
    }
  }
}

/**
 * Merges local and remote states without losing expenses/incomes added on either device
 */
function mergeStates(localState, remoteState) {
  if (!remoteState) return localState;
  const localTs = Number(localState?.updatedAt) || 0;
  const remoteTs = Number(remoteState?.updatedAt) || 0;
  const newer = remoteTs >= localTs ? remoteState : localState;
  const older = remoteTs >= localTs ? localState : remoteState;

  const deletedSet = new Set([
    ...(Array.isArray(localState?.deletedIds) ? localState.deletedIds : []),
    ...(Array.isArray(remoteState?.deletedIds) ? remoteState.deletedIds : [])
  ]);

  const mergedMonths = {};
  const allMonthKeys = new Set([
    ...Object.keys(localState?.months || {}),
    ...Object.keys(remoteState?.months || {})
  ]);

  for (const mk of allMonthKeys) {
    const mOlder = (older?.months && older.months[mk]) || {};
    const mNewer = (newer?.months && newer.months[mk]) || {};

    // Union of expenses by id, excluding deletedIds
    const expMap = new Map();
    for (const e of [...(mOlder.expenses || []), ...(mNewer.expenses || [])]) {
      if (e && e.id && !deletedSet.has(e.id)) {
        expMap.set(e.id, e);
      }
    }

    // Union of expectedIncomes by id, excluding deletedIds
    const incMap = new Map();
    for (const inc of [...(mOlder.expectedIncomes || []), ...(mNewer.expectedIncomes || [])]) {
      if (inc && inc.id && !deletedSet.has(inc.id)) {
        incMap.set(inc.id, inc);
      }
    }

    mergedMonths[mk] = {
      expenses: Array.from(expMap.values()).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)),
      expectedIncomes: Array.from(incMap.values()),
      paidOverrides: { ...(mOlder.paidOverrides || {}), ...(mNewer.paidOverrides || {}) },
      amountOverrides: { ...(mOlder.amountOverrides || {}), ...(mNewer.amountOverrides || {}) },
      salaryReceivedOverride:
        mNewer.salaryReceivedOverride !== null && mNewer.salaryReceivedOverride !== undefined
          ? mNewer.salaryReceivedOverride
          : (mOlder.salaryReceivedOverride ?? null)
    };
  }

  return normalizeExpectedIncomesAcrossCycles({
    ...createInitialState(),
    ...newer,
    updatedAt: Math.max(localTs, remoteTs),
    deletedIds: Array.from(deletedSet).slice(-500),
    settings: {
      ...createInitialState().settings,
      ...(older?.settings || {}),
      ...(newer?.settings || {})
    },
    fixedBills: (Array.isArray(newer?.fixedBills) ? newer.fixedBills : DEFAULT_FIXED_BILLS).filter(
      (b) => !deletedSet.has(b.id)
    ),
    annualBills: (Array.isArray(newer?.annualBills) ? newer.annualBills : DEFAULT_ANNUAL_BILLS).filter(
      (b) => !deletedSet.has(b.id)
    ),
    months: mergedMonths,
    plan: (() => {
      const mergedPlan = normalizePlan(newer?.plan || older?.plan);
      mergedPlan.items = mergedPlan.items.filter((it) => !deletedSet.has(it.id));
      return mergedPlan;
    })()
  });
}

/**
 * GitHub Gist Cloud Sync (100% Free & Automatic across iPhone & Mac)
 */
let isSyncing = false;
let pendingPush = false;

function updateSyncIndicator(status, text) {
  document.querySelectorAll('.sync-dot').forEach((dot) => {
    dot.className = 'sync-dot';
    if (status) dot.classList.add(status);
  });
  document.querySelectorAll('.sync-label').forEach((label) => {
    label.textContent = text;
  });
}

function hasExpenseIdInState(stateObj, expId) {
  if (!stateObj || !expId) return false;
  if (Array.isArray(stateObj.deletedIds) && stateObj.deletedIds.includes(expId)) {
    return true;
  }
  const months = stateObj.months || {};
  for (const monthRec of Object.values(months)) {
    if (monthRec && Array.isArray(monthRec.expenses)) {
      if (monthRec.expenses.some((e) => e && e.id === expId)) {
        return true;
      }
    }
  }
  return false;
}

async function fetchGistInboxComments() {
  if (!syncConfig.gistId || !syncConfig.gistToken) return [];
  try {
    const url = `https://api.github.com/gists/${encodeURIComponent(syncConfig.gistId)}/comments?per_page=100&t=${Date.now()}`;
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${syncConfig.gistToken}`
      }
    });
    if (!res.ok) return [];
    const list = await res.json();
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function applyInboxCommentsToState(comments) {
  const newlyAdded = [];
  const commentIdsToDelete = [];
  if (!Array.isArray(comments) || comments.length === 0) {
    return { newlyAdded, commentIdsToDelete };
  }

  for (const comment of comments) {
    if (!comment || !comment.id) continue;
    const parsed = parseShortcutExpensePayload(comment.body);
    if (!parsed) continue;

    const expId = `gist-inbox-${comment.id}`;
    if (hasExpenseIdInState(state, expId)) {
      // Already imported (or deleted by user) -> safe to remove from Gist inbox
      commentIdsToDelete.push(comment.id);
      continue;
    }

    let txDate = null;
    if (parsed.rawDate) {
      txDate = parseGermanOrIsoDate(parsed.rawDate) || new Date(parsed.rawDate);
      if (Number.isNaN(txDate.getTime())) txDate = null;
    }
    if (!txDate) {
      txDate = comment.created_at ? new Date(comment.created_at) : new Date();
      if (Number.isNaN(txDate.getTime())) txDate = new Date();
    }

    const cycleKey = getCycleKeyForTimestamp(txDate);
    const monthRec = ensureMonthRecord(cycleKey);
    const dateLabel = new Intl.DateTimeFormat('de-DE', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    }).format(txDate);

    const entry = {
      id: expId,
      amount: parsed.amount,
      note: parsed.note,
      source: parsed.source || 'Apple Pay',
      dateLabel,
      createdAt: txDate.getTime()
    };

    monthRec.expenses.push(entry);
    monthRec.expenses.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    newlyAdded.push(entry);
    commentIdsToDelete.push(comment.id);
  }

  if (newlyAdded.length > 0) {
    state.updatedAt = Date.now();
    localStorage.setItem(getStorageKey(), JSON.stringify(state));
    renderApp();
  }

  return { newlyAdded, commentIdsToDelete };
}

async function deleteGistInboxComments(commentIds) {
  if (!syncConfig.gistId || !syncConfig.gistToken || !Array.isArray(commentIds) || commentIds.length === 0) {
    return;
  }
  await Promise.allSettled(
    commentIds.map((commentId) =>
      fetch(
        `https://api.github.com/gists/${encodeURIComponent(syncConfig.gistId)}/comments/${encodeURIComponent(commentId)}`,
        {
          method: 'DELETE',
          cache: 'no-store',
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${syncConfig.gistToken}`
          }
        }
      )
    )
  );
}

async function patchGistState() {
  const dailyNotif = buildDailyNotificationPayload();
  const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(syncConfig.gistId)}`, {
    method: 'PATCH',
    cache: 'no-store',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${syncConfig.gistToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      description: 'Finanzplan Budget & Ausgaben Sync (iPhone & Mac)',
      files: {
        'finanzplan_state.json': {
          content: JSON.stringify(state, null, 2)
        },
        'finanzplan_heute.txt': {
          content: `${dailyNotif.title}\n${dailyNotif.body}`
        }
      }
    })
  });
  return res.ok;
}

function notifyImportedInboxExpenses(newlyAdded) {
  if (!Array.isArray(newlyAdded) || newlyAdded.length === 0) return;
  if (newlyAdded.length === 1) {
    const exp = newlyAdded[0];
    showToast(`✓ ${exp.source} gebucht: ${formatEUR(exp.amount)} (${exp.note})`);
  } else {
    const total = newlyAdded.reduce((sum, e) => sum + e.amount, 0);
    showToast(`✓ ${newlyAdded.length} Buchungen synchronisiert (${formatEUR(total)})`);
  }
}

async function pullFromGist({ silent = false } = {}) {
  if (!syncConfig.gistId || !syncConfig.gistToken) {
    updateSyncIndicator('', 'Lokal');
    return;
  }
  if (isSyncing) return;
  isSyncing = true;
  if (!silent) updateSyncIndicator('syncing', 'Sync…');

  try {
    // Bypass browser HTTP cache with cache: 'no-store' and timestamp query param
    const url = `https://api.github.com/gists/${encodeURIComponent(syncConfig.gistId)}?t=${Date.now()}`;
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${syncConfig.gistToken}`
      }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const file = data.files && data.files['finanzplan_state.json'];
    let remoteStateJson = '';
    if (file && file.content) {
      const remoteState = JSON.parse(file.content);
      remoteStateJson = JSON.stringify(remoteState);
      const beforeJson = JSON.stringify(state);
      const merged = mergeStates(state, remoteState);
      const afterJson = JSON.stringify(merged);

      if (beforeJson !== afterJson) {
        state = merged;
        localStorage.setItem(getStorageKey(), JSON.stringify(state));
        renderApp();
      }
    }

    // Import any background POST Shortcut expenses from the Gist comments inbox
    let inboxResult = { newlyAdded: [], commentIdsToDelete: [] };
    if (Number(data.comments) > 0) {
      const comments = await fetchGistInboxComments();
      inboxResult = applyInboxCommentsToState(comments);
    }

    const needsPush =
      inboxResult.newlyAdded.length > 0 ||
      (remoteStateJson && remoteStateJson !== JSON.stringify(state) && (state.updatedAt || 0) > 0);

    if (needsPush) {
      const pushedOk = await patchGistState();
      if (!pushedOk) throw new Error('PATCH failed');
      if (inboxResult.commentIdsToDelete.length > 0) {
        await deleteGistInboxComments(inboxResult.commentIdsToDelete);
      }
    } else if (inboxResult.commentIdsToDelete.length > 0) {
      // Comments were already merged into remoteState by another device
      await deleteGistInboxComments(inboxResult.commentIdsToDelete);
    }

    notifyImportedInboxExpenses(inboxResult.newlyAdded);
    updateSyncIndicator('synced', 'Synchron');
  } catch {
    updateSyncIndicator('error', 'Offline');
  } finally {
    isSyncing = false;
    if (pendingPush) {
      pendingPush = false;
      pushToGist();
    }
  }
}

async function pushToGist() {
  if (!syncConfig.gistId || !syncConfig.gistToken) return;
  if (isSyncing) {
    pendingPush = true;
    return;
  }
  isSyncing = true;
  updateSyncIndicator('syncing', 'Speichere…');

  try {
    // First pull latest to merge safely before patching
    const getUrl = `https://api.github.com/gists/${encodeURIComponent(syncConfig.gistId)}?t=${Date.now()}`;
    const getRes = await fetch(getUrl, {
      cache: 'no-store',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${syncConfig.gistToken}`
      }
    });
    let inboxResult = { newlyAdded: [], commentIdsToDelete: [] };
    if (getRes.ok) {
      const getData = await getRes.json();
      const file = getData.files && getData.files['finanzplan_state.json'];
      if (file && file.content) {
        const remoteState = JSON.parse(file.content);
        state = mergeStates(state, remoteState);
        localStorage.setItem(getStorageKey(), JSON.stringify(state));
        renderApp();
      }
      if (Number(getData.comments) > 0) {
        const comments = await fetchGistInboxComments();
        inboxResult = applyInboxCommentsToState(comments);
      }
    }

    const pushedOk = await patchGistState();
    if (!pushedOk) throw new Error('PATCH failed');

    if (inboxResult.commentIdsToDelete.length > 0) {
      await deleteGistInboxComments(inboxResult.commentIdsToDelete);
    }

    notifyImportedInboxExpenses(inboxResult.newlyAdded);
    updateSyncIndicator('synced', 'Synchron');
  } catch {
    updateSyncIndicator('error', 'Offline');
  } finally {
    isSyncing = false;
    if (pendingPush) {
      pendingPush = false;
      pushToGist();
    }
  }
}

function startAutoSyncLoop() {
  // Poll every 4 seconds while visible so open Mac & iPhone screens update live without reload
  setInterval(() => {
    if (document.visibilityState === 'visible' && syncConfig.gistId && syncConfig.gistToken) {
      pullFromGist({ silent: true });
    }
  }, 4000);

  // Sync immediately when switching back to the app on iPhone or focusing the window on Mac
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && syncConfig.gistId && syncConfig.gistToken) {
      pullFromGist({ silent: true });
    }
  });
  window.addEventListener('focus', () => {
    if (syncConfig.gistId && syncConfig.gistToken) {
      pullFromGist({ silent: true });
    }
  });
  window.addEventListener('pageshow', () => {
    if (syncConfig.gistId && syncConfig.gistToken) {
      pullFromGist({ silent: true });
    }
  });
  window.addEventListener('online', () => {
    if (syncConfig.gistId && syncConfig.gistToken) {
      pullFromGist({ silent: false });
    }
  });
}

/**
 * Dialog Light-Dismiss Fallback & ReturnValue Reset per modern-web-guidance `dialog` & `light-dismiss-a-dialog`
 */
function setupModernDialogs() {
  const dialogs = document.querySelectorAll('dialog');
  for (const dialog of dialogs) {
    dialog.addEventListener('close', () => {
      dialog.returnValue = '';
    });
  }

  // Fallback for browsers without native <dialog closedby="any"> support (e.g. Safari)
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e, dialog);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e, dialog)) {
          dialog.close();
        }
      });
    }
  }
}

function switchToView(viewId) {
  // Hide all views
  document.querySelectorAll('.spa-view').forEach((view) => {
    view.classList.add('inactive');
    view.setAttribute('aria-hidden', 'true');
    view.setAttribute('inert', 'inert');
  });

  // Show the target view
  const activeView = document.getElementById(viewId);
  if (activeView) {
    activeView.classList.remove('inactive');
    activeView.setAttribute('aria-hidden', 'false');
    activeView.removeAttribute('inert');
    // Move focus to the new view to ensure a logical tab-order
    activeView.focus();
  }

  // Update page title & all nav items (desktop sidebar + mobile bottom bar)
  const pageTitleEl = document.getElementById('activePageTitle');
  if (pageTitleEl) {
    if (viewId === 'view-budget') pageTitleEl.textContent = 'Ausgabenkonto';
    else if (viewId === 'view-plan') pageTitleEl.textContent = 'Prognose';
    else pageTitleEl.textContent = 'Gehaltskonto';
  }
  if (viewId === 'view-plan') {
    renderPlanView();
  }
  document.querySelectorAll('[data-target-view]').forEach((btn) => {
    const isActive = btn.getAttribute('data-target-view') === viewId;
    btn.classList.toggle('active', isActive);
    if (isActive) {
      btn.setAttribute('aria-current', 'page');
    } else {
      btn.removeAttribute('aria-current');
    }
  });
}

function bindEvents() {
  // Month navigation
  document.getElementById('prevMonthBtn').addEventListener('click', () => {
    activeMonthKey = shiftMonthKey(activeMonthKey, -1);
    renderApp();
  });
  document.getElementById('nextMonthBtn').addEventListener('click', () => {
    activeMonthKey = shiftMonthKey(activeMonthKey, 1);
    renderApp();
  });

  // Quick-add expense form
  document.getElementById('quickExpenseForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const amountIn = document.getElementById('quickAmountInput');
    const noteIn = document.getElementById('quickNoteInput');
    if (addVariableExpense(amountIn.value, noteIn.value, 'Manuell')) {
      showToast(`✓ Ausgabe gebucht: ${formatEUR(parseFlexibleAmount(amountIn.value))}`);
      amountIn.value = '';
      noteIn.value = '';
    }
  });

  // Delegated clicks for lists and tables
  document.body.addEventListener('click', (e) => {
    if (e.target.closest('[data-open-tools]')) {
      document.getElementById('toolsDialog')?.showModal();
      return;
    }

    if (e.target.closest('[data-open-sync]')) {
      openSyncModal();
      return;
    }

    const tabBtn = e.target.closest('[data-target-view]');
    if (tabBtn) {
      switchToView(tabBtn.getAttribute('data-target-view'));
      return;
    }

    const jumpCard = e.target.closest('[data-jump-view]');
    if (jumpCard) {
      switchToView(jumpCard.getAttribute('data-jump-view'));
      return;
    }

    const delExpBtn = e.target.closest('[data-del-expense]');
    if (delExpBtn) {
      const id = delExpBtn.getAttribute('data-del-expense');
      const monthRec = ensureMonthRecord(activeMonthKey);
      monthRec.expenses = monthRec.expenses.filter((x) => x.id !== id);
      if (!Array.isArray(state.deletedIds)) state.deletedIds = [];
      state.deletedIds.push(id);
      saveState(true);
      return;
    }

    const delIncBtn = e.target.closest('[data-del-income]');
    if (delIncBtn) {
      const id = delIncBtn.getAttribute('data-del-income');
      const monthRec = ensureMonthRecord(activeMonthKey);
      monthRec.expectedIncomes = monthRec.expectedIncomes.filter((x) => x.id !== id);
      if (!Array.isArray(state.deletedIds)) state.deletedIds = [];
      state.deletedIds.push(id);
      saveState(true);
      return;
    }

    const delFixedBtn = e.target.closest('[data-del-fixed]');
    if (delFixedBtn) {
      const id = delFixedBtn.getAttribute('data-del-fixed');
      state.fixedBills = state.fixedBills.filter((x) => x.id !== id);
      if (!Array.isArray(state.deletedIds)) state.deletedIds = [];
      state.deletedIds.push(id);
      saveState(true);
      return;
    }

    const delAnnualBtn = e.target.closest('[data-del-annual]');
    if (delAnnualBtn) {
      const id = delAnnualBtn.getAttribute('data-del-annual');
      state.annualBills = state.annualBills.filter((x) => x.id !== id);
      if (!Array.isArray(state.deletedIds)) state.deletedIds = [];
      state.deletedIds.push(id);
      saveState(true);
      return;
    }

    if (e.target.closest('#editSalaryInlineBtn')) {
      openIncomeDialog();
      return;
    }

    const editRow = e.target.closest('[data-edit-type]');
    if (editRow && !e.target.closest('input, button, a')) {
      const editType = editRow.getAttribute('data-edit-type');
      const editId = editRow.getAttribute('data-edit-id');
      const editSchedKey = editRow.getAttribute('data-edit-sched-key') || '';
      if (editType === 'salary') {
        openIncomeDialog();
      } else if (editType && editId) {
        openEditEntryDialog(editType, editId, editSchedKey);
      }
    }
  });

  // Delegated checkbox changes
  document.body.addEventListener('change', (e) => {
    const billChk = e.target.closest('[data-toggle-bill]');
    if (billChk) {
      const id = billChk.getAttribute('data-toggle-bill');
      const monthRec = ensureMonthRecord(activeMonthKey);
      monthRec.paidOverrides[id] = billChk.checked;
      saveState(true);
      return;
    }

    const incChk = e.target.closest('[data-toggle-income]');
    if (incChk) {
      const id = incChk.getAttribute('data-toggle-income');
      const monthRec = ensureMonthRecord(activeMonthKey);
      const target = monthRec.expectedIncomes.find((x) => x.id === id);
      if (target) {
        target.received = incChk.checked;
        saveState(true);
      }
      return;
    }

    if (e.target.id === 'toggleSalaryReceivedChk') {
      const monthRec = ensureMonthRecord(activeMonthKey);
      monthRec.salaryReceivedOverride = e.target.checked;
      saveState(true);
    }
  });

  // Reset manual overrides for current month
  document.getElementById('resetOverridesBtn').addEventListener('click', () => {
    const monthRec = ensureMonthRecord(activeMonthKey);
    monthRec.paidOverrides = {};
    monthRec.salaryReceivedOverride = null;
    saveState(true);
    showToast('↻ Status auf automatische Monatstag-Erkennung zurückgesetzt');
  });

  // Modal 0: Tools & Settings Menu Dialog
  const toolsDialog = document.getElementById('toolsDialog');
  document.getElementById('openToolsBtn')?.addEventListener('click', () => {
    toolsDialog?.showModal();
  });
  document.getElementById('closeToolsDialogBtn')?.addEventListener('click', () => {
    toolsDialog?.close();
  });

  document.getElementById('toolReconcileTile')?.addEventListener('click', () => {
    toolsDialog?.close();
    openReconcileModal();
  });
  document.getElementById('toolNotifyTile')?.addEventListener('click', () => {
    toolsDialog?.close();
    openNotifyModal();
  });
  document.getElementById('toolSyncTile')?.addEventListener('click', () => {
    toolsDialog?.close();
    openSyncModal();
  });
  document.getElementById('toolSalaryTile')?.addEventListener('click', () => {
    toolsDialog?.close();
    openIncomeDialog();
  });

  // Modal 1: Reconcile / Vacation Lump Sum (abgeglichen mit dem Ausgabenkonto)
  const reconcileDialog = document.getElementById('reconcileDialog');
  const openReconcileModal = () => {
    const m = computeMonthMetrics(activeMonthKey);
    document.getElementById('reconcilePreviewText').textContent =
      `Rechnerischer Rest auf deinem Ausgabenkonto (${formatEUR(m.monthlyBudget)} Budget − ${formatEUR(m.variableSpent)} gebucht): ${formatEUR(m.budgetRemaining)}`;
    document.getElementById('actualBankBalanceInput').value = '';
    document.getElementById('lumpSumAmountInput').value = '';
    reconcileDialog.showModal();
  };
  document.getElementById('openReconcileBtn')?.addEventListener('click', openReconcileModal);

  document.getElementById('applyBalanceReconcileBtn').addEventListener('click', () => {
    const actual = parseFlexibleAmount(document.getElementById('actualBankBalanceInput').value);
    if (!Number.isFinite(actual)) {
      showToast('Bitte den aktuellen Stand auf deinem Ausgabenkonto eingeben.');
      return;
    }
    const m = computeMonthMetrics(activeMonthKey);
    const diff = Math.round((m.budgetRemaining - actual) * 100) / 100;
    if (diff <= 0) {
      showToast('Dein Ausgabenkonto ist höher oder gleich dem Soll-Stand — keine Nachbuchung nötig.');
      reconcileDialog.close();
      return;
    }
    addVariableExpense(diff, 'Konto-Abgleich', 'Abgleich');
    reconcileDialog.close();
    showToast(`Differenz von ${formatEUR(diff)} gebucht`);
  });

  document.getElementById('applyLumpSumBtn').addEventListener('click', () => {
    const amt = document.getElementById('lumpSumAmountInput').value;
    const note = document.getElementById('lumpSumNoteInput').value || 'Urlaub / Sammelbuchung';
    if (addVariableExpense(amt, note, 'Abgleich')) {
      reconcileDialog.close();
      showToast(`Pauschalbetrag gebucht: ${formatEUR(parseFlexibleAmount(amt))}`);
    }
  });

  // Modal 2: Gehalt, Monatsbudget & Einmaleinnahmen
  const incomeDialog = document.getElementById('incomeDialog');
  function openIncomeDialog() {
    document.getElementById('baseSalaryAmountInput').value = formatEUR(state.settings.baseSalary).replace(/\s*€$/, '');
    const budgetVal = Number.isFinite(Number(state.settings.monthlyBudget)) ? Number(state.settings.monthlyBudget) : 500;
    const budgetIn = document.getElementById('monthlyBudgetInput');
    if (budgetIn) budgetIn.value = formatEUR(budgetVal).replace(/\s*€$/, '');
    document.getElementById('baseSalaryDayInput').value = state.settings.salaryDay || 20;
    document.getElementById('creditCardDayInput').value = state.settings.creditCardDay || 28;
    incomeDialog.showModal();
  }
  document.getElementById('openIncomeDialogBtn')?.addEventListener('click', openIncomeDialog);
  document.getElementById('openScalableSettingsBtn')?.addEventListener('click', openIncomeDialog);

  document.getElementById('saveBaseSalaryBtn').addEventListener('click', () => {
    const sal = parseFlexibleAmount(document.getElementById('baseSalaryAmountInput').value);
    const budEl = document.getElementById('monthlyBudgetInput');
    const bud = budEl ? parseFlexibleAmount(budEl.value) : NaN;
    const sDay = Number.parseInt(document.getElementById('baseSalaryDayInput').value, 10);
    const ccDay = Number.parseInt(document.getElementById('creditCardDayInput').value, 10);
    if (Number.isFinite(sal) && sal >= 0) state.settings.baseSalary = sal;
    if (Number.isFinite(bud) && bud >= 0) state.settings.monthlyBudget = bud;
    if (sDay >= 1 && sDay <= 31) state.settings.salaryDay = sDay;
    if (ccDay >= 1 && ccDay <= 31) state.settings.creditCardDay = ccDay;
    saveState(true);
    showToast('Gehalt & Monatsbudget gespeichert');
  });

  document.getElementById('addExpectedIncomeBtn').addEventListener('click', () => {
    const amt = parseFlexibleAmount(document.getElementById('expectedAmountInput').value);
    const title = document.getElementById('expectedTitleInput').value.trim();
    const rawDate = document.getElementById('expectedDateInput').value;
    if (!Number.isFinite(amt) || amt <= 0 || !title) {
      showToast('Bitte Betrag und Beschreibung eingeben.');
      return;
    }
    const parsedDate = parseGermanOrIsoDate(rawDate);
    const dateLabel = parsedDate
      ? new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(parsedDate)
      : 'diesen Zyklus';
    const targetMonthKey = parsedDate ? getCycleKeyForDate(parsedDate) : activeMonthKey;
    const monthRec = ensureMonthRecord(targetMonthKey);
    monthRec.expectedIncomes.push({
      id: `inc-${Date.now()}`,
      title,
      amount: amt,
      rawDate: rawDate || null,
      dateLabel,
      received: false
    });
    document.getElementById('expectedAmountInput').value = '';
    document.getElementById('expectedTitleInput').value = '';
    saveState(true);
    showToast(`✓ +${formatEUR(amt)} im Zyklus ${formatMonthLabel(targetMonthKey)} gespeichert`);
  });

  // Helper: live preview of next 3 occurrences for interval bills
  function formatIntervalPreview(intervalDaysRaw, anchorDateStr) {
    const intervalDays = Math.max(1, Math.min(365, Math.round(Number(intervalDaysRaw) || 0)));
    const anchor = parseGermanOrIsoDate(anchorDateStr);
    if (!intervalDays || !anchor || Number.isNaN(anchor.getTime())) {
      return 'Bitte Intervall und Referenzdatum angeben.';
    }
    const today = new Date();
    const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 0, 0, 0, 0);
    const daysToToday = diffCalendarDays(todayMidnight, anchor);
    const steps = Math.ceil(daysToToday / intervalDays);
    const start = addDays(anchor, steps * intervalDays);
    const fmt = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' });
    const dates = [0, 1, 2].map((i) => fmt.format(shiftToNextBusinessDay(addDays(start, i * intervalDays))));
    return `Nächste Abbuchungen: ${dates.join(', ')}`;
  }

  // Helper: live preview of which cycle a one-time bill falls into
  function formatOnceCyclePreview(dueDateStr) {
    const due = parseGermanOrIsoDate(dueDateStr);
    if (!due || Number.isNaN(due.getTime())) {
      return 'Bitte ein gültiges Fälligkeitsdatum wählen.';
    }
    const targetKey = getCycleKeyForDate(due);
    return `Erscheint im Zyklus ${formatMonthLabel(targetKey)} (nicht im Monatsbudget).`;
  }

  function syncRecurringDialogMode() {
    const type = document.getElementById('recurringTypeInput').value;
    const rhythmGroup = document.getElementById('recurringRhythmGroup');
    const rhythm = document.getElementById('recurringRhythmInput').value;
    const dayGroup = document.getElementById('recurringDayGroup');
    const intervalGroup = document.getElementById('recurringIntervalGroup');
    const onceGroup = document.getElementById('recurringOnceGroup');
    const previewEl = document.getElementById('recurringIntervalPreview');
    const oncePreviewEl = document.getElementById('recurringOncePreview');

    if (type === 'annual') {
      rhythmGroup.hidden = true;
      dayGroup.hidden = false;
      intervalGroup.hidden = true;
      if (onceGroup) onceGroup.hidden = true;
    } else {
      rhythmGroup.hidden = false;
      const isInterval = rhythm === 'interval';
      const isOnce = rhythm === 'once';
      dayGroup.hidden = isInterval || isOnce;
      intervalGroup.hidden = !isInterval;
      if (onceGroup) onceGroup.hidden = !isOnce;
      if (isInterval && previewEl) {
        previewEl.textContent = formatIntervalPreview(
          document.getElementById('recurringIntervalDaysInput').value,
          document.getElementById('recurringAnchorDateInput').value
        );
      }
      if (isOnce && oncePreviewEl) {
        oncePreviewEl.textContent = formatOnceCyclePreview(
          document.getElementById('recurringDueDateInput').value
        );
      }
    }
  }

  // Modal 3: Add Fixed, One-Time or Annual Bill
  const fixedBillDialog = document.getElementById('fixedBillDialog');
  document.getElementById('recurringRhythmInput')?.addEventListener('change', syncRecurringDialogMode);
  document.getElementById('recurringIntervalDaysInput')?.addEventListener('input', syncRecurringDialogMode);
  document.getElementById('recurringAnchorDateInput')?.addEventListener('change', syncRecurringDialogMode);
  document.getElementById('recurringDueDateInput')?.addEventListener('change', syncRecurringDialogMode);

  document.getElementById('addFixedBillBtn').addEventListener('click', () => {
    document.getElementById('recurringTypeInput').value = 'monthly';
    document.getElementById('fixedBillDialogTitle').textContent = 'Posten hinzufügen';
    document.getElementById('recurringDayLabel').textContent = 'Monatstag (z.B. 01., 15. oder Kreditkartenabrechnung)';
    document.getElementById('recurringNameInput').value = '';
    document.getElementById('recurringAmountInput').value = '';
    document.getElementById('recurringDayInput').value = '';
    document.getElementById('recurringRhythmInput').value = 'monthly';
    document.getElementById('recurringIntervalDaysInput').value = '14';
    document.getElementById('recurringAnchorDateInput').value = formatLocalIsoDate(new Date());
    const dueIn = document.getElementById('recurringDueDateInput');
    if (dueIn) {
      const todayKey = getTodayMonthKey();
      const defaultDate = activeMonthKey === todayKey ? new Date() : getCycleBounds(activeMonthKey).start;
      dueIn.value = formatLocalIsoDate(defaultDate);
    }
    syncRecurringDialogMode();
    fixedBillDialog.showModal();
  });

  document.getElementById('addAnnualBillBtn').addEventListener('click', () => {
    document.getElementById('recurringTypeInput').value = 'annual';
    document.getElementById('fixedBillDialogTitle').textContent = 'Jährliche Zahlung hinzufügen';
    document.getElementById('recurringDayLabel').textContent = 'Datum / Monat (z.B. 03.03. oder September)';
    document.getElementById('recurringNameInput').value = '';
    document.getElementById('recurringAmountInput').value = '';
    document.getElementById('recurringDayInput').value = '';
    syncRecurringDialogMode();
    fixedBillDialog.showModal();
  });

  document.getElementById('cancelRecurringBtn').addEventListener('click', () => {
    fixedBillDialog.close();
  });

  document.getElementById('addRecurringForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const type = document.getElementById('recurringTypeInput').value;
    const name = document.getElementById('recurringNameInput').value.trim();
    const amount = parseFlexibleAmount(document.getElementById('recurringAmountInput').value);
    const dayLabel = document.getElementById('recurringDayInput').value.trim();
    if (!name || !Number.isFinite(amount) || amount <= 0) return;

    let toastMsg = `${name} (${formatEUR(amount)}) gespeichert`;
    if (type === 'annual') {
      state.annualBills.push({
        id: `ann-${Date.now()}`,
        name,
        amount,
        dateLabel: dayLabel,
        month: parseAnnualMonth(dayLabel)
      });
    } else {
      const rhythm = document.getElementById('recurringRhythmInput').value;
      if (rhythm === 'once') {
        const dueDate = document.getElementById('recurringDueDateInput').value;
        const parsedDue = parseGermanOrIsoDate(dueDate);
        if (!dueDate || !parsedDue || Number.isNaN(parsedDue.getTime())) {
          showToast('Bitte ein gültiges Fälligkeitsdatum wählen.');
          return;
        }
        state.fixedBills.push({
          id: `fix-${Date.now()}`,
          name,
          amount,
          dayLabel: formatShortDeDate(parsedDue),
          recurrence: 'once',
          dueDate: formatLocalIsoDate(parsedDue)
        });
        const targetKey = getCycleKeyForDate(parsedDue);
        if (targetKey !== activeMonthKey) {
          toastMsg = `${name} (${formatEUR(amount)}) im Zyklus ${formatMonthLabel(targetKey)} gespeichert`;
        } else {
          toastMsg = `${name} (${formatEUR(amount)}) einmalig gespeichert`;
        }
      } else if (rhythm === 'interval') {
        const intervalDays = Math.max(1, Math.min(365, Math.round(Number(document.getElementById('recurringIntervalDaysInput').value) || 14)));
        const anchorDate = document.getElementById('recurringAnchorDateInput').value;
        if (!anchorDate || !parseGermanOrIsoDate(anchorDate)) {
          showToast('Bitte ein gültiges Referenzdatum wählen.');
          return;
        }
        state.fixedBills.push({
          id: `fix-${Date.now()}`,
          name,
          amount,
          dayLabel: `Alle ${intervalDays} Tage`,
          recurrence: 'interval',
          intervalDays,
          anchorDate
        });
      } else {
        state.fixedBills.push({
          id: `fix-${Date.now()}`,
          name,
          amount,
          dayLabel
        });
      }
    }
    saveState(true);
    fixedBillDialog.close();
    showToast(toastMsg);
  });

  // Modal 3b: Bestehenden Eintrag bearbeiten (Fixkosten inkl. einmaliger Betrag & Intervall, Jährlich, Ausgabe, Einnahme)
  function parseAnnualMonth(label) {
    if (!label) return null;
    const dm = label.match(/\d{1,2}\.(\d{1,2})\.?/);
    if (dm) {
      const m = Number.parseInt(dm[1], 10);
      if (m >= 1 && m <= 12) return m;
    }
    const lower = label.toLowerCase();
    const months = ['jan', 'feb', 'mär', 'apr', 'mai', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dez'];
    const idx = months.findIndex((m) => lower.includes(m));
    return idx >= 0 ? idx + 1 : null;
  }

  function syncEditDialogRhythmMode() {
    const type = document.getElementById('editEntryType').value;
    if (type !== 'fixed') return;
    const rhythm = document.getElementById('editRhythmInput').value;
    const isInterval = rhythm === 'interval';
    const isOnce = rhythm === 'once';
    document.getElementById('editScopeGroup').hidden = isOnce;
    document.getElementById('editDayGroup').hidden = isInterval || isOnce;
    document.getElementById('editIntervalGroup').hidden = !isInterval;
    const dateGroup = document.getElementById('editDateGroup');
    const dateLabel = document.getElementById('editDateLabel');
    const datePreview = document.getElementById('editDatePreview');
    dateGroup.hidden = !isOnce;
    if (isOnce) {
      if (dateLabel) dateLabel.textContent = 'Fälligkeitsdatum';
      if (datePreview) {
        datePreview.hidden = false;
        datePreview.textContent = formatOnceCyclePreview(document.getElementById('editDateInput').value);
      }
    } else if (datePreview) {
      datePreview.hidden = true;
    }
    if (isInterval) {
      document.getElementById('editIntervalPreview').textContent = formatIntervalPreview(
        document.getElementById('editIntervalDaysInput').value,
        document.getElementById('editAnchorDateInput').value
      );
    }
  }

  document.getElementById('editRhythmInput')?.addEventListener('change', syncEditDialogRhythmMode);
  document.getElementById('editIntervalDaysInput')?.addEventListener('input', syncEditDialogRhythmMode);
  document.getElementById('editAnchorDateInput')?.addEventListener('change', syncEditDialogRhythmMode);
  document.getElementById('editDateInput')?.addEventListener('change', syncEditDialogRhythmMode);

  const editEntryDialog = document.getElementById('editEntryDialog');
  const formatInputEur = (val) => formatEUR(val).replace(/\s*€$/, '');

  function openEditEntryDialog(type, id, schedKey = '') {
    const monthRec = ensureMonthRecord(activeMonthKey);
    const titleEl = document.getElementById('editEntryDialogTitle');
    const nameLabelEl = document.getElementById('editNameLabel');
    const nameIn = document.getElementById('editNameInput');
    const amountIn = document.getElementById('editAmountInput');
    const scopeGroup = document.getElementById('editScopeGroup');
    const scopeOnce = document.getElementById('editScopeOnce');
    const scopeOnceLabel = document.getElementById('editScopeOnceLabel');
    const scopeAlways = document.getElementById('editScopeAlways');
    const resetOverrideBtn = document.getElementById('resetBillAmountOverrideBtn');
    const rhythmGroup = document.getElementById('editRhythmGroup');
    const rhythmIn = document.getElementById('editRhythmInput');
    const dayGroup = document.getElementById('editDayGroup');
    const dayLabelEl = document.getElementById('editDayLabel');
    const dayIn = document.getElementById('editDayInput');
    const intervalGroup = document.getElementById('editIntervalGroup');
    const intervalDaysIn = document.getElementById('editIntervalDaysInput');
    const anchorDateIn = document.getElementById('editAnchorDateInput');
    const dateGroup = document.getElementById('editDateGroup');
    const dateLabelEl = document.getElementById('editDateLabel');
    const dateIn = document.getElementById('editDateInput');
    const datePreview = document.getElementById('editDatePreview');

    document.getElementById('editEntryType').value = type;
    document.getElementById('editEntryId').value = id;
    document.getElementById('editEntrySchedKey').value = schedKey || '';

    scopeGroup.hidden = true;
    resetOverrideBtn.hidden = true;
    rhythmGroup.hidden = true;
    dayGroup.hidden = true;
    intervalGroup.hidden = true;
    dateGroup.hidden = true;
    if (datePreview) datePreview.hidden = true;

    if (type === 'fixed') {
      const bill = state.fixedBills.find((b) => b.id === id);
      if (!bill) return;
      const schedules = getBillSchedulesInCycle(bill, activeMonthKey);
      const sched = (schedKey && schedules.find((s) => s.key === schedKey)) || schedules[0] || null;
      const currentAmount = sched ? sched.amount : bill.amount;
      const defaultAmount = sched ? sched.defaultAmount : bill.amount;
      const overrideKey = sched ? sched.key : bill.id;
      document.getElementById('editEntrySchedKey').value = overrideKey;

      titleEl.textContent = bill.recurrence === 'once' ? 'Einmalige Ausgabe bearbeiten' : 'Fixkosten bearbeiten';
      nameLabelEl.textContent = 'Bezeichnung';
      nameIn.value = bill.name || '';
      amountIn.value = formatInputEur(currentAmount);

      scopeGroup.hidden = false;
      if (sched && sched.isInterval) {
        scopeOnceLabel.textContent = `Nur diesen Termin (${sched.dayLabel})`;
      } else {
        scopeOnceLabel.innerHTML = `Nur diesen Zyklus (<span id="editScopeCycleLabel">${escapeHtml(formatMonthLabel(activeMonthKey))}</span>)`;
      }
      if (sched && sched.hasAmountOverride) {
        scopeOnce.checked = true;
        resetOverrideBtn.hidden = false;
        resetOverrideBtn.textContent = `Auf Standard (${formatEUR(defaultAmount)}) zurücksetzen`;
      } else {
        scopeOnce.checked = false;
        scopeAlways.checked = true;
      }

      rhythmGroup.hidden = false;
      const isInterval = bill.recurrence === 'interval';
      const isOnce = bill.recurrence === 'once';
      rhythmIn.value = isOnce ? 'once' : (isInterval ? 'interval' : 'monthly');
      dayLabelEl.textContent = 'Monatstag (z.B. 01., 15., Kreditkartenabrechnung oder Quartalsdaten)';
      dayIn.value = (isInterval || isOnce) ? '' : (bill.dayLabel || '');
      intervalDaysIn.value = String(bill.intervalDays || 14);
      anchorDateIn.value = bill.anchorDate || (sched ? formatLocalIsoDate(sched.nominalDate) : formatLocalIsoDate(new Date()));
      dateIn.value = bill.dueDate || (sched ? formatLocalIsoDate(sched.nominalDate) : formatLocalIsoDate(new Date()));
      syncEditDialogRhythmMode();
    } else if (type === 'annual') {
      const ann = state.annualBills.find((a) => a.id === id);
      if (!ann) return;
      titleEl.textContent = 'Jährliche Zahlung bearbeiten';
      nameLabelEl.textContent = 'Bezeichnung';
      nameIn.value = ann.name || '';
      amountIn.value = formatInputEur(ann.amount);
      dayGroup.hidden = false;
      dayLabelEl.textContent = 'Datum / Monat (z.B. 03.03. oder November)';
      dayIn.value = ann.dateLabel || '';
    } else if (type === 'expense') {
      const exp = monthRec.expenses.find((e) => e.id === id);
      if (!exp) return;
      titleEl.textContent = 'Ausgabe bearbeiten';
      nameLabelEl.textContent = 'Händler / Notiz';
      nameIn.value = exp.note || '';
      amountIn.value = formatInputEur(exp.amount);
    } else if (type === 'income') {
      const inc = monthRec.expectedIncomes.find((i) => i.id === id);
      if (!inc) return;
      titleEl.textContent = 'Einnahme bearbeiten';
      nameLabelEl.textContent = 'Grund';
      nameIn.value = inc.title || '';
      amountIn.value = formatInputEur(inc.amount);
      dateGroup.hidden = false;
      if (dateLabelEl) dateLabelEl.textContent = 'Erwartetes Datum';
      dateIn.value = inc.rawDate || '';
    } else {
      return;
    }

    editEntryDialog.showModal();
  }

  document.getElementById('cancelEditEntryBtn')?.addEventListener('click', () => editEntryDialog.close());
  document.getElementById('closeEditEntryBtn')?.addEventListener('click', () => editEntryDialog.close());

  document.getElementById('resetBillAmountOverrideBtn')?.addEventListener('click', () => {
    const id = document.getElementById('editEntryId').value;
    const schedKey = document.getElementById('editEntrySchedKey').value || id;
    const monthRec = ensureMonthRecord(activeMonthKey);
    if (monthRec.amountOverrides && Object.prototype.hasOwnProperty.call(monthRec.amountOverrides, schedKey)) {
      delete monthRec.amountOverrides[schedKey];
      saveState(true);
      editEntryDialog.close();
      showToast('Betrag auf Standard zurückgesetzt');
    }
  });

  document.getElementById('deleteEditEntryBtn')?.addEventListener('click', () => {
    const type = document.getElementById('editEntryType').value;
    const id = document.getElementById('editEntryId').value;
    const monthRec = ensureMonthRecord(activeMonthKey);
    if (!Array.isArray(state.deletedIds)) state.deletedIds = [];

    if (type === 'fixed') {
      state.fixedBills = state.fixedBills.filter((x) => x.id !== id);
    } else if (type === 'annual') {
      state.annualBills = state.annualBills.filter((x) => x.id !== id);
    } else if (type === 'expense') {
      monthRec.expenses = monthRec.expenses.filter((x) => x.id !== id);
    } else if (type === 'income') {
      monthRec.expectedIncomes = monthRec.expectedIncomes.filter((x) => x.id !== id);
    }
    state.deletedIds.push(id);
    saveState(true);
    editEntryDialog.close();
    showToast('Eintrag gelöscht');
  });

  document.getElementById('editEntryForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const type = document.getElementById('editEntryType').value;
    const id = document.getElementById('editEntryId').value;
    const schedKey = document.getElementById('editEntrySchedKey').value || id;
    const name = document.getElementById('editNameInput').value.trim();
    const amount = parseFlexibleAmount(document.getElementById('editAmountInput').value);
    if (!name || !Number.isFinite(amount) || amount < 0) {
      showToast('Bitte Bezeichnung und gültigen Betrag eingeben.');
      return;
    }

    const monthRec = ensureMonthRecord(activeMonthKey);

    if (type === 'fixed') {
      const bill = state.fixedBills.find((b) => b.id === id);
      if (!bill) return;
      bill.name = name;
      const rhythm = document.getElementById('editRhythmInput').value;
      if (rhythm === 'once') {
        const dueDate = document.getElementById('editDateInput').value;
        const parsedDue = parseGermanOrIsoDate(dueDate);
        if (!dueDate || !parsedDue || Number.isNaN(parsedDue.getTime())) {
          showToast('Bitte ein gültiges Fälligkeitsdatum wählen.');
          return;
        }
        bill.recurrence = 'once';
        bill.dueDate = formatLocalIsoDate(parsedDue);
        bill.dayLabel = formatShortDeDate(parsedDue);
        bill.amount = amount;
        delete bill.intervalDays;
        delete bill.anchorDate;
        delete monthRec.amountOverrides[schedKey];
        delete monthRec.amountOverrides[bill.id];
        saveState(true);
        editEntryDialog.close();
        const targetKey = getCycleKeyForDate(parsedDue);
        showToast(
          targetKey !== activeMonthKey
            ? `${name} (${formatEUR(amount)}) in Zyklus ${formatMonthLabel(targetKey)} verschoben`
            : 'Änderungen gespeichert'
        );
        return;
      } else if (rhythm === 'interval') {
        const intervalDays = Math.max(1, Math.min(365, Math.round(Number(document.getElementById('editIntervalDaysInput').value) || 14)));
        const anchorDate = document.getElementById('editAnchorDateInput').value;
        if (!anchorDate || !parseGermanOrIsoDate(anchorDate)) {
          showToast('Bitte ein gültiges Referenzdatum wählen.');
          return;
        }
        bill.recurrence = 'interval';
        bill.intervalDays = intervalDays;
        bill.anchorDate = anchorDate;
        bill.dayLabel = `Alle ${intervalDays} Tage`;
        delete bill.dueDate;
      } else {
        bill.recurrence = 'monthly';
        delete bill.intervalDays;
        delete bill.anchorDate;
        delete bill.dueDate;
        bill.dayLabel = document.getElementById('editDayInput').value.trim();
      }
      const scope = document.getElementById('editScopeOnce').checked ? 'once' : 'always';

      if (scope === 'once') {
        const defaultAmt = bill.quarterlyActual || bill.amount;
        if (Math.abs(amount - defaultAmt) < 0.005) {
          delete monthRec.amountOverrides[schedKey];
        } else {
          monthRec.amountOverrides[schedKey] = amount;
        }
        saveState(true);
        editEntryDialog.close();
        showToast(`${name} für diesen Termin/Zyklus auf ${formatEUR(amount)} angepasst`);
        return;
      } else {
        bill.amount = amount;
        if (bill.quarterlyActual) bill.quarterlyActual = amount;
        delete monthRec.amountOverrides[schedKey];
        delete monthRec.amountOverrides[bill.id];
      }
    } else if (type === 'annual') {
      const ann = state.annualBills.find((a) => a.id === id);
      if (!ann) return;
      ann.name = name;
      ann.amount = amount;
      const dayLabel = document.getElementById('editDayInput').value.trim();
      ann.dateLabel = dayLabel;
      ann.month = parseAnnualMonth(dayLabel);
    } else if (type === 'expense') {
      const exp = monthRec.expenses.find((x) => x.id === id);
      if (!exp) return;
      exp.note = name;
      exp.amount = amount;
    } else if (type === 'income') {
      const inc = monthRec.expectedIncomes.find((x) => x.id === id);
      if (!inc) return;
      inc.title = name;
      inc.amount = amount;
      const rawDate = document.getElementById('editDateInput').value;
      inc.rawDate = rawDate || null;
      const parsedDate = parseGermanOrIsoDate(rawDate);
      inc.dateLabel = parsedDate
        ? new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(parsedDate)
        : 'diesen Zyklus';
    }

    saveState(true);
    editEntryDialog.close();
    showToast('Änderungen gespeichert');
  });

  // Modal 4: Apple Pay Shortcut & GitHub Gist Sync
  const shortcutDialog = document.getElementById('shortcutDialog');
  const openSyncModal = () => {
    document.getElementById('gistIdInput').value = syncConfig.gistId || '';
    document.getElementById('gistTokenInput').value = syncConfig.gistToken || '';
    updateShortcutGuideUrls();
    shortcutDialog.showModal();
  };
  document.getElementById('openShortcutGuideBtn')?.addEventListener('click', openSyncModal);
  document.getElementById('openSyncBtn')?.addEventListener('click', openSyncModal);

  document.getElementById('gistIdInput')?.addEventListener('input', (e) => {
    updateShortcutGuideUrls(e.target.value);
  });

  document.getElementById('copyShortcutPostUrlBtn')?.addEventListener('click', async () => {
    const gId = document.getElementById('gistIdInput')?.value.trim() || syncConfig.gistId || DEFAULT_GIST_ID;
    const postUrl = getShortcutPostEndpointUrl(gId);
    await navigator.clipboard.writeText(postUrl);
    showToast('📋 POST-URL für iPhone Kurzbefehl kopiert!');
  });

  document.getElementById('copyShortcutAuthHeaderBtn')?.addEventListener('click', async () => {
    const gTok = document.getElementById('gistTokenInput')?.value.trim() || syncConfig.gistToken;
    if (!gTok) {
      showToast('Bitte zuerst unten deinen GitHub-Token eintragen.');
      return;
    }
    await navigator.clipboard.writeText(`Bearer ${gTok}`);
    showToast('🔑 Authorization-Header (Bearer …) kopiert!');
  });

  document.getElementById('copyShortcutUrlBtn')?.addEventListener('click', async () => {
    const baseUrl = `${window.location.origin}${window.location.pathname}?add=`;
    await navigator.clipboard.writeText(baseUrl);
    showToast('📋 Basis-Link für iPhone Kurzbefehl kopiert!');
  });

  document.getElementById('saveSyncConfigBtn').addEventListener('click', async () => {
    syncConfig = {
      gistId: document.getElementById('gistIdInput').value.trim(),
      gistToken: document.getElementById('gistTokenInput').value.trim()
    };
    localStorage.setItem(getSyncConfigKey(), JSON.stringify(syncConfig));
    updateShortcutGuideUrls();
    await pullFromGist();
    showToast('☁️ Cloud-Sync gespeichert & abgeglichen');
  });

  document.getElementById('copySyncMagicLinkBtn').addEventListener('click', async () => {
    const gId = document.getElementById('gistIdInput').value.trim();
    const gTok = document.getElementById('gistTokenInput').value.trim();
    if (!gId || !gTok) {
      showToast('Bitte zuerst Gist-ID & Token eintragen.');
      return;
    }
    const magicUrl = `${window.location.origin}${window.location.pathname}?gistId=${encodeURIComponent(gId)}#gistToken=${encodeURIComponent(gTok)}`;
    await navigator.clipboard.writeText(magicUrl);
    showToast('📲 Einmal-Setup-Link für dein iPhone in die Zwischenablage kopiert!');
  });

  // JSON Export & Import
  document.getElementById('exportJsonBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `finanzplan-backup-${activeMonthKey}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  document.getElementById('importJsonInput').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const imported = JSON.parse(String(reader.result));
        if (imported && imported.fixedBills) {
          state = imported;
          saveState(true);
          showToast('✓ Backup erfolgreich wiederhergestellt!');
        }
      } catch {
        showToast('Fehler beim Lesen der Backup-Datei.');
      }
    };
    reader.readAsText(file);
  });

  // Modal 5: Notifications & Calendar (.ics)
  const notifyDialog = document.getElementById('notifyDialog');
  const openNotifyModal = () => {
    const payload = buildDailyNotificationPayload();
    document.getElementById('notifyPreviewBox').textContent = `${payload.title}\n${payload.body}`;
    notifyDialog.showModal();
  };
  document.getElementById('openNotifyDialogBtn')?.addEventListener('click', openNotifyModal);

  document.getElementById('enablePushBtn').addEventListener('click', async () => {
    await triggerAppNotification({ force: true });
  });

  document.getElementById('copyDailyPushUrlBtn').addEventListener('click', async () => {
    const gId = syncConfig.gistId;
    if (!gId) {
      showToast('Bitte zuerst unter „Cloud-Sync“ deine eigene Gist-ID eintragen.');
      return;
    }
    const rawUrl = `https://gist.githubusercontent.com/raw/${encodeURIComponent(gId)}/finanzplan_heute.txt`;
    await navigator.clipboard.writeText(rawUrl);
    if (syncConfig.gistId && syncConfig.gistToken) {
      pushToGist();
    }
    showToast('📋 Live-Status-URL für deinen 08:30-Uhr-Kurzbefehl kopiert!');
  });

  document.getElementById('downloadIcsBtn').addEventListener('click', () => {
    downloadUpcomingBillsIcs();
  });
}

/**
 * Builds the German notification title & body for today (due bills + remaining daily budget)
 */
function buildDailyNotificationPayload() {
  const todayKey = getTodayMonthKey();
  const m = computeMonthMetrics(todayKey);
  const daysLeft = getDaysRemainingInMonth(todayKey);
  const perDay = m.safeToSpend > 0 ? m.safeToSpend / daysLeft : 0;

  const now = new Date();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const tomorrowMidnight = addDays(todayMidnight, 1);

  const dueToday = [];
  const dueTomorrow = [];

  for (const bill of state.fixedBills) {
    for (const sched of getBillSchedulesInCycle(bill, todayKey)) {
      if (isSameCalendarDay(sched.effectiveDate, todayMidnight)) {
        dueToday.push(`${bill.name} (${formatEUR(sched.amount)})`);
      } else if (isSameCalendarDay(sched.effectiveDate, tomorrowMidnight)) {
        dueTomorrow.push(`${bill.name} (${formatEUR(sched.amount)})`);
      }
    }
  }

  const title = `Ausgabenkonto: ${formatEUR(m.budgetRemaining)} von ${formatEUR(m.monthlyBudget)} frei`;
  const parts = [];
  if (dueToday.length > 0) {
    parts.push(`Heute abgebucht: ${dueToday.join(', ')}`);
  } else if (dueTomorrow.length > 0) {
    parts.push(`Morgen fällig: ${dueTomorrow.join(', ')}`);
  } else {
    parts.push('Heute keine Fixkosten-Abbuchung');
  }
  parts.push(`Gehaltskonto noch offen: ${formatEUR(m.salaryAccountRemaining)}`);

  return {
    title,
    body: parts.join(' • ')
  };
}

/**
 * Requests permission (if force=true) and triggers a native iOS/macOS Web App Notification
 */
async function triggerAppNotification({ force = false } = {}) {
  if (!('Notification' in window)) {
    if (force) {
      showToast('Hinweis: Öffne die App über das iPhone Home-Bildschirm-Icon für Push-Mitteilungen.');
    }
    return;
  }

  let perm = Notification.permission;
  if (force && perm !== 'granted') {
    perm = await Notification.requestPermission();
  }
  if (perm !== 'granted') {
    if (force) showToast('Mitteilungen sind in den Browser-/iOS-Einstellungen blockiert.');
    return;
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  if (!force && localStorage.getItem('finanzplan_last_notified_day') === todayStr) {
    return;
  }
  localStorage.setItem('finanzplan_last_notified_day', todayStr);

  const payload = buildDailyNotificationPayload();
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && reg.showNotification) {
        await reg.showNotification(payload.title, {
          body: payload.body,
          icon: 'apple-touch-icon.png',
          badge: 'icon-192.png',
          tag: `finanzplan-${todayStr}`
        });
        if (force) showToast('🔔 Test-Mitteilung gesendet!');
        return;
      }
    }
    new Notification(payload.title, {
      body: payload.body,
      icon: 'apple-touch-icon.png'
    });
    if (force) showToast('🔔 Test-Mitteilung gesendet!');
  } catch {
    if (force) showToast('Mitteilung konnte nicht angezeigt werden.');
  }
}

/**
 * Generates an iCalendar (.ics) file with all upcoming Werktag-adjusted fixed & annual bills + 09:00 AM alarm
 */
function downloadUpcomingBillsIcs() {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Finanzplan//Budget & Fixkosten//DE',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Finanzplan Abbuchungen'
  ];

  const pad2 = (n) => String(n).padStart(2, '0');
  const formatIcsDate = (d) => `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;

  const startCycle = getTodayMonthKey();
  // Export next 6 cycles of fixed bills with exact Werktag shift
  for (let i = 0; i < 6; i++) {
    const cycKey = shiftMonthKey(startCycle, i);
    for (const bill of state.fixedBills) {
      for (const sched of getBillSchedulesInCycle(bill, cycKey)) {
        const dStr = formatIcsDate(sched.effectiveDate);
        const nextDStr = formatIcsDate(addDays(sched.effectiveDate, 1));
        const shiftInfo = sched.shifted ? ' (verschoben wegen Wochenende/Feiertag)' : '';
        const rhythmInfo = sched.isOnce
          ? ' (Einmalig)'
          : sched.isQuarterly
            ? ' (Quartalsweise)'
            : sched.isInterval
              ? ` (alle ${sched.intervalDays} Tage)`
              : '';
        lines.push(
          'BEGIN:VEVENT',
          `UID:finanzplan-${sched.key}-${cycKey}@finanzplan.app`,
          `DTSTART;VALUE=DATE:${dStr}`,
          `DTEND;VALUE=DATE:${nextDStr}`,
          `SUMMARY:💶 ${bill.name}: ${formatEUR(sched.amount)}`,
          `DESCRIPTION:Fixkosten-Abbuchung${rhythmInfo}${shiftInfo}`,
          'BEGIN:VALARM',
          'TRIGGER:PT9H',
          'ACTION:DISPLAY',
          `DESCRIPTION:Heute fällig: ${bill.name} (${formatEUR(sched.amount)})`,
          'END:VALARM',
          'END:VEVENT'
        );
      }
    }
  }

  lines.push('END:VCALENDAR');
  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'finanzplan-abbuchungen.ics';
  a.click();
  URL.revokeObjectURL(a.href);
  showToast('📅 Kalender-Datei (.ics) mit iPhone-Erinnerungen geladen!');
}

// =========================================================
// AUTHENTICATION & FIRESTORE PER-USER LIFECYCLE
// =========================================================
let appBootedForUid = null;
let autoSyncStarted = false;

function setAuthFeedback(message, isSuccess = false) {
  const el = document.getElementById('authFeedback');
  if (!el) return;
  if (!message) {
    el.hidden = true;
    el.textContent = '';
    el.classList.remove('is-success');
    return;
  }
  el.textContent = message;
  el.classList.toggle('is-success', isSuccess);
  el.hidden = false;
}

function switchAuthTab(mode) {
  const isRegister = mode === 'register';
  const loginTab = document.getElementById('authTabLogin');
  const registerTab = document.getElementById('authTabRegister');
  const loginForm = document.getElementById('loginForm');
  const registerForm = document.getElementById('registerForm');

  loginTab?.classList.toggle('active', !isRegister);
  registerTab?.classList.toggle('active', isRegister);
  loginTab?.setAttribute('aria-selected', String(!isRegister));
  registerTab?.setAttribute('aria-selected', String(isRegister));

  if (loginForm) loginForm.hidden = isRegister;
  if (registerForm) registerForm.hidden = !isRegister;
  setAuthFeedback('');
}

function updateAccountUi(user) {
  const labelEl = document.getElementById('sidebarUserLabel');
  const avatarEl = document.getElementById('sidebarUserAvatar');
  const descEl = document.getElementById('toolsAccountDesc');
  const display = user?.displayName || user?.email || 'Konto';
  if (labelEl) {
    labelEl.textContent = display;
    labelEl.title = user?.email || display;
  }
  if (avatarEl) {
    avatarEl.textContent = (display.trim()[0] || '?').toUpperCase();
  }
  if (descEl) {
    descEl.textContent = user?.email ? `Angemeldet als ${user.email}` : 'Vom aktuellen Konto abmelden';
  }
}

function showLandingScreen() {
  document.getElementById('appShell').hidden = true;
  document.getElementById('onboardingScreen').hidden = true;
  document.getElementById('authScreen').hidden = true;
  const landing = document.getElementById('landingScreen');
  if (landing) landing.hidden = false;
}

function showAuthScreen({ configured = true, errorMsg = '' } = {}) {
  const landing = document.getElementById('landingScreen');
  if (landing) landing.hidden = true;
  document.getElementById('appShell').hidden = true;
  document.getElementById('onboardingScreen').hidden = true;
  document.getElementById('authScreen').hidden = false;
  document.getElementById('authLoadingState').hidden = true;
  document.getElementById('authConfigNotice').hidden = configured;
  document.getElementById('authFormsWrap').hidden = !configured;
  if (errorMsg) {
    setAuthFeedback(errorMsg, false);
  }
}

function showAppShell() {
  const landing = document.getElementById('landingScreen');
  if (landing) landing.hidden = true;
  document.getElementById('authScreen').hidden = true;
  document.getElementById('onboardingScreen').hidden = true;
  document.getElementById('appShell').hidden = false;
  if (window.FinanzplanMonetization) {
    window.FinanzplanMonetization.applyAdState();
  }
}

function setOnboardingFeedback(message) {
  const el = document.getElementById('onboardingFeedback');
  if (!el) return;
  if (!message) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  el.textContent = message;
  el.hidden = false;
}

function showOnboardingStep(step) {
  const isStep2 = step === 2;
  document.getElementById('onboardingStep1Form').hidden = isStep2;
  document.getElementById('onboardingStep2Form').hidden = !isStep2;
  document.getElementById('onboardingProg1').classList.add('active');
  document.getElementById('onboardingProg2').classList.toggle('active', isStep2);
  document.getElementById('onboardingStepLabel').textContent = isStep2 ? 'Schritt 2 von 2' : 'Schritt 1 von 2';
  document.getElementById('onboardingTitle').textContent = isStep2
    ? 'Deine erste Monatsausgabe'
    : 'Dein monatliches Einkommen';
  setOnboardingFeedback('');
  if (isStep2) {
    document.getElementById('onboardBillAmountInput')?.focus();
  } else {
    document.getElementById('onboardSalaryInput')?.focus();
  }
}

function updateOnboardingSalaryPreview() {
  const preview = document.getElementById('onboardSalaryPreview');
  if (!preview) return;
  const salary = parseFlexibleAmount(document.getElementById('onboardSalaryInput')?.value);
  const budget = parseFlexibleAmount(document.getElementById('onboardBudgetInput')?.value);
  if (!Number.isFinite(salary) || salary <= 0) {
    preview.hidden = true;
    return;
  }
  const safeBudget = Number.isFinite(budget) && budget >= 0 ? budget : 0;
  const rest = salary - safeBudget;
  preview.textContent = `Nach ${formatEUR(safeBudget)} Ausgabenbudget bleiben ${formatEUR(rest)} für Fixkosten und Rücklagen.`;
  preview.hidden = false;
}

function runOnboardingWizard() {
  return new Promise((resolve) => {
    const screen = document.getElementById('onboardingScreen');
    const step1Form = document.getElementById('onboardingStep1Form');
    const step2Form = document.getElementById('onboardingStep2Form');
    const salaryInput = document.getElementById('onboardSalaryInput');
    const budgetInput = document.getElementById('onboardBudgetInput');
    const salaryDayInput = document.getElementById('onboardSalaryDayInput');
    const billNameInput = document.getElementById('onboardBillNameInput');
    const billAmountInput = document.getElementById('onboardBillAmountInput');
    const billDayInput = document.getElementById('onboardBillDayInput');
    const includeTemplatesCheckbox = document.getElementById('onboardIncludeTemplates');
    const skipBtn = document.getElementById('onboardingSkipBtn');
    const backBtn = document.getElementById('onboardingBackBtn');

    if (!screen || !step1Form || !step2Form) {
      resolve(createInitialState());
      return;
    }

    // Reset defaults
    salaryInput.value = '';
    budgetInput.value = '500,00';
    salaryDayInput.value = '20';
    billNameInput.value = 'Miete';
    billAmountInput.value = '';
    billDayInput.value = '01.';
    includeTemplatesCheckbox.checked = true;
    updateOnboardingSalaryPreview();

    document.getElementById('authScreen').hidden = true;
    document.getElementById('appShell').hidden = true;
    screen.hidden = false;
    showOnboardingStep(1);

    let pendingSalary = 2500;
    let pendingBudget = 500;
    let pendingSalaryDay = 20;

    const cleanup = () => {
      step1Form.removeEventListener('submit', onStep1Submit);
      step2Form.removeEventListener('submit', onStep2Submit);
      skipBtn?.removeEventListener('click', onSkip);
      backBtn?.removeEventListener('click', onBack);
      salaryInput.removeEventListener('input', updateOnboardingSalaryPreview);
      budgetInput.removeEventListener('input', updateOnboardingSalaryPreview);
      screen.hidden = true;
    };

    const onBack = () => showOnboardingStep(1);

    const onSkip = () => {
      cleanup();
      resolve(createInitialState());
    };

    const onStep1Submit = (e) => {
      e.preventDefault();
      const salary = parseFlexibleAmount(salaryInput.value);
      if (!Number.isFinite(salary) || salary <= 0) {
        setOnboardingFeedback('Bitte gib dein monatliches Nettogehalt ein (größer als 0 €).');
        salaryInput.focus();
        return;
      }
      const budgetRaw = budgetInput.value.trim();
      const budget = budgetRaw ? parseFlexibleAmount(budgetRaw) : 0;
      if (!Number.isFinite(budget) || budget < 0) {
        setOnboardingFeedback('Bitte gib ein gültiges Ausgabenbudget ein (mindestens 0 €).');
        budgetInput.focus();
        return;
      }
      const dayNum = Number.parseInt(salaryDayInput.value, 10);
      pendingSalary = salary;
      pendingBudget = budget;
      pendingSalaryDay = Number.isFinite(dayNum) && dayNum >= 1 && dayNum <= 31 ? dayNum : 20;
      showOnboardingStep(2);
    };

    const onStep2Submit = (e) => {
      e.preventDefault();
      const name = billNameInput.value.trim();
      if (!name) {
        setOnboardingFeedback('Bitte gib eine Bezeichnung für deine erste Ausgabe ein (z. B. Miete).');
        billNameInput.focus();
        return;
      }
      const amount = parseFlexibleAmount(billAmountInput.value);
      if (!Number.isFinite(amount) || amount <= 0) {
        setOnboardingFeedback('Bitte gib einen gültigen Betrag größer als 0 € ein.');
        billAmountInput.focus();
        return;
      }
      const dayLabel = billDayInput.value.trim() || '01.';
      const includeTemplates = Boolean(includeTemplatesCheckbox.checked);

      const newState = createInitialState();
      newState.settings.baseSalary = pendingSalary;
      newState.settings.monthlyBudget = pendingBudget;
      newState.settings.salaryDay = pendingSalaryDay;

      const firstBill = {
        id: `bill-${Date.now()}`,
        name,
        amount,
        dayLabel
      };

      if (includeTemplates) {
        const lowerName = name.toLowerCase();
        const remainingTemplates = DEFAULT_FIXED_BILLS
          .filter((item) => item.name.toLowerCase() !== lowerName)
          .map((item) => ({ ...item }));
        newState.fixedBills = [firstBill, ...remainingTemplates];
      } else {
        newState.fixedBills = [firstBill];
        newState.annualBills = [];
      }

      cleanup();
      resolve(newState);
    };

    salaryInput.addEventListener('input', updateOnboardingSalaryPreview);
    budgetInput.addEventListener('input', updateOnboardingSalaryPreview);
    step1Form.addEventListener('submit', onStep1Submit);
    step2Form.addEventListener('submit', onStep2Submit);
    skipBtn?.addEventListener('click', onSkip);
    backBtn?.addEventListener('click', onBack);
  });
}

function promptLocalMigrationIfNeeded() {
  return new Promise((resolve) => {
    const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) {
      resolve(null);
      return;
    }
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      resolve(null);
      return;
    }
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.fixedBills)) {
      resolve(null);
      return;
    }

    const dialog = document.getElementById('migrateLocalDialog');
    if (!dialog || typeof dialog.showModal !== 'function') {
      resolve(null);
      return;
    }

    const confirmBtn = document.getElementById('confirmLocalMigrateBtn');
    const skipBtn = document.getElementById('skipLocalMigrateBtn');

    const finish = (useLocal) => {
      confirmBtn?.removeEventListener('click', onConfirm);
      skipBtn?.removeEventListener('click', onSkip);
      dialog.removeEventListener('cancel', onCancel);
      if (dialog.open) dialog.close();
      resolve(useLocal ? hydrateState(parsed) : null);
    };

    const onConfirm = () => finish(true);
    const onSkip = () => finish(false);
    const onCancel = (e) => {
      e.preventDefault();
      finish(false);
    };

    confirmBtn?.addEventListener('click', onConfirm);
    skipBtn?.addEventListener('click', onSkip);
    dialog.addEventListener('cancel', onCancel);
    dialog.showModal();
  });
}

async function handleAuthenticatedUser(user) {
  currentUser = user;
  updateAccountUi(user);

  if (appBootedForUid === user.uid) {
    showAppShell();
    return;
  }
  appBootedForUid = user.uid;

  syncConfig = loadSyncConfig();
  state = loadState();

  const cloud = window.FinanzplanCloud;
  if (cloud && cloud.isReady()) {
    try {
      const remoteData = await cloud.loadUserState(user.uid);
      if (remoteData) {
        state = mergeStates(state, hydrateState(remoteData));
        localStorage.setItem(getStorageKey(), JSON.stringify(state));
        showAppShell();
        renderApp();
      } else {
        const migrated = await promptLocalMigrationIfNeeded();
        if (migrated) {
          state = migrated;
          showToast('✓ Lokale Daten in dein Konto übernommen');
        } else {
          state = await runOnboardingWizard();
          showToast('✓ Einrichtung abgeschlossen – willkommen bei Finanzplan!');
        }
        state.updatedAt = Date.now();
        localStorage.setItem(getStorageKey(), JSON.stringify(state));
        showAppShell();
        renderApp();
        await cloud.saveUserStateNow(user.uid, state, user);
      }

      cloud.subscribeUserState(user.uid, (incoming) => {
        const merged = mergeStates(state, hydrateState(incoming));
        if (JSON.stringify(merged) !== JSON.stringify(state)) {
          state = merged;
          localStorage.setItem(getStorageKey(), JSON.stringify(state));
          renderApp();
        }
      });
    } catch (err) {
      console.warn('Firestore load/sync warning:', err);
      showAppShell();
      renderApp();
      showToast('Hinweis: Cloud-Daten konnten gerade nicht geladen werden.');
    }
  } else {
    showAppShell();
    renderApp();
  }
  await handleIncomingUrlParams();
  if (syncConfig.gistId && syncConfig.gistToken) {
    await pullFromGist({ silent: false });
  }
  if (!autoSyncStarted) {
    autoSyncStarted = true;
    startAutoSyncLoop();
  }
  triggerAppNotification({ force: false });
}

// ============================================================
// PROGNOSE / FINANZPLANUNG
// ============================================================

const PLAN_SHORT_MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
let activePlanFocusIndex = null;

function parsePlanDecimal(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  const cleaned = String(raw || '')
    .replace(/\s+/g, '')
    .replace(/€/g, '')
    .replace(/\./g, '')
    .replace(',', '.');
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : NaN;
}

function formatPlanMonthShort(monthKey) {
  const [y, m] = String(monthKey).split('-').map(Number);
  if (!y || !m) return monthKey;
  return `${PLAN_SHORT_MONTHS[m - 1]} ${String(y).slice(-2)}`;
}

function formatPlanPaydayDate(monthKey) {
  const [y, m] = String(monthKey).split('-').map(Number);
  const salaryDay = Math.min(28, Math.max(1, Number(state.settings.salaryDay) || 20));
  if (!y || !m) return monthKey;
  return `${String(salaryDay).padStart(2, '0')}.${String(m).padStart(2, '0')}.${y}`;
}

function getNextCycleMonthKey() {
  const baseKey = getTodayMonthKey();
  return shiftMonthKey(baseKey, 1);
}

function computeRecurringMonthlySurplus(pauseScalable) {
  const baseSalary = Number(state.settings.baseSalary) || 0;
  const monthlyBudget = Number.isFinite(Number(state.settings.monthlyBudget))
    ? Number(state.settings.monthlyBudget)
    : 500;
  const annualTotal = state.annualBills.reduce((acc, b) => acc + (Number(b.amount) || 0), 0);
  const annualMonthlyReserve = annualTotal / 12;

  let fixedMonthly = 0;
  let scalableMonthly = 0;

  for (const bill of state.fixedBills) {
    const amt = Number(bill.amount) || 0;
    const name = String(bill.name || '');
    const dayLabel = String(bill.dayLabel || '').trim();
    const rec = bill.recurrence || 'monthly';

    // Exclude one-off bills and undated tuition placeholders so they aren't repeated every month
    if (rec === 'once') continue;
    if (!dayLabel && /studiengeb/i.test(name)) continue;

    if (/scalable/i.test(name)) {
      scalableMonthly += amt;
      if (pauseScalable) continue;
    }

    if (rec === 'interval' && Number(bill.intervalDays) > 0) {
      fixedMonthly += amt * (365.25 / 12 / Number(bill.intervalDays));
    } else {
      fixedMonthly += amt;
    }
  }

  const surplus = Math.round((baseSalary - fixedMonthly - annualMonthlyReserve - monthlyBudget) * 100) / 100;
  return {
    surplus,
    baseSalary,
    monthlyBudget,
    fixedMonthly: Math.round(fixedMonthly * 100) / 100,
    annualMonthlyReserve: Math.round(annualMonthlyReserve * 100) / 100,
    scalableMonthly: Math.round(scalableMonthly * 100) / 100
  };
}

function computeForecast() {
  const plan = normalizePlan(state.plan);
  state.plan = plan;
  const recurring = computeRecurringMonthlySurplus(plan.pauseScalable);
  const firstMonthKey = getNextCycleMonthKey();
  const rows = [];

  let balBase = Number(plan.startCash) || 0;
  let balOpt = Number(plan.startCash) || 0;
  let goalBaseRow = null;
  let goalOptRow = null;

  rows.push({
    monthKey: null,
    label: 'Start',
    fullDate: 'Heute',
    surplus: 0,
    events: [],
    balBase: Math.round(balBase * 100) / 100,
    balOpt: Math.round(balOpt * 100) / 100
  });

  for (let i = 0; i < plan.horizonMonths; i += 1) {
    const mk = shiftMonthKey(firstMonthKey, i);
    const itemsInMonth = plan.items.filter((it) => it.monthKey === mk);

    let deltaBase = 0;
    let deltaOpt = 0;
    for (const it of itemsInMonth) {
      const signed = it.type === 'income' ? Number(it.amount) : -Number(it.amount);
      if (it.optional) {
        deltaOpt += signed;
      } else {
        deltaBase += signed;
        deltaOpt += signed;
      }
    }

    balBase = Math.round((balBase + recurring.surplus + deltaBase) * 100) / 100;
    balOpt = Math.round((balOpt + recurring.surplus + deltaOpt) * 100) / 100;

    const row = {
      monthKey: mk,
      label: formatPlanMonthShort(mk),
      fullDate: formatPlanPaydayDate(mk),
      surplus: recurring.surplus,
      events: itemsInMonth,
      balBase,
      balOpt
    };
    rows.push(row);

    if (!goalBaseRow && plan.targetAmount > 0 && balBase >= plan.targetAmount) {
      goalBaseRow = row;
    }
    if (!goalOptRow && plan.targetAmount > 0 && balOpt >= plan.targetAmount) {
      goalOptRow = row;
    }
  }

  return { plan, recurring, rows, goalBaseRow, goalOptRow };
}

function updatePlanFocusReadout(rows, idx) {
  const readout = document.getElementById('planChartTooltip');
  if (!readout) return;
  const row = rows[idx];
  if (!row) {
    readout.innerHTML = '<span class="plan-focus-hint">Punkt antippen oder mit Maus überfahren für Monatsdetails</span>';
    return;
  }
  const evText = row.events.length
    ? row.events
        .map((e) => `${e.type === 'income' ? '+' : '−'}${formatEUR(e.amount)} ${e.title}${e.optional ? ' (opt.)' : ''}`)
        .join(' · ')
    : row.monthKey
      ? 'Keine Sonderposten'
      : 'Ausgangswert (Start-Cash)';

  readout.innerHTML = `
    <strong>${escapeHtml(row.fullDate)}</strong>
    <span class="plan-focus-base">Basis: ${formatEUR(row.balBase)}</span>
    <span class="plan-focus-opt">+ Optional: ${formatEUR(row.balOpt)}</span>
    <span class="plan-focus-events">${escapeHtml(evText)}</span>
  `;
}

function renderPlanChart(forecast) {
  const svg = document.getElementById('planChartSvg');
  if (!svg) return;
  const { plan, rows } = forecast;

  const W = 760;
  const H = 270;
  const padL = 62;
  const padR = 24;
  const padT = 22;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const allVals = rows.flatMap((r) => [r.balBase, r.balOpt]);
  if (plan.targetAmount > 0) allVals.push(plan.targetAmount);
  allVals.push(0);

  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals, 1000);
  const minVal = rawMin < 0 ? Math.floor(rawMin / 1000) * 1000 : 0;
  const maxVal = Math.ceil((rawMax * 1.08) / 1000) * 1000;
  const span = Math.max(1000, maxVal - minVal);

  const xAt = (i) => padL + (rows.length > 1 ? (i / (rows.length - 1)) * plotW : 0);
  const yAt = (v) => padT + ((maxVal - v) / span) * plotH;

  // Grid ticks (~4-5 ticks)
  const stepOptions = [1000, 2000, 2500, 5000, 10000];
  let step = stepOptions.find((s) => span / s <= 5.5) || 10000;
  const gridParts = [];
  for (let v = minVal; v <= maxVal; v += step) {
    const y = yAt(v);
    const label = v === 0 ? '0 €' : `${Math.round(v / 100) / 10}k €`.replace('.', ',');
    gridParts.push(
      `<line class="${v === 0 ? 'chart-zero-line' : 'chart-grid-line'}" x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}"/>`,
      `<text class="chart-axis-label" x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end">${label}</text>`
    );
  }

  // Goal line
  let goalMarkup = '';
  if (plan.targetAmount > 0) {
    const gy = yAt(plan.targetAmount);
    const labelText = `${plan.targetLabel} (${Math.round(plan.targetAmount).toLocaleString('de-DE')} €)`;
    goalMarkup = `
      <line class="chart-goal-line" x1="${padL}" y1="${gy.toFixed(1)}" x2="${W - padR}" y2="${gy.toFixed(1)}"/>
      <text class="chart-goal-label" x="${padL + 6}" y="${Math.max(padT + 10, gy - 6).toFixed(1)}">${escapeHtml(labelText)}</text>
    `;
  }

  // Paths
  const basePts = rows.map((r, i) => `${xAt(i).toFixed(1)},${yAt(r.balBase).toFixed(1)}`);
  const optPts = rows.map((r, i) => `${xAt(i).toFixed(1)},${yAt(r.balOpt).toFixed(1)}`);
  const zeroY = yAt(Math.max(minVal, 0)).toFixed(1);
  const areaPath = `M ${xAt(0).toFixed(1)},${zeroY} L ${basePts.join(' L ')} L ${xAt(rows.length - 1).toFixed(1)},${zeroY} Z`;

  // X-axis labels & interactive points
  const xLabels = [];
  const dots = [];
  const hits = [];
  const colW = rows.length > 1 ? plotW / (rows.length - 1) : plotW;

  rows.forEach((r, i) => {
    const cx = xAt(i);
    const cyBase = yAt(r.balBase);
    const cyOpt = yAt(r.balOpt);
    const isActive = activePlanFocusIndex === i;

    xLabels.push(
      `<text class="chart-axis-label" x="${cx.toFixed(1)}" y="${H - 10}" text-anchor="middle">${escapeHtml(r.label)}</text>`
    );

    if (r.balOpt !== r.balBase) {
      dots.push(
        `<circle class="chart-dot chart-dot-opt${isActive ? ' chart-dot-active' : ''}" cx="${cx.toFixed(1)}" cy="${cyOpt.toFixed(1)}" r="${isActive ? 5 : 3.5}"/>`
      );
    }

    dots.push(
      `<circle class="chart-dot chart-dot-base${isActive ? ' chart-dot-active' : ''}" cx="${cx.toFixed(1)}" cy="${cyBase.toFixed(1)}" r="${isActive ? 5.5 : 4}"/>`
    );

    const hitX = Math.max(padL, cx - colW / 2);
    const hitW = Math.min(W - padR - hitX, colW);
    hits.push(
      `<rect class="chart-hit-target" data-plan-idx="${i}" x="${hitX.toFixed(1)}" y="${padT}" width="${Math.max(20, hitW).toFixed(1)}" height="${plotH}" tabindex="0" role="button" aria-label="${escapeHtml(r.fullDate)}: Basis ${formatEUR(r.balBase)}, mit Optional ${formatEUR(r.balOpt)}"/>`
    );
  });

  svg.innerHTML = `
    <title id="planChartTitle">Monatliche Vermögensentwicklung</title>
    <desc id="planChartDesc">Verlauf des freien Cash-Bestands mit Basis-Szenario, optionalen Einnahmen und Ziellinie.</desc>
    ${gridParts.join('')}
    ${goalMarkup}
    <path class="chart-area-base" d="${areaPath}"/>
    <polyline class="chart-line-opt" points="${optPts.join(' ')}"/>
    <polyline class="chart-line-base" points="${basePts.join(' ')}"/>
    ${dots.join('')}
    ${xLabels.join('')}
    ${hits.join('')}
  `;

  svg.querySelectorAll('[data-plan-idx]').forEach((el) => {
    const activate = () => {
      const idx = Number(el.getAttribute('data-plan-idx'));
      activePlanFocusIndex = idx;
      updatePlanFocusReadout(rows, idx);
    };
    el.addEventListener('pointerenter', activate);
    el.addEventListener('click', activate);
    el.addEventListener('focus', activate);
  });

  const defaultIdx = activePlanFocusIndex !== null && activePlanFocusIndex < rows.length ? activePlanFocusIndex : null;
  if (defaultIdx !== null) {
    updatePlanFocusReadout(rows, defaultIdx);
  } else {
    updatePlanFocusReadout(rows, -1);
  }
}

function renderPlanView() {
  if (!document.getElementById('view-plan')) return;
  const forecast = computeForecast();
  const { plan, recurring, rows, goalBaseRow, goalOptRow } = forecast;

  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  setTxt('planMonthlySurplus', formatEUR(recurring.surplus));
  setTxt(
    'planSurplusMeta',
    plan.pauseScalable && recurring.scalableMonthly > 0
      ? `inkl. ${formatEUR(recurring.scalableMonthly)} pausiertem Sparplan`
      : `Gehalt − Fixkosten − ${formatEUR(recurring.monthlyBudget)} Budget`
  );

  const baseGoalEl = document.getElementById('planGoalDateBase');
  if (baseGoalEl) {
    baseGoalEl.textContent = goalBaseRow ? goalBaseRow.fullDate : 'noch offen';
    baseGoalEl.classList.toggle('positive', Boolean(goalBaseRow));
  }
  setTxt(
    'planGoalMetaBase',
    goalBaseRow
      ? `Stand: ${formatEUR(goalBaseRow.balBase)}`
      : `nach ${plan.horizonMonths} Mon.: ${formatEUR(rows[rows.length - 1].balBase)}`
  );

  setTxt('planGoalDateOpt', goalOptRow ? goalOptRow.fullDate : 'noch offen');
  setTxt(
    'planGoalMetaOpt',
    goalOptRow
      ? `Stand: ${formatEUR(goalOptRow.balOpt)}`
      : `nach ${plan.horizonMonths} Mon.: ${formatEUR(rows[rows.length - 1].balOpt)}`
  );

  setTxt('planGoalLegendText', `${plan.targetLabel} (${formatEUR(plan.targetAmount)})`);
  const pauseToggle = document.getElementById('planPauseScalableToggle');
  if (pauseToggle) pauseToggle.checked = Boolean(plan.pauseScalable);

  setTxt('planHorizonHint', `${plan.horizonMonths} Zyklen ab ${rows[1]?.fullDate || ''}`);
  setTxt('planItemsSummary', `${plan.items.length} ${plan.items.length === 1 ? 'Posten' : 'Posten'}`);

  renderPlanChart(forecast);

  // Render planned one-off items
  const listEl = document.getElementById('planItemsList');
  if (listEl) {
    listEl.innerHTML = '';
    const sorted = [...plan.items].sort((a, b) => a.monthKey.localeCompare(b.monthKey) || a.title.localeCompare(b.title));
    if (sorted.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'sheet-empty';
      empty.textContent = 'Noch keine Einmalposten geplant. Tippe auf „Posten planen“, um Anschaffungen oder Einnahmen einzutragen.';
      listEl.appendChild(empty);
    } else {
      for (const item of sorted) {
        const li = document.createElement('li');
        li.className = 'plan-item-row';
        const isIncome = item.type === 'income';
        li.innerHTML = `
          <div class="plan-item-title-wrap">
            <span class="plan-item-title">${escapeHtml(item.title)}</span>
            ${item.optional ? '<span class="plan-badge plan-badge-opt">Optional</span>' : ''}
          </div>
          <span class="plan-item-month">${escapeHtml(formatPlanMonthShort(item.monthKey))}</span>
          <span class="plan-item-amount ${isIncome ? 'income' : 'expense'}">${isIncome ? '+' : '−'}${formatEUR(item.amount)}</span>
          <button type="button" class="icon-btn" data-edit-plan-item="${escapeHtml(item.id)}" aria-label="${escapeHtml(item.title)} bearbeiten">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 20h9"/>
              <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
            </svg>
          </button>
        `;
        listEl.appendChild(li);
      }
    }
  }

  // Render responsive table
  const tbody = document.getElementById('planTableBody');
  if (tbody) {
    tbody.innerHTML = '';
    for (const r of rows) {
      const tr = document.createElement('tr');
      const eventsHtml = r.events.length
        ? r.events
            .map((e) => `${e.type === 'income' ? '+' : '−'}${formatEUR(e.amount)} ${escapeHtml(e.title)}${e.optional ? ' (opt.)' : ''}`)
            .join('<br>')
        : r.monthKey
          ? '—'
          : 'Start-Cash';
      const baseHit = plan.targetAmount > 0 && r.balBase >= plan.targetAmount;
      const optHit = plan.targetAmount > 0 && r.balOpt >= plan.targetAmount;

      tr.innerHTML = `
        <th scope="row">${escapeHtml(r.fullDate)}</th>
        <td class="num-col">${r.monthKey ? `+${formatEUR(r.surplus)}` : '—'}</td>
        <td class="plan-table-events">${eventsHtml}</td>
        <td class="num-col ${baseHit ? 'plan-goal-hit' : ''}">${formatEUR(r.balBase)}</td>
        <td class="num-col ${optHit ? 'plan-goal-hit-opt' : ''}">${formatEUR(r.balOpt)}</td>
      `;
      tbody.appendChild(tr);
    }
  }
}

function bindPlanEvents() {
  const pauseToggle = document.getElementById('planPauseScalableToggle');
  pauseToggle?.addEventListener('change', () => {
    state.plan = normalizePlan(state.plan);
    state.plan.pauseScalable = pauseToggle.checked;
    saveState(true);
  });

  // Start & Ziel Dialog
  const settingsDialog = document.getElementById('planSettingsDialog');
  document.getElementById('editPlanSettingsBtn')?.addEventListener('click', () => {
    const plan = normalizePlan(state.plan);
    document.getElementById('planStartCashInput').value = String(plan.startCash).replace('.', ',');
    document.getElementById('planTargetAmountInput').value = String(plan.targetAmount).replace('.', ',');
    document.getElementById('planTargetLabelInput').value = plan.targetLabel || 'Sparziel';
    document.getElementById('planHorizonInput').value = String(plan.horizonMonths || 10);
    settingsDialog?.showModal();
  });
  document.getElementById('cancelPlanSettingsBtn')?.addEventListener('click', () => settingsDialog?.close());
  document.getElementById('planSettingsForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const startCash = parsePlanDecimal(document.getElementById('planStartCashInput').value);
    const targetAmount = parsePlanDecimal(document.getElementById('planTargetAmountInput').value);
    const targetLabel = document.getElementById('planTargetLabelInput').value.trim() || 'Ziel';
    const horizonMonths = Number(document.getElementById('planHorizonInput').value) || 10;
    if (!Number.isFinite(startCash) || !Number.isFinite(targetAmount) || targetAmount < 0) {
      showToast('Bitte gültige Beträge eingeben.');
      return;
    }
    state.plan = {
      ...normalizePlan(state.plan),
      startCash: Math.round(startCash * 100) / 100,
      targetAmount: Math.round(targetAmount * 100) / 100,
      targetLabel,
      horizonMonths
    };
    activePlanFocusIndex = null;
    settingsDialog?.close();
    saveState(true);
    showToast('✓ Prognose aktualisiert');
  });

  // Posten planen Dialog
  const itemDialog = document.getElementById('planItemDialog');
  const deleteBtn = document.getElementById('deletePlanItemBtn');

  function openPlanItemDialog(existing = null) {
    document.getElementById('planItemDialogTitle').textContent = existing ? 'Posten bearbeiten' : 'Posten planen';
    document.getElementById('planItemIdInput').value = existing ? existing.id : '';
    document.getElementById('planItemTitleInput').value = existing ? existing.title : '';
    document.getElementById('planItemTypeInput').value = existing ? existing.type : 'expense';
    document.getElementById('planItemAmountInput').value = existing ? String(existing.amount).replace('.', ',') : '';
    document.getElementById('planItemMonthInput').value = existing ? existing.monthKey : getNextCycleMonthKey();
    document.getElementById('planItemOptionalInput').checked = existing ? Boolean(existing.optional) : false;
    if (deleteBtn) deleteBtn.hidden = !existing;
    itemDialog?.showModal();
  }

  document.getElementById('addPlanItemBtn')?.addEventListener('click', () => openPlanItemDialog(null));
  document.getElementById('cancelPlanItemBtn')?.addEventListener('click', () => itemDialog?.close());

  document.getElementById('planItemsList')?.addEventListener('click', (e) => {
    const editBtn = e.target.closest('[data-edit-plan-item]');
    if (!editBtn) return;
    const id = editBtn.getAttribute('data-edit-plan-item');
    const found = normalizePlan(state.plan).items.find((it) => it.id === id);
    if (found) openPlanItemDialog(found);
  });

  deleteBtn?.addEventListener('click', () => {
    const id = document.getElementById('planItemIdInput').value;
    if (!id) return;
    state.plan = normalizePlan(state.plan);
    state.plan.items = state.plan.items.filter((it) => it.id !== id);
    if (!state.deletedIds.includes(id)) state.deletedIds.push(id);
    activePlanFocusIndex = null;
    itemDialog?.close();
    saveState(true);
    showToast('Posten entfernt');
  });

  document.getElementById('planItemForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const id = document.getElementById('planItemIdInput').value.trim();
    const title = document.getElementById('planItemTitleInput').value.trim();
    const type = document.getElementById('planItemTypeInput').value === 'income' ? 'income' : 'expense';
    const amount = parsePlanDecimal(document.getElementById('planItemAmountInput').value);
    const monthKey = document.getElementById('planItemMonthInput').value;
    const optional = document.getElementById('planItemOptionalInput').checked;

    if (!title || !Number.isFinite(amount) || amount <= 0 || !/^\d{4}-\d{2}$/.test(monthKey)) {
      showToast('Bitte alle Felder gültig ausfüllen.');
      return;
    }

    state.plan = normalizePlan(state.plan);
    const payload = {
      id: id || `plan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      type,
      amount: Math.round(amount * 100) / 100,
      monthKey,
      optional
    };

    const existingIdx = state.plan.items.findIndex((it) => it.id === payload.id);
    if (existingIdx >= 0) {
      state.plan.items[existingIdx] = payload;
    } else {
      state.plan.items.push(payload);
    }

    activePlanFocusIndex = null;
    itemDialog?.close();
    saveState(true);
    showToast(existingIdx >= 0 ? '✓ Posten aktualisiert' : '✓ Posten eingeplant');
  });
}

async function handleLogout() {
  const cloud = window.FinanzplanCloud;
  const toolsDialog = document.getElementById('toolsDialog');
  if (toolsDialog && toolsDialog.open) toolsDialog.close();
  appBootedForUid = null;
  currentUser = null;
  if (cloud) {
    try {
      await cloud.logout();
    } catch {
      // Ignore logout errors
    }
  }
  state = createInitialState();
  syncConfig = { gistId: '', gistToken: '' };
  renderApp();
  showAuthScreen({ configured: cloud ? cloud.isConfigured() : false });
  switchAuthTab('login');
  showToast('Du wurdest abgemeldet.');
}

function bindAuthUI() {
  document.getElementById('authTabLogin')?.addEventListener('click', () => switchAuthTab('login'));
  document.getElementById('authTabRegister')?.addEventListener('click', () => switchAuthTab('register'));

  // Show/hide password toggles
  document.querySelectorAll('[data-toggle-password]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-toggle-password');
      const input = targetId ? document.getElementById(targetId) : null;
      if (!input) return;
      const reveal = input.type === 'password';
      input.type = reveal ? 'text' : 'password';
      btn.textContent = reveal ? 'Verbergen' : 'Zeigen';
      btn.setAttribute('aria-pressed', String(reveal));
      btn.setAttribute('aria-label', reveal ? 'Passwort verbergen' : 'Passwort anzeigen');
    });
  });

  // Login submit
  document.getElementById('loginForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const cloud = window.FinanzplanCloud;
    if (!cloud || !cloud.isConfigured()) return;

    const email = document.getElementById('loginEmailInput').value.trim();
    const password = document.getElementById('loginPasswordInput').value;
    const submitBtn = document.getElementById('loginSubmitBtn');

    setAuthFeedback('');
    submitBtn.disabled = true;
    try {
      await cloud.login(email, password);
    } catch (err) {
      setAuthFeedback(cloud.mapAuthError(err), false);
    } finally {
      submitBtn.disabled = false;
    }
  });

  // Register submit
  document.getElementById('registerForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const cloud = window.FinanzplanCloud;
    if (!cloud || !cloud.isConfigured()) return;

    const displayName = document.getElementById('registerNameInput').value.trim();
    const email = document.getElementById('registerEmailInput').value.trim();
    const password = document.getElementById('registerPasswordInput').value;
    const submitBtn = document.getElementById('registerSubmitBtn');

    setAuthFeedback('');
    submitBtn.disabled = true;
    try {
      await cloud.register(email, password, displayName);
    } catch (err) {
      setAuthFeedback(cloud.mapAuthError(err), false);
    } finally {
      submitBtn.disabled = false;
    }
  });

  // Forgot password
  document.getElementById('forgotPasswordBtn')?.addEventListener('click', async () => {
    const cloud = window.FinanzplanCloud;
    if (!cloud || !cloud.isConfigured()) return;
    const email = document.getElementById('loginEmailInput').value.trim();
    if (!email) {
      setAuthFeedback('Bitte gib oben zuerst deine E-Mail-Adresse ein.', false);
      document.getElementById('loginEmailInput').focus();
      return;
    }
    try {
      await cloud.resetPassword(email);
      setAuthFeedback('Link zum Zurücksetzen des Passworts wurde per E-Mail versendet.', true);
    } catch (err) {
      setAuthFeedback(cloud.mapAuthError(err), false);
    }
  });

  // Logout triggers (desktop sidebar + settings dialog)
  document.getElementById('sidebarLogoutBtn')?.addEventListener('click', handleLogout);
  document.getElementById('toolLogoutTile')?.addEventListener('click', handleLogout);
}

function renderAffiliates() {
  const cfg = window.FINANZPLAN_MONETIZATION;
  if (!cfg || !Array.isArray(cfg.affiliates)) return;

  const landingGrid = document.getElementById('landingAffiliatesGrid');
  if (landingGrid) {
    landingGrid.innerHTML = cfg.affiliates
      .map((item) => {
        const hasUrl = Boolean(item.url && item.url.trim());
        const actionHtml = hasUrl
          ? `<a href="${escapeHtml(item.url)}" class="btn" target="_blank" rel="sponsored noopener noreferrer">${escapeHtml(item.cta)} &rarr;</a>`
          : `<span class="affiliate-placeholder-tag">Partnerlink folgt</span>`;
        return `
          <article class="landing-card affiliate-card">
            <div class="landing-card-badge">${escapeHtml(item.badge)}</div>
            <h3>${escapeHtml(item.title)}</h3>
            <p>${escapeHtml(item.desc)}</p>
            <div class="affiliate-card-action">${actionHtml}</div>
          </article>
        `;
      })
      .join('');
  }

  const dialogList = document.getElementById('dialogAffiliatesList');
  if (dialogList) {
    dialogList.innerHTML = cfg.affiliates
      .map((item) => {
        const hasUrl = Boolean(item.url && item.url.trim());
        const actionHtml = hasUrl
          ? `<a href="${escapeHtml(item.url)}" class="btn btn-primary" target="_blank" rel="sponsored noopener noreferrer">${escapeHtml(item.cta)} &rarr;</a>`
          : `<span class="affiliate-placeholder-tag">Link in monetization.js eintragen</span>`;
        return `
          <div class="code-step">
            <strong>${escapeHtml(item.badge)}: ${escapeHtml(item.title)}</strong>
            <p class="dialog-subtitle" style="margin-block: 0.25rem 0.55rem;">${escapeHtml(item.desc)}</p>
            ${actionHtml}
          </div>
        `;
      })
      .join('');
  }
}

function bindLandingAndMonetizationUI() {
  const cfg = window.FINANZPLAN_MONETIZATION;
  const mon = window.FinanzplanMonetization;

  renderAffiliates();

  // Dynamic Pro prices
  if (cfg && cfg.pro) {
    ['landingProMonthlyPrice', 'proDialogMonthlyPrice'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = cfg.pro.monthlyPrice;
    });
    ['landingProYearlyPrice', 'proDialogYearlyPrice'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = cfg.pro.yearlyPrice;
    });
  }

  // Landing -> Auth buttons
  document.querySelectorAll('[data-open-auth]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-open-auth') || 'login';
      const cloud = window.FinanzplanCloud;
      showAuthScreen({ configured: cloud ? cloud.isConfigured() : false });
      switchAuthTab(mode === 'register' ? 'register' : 'login');
    });
  });

  document.getElementById('backToLandingBtn')?.addEventListener('click', () => {
    showLandingScreen();
  });

  // Cookie Banner & Dialog
  const cookieBanner = document.getElementById('cookieBanner');
  const cookieDialog = document.getElementById('cookieDialog');
  const adsCheckbox = document.getElementById('consentAdsCheckbox');
  const analyticsCheckbox = document.getElementById('consentAnalyticsCheckbox');

  const openCookieSettings = () => {
    const toolsDialog = document.getElementById('toolsDialog');
    if (toolsDialog?.open) toolsDialog.close();
    const current = mon?.getConsent() || { ads: false, analytics: false };
    if (adsCheckbox) adsCheckbox.checked = Boolean(current.ads);
    if (analyticsCheckbox) analyticsCheckbox.checked = Boolean(current.analytics);
    cookieDialog?.showModal();
  };

  const applyConsentChoice = (ads, analytics) => {
    mon?.saveConsent({ ads, analytics });
    if (cookieBanner) cookieBanner.hidden = true;
    if (cookieDialog?.open) cookieDialog.close();
  };

  if (mon && mon.getConsent() === null && cookieBanner) {
    cookieBanner.hidden = false;
  }

  document.getElementById('cookieBannerRejectBtn')?.addEventListener('click', () => {
    applyConsentChoice(false, false);
    showToast('Nur technisch notwendige Speicherung aktiv.');
  });
  document.getElementById('cookieBannerAcceptBtn')?.addEventListener('click', () => {
    applyConsentChoice(true, true);
    showToast('Cookie-Einstellungen gespeichert.');
  });
  document.getElementById('cookieBannerSettingsBtn')?.addEventListener('click', openCookieSettings);
  document.querySelectorAll('[data-open-cookie-settings]').forEach((btn) => {
    btn.addEventListener('click', openCookieSettings);
  });
  document.getElementById('toolCookieTile')?.addEventListener('click', openCookieSettings);
  document.getElementById('closeCookieDialogBtn')?.addEventListener('click', () => cookieDialog?.close());
  document.getElementById('cookieRejectAllBtn')?.addEventListener('click', () => applyConsentChoice(false, false));
  document.getElementById('cookieAcceptAllBtn')?.addEventListener('click', () => applyConsentChoice(true, true));
  document.getElementById('cookieSaveBtn')?.addEventListener('click', () => {
    applyConsentChoice(Boolean(adsCheckbox?.checked), Boolean(analyticsCheckbox?.checked));
    showToast('Auswahl gespeichert.');
  });

  // Pro Dialog (Werbefrei)
  const proDialog = document.getElementById('proDialog');
  const proDemoBtn = document.getElementById('proDemoToggleBtn');
  const updateProDemoBtnLabel = () => {
    if (!proDemoBtn || !mon) return;
    proDemoBtn.textContent = mon.isProActive()
      ? 'Vorschau: Pro-Status deaktivieren'
      : 'Vorschau: Pro-Status lokal testen';
  };
  const openProDialog = () => {
    const toolsDialog = document.getElementById('toolsDialog');
    if (toolsDialog?.open) toolsDialog.close();
    updateProDemoBtnLabel();
    const hint = document.getElementById('proSetupHint');
    if (hint && cfg?.pro?.checkoutUrlMonthly && cfg?.pro?.checkoutUrlYearly) {
      hint.hidden = true;
    }
    proDialog?.showModal();
  };

  document.querySelectorAll('[data-open-pro]').forEach((btn) => btn.addEventListener('click', openProDialog));
  document.getElementById('toolProTile')?.addEventListener('click', openProDialog);
  document.getElementById('closeProDialogBtn')?.addEventListener('click', () => proDialog?.close());
  document.getElementById('proCloseBtn')?.addEventListener('click', () => proDialog?.close());

  document.getElementById('proCheckoutMonthlyBtn')?.addEventListener('click', () => {
    const url = cfg?.pro?.checkoutUrlMonthly;
    if (url) {
      window.open(url, '_blank', 'noopener,noreferrer');
    } else {
      showToast('Bitte zuerst checkoutUrlMonthly in monetization.js eintragen.');
    }
  });
  document.getElementById('proCheckoutYearlyBtn')?.addEventListener('click', () => {
    const url = cfg?.pro?.checkoutUrlYearly;
    if (url) {
      window.open(url, '_blank', 'noopener,noreferrer');
    } else {
      showToast('Bitte zuerst checkoutUrlYearly in monetization.js eintragen.');
    }
  });

  proDemoBtn?.addEventListener('click', () => {
    if (!cfg?.pro?.storageKey || !mon) return;
    const nextActive = !mon.isProActive();
    localStorage.setItem(cfg.pro.storageKey, JSON.stringify({ active: nextActive }));
    mon.applyAdState();
    updateProDemoBtnLabel();
    showToast(nextActive ? '✓ Pro-Vorschau aktiv: Werbung ausgeblendet.' : 'Pro-Vorschau beendet: Free-Ansicht aktiv.');
  });

  // Partners Dialog (Option B Affiliate)
  const partnersDialog = document.getElementById('partnersDialog');
  document.getElementById('toolPartnersTile')?.addEventListener('click', () => {
    const toolsDialog = document.getElementById('toolsDialog');
    if (toolsDialog?.open) toolsDialog.close();
    partnersDialog?.showModal();
  });
  document.getElementById('closePartnersDialogBtn')?.addEventListener('click', () => partnersDialog?.close());
}

function waitForFinanzplanCloud() {
  if (window.FinanzplanCloud) return Promise.resolve(window.FinanzplanCloud);
  return new Promise((resolve) => {
    window.addEventListener('finanzplan-cloud-ready', () => resolve(window.FinanzplanCloud), { once: true });
  });
}

// Initialize
document.addEventListener('DOMContentLoaded', async () => {
  setupModernDialogs();
  bindEvents();
  bindPlanEvents();
  bindAuthUI();
  bindLandingAndMonetizationUI();

  if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  const cloud = await waitForFinanzplanCloud();
  const initStatus = await cloud.ready;

  if (!initStatus.configured) {
    showLandingScreen();
    return;
  }

  if (initStatus.error) {
    showAuthScreen({ configured: true, errorMsg: initStatus.error });
    return;
  }

  cloud.onAuthChange((user) => {
    if (user) {
      handleAuthenticatedUser(user);
    } else {
      appBootedForUid = null;
      currentUser = null;
      showLandingScreen();
    }
  });
});


