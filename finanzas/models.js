/**
 * models.js — Modelos de datos, utilidades de moneda/fecha, árbol infinito de categorías
 * y catálogo de bancos de Bolivia para lectura de extractos bancarios (PDF/CSV).
 */

export const SYSTEM_ADJUSTMENTS_ID = 'sys_adjustments';
export const DEFAULT_EXCHANGE_RATE = 6.96;

export function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function generateId(prefix = 'id') {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatMoney(amount, currency = 'BOB', { signed = false } = {}) {
  const num = Number(amount) || 0;
  const abs = Math.abs(num);
  const formatted = abs.toLocaleString('es-BO', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const symbol = currency === 'USD' ? '$us' : 'Bs';
  if (num < 0) return `-${symbol} ${formatted}`;
  if (signed && num > 0) return `+${symbol} ${formatted}`;
  return `${symbol} ${formatted}`;
}

export function toBOB(amount, currency = 'BOB', exchangeRate = DEFAULT_EXCHANGE_RATE) {
  const num = Number(amount) || 0;
  if (currency === 'USD') {
    return round2(num * (Number(exchangeRate) || DEFAULT_EXCHANGE_RATE));
  }
  return round2(num);
}

export function formatDateTime(isoStr) {
  if (!isoStr) return '—';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return String(isoStr);
  const datePart = d.toLocaleDateString('es-BO', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const timePart = d.toLocaleTimeString('es-BO', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return `${datePart} · ${timePart}`;
}

export function toInputDateTime(isoStr) {
  const d = isoStr ? new Date(isoStr) : new Date();
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 16);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function getDateRangeBounds(range, customStart, customEnd, now = new Date()) {
  const endOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);

  if (range === 'week') {
    const day = now.getDay();
    const diffToMonday = day === 0 ? -6 : 1 - day;
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMonday);
    return { start: startOfDay(start), end: endOfDay(now) };
  }
  if (range === 'month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    return { start: startOfDay(start), end: endOfDay(now) };
  }
  if (range === 'last_month') {
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const end = new Date(now.getFullYear(), now.getMonth(), 0);
    return { start: startOfDay(start), end: endOfDay(end) };
  }
  if (range === 'year') {
    const start = new Date(now.getFullYear(), 0, 1);
    return { start: startOfDay(start), end: endOfDay(now) };
  }
  if (range === 'custom') {
    const start = customStart ? startOfDay(new Date(`${customStart}T12:00:00`)) : null;
    const end = customEnd ? endOfDay(new Date(`${customEnd}T12:00:00`)) : null;
    return { start, end };
  }
  return { start: null, end: null };
}

export const DEFAULT_CATEGORIES = [
  // GASTOS — Necesidades Básicas (4 niveles)
  { id: 'exp_necesidades', name: 'Necesidades Básicas', parentId: null, type: 'expense', color: '#2F7D63' },
  { id: 'exp_vivienda', name: 'Vivienda', parentId: 'exp_necesidades', type: 'expense', color: '#398F73' },
  { id: 'exp_alquiler', name: 'Alquiler', parentId: 'exp_vivienda', type: 'expense', color: '#45A082' },
  { id: 'exp_servicios', name: 'Servicios', parentId: 'exp_vivienda', type: 'expense', color: '#2E7E7E' },
  { id: 'exp_internet', name: 'Internet', parentId: 'exp_servicios', type: 'expense', color: '#3C9393' },
  { id: 'exp_luz', name: 'Electricidad (CRE)', parentId: 'exp_servicios', type: 'expense', color: '#4BA4A4' },
  { id: 'exp_agua', name: 'Agua (Saguapac)', parentId: 'exp_servicios', type: 'expense', color: '#5CB2B2' },
  { id: 'exp_celular', name: 'Plan Celular', parentId: 'exp_servicios', type: 'expense', color: '#6CC0C0' },
  { id: 'exp_limpieza', name: 'Limpieza del Hogar', parentId: 'exp_vivienda', type: 'expense', color: '#488D7B' },

  // Alimentación
  { id: 'exp_alimentacion', name: 'Alimentación', parentId: null, type: 'expense', color: '#B8843B' },
  { id: 'exp_super', name: 'Supermercado', parentId: 'exp_alimentacion', type: 'expense', color: '#C9974A' },
  { id: 'exp_mercado', name: 'Mercado Local', parentId: 'exp_alimentacion', type: 'expense', color: '#D3A45C' },
  { id: 'exp_almuerzos', name: 'Almuerzos', parentId: 'exp_alimentacion', type: 'expense', color: '#AA7834' },
  { id: 'exp_cafes', name: 'Cafés y Snacks', parentId: 'exp_alimentacion', type: 'expense', color: '#DCB270' },

  // Transporte
  { id: 'exp_transporte', name: 'Transporte', parentId: null, type: 'expense', color: '#356E9E' },
  { id: 'exp_micro_taxi', name: 'Micro / Trufi / Taxi', parentId: 'exp_transporte', type: 'expense', color: '#4580B2' },
  { id: 'exp_combustible', name: 'Combustible', parentId: 'exp_transporte', type: 'expense', color: '#5691C4' },
  { id: 'exp_apps_trans', name: 'Yango / InDrive', parentId: 'exp_transporte', type: 'expense', color: '#6BA2D1' },

  // Salud
  { id: 'exp_salud', name: 'Salud', parentId: null, type: 'expense', color: '#B34F38' },
  { id: 'exp_farmacia', name: 'Farmacia', parentId: 'exp_salud', type: 'expense', color: '#C1573D' },
  { id: 'exp_consultas', name: 'Consultas Médicas', parentId: 'exp_salud', type: 'expense', color: '#D16C54' },

  // Estilo de Vida
  { id: 'exp_estilo', name: 'Estilo de Vida', parentId: null, type: 'expense', color: '#706354' },
  { id: 'exp_salidas', name: 'Salidas y Restaurantes', parentId: 'exp_estilo', type: 'expense', color: '#857664' },
  { id: 'exp_suscripciones', name: 'Suscripciones Digitales', parentId: 'exp_estilo', type: 'expense', color: '#998874' },
  { id: 'exp_ropa', name: 'Ropa y Personal', parentId: 'exp_estilo', type: 'expense', color: '#AA9984' },

  // INGRESOS
  { id: 'inc_ingresos', name: 'Ingresos', parentId: null, type: 'income', color: '#5FA177' },
  { id: 'inc_sueldo', name: 'Sueldo', parentId: 'inc_ingresos', type: 'income', color: '#4E9267' },
  { id: 'inc_ventas', name: 'Ventas / Negocio', parentId: 'inc_ingresos', type: 'income', color: '#66B081' },
  { id: 'inc_freelance', name: 'Freelance / Consultoría', parentId: 'inc_ingresos', type: 'income', color: '#78BF92' },
  { id: 'inc_otros', name: 'Otros Ingresos', parentId: 'inc_ingresos', type: 'income', color: '#8CCDA3' },

  // SISTEMA — Conciliación (protegida)
  {
    id: SYSTEM_ADJUSTMENTS_ID,
    name: 'Ajustes / Comisiones no registradas',
    parentId: null,
    type: 'system',
    color: '#5E7886',
    protected: true,
  },
];

export function getCategoryById(categories, id) {
  return categories.find((c) => c.id === id) || null;
}

export function getCategoryPath(categories, id, separator = ' → ') {
  const parts = [];
  const visited = new Set();
  let current = getCategoryById(categories, id);
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    parts.unshift(current.name);
    current = current.parentId ? getCategoryById(categories, current.parentId) : null;
  }
  return parts.length ? parts.join(separator) : 'Sin categoría';
}

export function getCategoryAncestors(categories, id) {
  const chain = [];
  const visited = new Set();
  let current = getCategoryById(categories, id);
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    chain.unshift(current);
    current = current.parentId ? getCategoryById(categories, current.parentId) : null;
  }
  return chain;
}

export function getDescendantIds(categories, rootId) {
  const ids = [];
  const stack = [rootId];
  const visited = new Set();
  while (stack.length > 0) {
    const id = stack.pop();
    if (visited.has(id)) continue;
    visited.add(id);
    for (const child of categories.filter((c) => c.parentId === id)) {
      ids.push(child.id);
      stack.push(child.id);
    }
  }
  return ids;
}

export function buildCategoryTree(categories, typeFilter = null) {
  const list = typeFilter ? categories.filter((c) => c.type === typeFilter) : categories.slice();
  const map = new Map();
  for (const cat of list) map.set(cat.id, { ...cat, children: [] });
  const roots = [];
  for (const node of map.values()) {
    if (node.parentId && map.has(node.parentId)) map.get(node.parentId).children.push(node);
    else roots.push(node);
  }
  return roots;
}

export function normalizeCategoryCode(raw, maxLen = 3) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, maxLen);
}

export function getRootCategory(categories, id) {
  const ancestors = getCategoryAncestors(categories, id);
  return ancestors.length ? ancestors[0] : null;
}

export function getBranchCodePrefix(categories, id) {
  const root = getRootCategory(categories, id);
  if (!root) return '';
  const code = normalizeCategoryCode(root.code, 3);
  return code ? code.slice(0, 1) : '';
}

export function getFullCategoryCode(categories, id) {
  const cat = getCategoryById(categories, id);
  if (!cat || cat.type === 'system') return '';
  if (!cat.parentId) {
    const rootCode = normalizeCategoryCode(cat.code, 3);
    // 1-letter root code is a branch prefix only (never matched standalone to avoid false positives)
    return rootCode.length >= 2 ? rootCode : '';
  }
  const prefix = getBranchCodePrefix(categories, cat.id);
  if (prefix) {
    const suffix = normalizeCategoryCode(cat.code, 2);
    return suffix.length >= 1 ? `${prefix}${suffix}` : '';
  }
  const standalone = normalizeCategoryCode(cat.code, 3);
  return standalone.length >= 2 ? standalone : '';
}

export function matchCategoryByCode(categories, glosa, direction = null) {
  const raw = String(glosa || '');
  if (!raw.trim() || !Array.isArray(categories) || categories.length === 0) return null;

  const expectedType = direction === 'credit' ? 'income' : direction === 'debit' ? 'expense' : null;
  const codeMap = new Map();
  for (const cat of categories) {
    if (cat.type === 'system') continue;
    if (expectedType && cat.type !== expectedType) continue;
    const full = getFullCategoryCode(categories, cat.id);
    if (full.length >= 2 && full.length <= 3 && !codeMap.has(full)) {
      codeMap.set(full, cat);
    }
  }
  if (codeMap.size === 0) return null;

  const upper = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

  // Priority 1: explicitly tagged code like #ASU or [ASU]
  const taggedRx = /(?:^|[^A-Z0-9])(?:#([A-Z]{2,3})|\[([A-Z]{2,3})\])(?=$|[^A-Z])/g;
  let m;
  while ((m = taggedRx.exec(upper)) !== null) {
    const token = m[1] || m[2];
    if (codeMap.has(token)) {
      return { category: codeMap.get(token), code: token };
    }
  }

  // Priority 2: standalone 2-3 letter tokens (prefer 3-letter codes over 2-letter codes)
  const tokens = upper.split(/[^A-Z]+/).filter((t) => t.length >= 2 && t.length <= 3);
  let best = null;
  for (const token of tokens) {
    const cat = codeMap.get(token);
    if (!cat) continue;
    if (!best || token.length > best.code.length) {
      best = { category: cat, code: token };
      if (token.length === 3) return best;
    }
  }
  return best;
}

export function matchCategoryByExactCode(categories, rawCode, direction = null) {
  const code = normalizeCategoryCode(rawCode, 3);
  if (code.length < 2 || code.length > 3 || !Array.isArray(categories) || categories.length === 0) {
    return null;
  }
  const expectedType = direction === 'credit' ? 'income' : direction === 'debit' ? 'expense' : null;
  for (const cat of categories) {
    if (cat.type === 'system') continue;
    if (expectedType && cat.type !== expectedType) continue;
    if (getFullCategoryCode(categories, cat.id) === code) {
      return { category: cat, code };
    }
  }
  return null;
}

export function matchQuickCodeForTransaction(quickCodes, tx, { maxAfterMinutes = 45, maxBeforeMinutes = 5 } = {}) {
  if (!Array.isArray(quickCodes) || !quickCodes.length || !tx || !tx.date) return null;
  // Si el extracto no trae hora real (queda a medianoche exacta), no se cruza por hora
  const dateStr = String(tx.date);
  if (/T00:00:00(?:Z|[+-]\d{2}:\d{2})?$/.test(dateStr)) return null;
  const txMs = Date.parse(dateStr);
  if (!Number.isFinite(txMs)) return null;

  const afterMs = Math.max(1, Number(maxAfterMinutes) || 45) * 60000;
  const beforeMs = Math.max(0, Number(maxBeforeMinutes) || 5) * 60000;

  let best = null;
  let bestDelta = Infinity;
  let bestIsAfter = false;

  for (const qc of quickCodes) {
    if (!qc || qc.matchedTxId) continue;
    const qcMs = Number(qc.at);
    if (!Number.isFinite(qcMs)) continue;
    const delta = qcMs - txMs;
    if (delta < -beforeMs || delta > afterMs) continue;
    const isAfter = delta >= 0;
    const absDelta = Math.abs(delta);
    const better = !best
      || (isAfter && !bestIsAfter)
      || (isAfter === bestIsAfter && absDelta < bestDelta);
    if (better) {
      best = qc;
      bestDelta = absDelta;
      bestIsAfter = isAfter;
    }
  }
  return best;
}

function normalizeMatchText(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function normalizeCategoryKeywords(raw) {
  const list = Array.isArray(raw)
    ? raw
    : String(raw || '').split(/[,;\n]+/);
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const clean = String(item || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const norm = normalizeMatchText(clean);
    if (norm.length < 2 || seen.has(norm)) continue;
    seen.add(norm);
    out.push(clean);
  }
  return out;
}

export function matchCategoryByKeyword(categories, glosa, direction = null) {
  const normGlosa = normalizeMatchText(glosa);
  if (!normGlosa || !Array.isArray(categories) || categories.length === 0) return null;

  const expectedType = direction === 'credit' ? 'income' : direction === 'debit' ? 'expense' : null;
  let best = null;

  for (const cat of categories) {
    if (cat.type === 'system') continue;
    if (expectedType && cat.type !== expectedType) continue;
    const keywords = Array.isArray(cat.keywords) ? cat.keywords : [];
    for (const kw of keywords) {
      const normKw = normalizeMatchText(kw);
      if (normKw.length < 2) continue;
      let matched = false;
      if (normKw.length <= 3) {
        const rx = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(normKw)}(?=$|[^a-z0-9])`);
        matched = rx.test(normGlosa);
      } else {
        matched = normGlosa.includes(normKw);
      }
      if (matched && (!best || normKw.length > best.normLen)) {
        best = { category: cat, keyword: kw, matchedBy: 'keyword', normLen: normKw.length };
      }
    }
  }

  return best ? { category: best.category, keyword: best.keyword, matchedBy: 'keyword' } : null;
}

export function normalizeAccountRuleKey(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  return digits.length >= 6 && digits.length <= 20 ? digits : '';
}

function isDateLikeToken(rawToken, digits) {
  const t = String(rawToken || '').trim();
  if (/^\d{2}[\/\-]\d{2}[\/\-]\d{4}$/.test(t) || /^\d{4}[\/\-]\d{2}[\/\-]\d{2}$/.test(t)) return true;
  if (digits.length === 8) {
    const d1 = Number(digits.slice(0, 2));
    const m1 = Number(digits.slice(2, 4));
    const y1 = Number(digits.slice(4, 8));
    if (d1 >= 1 && d1 <= 31 && m1 >= 1 && m1 <= 12 && y1 >= 1990 && y1 <= 2099) return true;
    const y2 = Number(digits.slice(0, 4));
    const m2 = Number(digits.slice(4, 6));
    const d2 = Number(digits.slice(6, 8));
    if (y2 >= 1990 && y2 <= 2099 && m2 >= 1 && m2 <= 12 && d2 >= 1 && d2 <= 31) return true;
  }
  return false;
}

export function extractCounterpartyAccount(glosa, ownAccountNumber = '') {
  const raw = String(glosa || '');
  if (!raw.trim()) return null;
  const ownDigits = normalizeAccountRuleKey(ownAccountNumber);

  const accept = (token) => {
    const display = String(token || '').replace(/\s+/g, '').replace(/^-+|-+$/g, '');
    const key = normalizeAccountRuleKey(display);
    if (!key) return null;
    if (ownDigits && key === ownDigits) return null;
    if (isDateLikeToken(display, key)) return null;
    return { key, display };
  };

  // Priority 1: explicit account label (CTA / CUENTA / C/A / NRO CTA)
  const explicitRx = /(?:NRO\.?\s*(?:DE\s*)?)?(?:CTA\.?|CUENTA|C\/A|CAJA\s*AHORRO)\s*(?:ORIG\.?|DEST\.?|DE|A)?\s*[:#№\-]?\s*([0-9][0-9\-]{5,24}[0-9])/gi;
  let m;
  while ((m = explicitRx.exec(raw)) !== null) {
    const res = accept(m[1]);
    if (res) return res;
  }

  // Priority 2: hyphenated Bolivian account number (e.g. 701-51234567-3-89, 1051-1234567, 1-0000012345678)
  const hyphenRx = /(?<![\d-])(\d{1,5}(?:-\d{1,12}){1,3})(?![\d-])/g;
  while ((m = hyphenRx.exec(raw)) !== null) {
    const digits = m[1].replace(/\D/g, '');
    if (digits.length < 7) continue;
    const res = accept(m[1]);
    if (res) return res;
  }

  // Priority 3: standalone long digit run (8-20 digits)
  const plainRx = /(?<![\d-])(\d{8,20})(?![\d-])/g;
  while ((m = plainRx.exec(raw)) !== null) {
    const res = accept(m[1]);
    if (res) return res;
  }

  return null;
}

export function matchCategoryByAccountRule(categories, accountRules, glosa, direction = null, ownAccountNumber = '') {
  if (!Array.isArray(accountRules) || accountRules.length === 0 || !String(glosa || '').trim()) return null;
  const expectedDir = direction === 'credit' ? 'credit' : direction === 'debit' ? 'debit' : null;
  const relevant = accountRules.filter((r) => r && r.accountKey && r.categoryId && (!expectedDir || r.direction === expectedDir));
  if (!relevant.length) return null;

  const extracted = extractCounterpartyAccount(glosa, ownAccountNumber);
  if (extracted) {
    const exact = relevant.find((r) => r.accountKey === extracted.key);
    if (exact) {
      const cat = getCategoryById(categories, exact.categoryId);
      if (cat && cat.type !== 'system') {
        return { category: cat, accountKey: exact.accountKey, accountDisplay: exact.accountDisplay || extracted.display, matchedBy: 'account' };
      }
    }
  }

  // Fallback: check if any saved accountKey appears in glosa (ignoring hyphens/spaces between digits)
  const compactDigitsTokens = String(glosa || '')
    .replace(/(\d)[\-\s]+(?=\d)/g, '$1')
    .match(/\d{6,20}/g) || [];
  if (compactDigitsTokens.length) {
    const ownDigits = normalizeAccountRuleKey(ownAccountNumber);
    const tokenSet = new Set(compactDigitsTokens.filter((d) => !ownDigits || d !== ownDigits));
    for (const rule of relevant) {
      if (tokenSet.has(rule.accountKey)) {
        const cat = getCategoryById(categories, rule.categoryId);
        if (cat && cat.type !== 'system') {
          return { category: cat, accountKey: rule.accountKey, accountDisplay: rule.accountDisplay || rule.accountKey, matchedBy: 'account' };
        }
      }
    }
  }

  return null;
}

export function matchCategoryAuto(categories, glosa, direction = null, { accountRules = [], ownAccountNumber = '' } = {}) {
  const byCode = matchCategoryByCode(categories, glosa, direction);
  if (byCode) {
    return { category: byCode.category, code: byCode.code, keyword: null, account: null, matchedBy: 'code', label: byCode.code };
  }
  const byAcc = matchCategoryByAccountRule(categories, accountRules, glosa, direction, ownAccountNumber);
  if (byAcc) {
    return { category: byAcc.category, code: null, keyword: null, account: byAcc.accountDisplay, matchedBy: 'account', label: byAcc.accountDisplay };
  }
  const byKw = matchCategoryByKeyword(categories, glosa, direction);
  if (byKw) {
    return { category: byKw.category, code: null, keyword: byKw.keyword, account: null, matchedBy: 'keyword', label: byKw.keyword };
  }
  return null;
}

export function flattenCategoryOptions(categories, { types = ['expense', 'income', 'system'], excludeIds = [] } = {}) {
  const exclude = new Set(excludeIds);
  const filtered = categories.filter((c) => types.includes(c.type) && !exclude.has(c.id));
  const out = [];
  const visit = (parentId, depth) => {
    const children = filtered
      .filter((c) => (c.parentId || null) === parentId)
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
    for (const child of children) {
      out.push({
        id: child.id,
        name: child.name,
        type: child.type,
        depth,
        path: getCategoryPath(categories, child.id),
        color: child.color,
        code: normalizeCategoryCode(child.code, 3),
        fullCode: getFullCategoryCode(categories, child.id),
        protected: Boolean(child.protected),
      });
      visit(child.id, depth + 1);
    }
  };
  visit(null, 0);
  for (const item of filtered) {
    if (!out.some((o) => o.id === item.id)) {
      out.push({
        id: item.id,
        name: item.name,
        type: item.type,
        depth: 0,
        path: getCategoryPath(categories, item.id),
        color: item.color,
        code: normalizeCategoryCode(item.code, 3),
        fullCode: getFullCategoryCode(categories, item.id),
        protected: Boolean(item.protected),
      });
    }
  }
  return out;
}

/* Catálogo visual de bancos de Bolivia para extractos bancarios */
export const BOLIVIAN_BANKS = [
  { code: 'bcp', name: 'Banco de Crédito BCP', shortCode: 'BCP', color: '#002A8D', patterns: ['bcp', 'banco de credito', 'banco de crédito', 'extracto de cuenta por mes'] },
  { code: 'bg', name: 'Banco Ganadero', shortCode: 'BG', color: '#2F7D63', patterns: ['banco ganadero', 'ganamovil', 'ganamóvil', 'gananet', 'bg.com.bo'] },
  { code: 'bnb', name: 'BNB', shortCode: 'BNB', color: '#356E9E', patterns: ['banco nacional de bolivia', 'bnb'] },
  { code: 'bmsc', name: 'Mercantil Santa Cruz', shortCode: 'BMSC', color: '#458A5E', patterns: ['mercantil santa cruz', 'bmsc'] },
  { code: 'bisa', name: 'Banco BISA', shortCode: 'BISA', color: '#3B6E8C', patterns: ['banco bisa', 'ebisa', 'e-bisa', 'bisa'] },
  { code: 'union', name: 'Banco Unión', shortCode: 'UNI', color: '#2E6A8A', patterns: ['banco union', 'banco unión', 'unimovil', 'unimóvil', 'uninet'] },
  { code: 'baneco', name: 'Banco Económico', shortCode: 'BEC', color: '#B85D3B', patterns: ['banco economico', 'banco económico', 'baneco'] },
  { code: 'bancosol', name: 'BancoSol', shortCode: 'SOL', color: '#B8843B', patterns: ['bancosol', 'banco solidario', 'altoke'] },
  { code: 'fie', name: 'Banco FIE', shortCode: 'FIE', color: '#7D4E8C', patterns: ['banco fie', 'fienet', 'fie'] },
  { code: 'generic', name: 'Banco (Extracto)', shortCode: 'BCO', color: '#5E7886', patterns: [] },
];

export function getBankMeta(code) {
  return BOLIVIAN_BANKS.find((b) => b.code === code) || BOLIVIAN_BANKS[BOLIVIAN_BANKS.length - 1];
}

