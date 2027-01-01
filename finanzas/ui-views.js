/**
 * ui-views.js — Vistas de Finanzas:
 *   - Modal de subida y auditoría matemática de extractos (PDF / CSV)
 *   - Extractos (listado cronológico por cuenta, alertas de brechas, eliminación)
 *   - Cuentas (con interruptor Incluir en análisis y conciliación)
 *   - Árbol y Análisis (Treemap zoomable, Sankey, Editor de árbol infinito)
 *   - Movimientos (libro mayor filtrable)
 *   - Ajustes (Google Drive backup aislado, tipo de cambio USD, JSON, limpieza)
 */

import { APK_URL, buildQuickCodesSetupUri, buildQuickCodesSyncUri, launchAndroidCodesUri } from './android-codes.js';
import { renderSankey, renderTreemap } from './charts.js';
import { getAuthState, pullFinanzasFromDrive, pushFinanzasToDrive, requestBitacoraDriveAuth } from './drive-sync.js';
import {
  buildCategoryTree,
  escapeHtml,
  flattenCategoryOptions,
  formatDateTime,
  formatMoney,
  getBranchCodePrefix,
  getCategoryAncestors,
  getCategoryById,
  getCategoryPath,
  getFullCategoryCode,
  normalizeCategoryCode,
  round2,
  toBOB,
  toInputDateTime,
} from './models.js';
import { parseBankStatement } from './parser.js';
import { readStatementFile } from './pdf-reader.js';
import { store } from './store.js';
import { buildCategorySelectOptions, openClassificationDrawer } from './ui-inbox.js';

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

/* ============================================================================
   Modal de Subida y Auditoría Matemática de Extractos (PDF / CSV)
   ============================================================================ */

export function openStatementUploadModal(ctx, initialFiles = null) {
  const entries = [];
  let parsing = false;
  let globalError = '';

  const renderModal = () => {
    const selectedCount = entries.filter((e) => e.ok && e.selected).length;
    const listHtml = entries.map((item, idx) => {
      if (!item.ok) {
        return `
          <div class="fin-preview-card is-error">
            <div class="fin-preview-top">
              <strong>${escapeHtml(item.fileName)}</strong>
              <span class="fin-math-badge warn">Error de lectura</span>
            </div>
            <p class="fin-error" style="margin:6px 0 0;">${escapeHtml(item.error)}</p>
          </div>`;
      }
      const p = item.parsed;
      const pv = item.preview;
      const m = pv.mathAudit;
      const bankAccounts = store.state.accounts.filter((a) => a.type === 'bank' && a.currency === p.currency);
      const accountOptions = [
        `<option value="__auto__" ${item.targetAccountId === '__auto__' ? 'selected' : ''}>${pv.matchedAccount ? `Usar cuenta detectada: ${escapeHtml(pv.matchedAccount.name)}` : `Crear nueva cuenta: ${escapeHtml(pv.suggestedAccountName)}`}</option>`,
        ...bankAccounts
          .filter((a) => !pv.matchedAccount || a.id !== pv.matchedAccount.id)
          .map((a) => `<option value="${escapeHtml(a.id)}" ${item.targetAccountId === a.id ? 'selected' : ''}>Anexar a: ${escapeHtml(a.name)}</option>`),
      ].join('');

      return `
        <div class="fin-preview-card ${m.verified ? 'is-ok' : 'is-warn'}">
          <div class="fin-preview-top">
            <label class="fin-checkbox-row" style="font-weight:600;font-size:13px;">
              <input type="checkbox" data-fin-pv-check="${idx}" ${item.selected ? 'checked' : ''} />
              <span>${escapeHtml(item.fileName)}</span>
            </label>
            <span class="fin-math-badge ${m.verified ? 'ok' : 'warn'}">
              ${m.verified ? '✓ Cuadra exacto' : `⚠ Dif. ${escapeHtml(formatMoney(m.discrepancy, p.currency, { signed: true }))}`}
            </span>
          </div>
          <div class="fin-preview-meta">
            <span class="fin-chip fin-chip-neutral"><span class="fin-dot" style="background:${escapeHtml(p.color)}"></span>${escapeHtml(p.bankName)}</span>
            ${p.accountNumber ? `<span class="fin-chip fin-chip-brass fin-mono">${escapeHtml(p.accountNumber)}</span>` : ''}
            <span class="fin-chip fin-chip-neutral">${escapeHtml(p.currency)}</span>
            ${p.periodLabel ? `<span class="fin-muted" style="font-size:11.5px;">${escapeHtml(p.periodLabel)}</span>` : ''}
          </div>
          <div class="fin-math-eq fin-mono" style="margin-top:8px;font-size:11.5px;">
            <span>Ini: <strong>${escapeHtml(formatMoney(m.openingBalance, p.currency))}</strong></span>
            <span>+</span>
            <span class="fin-text-income">${escapeHtml(formatMoney(m.totalCredits, p.currency))}</span>
            <span>−</span>
            <span class="fin-text-expense">${escapeHtml(formatMoney(m.totalDebits, p.currency))}</span>
            <span>=</span>
            <strong>${escapeHtml(formatMoney(m.calculatedClosingBalance, p.currency))}</strong>
          </div>
          <div class="fin-preview-counts">
            <span><strong>${pv.newCount}</strong> mov. nuevo${pv.newCount === 1 ? '' : 's'}</span>
            ${pv.autoClassifiedCount > 0 ? `<span class="fin-text-income">· ⚡ ${pv.autoClassifiedCount} auto-clasif. por clave</span>` : ''}
            ${pv.duplicateCount > 0 ? `<span class="fin-muted">· ${pv.duplicateCount} duplicado${pv.duplicateCount === 1 ? '' : 's'} omitido${pv.duplicateCount === 1 ? '' : 's'}</span>` : ''}
            ${m.verifiedRowsCount > 0 ? `<span class="fin-text-income">· ${m.verifiedRowsCount}/${pv.totalRows} saldos fila verificados</span>` : ''}
            ${m.rowMismatches?.length ? `<span class="fin-text-amber">· ${m.rowMismatches.length} fila(s) con diferencia</span>` : ''}
          </div>
          ${p.declaredLiveBalance !== null && Math.abs(round2(p.declaredLiveBalance - m.calculatedClosingBalance)) > 0.01
            ? `<div class="fin-muted" style="font-size:11px;margin-top:4px;">Nota: el saldo actual al momento de descarga fue ${escapeHtml(formatMoney(p.declaredLiveBalance, p.currency))} (posterior al cierre del extracto).</div>`
            : ''}
          <div class="fin-form-group" style="margin-top:8px;margin-bottom:0;">
            <label class="fin-label">Cuenta destino</label>
            <select class="fin-select" data-fin-pv-acc="${idx}">${accountOptions}</select>
          </div>
        </div>`;
    }).join('');

    ctx.openModal(`
      <div class="fin-panel-head">
        <div>
          <h2>Subir extractos bancarios</h2>
          <p class="fin-page-sub">Soporta Banco BCP (PDF), Banco Ganadero (PDF), otros bancos y CSV/TSV.</p>
        </div>
        <button type="button" class="fin-btn fin-btn-icon" data-fin-modal-close aria-label="Cerrar">✕</button>
      </div>
      <div class="fin-panel-body">
        <label class="fin-dropzone is-compact" id="fin-modal-dropzone" for="fin-modal-file-input">
          <input type="file" id="fin-modal-file-input" class="fin-hidden" multiple accept=".pdf,.csv,.tsv,.txt,application/pdf,text/csv" />
          <div class="fin-dropzone-title">${parsing ? 'Escaneando documentos…' : 'Elegir archivos PDF o CSV (puedes marcar varios)'}</div>
          <div class="fin-dropzone-sub">Procesamiento 100% local · Sin duplicados</div>
        </label>
        ${globalError ? `<div class="fin-error" style="margin-top:10px;">${escapeHtml(globalError)}</div>` : ''}
        ${entries.length > 0 ? `<div class="fin-preview-list">${listHtml}</div>` : ''}
      </div>
      <div class="fin-panel-foot">
        <button type="button" class="fin-btn fin-btn-ghost" data-fin-modal-close>Cancelar</button>
        <button type="button" class="fin-btn fin-btn-primary" id="fin-pv-confirm" ${parsing || selectedCount === 0 ? 'disabled' : ''}>
          Importar extractos (${selectedCount})
        </button>
      </div>
    `);

    const panel = document.getElementById('fin-modal-panel');
    bindDropzone(
      panel.querySelector('#fin-modal-dropzone'),
      panel.querySelector('#fin-modal-file-input'),
      (files) => handleFiles(files)
    );

    panel.querySelectorAll('[data-fin-pv-check]').forEach((cb) => {
      cb.addEventListener('change', (e) => {
        const idx = Number(cb.getAttribute('data-fin-pv-check'));
        if (entries[idx]) entries[idx].selected = e.target.checked;
        renderModal();
      });
    });

    panel.querySelectorAll('[data-fin-pv-acc]').forEach((sel) => {
      sel.addEventListener('change', (e) => {
        const idx = Number(sel.getAttribute('data-fin-pv-acc'));
        const item = entries[idx];
        if (!item || !item.ok) return;
        item.targetAccountId = e.target.value;
        item.preview = store.previewStatementImport(item.parsed, {
          targetAccountId: item.targetAccountId === '__auto__' ? null : item.targetAccountId,
        });
        renderModal();
      });
    });

    panel.querySelector('#fin-pv-confirm')?.addEventListener('click', () => {
      const toImport = entries
        .filter((e) => e.ok && e.selected)
        .sort((a, b) => (a.parsed.periodStart || '').localeCompare(b.parsed.periodStart || ''));
      if (!toImport.length) return;

      let totalNew = 0;
      let totalDup = 0;
      let totalAuto = 0;
      const touchedAccountIds = new Set();
      let lastBalance = null;
      let lastCurrency = 'BOB';

      try {
        for (const item of toImport) {
          const res = store.importStatement(item.parsed, {
            targetAccountId: item.targetAccountId === '__auto__' ? null : item.targetAccountId,
          });
          totalNew += res.importedCount;
          totalDup += res.duplicateCount;
          totalAuto += res.autoClassifiedCount || 0;
          touchedAccountIds.add(res.account.id);
          lastBalance = res.newBalance;
          lastCurrency = res.account.currency;
        }
        ctx.closeModal();
        if (touchedAccountIds.size === 1) ctx.selectedAccountId = Array.from(touchedAccountIds)[0];
        else ctx.selectedAccountId = 'active';
        ctx.inboxFilter = 'all';
        ctx.subTab = 'inbox';
        const balNote = touchedAccountIds.size === 1 && lastBalance !== null
          ? ` Saldo exacto: ${formatMoney(lastBalance, lastCurrency)}.`
          : '';
        const autoNote = totalAuto > 0 ? `, ${totalAuto} auto-clasificados por clave` : '';
        ctx.toast(`Importados ${toImport.length} extracto(s): ${totalNew} mov. nuevos${autoNote}${totalDup ? `, ${totalDup} duplicados omitidos` : ''}.${balNote}`, 'success');
      } catch (err) {
        globalError = err.message || 'No se pudo completar la importación.';
        renderModal();
      }
    });
  };

  const handleFiles = async (files) => {
    parsing = true;
    globalError = '';
    renderModal();

    for (const file of files) {
      try {
        const read = await readStatementFile(file);
        const parsed = parseBankStatement(read);
        if (!parsed.transactions.length) {
          entries.push({
            ok: false,
            fileName: file.name || 'extracto',
            error: 'No se encontraron movimientos legibles en este archivo. Verifica que sea un extracto con texto seleccionable (no escaneado como foto) o un CSV.',
          });
          continue;
        }
        const preview = store.previewStatementImport(parsed);
        entries.push({
          ok: true,
          selected: true,
          fileName: file.name || 'extracto',
          parsed,
          preview,
          targetAccountId: '__auto__',
        });
      } catch (err) {
        entries.push({
          ok: false,
          fileName: file.name || 'extracto',
          error: err.message || 'Error al leer el archivo.',
        });
      }
    }

    parsing = false;
    renderModal();
  };

  renderModal();
  if (initialFiles && initialFiles.length > 0) {
    handleFiles(initialFiles);
  }
}

/* ============================================================================
   Vista: Extractos importados y Auditoría de Continuidad
   ============================================================================ */

export function renderStatementsView(container, ctx) {
  const allStmts = store.getStatementsForAccount('all');
  const warnings = store.getAllContinuityWarnings();

  const warningsHtml = warnings.length ? warnings.map((w) => `
    <div class="fin-gap-alert">
      <div>
        <strong>Brecha en ${escapeHtml(w.account.name)}:</strong>
        <span>
          ${escapeHtml(w.fromStatement.periodLabel || w.fromStatement.fileName)} cerró en
          <strong class="fin-mono">${escapeHtml(formatMoney(w.expectedOpening, w.account.currency))}</strong>,
          pero ${escapeHtml(w.toStatement.periodLabel || w.toStatement.fileName)} abrió en
          <strong class="fin-mono">${escapeHtml(formatMoney(w.actualOpening, w.account.currency))}</strong>
          (dif. <strong class="fin-mono">${escapeHtml(formatMoney(w.difference, w.account.currency, { signed: true }))}</strong>).
          Probablemente falta un mes intermedio.
        </span>
      </div>
    </div>`).join('') : '';

  const groupedAccounts = store.state.accounts.filter((a) => allStmts.some((s) => s.accountId === a.id));
  const groupsHtml = groupedAccounts.length ? groupedAccounts.map((acc) => {
    const stmts = store.getStatementsForAccount(acc.id);
    const bal = store.getAccountBalance(acc.id);
    const cards = stmts.map((s) => `
      <article class="fin-stmt-card">
        <div class="fin-stmt-head">
          <div>
            <div class="fin-stmt-title">${escapeHtml(s.periodLabel || s.fileName)}</div>
            <div class="fin-muted" style="font-size:11.5px;">${escapeHtml(s.fileName)} · ${s.txCount} mov. (${s.importedCount} nuevos${s.duplicateCount ? `, ${s.duplicateCount} dup.` : ''})</div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span class="fin-math-badge ${s.mathVerified ? 'ok' : 'warn'}">${s.mathVerified ? '✓ Cuadra exacto' : `⚠ Dif. ${escapeHtml(formatMoney(s.discrepancy, s.currency, { signed: true }))}`}</span>
            <button type="button" class="fin-btn fin-btn-ghost fin-btn-sm fin-text-expense" data-fin-stmt-del="${escapeHtml(s.id)}">Eliminar</button>
          </div>
        </div>
        <div class="fin-math-eq fin-mono" style="margin-top:8px;font-size:11.5px;">
          <span>Ini: <strong>${escapeHtml(formatMoney(s.openingBalance, s.currency))}</strong></span>
          <span>+</span>
          <span class="fin-text-income">${escapeHtml(formatMoney(s.totalCredits, s.currency))}</span>
          <span>−</span>
          <span class="fin-text-expense">${escapeHtml(formatMoney(s.totalDebits, s.currency))}</span>
          <span>=</span>
          <strong>${escapeHtml(formatMoney(s.calculatedClosingBalance, s.currency))}</strong>
        </div>
      </article>`).join('');

    return `
      <section class="fin-card">
        <div class="fin-page-head" style="margin-bottom:10px;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="fin-account-swatch" style="width:32px;height:32px;font-size:11px;background:${escapeHtml(acc.color)}">${escapeHtml(acc.shortCode || 'CT')}</span>
            <div>
              <h3 style="margin:0;font-size:15px;">${escapeHtml(acc.name)}</h3>
              <div class="fin-muted" style="font-size:11.5px;">${acc.accountNumber ? `<span class="fin-mono">${escapeHtml(acc.accountNumber)}</span> · ` : ''}Saldo inicial anclado: <span class="fin-mono">${escapeHtml(formatMoney(acc.initialBalance, acc.currency))}</span></div>
            </div>
          </div>
          <div style="text-align:right;">
            <div class="fin-muted" style="font-size:10.5px;">Saldo actual</div>
            <strong class="fin-mono" style="font-size:16px;">${escapeHtml(formatMoney(bal, acc.currency))}</strong>
          </div>
        </div>
        <div class="fin-stmt-list">${cards}</div>
      </section>`;
  }).join('') : '';

  container.innerHTML = `
    <div class="fin-page-head">
      <div>
        <h2>Extractos importados</h2>
        <p class="fin-page-sub">Historial cronológico de archivos verificados y continuidad de saldos.</p>
      </div>
    </div>

    <label class="fin-dropzone is-compact" id="fin-stmt-dropzone" for="fin-stmt-input" style="margin-bottom:12px;">
      <input type="file" id="fin-stmt-input" class="fin-hidden" multiple accept=".pdf,.csv,.tsv,.txt,application/pdf,text/csv" />
      <div class="fin-dropzone-title">📄 Arrastra o selecciona nuevos extractos (PDF / CSV)</div>
      <div class="fin-dropzone-sub">BCP · Banco Ganadero · BNB · BMSC · BISA · Unión · Económico · BancoSol · FIE</div>
    </label>

    ${warningsHtml}
    ${groupsHtml || '<div class="fin-empty"><h3>Sin extractos cargados aún</h3><p>Sube tus extractos mensuales en PDF o CSV para auditar ingresos, egresos y saldo exacto.</p></div>'}
  `;

  bindDropzone(
    container.querySelector('#fin-stmt-dropzone'),
    container.querySelector('#fin-stmt-input'),
    (files) => ctx.openStatementUploadModal(files)
  );

  container.querySelectorAll('[data-fin-stmt-del]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-fin-stmt-del');
      if (confirm('¿Eliminar este extracto y los movimientos exclusivos de este archivo?')) {
        store.deleteStatement(id);
        ctx.toast('Extracto eliminado y saldo recalculado.');
      }
    });
  });
}

/* ============================================================================
   Vista: Cuentas y Efectivo
   ============================================================================ */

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
    const stmtCount = store.state.statements.filter((s) => s.accountId === acc.id).length;
    const continuity = acc.type === 'bank' ? store.getAccountStatementContinuity(acc.id) : { hasGaps: false };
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
          <div class="fin-account-meta">
            ${acc.currency === 'USD' ? `≈ ${escapeHtml(formatMoney(balBOB, 'BOB'))} · ` : ''}${count} mov.${!isCash ? ` · ${stmtCount} extracto${stmtCount === 1 ? '' : 's'}${continuity.hasGaps ? ' · ⚠ falta mes' : ''}` : ''}
            ${acc.lastReconciledAt ? ` · Conciliado ${escapeHtml(formatDateTime(acc.lastReconciledAt))}` : ''}
          </div>
        </div>
        <label class="fin-checkbox-row" style="font-size:12px;">
          <input type="checkbox" data-fin-toggle-acc="${escapeHtml(acc.id)}" ${included ? 'checked' : ''} />
          Incluir en análisis y Patrimonio Total
        </label>
        <div class="fin-account-actions">
          <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" data-fin-reconcile="${escapeHtml(acc.id)}">Conciliar Saldo</button>
          <button type="button" class="fin-btn fin-btn-ghost fin-btn-sm" data-fin-acc-inbox="${escapeHtml(acc.id)}">Ver mov. (${count})</button>
          ${isCash ? `<button type="button" class="fin-btn fin-btn-primary fin-btn-sm" data-fin-cash-acc="${escapeHtml(acc.id)}">- Gasto</button>` : ''}
        </div>
      </article>`;
  }).join('') : '<div class="fin-empty"><h3>Sin cuentas activas todavía</h3><p>Sube un extracto bancario en PDF o CSV para crear tu cuenta automáticamente, o agrégala de forma manual.</p><button type="button" class="fin-btn fin-btn-primary fin-btn-sm" data-fin-open-upload="1">📄 Subir extractos</button></div>';

  container.innerHTML = `
    <div class="fin-page-head">
      <div>
        <h2>Cuentas y Efectivo</h2>
        <p class="fin-page-sub">Marca qué cuentas entran en tus totales y gráficos. Las desmarcadas no se borran ni alteran tus números.</p>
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
  container.querySelector('[data-fin-open-upload]')?.addEventListener('click', () => ctx.openStatementUploadModal());
  container.querySelectorAll('[data-fin-toggle-acc]').forEach((cb) => cb.addEventListener('change', (e) => {
    store.toggleAccountAnalysis(cb.getAttribute('data-fin-toggle-acc'), e.target.checked);
    ctx.toast(e.target.checked ? 'Cuenta incluida en análisis.' : 'Cuenta excluida del análisis.');
  }));
  container.querySelectorAll('[data-fin-reconcile]').forEach((b) => b.addEventListener('click', () => openReconcileModal(b.getAttribute('data-fin-reconcile'), ctx)));
  container.querySelectorAll('[data-fin-cash-acc]').forEach((b) => b.addEventListener('click', () => ctx.openQuickCashModal(b.getAttribute('data-fin-cash-acc'))));
  container.querySelectorAll('[data-fin-acc-inbox]').forEach((b) => b.addEventListener('click', () => {
    ctx.selectedAccountId = b.getAttribute('data-fin-acc-inbox');
    ctx.inboxFilter = 'all';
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
          <div class="fin-form-group"><label class="fin-label">Nombre</label><input type="text" name="name" class="fin-input" required placeholder="Ej. BCP Principal" /></div>
          <div class="fin-form-group"><label class="fin-label">N° de cuenta (opcional)</label><input type="text" name="accountNumber" class="fin-input fin-mono" placeholder="201-00000000-3-00" /></div>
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

/* ============================================================================
   Vista: Árbol y Análisis (Treemap + Sankey + Editor)
   ============================================================================ */

export function renderAnalyticsView(container, ctx) {
  const range = ctx.analyticsRange || 'month';
  const accountId = ctx.analyticsAccount || 'all';
  const subTab = ctx.analyticsTab || 'treemap';
  const treemapRootId = ctx.treemapRootId || null;

  const activeAccounts = store.getActiveAccounts();
  const analytics = store.getFilteredAnalytics({ range, accountId });
  const allTimeAnalytics = range !== 'all' && analytics.entries.length === 0
    ? store.getFilteredAnalytics({ range: 'all', accountId })
    : null;
  const showAllRangeBanner = Boolean(allTimeAnalytics && allTimeAnalytics.entries.length > 0);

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
    const configuredRules = store.state.categories
      .filter((c) => c.type !== 'system')
      .map((c) => ({
        cat: c,
        full: getFullCategoryCode(store.state.categories, c.id),
        keywords: Array.isArray(c.keywords) ? c.keywords : [],
        path: getCategoryPath(store.state.categories, c.id),
      }))
      .filter((x) => x.full || x.keywords.length > 0);
    const pendingMatches = store.countPendingCodeMatches('all');

    const renderBranch = (nodes) => !nodes.length ? '' : `<ul class="fin-tree-list">${nodes.map((n) => {
      const isRoot = !n.parentId;
      const ownCode = normalizeCategoryCode(n.code, 3);
      const prefix = isRoot ? '' : getBranchCodePrefix(store.state.categories, n.id);
      const fullCode = getFullCategoryCode(store.state.categories, n.id);
      const maxLen = isRoot ? (n.children.length > 0 ? 1 : 3) : (prefix ? 2 : 3);
      const keywords = Array.isArray(n.keywords) ? n.keywords : [];
      const kwHtml = keywords.length
        ? `<span class="fin-kw-list">${keywords.slice(0, 4).map((kw) => `<span class="fin-kw-chip">${escapeHtml(kw)}</span>`).join('')}${keywords.length > 4 ? `<span class="fin-kw-chip">+${keywords.length - 4}</span>` : ''}</span>`
        : '';
      const codeEditorHtml = isRoot
        ? `<span class="fin-code-editor is-root" title="1ª letra de la rama principal (ej. A para Alimentación)">
            <input type="text" class="fin-code-input is-root fin-mono" data-fin-code-input="${escapeHtml(n.id)}" value="${escapeHtml(ownCode)}" maxlength="${maxLen}" placeholder="1ª" aria-label="Letra de rama para ${escapeHtml(n.name)}" />
          </span>`
        : `<span class="fin-code-editor is-child" title="Clave automática: ${prefix ? `1ª letra (${prefix}) + 1–2 letras del ítem` : 'Configura la 1ª letra en la rama principal o escribe 2–3 letras'}">
            ${prefix ? `<span class="fin-code-prefix fin-mono">${escapeHtml(prefix)}</span>` : ''}
            <input type="text" class="fin-code-input is-child fin-mono" data-fin-code-input="${escapeHtml(n.id)}" value="${escapeHtml(ownCode)}" maxlength="${maxLen}" placeholder="${prefix ? '2ª-3ª' : '2-3'}" aria-label="Clave para ${escapeHtml(n.name)}" />
            ${fullCode ? `<span class="fin-code-full fin-mono">${escapeHtml(fullCode)}</span>` : ''}
          </span>`;

      return `
      <li>
        <div class="fin-tree-row">
          <div class="fin-tree-label">
            <span class="fin-dot" style="background:${escapeHtml(n.color)}"></span>
            <span class="fin-tree-name">${escapeHtml(n.name)}</span>
            ${codeEditorHtml}
            ${kwHtml}
          </div>
          <div class="fin-tree-actions">
            <button type="button" class="fin-btn fin-btn-ghost fin-btn-sm" data-fin-cat-child="${escapeHtml(n.id)}">+ Hijo</button>
            <button type="button" class="fin-btn fin-btn-ghost fin-btn-sm" data-fin-cat-edit="${escapeHtml(n.id)}">Editar</button>
            <button type="button" class="fin-btn fin-btn-ghost fin-btn-sm fin-text-expense" data-fin-cat-del="${escapeHtml(n.id)}">✕</button>
          </div>
        </div>
        ${renderBranch(n.children)}
      </li>`;
    }).join('')}</ul>`;

    bodyHtml = `
      <div class="fin-card fin-code-banner">
        <div class="fin-code-banner-main">
          <strong>Auto-clasificación: claves (2–3 letras) y palabras del motivo</strong>
          <p class="fin-hint" style="margin:3px 0 0;">
            Usa <strong>claves cortas</strong> (ej. <code>A</code> + <code>SU</code> = <code>ASU</code>) cuando tú escribes el motivo, o entra a <strong>Editar</strong> para agregar <strong>palabras o frases</strong> (ej. <code>Hipermaxi, Farmacorp, pago luz</code>) para QR que ya traen el motivo fijo.
          </p>
        </div>
        <div class="fin-code-banner-actions">
          ${pendingMatches > 0 ? `<button type="button" class="fin-btn fin-btn-primary fin-btn-sm" id="fin-apply-codes-btn">⚡ Aplicar a pendientes (${pendingMatches})</button>` : ''}
          ${configuredRules.length > 0 ? `<button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" id="fin-copy-codes-btn">Copiar guía (${configuredRules.length})</button>` : ''}
        </div>
      </div>
      <div class="fin-tree-grid">
        <section class="fin-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <div><h3 style="margin:0;font-size:15px;">Árbol de Gastos</h3><p class="fin-hint">1ª letra en raíz · 2ª y 3ª letra en cada ítem</p></div>
            <button type="button" class="fin-btn fin-btn-primary fin-btn-sm" data-fin-cat-root="expense">+ Raíz</button>
          </div>
          ${renderBranch(expTree)}
        </section>
        <section class="fin-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <div><h3 style="margin:0;font-size:15px;">Árbol de Ingresos</h3><p class="fin-hint">Fuentes para Sankey y claves de abono</p></div>
            <button type="button" class="fin-btn fin-btn-primary fin-btn-sm" data-fin-cat-root="income">+ Raíz</button>
          </div>
          ${renderBranch(incTree)}
        </section>
      </div>
      ${(store.state.accountRules || []).length > 0 ? `
        <section class="fin-card" style="margin-top:12px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <div><h3 style="margin:0;font-size:15px;">Reglas por Nº de cuenta (${store.state.accountRules.length})</h3><p class="fin-hint">Todas las transferencias con estas cuentas se clasifican automáticamente aquí.</p></div>
          </div>
          <div class="fin-inbox-list">
            ${store.state.accountRules.map((r) => `
              <div class="fin-tree-row">
                <div class="fin-tree-label">
                  <span class="fin-chip fin-chip-brass fin-mono">Cta. ${escapeHtml(r.accountDisplay || r.accountKey)}</span>
                  <span class="fin-chip ${r.direction === 'credit' ? 'fin-chip-income' : 'fin-chip-expense'}">${r.direction === 'credit' ? 'Ingreso' : 'Gasto'}</span>
                  <span>${escapeHtml(getCategoryPath(store.state.categories, r.categoryId))}</span>
                </div>
                <button type="button" class="fin-btn fin-btn-ghost fin-btn-sm fin-text-expense" data-fin-arule-del="${escapeHtml(r.id)}" title="Quitar regla">✕</button>
              </div>`).join('')}
          </div>
        </section>` : ''}`;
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
    ${showAllRangeBanner ? `
      <div class="fin-demo-banner">
        <div><strong>No hay movimientos clasificados en este rango</strong>, pero tienes ${allTimeAnalytics.entries.length} movimiento(s) en extractos anteriores.</div>
        <button type="button" class="fin-btn fin-btn-primary fin-btn-sm" id="fin-analytics-show-all">Ver todo el historial</button>
      </div>` : ''}
    <div class="fin-stats-grid">
      <div class="fin-stat-card"><div class="fin-stat-label">Ingresos</div><div class="fin-stat-value fin-mono fin-text-income">${escapeHtml(formatMoney(analytics.totalIncomeBOB, 'BOB'))}</div><div class="fin-stat-meta">Sin transferencias</div></div>
      <div class="fin-stat-card"><div class="fin-stat-label">Gastos</div><div class="fin-stat-value fin-mono fin-text-expense">${escapeHtml(formatMoney(analytics.totalExpenseBOB, 'BOB'))}</div><div class="fin-stat-meta">Splits expandidos</div></div>
      <div class="fin-stat-card"><div class="fin-stat-label">Ahorro Neto</div><div class="fin-stat-value fin-mono ${analytics.netSavingsBOB >= 0 ? 'fin-text-income' : 'fin-text-expense'}">${escapeHtml(formatMoney(analytics.netSavingsBOB, 'BOB', { signed: true }))}</div><div class="fin-stat-meta">Tasa: ${savingsRate}%</div></div>
      <div class="fin-stat-card"><div class="fin-stat-label">Transf. Excluidas</div><div class="fin-stat-value fin-mono fin-text-transfer">${escapeHtml(formatMoney(analytics.excludedTransfersTotalBOB, 'BOB'))}</div><div class="fin-stat-meta">${analytics.excludedTransfersCount} internas</div></div>
    </div>
    ${bodyHtml}`;

  container.querySelector('#fin-analytics-show-all')?.addEventListener('click', () => {
    ctx.analyticsRange = 'all';
    ctx.selectedLeafCategoryId = null;
    renderAnalyticsView(container, ctx);
  });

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

  container.querySelectorAll('[data-fin-code-input]').forEach((input) => {
    input.addEventListener('input', () => {
      const clean = normalizeCategoryCode(input.value, Number(input.getAttribute('maxlength')) || 3);
      if (input.value !== clean) input.value = clean;
    });
    input.addEventListener('change', () => {
      const id = input.getAttribute('data-fin-code-input');
      const cat = getCategoryById(store.state.categories, id);
      if (!cat) return;
      try {
        store.setCategoryCode(id, input.value);
        const full = getFullCategoryCode(store.state.categories, id);
        ctx.toast(full ? `Clave ${full} guardada en ${cat.name}.` : `Clave actualizada en ${cat.name}.`, 'success');
      } catch (err) {
        input.value = normalizeCategoryCode(cat.code, 3);
        ctx.toast(err.message, 'error');
      }
    });
  });

  container.querySelector('#fin-apply-codes-btn')?.addEventListener('click', () => {
    const res = store.applyCategoryCodesToPending('all');
    if (res.matchedCount > 0) {
      ctx.toast(`Se clasificaron ${res.matchedCount} movimiento(s) pendientes usando tus claves.`, 'success');
    } else {
      ctx.toast('No se encontraron pendientes que coincidan con tus claves.', 'info');
    }
  });

  container.querySelectorAll('[data-fin-arule-del]').forEach((b) => b.addEventListener('click', () => {
    const id = b.getAttribute('data-fin-arule-del');
    if (store.removeAccountRule(id)) ctx.toast('Regla de cuenta eliminada.', 'info');
  }));

  container.querySelector('#fin-copy-codes-btn')?.addEventListener('click', async () => {
    const lines = store.state.categories
      .filter((c) => c.type !== 'system')
      .map((c) => ({
        full: getFullCategoryCode(store.state.categories, c.id),
        keywords: Array.isArray(c.keywords) ? c.keywords : [],
        path: getCategoryPath(store.state.categories, c.id),
        type: c.type,
      }))
      .filter((x) => x.full || x.keywords.length > 0)
      .sort((a, b) => a.type.localeCompare(b.type) || (a.full || a.path).localeCompare(b.full || b.path))
      .map((x) => {
        const parts = [];
        if (x.full) parts.push(x.full);
        if (x.keywords.length) parts.push(`palabras: ${x.keywords.join(', ')}`);
        return `${parts.join(' · ')} — ${x.path}`;
      });
    const text = `CLAVES Y PALABRAS DE FINANZAS (motivo de pago)\n${lines.join('\n')}`;
    try {
      await navigator.clipboard.writeText(text);
      ctx.toast(`Guía copiada (${lines.length} reglas).`, 'success');
    } catch {
      ctx.toast('No se pudo copiar automáticamente.', 'error');
    }
  });
}

function openCategoryModal({ type = 'expense', parentId = null, existing = null }, ctx) {
  const effectiveParentId = existing ? existing.parentId : parentId;
  const parent = effectiveParentId ? getCategoryById(store.state.categories, effectiveParentId) : null;
  const isRoot = !effectiveParentId;
  const hasChildren = existing ? store.state.categories.some((c) => c.parentId === existing.id) : false;
  const prefix = isRoot ? '' : getBranchCodePrefix(store.state.categories, effectiveParentId);
  const currentCode = existing ? normalizeCategoryCode(existing.code, 3) : '';
  const currentKeywords = existing && Array.isArray(existing.keywords) ? existing.keywords.join(', ') : '';
  const maxLen = isRoot ? (hasChildren ? 1 : 3) : (prefix ? 2 : 3);
  const initialFull = isRoot
    ? (currentCode.length >= 2 ? currentCode : '')
    : (prefix ? (currentCode ? `${prefix}${currentCode}` : '') : (currentCode.length >= 2 ? currentCode : ''));

  const codeHelpText = isRoot
    ? '1ª letra que identifica esta rama principal (ej. A para Alimentación). Cada ítem hijo heredará esta letra.'
    : prefix
      ? `Hereda la 1ª letra "${prefix}" de su rama principal. Escribe 1 o 2 letras para este ítem (ej. SU → ${prefix}SU).`
      : 'Configura la 1ª letra en la rama principal o escribe aquí una clave completa de 2 o 3 letras.';

  ctx.openModal(`
    <div class="fin-panel-head"><h2>${existing ? 'Editar categoría' : parent ? `Subcategoría en ${escapeHtml(parent.name)}` : 'Nueva categoría raíz'}</h2><button type="button" class="fin-btn fin-btn-icon" data-fin-modal-close>✕</button></div>
    <form id="fin-form-cat">
      <div class="fin-panel-body">
        <div class="fin-form-group"><label class="fin-label">Nombre</label><input type="text" name="name" class="fin-input" required value="${existing ? escapeHtml(existing.name) : ''}" /></div>
        <div class="fin-form-group">
          <label class="fin-label">${isRoot ? 'Letra de rama principal (1ª letra)' : 'Clave corta de ítem (2–3 letras)'}</label>
          <div class="fin-code-modal-row">
            ${!isRoot && prefix ? `<span class="fin-code-prefix is-lg fin-mono">${escapeHtml(prefix)}</span>` : ''}
            <input type="text" name="code" id="fin-cat-code-input" class="fin-input fin-mono" value="${escapeHtml(currentCode)}" maxlength="${maxLen}" placeholder="${isRoot ? 'Ej: A' : (prefix ? 'Ej: SU' : 'Ej: ASU')}" style="text-transform:uppercase;max-width:130px;letter-spacing:0.1em;font-weight:700;" />
            <span id="fin-cat-code-preview" class="fin-code-full fin-mono" style="${initialFull ? '' : 'display:none;'}">${escapeHtml(initialFull)}</span>
          </div>
          <p class="fin-hint" style="margin-top:5px;">${escapeHtml(codeHelpText)}</p>
        </div>
        <div class="fin-form-group">
          <label class="fin-label" for="fin-cat-keywords-input">Palabras o frases del motivo (QR con motivo fijo)</label>
          <input type="text" name="keywords" id="fin-cat-keywords-input" class="fin-input" value="${escapeHtml(currentKeywords)}" placeholder="Ej: Hipermaxi, Fidalga, pago servicio luz" />
          <p class="fin-hint" style="margin-top:5px;">Separa varias palabras o frases con comas. Si el motivo del QR o extracto contiene alguna, se clasificará aquí automáticamente.</p>
        </div>
        <div class="fin-form-group"><label class="fin-label">Color</label><input type="color" name="color" class="fin-input" value="${existing ? escapeHtml(existing.color) : (parent ? escapeHtml(parent.color) : '#2F7D63')}" style="height:38px;padding:3px;" /></div>
      </div>
      <div class="fin-panel-foot">
        <button type="button" class="fin-btn fin-btn-ghost" data-fin-modal-close>Cancelar</button>
        <button type="submit" class="fin-btn fin-btn-primary">${existing ? 'Guardar' : 'Crear'}</button>
      </div>
    </form>`);

  const codeInput = document.getElementById('fin-cat-code-input');
  const codePreview = document.getElementById('fin-cat-code-preview');
  codeInput?.addEventListener('input', () => {
    const clean = normalizeCategoryCode(codeInput.value, maxLen);
    if (codeInput.value !== clean) codeInput.value = clean;
    const full = isRoot
      ? (clean.length >= 2 ? clean : '')
      : (prefix ? (clean ? `${prefix}${clean}` : '') : (clean.length >= 2 ? clean : ''));
    if (codePreview) {
      codePreview.textContent = full;
      codePreview.style.display = full ? '' : 'none';
    }
  });

  document.getElementById('fin-form-cat').addEventListener('submit', (e) => {
    e.preventDefault(); e.stopPropagation();
    const fd = new FormData(e.target);
    try {
      if (existing) store.updateCategory(existing.id, { name: fd.get('name'), color: fd.get('color'), code: fd.get('code'), keywords: fd.get('keywords') });
      else store.addCategory({ name: fd.get('name'), parentId, type, color: fd.get('color'), code: fd.get('code'), keywords: fd.get('keywords') });
      ctx.closeModal(); ctx.toast('Árbol actualizado.', 'success');
    } catch (err) { ctx.toast(err.message, 'error'); }
  });
}

/* ============================================================================
   Vista: Movimientos (Libro Mayor)
   ============================================================================ */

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
      if (search && !`${tx.glosa} ${tx.note} ${tx.bankName} ${tx.channel || ''} ${tx.location || ''} ${tx.txRef || ''} ${tx.autoCategorizedByCode || ''} ${tx.autoCategorizedByKeyword || ''} ${tx.autoCategorizedByAccount || ''}`.toLowerCase().includes(search)) return false;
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
    else {
      const autoTag = tx.autoCategorizedByCode
        ? ` <span class="fin-chip fin-chip-brass fin-mono">⚡ ${tx.autoCategorizedByQuickCode ? '🏷️ ' : ''}${escapeHtml(tx.autoCategorizedByCode)}</span>`
        : tx.autoCategorizedByAccount
          ? ` <span class="fin-chip fin-chip-brass fin-mono">⚡ Cta. ${escapeHtml(tx.autoCategorizedByAccount)}</span>`
          : tx.autoCategorizedByKeyword
            ? ` <span class="fin-chip fin-chip-brass">⚡ "${escapeHtml(tx.autoCategorizedByKeyword)}"</span>`
            : '';
      catHtml = `${escapeHtml(getCategoryPath(store.state.categories, tx.categoryId))}${autoTag}`;
    }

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
      <input type="search" id="fin-ledger-q" class="fin-input" style="max-width:220px;" placeholder="Buscar glosa, canal o ref..." value="${escapeHtml(ctx.ledgerSearch || '')}" />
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

/* ============================================================================
   Vista: Ajustes (Códigos Android, Drive backup, TC USD, JSON, Limpieza)
   ============================================================================ */

export function renderSettingsView(container, ctx) {
  const s = store.state.settings;
  const auth = getAuthState();
  const allCodes = store.state.quickCodes || [];
  const unmatchedCodes = allCodes.filter((q) => !q.matchedTxId).slice().sort((a, b) => b.at - a.at);
  const matchedCodesCount = allCodes.length - unmatchedCodes.length;
  const windowMin = Math.max(1, Number(s.quickCodeWindowMin) || 45);

  container.innerHTML = `
    <div class="fin-settings-stack">
      <section class="fin-card">
        <h2 class="fin-sec-title">1. Barra fija de códigos rápidos (Android v2.5.0)</h2>
        <p class="fin-sec-desc">Mantén una notificación fija silenciosa en tu celular para escribir las 2–3 letras justo después de pagar. No lee notificaciones bancarias; solo enlaza tus códigos por hora cuando subes tu extracto PDF/CSV.</p>
        <div class="fin-session-box">
          <div class="fin-session-row">
            <span>Códigos en espera / enlazados:</span>
            <strong class="fin-mono" style="font-size:12px;">${unmatchedCodes.length} pend. · ${matchedCodesCount} enlazado(s)</strong>
          </div>
          <div class="fin-session-row">
            <span>Ventana actual de enlace por hora:</span>
            <span class="fin-muted fin-mono" style="font-size:11.5px;">Hasta ${windowMin} min después del pago (5 min antes)</span>
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
          <button type="button" class="fin-btn fin-btn-primary fin-btn-sm" id="fin-qc-pull" data-fin-auth="1">🏷️ Traer códigos del celular</button>
          <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" id="fin-qc-setup" data-fin-auth="1">Activar barra fija en Android</button>
          <a class="fin-btn fin-btn-secondary fin-btn-sm" href="${escapeHtml(APK_URL)}" download="bitacora-alarmas-2.5.0.apk">⬇ Descargar APK v2.5.0</a>
        </div>
        <div class="fin-form-row" style="align-items:end;margin-bottom:${unmatchedCodes.length ? '10px' : '0'};">
          <div class="fin-form-group" style="margin-bottom:0;">
            <label class="fin-label" for="fin-set-qc-window">Ventana de enlace por hora (min)</label>
            <input type="number" step="1" min="5" max="240" id="fin-set-qc-window" class="fin-input fin-mono" value="${escapeHtml(windowMin)}" />
          </div>
          <div>
            <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" id="fin-save-qc-window">Guardar ventana</button>
          </div>
        </div>
        ${unmatchedCodes.length ? `
          <div class="fin-inbox-list" style="margin-top:8px;">
            ${unmatchedCodes.map((qc) => `
              <div class="fin-tree-row">
                <div class="fin-tree-label">
                  <span class="fin-chip fin-chip-brass fin-mono">${escapeHtml(qc.code)}</span>
                  <span class="fin-muted">${escapeHtml(formatDateTime(new Date(qc.at).toISOString()))}</span>
                </div>
                <button type="button" class="fin-btn fin-btn-ghost fin-btn-sm fin-text-expense" data-fin-qc-del="${escapeHtml(qc.id)}" title="Eliminar código">✕</button>
              </div>`).join('')}
          </div>` : ''}
      </section>

      <section class="fin-card">
        <h2 class="fin-sec-title">2. Respaldo en Google Drive (celular ↔ PC)</h2>
        <p class="fin-sec-desc">Usa la sesión de Google Drive que ya tienes en Bitácora para guardar <code>bitacora_finanzas_backup.json</code> de forma aislada.</p>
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
        <h2 class="fin-sec-title">3. Respaldo JSON y limpieza</h2>
        <p class="fin-sec-desc">Exporta o importa una copia local de tus cuentas, extractos, movimientos y árbol de categorías.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" id="fin-export-json">Exportar JSON</button>
          <label class="fin-btn fin-btn-secondary fin-btn-sm" style="cursor:pointer;">Importar JSON<input type="file" id="fin-import-json" accept="application/json,.json" class="fin-hidden" /></label>
          <button type="button" class="fin-btn fin-btn-danger fin-btn-sm" id="fin-wipe">Borrar todo y empezar limpio</button>
        </div>
      </section>
    </div>`;

  container.querySelector('#fin-qc-pull').addEventListener('click', () => launchAndroidCodesUri(buildQuickCodesSyncUri(store.state.quickCodeAckIds || [])));
  container.querySelector('#fin-qc-setup').addEventListener('click', () => launchAndroidCodesUri(buildQuickCodesSetupUri()));
  container.querySelector('#fin-save-qc-window').addEventListener('click', () => {
    const val = Math.min(240, Math.max(5, Math.round(Number(container.querySelector('#fin-set-qc-window').value) || 45)));
    store.updateSettings({ quickCodeWindowMin: val });
    ctx.toast(`Ventana guardada (${val} min).`, 'success');
  });
  container.querySelectorAll('[data-fin-qc-del]').forEach((b) => b.addEventListener('click', () => {
    store.deleteQuickCode(b.getAttribute('data-fin-qc-del'));
    ctx.toast('Código eliminado.');
  }));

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
    if (confirm('¿Borrar todos los datos locales de Finanzas y volver a empezar en cero?')) { store.resetToBlank(); ctx.selectedAccountId = 'active'; ctx.toast('Finanzas limpio en cero.', 'success'); }
  });
}

/* ============================================================================
   Modal: Gasto rápido en efectivo
   ============================================================================ */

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
