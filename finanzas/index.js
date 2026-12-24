/**
 * index.js — Punto de entrada del módulo Finanzas integrado en Bitácora.
 * Expone `window.BitacoraFinanzas = { mount, refreshChrome, getBadgeCount, syncGmail }`.
 */

import { escapeHtml, formatMoney } from './models.js';
import { store } from './store.js';
import {
  getAuthState,
  onAuthChange,
  pullFinanzasFromDrive,
  pushFinanzasToDrive,
  syncGmail as runGmailSync,
} from './google-sync.js';
import { renderInboxView } from './ui-inbox.js';
import {
  openHistorySyncModal,
  openQuickCashModal,
  renderAccountsView,
  renderAnalyticsView,
  renderLedgerView,
  renderQuarantineView,
  renderSettingsView,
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
    drw.addEventListener('click', (e) => {
      if (e.target === drw) {
        drw.classList.add('fin-hidden');
        drw.setAttribute('aria-hidden', 'true');
      }
    });
    document.body.appendChild(drw);
  }
  if (!document.getElementById('fin-modal-backdrop')) {
    const mod = document.createElement('div');
    mod.id = 'fin-modal-backdrop';
    mod.className = 'fin-backdrop fin-modal-backdrop fin-hidden';
    mod.setAttribute('aria-hidden', 'true');
    mod.innerHTML = '<div id="fin-modal-panel" class="fin-modal" role="dialog" aria-modal="true"></div>';
    mod.addEventListener('click', (e) => {
      if (e.target === mod) ctx.closeModal();
    });
    document.body.appendChild(mod);
  }
  if (!document.getElementById('fin-tooltip')) {
    const tip = document.createElement('div');
    tip.id = 'fin-tooltip';
    tip.className = 'fin-tooltip fin-hidden';
    tip.setAttribute('role', 'tooltip');
    document.body.appendChild(tip);
  }
  if (!document.getElementById('fin-toast-container')) {
    const tc = document.createElement('div');
    tc.id = 'fin-toast-container';
    tc.className = 'fin-toast-container';
    tc.setAttribute('aria-live', 'polite');
    document.body.appendChild(tc);
  }
}

const ctx = {
  subTab: 'inbox',
  inboxFilter: 'all',
  analyticsRange: 'month',
  analyticsAccount: 'all',
  analyticsTab: 'treemap',
  treemapRootId: null,
  selectedLeafCategoryId: null,
  ledgerSearch: '',
  ledgerKind: 'all',
  ledgerAccount: 'all',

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
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 180ms ease';
      setTimeout(() => el.remove(), 200);
    }, 3200);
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

  openHistorySyncModal() {
    openHistorySyncModal(ctx);
  },

  async triggerSync() {
    try {
      ctx.toast('Leyendo correos bancarios de Gmail…');
      const res = await runGmailSync({ interactive: true });
      if (res.skipped) return;
      ctx.toast(`Sincronizado: ${res.parsedCount} nuevos, ${res.quarantineCount} en cuarentena, ${res.duplicateCount} duplicados.`, 'success');
      if (mountEl && document.body.contains(mountEl)) renderAll();
    } catch (err) {
      ctx.toast(err.message || 'No se pudo sincronizar Gmail.', 'error');
    }
  },
};

function updateBitacoraDot() {
  const dot = document.getElementById('finanzasDot');
  const btn = document.getElementById('finanzasBtn');
  const count = store.getPendingTransactions().length + store.state.quarantine.length;
  if (dot) {
    dot.textContent = count > 0 ? '●' : '';
    dot.style.color = store.state.quarantine.length > 0 ? '#E5B05C' : 'var(--brass-300)';
  }
  if (btn) {
    btn.title = count > 0
      ? `Finanzas (${count} por revisar)`
      : 'Finanzas y lectura bancaria';
  }
}

function getAuthBadge() {
  const auth = getAuthState();
  if (auth.waiting) return { cls: 'warn', label: 'Autorizando Google…' };
  if (auth.tokenValid && auth.gmailGranted) return { cls: 'online', label: auth.email ? `Gmail · ${auth.email}` : 'Gmail conectado' };
  if (auth.tokenValid && !auth.gmailGranted) return { cls: 'warn', label: 'Autorizar Gmail' };
  if (auth.hadSession) return { cls: 'warn', label: 'Renovar sesión Google' };
  return { cls: '', label: 'Conectar Google' };
}

function renderAll() {
  updateBitacoraDot();
  if (!mountEl || !document.body.contains(mountEl)) return;
  ensureOverlays();

  const totalBOB = store.getTotalPatrimonioBOB();
  const inboxCount = store.getPendingTransactions().length;
  const quarCount = store.state.quarantine.length;
  const authBadge = getAuthBadge();
  const showDemo = Boolean(store.state.isDemo && !store.state.settings.demoBannerDismissed);

  mountEl.innerHTML = `
    <header class="fin-hero">
      <div class="fin-hero-left">
        <span class="fin-hero-eyebrow">Finanzas · Patrimonio Total</span>
        <div class="fin-hero-patrimonio">${escapeHtml(formatMoney(totalBOB, 'BOB'))}</div>
        <div class="fin-hero-meta">
          <span>${store.state.accounts.length} cuentas activas (TC ${store.state.settings.exchangeRate})</span>
        </div>
      </div>
      <div class="fin-hero-right">
        <button type="button" class="fin-status-pill" id="fin-hdr-sync" data-fin-auth="1" title="Sincronizar correos bancarios desde Gmail">
          <span class="fin-status-dot ${authBadge.cls}"></span>
          <span>${escapeHtml(authBadge.label)}</span>
        </button>
        <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" id="fin-hdr-history" data-fin-auth="1">Historial Gmail</button>
        <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" id="fin-hdr-gmail" data-fin-auth="1">Sincronizar</button>
        <button type="button" class="fin-btn fin-btn-primary fin-btn-sm" id="fin-hdr-cash">+ Efectivo</button>
      </div>
    </header>

    ${showDemo ? `
      <div class="fin-demo-banner">
        <div><strong>Datos de demostración cargados.</strong> Explora la bandeja, cuarentena, transferencias, pagos divididos, conciliación y gráficos.</div>
        <div class="fin-demo-actions">
          <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" id="fin-demo-blank">Empezar desde cero</button>
          <button type="button" class="fin-btn fin-btn-ghost fin-btn-sm" id="fin-demo-hide">Ocultar</button>
        </div>
      </div>` : ''}

    <nav class="fin-subnav" aria-label="Secciones de Finanzas">
      <button type="button" class="fin-subtab ${ctx.subTab === 'inbox' ? 'active' : ''}" data-fin-sub="inbox">Bandeja <span class="fin-badge ${inboxCount === 0 ? 'is-zero' : ''}">${inboxCount}</span></button>
      <button type="button" class="fin-subtab ${ctx.subTab === 'quarantine' ? 'active' : ''}" data-fin-sub="quarantine">Cuarentena <span class="fin-badge amber ${quarCount === 0 ? 'is-zero' : ''}">${quarCount}</span></button>
      <button type="button" class="fin-subtab ${ctx.subTab === 'accounts' ? 'active' : ''}" data-fin-sub="accounts">Cuentas</button>
      <button type="button" class="fin-subtab ${ctx.subTab === 'analytics' ? 'active' : ''}" data-fin-sub="analytics">Árbol y Análisis</button>
      <button type="button" class="fin-subtab ${ctx.subTab === 'ledger' ? 'active' : ''}" data-fin-sub="ledger">Movimientos</button>
      <button type="button" class="fin-subtab ${ctx.subTab === 'settings' ? 'active' : ''}" data-fin-sub="settings">Ajustes</button>
    </nav>

    <div id="fin-view-body"></div>
  `;

  mountEl.querySelector('#fin-hdr-sync')?.addEventListener('click', () => ctx.triggerSync());
  mountEl.querySelector('#fin-hdr-history')?.addEventListener('click', () => ctx.openHistorySyncModal());
  mountEl.querySelector('#fin-hdr-gmail')?.addEventListener('click', () => ctx.triggerSync());
  mountEl.querySelector('#fin-hdr-cash')?.addEventListener('click', () => ctx.openQuickCashModal());
  mountEl.querySelector('#fin-demo-blank')?.addEventListener('click', () => {
    if (confirm('¿Borrar los datos demo de Finanzas y empezar desde cero?')) {
      store.resetToBlank();
      ctx.toast('Finanzas listo para empezar desde cero.', 'success');
    }
  });
  mountEl.querySelector('#fin-demo-hide')?.addEventListener('click', () => {
    store.updateSettings({ demoBannerDismissed: true }, { silentRemote: true });
  });
  mountEl.querySelectorAll('[data-fin-sub]').forEach((b) => {
    b.addEventListener('click', () => ctx.switchSubTab(b.getAttribute('data-fin-sub')));
  });

  const body = mountEl.querySelector('#fin-view-body');
  if (ctx.subTab === 'inbox') renderInboxView(body, ctx);
  else if (ctx.subTab === 'quarantine') renderQuarantineView(body, ctx);
  else if (ctx.subTab === 'accounts') renderAccountsView(body, ctx);
  else if (ctx.subTab === 'analytics') renderAnalyticsView(body, ctx);
  else if (ctx.subTab === 'ledger') renderLedgerView(body, ctx);
  else if (ctx.subTab === 'settings') renderSettingsView(body, ctx);
}

function scheduleDrivePush() {
  if (store.state.settings.autoSyncDrive === false) return;
  const auth = getAuthState();
  if (!auth.tokenValid) return;
  clearTimeout(drivePushTimer);
  drivePushTimer = setTimeout(() => {
    pushFinanzasToDrive({ interactive: false }).catch((err) => {
      console.warn('Auto-sync Finanzas Drive falló:', err);
    });
  }, 4500);
}

function initSubscriptions() {
  if (subscribed) return;
  subscribed = true;

  store.subscribe(() => renderAll());
  store.onMutation(() => scheduleDrivePush());

  onAuthChange((auth) => {
    updateBitacoraDot();
    if (mountEl && document.body.contains(mountEl)) {
      const pill = mountEl.querySelector('#fin-hdr-sync');
      if (pill) {
        const badge = getAuthBadge();
        pill.innerHTML = `<span class="fin-status-dot ${badge.cls}"></span><span>${escapeHtml(badge.label)}</span>`;
      }
      if (ctx.subTab === 'settings') renderAll();
    }
    if (auth.tokenValid && auth.gmailGranted) {
      // Sincronización silenciosa no bloqueante al renovar acceso
      pullFinanzasFromDrive({ onlyIfNewer: true, interactive: false }).catch(() => {});
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const mod = document.getElementById('fin-modal-backdrop');
    const drw = document.getElementById('fin-drawer-backdrop');
    if (mod && !mod.classList.contains('fin-hidden')) ctx.closeModal();
    else if (drw && !drw.classList.contains('fin-hidden')) {
      drw.classList.add('fin-hidden');
      drw.setAttribute('aria-hidden', 'true');
    }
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
  renderAll();
}

function refreshChrome() {
  updateBitacoraDot();
  if (mountEl && document.body.contains(mountEl)) {
    const pill = mountEl.querySelector('#fin-hdr-sync');
    if (pill) {
      const badge = getAuthBadge();
      pill.innerHTML = `<span class="fin-status-dot ${badge.cls}"></span><span>${escapeHtml(badge.label)}</span>`;
    }
  }
}

window.BitacoraFinanzas = {
  mount,
  refreshChrome,
  getBadgeCount: () => store.getPendingTransactions().length + store.state.quarantine.length,
  syncGmail: () => ctx.triggerSync(),
};

initSubscriptions();
updateBitacoraDot();

// Si el usuario abrió Finanzas antes de que el módulo terminara de cargar
const existingMount = document.getElementById('finanzasMount');
if (existingMount) mount(existingMount);
