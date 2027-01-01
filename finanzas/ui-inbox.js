/**
 * ui-inbox.js — Bandeja Inbox Zero alimentada por extractos bancarios (PDF / CSV).
 *   - Sin cuentas: zona drag-and-drop para subir uno o varios extractos (BCP, Banco Ganadero, etc.).
 *   - Con cuentas: fórmula matemática exacta (Saldo Inicial + Entradas − Salidas = Saldo Actual),
 *     alerta de continuidad entre extractos, selector de cuentas, filtros (Todos / Pendientes / Clasificados)
 *     y cajón de clasificación Inbox Zero (Normal / Transferencia + Retiro ATM / Dividir Pago).
 */

import { escapeHtml, extractCounterpartyAccount, flattenCategoryOptions, formatDateTime, formatMoney, generateId, getCategoryPath, round2 } from './models.js';
import { store } from './store.js';

export function buildCategorySelectOptions(categories, { types, selectedId = '' }) {
  const flat = flattenCategoryOptions(categories, { types });
  return flat
    .map((opt) => {
      const indent = '\u00A0\u00A0'.repeat(opt.depth * 2);
      const prefix = opt.depth > 0 ? '└ ' : '';
      const codeTag = opt.fullCode ? ` [${opt.fullCode}]` : '';
      return `<option value="${escapeHtml(opt.id)}" ${opt.id === selectedId ? 'selected' : ''}>${indent}${prefix}${escapeHtml(opt.name)}${escapeHtml(codeTag)}</option>`;
    })
    .join('');
}

function bindDropzone(zone, input, onFiles) {
  if (!zone || !input) return;
  input.addEventListener('change', (e) => {
    const files = Array.from(e.target.files || []);
    input.value = '';
    if (files.length > 0) onFiles(files);
  });
  zone.addEventListener('dragover', (e) => {
    e.preventDefault();
    zone.classList.add('is-dragover');
  });
  zone.addEventListener('dragleave', () => zone.classList.remove('is-dragover'));
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.classList.remove('is-dragover');
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length > 0) onFiles(files);
  });
}

export function renderInboxView(container, ctx) {
  const activeAccounts = store.getActiveAccounts();

  if (activeAccounts.length === 1) {
    ctx.selectedAccountId = activeAccounts[0].id;
  } else if (ctx.selectedAccountId && ctx.selectedAccountId !== 'active' && !activeAccounts.some((a) => a.id === ctx.selectedAccountId)) {
    ctx.selectedAccountId = 'active';
  } else if (!ctx.selectedAccountId) {
    ctx.selectedAccountId = activeAccounts.length === 1 ? activeAccounts[0].id : 'active';
  }

  // Estado limpio: asistente de carga de extractos bancarios
  if (activeAccounts.length === 0) {
    container.innerHTML = `
      <div class="fin-page-head">
        <div>
          <h2>Finanzas · Escáner de Extractos Bancarios</h2>
          <p class="fin-page-sub">Sube tus extractos mensuales en PDF o CSV. La app verifica cada movimiento matemáticamente y calcula tu saldo exacto.</p>
        </div>
      </div>

      <label class="fin-dropzone" id="fin-inbox-dropzone" for="fin-upload-input">
        <input type="file" id="fin-upload-input" class="fin-hidden" multiple accept=".pdf,.csv,.tsv,.txt,application/pdf,text/csv" />
        <div class="fin-dropzone-icon">📄</div>
        <div class="fin-dropzone-title">Arrastra tus extractos aquí o pulsa para seleccionarlos</div>
        <div class="fin-dropzone-sub">Puedes subir uno o varios meses a la vez · Se procesan 100% en tu dispositivo</div>
        <div class="fin-bank-chips">
          <span class="fin-chip fin-chip-brass">Banco BCP (PDF)</span>
          <span class="fin-chip fin-chip-income">Banco Ganadero (PDF)</span>
          <span class="fin-chip fin-chip-transfer">BNB · BMSC · BISA · Unión</span>
          <span class="fin-chip fin-chip-neutral">CSV / TSV</span>
        </div>
      </label>

      <div class="fin-card" style="margin-top:14px;">
        <h3 class="fin-sec-title">¿Cómo funciona el cálculo exacto?</h3>
        <ul class="fin-steps-list">
          <li><strong>1. Escaneo local y privado:</strong> tus extractos PDF o CSV nunca salen de tu dispositivo (solo se respaldan en tu Drive si lo activas).</li>
          <li><strong>2. Auditoría fila por fila:</strong> verifica <code>Saldo Inicial + Entradas − Salidas = Saldo Final</code> al centavo y evita duplicados si subes el mismo mes dos veces.</li>
          <li><strong>3. Clasificación automática por claves:</strong> configura claves de 2–3 letras en <strong>Árbol → Editor</strong> y al escribirlas en el motivo del pago se separan solas.</li>
        </ul>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
          <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" id="fin-inbox-go-accounts">Crear cuenta manual</button>
          <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" id="fin-inbox-add-cash">+ Activar Efectivo</button>
        </div>
      </div>
    `;

    bindDropzone(
      container.querySelector('#fin-inbox-dropzone'),
      container.querySelector('#fin-upload-input'),
      (files) => ctx.openStatementUploadModal(files)
    );
    container.querySelector('#fin-inbox-go-accounts')?.addEventListener('click', () => ctx.switchSubTab('accounts'));
    container.querySelector('#fin-inbox-add-cash')?.addEventListener('click', () => {
      store.ensureCashWallet();
      ctx.toast('Billetera de Efectivo activada.', 'success');
    });
    return;
  }

  const selectedAccId = ctx.selectedAccountId;
  const summary = store.getAccountSummary(selectedAccId);
  const allTxForScope = store.getTransactionsForAccount(selectedAccId);
  const filter = ctx.inboxFilter || 'all';
  const pendingCodeMatches = store.countPendingCodeMatches(selectedAccId);

  let visibleTx = allTxForScope;
  if (filter === 'pending') visibleTx = allTxForScope.filter((t) => t.status === 'pending');
  else if (filter === 'classified') visibleTx = allTxForScope.filter((t) => t.status === 'classified');

  const stmtsForScope = store.getStatementsForAccount(selectedAccId);
  const continuityWarnings = selectedAccId === 'active'
    ? store.getAllContinuityWarnings()
    : store.getAccountStatementContinuity(selectedAccId).gaps;
  const hasUnverifiedStmt = stmtsForScope.some((s) => !s.mathVerified);

  const accountTabsHtml = activeAccounts.length > 1 ? `
    <div class="fin-pill-group" style="margin-bottom:10px;flex-wrap:wrap;">
      <button type="button" class="fin-pill-btn ${selectedAccId === 'active' ? 'active' : ''}" data-fin-acc-tab="active">Todas (${activeAccounts.length})</button>
      ${activeAccounts.map((acc) => {
        const bal = store.getAccountBalance(acc.id);
        return `<button type="button" class="fin-pill-btn ${selectedAccId === acc.id ? 'active' : ''}" data-fin-acc-tab="${escapeHtml(acc.id)}">
          <span class="fin-dot" style="background:${escapeHtml(acc.color)};margin-right:4px;vertical-align:middle;"></span>${escapeHtml(acc.name)} · <span class="fin-mono">${escapeHtml(formatMoney(bal, acc.currency))}</span>
        </button>`;
      }).join('')}
    </div>` : '';

  const gapBannerHtml = (continuityWarnings.length > 0 || hasUnverifiedStmt) ? `
    <div class="fin-gap-alert">
      <div>
        <strong>${continuityWarnings.length > 0 ? `Falta continuidad entre ${continuityWarnings.length} par(es) de extractos.` : 'Hay extractos con diferencia matemática.'}</strong>
        <span>Revisa la pestaña Extractos para ver qué mes falta o qué fila difiere.</span>
      </div>
      <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" data-fin-goto="statements">Ver extractos</button>
    </div>` : '';

  const mathPill = hasUnverifiedStmt
    ? '<span class="fin-math-badge warn">⚠ Revisar extracto</span>'
    : (stmtsForScope.length > 0 ? '<span class="fin-math-badge ok">✓ Cuadra exacto</span>' : '');

  const txListHtml = visibleTx.length > 0 ? visibleTx.map((tx) => {
    const acc = store.getAccountById(tx.accountId);
    const isDebit = tx.direction === 'debit';
    const isTransfer = tx.kind === 'transfer';
    let badgeHtml = '';
    if (tx.status === 'pending') {
      badgeHtml = '<span class="fin-chip fin-chip-amber">Pendiente</span>';
    } else if (isTransfer) {
      const target = store.getAccountById(tx.targetAccountId);
      badgeHtml = `<span class="fin-chip fin-chip-transfer">Transf. ${isDebit ? '→' : '←'} ${escapeHtml(target ? target.name : '')}</span>`;
    } else if (tx.kind === 'split') {
      badgeHtml = `<span class="fin-chip fin-chip-brass">Dividido (${tx.splits?.length || 0})</span>`;
    } else if (tx.kind === 'adjustment') {
      badgeHtml = '<span class="fin-chip fin-chip-neutral">Ajuste</span>';
    } else {
      const autoTag = tx.autoCategorizedByCode
        ? `<span class="fin-chip fin-chip-brass fin-mono">⚡ ${tx.autoCategorizedByQuickCode ? '🏷️ ' : ''}${escapeHtml(tx.autoCategorizedByCode)}</span>`
        : tx.autoCategorizedByAccount
          ? `<span class="fin-chip fin-chip-brass fin-mono">⚡ Cta. ${escapeHtml(tx.autoCategorizedByAccount)}</span>`
          : tx.autoCategorizedByKeyword
            ? `<span class="fin-chip fin-chip-brass">⚡ "${escapeHtml(tx.autoCategorizedByKeyword)}"</span>`
            : '';
      badgeHtml = `<span class="fin-chip fin-chip-income">${escapeHtml(getCategoryPath(store.state.categories, tx.categoryId))}</span>${autoTag}`;
    }

    return `
      <article class="fin-inbox-card ${tx.status === 'pending' ? 'is-pending' : ''}" data-fin-open-tx="${escapeHtml(tx.id)}" role="button" tabindex="0">
        <div class="fin-inbox-card-top">
          <div class="fin-inbox-card-main">
            <div class="fin-inbox-glosa">${escapeHtml(tx.glosa)}</div>
            <div class="fin-inbox-meta">
              <span class="fin-chip fin-chip-neutral"><span class="fin-dot" style="background:${escapeHtml(acc ? acc.color : '#888')}"></span>${escapeHtml(acc ? acc.name : tx.bankName)}</span>
              <span>${escapeHtml(formatDateTime(tx.date))}</span>
              ${tx.channel ? `<span>· ${escapeHtml(tx.channel)}</span>` : ''}
              ${tx.location ? `<span>· ${escapeHtml(tx.location)}</span>` : ''}
              ${tx.isAtmWithdrawal ? '<span class="fin-chip fin-chip-cash">Cajero ATM</span>' : ''}
            </div>
            <div class="fin-inbox-badges">
              ${badgeHtml}
              ${tx.runningBalance !== null && tx.runningBalance !== undefined
                ? `<span class="fin-muted fin-mono" style="font-size:11px;">Saldo extracto: ${escapeHtml(formatMoney(tx.runningBalance, tx.currency))}</span>`
                : ''}
            </div>
          </div>
          <div class="fin-inbox-amt-col">
            <div class="fin-inbox-amt fin-mono ${isTransfer ? 'fin-text-transfer' : isDebit ? 'fin-text-expense' : 'fin-text-income'}">${escapeHtml(formatMoney(isDebit ? -tx.amount : tx.amount, tx.currency, { signed: true }))}</div>
            <div class="fin-muted" style="font-size:11px;">${tx.status === 'pending' ? 'Clasificar ▸' : 'Editar ▸'}</div>
          </div>
        </div>
      </article>`;
  }).join('') : `
    <div class="fin-empty">
      <h3>${filter === 'pending' ? '¡Bandeja al día!' : 'Sin movimientos en este filtro'}</h3>
      <p>${filter === 'pending'
        ? 'Todos los movimientos de tus extractos ya están clasificados.'
        : 'Sube un extracto PDF o CSV para cargar movimientos.'}</p>
      <button type="button" class="fin-btn fin-btn-primary fin-btn-sm" id="fin-empty-upload">📄 Subir extractos</button>
    </div>`;

  container.innerHTML = `
    <div class="fin-page-head">
      <div>
        <h2>Bandeja de movimientos</h2>
        <p class="fin-page-sub">Clasifica ingresos, gastos, transferencias o pagos divididos.</p>
      </div>
      <div class="fin-page-actions">
        <button type="button" class="fin-btn fin-btn-primary fin-btn-sm" id="fin-inbox-upload-btn">📄 Subir más extractos</button>
      </div>
    </div>

    ${gapBannerHtml}
    ${accountTabsHtml}

    <div class="fin-math-strip">
      <div class="fin-math-head">
        <span>Fórmula exacta ${summary.isCombined ? '(patrimonio combinado en Bs)' : ''}</span>
        ${mathPill}
      </div>
      <div class="fin-math-eq fin-mono">
        <span>Ini: <strong>${escapeHtml(formatMoney(summary.initialBalance, summary.currency))}</strong></span>
        <span class="fin-muted">+</span>
        <span class="fin-text-income">Entradas (${summary.creditCount}): <strong>${escapeHtml(formatMoney(summary.creditSum, summary.currency))}</strong></span>
        <span class="fin-muted">−</span>
        <span class="fin-text-expense">Salidas (${summary.debitCount}): <strong>${escapeHtml(formatMoney(summary.debitSum, summary.currency))}</strong></span>
        <span class="fin-muted">=</span>
        <strong class="fin-math-result">${escapeHtml(formatMoney(summary.balance, summary.currency))}</strong>
      </div>
    </div>

    <div class="fin-filter-bar">
      <div class="fin-pill-group">
        <button type="button" class="fin-pill-btn ${filter === 'all' ? 'active' : ''}" data-fin-ifilter="all">Todos (${allTxForScope.length})</button>
        <button type="button" class="fin-pill-btn ${filter === 'pending' ? 'active' : ''}" data-fin-ifilter="pending">Pendientes (${summary.pendingCount})</button>
        <button type="button" class="fin-pill-btn ${filter === 'classified' ? 'active' : ''}" data-fin-ifilter="classified">Clasificados (${summary.classifiedCount})</button>
      </div>
      ${pendingCodeMatches > 0 ? `<button type="button" class="fin-btn fin-btn-primary fin-btn-sm" id="fin-inbox-apply-codes">⚡ Aplicar claves (${pendingCodeMatches})</button>` : ''}
      ${summary.pendingCount > 0 ? `<button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" id="fin-classify-next">Clasificar siguiente (${summary.pendingCount})</button>` : ''}
    </div>

    <div class="fin-inbox-list">${txListHtml}</div>
  `;

  container.querySelector('#fin-inbox-upload-btn')?.addEventListener('click', () => ctx.openStatementUploadModal());
  container.querySelector('#fin-empty-upload')?.addEventListener('click', () => ctx.openStatementUploadModal());
  container.querySelectorAll('[data-fin-goto]').forEach((b) => b.addEventListener('click', () => ctx.switchSubTab(b.getAttribute('data-fin-goto'))));
  container.querySelectorAll('[data-fin-acc-tab]').forEach((b) => b.addEventListener('click', () => {
    ctx.selectedAccountId = b.getAttribute('data-fin-acc-tab');
    renderInboxView(container, ctx);
  }));
  container.querySelectorAll('[data-fin-ifilter]').forEach((b) => b.addEventListener('click', () => {
    ctx.inboxFilter = b.getAttribute('data-fin-ifilter');
    renderInboxView(container, ctx);
  }));
  container.querySelector('#fin-inbox-apply-codes')?.addEventListener('click', () => {
    const res = store.applyCategoryCodesToPending(selectedAccId);
    if (res.matchedCount > 0) {
      ctx.toast(`Se clasificaron ${res.matchedCount} movimiento(s) automáticamente por clave.`, 'success');
    } else {
      ctx.toast('No hubo coincidencias nuevas con tus claves.', 'info');
    }
  });
  container.querySelector('#fin-classify-next')?.addEventListener('click', () => {
    const next = allTxForScope.find((t) => t.status === 'pending');
    if (next) openClassificationDrawer(next.id, ctx);
  });
  container.querySelectorAll('[data-fin-open-tx]').forEach((card) => {
    const open = () => openClassificationDrawer(card.getAttribute('data-fin-open-tx'), ctx);
    card.addEventListener('click', open);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
    });
  });
}

export function openClassificationDrawer(txId, ctx) {
  const tx = store.getTransactionById(txId);
  if (!tx) return;
  const backdrop = document.getElementById('fin-drawer-backdrop');
  const panel = document.getElementById('fin-drawer-panel');
  if (!backdrop || !panel) return;

  const acc = store.getAccountById(tx.accountId);
  const cashWallet = store.getCashWallet();
  const isDebit = tx.direction === 'debit';
  const matches = store.findTransferMatches(tx.id);

  let activeMode = 'normal';
  if (tx.kind === 'transfer') activeMode = 'transfer';
  else if (tx.kind === 'split') activeMode = 'split';
  else if (tx.isAtmWithdrawal || matches.length > 0) activeMode = 'transfer';

  const otherAccounts = store.state.accounts.filter((a) => a.id !== tx.accountId);
  const defaultTargetAccId = tx.isAtmWithdrawal && cashWallet && cashWallet.id !== tx.accountId
    ? cashWallet.id
    : (otherAccounts[0] ? otherAccounts[0].id : '');

  const categoryTypes = isDebit ? ['expense'] : ['income'];
  const flatCats = flattenCategoryOptions(store.state.categories, { types: categoryTypes });
  let selectedCatId = tx.categoryId || (flatCats[0] ? flatCats[0].id : '');
  let selectedTargetAccId = defaultTargetAccId;
  let selectedMatchId = matches[0] ? matches[0].id : '';
  let transferMode = matches.length > 0 ? 'pair' : 'account';
  let noteDraft = tx.note || '';
  let rememberKeywordDraft = '';
  const detectedAccount = extractCounterpartyAccount(tx.glosa, acc?.accountNumber || '');
  const existingAccountRule = detectedAccount ? store.getAccountRule(detectedAccount.key, tx.direction) : null;
  let rememberAccountChecked = Boolean(existingAccountRule);
  let rememberAccountDraft = detectedAccount ? detectedAccount.display : (tx.autoCategorizedByAccount || '');
  let errorMsg = '';

  let splitRows = Array.isArray(tx.splits) && tx.splits.length >= 2
    ? tx.splits.map((s) => ({ id: s.id, categoryId: s.categoryId, amount: s.amount }))
    : [
        { id: generateId('sr'), categoryId: flatCats[0]?.id || '', amount: round2(tx.amount * 0.65) },
        { id: generateId('sr'), categoryId: flatCats[1]?.id || flatCats[0]?.id || '', amount: round2(tx.amount - round2(tx.amount * 0.65)) },
      ];

  const close = () => {
    backdrop.classList.add('fin-hidden');
    backdrop.setAttribute('aria-hidden', 'true');
  };

  const renderDrawer = () => {
    const splitSumCents = splitRows.reduce((s, r) => s + Math.round((Number(r.amount) || 0) * 100), 0);
    const parentCents = Math.round(tx.amount * 100);
    const diffCents = parentCents - splitSumCents;
    const diffVal = round2(diffCents / 100);
    const meterClass = diffCents === 0 ? 'ok' : diffCents > 0 ? 'warn' : 'err';
    const meterText = diffCents === 0 ? 'Cuadra exacto' : diffCents > 0 ? `Falta ${formatMoney(diffVal, tx.currency)}` : `Excede ${formatMoney(Math.abs(diffVal), tx.currency)}`;

    let bodyHtml = '';
    if (activeMode === 'normal') {
      const accountRuleLabel = detectedAccount
        ? `Asignar siempre el Nº de cuenta <strong class="fin-mono">${escapeHtml(detectedAccount.display)}</strong> a esta categoría`
        : 'Asignar siempre todas las transferencias del mismo Nº de cuenta a esta categoría';
      bodyHtml = `
        <div class="fin-form-group">
          <label class="fin-label" for="fin-drw-cat">${isDebit ? 'Rama de gasto' : 'Rama de ingreso'}</label>
          <select id="fin-drw-cat" class="fin-select">${buildCategorySelectOptions(store.state.categories, { types: categoryTypes, selectedId: selectedCatId })}</select>
        </div>
        <div class="fin-form-group fin-account-rule-box">
          <label class="fin-checkbox-row" for="fin-drw-acc-rule" style="align-items:flex-start;gap:8px;cursor:pointer;">
            <input type="checkbox" id="fin-drw-acc-rule" ${rememberAccountChecked ? 'checked' : ''} style="margin-top:2px;" />
            <span style="font-size:12.5px;line-height:1.35;">${accountRuleLabel}</span>
          </label>
          ${rememberAccountChecked && !detectedAccount ? `
            <input type="text" id="fin-drw-acc-num" class="fin-input fin-mono" value="${escapeHtml(rememberAccountDraft)}" placeholder="Ej. 701-51234567-3-89" style="margin-top:8px;" />
          ` : ''}
          <p class="fin-hint" style="margin:5px 0 0;">Aplica automáticamente a los movimientos pendientes y futuros extractos con esa cuenta (siempre podrás editarlos manualmente).</p>
        </div>
        <div class="fin-form-group">
          <label class="fin-label" for="fin-drw-kw">Recordar palabra/frase del motivo (opcional)</label>
          <input type="text" id="fin-drw-kw" class="fin-input" value="${escapeHtml(rememberKeywordDraft)}" placeholder="Ej. Hipermaxi, Farmacorp, pago luz..." />
          <p class="fin-hint" style="margin-top:4px;">Si este QR tiene motivo fijo, guarda aquí una palabra o frase para que futuros extractos se clasifiquen solos.</p>
        </div>
        <div class="fin-form-group">
          <label class="fin-label" for="fin-drw-note">Nota corta (opcional)</label>
          <input type="text" id="fin-drw-note" class="fin-input" value="${escapeHtml(noteDraft)}" placeholder="Ej. Almuerzo, factura #104..." />
        </div>`;
    } else if (activeMode === 'transfer') {
      const matchHtml = matches.length > 0 ? `
        <div class="fin-match-box">
          <div style="font-size:12px;font-weight:600;color:var(--fin-transfer);">Movimiento coincidente en otra cuenta (±3 días)</div>
          ${matches.map((m) => {
            const mAcc = store.getAccountById(m.accountId);
            return `<label class="fin-match-opt">
              <input type="radio" name="fin-drw-match" value="${escapeHtml(m.id)}" ${transferMode === 'pair' && selectedMatchId === m.id ? 'checked' : ''} />
              <div style="flex:1;min-width:0;">
                <div style="font-weight:600;font-size:12.5px;">${escapeHtml(mAcc ? mAcc.name : m.bankName)} — ${escapeHtml(m.glosa)}</div>
                <div class="fin-muted" style="font-size:11px;">${escapeHtml(formatDateTime(m.date))} · ${escapeHtml(formatMoney(m.direction === 'debit' ? -m.amount : m.amount, m.currency, { signed: true }))}</div>
              </div>
            </label>`;
          }).join('')}
          <label class="fin-match-opt">
            <input type="radio" name="fin-drw-match" value="__manual__" ${transferMode === 'account' ? 'checked' : ''} />
            <div style="font-size:12.5px;">Mover hacia otra cuenta o Billetera de Efectivo</div>
          </label>
        </div>` : '';

      const targetHtml = (matches.length === 0 || transferMode === 'account') ? `
        <div class="fin-form-group">
          <label class="fin-label" for="fin-drw-target">${isDebit ? 'Cuenta destino' : 'Cuenta origen'}</label>
          ${otherAccounts.length > 0
            ? `<select id="fin-drw-target" class="fin-select">${otherAccounts.map((a) => `<option value="${escapeHtml(a.id)}" ${a.id === selectedTargetAccId ? 'selected' : ''}>${escapeHtml(a.name)} (${a.currency})</option>`).join('')}</select>`
            : '<p class="fin-hint">Sube otro extracto o activa la Billetera de Efectivo para enlazar transferencias internas.</p>'}
          ${tx.isAtmWithdrawal ? `<button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" id="fin-ensure-cash" style="margin-top:6px;">+ Enviar a Billetera de Efectivo</button>` : ''}
        </div>` : '';

      bodyHtml = `<p class="fin-hint" style="margin-bottom:10px;">Mueve saldo entre tus cuentas sin inflar gastos ni ingresos.</p>${matchHtml}${targetHtml}
        <div class="fin-form-group">
          <label class="fin-label" for="fin-drw-note">Nota (opcional)</label>
          <input type="text" id="fin-drw-note" class="fin-input" value="${escapeHtml(noteDraft)}" />
        </div>`;
    } else {
      bodyHtml = `
        <p class="fin-hint" style="margin-bottom:10px;">La suma debe igualar exactamente <strong class="fin-mono">${escapeHtml(formatMoney(tx.amount, tx.currency))}</strong>.</p>
        ${splitRows.map((row, idx) => `
          <div class="fin-split-row">
            <select class="fin-select" data-fin-split-cat="${idx}">${buildCategorySelectOptions(store.state.categories, { types: categoryTypes, selectedId: row.categoryId })}</select>
            <input type="number" step="0.01" min="0.01" class="fin-input fin-mono" data-fin-split-amt="${idx}" value="${row.amount}" />
            <button type="button" class="fin-btn fin-btn-icon fin-btn-sm" data-fin-split-del="${idx}" ${splitRows.length <= 2 ? 'disabled' : ''}>✕</button>
          </div>`).join('')}
        <div style="display:flex;gap:6px;margin-top:8px;">
          <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" id="fin-split-add">+ Añadir</button>
          <button type="button" class="fin-btn fin-btn-ghost fin-btn-sm" id="fin-split-balance">Auto-cuadrar último</button>
        </div>
        <div class="fin-split-meter ${meterClass}">
          <span>Asignado: <span class="fin-mono">${escapeHtml(formatMoney(splitSumCents / 100, tx.currency))}</span></span>
          <span>${escapeHtml(meterText)}</span>
        </div>
        <div class="fin-form-group">
          <label class="fin-label" for="fin-drw-note">Nota (opcional)</label>
          <input type="text" id="fin-drw-note" class="fin-input" value="${escapeHtml(noteDraft)}" />
        </div>`;
    }

    const detailMeta = [
      tx.channel ? `Canal: ${tx.channel}` : '',
      tx.location ? `Lugar: ${tx.location}` : '',
      tx.txRef ? `Ref.: ${tx.txRef}` : '',
      tx.runningBalance !== null && tx.runningBalance !== undefined ? `Saldo extracto: ${formatMoney(tx.runningBalance, tx.currency)}` : '',
    ].filter(Boolean);

    panel.innerHTML = `
      <div class="fin-panel-head">
        <div>
          <h2>Clasificar movimiento</h2>
          <p class="fin-page-sub">${escapeHtml(acc ? acc.name : tx.bankName)} · ${escapeHtml(formatDateTime(tx.date))}</p>
        </div>
        <button type="button" class="fin-btn fin-btn-icon" id="fin-drw-close" aria-label="Cerrar">✕</button>
      </div>
      <div class="fin-panel-body">
        <div class="fin-tx-summary">
          <div class="fin-tx-amount fin-mono ${isDebit ? 'fin-text-expense' : 'fin-text-income'}">${escapeHtml(formatMoney(isDebit ? -tx.amount : tx.amount, tx.currency, { signed: true }))}</div>
          <div class="fin-tx-glosa">${escapeHtml(tx.glosa)}</div>
          <div class="fin-tx-meta">
            ${tx.isAtmWithdrawal ? '<span class="fin-chip fin-chip-cash">Cajero ATM</span>' : ''}
            ${tx.source === 'statement' ? '<span class="fin-chip fin-chip-brass">Extracto</span>' : ''}
          </div>
          ${detailMeta.length ? `<div class="fin-muted" style="font-size:11.5px;margin-top:8px;line-height:1.45;">${detailMeta.map((d) => escapeHtml(d)).join(' · ')}</div>` : ''}
        </div>
        <div class="fin-mode-tabs">
          <button type="button" class="fin-mode-tab ${activeMode === 'normal' ? 'active' : ''}" data-fin-mode="normal">${isDebit ? 'Gasto normal' : 'Ingreso normal'}</button>
          <button type="button" class="fin-mode-tab ${activeMode === 'transfer' ? 'active' : ''}" data-fin-mode="transfer">Transferencia</button>
          <button type="button" class="fin-mode-tab ${activeMode === 'split' ? 'active' : ''}" data-fin-mode="split">Dividir Pago</button>
        </div>
        ${errorMsg ? `<div class="fin-error">${escapeHtml(errorMsg)}</div>` : ''}
        ${bodyHtml}
      </div>
      <div class="fin-panel-foot">
        <button type="button" class="fin-btn fin-btn-ghost" id="fin-drw-cancel">Cancelar</button>
        <button type="button" class="fin-btn fin-btn-primary" id="fin-drw-save" ${activeMode === 'split' && diffCents !== 0 ? 'disabled' : ''}>
          ${activeMode === 'transfer' ? 'Confirmar transferencia' : activeMode === 'split' ? 'Guardar dividido' : 'Guardar'}
        </button>
      </div>`;

    panel.querySelector('#fin-drw-close').addEventListener('click', close);
    panel.querySelector('#fin-drw-cancel').addEventListener('click', close);
    panel.querySelectorAll('[data-fin-mode]').forEach((b) => b.addEventListener('click', () => { errorMsg = ''; activeMode = b.getAttribute('data-fin-mode'); renderDrawer(); }));
    panel.querySelector('#fin-drw-note')?.addEventListener('input', (e) => { noteDraft = e.target.value; });
    panel.querySelector('#fin-drw-kw')?.addEventListener('input', (e) => { rememberKeywordDraft = e.target.value; });
    panel.querySelector('#fin-drw-acc-rule')?.addEventListener('change', (e) => {
      rememberAccountChecked = e.target.checked;
      if (!detectedAccount) renderDrawer();
    });
    panel.querySelector('#fin-drw-acc-num')?.addEventListener('input', (e) => { rememberAccountDraft = e.target.value; });
    panel.querySelector('#fin-drw-cat')?.addEventListener('change', (e) => { selectedCatId = e.target.value; });
    panel.querySelector('#fin-drw-target')?.addEventListener('change', (e) => { selectedTargetAccId = e.target.value; });
    panel.querySelector('#fin-ensure-cash')?.addEventListener('click', () => {
      const w = store.ensureCashWallet();
      selectedTargetAccId = w.id;
      transferMode = 'account';
      store.classifyTransfer(tx.id, { targetAccountId: w.id, note: noteDraft });
      ctx.toast('Retiro enviado a Billetera de Efectivo.', 'success');
      close();
    });
    panel.querySelectorAll('input[name="fin-drw-match"]').forEach((r) => {
      r.addEventListener('change', (e) => {
        if (e.target.value === '__manual__') { transferMode = 'account'; selectedMatchId = ''; }
        else { transferMode = 'pair'; selectedMatchId = e.target.value; }
        renderDrawer();
      });
    });
    panel.querySelectorAll('[data-fin-split-cat]').forEach((sel) => sel.addEventListener('change', (e) => { splitRows[Number(sel.getAttribute('data-fin-split-cat'))].categoryId = e.target.value; }));
    panel.querySelectorAll('[data-fin-split-amt]').forEach((inp) => {
      inp.addEventListener('input', (e) => {
        splitRows[Number(inp.getAttribute('data-fin-split-amt'))].amount = e.target.value;
        const sumC = splitRows.reduce((s, r) => s + Math.round((Number(r.amount) || 0) * 100), 0);
        const dC = parentCents - sumC;
        const meter = panel.querySelector('.fin-split-meter');
        const saveBtn = panel.querySelector('#fin-drw-save');
        if (meter) {
          meter.className = `fin-split-meter ${dC === 0 ? 'ok' : dC > 0 ? 'warn' : 'err'}`;
          meter.innerHTML = `<span>Asignado: <span class="fin-mono">${escapeHtml(formatMoney(sumC / 100, tx.currency))}</span></span><span>${escapeHtml(dC === 0 ? 'Cuadra exacto' : dC > 0 ? `Falta ${formatMoney(round2(dC / 100), tx.currency)}` : `Excede ${formatMoney(round2(Math.abs(dC) / 100), tx.currency)}`)}</span>`;
        }
        if (saveBtn) saveBtn.disabled = dC !== 0;
      });
    });
    panel.querySelectorAll('[data-fin-split-del]').forEach((b) => b.addEventListener('click', () => {
      if (splitRows.length <= 2) return;
      splitRows.splice(Number(b.getAttribute('data-fin-split-del')), 1);
      renderDrawer();
    }));
    panel.querySelector('#fin-split-add')?.addEventListener('click', () => {
      const rem = Math.max(0, parentCents - splitSumCents);
      splitRows.push({ id: generateId('sr'), categoryId: flatCats[Math.min(splitRows.length, flatCats.length - 1)]?.id || '', amount: round2(rem / 100) });
      renderDrawer();
    });
    panel.querySelector('#fin-split-balance')?.addEventListener('click', () => {
      const last = splitRows.length - 1;
      const others = splitRows.slice(0, last).reduce((s, r) => s + Math.round((Number(r.amount) || 0) * 100), 0);
      splitRows[last].amount = round2(Math.max(0, parentCents - others) / 100);
      renderDrawer();
    });
    panel.querySelector('#fin-drw-save').addEventListener('click', () => {
      try {
        if (activeMode === 'normal') {
          let savedAccountRule = null;
          if (rememberAccountChecked) {
            const accToSave = detectedAccount ? detectedAccount.display : rememberAccountDraft;
            savedAccountRule = store.setAccountRule({
              accountNumber: accToSave,
              direction: tx.direction,
              categoryId: selectedCatId,
            });
          } else if (existingAccountRule) {
            store.removeAccountRule(existingAccountRule.id);
          }

          store.classifyNormal(tx.id, { categoryId: selectedCatId, note: noteDraft });

          const addedKw = Boolean(rememberKeywordDraft.trim());
          if (addedKw) store.addCategoryKeyword(selectedCatId, rememberKeywordDraft);

          if (savedAccountRule || addedKw) {
            const extra = store.applyCategoryCodesToPending('all');
            const parts = ['Movimiento clasificado'];
            if (savedAccountRule) parts.push(`cta. ${savedAccountRule.accountDisplay} guardada`);
            if (addedKw) parts.push('palabra guardada');
            if (extra.matchedCount > 0) parts.push(`+${extra.matchedCount} pendiente(s) auto-clasificados`);
            ctx.toast(`${parts.join(' · ')}.`, 'success');
          } else {
            ctx.toast('Movimiento clasificado.', 'success');
          }
        } else if (activeMode === 'transfer') {
          const res = store.classifyTransfer(tx.id, { targetAccountId: selectedTargetAccId, linkedTxId: transferMode === 'pair' && selectedMatchId ? selectedMatchId : null, note: noteDraft });
          ctx.toast(res.linkedExisting ? 'Transferencia interna enlazada.' : 'Transferencia registrada.', 'success');
        } else {
          store.classifySplit(tx.id, splitRows, noteDraft);
          ctx.toast(`Pago dividido en ${splitRows.length} sub-items.`, 'success');
        }
        close();
      } catch (err) {
        errorMsg = err.message || 'No se pudo guardar.';
        renderDrawer();
      }
    });
  };

  renderDrawer();
  backdrop.classList.remove('fin-hidden');
  backdrop.setAttribute('aria-hidden', 'false');
}
