/**
 * models.js — Modelos de datos, utilidades de moneda/fecha, árbol infinito de categorías
 * y reglas por defecto para apps móviles bancarias y billeteras de Bolivia.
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
      out.push({ id: item.id, name: item.name, type: item.type, depth: 0, path: getCategoryPath(categories, item.id), color: item.color, protected: Boolean(item.protected) });
    }
  }
  return out;
}

const DEFAULT_AMOUNT_RX = '(?:monto|importe|total|valor|por)?\\s*:?\\s*(Bs\\.?|BOB|USD|\\$us|US\\$|\\$)\\s*([0-9]{1,3}(?:[.,][0-9]{3})*(?:[.,][0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?)';
const DEFAULT_GLOSA_RX = '(?:glosa|concepto|detalle|descripción|descripcion|establecimiento|comercio|beneficiario|referencia)\\s*[:\\-]\\s*([^\\n\\r]{2,120})';
const DEFAULT_DEBIT_KW = ['débito', 'debito', 'retiro', 'compra', 'pago', 'consumo', 'envío', 'envio', 'transferencia enviada', 'qr pagado', 'cargo', 'pagaste', 'enviaste'];
const DEFAULT_CREDIT_KW = ['abono', 'depósito', 'deposito', 'acreditación', 'acreditacion', 'ingreso', 'recepción', 'recepcion', 'transferencia recibida', 'qr recibido', 'recibiste', 'crédito', 'credito'];
const DEFAULT_ATM_KW = ['cajero', 'atm', 'retiro en efectivo', 'dispensador', 'retiro cajero'];

/* Reglas por app móvil bancaria / billetera de Bolivia */
export const DEFAULT_BANK_RULES = [
  { id: 'rule_bnb', name: 'BNB Móvil', color: '#356E9E', appPatterns: ['bnb', 'bo.com.bnb'], debitKeywords: DEFAULT_DEBIT_KW, creditKeywords: DEFAULT_CREDIT_KW, atmKeywords: DEFAULT_ATM_KW, amountRegex: DEFAULT_AMOUNT_RX, glosaRegex: DEFAULT_GLOSA_RX, enabled: true },
  { id: 'rule_bg', name: 'GanaMóvil (Banco Ganadero)', color: '#2F7D63', appPatterns: ['ganamovil', 'ganadero', 'bg.com.bo', 'com.bg'], debitKeywords: DEFAULT_DEBIT_KW, creditKeywords: DEFAULT_CREDIT_KW, atmKeywords: DEFAULT_ATM_KW, amountRegex: DEFAULT_AMOUNT_RX, glosaRegex: DEFAULT_GLOSA_RX, enabled: true },
  { id: 'rule_bmsc', name: 'Mercantil Santa Cruz', color: '#458A5E', appPatterns: ['bmsc', 'mercantil'], debitKeywords: DEFAULT_DEBIT_KW, creditKeywords: DEFAULT_CREDIT_KW, atmKeywords: DEFAULT_ATM_KW, amountRegex: DEFAULT_AMOUNT_RX, glosaRegex: DEFAULT_GLOSA_RX, enabled: true },
  { id: 'rule_bisa', name: 'e-Bisa (Banco Bisa)', color: '#3B6E8C', appPatterns: ['ebisa', 'bisa'], debitKeywords: DEFAULT_DEBIT_KW, creditKeywords: DEFAULT_CREDIT_KW, atmKeywords: DEFAULT_ATM_KW, amountRegex: DEFAULT_AMOUNT_RX, glosaRegex: DEFAULT_GLOSA_RX, enabled: true },
  { id: 'rule_union', name: 'UNImóvil (Banco Unión)', color: '#2E6A8A', appPatterns: ['unimovil', 'uninet', 'bancounion', 'union'], debitKeywords: DEFAULT_DEBIT_KW, creditKeywords: DEFAULT_CREDIT_KW, atmKeywords: DEFAULT_ATM_KW, amountRegex: DEFAULT_AMOUNT_RX, glosaRegex: DEFAULT_GLOSA_RX, enabled: true },
  { id: 'rule_baneco', name: 'Banco Económico', color: '#B85D3B', appPatterns: ['baneco', 'economico'], debitKeywords: DEFAULT_DEBIT_KW, creditKeywords: DEFAULT_CREDIT_KW, atmKeywords: DEFAULT_ATM_KW, amountRegex: DEFAULT_AMOUNT_RX, glosaRegex: DEFAULT_GLOSA_RX, enabled: true },
  { id: 'rule_bancosol', name: 'BancoSol / Altoke', color: '#B8843B', appPatterns: ['bancosol', 'altoke'], debitKeywords: DEFAULT_DEBIT_KW, creditKeywords: DEFAULT_CREDIT_KW, atmKeywords: DEFAULT_ATM_KW, amountRegex: DEFAULT_AMOUNT_RX, glosaRegex: DEFAULT_GLOSA_RX, enabled: true },
  { id: 'rule_yape', name: 'Yape Bolivia', color: '#6E5A8A', appPatterns: ['yape'], debitKeywords: DEFAULT_DEBIT_KW, creditKeywords: DEFAULT_CREDIT_KW, atmKeywords: DEFAULT_ATM_KW, amountRegex: DEFAULT_AMOUNT_RX, glosaRegex: DEFAULT_GLOSA_RX, enabled: true },
  { id: 'rule_tigo', name: 'Tigo Money', color: '#2D6C9A', appPatterns: ['tigomoney', 'tigo money', 'tigo.money'], debitKeywords: DEFAULT_DEBIT_KW, creditKeywords: DEFAULT_CREDIT_KW, atmKeywords: DEFAULT_ATM_KW, amountRegex: DEFAULT_AMOUNT_RX, glosaRegex: DEFAULT_GLOSA_RX, enabled: true },
  { id: 'rule_bcp', name: 'BCP / Soli', color: '#395F8C', appPatterns: ['bcp', 'soli'], debitKeywords: DEFAULT_DEBIT_KW, creditKeywords: DEFAULT_CREDIT_KW, atmKeywords: DEFAULT_ATM_KW, amountRegex: DEFAULT_AMOUNT_RX, glosaRegex: DEFAULT_GLOSA_RX, enabled: true },
];
