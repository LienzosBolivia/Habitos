/**
 * store.js — Estado reactivo de Finanzas en Bitácora (localStorage: bitacora_finanzas_v1).
 * Mantiene deduplicación por messageId, transferencias internas sin doble conteo,
 * pagos divididos exactos, conciliación al centavo y hook opcional para Drive auto-sync.
 */

import {
  DEFAULT_ACCOUNTS,
  DEFAULT_BANK_RULES,
  DEFAULT_CATEGORIES,
  DEFAULT_EXCHANGE_RATE,
  SYSTEM_ADJUSTMENTS_ID,
  generateId,
  getCategoryById,
  getDateRangeBounds,
  getDescendantIds,
  round2,
  toBOB,
} from './models.js';
import { parseBankEmail } from './parser.js';

export const STORAGE_KEY = 'bitacora_finanzas_v1';

function isoDaysAgo(days, hour = 12, minute = 0) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

export function createBlankState() {
  return {
    version: 1,
    isDemo: false,
    updatedAt: new Date().toISOString(),
    accounts: DEFAULT_ACCOUNTS.map((a) => ({ ...a, initialBalance: 0, lastReconciledAt: null })),
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    bankRules: DEFAULT_BANK_RULES.map((r) => ({
      ...r,
      senderPatterns: [...r.senderPatterns],
      debitKeywords: [...r.debitKeywords],
      creditKeywords: [...r.creditKeywords],
      atmKeywords: [...r.atmKeywords],
    })),
    transactions: [],
    quarantine: [],
    processedMessageIds: [],
    settings: {
      exchangeRate: DEFAULT_EXCHANGE_RATE,
      lastSyncAt: null,
      lastDriveSyncAt: null,
      autoSyncDrive: true,
      demoBannerDismissed: true,
    },
  };
}

export function createDemoState() {
  const state = createBlankState();
  state.isDemo = true;
  state.settings.demoBannerDismissed = false;
  state.settings.lastSyncAt = isoDaysAgo(0, 9, 15);

  const initBalances = {
    acc_bg_bob: 2450,
    acc_bnb_bob: 1620,
    acc_bmsc_bob: 980,
    acc_bg_usd: 450,
    acc_cash_bob: 320,
  };
  for (const acc of state.accounts) {
    acc.initialBalance = initBalances[acc.id] ?? 0;
    if (acc.id === 'acc_bg_bob') acc.lastReconciledAt = isoDaysAgo(18, 20, 0);
    if (acc.id === 'acc_cash_bob') acc.lastReconciledAt = isoDaysAgo(10, 19, 30);
  }

  const tx = (over) => ({
    id: generateId('tx'),
    messageId: null,
    accountId: 'acc_bg_bob',
    bankName: 'Banco Ganadero',
    date: isoDaysAgo(1, 12, 0),
    amount: 0,
    currency: 'BOB',
    direction: 'debit',
    glosa: '',
    note: '',
    status: 'classified',
    kind: 'normal',
    categoryId: null,
    splits: null,
    transferGroupId: null,
    targetAccountId: null,
    isAtmWithdrawal: false,
    isForwarded: false,
    source: 'email',
    rawSnippet: '',
    createdAt: new Date().toISOString(),
    ...over,
  });

  const tGroupPaired = 'tgrp_demo_1';
  const tGroupAtm = 'tgrp_demo_atm';

  state.transactions = [
    tx({ id: 'tx_inc_sueldo', messageId: 'demo_msg_001', accountId: 'acc_bg_bob', bankName: 'Banco Ganadero', date: isoDaysAgo(18, 10, 5), amount: 7200, direction: 'credit', glosa: 'Abono haberes mensual', note: 'Sueldo principal', categoryId: 'inc_sueldo' }),
    tx({ id: 'tx_inc_ventas', messageId: 'demo_msg_002', accountId: 'acc_bnb_bob', bankName: 'BNB', date: isoDaysAgo(11, 15, 22), amount: 1450, direction: 'credit', glosa: 'QR recibido - Pedido Lienzos Santa Cruz', note: 'Venta cuadros 50x60', categoryId: 'inc_ventas', isForwarded: true }),
    tx({ id: 'tx_inc_freelance', messageId: 'demo_msg_003', accountId: 'acc_bmsc_bob', bankName: 'Mercantil Santa Cruz', date: isoDaysAgo(5, 17, 40), amount: 950, direction: 'credit', glosa: 'Transferencia recibida - Consultoría diseño', categoryId: 'inc_freelance' }),

    tx({ id: 'tx_exp_alquiler', messageId: 'demo_msg_004', accountId: 'acc_bg_bob', bankName: 'Banco Ganadero', date: isoDaysAgo(17, 9, 10), amount: 1900, direction: 'debit', glosa: 'Transferencia QR - Alquiler Dpto', categoryId: 'exp_alquiler' }),
    tx({ id: 'tx_exp_internet', messageId: 'demo_msg_005', accountId: 'acc_bnb_bob', bankName: 'BNB', date: isoDaysAgo(15, 11, 30), amount: 249, direction: 'debit', glosa: 'Pago Tigo Hogar Fibra', note: 'Plan 120 Mbps', categoryId: 'exp_internet', isForwarded: true }),
    tx({ id: 'tx_exp_luz', messageId: 'demo_msg_006', accountId: 'acc_bg_bob', bankName: 'Banco Ganadero', date: isoDaysAgo(14, 14, 20), amount: 215.5, direction: 'debit', glosa: 'Pago servicio CRE RL', categoryId: 'exp_luz' }),
    tx({ id: 'tx_exp_agua', messageId: 'demo_msg_007', accountId: 'acc_bg_bob', bankName: 'Banco Ganadero', date: isoDaysAgo(14, 14, 26), amount: 78, direction: 'debit', glosa: 'Pago Saguapac', categoryId: 'exp_agua' }),
    tx({ id: 'tx_exp_celular', messageId: 'demo_msg_008', accountId: 'acc_bmsc_bob', bankName: 'Mercantil Santa Cruz', date: isoDaysAgo(12, 8, 55), amount: 99, direction: 'debit', glosa: 'Entel Postpago Mensual', categoryId: 'exp_celular' }),
    tx({
      id: 'tx_exp_split_demo', messageId: 'demo_msg_009', accountId: 'acc_bg_bob', bankName: 'Banco Ganadero', date: isoDaysAgo(10, 19, 12), amount: 420, direction: 'debit', glosa: 'Pago QR Fidalga Supermercado', note: 'Compra quincenal dividida', kind: 'split',
      splits: [
        { id: 'spl_1', categoryId: 'exp_super', amount: 310, note: 'Víveres y frutas' },
        { id: 'spl_2', categoryId: 'exp_limpieza', amount: 110, note: 'Detergente y papel' },
      ],
    }),
    tx({ id: 'tx_exp_almuerzo_1', messageId: 'demo_msg_010', accountId: 'acc_bnb_bob', bankName: 'BNB', date: isoDaysAgo(9, 13, 15), amount: 45, direction: 'debit', glosa: 'QR Restaurante El Aljibe', categoryId: 'exp_almuerzos' }),
    tx({ id: 'tx_exp_almuerzo_2', messageId: 'demo_msg_011', accountId: 'acc_cash_bob', bankName: 'Efectivo', source: 'manual', date: isoDaysAgo(8, 12, 45), amount: 32, direction: 'debit', glosa: 'Almuerzo ejecutivo oficina', categoryId: 'exp_almuerzos' }),
    tx({ id: 'tx_exp_mercado', messageId: null, accountId: 'acc_cash_bob', bankName: 'Efectivo', source: 'manual', date: isoDaysAgo(7, 9, 40), amount: 145, direction: 'debit', glosa: 'Verduras y carne Mercado Mutualista', categoryId: 'exp_mercado' }),
    tx({ id: 'tx_exp_cafe', messageId: 'demo_msg_012', accountId: 'acc_bmsc_bob', bankName: 'Mercantil Santa Cruz', date: isoDaysAgo(6, 16, 10), amount: 58, direction: 'debit', glosa: 'Typica Café Equipetrol', categoryId: 'exp_cafes' }),
    tx({ id: 'tx_exp_comb', messageId: 'demo_msg_013', accountId: 'acc_bg_bob', bankName: 'Banco Ganadero', date: isoDaysAgo(6, 8, 20), amount: 160, direction: 'debit', glosa: 'Estación de Servicio Surtidor', categoryId: 'exp_combustible' }),
    tx({ id: 'tx_exp_micro', messageId: null, accountId: 'acc_cash_bob', bankName: 'Efectivo', source: 'manual', date: isoDaysAgo(5, 18, 30), amount: 28, direction: 'debit', glosa: 'Pasajes micro y trufi semana', categoryId: 'exp_micro_taxi' }),
    tx({ id: 'tx_exp_yango', messageId: 'demo_msg_014', accountId: 'acc_bnb_bob', bankName: 'BNB', date: isoDaysAgo(4, 21, 5), amount: 34.5, direction: 'debit', glosa: 'QR Yango Ride', categoryId: 'exp_apps_trans' }),
    tx({ id: 'tx_exp_farmacia', messageId: 'demo_msg_015', accountId: 'acc_bg_bob', bankName: 'Banco Ganadero', date: isoDaysAgo(4, 11, 20), amount: 138, direction: 'debit', glosa: 'Farmacorp Sucursal 4to Anillo', categoryId: 'exp_farmacia' }),
    tx({ id: 'tx_exp_salidas', messageId: 'demo_msg_016', accountId: 'acc_bmsc_bob', bankName: 'Mercantil Santa Cruz', date: isoDaysAgo(3, 20, 40), amount: 240, direction: 'debit', glosa: 'Cena con amigos - La Casa del Camba', categoryId: 'exp_salidas' }),
    tx({ id: 'tx_exp_suscrip', messageId: 'demo_msg_017', accountId: 'acc_bg_usd', bankName: 'Banco Ganadero', date: isoDaysAgo(13, 6, 0), amount: 15, currency: 'USD', direction: 'debit', glosa: 'Google Workspace / Cloud', categoryId: 'exp_suscripciones' }),
    tx({ id: 'tx_exp_ropa', messageId: 'demo_msg_018', accountId: 'acc_bg_bob', bankName: 'Banco Ganadero', date: isoDaysAgo(16, 17, 10), amount: 280, direction: 'debit', glosa: 'Compra QR Tienda Urbana', categoryId: 'exp_ropa' }),
    tx({ id: 'tx_exp_super_2', messageId: 'demo_msg_019', accountId: 'acc_bnb_bob', bankName: 'BNB', date: isoDaysAgo(3, 18, 15), amount: 192, direction: 'debit', glosa: 'Ketal / Hipermaxi express', categoryId: 'exp_super' }),
    tx({ id: 'tx_exp_consulta', messageId: 'demo_msg_020', accountId: 'acc_bg_bob', bankName: 'Banco Ganadero', date: isoDaysAgo(19, 10, 0), amount: 250, direction: 'debit', glosa: 'Consulta odontológica', categoryId: 'exp_consultas' }),
    tx({ id: 'tx_exp_almuerzo_3', messageId: 'demo_msg_021', accountId: 'acc_bg_bob', bankName: 'Banco Ganadero', date: isoDaysAgo(2, 13, 0), amount: 55, direction: 'debit', glosa: 'QR Pollos Chriss', categoryId: 'exp_almuerzos' }),
    tx({ id: 'tx_exp_ajuste', messageId: null, accountId: 'acc_bg_bob', bankName: 'Banco Ganadero', source: 'reconciliation', date: isoDaysAgo(18, 20, 0), amount: 12, direction: 'debit', kind: 'adjustment', glosa: 'Ajuste por conciliación (comisión mantenimiento)', note: 'Diferencia al conciliar con app del banco', categoryId: SYSTEM_ADJUSTMENTS_ID }),

    tx({ id: 'tx_tr_out_1', messageId: 'demo_msg_022', accountId: 'acc_bg_bob', bankName: 'Banco Ganadero', date: isoDaysAgo(7, 15, 0), amount: 600, direction: 'debit', kind: 'transfer', glosa: 'Transferencia ACH a Mercantil Santa Cruz', transferGroupId: tGroupPaired, targetAccountId: 'acc_bmsc_bob' }),
    tx({ id: 'tx_tr_in_1', messageId: 'demo_msg_023', accountId: 'acc_bmsc_bob', bankName: 'Mercantil Santa Cruz', date: isoDaysAgo(7, 15, 3), amount: 600, direction: 'credit', kind: 'transfer', glosa: 'Abono ACH desde Banco Ganadero', transferGroupId: tGroupPaired, targetAccountId: 'acc_bg_bob' }),

    tx({ id: 'tx_atm_out_1', messageId: 'demo_msg_024', accountId: 'acc_bg_bob', bankName: 'Banco Ganadero', date: isoDaysAgo(10, 11, 5), amount: 400, direction: 'debit', kind: 'transfer', isAtmWithdrawal: true, glosa: 'Retiro cajero automático Ventura Mall', transferGroupId: tGroupAtm, targetAccountId: 'acc_cash_bob' }),
    tx({ id: 'tx_atm_in_1', messageId: null, accountId: 'acc_cash_bob', bankName: 'Efectivo', source: 'transfer_auto', date: isoDaysAgo(10, 11, 5), amount: 400, direction: 'credit', kind: 'transfer', glosa: 'Ingreso desde retiro cajero (Banco Ganadero)', transferGroupId: tGroupAtm, targetAccountId: 'acc_bg_bob' }),

    // 5 pendientes en Bandeja
    tx({ id: 'tx_pend_qr_split', messageId: 'demo_pend_001', accountId: 'acc_bg_bob', bankName: 'Banco Ganadero', date: isoDaysAgo(0, 10, 40), amount: 300, direction: 'debit', status: 'pending', kind: 'normal', glosa: 'Pago QR Hipermaxi (Supermercado + Limpieza)', rawSnippet: 'Notificación de Débito por Bs 300,00. Glosa: Pago QR Hipermaxi.' }),
    tx({ id: 'tx_pend_tr_out', messageId: 'demo_pend_002', accountId: 'acc_bg_bob', bankName: 'Banco Ganadero', date: isoDaysAgo(0, 9, 15), amount: 850, direction: 'debit', status: 'pending', kind: 'normal', glosa: 'Transferencia ACH enviada a BNB', rawSnippet: 'Se realizó un débito de Bs 850,00 por transferencia ACH hacia BNB.' }),
    tx({ id: 'tx_pend_tr_in', messageId: 'demo_pend_003', accountId: 'acc_bnb_bob', bankName: 'BNB', date: isoDaysAgo(0, 9, 18), amount: 850, direction: 'credit', status: 'pending', kind: 'normal', isForwarded: true, glosa: 'Transferencia ACH recibida de Banco Ganadero', rawSnippet: 'Fwd: Recibiste un abono de Bs 850,00 desde Banco Ganadero.' }),
    tx({ id: 'tx_pend_atm', messageId: 'demo_pend_004', accountId: 'acc_bg_bob', bankName: 'Banco Ganadero', date: isoDaysAgo(1, 18, 22), amount: 500, direction: 'debit', status: 'pending', kind: 'normal', isAtmWithdrawal: true, glosa: 'Retiro en efectivo - Cajero ATM Plaza 24', rawSnippet: 'Retiro en cajero automático ATM por Bs 500,00.' }),
    tx({ id: 'tx_pend_lunch', messageId: 'demo_pend_005', accountId: 'acc_bnb_bob', bankName: 'BNB', date: isoDaysAgo(0, 13, 5), amount: 68, direction: 'debit', status: 'pending', kind: 'normal', isForwarded: true, glosa: 'Pago QR Patio de Comidas - Almuerzo', rawSnippet: 'Consumo QR registrado por Bs 68,00 en Patio de Comidas.' }),
  ];

  state.quarantine = [
    {
      id: 'quar_demo_1',
      messageId: 'demo_quar_001',
      bankRuleId: 'rule_bg',
      bankName: 'Banco Ganadero',
      matchedPattern: '@bg.com.bo',
      isForwarded: false,
      from: 'notificaciones@bg.com.bo',
      subject: 'Aviso de operación en tu cuenta digital',
      date: isoDaysAgo(0, 8, 5),
      rawBody: [
        'Hola,',
        'Te informamos que se procesó una operación en tu cuenta terminada en *4821.',
        'Concepto: Pago automático servicio streaming',
        'Referencia: OP-994821-BG',
        'Importe debitado: ciento diez con 00/100 bolivianos.',
        'Si no reconoces este movimiento comunícate con GanaMóvil.',
      ].join('\n'),
      failureReason: 'No se pudo detectar monto. El banco envió el importe escrito en letras en lugar de dígitos.',
      partial: { accountId: 'acc_bg_bob', amount: null, currency: 'BOB', direction: 'debit', isAtmWithdrawal: false, glosa: 'Pago automático servicio streaming' },
      createdAt: isoDaysAgo(0, 8, 6),
    },
    {
      id: 'quar_demo_2',
      messageId: 'demo_quar_002',
      bankRuleId: 'rule_bnb',
      bankName: 'BNB (Banco Nacional de Bolivia)',
      matchedPattern: '@bnb.com.bo',
      isForwarded: true,
      from: 'correo.trabajo@gmail.com',
      subject: 'Fwd: Alerta BNB Móvil',
      date: isoDaysAgo(1, 16, 48),
      rawBody: [
        '---------- Forwarded message ---------',
        'De: notificaciones@bnb.com.bo',
        'Asunto: Alerta BNB Móvil',
        '',
        'Estimado cliente,',
        'Movimiento registrado por Bs 185,00.',
        'Ref: QR-INTEROP-77412',
        'Detalle: Farmacia Chavez Equipetrol',
        'Estado: PROCESADO OK',
      ].join('\n'),
      failureReason: 'No se pudo detectar tipo de operación (débito o abono). El texto solo indica "Movimiento registrado".',
      partial: { accountId: 'acc_bnb_bob', amount: 185, currency: 'BOB', direction: null, isAtmWithdrawal: false, glosa: 'Farmacia Chavez Equipetrol' },
      createdAt: isoDaysAgo(1, 16, 50),
    },
  ];

  state.processedMessageIds = [
    ...state.transactions.map((t) => t.messageId).filter(Boolean),
    ...state.quarantine.map((q) => q.messageId).filter(Boolean),
  ];

  return state;
}

class FinanceStore {
  constructor() {
    this.listeners = new Set();
    this.mutationListeners = new Set();
    this.state = this.load();
  }

  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.accounts) && Array.isArray(parsed.categories)) {
          if (!parsed.categories.some((c) => c.id === SYSTEM_ADJUSTMENTS_ID)) {
            parsed.categories.push(DEFAULT_CATEGORIES.find((c) => c.id === SYSTEM_ADJUSTMENTS_ID));
          }
          parsed.processedMessageIds = Array.isArray(parsed.processedMessageIds) ? parsed.processedMessageIds : [];
          parsed.quarantine = Array.isArray(parsed.quarantine) ? parsed.quarantine : [];
          parsed.transactions = Array.isArray(parsed.transactions) ? parsed.transactions : [];
          parsed.bankRules = Array.isArray(parsed.bankRules) ? parsed.bankRules : DEFAULT_BANK_RULES;
          parsed.settings = {
            exchangeRate: DEFAULT_EXCHANGE_RATE,
            lastSyncAt: null,
            lastDriveSyncAt: null,
            autoSyncDrive: true,
            demoBannerDismissed: false,
            ...(parsed.settings || {}),
          };
          return parsed;
        }
      }
    } catch (err) {
      console.warn('No se pudo leer bitacora_finanzas_v1, cargando demo:', err);
    }
    const demo = createDemoState();
    this.persist(demo);
    return demo;
  }

  persist(nextState = this.state) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(nextState));
    } catch (err) {
      console.warn('No se pudo guardar bitacora_finanzas_v1:', err);
    }
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onMutation(listener) {
    this.mutationListeners.add(listener);
    return () => this.mutationListeners.delete(listener);
  }

  notify({ fromRemote = false } = {}) {
    if (!fromRemote) {
      this.state.updatedAt = new Date().toISOString();
    }
    this.persist();
    for (const fn of this.listeners) {
      try { fn(this.state); } catch (err) { console.error(err); }
    }
    if (!fromRemote) {
      for (const fn of this.mutationListeners) {
        try { fn(this.state); } catch (err) { console.error(err); }
      }
    }
  }

  replaceState(nextState, opts = {}) {
    this.state = nextState;
    this.notify(opts);
  }

  resetToBlank() {
    this.replaceState(createBlankState());
  }

  loadDemo() {
    this.replaceState(createDemoState());
  }

  updateSettings(patch, { silentRemote = false } = {}) {
    this.state.settings = { ...this.state.settings, ...patch };
    this.notify({ fromRemote: silentRemote });
  }

  hasProcessedMessage(messageId) {
    if (!messageId) return false;
    return this.state.processedMessageIds.includes(messageId);
  }

  ingestEmail(email) {
    const messageId = email && email.messageId ? String(email.messageId) : null;
    if (messageId && this.hasProcessedMessage(messageId)) {
      return { status: 'duplicate', messageId };
    }

    const defaultBankAccount = this.state.accounts.find((a) => a.type === 'bank') || this.state.accounts[0];
    const result = parseBankEmail(email, this.state.bankRules, defaultBankAccount ? defaultBankAccount.id : null);

    if (result.status === 'ignored') return result;

    if (messageId) this.state.processedMessageIds.push(messageId);

    if (result.status === 'parsed') {
      this.state.transactions.unshift(result.transaction);
      this.notify();
      return result;
    }

    if (result.status === 'quarantine') {
      this.state.quarantine.unshift(result.quarantineItem);
      this.notify();
      return result;
    }

    return result;
  }

  getAccountById(accountId) {
    return this.state.accounts.find((a) => a.id === accountId) || null;
  }

  getCashWallet() {
    return this.state.accounts.find((a) => a.type === 'cash') || null;
  }

  getAccountBalance(accountId) {
    const acc = this.getAccountById(accountId);
    if (!acc) return 0;
    let balance = Number(acc.initialBalance) || 0;
    for (const tx of this.state.transactions) {
      if (tx.accountId !== accountId) continue;
      const amt = Number(tx.amount) || 0;
      balance += tx.direction === 'credit' ? amt : -amt;
    }
    return round2(balance);
  }

  getTotalPatrimonioBOB() {
    const rate = this.state.settings.exchangeRate || DEFAULT_EXCHANGE_RATE;
    let total = 0;
    for (const acc of this.state.accounts) {
      total += toBOB(this.getAccountBalance(acc.id), acc.currency, rate);
    }
    return round2(total);
  }

  addAccount({ name, type = 'bank', currency = 'BOB', initialBalance = 0, color = '#2F7D63' }) {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Ingresa un nombre para la cuenta.');
    const shortCode = cleanName.split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase().slice(0, 4) || 'CT';
    const acc = {
      id: generateId('acc'),
      name: cleanName,
      shortCode,
      type: type === 'cash' ? 'cash' : 'bank',
      currency: currency === 'USD' ? 'USD' : 'BOB',
      initialBalance: round2(Number(initialBalance) || 0),
      color,
      lastReconciledAt: null,
    };
    this.state.accounts.push(acc);
    this.notify();
    return acc;
  }

  updateAccount(accountId, patch) {
    const acc = this.getAccountById(accountId);
    if (!acc) return null;
    Object.assign(acc, patch);
    if (patch.initialBalance !== undefined) acc.initialBalance = round2(Number(patch.initialBalance) || 0);
    this.notify();
    return acc;
  }

  getPendingTransactions() {
    return this.state.transactions.filter((t) => t.status === 'pending').sort((a, b) => new Date(b.date) - new Date(a.date));
  }

  getTransactionById(txId) {
    return this.state.transactions.find((t) => t.id === txId) || null;
  }

  classifyNormal(txId, { categoryId, note = '' }) {
    const tx = this.getTransactionById(txId);
    if (!tx) throw new Error('Movimiento no encontrado.');
    if (!categoryId) throw new Error('Selecciona una categoría del árbol.');
    if (tx.transferGroupId) this._unlinkTransferPartner(tx);
    tx.status = 'classified';
    tx.kind = 'normal';
    tx.categoryId = categoryId;
    tx.splits = null;
    tx.targetAccountId = null;
    tx.transferGroupId = null;
    tx.note = String(note || '').trim();
    this.notify();
    return tx;
  }

  findTransferMatches(txId) {
    const tx = this.getTransactionById(txId);
    if (!tx) return [];
    const txTime = new Date(tx.date).getTime();
    const threeDaysMs = 3 * 24 * 60 * 60 * 1000;
    const opposite = tx.direction === 'debit' ? 'credit' : 'debit';
    return this.state.transactions
      .filter((other) => {
        if (other.id === tx.id || other.accountId === tx.accountId) return false;
        if (other.direction !== opposite || other.currency !== tx.currency) return false;
        if (other.kind === 'transfer' && other.transferGroupId) return false;
        if (Math.round(other.amount * 100) !== Math.round(tx.amount * 100)) return false;
        return Math.abs(txTime - new Date(other.date).getTime()) <= threeDaysMs;
      })
      .sort((a, b) => Math.abs(new Date(a.date).getTime() - txTime) - Math.abs(new Date(b.date).getTime() - txTime));
  }

  classifyTransfer(txId, { targetAccountId, linkedTxId = null, note = '' }) {
    const tx = this.getTransactionById(txId);
    if (!tx) throw new Error('Movimiento no encontrado.');

    if (linkedTxId) {
      const partner = this.getTransactionById(linkedTxId);
      if (!partner) throw new Error('Movimiento destino no encontrado.');
      const groupId = generateId('tgrp');
      tx.status = 'classified'; tx.kind = 'transfer'; tx.categoryId = null; tx.splits = null;
      tx.transferGroupId = groupId; tx.targetAccountId = partner.accountId; tx.note = String(note || tx.note || '').trim();
      partner.status = 'classified'; partner.kind = 'transfer'; partner.categoryId = null; partner.splits = null;
      partner.transferGroupId = groupId; partner.targetAccountId = tx.accountId;
      if (note && !partner.note) partner.note = String(note).trim();
      this.notify();
      return { primary: tx, counterpart: partner, linkedExisting: true };
    }

    if (!targetAccountId) throw new Error('Selecciona la cuenta destino o el correo a enlazar.');
    if (targetAccountId === tx.accountId) throw new Error('La cuenta destino debe ser diferente a la cuenta origen.');
    const targetAcc = this.getAccountById(targetAccountId);
    const originAcc = this.getAccountById(tx.accountId);
    if (!targetAcc) throw new Error('Cuenta destino inválida.');

    const groupId = generateId('tgrp');
    const isFromDebit = tx.direction === 'debit';
    const rate = this.state.settings.exchangeRate || DEFAULT_EXCHANGE_RATE;
    const counterpartAmount = (originAcc && originAcc.currency !== targetAcc.currency)
      ? (targetAcc.currency === 'BOB' ? round2(tx.amount * rate) : round2(tx.amount / rate))
      : tx.amount;

    const counterpart = {
      id: generateId('tx'),
      messageId: null,
      accountId: targetAcc.id,
      bankName: targetAcc.name,
      date: tx.date,
      amount: counterpartAmount,
      currency: targetAcc.currency,
      direction: isFromDebit ? 'credit' : 'debit',
      glosa: tx.isAtmWithdrawal
        ? `Ingreso desde retiro cajero (${originAcc ? originAcc.name : tx.bankName})`
        : `${isFromDebit ? 'Transferencia recibida de' : 'Transferencia enviada a'} ${originAcc ? originAcc.name : tx.bankName}`,
      note: String(note || '').trim(),
      status: 'classified',
      kind: 'transfer',
      categoryId: null,
      splits: null,
      transferGroupId: groupId,
      targetAccountId: tx.accountId,
      isAtmWithdrawal: false,
      isForwarded: false,
      source: 'transfer_auto',
      rawSnippet: '',
      createdAt: new Date().toISOString(),
    };

    tx.status = 'classified'; tx.kind = 'transfer'; tx.categoryId = null; tx.splits = null;
    tx.transferGroupId = groupId; tx.targetAccountId = targetAcc.id; tx.note = String(note || tx.note || '').trim();
    this.state.transactions.unshift(counterpart);
    this.notify();
    return { primary: tx, counterpart, linkedExisting: false };
  }

  classifySplit(txId, splits, note = '') {
    const tx = this.getTransactionById(txId);
    if (!tx) throw new Error('Movimiento no encontrado.');
    if (!Array.isArray(splits) || splits.length < 2) throw new Error('Un pago dividido requiere al menos 2 sub-items.');

    const sanitized = splits.map((s) => ({
      id: s.id || generateId('spl'),
      categoryId: s.categoryId,
      amount: round2(Number(s.amount)),
      note: String(s.note || '').trim(),
    }));
    for (const s of sanitized) {
      if (!s.categoryId) throw new Error('Cada sub-item debe tener una categoría.');
      if (!Number.isFinite(s.amount) || s.amount <= 0) throw new Error('Cada sub-item debe tener un monto mayor a 0.');
    }
    const sumCents = sanitized.reduce((acc, s) => acc + Math.round(s.amount * 100), 0);
    const parentCents = Math.round(tx.amount * 100);
    if (sumCents !== parentCents) {
      const diff = round2((parentCents - sumCents) / 100);
      throw new Error(`La suma de los sub-items debe ser exactamente ${tx.amount.toFixed(2)} (diferencia: ${diff.toFixed(2)}).`);
    }
    if (tx.transferGroupId) this._unlinkTransferPartner(tx);
    tx.status = 'classified'; tx.kind = 'split'; tx.categoryId = null; tx.splits = sanitized;
    tx.transferGroupId = null; tx.targetAccountId = null; tx.note = String(note || tx.note || '').trim();
    this.notify();
    return tx;
  }

  _unlinkTransferPartner(tx) {
    const groupId = tx.transferGroupId;
    if (!groupId) return;
    const partner = this.state.transactions.find((t) => t.id !== tx.id && t.transferGroupId === groupId);
    if (partner) {
      if (partner.source === 'transfer_auto') {
        this.state.transactions = this.state.transactions.filter((t) => t.id !== partner.id);
      } else {
        partner.status = 'pending'; partner.kind = 'normal'; partner.transferGroupId = null; partner.targetAccountId = null;
      }
    }
  }

  deleteTransaction(txId) {
    const tx = this.getTransactionById(txId);
    if (!tx) return;
    if (tx.transferGroupId) this._unlinkTransferPartner(tx);
    this.state.transactions = this.state.transactions.filter((t) => t.id !== txId);
    this.notify();
  }

  addManualTransaction({ accountId, direction = 'debit', amount, date, glosa, categoryId, note = '' }) {
    const acc = this.getAccountById(accountId);
    if (!acc) throw new Error('Selecciona una cuenta válida.');
    const num = round2(Number(amount));
    if (!Number.isFinite(num) || num <= 0) throw new Error('Ingresa un monto mayor a 0.');
    if (!categoryId) throw new Error('Selecciona una categoría.');
    const tx = {
      id: generateId('tx'),
      messageId: null,
      accountId: acc.id,
      bankName: acc.type === 'cash' ? 'Efectivo' : acc.name,
      date: date ? new Date(date).toISOString() : new Date().toISOString(),
      amount: num,
      currency: acc.currency,
      direction,
      glosa: String(glosa || (acc.type === 'cash' ? 'Gasto en efectivo' : 'Movimiento manual')).trim(),
      note: String(note || '').trim(),
      status: 'classified',
      kind: 'normal',
      categoryId,
      splits: null,
      transferGroupId: null,
      targetAccountId: null,
      isAtmWithdrawal: false,
      isForwarded: false,
      source: 'manual',
      rawSnippet: '',
      createdAt: new Date().toISOString(),
    };
    this.state.transactions.unshift(tx);
    this.notify();
    return tx;
  }

  resolveQuarantine(qId, { accountId, amount, currency = 'BOB', direction = 'debit', isAtmWithdrawal = false, glosa = '', date = null }) {
    const idx = this.state.quarantine.findIndex((q) => q.id === qId);
    if (idx === -1) throw new Error('Elemento de cuarentena no encontrado.');
    const q = this.state.quarantine[idx];
    const num = round2(Number(amount));
    if (!Number.isFinite(num) || num <= 0) throw new Error('Ingresa un monto válido mayor a 0.');
    const acc = this.getAccountById(accountId) || this.state.accounts[0];
    if (!acc) throw new Error('Crea una cuenta antes de resolver este correo.');
    const tx = {
      id: generateId('tx'),
      messageId: q.messageId,
      accountId: acc.id,
      bankName: q.bankName || acc.name,
      date: date ? new Date(date).toISOString() : q.date || new Date().toISOString(),
      amount: num,
      currency: currency || acc.currency,
      direction: direction === 'credit' ? 'credit' : 'debit',
      glosa: String(glosa || q.subject || 'Movimiento rescatado').trim(),
      note: '',
      status: 'pending',
      kind: 'normal',
      categoryId: null,
      splits: null,
      transferGroupId: null,
      targetAccountId: null,
      isAtmWithdrawal: Boolean(isAtmWithdrawal),
      isForwarded: Boolean(q.isForwarded),
      source: 'quarantine_resolved',
      rawSnippet: String(q.rawBody || '').slice(0, 280),
      createdAt: new Date().toISOString(),
    };
    this.state.quarantine.splice(idx, 1);
    this.state.transactions.unshift(tx);
    this.notify();
    return tx;
  }

  dismissQuarantine(qId) {
    this.state.quarantine = this.state.quarantine.filter((q) => q.id !== qId);
    this.notify();
  }

  reconcileAccount(accountId, realBalance, note = '') {
    const acc = this.getAccountById(accountId);
    if (!acc) throw new Error('Cuenta no encontrada.');
    const target = round2(Number(realBalance));
    if (!Number.isFinite(target)) throw new Error('Ingresa un saldo real válido.');
    const current = this.getAccountBalance(accountId);
    const delta = round2(target - current);
    const nowIso = new Date().toISOString();
    acc.lastReconciledAt = nowIso;

    let adjustmentTx = null;
    if (delta !== 0) {
      const isCredit = delta > 0;
      adjustmentTx = {
        id: generateId('tx'),
        messageId: null,
        accountId: acc.id,
        bankName: acc.name,
        date: nowIso,
        amount: Math.abs(delta),
        currency: acc.currency,
        direction: isCredit ? 'credit' : 'debit',
        glosa: isCredit ? 'Ajuste por conciliación (intereses / saldo a favor)' : 'Ajuste por conciliación (comisión / gasto no registrado)',
        note: String(note || `Saldo anterior: ${current.toFixed(2)} → real: ${target.toFixed(2)}`).trim(),
        status: 'classified',
        kind: 'adjustment',
        categoryId: SYSTEM_ADJUSTMENTS_ID,
        splits: null,
        transferGroupId: null,
        targetAccountId: null,
        isAtmWithdrawal: false,
        isForwarded: false,
        source: 'reconciliation',
        rawSnippet: '',
        createdAt: nowIso,
      };
      this.state.transactions.unshift(adjustmentTx);
    }
    this.notify();
    return { previousBalance: current, realBalance: target, delta, adjustmentTx };
  }

  addCategory({ name, parentId = null, type = 'expense', color = '#2F7D63' }) {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Ingresa el nombre de la categoría.');
    let resolvedType = type;
    if (parentId) {
      const parent = getCategoryById(this.state.categories, parentId);
      if (!parent) throw new Error('Categoría padre no encontrada.');
      if (parent.type === 'system') throw new Error('No se pueden agregar subcategorías a Ajustes del sistema.');
      resolvedType = parent.type;
    }
    const cat = { id: generateId(resolvedType === 'income' ? 'inc' : 'exp'), name: cleanName, parentId: parentId || null, type: resolvedType, color: color || '#2F7D63' };
    this.state.categories.push(cat);
    this.notify();
    return cat;
  }

  updateCategory(catId, { name, color }) {
    const cat = getCategoryById(this.state.categories, catId);
    if (!cat) throw new Error('Categoría no encontrada.');
    if (name !== undefined && String(name).trim()) cat.name = String(name).trim();
    if (color) cat.color = color;
    this.notify();
    return cat;
  }

  deleteCategory(catId) {
    const cat = getCategoryById(this.state.categories, catId);
    if (!cat) throw new Error('Categoría no encontrada.');
    if (cat.protected || cat.id === SYSTEM_ADJUSTMENTS_ID) throw new Error('Esta categoría del sistema no se puede eliminar.');
    const fallbackId = cat.parentId || this.state.categories.find((c) => c.id !== cat.id && c.type === cat.type && c.parentId === null)?.id || SYSTEM_ADJUSTMENTS_ID;
    for (const child of this.state.categories) if (child.parentId === cat.id) child.parentId = cat.parentId;
    for (const tx of this.state.transactions) {
      if (tx.categoryId === cat.id) tx.categoryId = fallbackId;
      if (Array.isArray(tx.splits)) for (const s of tx.splits) if (s.categoryId === cat.id) s.categoryId = fallbackId;
    }
    this.state.categories = this.state.categories.filter((c) => c.id !== cat.id);
    this.notify();
  }

  saveBankRule(ruleData) {
    const cleanName = String(ruleData.name || '').trim();
    if (!cleanName) throw new Error('Ingresa el nombre del banco.');
    const toList = (val) => Array.isArray(val) ? val.map((v) => String(v).trim()).filter(Boolean) : String(val || '').split(',').map((v) => v.trim()).filter(Boolean);
    const normalized = {
      id: ruleData.id || generateId('rule'),
      name: cleanName,
      senderPatterns: toList(ruleData.senderPatterns),
      accountId: ruleData.accountId || null,
      usdAccountId: ruleData.usdAccountId || null,
      debitKeywords: toList(ruleData.debitKeywords),
      creditKeywords: toList(ruleData.creditKeywords),
      atmKeywords: toList(ruleData.atmKeywords),
      amountRegex: String(ruleData.amountRegex || '').trim(),
      glosaRegex: String(ruleData.glosaRegex || '').trim(),
      enabled: ruleData.enabled !== false,
    };
    const idx = this.state.bankRules.findIndex((r) => r.id === normalized.id);
    if (idx >= 0) this.state.bankRules[idx] = normalized;
    else this.state.bankRules.push(normalized);
    this.notify();
    return normalized;
  }

  deleteBankRule(ruleId) {
    this.state.bankRules = this.state.bankRules.filter((r) => r.id !== ruleId);
    this.notify();
  }

  getFilteredAnalytics({ range = 'month', startDate = '', endDate = '', accountId = 'all' } = {}) {
    const { start, end } = getDateRangeBounds(range, startDate, endDate);
    const rate = this.state.settings.exchangeRate || DEFAULT_EXCHANGE_RATE;
    const entries = [];
    let excludedTransfersCount = 0;
    let excludedTransfersTotalBOB = 0;
    let totalIncomeBOB = 0;
    let totalExpenseBOB = 0;

    for (const tx of this.state.transactions) {
      if (tx.status !== 'classified') continue;
      if (accountId !== 'all' && tx.accountId !== accountId) continue;
      const txDate = new Date(tx.date);
      if (start && txDate < start) continue;
      if (end && txDate > end) continue;
      if (tx.kind === 'transfer') {
        if (tx.direction === 'debit') {
          excludedTransfersCount += 1;
          excludedTransfersTotalBOB += toBOB(tx.amount, tx.currency, rate);
        }
        continue;
      }
      if (tx.kind === 'split' && Array.isArray(tx.splits)) {
        for (const s of tx.splits) {
          const amountBOB = toBOB(s.amount, tx.currency, rate);
          entries.push({ txId: tx.id, splitId: s.id, date: tx.date, accountId: tx.accountId, direction: tx.direction, categoryId: s.categoryId, amountBOB, glosa: s.note ? `${tx.glosa} — ${s.note}` : tx.glosa, isSplit: true });
          if (tx.direction === 'credit') totalIncomeBOB += amountBOB;
          else totalExpenseBOB += amountBOB;
        }
      } else {
        const amountBOB = toBOB(tx.amount, tx.currency, rate);
        entries.push({ txId: tx.id, splitId: null, date: tx.date, accountId: tx.accountId, direction: tx.direction, categoryId: tx.categoryId || SYSTEM_ADJUSTMENTS_ID, amountBOB, glosa: tx.glosa, isSplit: false });
        if (tx.direction === 'credit') totalIncomeBOB += amountBOB;
        else totalExpenseBOB += amountBOB;
      }
    }
    totalIncomeBOB = round2(totalIncomeBOB);
    totalExpenseBOB = round2(totalExpenseBOB);
    return {
      entries,
      totalIncomeBOB,
      totalExpenseBOB,
      netSavingsBOB: round2(totalIncomeBOB - totalExpenseBOB),
      excludedTransfersCount,
      excludedTransfersTotalBOB: round2(excludedTransfersTotalBOB),
    };
  }

  getCategoryRollups(entries, direction = 'debit') {
    const filtered = entries.filter((e) => e.direction === direction);
    const directTotals = new Map();
    const directCounts = new Map();
    for (const e of filtered) {
      const id = e.categoryId || SYSTEM_ADJUSTMENTS_ID;
      directTotals.set(id, round2((directTotals.get(id) || 0) + e.amountBOB));
      directCounts.set(id, (directCounts.get(id) || 0) + 1);
    }
    const totalById = new Map();
    const countById = new Map();
    const computeSubtree = (catId, visited = new Set()) => {
      if (visited.has(catId)) return { total: 0, count: 0 };
      if (totalById.has(catId)) return { total: totalById.get(catId), count: countById.get(catId) };
      visited.add(catId);
      let total = directTotals.get(catId) || 0;
      let count = directCounts.get(catId) || 0;
      for (const child of this.state.categories.filter((c) => c.parentId === catId)) {
        const sub = computeSubtree(child.id, visited);
        total += sub.total;
        count += sub.count;
      }
      total = round2(total);
      totalById.set(catId, total);
      countById.set(catId, count);
      return { total, count };
    };
    for (const cat of this.state.categories) computeSubtree(cat.id);
    return { directTotals, directCounts, totalById, countById };
  }

  getEntriesForCategorySubtree(entries, rootCategoryId, direction = 'debit') {
    const ids = new Set([rootCategoryId, ...getDescendantIds(this.state.categories, rootCategoryId)]);
    return entries.filter((e) => e.direction === direction && ids.has(e.categoryId));
  }

  exportJSON() {
    return JSON.stringify(this.state, null, 2);
  }

  importJSON(jsonStr, { fromRemote = false } = {}) {
    const parsed = JSON.parse(jsonStr);
    if (!parsed || !Array.isArray(parsed.accounts) || !Array.isArray(parsed.transactions)) {
      throw new Error('El archivo JSON no tiene el formato válido de Finanzas.');
    }
    if (!Array.isArray(parsed.categories)) parsed.categories = DEFAULT_CATEGORIES;
    if (!parsed.categories.some((c) => c.id === SYSTEM_ADJUSTMENTS_ID)) {
      parsed.categories.push(DEFAULT_CATEGORIES.find((c) => c.id === SYSTEM_ADJUSTMENTS_ID));
    }
    parsed.quarantine = Array.isArray(parsed.quarantine) ? parsed.quarantine : [];
    parsed.bankRules = Array.isArray(parsed.bankRules) ? parsed.bankRules : DEFAULT_BANK_RULES;
    parsed.processedMessageIds = Array.isArray(parsed.processedMessageIds) ? parsed.processedMessageIds : [];
    parsed.settings = {
      exchangeRate: DEFAULT_EXCHANGE_RATE,
      lastSyncAt: null,
      lastDriveSyncAt: null,
      autoSyncDrive: true,
      demoBannerDismissed: true,
      ...(parsed.settings || {}),
    };
    this.replaceState(parsed, { fromRemote });
  }
}

export const store = new FinanceStore();
