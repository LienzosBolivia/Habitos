/**
 * models.js — Modelos de datos, moneda/fecha, árbol infinito de categorías,
 * cuentas por defecto y reglas para bancos bolivianos (Bitácora · Finanzas).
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

/* Paleta armonizada con Bitácora (alta legibilidad sobre ink-navy) */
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

  // Alimentación (Latón / Ámbar)
  { id: 'exp_alimentacion', name: 'Alimentación', parentId: null, type: 'expense', color: '#B8843B' },
  { id: 'exp_super', name: 'Supermercado', parentId: 'exp_alimentacion', type: 'expense', color: '#C9974A' },
  { id: 'exp_mercado', name: 'Mercado Local', parentId: 'exp_alimentacion', type: 'expense', color: '#D3A45C' },
  { id: 'exp_almuerzos', name: 'Almuerzos', parentId: 'exp_alimentacion', type: 'expense', color: '#AA7834' },
  { id: 'exp_cafes', name: 'Cafés y Snacks', parentId: 'exp_alimentacion', type: 'expense', color: '#DCB270' },

  // Transporte (Azul marítimo)
  { id: 'exp_transporte', name: 'Transporte', parentId: null, type: 'expense', color: '#356E9E' },
  { id: 'exp_micro_taxi', name: 'Micro / Trufi / Taxi', parentId: 'exp_transporte', type: 'expense', color: '#4580B2' },
  { id: 'exp_combustible', name: 'Combustible', parentId: 'exp_transporte', type: 'expense', color: '#5691C4' },
  { id: 'exp_apps_trans', name: 'Yango / InDrive', parentId: 'exp_transporte', type: 'expense', color: '#6BA2D1' },

  // Salud (Terracota Bitácora)
  { id: 'exp_salud', name: 'Salud', parentId: null, type: 'expense', color: '#B34F38' },
  { id: 'exp_farmacia', name: 'Farmacia', parentId: 'exp_salud', type: 'expense', color: '#C1573D' },
  { id: 'exp_consultas', name: 'Consultas Médicas', parentId: 'exp_salud', type: 'expense', color: '#D16C54' },

  // Estilo de Vida (Bronce / Arena)
  { id: 'exp_estilo', name: 'Estilo de Vida', parentId: null, type: 'expense', color: '#706354' },
  { id: 'exp_salidas', name: 'Salidas y Restaurantes', parentId: 'exp_estilo', type: 'expense', color: '#857664' },
  { id: 'exp_suscripciones', name: 'Suscripciones Digitales', parentId: 'exp_estilo', type: 'expense', color: '#998874' },
  { id: 'exp_ropa', name: 'Ropa y Personal', parentId: 'exp_estilo', type: 'expense', color: '#AA9984' },

  // INGRESOS (Salvia Bitácora)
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
    const children = categories.filter((c) => c.parentId === id);
    for (const child of children) {
      ids.push(child.id);
      stack.push(child.id);
    }
  }
  return ids;
}

export function buildCategoryTree(categories, typeFilter = null) {
  const list = typeFilter
    ? categories.filter((c) => c.type === typeFilter)
    : categories.slice();
  const map = new Map();
  for (const cat of list) {
    map.set(cat.id, { ...cat, children: [] });
  }
  const roots = [];
  for (const node of map.values()) {
    if (node.parentId && map.has(node.parentId)) {
      map.get(node.parentId).children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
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
        protected: Boolean(item.protected),
      });
    }
  }
  return out;
}

export const DEFAULT_ACCOUNTS = [
  { id: 'acc_bg_bob', name: 'Banco Ganadero', shortCode: 'BG', type: 'bank', currency: 'BOB', initialBalance: 0, color: '#2F7D63', lastReconciledAt: null },
  { id: 'acc_bnb_bob', name: 'BNB', shortCode: 'BNB', type: 'bank', currency: 'BOB', initialBalance: 0, color: '#356E9E', lastReconciledAt: null },
  { id: 'acc_bmsc_bob', name: 'Mercantil Santa Cruz', shortCode: 'BMSC', type: 'bank', currency: 'BOB', initialBalance: 0, color: '#458A5E', lastReconciledAt: null },
  { id: 'acc_bg_usd', name: 'Ganadero Ahorro USD', shortCode: 'BG$', type: 'bank', currency: 'USD', initialBalance: 0, color: '#3B6E8C', lastReconciledAt: null },
  { id: 'acc_cash_bob', name: 'Billetera de Efectivo', shortCode: 'EF', type: 'cash', currency: 'BOB', initialBalance: 0, color: '#A87B3C', lastReconciledAt: null },
];

export const DEFAULT_BANK_RULES = [
  {
    id: 'rule_bg',
    name: 'Banco Ganadero',
    senderPatterns: ['notificaciones@bg.com.bo', '@bg.com.bo'],
    accountId: 'acc_bg_bob',
    usdAccountId: 'acc_bg_usd',
    debitKeywords: ['débito', 'debito', 'retiro', 'compra', 'pago', 'consumo', 'envío', 'envio', 'transferencia enviada', 'qr pagado', 'cargo'],
    creditKeywords: ['abono', 'depósito', 'deposito', 'acreditación', 'acreditacion', 'ingreso', 'recepción', 'recepcion', 'transferencia recibida', 'qr recibido'],
    atmKeywords: ['cajero', 'atm', 'retiro en efectivo', 'dispensador', 'retiro cajero'],
    amountRegex: '(?:monto|importe|total|valor|por)?\\s*:?\\s*(Bs\\.?|BOB|USD|\\$us|US\\$|\\$)\\s*([0-9]{1,3}(?:[.,][0-9]{3})*(?:[.,][0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?)',
    glosaRegex: '(?:glosa|concepto|detalle|descripción|descripcion|establecimiento|comercio|referencia)\\s*[:\\-]\\s*([^\\n\\r]{2,120})',
    enabled: true,
  },
  {
    id: 'rule_bnb',
    name: 'BNB (Banco Nacional de Bolivia)',
    senderPatterns: ['notificaciones@bnb.com.bo', '@bnb.com.bo'],
    accountId: 'acc_bnb_bob',
    usdAccountId: null,
    debitKeywords: ['débito', 'debito', 'retiro', 'pago', 'compra', 'consumo', 'cargo', 'envío', 'envio', 'transferencia realizada'],
    creditKeywords: ['abono', 'depósito', 'deposito', 'crédito', 'credito', 'acreditación', 'acreditacion', 'recibiste', 'recepción', 'recepcion'],
    atmKeywords: ['cajero', 'atm', 'retiro en efectivo', 'dispensador'],
    amountRegex: '(?:monto|importe|total|valor|por)?\\s*:?\\s*(Bs\\.?|BOB|USD|\\$us|US\\$|\\$)\\s*([0-9]{1,3}(?:[.,][0-9]{3})*(?:[.,][0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?)',
    glosaRegex: '(?:glosa|concepto|detalle|descripción|descripcion|comercio|beneficiario|referencia)\\s*[:\\-]\\s*([^\\n\\r]{2,120})',
    enabled: true,
  },
  {
    id: 'rule_bmsc',
    name: 'Banco Mercantil Santa Cruz',
    senderPatterns: ['notificaciones@bmsc.com.bo', '@bmsc.com.bo'],
    accountId: 'acc_bmsc_bob',
    usdAccountId: null,
    debitKeywords: ['débito', 'debito', 'retiro', 'pago', 'compra', 'consumo', 'cargo', 'transferencia enviada'],
    creditKeywords: ['abono', 'depósito', 'deposito', 'crédito', 'credito', 'acreditación', 'acreditacion', 'transferencia recibida'],
    atmKeywords: ['cajero', 'atm', 'retiro en efectivo', 'dispensador'],
    amountRegex: '(?:monto|importe|total|valor|por)?\\s*:?\\s*(Bs\\.?|BOB|USD|\\$us|US\\$|\\$)\\s*([0-9]{1,3}(?:[.,][0-9]{3})*(?:[.,][0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?)',
    glosaRegex: '(?:glosa|concepto|detalle|descripción|descripcion|comercio|referencia)\\s*[:\\-]\\s*([^\\n\\r]{2,120})',
    enabled: true,
  },
  {
    id: 'rule_bisa',
    name: 'Banco Bisa',
    senderPatterns: ['@bisa.com'],
    accountId: null,
    usdAccountId: null,
    debitKeywords: ['débito', 'debito', 'retiro', 'pago', 'compra', 'consumo', 'cargo'],
    creditKeywords: ['abono', 'depósito', 'deposito', 'crédito', 'credito', 'acreditación', 'acreditacion'],
    atmKeywords: ['cajero', 'atm', 'retiro en efectivo'],
    amountRegex: '(?:monto|importe|total|valor)?\\s*:?\\s*(Bs\\.?|BOB|USD|\\$us|US\\$|\\$)\\s*([0-9]{1,3}(?:[.,][0-9]{3})*(?:[.,][0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?)',
    glosaRegex: '(?:glosa|concepto|detalle|descripción|descripcion|referencia)\\s*[:\\-]\\s*([^\\n\\r]{2,120})',
    enabled: true,
  },
  {
    id: 'rule_union',
    name: 'Banco Unión',
    senderPatterns: ['@bancounion.com.bo'],
    accountId: null,
    usdAccountId: null,
    debitKeywords: ['débito', 'debito', 'retiro', 'pago', 'compra', 'consumo', 'cargo'],
    creditKeywords: ['abono', 'depósito', 'deposito', 'crédito', 'credito', 'acreditación', 'acreditacion'],
    atmKeywords: ['cajero', 'atm', 'retiro en efectivo'],
    amountRegex: '(?:monto|importe|total|valor)?\\s*:?\\s*(Bs\\.?|BOB|USD|\\$us|US\\$|\\$)\\s*([0-9]{1,3}(?:[.,][0-9]{3})*(?:[.,][0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?)',
    glosaRegex: '(?:glosa|concepto|detalle|descripción|descripcion|referencia)\\s*[:\\-]\\s*([^\\n\\r]{2,120})',
    enabled: true,
  },
  {
    id: 'rule_baneco',
    name: 'Banco Económico',
    senderPatterns: ['@baneco.com.bo'],
    accountId: null,
    usdAccountId: null,
    debitKeywords: ['débito', 'debito', 'retiro', 'pago', 'compra', 'consumo', 'cargo'],
    creditKeywords: ['abono', 'depósito', 'deposito', 'crédito', 'credito', 'acreditación', 'acreditacion'],
    atmKeywords: ['cajero', 'atm', 'retiro en efectivo'],
    amountRegex: '(?:monto|importe|total|valor)?\\s*:?\\s*(Bs\\.?|BOB|USD|\\$us|US\\$|\\$)\\s*([0-9]{1,3}(?:[.,][0-9]{3})*(?:[.,][0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?)',
    glosaRegex: '(?:glosa|concepto|detalle|descripción|descripcion|referencia)\\s*[:\\-]\\s*([^\\n\\r]{2,120})',
    enabled: true,
  },
  {
    id: 'rule_bancosol',
    name: 'BancoSol',
    senderPatterns: ['@bancosol.com.bo'],
    accountId: null,
    usdAccountId: null,
    debitKeywords: ['débito', 'debito', 'retiro', 'pago', 'compra', 'consumo', 'cargo'],
    creditKeywords: ['abono', 'depósito', 'deposito', 'crédito', 'credito', 'acreditación', 'acreditacion'],
    atmKeywords: ['cajero', 'atm', 'retiro en efectivo'],
    amountRegex: '(?:monto|importe|total|valor)?\\s*:?\\s*(Bs\\.?|BOB|USD|\\$us|US\\$|\\$)\\s*([0-9]{1,3}(?:[.,][0-9]{3})*(?:[.,][0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?)',
    glosaRegex: '(?:glosa|concepto|detalle|descripción|descripcion|referencia)\\s*[:\\-]\\s*([^\\n\\r]{2,120})',
    enabled: true,
  },
];
