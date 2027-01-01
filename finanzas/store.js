/**
 * store.js — Estado reactivo v3 de Finanzas en Bitácora (`bitacora_finanzas_v1`).
 *   - Basado 100% en extractos bancarios (PDF / CSV) y billetera de efectivo.
 *   - Sin notificaciones Android ni verificación de correo electrónico.
 *   - Migra automáticamente v1/v2 → v3 eliminando campos obsoletos.
 *   - Deduplicación determinista por fingerprint entre extractos solapados o re-subidos.
 *   - Ancla automáticamente `account.initialBalance` al saldo inicial del extracto más antiguo
 *     y detecta brechas matemáticas (meses faltantes) entre extractos consecutivos.
 */

import {
  DEFAULT_CATEGORIES,
  DEFAULT_EXCHANGE_RATE,
  SYSTEM_ADJUSTMENTS_ID,
  generateId,
  getBankMeta,
  getBranchCodePrefix,
  getCategoryById,
  getDateRangeBounds,
  getDescendantIds,
  getFullCategoryCode,
  matchCategoryAuto,
  matchCategoryByExactCode,
  matchQuickCodeForTransaction,
  normalizeAccountRuleKey,
  normalizeCategoryCode,
  normalizeCategoryKeywords,
  round2,
  toBOB,
} from './models.js';

export const STORAGE_KEY = 'bitacora_finanzas_v1';
export const SCHEMA_VERSION = 3;

export function createBlankState() {
  return {
    version: SCHEMA_VERSION,
    isDemo: false,
    updatedAt: new Date().toISOString(),
    accounts: [],
    categories: DEFAULT_CATEGORIES.map((c) => ({
      ...c,
      code: normalizeCategoryCode(c.code, 3),
      keywords: normalizeCategoryKeywords(c.keywords),
    })),
    accountRules: [],
    quickCodes: [],
    quickCodeAckIds: [],
    statements: [],
    transactions: [],
    settings: {
      exchangeRate: DEFAULT_EXCHANGE_RATE,
      lastDriveSyncAt: null,
      autoSyncDrive: true,
      quickCodeWindowMin: 45,
    },
  };
}

function normalizeDigits(str) {
  return String(str || '').replace(/\D/g, '');
}

function sanitizeLoadedState(parsed) {
  const clean = {
    version: SCHEMA_VERSION,
    isDemo: false,
    updatedAt: parsed.updatedAt || new Date().toISOString(),
    accounts: Array.isArray(parsed.accounts) ? parsed.accounts.map((a) => ({
      id: a.id || generateId('acc'),
      name: String(a.name || 'Cuenta').trim(),
      bankCode: a.bankCode || 'generic',
      bankName: a.bankName || a.name || 'Cuenta',
      shortCode: a.shortCode || 'CT',
      type: a.type === 'cash' ? 'cash' : 'bank',
      accountType: a.accountType || (a.type === 'cash' ? 'Efectivo' : 'Caja de Ahorro'),
      currency: a.currency === 'USD' ? 'USD' : 'BOB',
      initialBalance: round2(Number(a.initialBalance) || 0),
      initialBalanceAuto: a.initialBalanceAuto !== false,
      color: a.color || '#2F7D63',
      accountNumber: a.accountNumber || '',
      accountLast4: a.accountLast4 || normalizeDigits(a.accountNumber).slice(-4),
      includedInAnalysis: a.includedInAnalysis !== false,
      lastReconciledAt: a.lastReconciledAt || null,
    })) : [],
    categories: Array.isArray(parsed.categories) && parsed.categories.length
      ? parsed.categories.map((c) => ({ ...c, code: normalizeCategoryCode(c.code, 3), keywords: normalizeCategoryKeywords(c.keywords) }))
      : DEFAULT_CATEGORIES.map((c) => ({ ...c, code: normalizeCategoryCode(c.code, 3), keywords: normalizeCategoryKeywords(c.keywords) })),
    accountRules: Array.isArray(parsed.accountRules)
      ? parsed.accountRules
        .map((r) => ({
          id: r.id || generateId('arule'),
          accountKey: normalizeAccountRuleKey(r.accountKey || r.accountDisplay),
          accountDisplay: String(r.accountDisplay || r.accountKey || '').trim().slice(0, 32),
          direction: r.direction === 'credit' ? 'credit' : 'debit',
          categoryId: r.categoryId || '',
          createdAt: r.createdAt || new Date().toISOString(),
        }))
        .filter((r) => r.accountKey && r.categoryId)
      : [],
    quickCodes: Array.isArray(parsed.quickCodes)
      ? parsed.quickCodes
        .map((qc) => ({
          id: String(qc.id || generateId('qc')),
          code: normalizeCategoryCode(qc.code, 3),
          at: Number(qc.at) || 0,
          matchedTxId: qc.matchedTxId || null,
          createdAt: qc.createdAt || new Date().toISOString(),
        }))
        .filter((qc) => qc.id && qc.code.length >= 2 && qc.code.length <= 3 && Number.isFinite(qc.at) && qc.at > 0)
        .sort((a, b) => a.at - b.at)
      : [],
    quickCodeAckIds: Array.isArray(parsed.quickCodeAckIds)
      ? parsed.quickCodeAckIds.map((id) => String(id || '').trim()).filter(Boolean).slice(-500)
      : [],
    statements: Array.isArray(parsed.statements) ? parsed.statements.map((s) => ({ ...s })) : [],
    transactions: Array.isArray(parsed.transactions) ? parsed.transactions.map((t) => ({
      ...t,
      statementIds: Array.isArray(t.statementIds)
        ? t.statementIds
        : (t.statementId ? [t.statementId] : []),
    })) : [],
    settings: {
      exchangeRate: DEFAULT_EXCHANGE_RATE,
      lastDriveSyncAt: null,
      autoSyncDrive: true,
      quickCodeWindowMin: 45,
      ...(parsed.settings || {}),
    },
  };

  if (!clean.categories.some((c) => c.id === SYSTEM_ADJUSTMENTS_ID)) {
    const sys = DEFAULT_CATEGORIES.find((c) => c.id === SYSTEM_ADJUSTMENTS_ID);
    if (sys) clean.categories.push({ ...sys });
  }
  return clean;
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
          if ((!parsed.version || parsed.version < SCHEMA_VERSION) && parsed.isDemo === true) {
            const blank = createBlankState();
            this.persist(blank);
            return blank;
          }
          const sanitized = sanitizeLoadedState(parsed);
          if (!parsed.version || parsed.version < SCHEMA_VERSION) {
            this.persist(sanitized);
          }
          return sanitized;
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
     Motor de Extractos Bancarios (Emparejamiento, Deduplicación y Auditoría)
     ========================================================================== */

  findMatchingAccountForStatement(parsed) {
    if (!parsed) return null;
    const bankAccounts = this.state.accounts.filter((a) => a.type === 'bank');
    const stmtDigits = normalizeDigits(parsed.accountNumber);
    const stmtLast4 = parsed.accountLast4 || stmtDigits.slice(-4);
    const currency = parsed.currency || 'BOB';

    if (stmtDigits.length >= 6) {
      const exact = bankAccounts.find((a) => (
        a.currency === currency
        && normalizeDigits(a.accountNumber) === stmtDigits
      ));
      if (exact) return exact;
    }

    if (stmtLast4 && parsed.bankCode && parsed.bankCode !== 'generic') {
      const byBankAndLast4 = bankAccounts.find((a) => (
        a.currency === currency
        && a.bankCode === parsed.bankCode
        && a.accountLast4 === stmtLast4
      ));
      if (byBankAndLast4) return byBankAndLast4;
    }

    if (stmtLast4 && stmtDigits.length < 6) {
      const byLast4 = bankAccounts.find((a) => a.currency === currency && a.accountLast4 === stmtLast4);
      if (byLast4) return byLast4;
    }

    return null;
  }

  _buildSuggestedAccountName(parsed) {
    const bank = getBankMeta(parsed.bankCode);
    const label = bank.code === 'generic' ? (parsed.bankName || 'Banco') : bank.shortCode;
    const suffix = parsed.accountLast4 ? ` · *${parsed.accountLast4}` : '';
    const currSuffix = parsed.currency === 'USD' ? ' ($us)' : '';
    return `${label}${suffix}${currSuffix}`;
  }

  previewStatementImport(parsed, { targetAccountId = null } = {}) {
    if (!parsed || !Array.isArray(parsed.transactions)) {
      throw new Error('Extracto inválido para vista previa.');
    }
    const matchedAccount = targetAccountId
      ? this.getAccountById(targetAccountId)
      : this.findMatchingAccountForStatement(parsed);

    let duplicateCount = 0;
    let newCount = 0;
    let autoClassifiedCount = 0;

    const existingFingerprints = matchedAccount
      ? new Set(
        this.state.transactions
          .filter((t) => t.accountId === matchedAccount.id && t.fingerprint)
          .map((t) => t.fingerprint)
      )
      : null;

    const ownAccNum = parsed.accountNumber || matchedAccount?.accountNumber || '';
    const windowMin = Math.max(1, Number(this.state.settings.quickCodeWindowMin) || 45);
    const previewCodes = (this.state.quickCodes || [])
      .filter((qc) => qc && !qc.matchedTxId)
      .map((qc) => ({ ...qc }));
    for (const tx of parsed.transactions) {
      if (existingFingerprints && tx.fingerprint && existingFingerprints.has(tx.fingerprint)) {
        duplicateCount += 1;
      } else {
        newCount += 1;
        const direction = tx.direction === 'credit' ? 'credit' : 'debit';
        const qcHit = matchQuickCodeForTransaction(previewCodes, tx, { maxAfterMinutes: windowMin });
        const qcCat = qcHit ? matchCategoryByExactCode(this.state.categories, qcHit.code, direction) : null;
        if (qcHit && qcCat) {
          qcHit.matchedTxId = '__preview__';
          autoClassifiedCount += 1;
        } else if (matchCategoryAuto(this.state.categories, tx.glosa, direction, { accountRules: this.state.accountRules, ownAccountNumber: ownAccNum })) {
          autoClassifiedCount += 1;
        }
      }
    }

    return {
      matchedAccount,
      willCreateAccount: !matchedAccount,
      suggestedAccountName: matchedAccount ? matchedAccount.name : this._buildSuggestedAccountName(parsed),
      totalRows: parsed.transactions.length,
      newCount,
      duplicateCount,
      autoClassifiedCount,
      mathAudit: parsed.mathAudit,
    };
  }

  importStatement(parsed, { targetAccountId = null, accountName = null } = {}) {
    if (!parsed || !Array.isArray(parsed.transactions)) {
      throw new Error('El extracto no contiene datos válidos.');
    }

    let account = targetAccountId ? this.getAccountById(targetAccountId) : this.findMatchingAccountForStatement(parsed);
    let createdAccount = false;
    const bank = getBankMeta(parsed.bankCode);

    if (!account) {
      const digits = normalizeDigits(parsed.accountNumber);
      const last4 = parsed.accountLast4 || (digits.length >= 4 ? digits.slice(-4) : digits);
      account = {
        id: generateId('acc'),
        name: String(accountName || this._buildSuggestedAccountName(parsed)).trim(),
        bankCode: parsed.bankCode || 'generic',
        bankName: parsed.bankName || bank.name,
        shortCode: parsed.shortCode || bank.shortCode,
        type: 'bank',
        accountType: parsed.accountType || 'Caja de Ahorro',
        currency: parsed.currency === 'USD' ? 'USD' : 'BOB',
        initialBalance: round2(parsed.openingBalance || 0),
        initialBalanceAuto: true,
        color: parsed.color || bank.color,
        accountNumber: parsed.accountNumber || '',
        accountLast4: last4,
        includedInAnalysis: true,
        lastReconciledAt: null,
      };
      this.state.accounts.push(account);
      createdAccount = true;
    } else {
      if (!account.accountNumber && parsed.accountNumber) account.accountNumber = parsed.accountNumber;
      if (!account.accountLast4 && parsed.accountLast4) account.accountLast4 = parsed.accountLast4;
      if (account.bankCode === 'generic' && parsed.bankCode && parsed.bankCode !== 'generic') {
        account.bankCode = parsed.bankCode;
        account.bankName = parsed.bankName;
        account.shortCode = parsed.shortCode;
        account.color = parsed.color;
      }
    }

    const existingStmt = this.state.statements.find(
      (s) => s.accountId === account.id && s.statementKey === parsed.statementKey
    );
    const statementId = existingStmt ? existingStmt.id : generateId('stmt');

    const byFingerprint = new Map();
    for (const tx of this.state.transactions) {
      if (tx.accountId === account.id && tx.fingerprint) {
        byFingerprint.set(tx.fingerprint, tx);
      }
    }

    let importedCount = 0;
    let duplicateCount = 0;
    let autoClassifiedCount = 0;
    const nowIso = new Date().toISOString();
    const windowMin = Math.max(1, Number(this.state.settings.quickCodeWindowMin) || 45);
    const quickCodes = Array.isArray(this.state.quickCodes) ? this.state.quickCodes : [];

    for (const row of parsed.transactions) {
      const fp = row.fingerprint || '';
      if (fp && byFingerprint.has(fp)) {
        const existingTx = byFingerprint.get(fp);
        if (!Array.isArray(existingTx.statementIds)) {
          existingTx.statementIds = existingTx.statementId ? [existingTx.statementId] : [];
        }
        if (!existingTx.statementIds.includes(statementId)) {
          existingTx.statementIds.push(statementId);
        }
        duplicateCount += 1;
        continue;
      }

      const direction = row.direction === 'credit' ? 'credit' : 'debit';
      const glosa = String(row.glosa || 'Movimiento bancario').trim();
      const txId = generateId('tx');

      // Prioridad 1: código rápido de 2-3 letras ingresado tras pagar (enlace por hora)
      let qcMatch = null;
      let qcCatMatch = null;
      const candidateQc = matchQuickCodeForTransaction(quickCodes, row, { maxAfterMinutes: windowMin });
      if (candidateQc) {
        const catHit = matchCategoryByExactCode(this.state.categories, candidateQc.code, direction);
        if (catHit) {
          qcMatch = candidateQc;
          qcCatMatch = catHit;
          qcMatch.matchedTxId = txId;
        }
      }

      const autoMatch = qcCatMatch ? null : matchCategoryAuto(this.state.categories, glosa, direction, {
        accountRules: this.state.accountRules,
        ownAccountNumber: account.accountNumber || parsed.accountNumber || '',
      });
      if (qcCatMatch || autoMatch) autoClassifiedCount += 1;

      const tx = {
        id: txId,
        accountId: account.id,
        bankName: parsed.bankName || account.bankName,
        date: row.date,
        dateKey: row.dateKey,
        amount: round2(row.amount),
        currency: account.currency,
        direction,
        runningBalance: row.runningBalance !== null && row.runningBalance !== undefined ? round2(row.runningBalance) : null,
        glosa,
        channel: String(row.channel || '').trim(),
        location: String(row.location || '').trim(),
        txRef: String(row.txRef || '').trim(),
        note: '',
        status: (qcCatMatch || autoMatch) ? 'classified' : 'pending',
        kind: 'normal',
        categoryId: qcCatMatch ? qcCatMatch.category.id : (autoMatch ? autoMatch.category.id : null),
        autoCategorizedByCode: qcCatMatch ? qcCatMatch.code : (autoMatch ? (autoMatch.code || null) : null),
        autoCategorizedByQuickCode: Boolean(qcCatMatch),
        quickCodeId: qcMatch ? qcMatch.id : null,
        autoCategorizedByKeyword: autoMatch ? (autoMatch.keyword || null) : null,
        autoCategorizedByAccount: autoMatch ? (autoMatch.account || null) : null,
        splits: null,
        transferGroupId: null,
        targetAccountId: null,
        isAtmWithdrawal: Boolean(row.isAtmWithdrawal),
        source: 'statement',
        statementId,
        statementIds: [statementId],
        fingerprint: fp,
        createdAt: nowIso,
      };
      this.state.transactions.push(tx);
      if (fp) byFingerprint.set(fp, tx);
      importedCount += 1;
    }

    const stmtRecord = {
      id: statementId,
      statementKey: parsed.statementKey,
      accountId: account.id,
      fileName: parsed.fileName || 'extracto',
      format: parsed.format || 'generic_pdf',
      bankCode: parsed.bankCode || account.bankCode,
      bankName: parsed.bankName || account.bankName,
      accountNumber: parsed.accountNumber || account.accountNumber,
      currency: account.currency,
      periodLabel: parsed.periodLabel || '',
      periodStart: parsed.periodStart || '',
      periodEnd: parsed.periodEnd || '',
      openingBalance: round2(parsed.openingBalance || 0),
      calculatedClosingBalance: round2(parsed.calculatedClosingBalance || 0),
      declaredClosingBalance: round2(parsed.declaredClosingBalance || 0),
      declaredLiveBalance: parsed.declaredLiveBalance ?? null,
      totalCredits: round2(parsed.mathAudit?.totalCredits || 0),
      totalDebits: round2(parsed.mathAudit?.totalDebits || 0),
      txCount: parsed.transactions.length,
      importedCount,
      duplicateCount,
      mathVerified: Boolean(parsed.mathAudit?.verified),
      discrepancy: round2(parsed.mathAudit?.discrepancy || 0),
      verifiedRowsCount: parsed.mathAudit?.verifiedRowsCount || 0,
      rowMismatchCount: Array.isArray(parsed.mathAudit?.rowMismatches) ? parsed.mathAudit.rowMismatches.length : 0,
      importedAt: nowIso,
    };

    if (existingStmt) {
      const idx = this.state.statements.findIndex((s) => s.id === existingStmt.id);
      this.state.statements[idx] = { ...stmtRecord, importedCount: existingStmt.importedCount + importedCount };
    } else {
      this.state.statements.push(stmtRecord);
    }

    this.recomputeAccountAnchor(account.id);
    const continuity = this.getAccountStatementContinuity(account.id);
    this.notify();

    return {
      statement: stmtRecord,
      account,
      createdAccount,
      importedCount,
      duplicateCount,
      autoClassifiedCount,
      continuityWarnings: continuity.gaps,
      newBalance: this.getAccountBalance(account.id),
    };
  }

  recomputeAccountAnchor(accountId) {
    const acc = this.getAccountById(accountId);
    if (!acc || acc.type === 'cash' || acc.initialBalanceAuto === false) return;
    const stmts = this.getStatementsForAccount(accountId);
    if (stmts.length === 0) {
      acc.initialBalance = 0;
      return;
    }
    const earliest = stmts[0];
    if (Number.isFinite(Number(earliest.openingBalance))) {
      acc.initialBalance = round2(earliest.openingBalance);
    }
  }

  deleteStatement(statementId) {
    const stmt = this.state.statements.find((s) => s.id === statementId);
    if (!stmt) return false;
    const accountId = stmt.accountId;

    this.state.statements = this.state.statements.filter((s) => s.id !== statementId);

    const keep = [];
    for (const tx of this.state.transactions) {
      if (tx.source !== 'statement') {
        keep.push(tx);
        continue;
      }
      const ids = Array.isArray(tx.statementIds) ? tx.statementIds : (tx.statementId ? [tx.statementId] : []);
      if (!ids.includes(statementId)) {
        keep.push(tx);
        continue;
      }
      const remaining = ids.filter((id) => id !== statementId);
      if (remaining.length > 0) {
        tx.statementIds = remaining;
        if (tx.statementId === statementId) tx.statementId = remaining[0];
        keep.push(tx);
      } else if (tx.transferGroupId) {
        this._unlinkTransferPartner(tx);
      }
    }
    this.state.transactions = keep;

    this.recomputeAccountAnchor(accountId);
    this.notify();
    return true;
  }

  getStatementsForAccount(accountId = 'active') {
    let list;
    if (!accountId || accountId === 'all') {
      list = this.state.statements.slice();
    } else if (accountId === 'active') {
      const activeIds = new Set(this.getActiveAccounts().map((a) => a.id));
      list = this.state.statements.filter((s) => activeIds.has(s.accountId));
    } else {
      list = this.state.statements.filter((s) => s.accountId === accountId);
    }
    return list.sort((a, b) => {
      const ka = a.periodStart || a.importedAt || '';
      const kb = b.periodStart || b.importedAt || '';
      if (ka !== kb) return ka.localeCompare(kb);
      const ea = a.periodEnd || '';
      const eb = b.periodEnd || '';
      return ea.localeCompare(eb);
    });
  }

  getAccountStatementContinuity(accountId) {
    const stmts = this.getStatementsForAccount(accountId);
    const gaps = [];
    for (let i = 1; i < stmts.length; i += 1) {
      const prev = stmts[i - 1];
      const curr = stmts[i];
      const expectedOpening = round2(prev.calculatedClosingBalance);
      const actualOpening = round2(curr.openingBalance);
      const diff = round2(actualOpening - expectedOpening);
      if (Math.abs(diff) > 0.01) {
        gaps.push({
          fromStatement: prev,
          toStatement: curr,
          expectedOpening,
          actualOpening,
          difference: diff,
        });
      }
    }
    return { hasGaps: gaps.length > 0, gaps };
  }

  getAllContinuityWarnings() {
    const all = [];
    for (const acc of this.getActiveAccounts()) {
      if (acc.type !== 'bank') continue;
      const c = this.getAccountStatementContinuity(acc.id);
      for (const gap of c.gaps) all.push({ account: acc, ...gap });
    }
    return all;
  }

  /* ==========================================================================
     Cuentas, Saldos Exactos y Resumen Matemático
     ========================================================================== */

  getAccountById(accountId) {
    return this.state.accounts.find((a) => a.id === accountId) || null;
  }

  getActiveAccounts() {
    return this.state.accounts.filter((a) => a.includedInAnalysis !== false);
  }

  getCashWallet() {
    return this.state.accounts.find((a) => a.type === 'cash') || null;
  }

  ensureCashWallet() {
    let wallet = this.getCashWallet();
    if (wallet) return wallet;
    wallet = {
      id: generateId('acc'),
      name: 'Efectivo',
      bankCode: 'cash',
      bankName: 'Efectivo',
      shortCode: 'EF',
      type: 'cash',
      accountType: 'Efectivo',
      currency: 'BOB',
      initialBalance: 0,
      initialBalanceAuto: false,
      color: '#B8843B',
      accountNumber: '',
      accountLast4: '',
      includedInAnalysis: true,
      lastReconciledAt: null,
    };
    this.state.accounts.push(wallet);
    this.notify();
    return wallet;
  }

  toggleAccountAnalysis(accountId, included) {
    const acc = this.getAccountById(accountId);
    if (!acc) return null;
    acc.includedInAnalysis = Boolean(included);
    this.notify();
    return acc;
  }

  getAccountBalance(accountId) {
    const acc = this.getAccountById(accountId);
    if (!acc) return 0;
    let bal = Number(acc.initialBalance) || 0;
    for (const tx of this.state.transactions) {
      if (tx.accountId !== accountId) continue;
      if (tx.direction === 'credit') bal += Number(tx.amount) || 0;
      else bal -= Number(tx.amount) || 0;
    }
    return round2(bal);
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
    const rate = this.state.settings.exchangeRate || DEFAULT_EXCHANGE_RATE;
    if (!accountId || accountId === 'active') {
      const active = this.getActiveAccounts();
      const activeIds = new Set(active.map((a) => a.id));
      let initialBalance = 0;
      let creditSum = 0; let debitSum = 0;
      let creditCount = 0; let debitCount = 0;
      let pendingCount = 0; let classifiedCount = 0;

      for (const acc of active) initialBalance += toBOB(acc.initialBalance, acc.currency, rate);
      for (const tx of this.state.transactions) {
        if (!activeIds.has(tx.accountId)) continue;
        const val = toBOB(tx.amount, tx.currency, rate);
        if (tx.direction === 'credit') { creditSum += val; creditCount += 1; }
        else { debitSum += val; debitCount += 1; }
        if (tx.status === 'pending') pendingCount += 1;
        else classifiedCount += 1;
      }
      return {
        isCombined: true,
        currency: 'BOB',
        initialBalance: round2(initialBalance),
        creditSum: round2(creditSum),
        debitSum: round2(debitSum),
        creditCount,
        debitCount,
        totalCount: creditCount + debitCount,
        pendingCount,
        classifiedCount,
        balance: round2(initialBalance + creditSum - debitSum),
      };
    }

    const acc = this.getAccountById(accountId);
    if (!acc) {
      return {
        isCombined: false, currency: 'BOB', initialBalance: 0, creditSum: 0, debitSum: 0,
        creditCount: 0, debitCount: 0, totalCount: 0, pendingCount: 0, classifiedCount: 0, balance: 0,
      };
    }
    let creditSum = 0; let debitSum = 0;
    let creditCount = 0; let debitCount = 0;
    let pendingCount = 0; let classifiedCount = 0;
    for (const tx of this.state.transactions) {
      if (tx.accountId !== accountId) continue;
      if (tx.direction === 'credit') { creditSum += Number(tx.amount) || 0; creditCount += 1; }
      else { debitSum += Number(tx.amount) || 0; debitCount += 1; }
      if (tx.status === 'pending') pendingCount += 1;
      else classifiedCount += 1;
    }
    const initialBalance = round2(Number(acc.initialBalance) || 0);
    return {
      isCombined: false,
      currency: acc.currency,
      initialBalance,
      creditSum: round2(creditSum),
      debitSum: round2(debitSum),
      creditCount,
      debitCount,
      totalCount: creditCount + debitCount,
      pendingCount,
      classifiedCount,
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

  getPendingTransactions() {
    const activeIds = new Set(this.getActiveAccounts().map((a) => a.id));
    return this.state.transactions
      .filter((t) => t.status === 'pending' && activeIds.has(t.accountId))
      .sort((a, b) => new Date(b.date) - new Date(a.date));
  }

  addAccount({ name, type = 'bank', currency = 'BOB', initialBalance = 0, color = '#2F7D63', accountNumber = '' }) {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Ingresa un nombre para la cuenta.');
    const digits = normalizeDigits(accountNumber);
    const last4 = digits.length >= 4 ? digits.slice(-4) : digits;
    const shortCode = cleanName.split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase().slice(0, 4) || 'CT';
    const acc = {
      id: generateId('acc'),
      name: cleanName,
      bankCode: type === 'cash' ? 'cash' : 'generic',
      bankName: cleanName,
      shortCode,
      type: type === 'cash' ? 'cash' : 'bank',
      accountType: type === 'cash' ? 'Efectivo' : 'Caja de Ahorro',
      currency: currency === 'USD' ? 'USD' : 'BOB',
      initialBalance: round2(Number(initialBalance) || 0),
      initialBalanceAuto: false,
      color,
      accountNumber: accountNumber ? String(accountNumber).trim() : '',
      accountLast4: last4,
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
    if (patch.initialBalance !== undefined) {
      acc.initialBalance = round2(Number(patch.initialBalance) || 0);
      if (patch.initialBalanceAuto === undefined) acc.initialBalanceAuto = false;
    }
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
      accountId: targetAcc.id,
      bankName: targetAcc.name,
      date: tx.date,
      amount: counterpartAmount,
      currency: targetAcc.currency,
      direction: isFromDebit ? 'credit' : 'debit',
      runningBalance: null,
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
      statementId: null,
      statementIds: [],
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
      accountId: acc.id,
      bankName: acc.type === 'cash' ? 'Efectivo' : acc.name,
      date: date ? new Date(date).toISOString() : new Date().toISOString(),
      amount: num,
      currency: acc.currency,
      direction,
      runningBalance: null,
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
      statementId: null,
      statementIds: [],
      createdAt: new Date().toISOString(),
    };
    this.state.transactions.unshift(tx);
    this.notify();
    return tx;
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
        accountId: acc.id,
        bankName: acc.name,
        date: nowIso,
        amount: Math.abs(delta),
        currency: acc.currency,
        direction: delta > 0 ? 'credit' : 'debit',
        runningBalance: null,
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
        statementId: null,
        statementIds: [],
        createdAt: nowIso,
      };
      this.state.transactions.unshift(adjustmentTx);
    }
    this.notify();
    return { previousBalance: current, realBalance: target, delta, adjustmentTx };
  }

  /* ==========================================================================
     Árbol Infinito de Categorías y Claves de 2-3 Letras
     ========================================================================== */

  _normalizeAndValidateCategoryCode({ catId = null, parentId = null, type = 'expense', rawCode = '' }) {
    const raw = normalizeCategoryCode(rawCode, 3);
    if (!raw) return '';

    let clean = raw;
    if (!parentId) {
      // Rama principal: normalmente 1 letra (prefijo de rama), o 2-3 si es raíz independiente
      const hasChildren = catId ? this.state.categories.some((c) => c.parentId === catId) : false;
      clean = hasChildren ? raw.slice(0, 1) : raw;
      const firstLetter = clean.slice(0, 1);
      const rootConflict = this.state.categories.find(
        (c) => c.id !== catId && !c.parentId && c.type === type && normalizeCategoryCode(c.code, 1) === firstLetter
      );
      if (rootConflict) {
        throw new Error(`La letra inicial "${firstLetter}" ya está usada por la rama "${rootConflict.name}".`);
      }
    } else {
      const prefix = getBranchCodePrefix(this.state.categories, parentId);
      if (prefix) {
        // Si el usuario escribió la clave completa incluyendo la letra de la rama (ej. "ASU" en rama "A"), quitar el prefijo
        if (raw.length === 3 && raw[0] === prefix) {
          clean = raw.slice(1, 3);
        } else {
          clean = raw.slice(0, 2);
        }
      } else {
        if (raw.length === 1) {
          throw new Error('Ingresa 2 o 3 letras, o configura primero la 1ª letra en la rama principal.');
        }
        clean = raw;
      }
    }

    // Simular la lista resultante y verificar que no existan claves completas duplicadas en el mismo tipo
    const candidateId = catId || '__candidate__';
    const simulated = this.state.categories.map((c) => (c.id === catId ? { ...c, code: clean } : c));
    if (!catId) {
      simulated.push({ id: candidateId, name: '', parentId: parentId || null, type, code: clean });
    }

    const seen = new Map();
    for (const c of simulated) {
      if (c.type !== type || c.type === 'system') continue;
      const full = getFullCategoryCode(simulated, c.id);
      if (!full) continue;
      if (seen.has(full)) {
        const other = seen.get(full);
        const otherName = other.id === candidateId ? (c.name || 'otra categoría') : (other.name || 'otra categoría');
        throw new Error(`La clave "${full}" ya está asignada a "${otherName}".`);
      }
      seen.set(full, c);
    }

    return clean;
  }

  addCategory({ name, parentId = null, type = 'expense', color = '#2F7D63', code = '', keywords = [] }) {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Ingresa el nombre de la categoría.');
    let resolvedType = type;
    if (parentId) {
      const parent = getCategoryById(this.state.categories, parentId);
      if (!parent) throw new Error('Categoría padre no encontrada.');
      if (parent.type === 'system') throw new Error('No se pueden agregar subcategorías a Ajustes.');
      resolvedType = parent.type;
    }
    const cleanCode = this._normalizeAndValidateCategoryCode({
      catId: null,
      parentId: parentId || null,
      type: resolvedType,
      rawCode: code,
    });
    const cat = {
      id: generateId(resolvedType === 'income' ? 'inc' : 'exp'),
      name: cleanName,
      parentId: parentId || null,
      type: resolvedType,
      color: color || '#2F7D63',
      code: cleanCode,
      keywords: normalizeCategoryKeywords(keywords),
    };
    this.state.categories.push(cat);
    this.notify();
    return cat;
  }

  updateCategory(catId, { name, color, code, keywords }) {
    const cat = getCategoryById(this.state.categories, catId);
    if (!cat) throw new Error('Categoría no encontrada.');
    if (code !== undefined) {
      cat.code = this._normalizeAndValidateCategoryCode({
        catId: cat.id,
        parentId: cat.parentId,
        type: cat.type,
        rawCode: code,
      });
    }
    if (keywords !== undefined) {
      cat.keywords = normalizeCategoryKeywords(keywords);
    }
    if (name !== undefined && String(name).trim()) cat.name = String(name).trim();
    if (color) cat.color = color;
    this.notify();
    return cat;
  }

  setCategoryCode(catId, rawCode) {
    return this.updateCategory(catId, { code: rawCode });
  }

  addCategoryKeyword(catId, rawKeyword) {
    const cat = getCategoryById(this.state.categories, catId);
    if (!cat || cat.type === 'system') return null;
    const incoming = normalizeCategoryKeywords(rawKeyword);
    if (!incoming.length) return cat;
    const merged = normalizeCategoryKeywords([...(cat.keywords || []), ...incoming]);
    cat.keywords = merged;
    this.notify();
    return cat;
  }

  getAccountRule(accountNumber, direction) {
    const key = normalizeAccountRuleKey(accountNumber);
    if (!key) return null;
    const dir = direction === 'credit' ? 'credit' : 'debit';
    return (this.state.accountRules || []).find((r) => r.accountKey === key && r.direction === dir) || null;
  }

  setAccountRule({ accountNumber, direction, categoryId }) {
    const key = normalizeAccountRuleKey(accountNumber);
    if (!key) throw new Error('Ingresa un número de cuenta válido (al menos 6 dígitos).');
    const cat = getCategoryById(this.state.categories, categoryId);
    if (!cat || cat.type === 'system') throw new Error('Categoría inválida para la regla de cuenta.');
    const dir = direction === 'credit' ? 'credit' : 'debit';
    const display = String(accountNumber || key).replace(/\s+/g, '').slice(0, 32);
    if (!Array.isArray(this.state.accountRules)) this.state.accountRules = [];
    const existing = this.state.accountRules.find((r) => r.accountKey === key && r.direction === dir);
    if (existing) {
      existing.categoryId = cat.id;
      existing.accountDisplay = display;
      this.notify();
      return existing;
    }
    const rule = {
      id: generateId('arule'),
      accountKey: key,
      accountDisplay: display,
      direction: dir,
      categoryId: cat.id,
      createdAt: new Date().toISOString(),
    };
    this.state.accountRules.push(rule);
    this.notify();
    return rule;
  }

  removeAccountRule(ruleId) {
    if (!Array.isArray(this.state.accountRules)) return false;
    const before = this.state.accountRules.length;
    this.state.accountRules = this.state.accountRules.filter((r) => r.id !== ruleId);
    if (this.state.accountRules.length !== before) {
      this.notify();
      return true;
    }
    return false;
  }

  receiveQuickCodes(payload) {
    if (!payload || typeof payload !== 'object') {
      throw new Error('Paquete de códigos inválido.');
    }
    if (!Array.isArray(this.state.quickCodes)) this.state.quickCodes = [];
    if (!Array.isArray(this.state.quickCodeAckIds)) this.state.quickCodeAckIds = [];
    const seenIds = new Set(this.state.quickCodes.map((q) => q.id));
    const ackSet = new Set(this.state.quickCodeAckIds);

    const items = Array.isArray(payload.items) ? payload.items : [];
    let addedCount = 0;
    let duplicateCount = 0;
    for (const raw of items) {
      const id = String(raw?.id || '').trim();
      const code = normalizeCategoryCode(raw?.code, 3);
      const at = Number(raw?.at);
      if (!id || code.length < 2 || code.length > 3 || !Number.isFinite(at) || at <= 0) continue;
      if (!ackSet.has(id)) {
        this.state.quickCodeAckIds.push(id);
        ackSet.add(id);
      }
      if (seenIds.has(id)) {
        duplicateCount += 1;
        continue;
      }
      this.state.quickCodes.push({
        id,
        code,
        at,
        matchedTxId: null,
        createdAt: new Date().toISOString(),
      });
      seenIds.add(id);
      addedCount += 1;
    }
    if (this.state.quickCodeAckIds.length > 500) {
      this.state.quickCodeAckIds = this.state.quickCodeAckIds.slice(-500);
    }
    this.state.quickCodes.sort((a, b) => a.at - b.at);
    const { matchedCount } = this.applyQuickCodesToPending('all', { silent: true });
    this.notify();
    return {
      addedCount,
      duplicateCount,
      matchedCount,
      remainingOnPhone: Math.max(0, Number(payload.remaining) || 0),
    };
  }

  addManualQuickCode(rawCode, atMs = Date.now()) {
    const code = normalizeCategoryCode(rawCode, 3);
    if (code.length < 2 || code.length > 3) {
      throw new Error('Escribe un código de 2 o 3 letras (ej. AL o ASU).');
    }
    if (!Array.isArray(this.state.quickCodes)) this.state.quickCodes = [];
    const qc = {
      id: generateId('qc'),
      code,
      at: Number(atMs) || Date.now(),
      matchedTxId: null,
      createdAt: new Date().toISOString(),
    };
    this.state.quickCodes.push(qc);
    this.state.quickCodes.sort((a, b) => a.at - b.at);
    this.applyQuickCodesToPending('all', { silent: true });
    this.notify();
    return qc;
  }

  deleteQuickCode(id) {
    if (!Array.isArray(this.state.quickCodes)) return false;
    const before = this.state.quickCodes.length;
    this.state.quickCodes = this.state.quickCodes.filter((q) => q.id !== id);
    if (this.state.quickCodes.length !== before) {
      this.notify();
      return true;
    }
    return false;
  }

  applyQuickCodesToPending(accountId = 'all', { silent = false } = {}) {
    const quickCodes = Array.isArray(this.state.quickCodes) ? this.state.quickCodes : [];
    const pending = (accountId === 'all' ? this.state.transactions : this.getTransactionsForAccount(accountId))
      .filter((tx) => tx.status === 'pending')
      .slice()
      .sort((a, b) => Date.parse(a.date || '') - Date.parse(b.date || ''));
    const windowMin = Math.max(1, Number(this.state.settings.quickCodeWindowMin) || 45);
    let matchedCount = 0;

    for (const tx of pending) {
      const candidateQc = matchQuickCodeForTransaction(quickCodes, tx, { maxAfterMinutes: windowMin });
      if (!candidateQc) continue;
      const catHit = matchCategoryByExactCode(this.state.categories, candidateQc.code, tx.direction);
      if (!catHit) continue;
      tx.status = 'classified';
      tx.kind = 'normal';
      tx.categoryId = catHit.category.id;
      tx.autoCategorizedByCode = catHit.code;
      tx.autoCategorizedByQuickCode = true;
      tx.quickCodeId = candidateQc.id;
      tx.autoCategorizedByKeyword = null;
      tx.autoCategorizedByAccount = null;
      tx.splits = null;
      candidateQc.matchedTxId = tx.id;
      matchedCount += 1;
    }
    const unmatchedCodesCount = quickCodes.filter((q) => !q.matchedTxId).length;
    if (matchedCount > 0 && !silent) this.notify();
    return { matchedCount, unmatchedCodesCount };
  }

  countPendingCodeMatches(accountId = 'active') {
    const txs = accountId === 'all' ? this.state.transactions : this.getTransactionsForAccount(accountId);
    const windowMin = Math.max(1, Number(this.state.settings.quickCodeWindowMin) || 45);
    const previewCodes = (this.state.quickCodes || [])
      .filter((qc) => qc && !qc.matchedTxId)
      .map((qc) => ({ ...qc }));
    let count = 0;
    for (const tx of txs) {
      if (tx.status !== 'pending') continue;
      const qcHit = matchQuickCodeForTransaction(previewCodes, tx, { maxAfterMinutes: windowMin });
      const qcCat = qcHit ? matchCategoryByExactCode(this.state.categories, qcHit.code, tx.direction) : null;
      if (qcHit && qcCat) {
        qcHit.matchedTxId = '__preview__';
        count += 1;
        continue;
      }
      const acc = this.getAccountById(tx.accountId);
      if (matchCategoryAuto(this.state.categories, tx.glosa, tx.direction, {
        accountRules: this.state.accountRules,
        ownAccountNumber: acc?.accountNumber || '',
      })) {
        count += 1;
      }
    }
    return count;
  }

  applyCategoryCodesToPending(accountId = 'all') {
    const txs = accountId === 'all' ? this.state.transactions : this.getTransactionsForAccount(accountId);
    const totalPending = txs.filter((tx) => tx.status === 'pending').length;
    const qcRes = this.applyQuickCodesToPending(accountId, { silent: true });
    let matchedCount = qcRes.matchedCount;
    for (const tx of txs) {
      if (tx.status !== 'pending') continue;
      const acc = this.getAccountById(tx.accountId);
      const match = matchCategoryAuto(this.state.categories, tx.glosa, tx.direction, {
        accountRules: this.state.accountRules,
        ownAccountNumber: acc?.accountNumber || '',
      });
      if (match) {
        tx.status = 'classified';
        tx.kind = 'normal';
        tx.categoryId = match.category.id;
        tx.autoCategorizedByCode = match.code || null;
        tx.autoCategorizedByQuickCode = false;
        tx.quickCodeId = null;
        tx.autoCategorizedByKeyword = match.keyword || null;
        tx.autoCategorizedByAccount = match.account || null;
        tx.splits = null;
        matchedCount += 1;
      }
    }
    if (matchedCount > 0) this.notify();
    return { matchedCount, totalPending };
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
    if (Array.isArray(this.state.accountRules)) {
      this.state.accountRules = this.state.accountRules.filter((r) => r.categoryId !== cat.id);
    }
    this.state.categories = this.state.categories.filter((c) => c.id !== cat.id);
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
    const sanitized = sanitizeLoadedState(parsed);
    this.replaceState(sanitized, { fromRemote });
  }
}

export const store = new FinanceStore();
