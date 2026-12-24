/**
 * store.js — Estado reactivo v2 de Finanzas en Bitácora (`bitacora_finanzas_v1`).
 *   - Arranca 100% limpio (sin datos demo automáticos ni números inventados).
 *   - Migra automáticamente cualquier v1 con `isDemo: true` a estado limpio.
 *   - Guarda todas las notificaciones recibidas de Android (`rawNotifications`) y solo
 *     analiza / contabiliza las cuentas que el usuario marca explícitamente (`includedInAnalysis`).
 */

import {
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
import {
  extractAccountNumber,
  groupDiscoveredNotificationAccounts,
  matchBankNotification,
  parseBankNotification,
} from './parser.js';

export const STORAGE_KEY = 'bitacora_finanzas_v1';
export const SCHEMA_VERSION = 2;

export function createBlankState() {
  return {
    version: SCHEMA_VERSION,
    isDemo: false,
    updatedAt: new Date().toISOString(),
    accounts: [],
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    bankRules: DEFAULT_BANK_RULES.map((r) => ({
      ...r,
      appPatterns: [...r.appPatterns],
      debitKeywords: [...r.debitKeywords],
      creditKeywords: [...r.creditKeywords],
      atmKeywords: [...r.atmKeywords],
    })),
    rawNotifications: [],
    processedNotifIds: [],
    transactions: [],
    quarantine: [],
    androidSync: {
      listenerEnabled: null,
      lastSyncAt: null,
      pendingAckIds: [],
      remainingOnPhone: 0,
      seenApps: [],
    },
    settings: {
      exchangeRate: DEFAULT_EXCHANGE_RATE,
      lastDriveSyncAt: null,
      autoSyncDrive: true,
    },
  };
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
        if (parsed && typeof parsed === 'object') {
          // Limpiar automáticamente datos demo viejos de v1 para no confundir con números falsos
          if ((!parsed.version || parsed.version < SCHEMA_VERSION) && parsed.isDemo === true) {
            const clean = createBlankState();
            this.persist(clean);
            return clean;
          }
          parsed.version = SCHEMA_VERSION;
          parsed.isDemo = false;
          parsed.accounts = Array.isArray(parsed.accounts) ? parsed.accounts.map((a) => ({
            ...a,
            includedInAnalysis: a.includedInAnalysis !== false,
            accountNumber: a.accountNumber || '',
            accountLast4: a.accountLast4 || '',
            appPatterns: Array.isArray(a.appPatterns) ? a.appPatterns : [],
          })) : [];
          parsed.categories = Array.isArray(parsed.categories) && parsed.categories.length
            ? parsed.categories
            : DEFAULT_CATEGORIES.map((c) => ({ ...c }));
          if (!parsed.categories.some((c) => c.id === SYSTEM_ADJUSTMENTS_ID)) {
            parsed.categories.push(DEFAULT_CATEGORIES.find((c) => c.id === SYSTEM_ADJUSTMENTS_ID));
          }
          parsed.bankRules = Array.isArray(parsed.bankRules) && parsed.bankRules.length
            ? parsed.bankRules
            : DEFAULT_BANK_RULES.map((r) => ({ ...r }));
          parsed.rawNotifications = Array.isArray(parsed.rawNotifications) ? parsed.rawNotifications : [];
          parsed.processedNotifIds = Array.isArray(parsed.processedNotifIds) ? parsed.processedNotifIds : [];
          parsed.transactions = Array.isArray(parsed.transactions) ? parsed.transactions : [];
          parsed.quarantine = Array.isArray(parsed.quarantine) ? parsed.quarantine : [];
          parsed.androidSync = {
            listenerEnabled: null,
            lastSyncAt: null,
            pendingAckIds: [],
            remainingOnPhone: 0,
            seenApps: [],
            ...(parsed.androidSync || {}),
          };
          parsed.settings = {
            exchangeRate: DEFAULT_EXCHANGE_RATE,
            lastDriveSyncAt: null,
            autoSyncDrive: true,
            ...(parsed.settings || {}),
          };
          return parsed;
        }
      }
    } catch (err) {
      console.warn('No se pudo leer bitacora_finanzas_v1, iniciando limpio:', err);
    }
    const blank = createBlankState();
    this.persist(blank);
    return blank;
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
    if (!fromRemote) this.state.updatedAt = new Date().toISOString();
    this.persist();
    for (const fn of this.listeners) {
      try { fn(this.state); } catch (err) { console.error(err); }
    }
    if (!fromRemote && !this.state.isDemo) {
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

  updateSettings(patch, { silentRemote = false } = {}) {
    this.state.settings = { ...this.state.settings, ...patch };
    this.notify({ fromRemote: silentRemote });
  }

  /* ==========================================================================
     Recepción de Notificaciones desde Android & Activación Selectiva
     ========================================================================== */

  hasProcessedNotif(notifId) {
    return Boolean(notifId && this.state.processedNotifIds.includes(notifId));
  }

  findMatchingActiveAccount(rawNotif) {
    const match = matchBankNotification(rawNotif, this.state.bankRules);
    const rule = match ? match.rule : null;
    const fullText = `${rawNotif.title || ''}\n${rawNotif.body || ''}`;
    const acct = extractAccountNumber(fullText);
    const last4 = acct ? acct.last4 : '';
    const pkgLower = String(rawNotif.pkg || '').toLowerCase();
    const appLower = String(rawNotif.app || '').toLowerCase();

    const bankAccounts = this.state.accounts.filter((a) => a.type === 'bank' && a.includedInAnalysis !== false);
    const candidates = bankAccounts.filter((acc) => {
      if (rule && acc.matchedRuleId && acc.matchedRuleId === rule.id) return true;
      if (acc.pkg && pkgLower && acc.pkg.toLowerCase() === pkgLower) return true;
      return (acc.appPatterns || []).some((p) => {
        const pat = String(p).toLowerCase().trim();
        return pat && (pkgLower.includes(pat) || appLower.includes(pat));
      });
    });

    if (candidates.length === 0) return null;
    // Si el texto trae últimos 4 dígitos, exigir coincidencia exacta si alguna cuenta los define
    if (last4) {
      const exact = candidates.find((a) => a.accountLast4 && a.accountLast4 === last4);
      if (exact) return exact;
      // Si las cuentas activas de ese banco tienen accountLast4 definido pero no coincide, no mezclar otra cuenta
      if (candidates.every((a) => Boolean(a.accountLast4))) return null;
    }
    return candidates.find((a) => !a.accountLast4) || null;
  }

  receiveAndroidPayload(payload) {
    const sync = this.state.androidSync;
    sync.listenerEnabled = Boolean(payload.listenerEnabled);
    sync.lastSyncAt = new Date().toISOString();
    sync.remainingOnPhone = Math.max(0, Number(payload.remaining) || 0);
    if (Array.isArray(payload.seenApps) && payload.seenApps.length > 0) {
      sync.seenApps = payload.seenApps;
    }

    const ackSet = new Set(sync.pendingAckIds || []);
    let newRawCount = 0;
    let parsedCount = 0;
    let quarantineCount = 0;
    let waitingSelectionCount = 0;
    let duplicateCount = 0;

    for (const item of payload.items || []) {
      const id = item && item.id ? String(item.id) : '';
      if (!id) continue;
      ackSet.add(id);

      if (this.hasProcessedNotif(id)) {
        duplicateCount += 1;
        continue;
      }

      const cleanRaw = {
        id,
        pkg: String(item.pkg || ''),
        app: String(item.app || item.pkg || 'App bancaria'),
        title: String(item.title || ''),
        body: String(item.body || ''),
        at: Number(item.at) || Date.now(),
        status: 'pending_selection',
        accountId: null,
        receivedAt: new Date().toISOString(),
      };

      this.state.processedNotifIds.push(id);
      this.state.rawNotifications.unshift(cleanRaw);
      newRawCount += 1;

      const matchedAcc = this.findMatchingActiveAccount(cleanRaw);
      if (matchedAcc) {
        const res = parseBankNotification(cleanRaw, this.state.bankRules, matchedAcc);
        cleanRaw.accountId = matchedAcc.id;
        if (res.status === 'parsed') {
          cleanRaw.status = 'parsed';
          this.state.transactions.unshift(res.transaction);
          parsedCount += 1;
        } else {
          cleanRaw.status = 'quarantine';
          this.state.quarantine.unshift(res.quarantineItem);
          quarantineCount += 1;
        }
      } else {
        waitingSelectionCount += 1;
      }
    }

    sync.pendingAckIds = Array.from(ackSet).slice(-120);
    this.notify();
    return {
      newRawCount,
      parsedCount,
      quarantineCount,
      waitingSelectionCount,
      duplicateCount,
      remainingOnPhone: sync.remainingOnPhone,
    };
  }

  getDiscoveredAccountGroups() {
    const pendingRaw = this.state.rawNotifications.filter((r) => r.status === 'pending_selection');
    return groupDiscoveredNotificationAccounts(pendingRaw, this.state.bankRules);
  }

  /**
   * Activa únicamente los grupos (Banco/App + N° de cuenta + Moneda) marcados por el usuario
   * e ingresa todas sus notificaciones crudas a la Bandeja (sin ocultar ninguna).
   */
  activateDiscoveredGroups(selectedGroups) {
    if (!Array.isArray(selectedGroups) || selectedGroups.length === 0) {
      throw new Error('Marca al menos una cuenta para analizar.');
    }
    const createdOrEnabledAccountIds = [];
    let parsedCount = 0;
    let quarantineCount = 0;

    for (const g of selectedGroups) {
      let acc = this.state.accounts.find(
        (a) => a.type === 'bank' &&
          a.currency === g.currency &&
          ((a.matchedRuleId && g.matchedRuleId && a.matchedRuleId === g.matchedRuleId) || (a.pkg && g.pkg && a.pkg === g.pkg)) &&
          (a.accountLast4 || '') === (g.accountLast4 || '')
      );

      if (!acc) {
        const displayLabel = g.accountNumber
          ? `${g.bankName} · ${g.accountNumber}`
          : g.bankName;
        const shortCode = g.bankName.split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase().slice(0, 4) || 'BK';
        acc = {
          id: generateId('acc'),
          name: displayLabel,
          bankName: g.bankName,
          shortCode,
          type: 'bank',
          currency: g.currency === 'USD' ? 'USD' : 'BOB',
          initialBalance: 0,
          color: g.color || '#356E9E',
          accountNumber: g.accountNumber || '',
          accountLast4: g.accountLast4 || '',
          matchedRuleId: g.matchedRuleId || null,
          pkg: g.pkg || '',
          appPatterns: [g.pkg, g.app].filter(Boolean),
          includedInAnalysis: true,
          lastReconciledAt: null,
        };
        this.state.accounts.push(acc);
      } else {
        acc.includedInAnalysis = true;
      }

      if (!createdOrEnabledAccountIds.includes(acc.id)) {
        createdOrEnabledAccountIds.push(acc.id);
      }

      // Asegurar que exista regla si era una app bancaria nueva
      if (!g.matchedRuleId && g.pkg) {
        const existsRule = this.state.bankRules.some((r) => (r.appPatterns || []).some((p) => p.toLowerCase() === g.pkg.toLowerCase()));
        if (!existsRule) {
          this.state.bankRules.push({
            id: generateId('rule'),
            name: g.bankName,
            color: g.color || '#356E9E',
            appPatterns: [g.pkg],
            debitKeywords: ['débito', 'debito', 'retiro', 'compra', 'pago', 'consumo', 'cargo'],
            creditKeywords: ['abono', 'depósito', 'deposito', 'ingreso', 'recibiste', 'acredit'],
            atmKeywords: ['cajero', 'atm', 'retiro en efectivo'],
            amountRegex: '(?:monto|importe|total|valor|por)?\\s*:?\\s*(Bs\\.?|BOB|USD|\\$us|US\\$|\\$)\\s*([0-9]{1,3}(?:[.,][0-9]{3})*(?:[.,][0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?)',
            glosaRegex: '(?:glosa|concepto|detalle|descripción|descripcion|comercio|referencia)\\s*[:\\-]\\s*([^\\n\\r]{2,120})',
            enabled: true,
          });
        }
      }

      const idSet = new Set(g.notifIds || []);
      for (const raw of this.state.rawNotifications) {
        if (raw.status !== 'pending_selection' || !idSet.has(raw.id)) continue;
        const res = parseBankNotification(raw, this.state.bankRules, acc);
        raw.accountId = acc.id;
        if (res.status === 'parsed') {
          raw.status = 'parsed';
          this.state.transactions.unshift(res.transaction);
          parsedCount += 1;
        } else {
          raw.status = 'quarantine';
          this.state.quarantine.unshift(res.quarantineItem);
          quarantineCount += 1;
        }
      }
    }

    this.notify();
    return {
      accountIds: createdOrEnabledAccountIds,
      parsedCount,
      quarantineCount,
    };
  }

  /* ==========================================================================
     Cuentas, Activación Selectiva y Resumen Matemático Transparente
     ========================================================================== */

  getActiveAccounts() {
    return this.state.accounts.filter((a) => a.includedInAnalysis !== false);
  }

  getAccountById(accountId) {
    return this.state.accounts.find((a) => a.id === accountId) || null;
  }

  toggleAccountAnalysis(accountId, included) {
    const acc = this.getAccountById(accountId);
    if (!acc) return null;
    acc.includedInAnalysis = Boolean(included);
    this.notify();
    return acc;
  }

  getCashWallet() {
    return this.state.accounts.find((a) => a.type === 'cash') || null;
  }

  ensureCashWallet() {
    const existing = this.getCashWallet();
    if (existing) {
      if (existing.includedInAnalysis === false) {
        existing.includedInAnalysis = true;
        this.notify();
      }
      return existing;
    }
    const wallet = {
      id: 'acc_cash_bob',
      name: 'Billetera de Efectivo',
      bankName: 'Efectivo',
      shortCode: 'EF',
      type: 'cash',
      currency: 'BOB',
      initialBalance: 0,
      color: '#A87B3C',
      accountNumber: '',
      accountLast4: '',
      matchedRuleId: null,
      pkg: '',
      appPatterns: [],
      includedInAnalysis: true,
      lastReconciledAt: null,
    };
    this.state.accounts.push(wallet);
    this.notify();
    return wallet;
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
    for (const acc of this.getActiveAccounts()) {
      total += toBOB(this.getAccountBalance(acc.id), acc.currency, rate);
    }
    return round2(total);
  }

  getAccountSummary(accountId) {
    const isActiveGroup = !accountId || accountId === 'active';
    const rate = this.state.settings.exchangeRate || DEFAULT_EXCHANGE_RATE;
    const targetAccs = isActiveGroup ? this.getActiveAccounts() : [this.getAccountById(accountId)].filter(Boolean);
    const idSet = new Set(targetAccs.map((a) => a.id));
    const singleCurrency = targetAccs.length === 1 ? targetAccs[0].currency : 'BOB';

    let initialBalance = 0;
    for (const a of targetAccs) {
      initialBalance += singleCurrency === 'BOB' ? toBOB(a.initialBalance, a.currency, rate) : (Number(a.initialBalance) || 0);
    }

    let creditCount = 0;
    let debitCount = 0;
    let creditSum = 0;
    let debitSum = 0;
    let pendingCount = 0;
    let classifiedCount = 0;

    for (const tx of this.state.transactions) {
      if (!idSet.has(tx.accountId)) continue;
      const val = singleCurrency === 'BOB' ? toBOB(tx.amount, tx.currency, rate) : (Number(tx.amount) || 0);
      if (tx.direction === 'credit') { creditCount += 1; creditSum += val; }
      else { debitCount += 1; debitSum += val; }
      if (tx.status === 'pending') pendingCount += 1;
      else classifiedCount += 1;
    }

    const quarantineCount = this.state.quarantine.filter((q) => idSet.has(q.accountId)).length;
    initialBalance = round2(initialBalance);
    creditSum = round2(creditSum);
    debitSum = round2(debitSum);
    return {
      currency: singleCurrency,
      initialBalance,
      creditCount,
      creditSum,
      debitCount,
      debitSum,
      totalCount: creditCount + debitCount,
      pendingCount,
      classifiedCount,
      quarantineCount,
      balance: round2(initialBalance + creditSum - debitSum),
    };
  }

  getTransactionsForAccount(accountId) {
    if (!accountId || accountId === 'active') {
      const activeIds = new Set(this.getActiveAccounts().map((a) => a.id));
      return this.state.transactions
        .filter((t) => activeIds.has(t.accountId))
        .sort((a, b) => new Date(b.date) - new Date(a.date));
    }
    return this.state.transactions
      .filter((t) => t.accountId === accountId)
      .sort((a, b) => new Date(b.date) - new Date(a.date));
  }

  getQuarantineForAccount(accountId) {
    if (!accountId || accountId === 'active') {
      const activeIds = new Set(this.getActiveAccounts().map((a) => a.id));
      return this.state.quarantine.filter((q) => !q.accountId || activeIds.has(q.accountId));
    }
    return this.state.quarantine.filter((q) => q.accountId === accountId);
  }

  getPendingTransactions() {
    const activeIds = new Set(this.getActiveAccounts().map((a) => a.id));
    return this.state.transactions
      .filter((t) => t.status === 'pending' && activeIds.has(t.accountId))
      .sort((a, b) => new Date(b.date) - new Date(a.date));
  }

  addAccount({ name, type = 'bank', currency = 'BOB', initialBalance = 0, color = '#2F7D63', accountNumber = '' }) {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Ingresa un nombre para la cuenta.');
    const digits = String(accountNumber || '').replace(/\D/g, '');
    const last4 = digits.length >= 4 ? digits.slice(-4) : digits;
    const shortCode = cleanName.split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase().slice(0, 4) || 'CT';
    const acc = {
      id: generateId('acc'),
      name: cleanName,
      bankName: cleanName,
      shortCode,
      type: type === 'cash' ? 'cash' : 'bank',
      currency: currency === 'USD' ? 'USD' : 'BOB',
      initialBalance: round2(Number(initialBalance) || 0),
      color,
      accountNumber: accountNumber ? String(accountNumber).trim() : '',
      accountLast4: last4,
      matchedRuleId: null,
      pkg: '',
      appPatterns: [],
      includedInAnalysis: true,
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

  /* ==========================================================================
     Clasificación Inbox Zero, Transferencias, Splits y Conciliación
     ========================================================================== */

  getTransactionById(txId) {
    return this.state.transactions.find((t) => t.id === txId) || null;
  }

  classifyNormal(txId, { categoryId, note = '' }) {
    const tx = this.getTransactionById(txId);
    if (!tx) throw new Error('Movimiento no encontrado.');
    if (!categoryId) throw new Error('Selecciona una categoría del árbol.');
    if (tx.transferGroupId) this._unlinkTransferPartner(tx);
    tx.status = 'classified'; tx.kind = 'normal'; tx.categoryId = categoryId;
    tx.splits = null; tx.targetAccountId = null; tx.transferGroupId = null;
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

    if (!targetAccountId) throw new Error('Selecciona la cuenta destino.');
    if (targetAccountId === tx.accountId) throw new Error('La cuenta destino debe ser diferente a la origen.');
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
      throw new Error(`La suma de los sub-items debe ser exactamente ${tx.amount.toFixed(2)}.`);
    }
    if (tx.transferGroupId) this._unlinkTransferPartner(tx);
    tx.status = 'classified'; tx.kind = 'split'; tx.categoryId = null; tx.splits = sanitized;
    tx.transferGroupId = null; tx.targetAccountId = null; tx.note = String(note || tx.note || '').trim();
    this.notify();
    return tx;
  }

  _unlinkTransferPartner(tx) {
    const partner = this.state.transactions.find((t) => t.id !== tx.id && t.transferGroupId === tx.transferGroupId);
    if (partner) {
      if (partner.source === 'transfer_auto') this.state.transactions = this.state.transactions.filter((t) => t.id !== partner.id);
      else { partner.status = 'pending'; partner.kind = 'normal'; partner.transferGroupId = null; partner.targetAccountId = null; }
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
      glosa: String(glosa || 'Movimiento manual').trim(),
      note: String(note || '').trim(),
      status: 'classified',
      kind: 'normal',
      categoryId,
      splits: null,
      transferGroupId: null,
      targetAccountId: null,
      isAtmWithdrawal: false,
      source: 'manual',
      rawSnippet: '',
      createdAt: new Date().toISOString(),
    };
    this.state.transactions.unshift(tx);
    this.notify();
    return tx;
  }

  resolveQuarantine(qId, { accountId, amount, currency = 'BOB', direction = 'debit', isAtmWithdrawal = false, glosa = '' }) {
    const idx = this.state.quarantine.findIndex((q) => q.id === qId);
    if (idx === -1) throw new Error('Elemento de cuarentena no encontrado.');
    const q = this.state.quarantine[idx];
    const num = round2(Number(amount));
    if (!Number.isFinite(num) || num <= 0) throw new Error('Ingresa un monto mayor a 0.');
    const acc = this.getAccountById(accountId) || this.state.accounts[0];
    if (!acc) throw new Error('Activa o crea una cuenta antes de resolver.');
    const tx = {
      id: generateId('tx'),
      messageId: q.messageId,
      accountId: acc.id,
      bankName: q.bankName || acc.name,
      date: q.date || new Date().toISOString(),
      amount: num,
      currency: currency || acc.currency,
      direction: direction === 'credit' ? 'credit' : 'debit',
      glosa: String(glosa || q.notifTitle || 'Movimiento rescatado').trim(),
      note: '',
      status: 'pending',
      kind: 'normal',
      categoryId: null,
      splits: null,
      transferGroupId: null,
      targetAccountId: null,
      isAtmWithdrawal: Boolean(isAtmWithdrawal),
      source: 'quarantine_resolved',
      notifId: q.messageId,
      notifPkg: q.notifPkg || '',
      notifApp: q.notifApp || '',
      notifTitle: q.notifTitle || '',
      notifBody: q.rawBody || '',
      detectedAccountNumber: q.detectedAccountNumber || '',
      detectedAccountLast4: q.detectedAccountLast4 || '',
      rawSnippet: String(q.rawBody || '').slice(0, 260),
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
      adjustmentTx = {
        id: generateId('tx'),
        messageId: null,
        accountId: acc.id,
        bankName: acc.name,
        date: nowIso,
        amount: Math.abs(delta),
        currency: acc.currency,
        direction: delta > 0 ? 'credit' : 'debit',
        glosa: delta > 0 ? 'Ajuste por conciliación (intereses / saldo a favor)' : 'Ajuste por conciliación (comisión / gasto no registrado)',
        note: String(note || `Saldo anterior: ${current.toFixed(2)} → real: ${target.toFixed(2)}`).trim(),
        status: 'classified',
        kind: 'adjustment',
        categoryId: SYSTEM_ADJUSTMENTS_ID,
        splits: null,
        transferGroupId: null,
        targetAccountId: null,
        isAtmWithdrawal: false,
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
      if (parent.type === 'system') throw new Error('No se pueden agregar subcategorías a Ajustes.');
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
    if (cat.protected || cat.id === SYSTEM_ADJUSTMENTS_ID) throw new Error('No se puede eliminar la categoría del sistema.');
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
    if (!cleanName) throw new Error('Ingresa el nombre del banco o app.');
    const toList = (val) => Array.isArray(val) ? val.map((v) => String(v).trim()).filter(Boolean) : String(val || '').split(',').map((v) => v.trim()).filter(Boolean);
    const normalized = {
      id: ruleData.id || generateId('rule'),
      name: cleanName,
      color: ruleData.color || '#356E9E',
      appPatterns: toList(ruleData.appPatterns),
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

  /* ==========================================================================
     Análisis filtrado estrictamente a cuentas activas (includedInAnalysis !== false)
     ========================================================================== */

  getFilteredAnalytics({ range = 'month', startDate = '', endDate = '', accountId = 'all' } = {}) {
    const { start, end } = getDateRangeBounds(range, startDate, endDate);
    const rate = this.state.settings.exchangeRate || DEFAULT_EXCHANGE_RATE;
    const activeIds = new Set(this.getActiveAccounts().map((a) => a.id));

    const entries = [];
    let excludedTransfersCount = 0;
    let excludedTransfersTotalBOB = 0;
    let totalIncomeBOB = 0;
    let totalExpenseBOB = 0;

    for (const tx of this.state.transactions) {
      if (tx.status !== 'classified') continue;
      if (accountId === 'all' || accountId === 'active') {
        if (!activeIds.has(tx.accountId)) continue;
      } else if (tx.accountId !== accountId) {
        continue;
      }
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
    parsed.version = SCHEMA_VERSION;
    parsed.isDemo = false;
    parsed.accounts = parsed.accounts.map((a) => ({ ...a, includedInAnalysis: a.includedInAnalysis !== false }));
    if (!Array.isArray(parsed.categories) || !parsed.categories.length) parsed.categories = DEFAULT_CATEGORIES;
    if (!parsed.categories.some((c) => c.id === SYSTEM_ADJUSTMENTS_ID)) {
      parsed.categories.push(DEFAULT_CATEGORIES.find((c) => c.id === SYSTEM_ADJUSTMENTS_ID));
    }
    parsed.rawNotifications = Array.isArray(parsed.rawNotifications) ? parsed.rawNotifications : [];
    parsed.processedNotifIds = Array.isArray(parsed.processedNotifIds) ? parsed.processedNotifIds : [];
    parsed.quarantine = Array.isArray(parsed.quarantine) ? parsed.quarantine : [];
    parsed.bankRules = Array.isArray(parsed.bankRules) ? parsed.bankRules : DEFAULT_BANK_RULES;
    parsed.androidSync = {
      listenerEnabled: null,
      lastSyncAt: null,
      pendingAckIds: [],
      remainingOnPhone: 0,
      seenApps: [],
      ...(parsed.androidSync || {}),
    };
    this.replaceState(parsed, { fromRemote });
  }
}

export const store = new FinanceStore();
