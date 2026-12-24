/**
 * ui-inbox.js — Bandeja de Clasificación Inbox Zero y Drawer de 3 acciones (Bitácora · Finanzas).
 */

import { escapeHtml, flattenCategoryOptions, formatDateTime, formatMoney, generateId, round2 } from './models.js';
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

export function renderInboxView(container, ctx) {
  const pending = store.getPendingTransactions();
  const quarantineCount = store.state.quarantine.length;
  const activeFilter = ctx.inboxFilter || 'all';
  const filtered = pending.filter((tx) => {
    if (activeFilter === 'debit') return tx.direction === 'debit';
    if (activeFilter === 'credit') return tx.direction === 'credit';
    if (activeFilter === 'atm') return tx.isAtmWithdrawal;
    return true;
  });

  const rate = store.state.settings.exchangeRate || 6.96;
  const pendingDebitSum = pending.filter((t) => t.direction === 'debit').reduce((a, t) => a + (t.currency === 'USD' ? t.amount * rate : t.amount), 0);
  const pendingCreditSum = pending.filter((t) => t.direction === 'credit').reduce((a, t) => a + (t.currency === 'USD' ? t.amount * rate : t.amount), 0);

  const cardsHtml = filtered.length
    ? filtered.map((tx) => {
        const acc = store.getAccountById(tx.accountId);
        const isDebit = tx.direction === 'debit';
        const matches = store.findTransferMatches(tx.id);
        const iconClass = tx.isAtmWithdrawal ? 'atm' : isDebit ? 'debit' : 'credit';
        const iconSvg = tx.isAtmWithdrawal
          ? '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/></svg>'
          : isDebit
          ? '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7"/><path d="M7 7h10v10"/></svg>'
          : '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 7 7 17"/><path d="M17 17H7V7"/></svg>';

        const chips = [`<span class="fin-chip fin-chip-neutral"><span class="fin-dot" style="background:${escapeHtml(acc ? acc.color : '#888')}"></span>${escapeHtml(acc ? acc.name : tx.bankName)}</span>`];
        if (tx.isAtmWithdrawal) chips.push('<span class="fin-chip fin-chip-cash">Cajero → Efectivo</span>');
        if (matches.length > 0) chips.push(`<span class="fin-chip fin-chip-transfer">Posible transferencia (${matches.length})</span>`);
        if (tx.isForwarded) chips.push('<span class="fin-chip fin-chip-neutral">Reenviado</span>');

        return `
          <button type="button" class="fin-inbox-card" data-fin-open-tx="${escapeHtml(tx.id)}">
            <div class="fin-inbox-left">
              <div class="fin-dir-icon ${iconClass}" aria-hidden="true">${iconSvg}</div>
              <div class="fin-inbox-info">
                <div class="fin-inbox-title">${escapeHtml(tx.glosa || 'Movimiento bancario')}</div>
                <div class="fin-inbox-meta">${chips.join('')}<span>${escapeHtml(formatDateTime(tx.date))}</span></div>
              </div>
            </div>
            <div class="fin-inbox-right">
              <div class="fin-inbox-amount fin-mono ${isDebit ? 'fin-text-expense' : 'fin-text-income'}">${escapeHtml(formatMoney(isDebit ? -tx.amount : tx.amount, tx.currency, { signed: true }))}</div>
              <div class="fin-inbox-cta">Clasificar →</div>
            </div>
          </button>`;
      }).join('')
    : `<div class="fin-empty">
        <h3>${pending.length === 0 ? 'Bandeja al día (Inbox Zero)' : 'Sin movimientos en este filtro'}</h3>
        <p>${pending.length === 0 ? 'No tienes correos bancarios pendientes. Sincroniza Gmail o anota un gasto rápido en efectivo.' : 'Cambia el filtro para ver los demás movimientos pendientes.'}</p>
        ${quarantineCount > 0 ? `<button type="button" class="fin-btn fin-btn-amber fin-btn-sm" data-fin-goto="quarantine">Revisar ${quarantineCount} en Cuarentena</button>` : `<button type="button" class="fin-btn fin-btn-primary fin-btn-sm" data-fin-goto="analytics">Ver Árbol y Sankey</button>`}
      </div>`;

  container.innerHTML = `
    <div class="fin-page-head">
      <div>
        <h2>Bandeja de Clasificación</h2>
        <p class="fin-page-sub">Asigna cada correo a tu árbol, enlaza transferencias internas o divide pagos mixtos.</p>
      </div>
    </div>

    <div class="fin-stats-grid">
      <div class="fin-stat-card">
        <div class="fin-stat-label">Pendientes</div>
        <div class="fin-stat-value fin-mono">${pending.length}</div>
        <div class="fin-stat-meta">${pending.length === 0 ? 'Limpia' : 'Por clasificar'}</div>
      </div>
      <div class="fin-stat-card">
        <div class="fin-stat-label">Cuarentena</div>
        <div class="fin-stat-value fin-mono ${quarantineCount > 0 ? 'fin-text-amber' : ''}">${quarantineCount}</div>
        <div class="fin-stat-meta">${quarantineCount > 0 ? 'Por revisar' : 'Sin alertas'}</div>
      </div>
      <div class="fin-stat-card">
        <div class="fin-stat-label">Salidas pend.</div>
        <div class="fin-stat-value fin-mono fin-text-expense">${escapeHtml(formatMoney(pendingDebitSum, 'BOB'))}</div>
        <div class="fin-stat-meta">Estimado en Bs</div>
      </div>
      <div class="fin-stat-card">
        <div class="fin-stat-label">Entradas pend.</div>
        <div class="fin-stat-value fin-mono fin-text-income">${escapeHtml(formatMoney(pendingCreditSum, 'BOB'))}</div>
        <div class="fin-stat-meta">Estimado en Bs</div>
      </div>
    </div>

    <div class="fin-filter-bar">
      <div class="fin-pill-group">
        <button type="button" class="fin-pill-btn ${activeFilter === 'all' ? 'active' : ''}" data-fin-inbox-filter="all">Todos (${pending.length})</button>
        <button type="button" class="fin-pill-btn ${activeFilter === 'debit' ? 'active' : ''}" data-fin-inbox-filter="debit">Salidas (${pending.filter((t) => t.direction === 'debit').length})</button>
        <button type="button" class="fin-pill-btn ${activeFilter === 'credit' ? 'active' : ''}" data-fin-inbox-filter="credit">Entradas (${pending.filter((t) => t.direction === 'credit').length})</button>
        <button type="button" class="fin-pill-btn ${activeFilter === 'atm' ? 'active' : ''}" data-fin-inbox-filter="atm">ATM (${pending.filter((t) => t.isAtmWithdrawal).length})</button>
      </div>
    </div>

    <div class="fin-inbox-list">${cardsHtml}</div>
  `;

  container.querySelectorAll('[data-fin-inbox-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ctx.inboxFilter = btn.getAttribute('data-fin-inbox-filter');
      renderInboxView(container, ctx);
    });
  });
  container.querySelectorAll('[data-fin-open-tx]').forEach((card) => {
    card.addEventListener('click', () => openClassificationDrawer(card.getAttribute('data-fin-open-tx'), ctx));
  });
  container.querySelectorAll('[data-fin-goto]').forEach((btn) => {
    btn.addEventListener('click', () => ctx.switchSubTab(btn.getAttribute('data-fin-goto')));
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
          <div style="font-size:12px;font-weight:600;color:var(--fin-transfer);">Correo coincidente detectado (±3 días)</div>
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
            <div style="font-size:12.5px;">No enlazar; mover hacia otra cuenta o Billetera de Efectivo</div>
          </label>
        </div>` : '';

      const targetHtml = (matches.length === 0 || transferMode === 'account') ? `
        <div class="fin-form-group">
          <label class="fin-label" for="fin-drw-target">${isDebit ? 'Cuenta destino' : 'Cuenta origen'}</label>
          <select id="fin-drw-target" class="fin-select">
            ${otherAccounts.map((a) => `<option value="${escapeHtml(a.id)}" ${a.id === selectedTargetAccId ? 'selected' : ''}>${escapeHtml(a.name)}${a.type === 'cash' ? ' (Efectivo)' : ` (${a.currency})`}</option>`).join('')}
          </select>
          ${tx.isAtmWithdrawal ? '<p class="fin-hint">Retiro de cajero detectado: enviarlo a Efectivo conserva tu Patrimonio Total.</p>' : ''}
        </div>` : '';

      bodyHtml = `<p class="fin-hint" style="margin-bottom:10px;">Mueve saldo entre tus cuentas sin inflar gastos ni ingresos.</p>${matchHtml}${targetHtml}
        <div class="fin-form-group">
          <label class="fin-label" for="fin-drw-note">Nota (opcional)</label>
          <input type="text" id="fin-drw-note" class="fin-input" value="${escapeHtml(noteDraft)}" placeholder="Ej. Traspaso a BNB" />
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
          <input type="text" id="fin-drw-note" class="fin-input" value="${escapeHtml(noteDraft)}" placeholder="Ej. Compra Hipermaxi" />
        </div>`;
    }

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
            ${tx.isForwarded ? '<span class="fin-chip fin-chip-neutral">Reenviado</span>' : ''}
          </div>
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
          ctx.toast('Movimiento clasificado en tu árbol.', 'success');
        } else if (activeMode === 'transfer') {
          const res = store.classifyTransfer(tx.id, { targetAccountId: selectedTargetAccId, linkedTxId: transferMode === 'pair' && selectedMatchId ? selectedMatchId : null, note: noteDraft });
          ctx.toast(res.linkedExisting ? 'Transferencia interna enlazada (sin doble conteo).' : 'Transferencia registrada.', 'success');
        } else {
          store.classifySplit(tx.id, splitRows, noteDraft);
          ctx.toast(`Pago dividido en ${splitRows.length} sub-items exactos.`, 'success');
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
