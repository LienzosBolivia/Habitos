/**
 * ui-inbox.js — Bandeja 100% transparente y selector guiado de cuentas bancarias.
 *   - Cuando no hay cuentas activas: asistente limpio para conectar la app Android v2.2.0
 *     y marcar manualmente qué (Banco + N° de cuenta) analizar.
 *   - Cuando hay cuentas activas: muestra la fórmula matemática exacta del saldo y el 100%
 *     de las notificaciones usadas (`Todas las usadas`), más `Pendientes`, `Clasificados`,
 *     `Cuarentena` y `Crudo Android`, con visor desplegable del texto original en cada tarjeta.
 */

import { APK_URL, buildAndroidSetupUri, buildAndroidSyncUri, launchAndroidUri } from './android-bridge.js';
import { escapeHtml, flattenCategoryOptions, formatDateTime, formatMoney, generateId, getCategoryPath, round2 } from './models.js';
import { store } from './store.js';

export function buildCategorySelectOptions(categories, { types, selectedId = '' }) {
  const flat = flattenCategoryOptions(categories, { types });
  return flat
    .map((opt) => {
      const indent = '\u00A0\u00A0'.repeat(opt.depth * 2);
      const prefix = opt.depth > 0 ? '└ ' : '';
      return `<option value="${escapeHtml(opt.id)}" ${opt.id === selectedId ? 'selected' : ''}>${indent}${prefix}${escapeHtml(opt.name)}</option>`;
    })
    .join('');
}

function renderDiscoveryChecklist(groups) {
  if (!groups.length) return '';
  return `
    <div class="fin-card fin-discovery-card">
      <div class="fin-page-head" style="margin-bottom:8px;">
        <div>
          <h3 style="margin:0;font-family:var(--fin-font-display);font-size:17px;color:var(--fin-brass-light);">Cuentas detectadas en tus notificaciones (${groups.length})</h3>
          <p class="fin-page-sub">Ninguna se analiza todavía. Marca solo la cuenta que quieras revisar (ej. BNB) y pulsa Analizar.</p>
        </div>
      </div>
      <div class="fin-discovered-list" style="margin:8px 0 12px;">
        ${groups.map((g, idx) => `
          <label class="fin-discovered-item" style="cursor:pointer;">
            <input type="checkbox" class="fin-disc-check" data-fin-disc-idx="${idx}" style="width:17px;height:17px;accent-color:var(--fin-brass);flex-shrink:0;" />
            <div class="fin-discovered-info">
              <div class="fin-discovered-title">
                <span class="fin-dot" style="background:${escapeHtml(g.color)}"></span>
                <span>${escapeHtml(g.bankName)}</span>
                ${g.accountNumber ? `<span class="fin-chip fin-chip-brass fin-mono">${escapeHtml(g.accountNumber)}</span>` : '<span class="fin-chip fin-chip-neutral">Sin N° cuenta</span>'}
                <span class="fin-chip fin-chip-neutral">${escapeHtml(g.currency)}</span>
                <span class="fin-chip fin-chip-transfer">${g.notifCount} notif.</span>
              </div>
              <div class="fin-discovered-sub">
                ${escapeHtml(g.app)} (${escapeHtml(g.pkg)})
                ${g.sampleTitles.length ? ` · Ej.: "${escapeHtml(g.sampleTitles[0])}"` : ''}
              </div>
            </div>
          </label>
        `).join('')}
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:flex-end;">
        <button type="button" class="fin-btn fin-btn-primary" id="fin-btn-activate-selected" disabled>Analizar cuentas marcadas (0)</button>
      </div>
    </div>`;
}

function bindDiscoveryChecklist(container, groups, ctx) {
  const checks = container.querySelectorAll('.fin-disc-check');
  const btn = container.querySelector('#fin-btn-activate-selected');
  if (!btn || !checks.length) return;
  const update = () => {
    const count = Array.from(checks).filter((c) => c.checked).length;
    btn.disabled = count === 0;
    btn.textContent = `Analizar cuentas marcadas (${count})`;
  };
  checks.forEach((c) => c.addEventListener('change', update));
  btn.addEventListener('click', () => {
    const selected = Array.from(checks)
      .filter((c) => c.checked)
      .map((c) => groups[Number(c.getAttribute('data-fin-disc-idx'))])
      .filter(Boolean);
    try {
      const res = store.activateDiscoveredGroups(selected);
      if (res.accountIds.length === 1) ctx.selectedAccountId = res.accountIds[0];
      else ctx.selectedAccountId = 'active';
      ctx.inboxFilter = 'all_used';
      ctx.toast(`Activadas ${selected.length} cuenta(s): ${res.parsedCount} mov. y ${res.quarantineCount} en cuarentena.`, 'success');
      renderInboxView(container, ctx);
    } catch (err) {
      ctx.toast(err.message, 'error');
    }
  });
}

export function renderInboxView(container, ctx) {
  const activeAccounts = store.getActiveAccounts();
  const discoveredGroups = store.getDiscoveredAccountGroups();
  const remainingOnPhone = store.state.androidSync.remainingOnPhone || 0;
  const pendingAckCount = (store.state.androidSync.pendingAckIds || []).length;
  const listenerEnabled = store.state.androidSync.listenerEnabled;

  // Asegurar que la cuenta seleccionada exista y siga activa
  if (activeAccounts.length === 1) {
    ctx.selectedAccountId = activeAccounts[0].id;
  } else if (ctx.selectedAccountId && ctx.selectedAccountId !== 'active' && !activeAccounts.some((a) => a.id === ctx.selectedAccountId)) {
    ctx.selectedAccountId = 'active';
  } else if (!ctx.selectedAccountId) {
    ctx.selectedAccountId = activeAccounts.length === 1 ? activeAccounts[0].id : 'active';
  }

  const remainingBanner = remainingOnPhone > 0 ? `
    <div class="fin-demo-banner">
      <div><strong>Quedan ${remainingOnPhone} notificaciones en tu celular.</strong> El lote actual ya fue recibido; pulsa para traer el siguiente y confirmar.</div>
      <button type="button" class="fin-btn fin-btn-primary fin-btn-sm" id="fin-pull-next" data-fin-auth="1">Traer siguiente lote</button>
    </div>` : '';

  // Estado limpio cuando no hay cuentas activas todavía
  if (activeAccounts.length === 0) {
    container.innerHTML = `
      ${remainingBanner}
      <div class="fin-page-head">
        <div>
          <h2>Finanzas · Lector de Notificaciones Bancarias</h2>
          <p class="fin-page-sub">Sin datos ficticios ni lecturas automáticas. Trae tus notificaciones del celular y elige exactamente qué cuenta analizar.</p>
        </div>
      </div>

      ${discoveredGroups.length > 0 ? renderDiscoveryChecklist(discoveredGroups) : ''}

      <div class="fin-card" style="margin-top:${discoveredGroups.length > 0 ? '14px' : '0'};">
        <h3 class="fin-sec-title">Paso 1: Conecta la app Android (Bitácora · Alarmas y Finanzas v2.2.0)</h3>
        <p class="fin-sec-desc">La app lee en segundo plano las notificaciones de tus bancos móviles (BNB, GanaMóvil, BMSC, Bisa, Unión, Yape, etc.) y te las envía aquí sin perder ninguna.</p>
        <div class="fin-session-box">
          <div class="fin-session-row">
            <span>Lector en segundo plano:</span>
            <span class="fin-chip ${listenerEnabled === true ? 'fin-chip-income' : listenerEnabled === false ? 'fin-chip-amber' : 'fin-chip-neutral'}">
              ${listenerEnabled === true ? 'Activo' : listenerEnabled === false ? 'Permiso pendiente' : 'Sin sincronizar aún'}
            </span>
          </div>
          <div class="fin-session-row">
            <span>Notificaciones recibidas en este navegador:</span>
            <strong class="fin-mono">${store.state.rawNotifications.length}</strong>
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="fin-btn fin-btn-primary" id="fin-onboard-sync" data-fin-auth="1">📲 Traer notificaciones del celular</button>
          <button type="button" class="fin-btn fin-btn-secondary" id="fin-onboard-setup" data-fin-auth="1">Activar permiso en Android</button>
          <a class="fin-btn fin-btn-secondary" href="${escapeHtml(APK_URL)}" download="bitacora-alarmas-2.2.0.apk">⬇ Descargar app Android v2.2.0</a>
        </div>
        <p class="fin-hint" style="margin-top:10px;">
          Si quieres probar una notificación real antes de esperar a que llegue una compra, abre la app Android y pulsa <strong>"Probar notificación de ejemplo (BNB)"</strong>.
        </p>
      </div>
    `;

    bindDiscoveryChecklist(container, discoveredGroups, ctx);
    container.querySelector('#fin-pull-next')?.addEventListener('click', () => launchAndroidUri(buildAndroidSyncUri(store.state.androidSync.pendingAckIds, 25)));
    container.querySelector('#fin-onboard-sync')?.addEventListener('click', () => launchAndroidUri(buildAndroidSyncUri(store.state.androidSync.pendingAckIds, 25)));
    container.querySelector('#fin-onboard-setup')?.addEventListener('click', () => launchAndroidUri(buildAndroidSetupUri()));
    return;
  }

  // Vista transparente con cuentas activas
  const selectedAccId = ctx.selectedAccountId;
  const summary = store.getAccountSummary(selectedAccId);
  const allTxForScope = store.getTransactionsForAccount(selectedAccId);
  const quarForScope = store.getQuarantineForAccount(selectedAccId);
  const pendingTx = allTxForScope.filter((t) => t.status === 'pending');
  const classifiedTx = allTxForScope.filter((t) => t.status === 'classified');
  const rawAll = store.state.rawNotifications;

  // Por defecto mostramos "all_used" para no ocultar NINGÚN correo/notificación usado en los números
  const filter = ctx.inboxFilter || 'all_used';

  const accountPillsHtml = `
    <div class="fin-filter-bar" style="margin-bottom:10px;">
      <div class="fin-pill-group" aria-label="Cuenta a inspeccionar">
        ${activeAccounts.length > 1 ? `<button type="button" class="fin-pill-btn ${selectedAccId === 'active' ? 'active' : ''}" data-fin-sel-acc="active">Todas activas (${activeAccounts.length})</button>` : ''}
        ${activeAccounts.map((a) => {
          const cnt = store.state.transactions.filter((t) => t.accountId === a.id).length;
          return `<button type="button" class="fin-pill-btn ${selectedAccId === a.id ? 'active' : ''}" data-fin-sel-acc="${escapeHtml(a.id)}">${escapeHtml(a.name)} (${cnt})</button>`;
        }).join('')}
      </div>
      ${discoveredGroups.length > 0 ? `<span class="fin-chip fin-chip-amber">+${discoveredGroups.length} cuenta(s) nueva(s) sin marcar</span>` : ''}
    </div>`;

  const mathStripHtml = `
    <div class="fin-math-strip" aria-label="Desglose exacto del saldo">
      <div class="fin-math-item">
        <span class="fin-stat-label">Saldo inicial</span>
        <strong class="fin-mono">${escapeHtml(formatMoney(summary.initialBalance, summary.currency))}</strong>
      </div>
      <span class="fin-math-op">+</span>
      <div class="fin-math-item">
        <span class="fin-stat-label">Entradas (${summary.creditCount})</span>
        <strong class="fin-mono fin-text-income">${escapeHtml(formatMoney(summary.creditSum, summary.currency))}</strong>
      </div>
      <span class="fin-math-op">−</span>
      <div class="fin-math-item">
        <span class="fin-stat-label">Salidas (${summary.debitCount})</span>
        <strong class="fin-mono fin-text-expense">${escapeHtml(formatMoney(summary.debitSum, summary.currency))}</strong>
      </div>
      <span class="fin-math-op">=</span>
      <div class="fin-math-item fin-math-total">
        <span class="fin-stat-label">Saldo actual (${summary.totalCount} mov.)</span>
        <strong class="fin-mono">${escapeHtml(formatMoney(summary.balance, summary.currency))}</strong>
      </div>
    </div>`;

  const renderTxCard = (tx) => {
    const acc = store.getAccountById(tx.accountId);
    const isDebit = tx.direction === 'debit';
    const matches = store.findTransferMatches(tx.id);
    const iconClass = tx.isAtmWithdrawal ? 'atm' : isDebit ? 'debit' : 'credit';
    const iconSvg = tx.isAtmWithdrawal
      ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2"/></svg>'
      : isDebit
      ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7"/><path d="M7 7h10v10"/></svg>'
      : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 7 7 17"/><path d="M17 17H7V7"/></svg>';

    let statusChip = '';
    if (tx.status === 'pending') statusChip = '<span class="fin-chip fin-chip-amber">Pendiente</span>';
    else if (tx.kind === 'transfer') {
      const target = store.getAccountById(tx.targetAccountId);
      statusChip = `<span class="fin-chip fin-chip-transfer">Transf. ${isDebit ? '→' : '←'} ${escapeHtml(target ? target.name : '')}</span>`;
    } else if (tx.kind === 'split') statusChip = `<span class="fin-chip fin-chip-brass">Dividido (${(tx.splits || []).length})</span>`;
    else if (tx.kind === 'adjustment') statusChip = '<span class="fin-chip fin-chip-neutral">Ajuste conciliación</span>';
    else statusChip = `<span class="fin-chip fin-chip-income">${escapeHtml(getCategoryPath(store.state.categories, tx.categoryId))}</span>`;

    const hasNotifBody = Boolean(tx.notifBody || tx.notifTitle || tx.rawSnippet);
    const expanded = ctx.expandedNotifIds && ctx.expandedNotifIds.has(tx.id);

    return `
      <article class="fin-inbox-card fin-inbox-card-wrap">
        <div class="fin-inbox-row">
          <div class="fin-inbox-left">
            <div class="fin-dir-icon ${iconClass}" aria-hidden="true">${iconSvg}</div>
            <div class="fin-inbox-info">
              <div class="fin-inbox-title">${escapeHtml(tx.glosa || 'Movimiento')}</div>
              <div class="fin-inbox-meta">
                <span class="fin-chip fin-chip-neutral"><span class="fin-dot" style="background:${escapeHtml(acc ? acc.color : '#888')}"></span>${escapeHtml(acc ? acc.name : tx.bankName)}</span>
                ${statusChip}
                ${tx.detectedAccountNumber ? `<span class="fin-chip fin-chip-neutral fin-mono">${escapeHtml(tx.detectedAccountNumber)}</span>` : ''}
                ${tx.status === 'pending' && matches.length > 0 ? `<span class="fin-chip fin-chip-transfer">Posible transf. (${matches.length})</span>` : ''}
                <span>${escapeHtml(formatDateTime(tx.date))}</span>
              </div>
            </div>
          </div>
          <div class="fin-inbox-right">
            <div class="fin-inbox-amount fin-mono ${tx.kind === 'transfer' ? 'fin-text-transfer' : isDebit ? 'fin-text-expense' : 'fin-text-income'}">${escapeHtml(formatMoney(isDebit ? -tx.amount : tx.amount, tx.currency, { signed: true }))}</div>
            <div style="display:flex;gap:6px;justify-content:flex-end;margin-top:4px;flex-wrap:wrap;">
              ${hasNotifBody ? `<button type="button" class="fin-btn fin-btn-ghost fin-btn-sm" data-fin-toggle-raw="${escapeHtml(tx.id)}">${expanded ? 'Ocultar texto' : 'Ver notificación'}</button>` : ''}
              ${tx.kind !== 'adjustment' ? `<button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" data-fin-open-tx="${escapeHtml(tx.id)}">${tx.status === 'pending' ? 'Clasificar' : 'Editar'}</button>` : ''}
            </div>
          </div>
        </div>
        ${expanded ? `
          <div class="fin-raw-inline">
            <div class="fin-raw-inline-meta">
              App: <strong>${escapeHtml(tx.notifApp || tx.bankName)}</strong>
              ${tx.notifPkg ? ` (<span class="fin-mono">${escapeHtml(tx.notifPkg)}</span>)` : ''}
              ${tx.detectedAccountNumber ? ` · Cuenta detectada: <strong class="fin-mono">${escapeHtml(tx.detectedAccountNumber)}</strong>` : ''}
            </div>
            ${tx.notifTitle ? `<div style="font-weight:600;margin-bottom:4px;">${escapeHtml(tx.notifTitle)}</div>` : ''}
            <div class="fin-raw-email" style="max-height:180px;">${escapeHtml(tx.notifBody || tx.rawSnippet || '')}</div>
          </div>` : ''}
      </article>`;
  };

  const renderQuarInline = (q) => `
    <article class="fin-inbox-card fin-inbox-card-wrap" style="border-color:rgba(229,176,92,0.45);">
      <div class="fin-inbox-row">
        <div class="fin-inbox-left">
          <div class="fin-dir-icon atm">!</div>
          <div class="fin-inbox-info">
            <div class="fin-inbox-title">${escapeHtml(q.notifTitle || q.bankName)}</div>
            <div class="fin-inbox-meta">
              <span class="fin-chip fin-chip-amber">Cuarentena · no sumado aún</span>
              <span>${escapeHtml(formatDateTime(q.date))}</span>
            </div>
          </div>
        </div>
        <div class="fin-inbox-right">
          <button type="button" class="fin-btn fin-btn-amber fin-btn-sm" data-fin-goto="quarantine">Revisar</button>
        </div>
      </div>
      <div class="fin-raw-inline">
        <div class="fin-raw-email" style="max-height:120px;">${escapeHtml(q.rawBody || '')}</div>
      </div>
    </article>`;

  let listContent = '';
  if (filter === 'raw') {
    listContent = rawAll.length
      ? rawAll.map((r) => `
        <article class="fin-inbox-card fin-inbox-card-wrap">
          <div class="fin-inbox-row">
            <div class="fin-inbox-info">
              <div class="fin-inbox-title">${escapeHtml(r.title || r.app)}</div>
              <div class="fin-inbox-meta">
                <span class="fin-chip fin-chip-neutral">${escapeHtml(r.app)} (<span class="fin-mono">${escapeHtml(r.pkg)}</span>)</span>
                <span class="fin-chip ${r.status === 'parsed' ? 'fin-chip-income' : r.status === 'quarantine' ? 'fin-chip-amber' : 'fin-chip-neutral'}">
                  ${r.status === 'parsed' ? 'Analizada' : r.status === 'quarantine' ? 'Cuarentena' : 'Sin marcar'}
                </span>
                <span>${escapeHtml(formatDateTime(r.at))}</span>
              </div>
            </div>
          </div>
          <div class="fin-raw-inline">
            <div class="fin-raw-email" style="max-height:140px;">${escapeHtml(r.body || '')}</div>
          </div>
        </article>`).join('')
      : '<div class="fin-empty"><h3>Sin notificaciones crudas todavía</h3><p>Pulsa "Traer del celular" para recibir las notificaciones guardadas por la app Android.</p></div>';
  } else {
    let items = [];
    if (filter === 'all_used') items = allTxForScope;
    else if (filter === 'pending') items = pendingTx;
    else if (filter === 'classified') items = classifiedTx;
    else if (filter === 'quarantine') items = [];

    const txHtml = items.map(renderTxCard).join('');
    const qHtml = (filter === 'all_used' || filter === 'quarantine') ? quarForScope.map(renderQuarInline).join('') : '';

    listContent = (txHtml || qHtml)
      ? txHtml + qHtml
      : `<div class="fin-empty"><h3>Nada en este filtro</h3><p>${filter === 'pending' ? 'Todos los movimientos de esta cuenta ya están clasificados.' : 'Cuando lleguen notificaciones bancarias de esta cuenta aparecerán aquí sin ocultar ninguna.'}</p></div>`;
  }

  container.innerHTML = `
    ${remainingBanner}
    <div class="fin-page-head">
      <div>
        <h2>Bandeja Transparente</h2>
        <p class="fin-page-sub">Muestra el 100% de las notificaciones usadas en tus números. Nada está oculto.</p>
      </div>
      <div class="fin-page-actions">
        <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" id="fin-inbox-pull" data-fin-auth="1">📲 Traer del celular${pendingAckCount ? '' : ''}</button>
      </div>
    </div>

    ${discoveredGroups.length > 0 ? renderDiscoveryChecklist(discoveredGroups) : ''}

    ${accountPillsHtml}
    ${mathStripHtml}

    <div class="fin-filter-bar">
      <div class="fin-pill-group">
        <button type="button" class="fin-pill-btn ${filter === 'all_used' ? 'active' : ''}" data-fin-inbox-filter="all_used">Todas las usadas (${allTxForScope.length + quarForScope.length})</button>
        <button type="button" class="fin-pill-btn ${filter === 'pending' ? 'active' : ''}" data-fin-inbox-filter="pending">Pendientes (${pendingTx.length})</button>
        <button type="button" class="fin-pill-btn ${filter === 'classified' ? 'active' : ''}" data-fin-inbox-filter="classified">Clasificados (${classifiedTx.length})</button>
        <button type="button" class="fin-pill-btn ${filter === 'quarantine' ? 'active' : ''}" data-fin-inbox-filter="quarantine">Cuarentena (${quarForScope.length})</button>
        <button type="button" class="fin-pill-btn ${filter === 'raw' ? 'active' : ''}" data-fin-inbox-filter="raw">Crudo Android (${rawAll.length})</button>
      </div>
    </div>

    <div class="fin-inbox-list">${listContent}</div>
  `;

  bindDiscoveryChecklist(container, discoveredGroups, ctx);

  container.querySelector('#fin-pull-next')?.addEventListener('click', () => launchAndroidUri(buildAndroidSyncUri(store.state.androidSync.pendingAckIds, 25)));
  container.querySelector('#fin-inbox-pull')?.addEventListener('click', () => launchAndroidUri(buildAndroidSyncUri(store.state.androidSync.pendingAckIds, 25)));

  container.querySelectorAll('[data-fin-sel-acc]').forEach((b) => {
    b.addEventListener('click', () => {
      ctx.selectedAccountId = b.getAttribute('data-fin-sel-acc');
      renderInboxView(container, ctx);
    });
  });

  container.querySelectorAll('[data-fin-inbox-filter]').forEach((b) => {
    b.addEventListener('click', () => {
      ctx.inboxFilter = b.getAttribute('data-fin-inbox-filter');
      renderInboxView(container, ctx);
    });
  });

  container.querySelectorAll('[data-fin-toggle-raw]').forEach((b) => {
    b.addEventListener('click', () => {
      const id = b.getAttribute('data-fin-toggle-raw');
      if (!ctx.expandedNotifIds) ctx.expandedNotifIds = new Set();
      if (ctx.expandedNotifIds.has(id)) ctx.expandedNotifIds.delete(id);
      else ctx.expandedNotifIds.add(id);
      renderInboxView(container, ctx);
    });
  });

  container.querySelectorAll('[data-fin-open-tx]').forEach((b) => {
    b.addEventListener('click', () => openClassificationDrawer(b.getAttribute('data-fin-open-tx'), ctx));
  });

  container.querySelectorAll('[data-fin-goto]').forEach((b) => {
    b.addEventListener('click', () => ctx.switchSubTab(b.getAttribute('data-fin-goto')));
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
      bodyHtml = `
        <div class="fin-form-group">
          <label class="fin-label" for="fin-drw-cat">${isDebit ? 'Rama de gasto' : 'Rama de ingreso'}</label>
          <select id="fin-drw-cat" class="fin-select">${buildCategorySelectOptions(store.state.categories, { types: categoryTypes, selectedId: selectedCatId })}</select>
        </div>
        <div class="fin-form-group">
          <label class="fin-label" for="fin-drw-note">Nota corta (opcional)</label>
          <input type="text" id="fin-drw-note" class="fin-input" value="${escapeHtml(noteDraft)}" placeholder="Ej. Almuerzo, factura #104..." />
        </div>`;
    } else if (activeMode === 'transfer') {
      const matchHtml = matches.length > 0 ? `
        <div class="fin-match-box">
          <div style="font-size:12px;font-weight:600;color:var(--fin-transfer);">Notificación coincidente (±3 días)</div>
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
            : '<p class="fin-hint">Activa otra cuenta o la Billetera de Efectivo para enlazar transferencias internas.</p>'}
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

    const rawProofHtml = (tx.notifBody || tx.notifTitle || tx.rawSnippet) ? `
      <details style="margin-top:12px;">
        <summary style="cursor:pointer;font-size:12px;color:var(--fin-brass-light);font-weight:600;">Ver notificación original</summary>
        <div style="margin-top:6px;">
          <div class="fin-muted" style="font-size:11px;margin-bottom:4px;">${escapeHtml(tx.notifApp || tx.bankName)}${tx.detectedAccountNumber ? ` · Cuenta: ${escapeHtml(tx.detectedAccountNumber)}` : ''}</div>
          <div class="fin-raw-email" style="max-height:150px;">${escapeHtml(`${tx.notifTitle ? `${tx.notifTitle}\n` : ''}${tx.notifBody || tx.rawSnippet || ''}`)}</div>
        </div>
      </details>` : '';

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
            ${tx.detectedAccountNumber ? `<span class="fin-chip fin-chip-neutral fin-mono">${escapeHtml(tx.detectedAccountNumber)}</span>` : ''}
          </div>
          ${rawProofHtml}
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
          store.classifyNormal(tx.id, { categoryId: selectedCatId, note: noteDraft });
          ctx.toast('Movimiento clasificado.', 'success');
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
