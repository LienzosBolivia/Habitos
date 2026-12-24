/**
 * ui-views.js — Vistas de Finanzas: Cuarentena, Cuentas (con interruptor Incluir en análisis),
 * Árbol/Treemap/Sankey, Movimientos y Ajustes (puente Android v2.2.0 + Drive + Probador).
 */

import { APK_URL, buildAndroidSetupUri, buildAndroidSyncUri, launchAndroidUri } from './android-bridge.js';
import {
  buildCategoryTree,
  escapeHtml,
  flattenCategoryOptions,
  formatDateTime,
  formatMoney,
  getCategoryAncestors,
  getCategoryById,
  getCategoryPath,
  round2,
  toBOB,
  toInputDateTime,
} from './models.js';
import { parseBankNotification } from './parser.js';
import { renderSankey, renderTreemap } from './charts.js';
import { getAuthState, pullFinanzasFromDrive, pushFinanzasToDrive, requestBitacoraDriveAuth } from './drive-sync.js';
import { store } from './store.js';
import { buildCategorySelectOptions, openClassificationDrawer } from './ui-inbox.js';

export function renderQuarantineView(container, ctx) {
  const items = store.state.quarantine;
  const listHtml = items.length
    ? items.map((q) => {
        const p = q.partial || {};
        const accOpts = store.state.accounts.map((a) => `<option value="${escapeHtml(a.id)}" ${a.id === (q.accountId || p.accountId) ? 'selected' : ''}>${escapeHtml(a.name)} (${a.currency})</option>`).join('');
        return `
          <article class="fin-quarantine-card">
            <div class="fin-quarantine-head">
              <div>
                <h3>${escapeHtml(q.bankName)} — ${escapeHtml(q.notifTitle || 'Notificación')}</h3>
                <div class="fin-quarantine-meta">App: ${escapeHtml(q.notifApp || q.bankName)} (<span class="fin-mono">${escapeHtml(q.notifPkg || '—')}</span>) · ${escapeHtml(formatDateTime(q.date))} ${q.detectedAccountNumber ? `· <span class="fin-chip fin-chip-neutral fin-mono">${escapeHtml(q.detectedAccountNumber)}</span>` : ''}</div>
              </div>
              <span class="fin-chip fin-chip-amber">Requiere revisión</span>
            </div>
            <div class="fin-quarantine-body">
              <div>
                <div class="fin-label" style="margin-bottom:5px;">Motivo</div>
                <p style="margin:0 0 10px;font-size:12.5px;color:var(--fin-amber);">${escapeHtml(q.failureReason)}</p>
                <div class="fin-label" style="margin-bottom:5px;">Texto original de la notificación</div>
                <div class="fin-raw-email">${escapeHtml(q.rawBody)}</div>
              </div>
              <form class="fin-quar-form" data-fin-q-id="${escapeHtml(q.id)}">
                <div class="fin-form-row">
                  <div class="fin-form-group"><label class="fin-label">Cuenta</label><select name="accountId" class="fin-select">${accOpts || '<option value="">Sin cuentas</option>'}</select></div>
                  <div class="fin-form-group"><label class="fin-label">Operación</label>
                    <select name="direction" class="fin-select">
                      <option value="debit" ${p.direction !== 'credit' ? 'selected' : ''}>Débito (-)</option>
                      <option value="credit" ${p.direction === 'credit' ? 'selected' : ''}>Abono (+)</option>
                    </select>
                  </div>
                </div>
                <div class="fin-form-row">
                  <div class="fin-form-group"><label class="fin-label">Monto</label><input type="number" step="0.01" min="0.01" name="amount" class="fin-input fin-mono" required value="${p.amount ?? ''}" placeholder="110.00" /></div>
                  <div class="fin-form-group"><label class="fin-label">Moneda</label>
                    <select name="currency" class="fin-select">
                      <option value="BOB" ${p.currency !== 'USD' ? 'selected' : ''}>Bs (BOB)</option>
                      <option value="USD" ${p.currency === 'USD' ? 'selected' : ''}>$us (USD)</option>
                    </select>
                  </div>
                </div>
                <div class="fin-form-group"><label class="fin-label">Glosa</label><input type="text" name="glosa" class="fin-input" required value="${escapeHtml(p.glosa || q.notifTitle || '')}" /></div>
                <div class="fin-form-group"><label class="fin-checkbox-row"><input type="checkbox" name="isAtmWithdrawal" ${p.isAtmWithdrawal ? 'checked' : ''} />Fue retiro de cajero ATM</label></div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
                  <button type="button" class="fin-btn fin-btn-danger fin-btn-sm" data-fin-q-del="${escapeHtml(q.id)}">Descartar</button>
                  <button type="submit" class="fin-btn fin-btn-primary fin-btn-sm">Cargar a Bandeja</button>
                </div>
              </form>
            </div>
          </article>`;
      }).join('')
    : '<div class="fin-empty"><h3>Sin notificaciones en cuarentena</h3><p>Si una notificación bancaria no se entiende del todo, aparecerá aquí con su texto original.</p></div>';

  container.innerHTML = `
    <div class="fin-page-head"><div><h2>Cuarentena · Requiere revisión</h2><p class="fin-page-sub">Notificaciones cuyo monto o tipo de operación no se pudo detectar automáticamente.</p></div></div>
    <div class="fin-quarantine-list">${listHtml}</div>`;

  container.querySelectorAll('.fin-quar-form').forEach((form) => {
    form.addEventListener('submit', (e) => {
      e.preventDefault(); e.stopPropagation();
      const fd = new FormData(form);
      try {
        store.resolveQuarantine(form.getAttribute('data-fin-q-id'), {
          accountId: fd.get('accountId'),
          direction: fd.get('direction'),
          amount: Number(fd.get('amount')),
          currency: fd.get('currency'),
          glosa: fd.get('glosa'),
          isAtmWithdrawal: fd.get('isAtmWithdrawal') === 'on',
        });
        ctx.toast('Notificación rescatada y cargada a Bandeja.', 'success');
      } catch (err) { ctx.toast(err.message, 'error'); }
    });
  });
  container.querySelectorAll('[data-fin-q-del]').forEach((b) => b.addEventListener('click', () => {
    store.dismissQuarantine(b.getAttribute('data-fin-q-del'));
    ctx.toast('Descartada de Cuarentena.');
  }));
}

export function renderAccountsView(container, ctx) {
  const rate = store.state.settings.exchangeRate || 6.96;
  const activeAccounts = store.getActiveAccounts();
  const totalBOB = store.getTotalPatrimonioBOB();
  const hasCashWallet = Boolean(store.getCashWallet());
  const bankBOB = round2(activeAccounts.filter((a) => a.type === 'bank').reduce((s, a) => s + toBOB(store.getAccountBalance(a.id), a.currency, rate), 0));
  const cashBOB = round2(activeAccounts.filter((a) => a.type === 'cash').reduce((s, a) => s + toBOB(store.getAccountBalance(a.id), a.currency, rate), 0));

  const cardsHtml = store.state.accounts.length ? store.state.accounts.map((acc) => {
    const bal = store.getAccountBalance(acc.id);
    const balBOB = toBOB(bal, acc.currency, rate);
    const count = store.state.transactions.filter((t) => t.accountId === acc.id).length;
    const isCash = acc.type === 'cash';
    const included = acc.includedInAnalysis !== false;
    return `
      <article class="fin-account-card" style="opacity:${included ? '1' : '0.68'};">
        <div class="fin-account-top">
          <div class="fin-account-id">
            <div class="fin-account-swatch" style="background:${escapeHtml(acc.color)}">${escapeHtml(acc.shortCode || 'CT')}</div>
            <div>
              <div class="fin-account-name">${escapeHtml(acc.name)}</div>
              <div class="fin-account-sub">${isCash ? 'Billetera virtual' : 'Cuenta bancaria'} · ${escapeHtml(acc.currency)} ${acc.accountNumber ? `· ${escapeHtml(acc.accountNumber)}` : ''}</div>
            </div>
          </div>
          <span class="fin-chip ${included ? (isCash ? 'fin-chip-cash' : 'fin-chip-brass') : 'fin-chip-neutral'}">${included ? (isCash ? 'Efectivo' : 'Activa') : 'Excluida'}</span>
        </div>
        <div>
          <div class="fin-account-bal fin-mono">${escapeHtml(formatMoney(bal, acc.currency))}</div>
          <div class="fin-account-meta">${acc.currency === 'USD' ? `≈ ${escapeHtml(formatMoney(balBOB, 'BOB'))} · ` : ''}${count} mov. · ${acc.lastReconciledAt ? `Conciliado ${escapeHtml(formatDateTime(acc.lastReconciledAt))}` : 'Sin conciliar'}</div>
        </div>
        <label class="fin-checkbox-row" style="font-size:12px;">
          <input type="checkbox" data-fin-toggle-acc="${escapeHtml(acc.id)}" ${included ? 'checked' : ''} />
          Incluir en análisis y Patrimonio Total
        </label>
        <div class="fin-account-actions">
          <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" data-fin-reconcile="${escapeHtml(acc.id)}">Conciliar Saldo</button>
          <button type="button" class="fin-btn fin-btn-ghost fin-btn-sm" data-fin-acc-inbox="${escapeHtml(acc.id)}">Ver notif. (${count})</button>
          ${isCash ? `<button type="button" class="fin-btn fin-btn-primary fin-btn-sm" data-fin-cash-acc="${escapeHtml(acc.id)}">- Gasto</button>` : ''}
        </div>
      </article>`;
  }).join('') : '<div class="fin-empty"><h3>Sin cuentas activas todavía</h3><p>Trae las notificaciones de tu celular en Bandeja y marca la cuenta que quieras analizar, o agrega una cuenta manualmente.</p><button type="button" class="fin-btn fin-btn-primary fin-btn-sm" data-fin-go-inbox="1">Ir a Bandeja</button></div>';

  container.innerHTML = `
    <div class="fin-page-head">
      <div>
        <h2>Cuentas y Efectivo</h2>
        <p class="fin-page-sub">Marca exactamente qué cuentas entran en tus totales y gráficos. Las desmarcadas no se borran ni alteran tus números.</p>
      </div>
      <div class="fin-page-actions">
        ${!hasCashWallet ? '<button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" id="fin-btn-add-cash-wallet">+ Billetera de Efectivo</button>' : ''}
        <button type="button" class="fin-btn fin-btn-primary fin-btn-sm" id="fin-btn-new-acc">+ Cuenta manual</button>
      </div>
    </div>
    <div class="fin-stats-grid">
      <div class="fin-stat-card"><div class="fin-stat-label">Patrimonio activo</div><div class="fin-stat-value fin-mono">${escapeHtml(formatMoney(totalBOB, 'BOB'))}</div><div class="fin-stat-meta">${activeAccounts.length} de ${store.state.accounts.length} incluidas</div></div>
      <div class="fin-stat-card"><div class="fin-stat-label">En Bancos</div><div class="fin-stat-value fin-mono fin-text-transfer">${escapeHtml(formatMoney(bankBOB, 'BOB'))}</div><div class="fin-stat-meta">Solo cuentas marcadas</div></div>
      <div class="fin-stat-card"><div class="fin-stat-label">En Efectivo</div><div class="fin-stat-value fin-mono fin-text-cash">${escapeHtml(formatMoney(cashBOB, 'BOB'))}</div><div class="fin-stat-meta">Billetera virtual</div></div>
      <div class="fin-stat-card"><div class="fin-stat-label">TC USD</div><div class="fin-stat-value fin-mono">${escapeHtml(formatMoney(rate, 'BOB'))}</div><div class="fin-stat-meta">por $us 1,00</div></div>
    </div>
    <div class="fin-accounts-grid">${cardsHtml}</div>`;

  container.querySelector('#fin-btn-add-cash-wallet')?.addEventListener('click', () => {
    store.ensureCashWallet();
    ctx.toast('Billetera de Efectivo activada.', 'success');
  });
  container.querySelector('#fin-btn-new-acc').addEventListener('click', () => openNewAccountModal(ctx));
  container.querySelector('[data-fin-go-inbox]')?.addEventListener('click', () => ctx.switchSubTab('inbox'));
  container.querySelectorAll('[data-fin-toggle-acc]').forEach((cb) => cb.addEventListener('change', (e) => {
    store.toggleAccountAnalysis(cb.getAttribute('data-fin-toggle-acc'), e.target.checked);
    ctx.toast(e.target.checked ? 'Cuenta incluida en análisis.' : 'Cuenta excluida del análisis.');
  }));
  container.querySelectorAll('[data-fin-reconcile]').forEach((b) => b.addEventListener('click', () => openReconcileModal(b.getAttribute('data-fin-reconcile'), ctx)));
  container.querySelectorAll('[data-fin-cash-acc]').forEach((b) => b.addEventListener('click', () => ctx.openQuickCashModal(b.getAttribute('data-fin-cash-acc'))));
  container.querySelectorAll('[data-fin-acc-inbox]').forEach((b) => b.addEventListener('click', () => {
    ctx.selectedAccountId = b.getAttribute('data-fin-acc-inbox');
    ctx.inboxFilter = 'all_used';
    ctx.switchSubTab('inbox');
  }));
}

function openReconcileModal(accountId, ctx) {
  const acc = store.getAccountById(accountId);
  if (!acc) return;
  const current = store.getAccountBalance(accountId);
  ctx.openModal(`
    <div class="fin-panel-head">
      <div><h2>Conciliar · ${escapeHtml(acc.name)}</h2><p class="fin-page-sub">Ajusta el saldo al centavo.</p></div>
      <button type="button" class="fin-btn fin-btn-icon" data-fin-modal-close>✕</button>
    </div>
    <form id="fin-form-reconcile">
      <div class="fin-panel-body">
        <div class="fin-stat-card" style="background:var(--fin-bg-deep);margin-bottom:12px;">
          <div class="fin-stat-label">Saldo actual registrado</div>
          <div class="fin-stat-value fin-mono">${escapeHtml(formatMoney(current, acc.currency))}</div>
        </div>
        <div class="fin-form-group">
          <label class="fin-label" for="fin-rec-real">Saldo real en tu banco (${escapeHtml(acc.currency)})</label>
          <input type="number" step="0.01" id="fin-rec-real" class="fin-input fin-mono" required value="${current.toFixed(2)}" />
        </div>
        <div class="fin-reconcile-preview" id="fin-rec-preview"><span>Diferencia:</span><strong class="fin-mono">${escapeHtml(formatMoney(0, acc.currency))}</strong></div>
        <div class="fin-form-group" style="margin-top:10px;"><label class="fin-label" for="fin-rec-note">Nota (opcional)</label><input type="text" id="fin-rec-note" class="fin-input" placeholder="Ej. Comisiones no registradas" /></div>
      </div>
      <div class="fin-panel-foot">
        <button type="button" class="fin-btn fin-btn-ghost" data-fin-modal-close>Cancelar</button>
        <button type="submit" class="fin-btn fin-btn-primary">Aplicar conciliación</button>
      </div>
    </form>`);

  const inp = document.getElementById('fin-rec-real');
  const prev = document.getElementById('fin-rec-preview');
  inp.addEventListener('input', () => {
    const t = round2(Number(inp.value));
    if (!Number.isFinite(t)) return;
    const d = round2(t - current);
    prev.innerHTML = `<span>Diferencia:</span><strong class="fin-mono ${d === 0 ? '' : d > 0 ? 'fin-text-income' : 'fin-text-expense'}">${escapeHtml(d === 0 ? 'Cuadra exacto' : formatMoney(d, acc.currency, { signed: true }))}</strong>`;
  });
  document.getElementById('fin-form-reconcile').addEventListener('submit', (e) => {
    e.preventDefault(); e.stopPropagation();
    try {
      const res = store.reconcileAccount(accountId, Number(inp.value), document.getElementById('fin-rec-note').value);
      ctx.closeModal();
      ctx.toast(res.delta === 0 ? 'La cuenta ya cuadraba exacto.' : `Ajuste de ${formatMoney(res.delta, acc.currency, { signed: true })} registrado.`, 'success');
    } catch (err) { ctx.toast(err.message, 'error'); }
  });
}

function openNewAccountModal(ctx) {
  ctx.openModal(`
    <div class="fin-panel-head"><h2>Nueva cuenta manual</h2><button type="button" class="fin-btn fin-btn-icon" data-fin-modal-close>✕</button></div>
    <form id="fin-form-acc">
      <div class="fin-panel-body">
        <div class="fin-form-row">
          <div class="fin-form-group"><label class="fin-label">Nombre</label><input type="text" name="name" class="fin-input" required placeholder="Ej. BNB Principal" /></div>
          <div class="fin-form-group"><label class="fin-label">N° de cuenta (opcional)</label><input type="text" name="accountNumber" class="fin-input fin-mono" placeholder="****4821" /></div>
        </div>
        <div class="fin-form-row">
          <div class="fin-form-group"><label class="fin-label">Tipo</label><select name="type" class="fin-select"><option value="bank">Bancaria</option><option value="cash">Efectivo</option></select></div>
          <div class="fin-form-group"><label class="fin-label">Moneda</label><select name="currency" class="fin-select"><option value="BOB">Bs (BOB)</option><option value="USD">$us (USD)</option></select></div>
        </div>
        <div class="fin-form-row">
          <div class="fin-form-group"><label class="fin-label">Saldo inicial</label><input type="number" step="0.01" name="initialBalance" class="fin-input fin-mono" value="0" /></div>
          <div class="fin-form-group"><label class="fin-label">Color</label><input type="color" name="color" class="fin-input" value="#356E9E" style="height:38px;padding:3px;" /></div>
        </div>
      </div>
      <div class="fin-panel-foot">
        <button type="button" class="fin-btn fin-btn-ghost" data-fin-modal-close>Cancelar</button>
        <button type="submit" class="fin-btn fin-btn-primary">Crear</button>
      </div>
    </form>`);
  document.getElementById('fin-form-acc').addEventListener('submit', (e) => {
    e.preventDefault(); e.stopPropagation();
    const fd = new FormData(e.target);
    try {
      store.addAccount({ name: fd.get('name'), accountNumber: fd.get('accountNumber'), type: fd.get('type'), currency: fd.get('currency'), initialBalance: Number(fd.get('initialBalance')), color: fd.get('color') });
      ctx.closeModal(); ctx.toast('Cuenta creada.', 'success');
    } catch (err) { ctx.toast(err.message, 'error'); }
  });
}

export function renderAnalyticsView(container, ctx) {
  const range = ctx.analyticsRange || 'month';
  const accountId = ctx.analyticsAccount || 'all';
  const subTab = ctx.analyticsTab || 'treemap';
  const treemapRootId = ctx.treemapRootId || null;

  const activeAccounts = store.getActiveAccounts();
  const analytics = store.getFilteredAnalytics({ range, accountId });
  const expRollups = store.getCategoryRollups(analytics.entries, 'debit');
  const incRollups = store.getCategoryRollups(analytics.entries, 'credit');
  const savingsRate = analytics.totalIncomeBOB > 0 ? ((analytics.netSavingsBOB / analytics.totalIncomeBOB) * 100).toFixed(1) : '0.0';

  let bodyHtml = '';
  if (subTab === 'treemap') {
    const ancestors = treemapRootId ? getCategoryAncestors(store.state.categories, treemapRootId) : [];
    const crumbs = `<div class="fin-breadcrumbs">
      <button type="button" class="fin-crumb-btn ${!treemapRootId ? 'current' : ''}" data-fin-zoom="">Todos los gastos</button>
      ${ancestors.map((n, i) => `<span class="fin-muted">›</span><button type="button" class="fin-crumb-btn ${i === ancestors.length - 1 ? 'current' : ''}" data-fin-zoom="${escapeHtml(n.id)}">${escapeHtml(n.name)}</button>`).join('')}
    </div>`;
    const leafCat = ctx.selectedLeafCategoryId ? getCategoryById(store.state.categories, ctx.selectedLeafCategoryId) : null;
    const leafEntries = leafCat ? store.getEntriesForCategorySubtree(analytics.entries, leafCat.id, 'debit') : [];
    bodyHtml = `
      <div class="fin-chart-card">
        <div class="fin-chart-toolbar">${crumbs}<span class="fin-chip fin-chip-neutral">Clic para hacer zoom</span></div>
        <div id="fin-treemap-stage" class="fin-treemap-stage"></div>
        ${leafCat ? `<div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--fin-border);">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px;flex-wrap:wrap;">
            <strong>${escapeHtml(getCategoryPath(store.state.categories, leafCat.id))} (${leafEntries.length})</strong>
            <button type="button" class="fin-btn fin-btn-ghost fin-btn-sm" id="fin-clear-leaf">Cerrar</button>
          </div>
          ${leafEntries.map((e) => `<div style="display:flex;justify-content:space-between;gap:10px;padding:7px 10px;background:var(--fin-bg-deep);border-radius:6px;margin-bottom:5px;font-size:12.5px;">
            <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(e.glosa)}</span>
            <strong class="fin-mono fin-text-expense">${escapeHtml(formatMoney(e.amountBOB, 'BOB'))}</strong>
          </div>`).join('')}
        </div>` : ''}
      </div>`;
  } else if (subTab === 'sankey') {
    bodyHtml = `
      <div class="fin-chart-card">
        <div class="fin-chart-toolbar">
          <div><strong>Flujo de Dinero (Sankey)</strong><div class="fin-hint">Ingresos → Categorías de gasto y ahorro neto</div></div>
          <span class="fin-chip fin-chip-income">Ahorro: ${escapeHtml(formatMoney(analytics.netSavingsBOB, 'BOB'))}</span>
        </div>
        <div id="fin-sankey-stage" class="fin-sankey-stage"></div>
      </div>`;
  } else {
    const expTree = buildCategoryTree(store.state.categories, 'expense');
    const incTree = buildCategoryTree(store.state.categories, 'income');
    const renderBranch = (nodes) => !nodes.length ? '' : `<ul class="fin-tree-list">${nodes.map((n) => `
      <li>
        <div class="fin-tree-row">
          <div class="fin-tree-label"><span class="fin-dot" style="background:${escapeHtml(n.color)}"></span><span>${escapeHtml(n.name)}</span></div>
          <div class="fin-tree-actions">
            <button type="button" class="fin-btn fin-btn-ghost fin-btn-sm" data-fin-cat-child="${escapeHtml(n.id)}">+ Hijo</button>
            <button type="button" class="fin-btn fin-btn-ghost fin-btn-sm" data-fin-cat-edit="${escapeHtml(n.id)}">Editar</button>
            <button type="button" class="fin-btn fin-btn-ghost fin-btn-sm fin-text-expense" data-fin-cat-del="${escapeHtml(n.id)}">✕</button>
          </div>
        </div>
        ${renderBranch(n.children)}
      </li>`).join('')}</ul>`;

    bodyHtml = `
      <div class="fin-tree-grid">
        <section class="fin-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <div><h3 style="margin:0;font-size:15px;">Árbol de Gastos</h3><p class="fin-hint">Profundidad infinita</p></div>
            <button type="button" class="fin-btn fin-btn-primary fin-btn-sm" data-fin-cat-root="expense">+ Raíz</button>
          </div>
          ${renderBranch(expTree)}
        </section>
        <section class="fin-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <div><h3 style="margin:0;font-size:15px;">Árbol de Ingresos</h3><p class="fin-hint">Fuentes para Sankey</p></div>
            <button type="button" class="fin-btn fin-btn-primary fin-btn-sm" data-fin-cat-root="income">+ Raíz</button>
          </div>
          ${renderBranch(incTree)}
        </section>
      </div>`;
  }

  container.innerHTML = `
    <div class="fin-page-head">
      <div><h2>Árbol y Análisis</h2><p class="fin-page-sub">Solo analiza las cuentas marcadas como activas (${activeAccounts.length}).</p></div>
      <div class="fin-pill-group">
        <button type="button" class="fin-pill-btn ${subTab === 'treemap' ? 'active' : ''}" data-fin-atab="treemap">Treemap</button>
        <button type="button" class="fin-pill-btn ${subTab === 'sankey' ? 'active' : ''}" data-fin-atab="sankey">Sankey</button>
        <button type="button" class="fin-pill-btn ${subTab === 'tree' ? 'active' : ''}" data-fin-atab="tree">Editor</button>
      </div>
    </div>
    <div class="fin-filter-bar">
      <div class="fin-pill-group">
        <button type="button" class="fin-pill-btn ${range === 'week' ? 'active' : ''}" data-fin-range="week">Semana</button>
        <button type="button" class="fin-pill-btn ${range === 'month' ? 'active' : ''}" data-fin-range="month">Este mes</button>
        <button type="button" class="fin-pill-btn ${range === 'last_month' ? 'active' : ''}" data-fin-range="last_month">Mes pasado</button>
        <button type="button" class="fin-pill-btn ${range === 'year' ? 'active' : ''}" data-fin-range="year">Año</button>
        <button type="button" class="fin-pill-btn ${range === 'all' ? 'active' : ''}" data-fin-range="all">Todo</button>
      </div>
      <select id="fin-analytics-acc" class="fin-select" style="width:auto;min-width:190px;">
        <option value="all" ${accountId === 'all' ? 'selected' : ''}>Todas las activas (${activeAccounts.length})</option>
        ${activeAccounts.map((a) => `<option value="${escapeHtml(a.id)}" ${accountId === a.id ? 'selected' : ''}>${escapeHtml(a.name)}</option>`).join('')}
      </select>
    </div>
    <div class="fin-stats-grid">
      <div class="fin-stat-card"><div class="fin-stat-label">Ingresos</div><div class="fin-stat-value fin-mono fin-text-income">${escapeHtml(formatMoney(analytics.totalIncomeBOB, 'BOB'))}</div><div class="fin-stat-meta">Sin transferencias</div></div>
      <div class="fin-stat-card"><div class="fin-stat-label">Gastos</div><div class="fin-stat-value fin-mono fin-text-expense">${escapeHtml(formatMoney(analytics.totalExpenseBOB, 'BOB'))}</div><div class="fin-stat-meta">Splits expandidos</div></div>
      <div class="fin-stat-card"><div class="fin-stat-label">Ahorro Neto</div><div class="fin-stat-value fin-mono ${analytics.netSavingsBOB >= 0 ? 'fin-text-income' : 'fin-text-expense'}">${escapeHtml(formatMoney(analytics.netSavingsBOB, 'BOB', { signed: true }))}</div><div class="fin-stat-meta">Tasa: ${savingsRate}%</div></div>
      <div class="fin-stat-card"><div class="fin-stat-label">Transf. Excluidas</div><div class="fin-stat-value fin-mono fin-text-transfer">${escapeHtml(formatMoney(analytics.excludedTransfersTotalBOB, 'BOB'))}</div><div class="fin-stat-meta">${analytics.excludedTransfersCount} internas</div></div>
    </div>
    ${bodyHtml}`;

  if (subTab === 'treemap') {
    const stage = container.querySelector('#fin-treemap-stage');
    const directChildren = store.state.categories.filter((c) => (c.parentId || null) === treemapRootId && (c.type === 'expense' || c.type === 'system'));
    const items = [];
    for (const c of directChildren) {
      const val = expRollups.totalById.get(c.id) || 0;
      if (val <= 0) continue;
      const hasChildren = store.state.categories.some((sub) => sub.parentId === c.id && (expRollups.totalById.get(sub.id) || 0) > 0);
      items.push({ id: c.id, name: c.name, value: val, count: expRollups.countById.get(c.id) || 0, color: c.color, hasChildren });
    }
    if (treemapRootId) {
      const directVal = expRollups.directTotals.get(treemapRootId) || 0;
      if (directVal > 0) {
        const rc = getCategoryById(store.state.categories, treemapRootId);
        items.push({ id: treemapRootId, name: `${rc ? rc.name : 'Nivel'} (directo)`, value: directVal, count: expRollups.directCounts.get(treemapRootId) || 0, color: rc ? rc.color : '#5E7886', hasChildren: false });
      }
    }
    renderTreemap(stage, {
      items,
      grandTotal: analytics.totalExpenseBOB,
      parentTotal: items.reduce((a, b) => a + b.value, 0),
      onZoom: (id) => { ctx.treemapRootId = id; ctx.selectedLeafCategoryId = null; renderAnalyticsView(container, ctx); },
      onSelectLeaf: (id) => { ctx.selectedLeafCategoryId = id; renderAnalyticsView(container, ctx); },
    });
  } else if (subTab === 'sankey') {
    const stage = container.querySelector('#fin-sankey-stage');
    const incRoots = store.state.categories.filter((c) => c.type === 'income' && c.parentId === null);
    const incomeNodes = [];
    if (incRoots.length === 1 && store.state.categories.some((c) => c.parentId === incRoots[0].id)) {
      for (const c of store.state.categories.filter((x) => x.parentId === incRoots[0].id)) {
        const val = incRollups.totalById.get(c.id) || 0;
        if (val > 0) incomeNodes.push({ id: c.id, name: c.name, value: val, color: c.color });
      }
    } else {
      for (const c of incRoots) {
        const val = incRollups.totalById.get(c.id) || 0;
        if (val > 0) incomeNodes.push({ id: c.id, name: c.name, value: val, color: c.color });
      }
    }
    const expenseNodes = store.state.categories
      .filter((c) => (c.type === 'expense' || c.type === 'system') && c.parentId === null)
      .map((c) => ({ id: c.id, name: c.name, value: expRollups.totalById.get(c.id) || 0, color: c.color }))
      .filter((n) => n.value > 0)
      .sort((a, b) => b.value - a.value);

    renderSankey(stage, {
      incomeNodes, expenseNodes,
      totalIncomeBOB: analytics.totalIncomeBOB,
      totalExpenseBOB: analytics.totalExpenseBOB,
      onSelectCategory: (catId) => { ctx.treemapRootId = catId; ctx.analyticsTab = 'treemap'; ctx.selectedLeafCategoryId = catId; renderAnalyticsView(container, ctx); },
    });
  }

  container.querySelectorAll('[data-fin-atab]').forEach((b) => b.addEventListener('click', () => { ctx.analyticsTab = b.getAttribute('data-fin-atab'); renderAnalyticsView(container, ctx); }));
  container.querySelectorAll('[data-fin-range]').forEach((b) => b.addEventListener('click', () => { ctx.analyticsRange = b.getAttribute('data-fin-range'); ctx.selectedLeafCategoryId = null; renderAnalyticsView(container, ctx); }));
  container.querySelector('#fin-analytics-acc').addEventListener('change', (e) => { ctx.analyticsAccount = e.target.value; ctx.selectedLeafCategoryId = null; renderAnalyticsView(container, ctx); });
  container.querySelectorAll('[data-fin-zoom]').forEach((b) => b.addEventListener('click', () => { ctx.treemapRootId = b.getAttribute('data-fin-zoom') || null; ctx.selectedLeafCategoryId = null; renderAnalyticsView(container, ctx); }));
  container.querySelector('#fin-clear-leaf')?.addEventListener('click', () => { ctx.selectedLeafCategoryId = null; renderAnalyticsView(container, ctx); });
  container.querySelectorAll('[data-fin-cat-root]').forEach((b) => b.addEventListener('click', () => openCategoryModal({ type: b.getAttribute('data-fin-cat-root'), parentId: null }, ctx)));
  container.querySelectorAll('[data-fin-cat-child]').forEach((b) => {
    const p = getCategoryById(store.state.categories, b.getAttribute('data-fin-cat-child'));
    b.addEventListener('click', () => openCategoryModal({ type: p ? p.type : 'expense', parentId: p ? p.id : null }, ctx));
  });
  container.querySelectorAll('[data-fin-cat-edit]').forEach((b) => {
    const cat = getCategoryById(store.state.categories, b.getAttribute('data-fin-cat-edit'));
    b.addEventListener('click', () => openCategoryModal({ existing: cat }, ctx));
  });
  container.querySelectorAll('[data-fin-cat-del]').forEach((b) => b.addEventListener('click', () => {
    const id = b.getAttribute('data-fin-cat-del');
    const cat = getCategoryById(store.state.categories, id);
    if (cat && confirm(`¿Eliminar "${cat.name}"?`)) {
      try { store.deleteCategory(id); ctx.toast('Categoría eliminada.'); } catch (err) { ctx.toast(err.message, 'error'); }
    }
  }));
}

function openCategoryModal({ type = 'expense', parentId = null, existing = null }, ctx) {
  const parent = parentId ? getCategoryById(store.state.categories, parentId) : null;
  ctx.openModal(`
    <div class="fin-panel-head"><h2>${existing ? 'Editar categoría' : parent ? `Subcategoría en ${escapeHtml(parent.name)}` : 'Nueva categoría raíz'}</h2><button type="button" class="fin-btn fin-btn-icon" data-fin-modal-close>✕</button></div>
    <form id="fin-form-cat">
      <div class="fin-panel-body">
        <div class="fin-form-group"><label class="fin-label">Nombre</label><input type="text" name="name" class="fin-input" required value="${existing ? escapeHtml(existing.name) : ''}" /></div>
        <div class="fin-form-group"><label class="fin-label">Color</label><input type="color" name="color" class="fin-input" value="${existing ? escapeHtml(existing.color) : (parent ? escapeHtml(parent.color) : '#2F7D63')}" style="height:38px;padding:3px;" /></div>
      </div>
      <div class="fin-panel-foot">
        <button type="button" class="fin-btn fin-btn-ghost" data-fin-modal-close>Cancelar</button>
        <button type="submit" class="fin-btn fin-btn-primary">${existing ? 'Guardar' : 'Crear'}</button>
      </div>
    </form>`);
  document.getElementById('fin-form-cat').addEventListener('submit', (e) => {
    e.preventDefault(); e.stopPropagation();
    const fd = new FormData(e.target);
    try {
      if (existing) store.updateCategory(existing.id, { name: fd.get('name'), color: fd.get('color') });
      else store.addCategory({ name: fd.get('name'), parentId, type, color: fd.get('color') });
      ctx.closeModal(); ctx.toast('Árbol actualizado.', 'success');
    } catch (err) { ctx.toast(err.message, 'error'); }
  });
}

export function renderLedgerView(container, ctx) {
  const search = (ctx.ledgerSearch || '').toLowerCase();
  const kindFilter = ctx.ledgerKind || 'all';
  const accFilter = ctx.ledgerAccount || 'active';

  const rows = store.getTransactionsForAccount(accFilter)
    .filter((tx) => {
      if (kindFilter === 'pending' && tx.status !== 'pending') return false;
      if (kindFilter === 'transfer' && tx.kind !== 'transfer') return false;
      if (kindFilter === 'split' && tx.kind !== 'split') return false;
      if (kindFilter === 'adjustment' && tx.kind !== 'adjustment') return false;
      if (search && !`${tx.glosa} ${tx.note} ${tx.bankName} ${tx.notifBody || ''}`.toLowerCase().includes(search)) return false;
      return true;
    });

  const rowsHtml = rows.length ? rows.map((tx) => {
    const acc = store.getAccountById(tx.accountId);
    const isDebit = tx.direction === 'debit';
    let catHtml = '';
    if (tx.status === 'pending') catHtml = '<span class="fin-chip fin-chip-amber">Pendiente</span>';
    else if (tx.kind === 'transfer') {
      const target = store.getAccountById(tx.targetAccountId);
      catHtml = `<span class="fin-chip fin-chip-transfer">Transf. ${isDebit ? '→' : '←'} ${escapeHtml(target ? target.name : '')}</span>`;
    } else if (tx.kind === 'split' && Array.isArray(tx.splits)) {
      catHtml = `<span class="fin-chip fin-chip-brass">Dividido (${tx.splits.length})</span><div class="fin-split-list">${tx.splits.map((s) => `<span>· ${escapeHtml(getCategoryById(store.state.categories, s.categoryId)?.name || '—')}: <strong class="fin-mono">${escapeHtml(formatMoney(s.amount, tx.currency))}</strong></span>`).join('')}</div>`;
    } else if (tx.kind === 'adjustment') catHtml = '<span class="fin-chip fin-chip-neutral">Ajuste conciliación</span>';
    else catHtml = escapeHtml(getCategoryPath(store.state.categories, tx.categoryId));

    return `<tr>
      <td style="white-space:nowrap;">${escapeHtml(formatDateTime(tx.date))}</td>
      <td><span class="fin-chip fin-chip-neutral"><span class="fin-dot" style="background:${escapeHtml(acc ? acc.color : '#888')}"></span>${escapeHtml(acc ? acc.name : tx.bankName)}</span></td>
      <td><div style="font-weight:600;">${escapeHtml(tx.glosa)}</div>${tx.note ? `<div class="fin-muted" style="font-size:11.5px;">${escapeHtml(tx.note)}</div>` : ''}</td>
      <td>${catHtml}</td>
      <td class="fin-col-num fin-mono ${tx.kind === 'transfer' ? 'fin-text-transfer' : isDebit ? 'fin-text-expense' : 'fin-text-income'}" style="font-weight:600;">${escapeHtml(formatMoney(isDebit ? -tx.amount : tx.amount, tx.currency, { signed: true }))}</td>
      <td class="fin-col-num" style="white-space:nowrap;">
        ${tx.kind !== 'adjustment' ? `<button type="button" class="fin-btn fin-btn-ghost fin-btn-sm" data-fin-edit-tx="${escapeHtml(tx.id)}">Editar</button>` : ''}
        <button type="button" class="fin-btn fin-btn-ghost fin-btn-sm fin-text-expense" data-fin-del-tx="${escapeHtml(tx.id)}">✕</button>
      </td>
    </tr>`;
  }).join('') : '<tr><td colspan="6" style="text-align:center;padding:30px;color:var(--fin-muted);">Sin movimientos para este filtro.</td></tr>';

  container.innerHTML = `
    <div class="fin-page-head"><div><h2>Movimientos</h2><p class="fin-page-sub">Historial de las cuentas marcadas como activas.</p></div></div>
    <div class="fin-filter-bar">
      <input type="search" id="fin-ledger-q" class="fin-input" style="max-width:220px;" placeholder="Buscar glosa o texto..." value="${escapeHtml(ctx.ledgerSearch || '')}" />
      <select id="fin-ledger-acc" class="fin-select" style="width:auto;min-width:170px;">
        <option value="active" ${accFilter === 'active' ? 'selected' : ''}>Todas las activas</option>
        ${store.state.accounts.map((a) => `<option value="${escapeHtml(a.id)}" ${accFilter === a.id ? 'selected' : ''}>${escapeHtml(a.name)}</option>`).join('')}
      </select>
      <div class="fin-pill-group">
        <button type="button" class="fin-pill-btn ${kindFilter === 'all' ? 'active' : ''}" data-fin-lkind="all">Todos</button>
        <button type="button" class="fin-pill-btn ${kindFilter === 'pending' ? 'active' : ''}" data-fin-lkind="pending">Pendientes</button>
        <button type="button" class="fin-pill-btn ${kindFilter === 'transfer' ? 'active' : ''}" data-fin-lkind="transfer">Transferencias</button>
        <button type="button" class="fin-pill-btn ${kindFilter === 'split' ? 'active' : ''}" data-fin-lkind="split">Divididos</button>
        <button type="button" class="fin-pill-btn ${kindFilter === 'adjustment' ? 'active' : ''}" data-fin-lkind="adjustment">Ajustes</button>
      </div>
    </div>
    <div class="fin-table-wrap"><table class="fin-table"><thead><tr><th>Fecha</th><th>Cuenta</th><th>Glosa</th><th>Clasificación</th><th class="fin-col-num">Monto</th><th class="fin-col-num">Acciones</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>`;

  container.querySelector('#fin-ledger-q').addEventListener('input', (e) => {
    ctx.ledgerSearch = e.target.value; renderLedgerView(container, ctx);
    const inp = container.querySelector('#fin-ledger-q'); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  });
  container.querySelector('#fin-ledger-acc').addEventListener('change', (e) => { ctx.ledgerAccount = e.target.value; renderLedgerView(container, ctx); });
  container.querySelectorAll('[data-fin-lkind]').forEach((b) => b.addEventListener('click', () => { ctx.ledgerKind = b.getAttribute('data-fin-lkind'); renderLedgerView(container, ctx); }));
  container.querySelectorAll('[data-fin-edit-tx]').forEach((b) => b.addEventListener('click', () => openClassificationDrawer(b.getAttribute('data-fin-edit-tx'), ctx)));
  container.querySelectorAll('[data-fin-del-tx]').forEach((b) => b.addEventListener('click', () => {
    if (confirm('¿Eliminar este movimiento?')) { store.deleteTransaction(b.getAttribute('data-fin-del-tx')); ctx.toast('Movimiento eliminado.'); }
  }));
}

export function renderSettingsView(container, ctx) {
  const s = store.state.settings;
  const sync = store.state.androidSync;
  const auth = getAuthState();

  const rulesHtml = store.state.bankRules.map((r) => `
    <div class="fin-rule-card">
      <div class="fin-rule-head">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-weight:600;font-size:13px;">
          <span class="fin-dot" style="background:${escapeHtml(r.color || '#356E9E')}"></span>
          <span class="fin-chip ${r.enabled !== false ? 'fin-chip-income' : 'fin-chip-neutral'}">${r.enabled !== false ? 'Activa' : 'Pausada'}</span>
          <span>${escapeHtml(r.name)}</span>
        </div>
        <div style="display:flex;gap:5px;">
          <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" data-fin-rule-edit="${escapeHtml(r.id)}">Editar</button>
          <button type="button" class="fin-btn fin-btn-ghost fin-btn-sm fin-text-expense" data-fin-rule-del="${escapeHtml(r.id)}">✕</button>
        </div>
      </div>
      <div class="fin-rule-meta">Apps/paquetes: ${escapeHtml((r.appPatterns || []).join(', '))}</div>
    </div>`).join('');

  container.innerHTML = `
    <div class="fin-settings-stack">
      <section class="fin-card">
        <h2 class="fin-sec-title">1. Lector Android en segundo plano (v2.2.0)</h2>
        <p class="fin-sec-desc">La app <strong>Bitácora · Alarmas y Finanzas</strong> escucha las notificaciones de tus bancos móviles en segundo plano y las envía aquí sin perder ninguna.</p>
        <div class="fin-session-box">
          <div class="fin-session-row">
            <span>Acceso a notificaciones en Android:</span>
            <span class="fin-chip ${sync.listenerEnabled === true ? 'fin-chip-income' : sync.listenerEnabled === false ? 'fin-chip-amber' : 'fin-chip-neutral'}">
              ${sync.listenerEnabled === true ? 'Activo' : sync.listenerEnabled === false ? 'Permiso pendiente' : 'Aún no comprobado'}
            </span>
          </div>
          <div class="fin-session-row">
            <span>Última sincronización / Pendientes en celular:</span>
            <span class="fin-muted fin-mono" style="font-size:11.5px;">${escapeHtml(sync.lastSyncAt ? formatDateTime(sync.lastSyncAt) : 'Nunca')} · ${sync.remainingOnPhone || 0} en cola</span>
          </div>
          <div class="fin-session-row">
            <span>Notificaciones recibidas / IDs deduplicados:</span>
            <strong class="fin-mono" style="font-size:11.5px;">${store.state.rawNotifications.length} / ${store.state.processedNotifIds.length}</strong>
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="fin-btn fin-btn-primary fin-btn-sm" id="fin-set-pull" data-fin-auth="1">📲 Traer notificaciones del celular</button>
          <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" id="fin-set-setup" data-fin-auth="1">Activar permiso / elegir apps</button>
          <a class="fin-btn fin-btn-secondary fin-btn-sm" href="${escapeHtml(APK_URL)}" download="bitacora-alarmas-2.2.0.apk">⬇ Descargar APK v2.2.0</a>
        </div>
      </section>

      <section class="fin-card">
        <h2 class="fin-sec-title">2. Respaldo en Google Drive (celular ↔ PC)</h2>
        <p class="fin-sec-desc">Usa la sesión de Google Drive que ya tienes en Bitácora para guardar <code>bitacora_finanzas_backup.json</code> (sin pedir permisos de Gmail).</p>
        <div class="fin-session-box">
          <div class="fin-session-row">
            <span>Sesión Google Drive:</span>
            <strong class="${auth.tokenValid ? 'fin-text-income' : 'fin-text-amber'}">${auth.tokenValid ? `Conectado${auth.email ? ` (${escapeHtml(auth.email)})` : ''}` : 'Sin sesión activa'}</strong>
          </div>
          <div class="fin-session-row">
            <span>Último respaldo Drive:</span>
            <span class="fin-muted" style="font-size:11.5px;">${escapeHtml(s.lastDriveSyncAt ? formatDateTime(s.lastDriveSyncAt) : 'Sin subir')}</span>
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
          <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" id="fin-set-auth" data-fin-auth="1">Conectar / Renovar Drive</button>
          <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" id="fin-drive-push" data-fin-auth="1">Subir respaldo</button>
          <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" id="fin-drive-pull" data-fin-auth="1">Restaurar de Drive</button>
        </div>
        <div class="fin-form-row" style="align-items:end;">
          <div class="fin-form-group" style="margin-bottom:0;"><label class="fin-label" for="fin-set-fx">Tipo de cambio USD → Bs</label><input type="number" step="0.01" min="1" id="fin-set-fx" class="fin-input fin-mono" value="${escapeHtml(s.exchangeRate)}" /></div>
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
            <label class="fin-checkbox-row"><input type="checkbox" id="fin-auto-drive" ${s.autoSyncDrive !== false ? 'checked' : ''} />Auto-respaldar</label>
            <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" id="fin-save-fx">Guardar</button>
          </div>
        </div>
      </section>

      <section class="fin-card">
        <h2 class="fin-sec-title">3. Probador de Notificaciones Bancarias</h2>
        <p class="fin-sec-desc">Pega el texto real de una notificación de tu banco para ver qué monto, moneda, N° de cuenta y operación detecta.</p>
        <div class="fin-form-row">
          <div class="fin-form-group"><label class="fin-label">App</label><input type="text" id="fin-test-app" class="fin-input" value="BNB Móvil" /></div>
          <div class="fin-form-group"><label class="fin-label">Título</label><input type="text" id="fin-test-title" class="fin-input" value="Débito QR realizado" /></div>
        </div>
        <div class="fin-form-group"><label class="fin-label">Texto de la notificación</label><textarea id="fin-test-body" class="fin-textarea">Se realizó un débito de Bs 145,50 de tu cuenta ****4821. Glosa: Farmacorp Equipetrol.</textarea></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" id="fin-btn-parse">Probar lectura</button>
          <button type="button" class="fin-btn fin-btn-primary fin-btn-sm" id="fin-btn-sim-notif">Simular llegada desde Android</button>
        </div>
        <div id="fin-parser-out"></div>
      </section>

      <section class="fin-card">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
          <div><h2 class="fin-sec-title">4. Reglas por App Bancaria</h2><p class="fin-sec-desc" style="margin-bottom:0;">Patrones de nombre/paquete de las bancas móviles y billeteras de Bolivia.</p></div>
          <button type="button" class="fin-btn fin-btn-primary fin-btn-sm" id="fin-btn-rule-add">+ Nueva regla</button>
        </div>
        ${rulesHtml}
      </section>

      <section class="fin-card">
        <h2 class="fin-sec-title">5. Respaldo JSON y limpieza</h2>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" id="fin-export-json">Exportar JSON</button>
          <label class="fin-btn fin-btn-secondary fin-btn-sm" style="cursor:pointer;">Importar JSON<input type="file" id="fin-import-json" accept="application/json,.json" class="fin-hidden" /></label>
          <button type="button" class="fin-btn fin-btn-danger fin-btn-sm" id="fin-wipe">Borrar todo y empezar limpio</button>
        </div>
      </section>
    </div>`;

  container.querySelector('#fin-set-pull').addEventListener('click', () => launchAndroidUri(buildAndroidSyncUri(store.state.androidSync.pendingAckIds, 25)));
  container.querySelector('#fin-set-setup').addEventListener('click', () => launchAndroidUri(buildAndroidSetupUri()));
  container.querySelector('#fin-set-auth').addEventListener('click', async () => {
    try { await requestBitacoraDriveAuth(); ctx.toast('Google Drive conectado.', 'success'); renderSettingsView(container, ctx); }
    catch (err) { ctx.toast(err.message, 'error'); }
  });
  container.querySelector('#fin-drive-push').addEventListener('click', async () => {
    try { await pushFinanzasToDrive({ interactive: true }); ctx.toast('Respaldo subido a Drive.', 'success'); }
    catch (err) { ctx.toast(err.message, 'error'); }
  });
  container.querySelector('#fin-drive-pull').addEventListener('click', async () => {
    try { await pullFinanzasFromDrive({ onlyIfNewer: false, interactive: true }); ctx.toast('Respaldo restaurado de Drive.', 'success'); }
    catch (err) { ctx.toast(err.message, 'error'); }
  });
  container.querySelector('#fin-save-fx').addEventListener('click', () => {
    store.updateSettings({ exchangeRate: Math.max(1, Number(container.querySelector('#fin-set-fx').value) || 6.96), autoSyncDrive: container.querySelector('#fin-auto-drive').checked });
    ctx.toast('Ajustes guardados.', 'success');
  });

  const readTest = () => ({
    id: `sim_${Date.now()}`,
    pkg: container.querySelector('#fin-test-app').value.toLowerCase().includes('gana') ? 'com.bg.ganamovil' : 'bo.com.bnb.movil',
    app: container.querySelector('#fin-test-app').value.trim(),
    title: container.querySelector('#fin-test-title').value.trim(),
    body: container.querySelector('#fin-test-body').value.trim(),
    at: Date.now(),
  });
  const outEl = container.querySelector('#fin-parser-out');
  container.querySelector('#fin-btn-parse').addEventListener('click', () => {
    const res = parseBankNotification(readTest(), store.state.bankRules);
    if (res.status === 'parsed') {
      const t = res.transaction;
      outEl.innerHTML = `<div class="fin-parser-result parsed"><strong>Lectura exitosa (Capa 2)</strong><div style="margin-top:4px;">${escapeHtml(t.bankName)} ${t.detectedAccountNumber ? `· Cuenta <span class="fin-mono">${escapeHtml(t.detectedAccountNumber)}</span>` : ''} · <strong class="fin-mono">${escapeHtml(formatMoney(t.direction === 'debit' ? -t.amount : t.amount, t.currency, { signed: true }))}</strong> · ${escapeHtml(t.glosa)}</div></div>`;
    } else {
      outEl.innerHTML = `<div class="fin-parser-result quarantine"><strong>Cuarentena (Capa 3)</strong><div style="margin-top:4px;">${escapeHtml(res.quarantineItem.failureReason)}</div></div>`;
    }
  });
  container.querySelector('#fin-btn-sim-notif').addEventListener('click', () => {
    const item = readTest();
    const res = store.receiveAndroidPayload({ listenerEnabled: true, remaining: 0, totalPending: 1, items: [item], seenApps: [] });
    ctx.toast(res.waitingSelectionCount > 0 ? 'Enviada a Bandeja para que marques su cuenta.' : `Procesada (${res.parsedCount} nueva, ${res.quarantineCount} cuarentena).`, 'success');
    ctx.switchSubTab('inbox');
  });

  container.querySelector('#fin-btn-rule-add').addEventListener('click', () => openRuleModal(null, ctx));
  container.querySelectorAll('[data-fin-rule-edit]').forEach((b) => {
    const rule = store.state.bankRules.find((r) => r.id === b.getAttribute('data-fin-rule-edit'));
    b.addEventListener('click', () => openRuleModal(rule, ctx));
  });
  container.querySelectorAll('[data-fin-rule-del]').forEach((b) => b.addEventListener('click', () => {
    if (confirm('¿Eliminar esta regla?')) { store.deleteBankRule(b.getAttribute('data-fin-rule-del')); ctx.toast('Regla eliminada.'); }
  }));

  container.querySelector('#fin-export-json').addEventListener('click', () => {
    const blob = new Blob([store.exportJSON()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `bitacora-finanzas-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
    ctx.toast('Respaldo JSON descargado.', 'success');
  });
  container.querySelector('#fin-import-json').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = () => { try { store.importJSON(String(reader.result || '')); ctx.toast('Respaldo importado.', 'success'); } catch (err) { ctx.toast(err.message, 'error'); } };
    reader.readAsText(file);
  });
  container.querySelector('#fin-wipe').addEventListener('click', () => {
    if (confirm('¿Borrar todos los datos locales de Finanzas y volver a empezar en cero?')) { store.resetToBlank(); ctx.selectedAccountId = null; ctx.toast('Finanzas limpio en cero.', 'success'); }
  });
}

function openRuleModal(existing, ctx) {
  const r = existing || {
    id: null, name: '', color: '#356E9E', appPatterns: [],
    debitKeywords: ['débito', 'debito', 'retiro', 'compra', 'pago'], creditKeywords: ['abono', 'depósito', 'deposito', 'ingreso'], atmKeywords: ['cajero', 'atm'],
    amountRegex: '(?:monto|importe|total|por)?\\s*:?\\s*(Bs\\.?|BOB|USD|\\$us|US\\$|\\$)\\s*([0-9]{1,3}(?:[.,][0-9]{3})*(?:[.,][0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?)',
    glosaRegex: '(?:glosa|concepto|detalle|descripción|comercio|referencia)\\s*[:\\-]\\s*([^\\n\\r]{2,120})', enabled: true,
  };
  ctx.openModal(`
    <div class="fin-panel-head"><h2>${existing ? `Regla · ${escapeHtml(r.name)}` : 'Nueva regla de app'}</h2><button type="button" class="fin-btn fin-btn-icon" data-fin-modal-close>✕</button></div>
    <form id="fin-form-rule">
      <div class="fin-panel-body">
        <div class="fin-form-row">
          <div class="fin-form-group"><label class="fin-label">Banco / App</label><input type="text" name="name" class="fin-input" required value="${escapeHtml(r.name)}" /></div>
          <div class="fin-form-group"><label class="fin-label">Color</label><input type="color" name="color" class="fin-input" value="${escapeHtml(r.color || '#356E9E')}" style="height:38px;padding:3px;" /></div>
        </div>
        <div class="fin-form-group"><label class="fin-label">Patrones de paquete / nombre (coma)</label><input type="text" name="appPatterns" class="fin-input fin-mono" required value="${escapeHtml((r.appPatterns || []).join(', '))}" placeholder="bnb, bo.com.bnb" /></div>
        <div class="fin-form-group"><label class="fin-label">Keywords Débito</label><input type="text" name="debitKeywords" class="fin-input" value="${escapeHtml((r.debitKeywords || []).join(', '))}" /></div>
        <div class="fin-form-group"><label class="fin-label">Keywords Abono</label><input type="text" name="creditKeywords" class="fin-input" value="${escapeHtml((r.creditKeywords || []).join(', '))}" /></div>
        <div class="fin-form-group"><label class="fin-label">Regex Monto</label><input type="text" name="amountRegex" class="fin-input fin-mono" value="${escapeHtml(r.amountRegex || '')}" /></div>
        <div class="fin-form-group"><label class="fin-label">Regex Glosa</label><input type="text" name="glosaRegex" class="fin-input fin-mono" value="${escapeHtml(r.glosaRegex || '')}" /></div>
        <label class="fin-checkbox-row"><input type="checkbox" name="enabled" ${r.enabled !== false ? 'checked' : ''} />Regla activa</label>
      </div>
      <div class="fin-panel-foot">
        <button type="button" class="fin-btn fin-btn-ghost" data-fin-modal-close>Cancelar</button>
        <button type="submit" class="fin-btn fin-btn-primary">Guardar</button>
      </div>
    </form>`);
  document.getElementById('fin-form-rule').addEventListener('submit', (e) => {
    e.preventDefault(); e.stopPropagation();
    const fd = new FormData(e.target);
    try {
      store.saveBankRule({ id: r.id, name: fd.get('name'), color: fd.get('color'), appPatterns: fd.get('appPatterns'), debitKeywords: fd.get('debitKeywords'), creditKeywords: fd.get('creditKeywords'), atmKeywords: r.atmKeywords, amountRegex: fd.get('amountRegex'), glosaRegex: fd.get('glosaRegex'), enabled: fd.get('enabled') === 'on' });
      ctx.closeModal(); ctx.toast('Regla guardada.', 'success');
    } catch (err) { ctx.toast(err.message, 'error'); }
  });
}

export function openQuickCashModal(ctx, preferredAccountId = null) {
  const wallet = store.getCashWallet() || store.ensureCashWallet();
  const accId = preferredAccountId || wallet.id;
  const acc = store.getAccountById(accId) || wallet;
  const flatExp = flattenCategoryOptions(store.state.categories, { types: ['expense'] });

  ctx.openModal(`
    <div class="fin-panel-head"><div><h2>Gasto rápido en efectivo</h2><p class="fin-page-sub">Descuenta de ${escapeHtml(acc.name)}.</p></div><button type="button" class="fin-btn fin-btn-icon" data-fin-modal-close>✕</button></div>
    <form id="fin-form-cash">
      <div class="fin-panel-body">
        <div class="fin-form-row">
          <div class="fin-form-group"><label class="fin-label">Monto (${escapeHtml(acc.currency)})</label><input type="number" step="0.01" min="0.01" name="amount" class="fin-input fin-mono" required placeholder="35.00" autofocus /></div>
          <div class="fin-form-group"><label class="fin-label">Fecha</label><input type="datetime-local" name="date" class="fin-input" value="${toInputDateTime()}" /></div>
        </div>
        <div class="fin-form-group"><label class="fin-label">Cuenta</label><select name="accountId" class="fin-select">${store.state.accounts.map((a) => `<option value="${escapeHtml(a.id)}" ${a.id === accId ? 'selected' : ''}>${escapeHtml(a.name)} (${a.currency})</option>`).join('')}</select></div>
        <div class="fin-form-group"><label class="fin-label">Categoría</label><select name="categoryId" class="fin-select">${buildCategorySelectOptions(store.state.categories, { types: ['expense'], selectedId: flatExp.find((c) => c.id === 'exp_almuerzos')?.id || flatExp[0]?.id || '' })}</select></div>
        <div class="fin-form-group"><label class="fin-label">Descripción</label><input type="text" name="glosa" class="fin-input" required placeholder="Ej. Pasaje micro, almuerzo..." /></div>
      </div>
      <div class="fin-panel-foot">
        <button type="button" class="fin-btn fin-btn-ghost" data-fin-modal-close>Cancelar</button>
        <button type="submit" class="fin-btn fin-btn-primary">Registrar</button>
      </div>
    </form>`);
  document.getElementById('fin-form-cash').addEventListener('submit', (e) => {
    e.preventDefault(); e.stopPropagation();
    const fd = new FormData(e.target);
    try {
      store.addManualTransaction({ accountId: fd.get('accountId'), direction: 'debit', amount: Number(fd.get('amount')), date: fd.get('date'), glosa: fd.get('glosa'), categoryId: fd.get('categoryId') });
      ctx.closeModal(); ctx.toast('Gasto registrado.', 'success');
    } catch (err) { ctx.toast(err.message, 'error'); }
  });
}
