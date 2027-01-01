/**
 * index.js — Punto de entrada del módulo Finanzas (Extractos bancarios PDF/CSV + Drive backup).
 * Expone `window.BitacoraFinanzas = { mount, refreshChrome, getBadgeCount, openUploadModal, receiveQuickCodes }`.
 */

import { buildQuickCodesSyncUri, decodeQuickCodesPayload, launchAndroidCodesUri } from './android-codes.js';
import { onAuthChange, pullFinanzasFromDrive, pushFinanzasToDrive } from './drive-sync.js';
import { escapeHtml, formatMoney } from './models.js';
import { store } from './store.js';
import { renderInboxView } from './ui-inbox.js';
import {
  openQuickCashModal,
  openStatementUploadModal,
  renderAccountsView,
  renderAnalyticsView,
  renderLedgerView,
  renderSettingsView,
  renderStatementsView,
} from './ui-views.js';

let mountEl = null;
let drivePushTimer = null;
let subscribed = false;

function ensureOverlays() {
  if (!document.getElementById('fin-drawer-backdrop')) {
    const drw = document.createElement('div');
    drw.id = 'fin-drawer-backdrop';
    drw.className = 'fin-backdrop fin-hidden';
    drw.setAttribute('aria-hidden', 'true');
    drw.innerHTML = '<aside id="fin-drawer-panel" class="fin-drawer" role="dialog" aria-modal="true"></aside>';
    drw.addEventListener('click', (e) => { if (e.target === drw) { drw.classList.add('fin-hidden'); drw.setAttribute('aria-hidden', 'true'); } });
    document.body.appendChild(drw);
  }
  if (!document.getElementById('fin-modal-backdrop')) {
    const mod = document.createElement('div');
    mod.id = 'fin-modal-backdrop';
    mod.className = 'fin-backdrop fin-modal-backdrop fin-hidden';
    mod.setAttribute('aria-hidden', 'true');
    mod.innerHTML = '<div id="fin-modal-panel" class="fin-modal" role="dialog" aria-modal="true"></div>';
    mod.addEventListener('click', (e) => { if (e.target === mod) ctx.closeModal(); });
    document.body.appendChild(mod);
  }
  if (!document.getElementById('fin-tooltip')) {
    const tip = document.createElement('div');
    tip.id = 'fin-tooltip'; tip.className = 'fin-tooltip fin-hidden'; tip.setAttribute('role', 'tooltip');
    document.body.appendChild(tip);
  }
  if (!document.getElementById('fin-toast-container')) {
    const tc = document.createElement('div');
    tc.id = 'fin-toast-container'; tc.className = 'fin-toast-container'; tc.setAttribute('aria-live', 'polite');
    document.body.appendChild(tc);
  }
}

const ctx = {
  subTab: 'inbox',
  inboxFilter: 'all',
  selectedAccountId: 'active',
  analyticsRange: 'month',
  analyticsAccount: 'all',
  analyticsTab: 'treemap',
  treemapRootId: null,
  selectedLeafCategoryId: null,
  ledgerSearch: '',
  ledgerKind: 'all',
  ledgerAccount: 'active',

  switchSubTab(tab) {
    ctx.subTab = tab;
    renderAll();
  },

  toast(message, kind = 'default') {
    ensureOverlays();
    const host = document.getElementById('fin-toast-container');
    if (!host) return;
    const el = document.createElement('div');
    el.className = `fin-toast ${kind}`;
    el.textContent = message;
    host.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity 180ms ease'; setTimeout(() => el.remove(), 200); }, 3400);
  },

  openModal(html) {
    ensureOverlays();
    const backdrop = document.getElementById('fin-modal-backdrop');
    const panel = document.getElementById('fin-modal-panel');
    if (!backdrop || !panel) return;
    panel.innerHTML = html;
    backdrop.classList.remove('fin-hidden');
    backdrop.setAttribute('aria-hidden', 'false');
    panel.querySelectorAll('[data-fin-modal-close]').forEach((b) => b.addEventListener('click', () => ctx.closeModal()));
  },

  closeModal() {
    const backdrop = document.getElementById('fin-modal-backdrop');
    if (!backdrop) return;
    backdrop.classList.add('fin-hidden');
    backdrop.setAttribute('aria-hidden', 'true');
  },

  openQuickCashModal(preferredAccountId = null) {
    openQuickCashModal(ctx, preferredAccountId);
  },

  openStatementUploadModal(initialFiles = null) {
    openStatementUploadModal(ctx, initialFiles);
  },

  pullQuickCodes() {
    launchAndroidCodesUri(buildQuickCodesSyncUri(store.state.quickCodeAckIds || []));
  },
};

function getBadgeCount() {
  return store.getPendingTransactions().length;
}

function updateBitacoraDot() {
  const dot = document.getElementById('finanzasDot');
  const btn = document.getElementById('finanzasBtn');
  const pending = getBadgeCount();
  const hasWarnings = store.getAllContinuityWarnings().length > 0
    || store.state.statements.some((s) => !s.mathVerified);
  if (dot) {
    dot.textContent = (pending > 0 || hasWarnings) ? '●' : '';
    dot.style.color = hasWarnings ? '#E5B05C' : 'var(--brass-300)';
  }
  if (btn) {
    btn.title = pending > 0
      ? `Finanzas (${pending} por clasificar)`
      : 'Finanzas y extractos bancarios';
  }
}

function renderAll() {
  updateBitacoraDot();
  if (!mountEl || !document.body.contains(mountEl)) return;
  ensureOverlays();

  const totalBOB = store.getTotalPatrimonioBOB();
  const activeCount = store.getActiveAccounts().length;
  const inboxBadge = store.getPendingTransactions().length;
  const stmtCount = store.state.statements.length;
  const unmatchedCodes = (store.state.quickCodes || []).filter((q) => !q.matchedTxId).length;
  const hasStmtAlert = store.getAllContinuityWarnings().length > 0
    || store.state.statements.some((s) => !s.mathVerified);

  mountEl.innerHTML = `
    <header class="fin-hero">
      <div class="fin-hero-left">
        <span class="fin-hero-eyebrow">Finanzas · Patrimonio calculado</span>
        <div class="fin-hero-patrimonio">${escapeHtml(formatMoney(totalBOB, 'BOB'))}</div>
        <div class="fin-hero-meta">
          <span>${activeCount === 0
            ? 'Sube tus extractos PDF o CSV para calcular el saldo exacto'
            : `${activeCount} cuenta${activeCount === 1 ? '' : 's'} activa${activeCount === 1 ? '' : 's'} · ${stmtCount} extracto${stmtCount === 1 ? '' : 's'} (TC ${store.state.settings.exchangeRate})`}</span>
        </div>
      </div>
      <div class="fin-hero-right">
        <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" id="fin-hdr-codes" data-fin-auth="1" title="Traer códigos rápidos de 2–3 letras desde Android">🏷️ Códigos${unmatchedCodes > 0 ? ` (${unmatchedCodes})` : ''}</button>
        <button type="button" class="fin-btn fin-btn-primary fin-btn-sm" id="fin-hdr-upload">📄 Subir extractos</button>
        <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" id="fin-hdr-cash">+ Efectivo</button>
      </div>
    </header>

    <nav class="fin-subnav" aria-label="Secciones de Finanzas">
      <button type="button" class="fin-subtab ${ctx.subTab === 'inbox' ? 'active' : ''}" data-fin-sub="inbox">Bandeja <span class="fin-badge ${inboxBadge === 0 ? 'is-zero' : ''}">${inboxBadge}</span></button>
      <button type="button" class="fin-subtab ${ctx.subTab === 'statements' ? 'active' : ''}" data-fin-sub="statements">Extractos <span class="fin-badge ${hasStmtAlert ? 'amber' : ''} ${stmtCount === 0 ? 'is-zero' : ''}">${stmtCount}</span></button>
      <button type="button" class="fin-subtab ${ctx.subTab === 'accounts' ? 'active' : ''}" data-fin-sub="accounts">Cuentas</button>
      <button type="button" class="fin-subtab ${ctx.subTab === 'analytics' ? 'active' : ''}" data-fin-sub="analytics">Árbol y Análisis</button>
      <button type="button" class="fin-subtab ${ctx.subTab === 'ledger' ? 'active' : ''}" data-fin-sub="ledger">Movimientos</button>
      <button type="button" class="fin-subtab ${ctx.subTab === 'settings' ? 'active' : ''}" data-fin-sub="settings">Ajustes</button>
    </nav>

    <div id="fin-view-body"></div>
  `;

  mountEl.querySelector('#fin-hdr-codes')?.addEventListener('click', () => ctx.pullQuickCodes());
  mountEl.querySelector('#fin-hdr-upload')?.addEventListener('click', () => ctx.openStatementUploadModal());
  mountEl.querySelector('#fin-hdr-cash')?.addEventListener('click', () => ctx.openQuickCashModal());
  mountEl.querySelectorAll('[data-fin-sub]').forEach((b) => b.addEventListener('click', () => ctx.switchSubTab(b.getAttribute('data-fin-sub'))));

  const body = mountEl.querySelector('#fin-view-body');
  if (ctx.subTab === 'inbox') renderInboxView(body, ctx);
  else if (ctx.subTab === 'statements') renderStatementsView(body, ctx);
  else if (ctx.subTab === 'accounts') renderAccountsView(body, ctx);
  else if (ctx.subTab === 'analytics') renderAnalyticsView(body, ctx);
  else if (ctx.subTab === 'ledger') renderLedgerView(body, ctx);
  else if (ctx.subTab === 'settings') renderSettingsView(body, ctx);
}

function receiveQuickCodes(encodedBase64Url) {
  try {
    const decoded = decodeQuickCodesPayload(encodedBase64Url);
    const res = store.receiveQuickCodes(decoded);
    ctx.subTab = res.matchedCount > 0 ? 'inbox' : ctx.subTab;
    if (res.addedCount === 0 && res.duplicateCount === 0) {
      ctx.toast('No hay códigos rápidos nuevos en Android.');
    } else if (res.matchedCount > 0) {
      ctx.toast(`${res.addedCount} código(s) recibido(s) · ${res.matchedCount} pago(s) clasificado(s) por hora.`, 'success');
    } else {
      ctx.toast(`${res.addedCount} código(s) guardado(s). Se enlazarán al subir tu extracto PDF/CSV.`, 'success');
    }
    if (res.remainingOnPhone > 0) {
      ctx.toast(`Quedan ${res.remainingOnPhone} código(s) en Android. Pulsa 🏷️ Códigos otra vez.`);
    }
    renderAll();
    return res;
  } catch (err) {
    ctx.toast(`No se pudieron leer los códigos de Android: ${err.message}`, 'error');
    return null;
  }
}

function scheduleDrivePush() {
  if (store.state.settings.autoSyncDrive === false || store.state.isDemo) return;
  clearTimeout(drivePushTimer);
  drivePushTimer = setTimeout(() => {
    pushFinanzasToDrive({ interactive: false }).catch((err) => console.warn('Auto-sync Drive Finanzas falló:', err));
  }, 4500);
}

function initSubscriptions() {
  if (subscribed) return;
  subscribed = true;

  store.subscribe(() => renderAll());
  store.onMutation(() => scheduleDrivePush());
  onAuthChange((auth) => {
    if (auth.tokenValid) {
      pullFinanzasFromDrive({ onlyIfNewer: true, interactive: false }).catch(() => {});
    }
    if (ctx.subTab === 'settings') renderAll();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const mod = document.getElementById('fin-modal-backdrop');
    const drw = document.getElementById('fin-drawer-backdrop');
    if (mod && !mod.classList.contains('fin-hidden')) ctx.closeModal();
    else if (drw && !drw.classList.contains('fin-hidden')) { drw.classList.add('fin-hidden'); drw.setAttribute('aria-hidden', 'true'); }
  });

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    if (ctx.subTab !== 'analytics' || !mountEl || !document.body.contains(mountEl)) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => renderAll(), 150);
  });
}

function mount(el) {
  initSubscriptions();
  mountEl = el || document.getElementById('finanzasMount');
  if (window.__pendingFinCodesPayload) {
    const pending = window.__pendingFinCodesPayload;
    delete window.__pendingFinCodesPayload;
    receiveQuickCodes(pending);
    return;
  }
  renderAll();
}

window.BitacoraFinanzas = {
  mount,
  refreshChrome: updateBitacoraDot,
  getBadgeCount,
  openUploadModal: (files = null) => ctx.openStatementUploadModal(files),
  receiveQuickCodes,
};
