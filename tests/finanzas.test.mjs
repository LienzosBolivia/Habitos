import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

// Mock minimal localStorage before importing store.js
const lsData = new Map();
globalThis.localStorage = {
  getItem: (k) => (lsData.has(k) ? lsData.get(k) : null),
  setItem: (k, v) => lsData.set(k, String(v)),
  removeItem: (k) => lsData.delete(k),
  clear: () => lsData.clear(),
};

const { parseBankStatement, parseStatementNumber, parseStatementDate } = await import('../finanzas/parser.js');
const { getFullCategoryCode, matchCategoryByCode, matchCategoryByExactCode, matchQuickCodeForTransaction, extractCounterpartyAccount } = await import('../finanzas/models.js');
const { decodeQuickCodesPayload } = await import('../finanzas/android-codes.js');
const { store, SCHEMA_VERSION, STORAGE_KEY } = await import('../finanzas/store.js');

function mkLine(y, items) {
  return {
    y,
    items: items.map(([x, width, str]) => ({ x, width, height: 8, str })),
    text: items.map(([, , str]) => str).join(' ').replace(/\s+/g, ' ').trim(),
  };
}

test('parseStatementNumber handles US, Bolivian/European, and accounting formats', () => {
  assert.equal(parseStatementNumber('35.46'), 35.46);
  assert.equal(parseStatementNumber('-15.00'), -15);
  assert.equal(parseStatementNumber('1,234.56'), 1234.56);
  assert.equal(parseStatementNumber('1.234,56'), 1234.56);
  assert.equal(parseStatementNumber('Bs 145,50'), 145.5);
  assert.equal(parseStatementNumber('(20.00)'), -20);
  assert.equal(parseStatementNumber('—'), null);
});

test('parseStatementDate handles DDMMYYYY, DD/MM/YYYY, YYYY-MM-DD with Bolivia offset', () => {
  const bcp = parseStatementDate('24102026', '21:22:27');
  assert.equal(bcp.dateKey, '2026-10-24');
  assert.equal(bcp.iso, '2026-10-24T21:22:27-04:00');
  const bg = parseStatementDate('05/11/2026', '08:15:00');
  assert.equal(bg.dateKey, '2026-11-05');
  assert.equal(bg.iso, '2026-11-05T08:15:00-04:00');
});

test('BCP synthetic PDF statement parses multi-line rows, skips Page 2 summary, and verifies math exactly', () => {
  const page1 = {
    pageNumber: 1,
    width: 792,
    height: 612,
    lines: [
      mkLine(543.3, [[313.3, 145.4, 'Extracto de Cuenta por Mes']]),
      mkLine(488.6, [[44.0, 59.9, 'Nro. Cuenta:'], [140.9, 87.8, '201-00000000-3-00'], [528.4, 40.5, 'Periodo:'], [597.6, 60.6, 'Octubre 2026']]),
      mkLine(468.6, [[44.0, 36.6, 'Cliente:'], [140.9, 100.0, 'Usuario Prueba'], [528.4, 41.1, 'Moneda:'], [597.6, 45.6, 'Bolivianos']]),
      mkLine(448.6, [[44.0, 61.6, 'Saldo Inicial:'], [140.9, 25.0, '100.00'], [528.4, 56.6, 'Saldo Final:'], [597.6, 25.0, '55.05']]),
      mkLine(428.6, [[44.0, 77.7, 'Fecha Consulta:'], [140.9, 97.8, '29/12/2026 - 10:00:00'], [528.4, 61.0, 'Tipo Cuenta:'], [597.6, 53.3, 'Caja Ahorro']]),
      mkLine(399.9, [[62.1, 25.0, 'Fecha'], [134.0, 19.5, 'Hora'], [237.9, 47.0, 'Descripción'], [382.7, 62.0, 'Medio Atención'], [540.6, 23.0, 'Lugar'], [636.5, 25.0, 'Monto'], [692.8, 23.0, 'Saldo']]),
      mkLine(380.8, [[56.8, 35.6, '01102026'], [128.2, 31.1, '00:00:00'], [180.4, 51.1, 'Interesganado'], [346.5, 40.0, 'Automático'], [484.9, 84.0, 'Agencia Central La Paz'], [659.1, 15.6, '0.05'], [710.0, 25.0, '100.05']]),
      mkLine(363.6, [[56.8, 35.6, '12102026'], [128.2, 31.1, '10:06:21'], [180.4, 73.8, 'Compra Servicio Web'], [346.5, 62.6, 'Tarjeta De Debito'], [484.9, 70.0, 'Comercio Online'], [652.0, 22.7, '-25.00'], [710.0, 25.0, '75.05']]),
      mkLine(346.4, [[56.8, 35.6, '24102026'], [128.2, 31.1, '21:22:27'], [180.4, 140.0, 'Transferencia Qr Bm Qr Varios - Banco'], [346.5, 28.9, 'Agencia'], [484.9, 84.0, 'Agencia Central La Paz'], [652.0, 22.7, '-20.00'], [714.4, 20.0, '55.05']]),
      mkLine(337.2, [[180.4, 120.0, 'Economico - Beneficiario Demo -']]),
      mkLine(328.0, [[180.4, 50.0, '999888777']]),
      mkLine(298.0, [[40.0, 480.0, 'Esta información está sujeta a verificación y confirmación del Banco por lo que carece de valor legal.']]),
    ],
  };
  const page2 = {
    pageNumber: 2,
    width: 792,
    height: 612,
    lines: [
      mkLine(555.9, [[40, 120, 'Resumen de Saldos']]),
      mkLine(507.9, [[40, 150, 'Saldo inicial: Bs. 100.00']]),
      mkLine(471.9, [[40, 150, 'Saldo final: Bs. 55.05']]),
    ],
  };
  const pdfDoc = { numPages: 2, pages: [page1, page2] };
  const text = pdfDoc.pages.map((p) => p.lines.map((l) => l.text).join('\n')).join('\n');
  const parsed = parseBankStatement({ pdfDoc, text, fileName: 'bcp_202610.pdf', fileType: 'pdf' });

  assert.equal(parsed.bankCode, 'bcp');
  assert.equal(parsed.accountNumber, '201-00000000-3-00');
  assert.equal(parsed.currency, 'BOB');
  assert.equal(parsed.openingBalance, 100.0);
  assert.equal(parsed.calculatedClosingBalance, 55.05);
  assert.equal(parsed.declaredClosingBalance, 55.05);
  assert.equal(parsed.mathAudit.verified, true);
  assert.equal(parsed.mathAudit.verifiedRowsCount, 3);
  assert.equal(parsed.transactions.length, 3);
  assert.match(parsed.transactions[2].glosa, /Transferencia Qr Bm Qr Varios - Banco Economico - Beneficiario Demo - 999888777/);
});

test('Banco Ganadero synthetic PDF resolves debit/credit via running balance and ignores live SALDO ACTUAL footer', () => {
  const bgText = [
    'Banco Ganadero S.A. - GanaMóvil',
    'NRO. DE CUENTA: 1310000000',
    'EXPRESADO EN BOLIVIANOS',
    'PERIODO: 01/10/2026 al 31/10/2026',
    'SALDO ANTERIOR: 150.00',
    'FECHA HORA OFICINA/CANAL TRANSACCIÓN DESCRIPCIÓN DÉBITO CRÉDITO SALDO',
    '02/10/2026 09:10:00 WEB/MOV/KSC 705060014 Pago QR Farmacia',
    'Sucursal Centro 45.00 105.00',
    '10/10/2026 14:30:15 WEB/MOV/KSC 705060022 Abono Cliente 500.00 605.00',
    'Proyecto Web Octubre',
    '18/10/2026 19:00:00 ATM/POS 705060030 Retiro Cajero ATM Equipetrol 200.00 405.00',
    'CANTIDAD DÉBITOS: 2',
    'CANTIDAD CRÉDITOS: 1',
    'SALDO ACTUAL : 1,984.80',
  ].join('\n');

  const parsed = parseBankStatement({ pdfDoc: null, text: bgText, fileName: 'ganadero_oct.pdf', fileType: 'pdf' });
  assert.equal(parsed.bankCode, 'bg');
  assert.equal(parsed.accountNumber, '1310000000');
  assert.equal(parsed.currency, 'BOB');
  assert.equal(parsed.openingBalance, 150);
  assert.equal(parsed.calculatedClosingBalance, 405);
  assert.equal(parsed.declaredClosingBalance, 405);
  assert.equal(parsed.declaredLiveBalance, 1984.8);
  assert.equal(parsed.mathAudit.verified, true);
  assert.equal(parsed.mathAudit.debitCountMatch, true);
  assert.equal(parsed.mathAudit.creditCountMatch, true);
  assert.equal(parsed.transactions[0].direction, 'debit');
  assert.match(parsed.transactions[0].glosa, /Pago QR Farmacia Sucursal Centro/);
  assert.equal(parsed.transactions[1].direction, 'credit');
  assert.match(parsed.transactions[1].glosa, /Abono Cliente Proyecto Web Octubre/);
  assert.equal(parsed.transactions[2].direction, 'debit');
  assert.equal(parsed.transactions[2].isAtmWithdrawal, true);
});

test('Multi-month CSV upload supports out-of-order anchor, deduplication, gap detection, and deletion', () => {
  store.resetToBlank();
  assert.equal(store.state.version, SCHEMA_VERSION);

  const octCsv = [
    'Banco: BNB',
    'Cuenta: 1500123456',
    'Moneda: Bolivianos',
    'Saldo Inicial: 500,00',
    'Fecha;Hora;Descripción;Débito;Crédito;Saldo',
    '05/10/2026;12:00:00;Almuerzo Centro;35,50;;464,50',
    '15/10/2026;18:00:00;Ingreso Consultoría;;200,00;664,50',
  ].join('\n');

  const novCsv = [
    'Banco: BNB',
    'Cuenta: 1500123456',
    'Moneda: Bolivianos',
    'Saldo Inicial: 664,50',
    'Fecha;Hora;Descripción;Débito;Crédito;Saldo',
    '03/11/2026;09:00:00;Retiro cajero ATM;100,00;;564,50',
  ].join('\n');

  const janGapCsv = [
    'Banco: BNB',
    'Cuenta: 1500123456',
    'Moneda: Bolivianos',
    'Saldo Inicial: 700,00',
    'Fecha;Hora;Descripción;Débito;Crédito;Saldo',
    '02/01/2027;10:00:00;Compra Supermercado;50,00;;650,00',
  ].join('\n');

  const pOct = parseBankStatement({ text: octCsv, fileName: 'bnb_oct.csv', fileType: 'text' });
  const pNov = parseBankStatement({ text: novCsv, fileName: 'bnb_nov.csv', fileType: 'text' });
  const pJan = parseBankStatement({ text: janGapCsv, fileName: 'bnb_jan.csv', fileType: 'text' });

  // Upload Nov FIRST, then Oct (out of order)
  const rNov = store.importStatement(pNov);
  assert.equal(rNov.newBalance, 564.5);
  const rOct = store.importStatement(pOct);
  assert.equal(rOct.account.id, rNov.account.id);
  // Anchored to Oct opening (500.00): 500 - 35.50 + 200 - 100 = 564.50
  assert.equal(rOct.account.initialBalance, 500);
  assert.equal(store.getAccountBalance(rOct.account.id), 564.5);
  assert.equal(store.getAccountStatementContinuity(rOct.account.id).hasGaps, false);

  // Re-upload Oct (duplicate prevention)
  const rOctDup = store.importStatement(pOct);
  assert.equal(rOctDup.importedCount, 0);
  assert.equal(rOctDup.duplicateCount, 2);
  assert.equal(store.getAccountBalance(rOct.account.id), 564.5);

  // Upload Jan (missing Dec → gap detected!)
  store.importStatement(pJan);
  const cont = store.getAccountStatementContinuity(rOct.account.id);
  assert.equal(cont.hasGaps, true);
  assert.equal(cont.gaps.length, 1);
  assert.equal(cont.gaps[0].expectedOpening, 564.5);
  assert.equal(cont.gaps[0].actualOpening, 700);
  assert.equal(cont.gaps[0].difference, 135.5);

  // Delete Jan statement → back to exact continuous balance 564.50
  const janStmt = store.state.statements.find((s) => s.fileName === 'bnb_jan.csv');
  store.deleteStatement(janStmt.id);
  assert.equal(store.getAccountBalance(rOct.account.id), 564.5);
  assert.equal(store.getAccountStatementContinuity(rOct.account.id).hasGaps, false);
});

test('Statement transactions integrate with Normal, ATM Transfer to Cash, Split, Reconcile, and Analytics', () => {
  store.resetToBlank();
  const csv = [
    'Banco: Banco Ganadero',
    'Cuenta: 1310999888',
    'Moneda: Bolivianos',
    'Saldo Inicial: 1000.00',
    'Fecha,Hora,Descripción,Débito,Crédito,Saldo',
    '01/11/2026,09:00:00,Sueldo Mensual,,2000.00,3000.00',
    '05/11/2026,14:00:00,Supermercado y Farmacia,150.00,,2850.00',
    '08/11/2026,18:00:00,Retiro Cajero ATM,300.00,,2550.00',
  ].join('\n');
  const parsed = parseBankStatement({ text: csv, fileName: 'bg_nov.csv', fileType: 'text' });
  const { account } = store.importStatement(parsed);
  const txs = store.getTransactionsForAccount(account.id);
  const sueldo = txs.find((t) => /Sueldo/.test(t.glosa));
  const superTx = txs.find((t) => /Supermercado/.test(t.glosa));
  const atmTx = txs.find((t) => /ATM/.test(t.glosa));

  store.classifyNormal(sueldo.id, { categoryId: 'inc_sueldo' });
  store.classifySplit(superTx.id, [
    { categoryId: 'exp_super', amount: 100.0 },
    { categoryId: 'exp_farmacia', amount: 50.0 },
  ]);
  const cashWallet = store.ensureCashWallet();
  store.classifyTransfer(atmTx.id, { targetAccountId: cashWallet.id });

  // Bank: 2550.00, Cash: 300.00 → Total Patrimonio: 2850.00
  assert.equal(store.getAccountBalance(account.id), 2550);
  assert.equal(store.getAccountBalance(cashWallet.id), 300);
  assert.equal(store.getTotalPatrimonioBOB(), 2850);

  // Analytics excludes internal ATM transfer!
  const analytics = store.getFilteredAnalytics({ range: 'all', accountId: 'all' });
  assert.equal(analytics.totalIncomeBOB, 2000);
  assert.equal(analytics.totalExpenseBOB, 150);
  assert.equal(analytics.netSavingsBOB, 1850);
  assert.equal(analytics.excludedTransfersCount, 1);
  assert.equal(analytics.excludedTransfersTotalBOB, 300);

  // Reconciliation
  const rec = store.reconcileAccount(account.id, 2545.5, 'Comisión bancaria');
  assert.equal(rec.delta, -4.5);
  assert.equal(store.getAccountBalance(account.id), 2545.5);

  // Legacy v2 state migration strips notification fields cleanly
  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    version: 2,
    accounts: [],
    rawNotifications: [{ id: 'old' }],
    processedNotifIds: ['old'],
    bankRules: [{ id: 'old' }],
    androidSync: { listenerEnabled: true },
    quarantine: [{ id: 'old' }],
    transactions: [],
  }));
  const migrated = store.load();
  assert.equal(migrated.version, 3);
  assert.equal('rawNotifications' in migrated, false);
  assert.equal('processedNotifIds' in migrated, false);
  assert.equal('bankRules' in migrated, false);
  assert.equal('androidSync' in migrated, false);
  assert.equal('quarantine' in migrated, false);
  assert.deepEqual(migrated.statements, []);
});

test('Static cleanliness audit: zero notification-listener or Gmail remnants in finanzas/ and android-timer/', () => {
  const forbidden = [
    /BankNotificationListener/,
    /NotificationStore/,
    /NotificationFilter/,
    /android-bridge/,
    /fin-notif/,
    /BIND_NOTIFICATION_LISTENER_SERVICE/,
    /rawNotifications/,
    /processedNotifIds/,
    /\bgmail\b/i,
  ];

  function walk(dir) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'vendor') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walk(full));
      else if (/\.(js|mjs|cjs|css|java|xml|gradle|md)$/.test(entry.name)) out.push(full);
    }
    return out;
  }

  const files = [
    ...walk(path.join(root, 'finanzas')),
    ...walk(path.join(root, 'android-timer')),
    path.join(root, '.github', 'workflows', 'android-timer.yml'),
  ];

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    for (const rx of forbidden) {
      assert.equal(rx.test(content), false, `Forbidden pattern ${rx} found in ${path.relative(root, file)}`);
    }
  }
});

test('Category 2-3 letter codes: hierarchy, validation, glosa matching, auto-import and retroactive apply', () => {
  store.resetToBlank();

  // Configure root 1-letter codes and item 1-2 letter suffixes across depths
  store.setCategoryCode('exp_alimentacion', 'a'); // root -> A
  store.setCategoryCode('exp_super', 'su');       // depth 1 -> ASU
  store.setCategoryCode('exp_mercado', 'm');      // 2-letter full code -> AM
  store.setCategoryCode('exp_necesidades', 'N');  // root -> N
  store.setCategoryCode('exp_internet', 'in');    // depth 3 -> NIN
  store.setCategoryCode('inc_ingresos', 'I');     // income root -> I
  store.setCategoryCode('inc_ventas', 've');      // income child -> IVE

  // Smart prefix strip: typing "ALM" under root "A" stores "LM" -> full "ALM"
  store.setCategoryCode('exp_almuerzos', 'ALM');
  assert.equal(getFullCategoryCode(store.state.categories, 'exp_alimentacion'), ''); // 1-letter root never matches standalone
  assert.equal(getFullCategoryCode(store.state.categories, 'exp_super'), 'ASU');
  assert.equal(getFullCategoryCode(store.state.categories, 'exp_mercado'), 'AM');
  assert.equal(getFullCategoryCode(store.state.categories, 'exp_almuerzos'), 'ALM');
  assert.equal(getFullCategoryCode(store.state.categories, 'exp_internet'), 'NIN');
  assert.equal(getFullCategoryCode(store.state.categories, 'inc_ventas'), 'IVE');

  // Duplicate root letter and duplicate full code must throw
  assert.throws(() => store.setCategoryCode('exp_transporte', 'A'), /ya está usada/);
  assert.throws(() => store.setCategoryCode('exp_cafes', 'SU'), /ya está asignada/);

  // Glosa matcher: case-insensitive, accents, punctuation, direction-aware, no substring false positives
  assert.equal(matchCategoryByCode(store.state.categories, 'PAGO QR SIMPLE - ASU SUPER', 'debit')?.category.id, 'exp_super');
  assert.equal(matchCategoryByCode(store.state.categories, 'Motivo: (nin) factura mes', 'debit')?.category.id, 'exp_internet');
  assert.equal(matchCategoryByCode(store.state.categories, 'Traspaso #am verduras', 'debit')?.category.id, 'exp_mercado');
  assert.equal(matchCategoryByCode(store.state.categories, 'PAGO ASUNCION SRL', 'debit'), null); // must NOT match ASU inside ASUNCION
  assert.equal(matchCategoryByCode(store.state.categories, 'ABONO QR IVE CLIENTE', 'credit')?.category.id, 'inc_ventas');
  assert.equal(matchCategoryByCode(store.state.categories, 'ABONO QR ASU REEMBOLSO', 'credit'), null); // expense code ignored on credit

  // Auto-classification during statement import
  const csv = [
    'Fecha,Glosa,Debito,Credito,Saldo',
    '01/11/2026,PAGO QR ASU Fidalga,120.00,,880.00',
    '02/11/2026,PAGO QR (NIN) Entel fibra,200.00,,680.00',
    '03/11/2026,ABONO QR IVE Pedido 44,,500.00,1180.00',
    '04/11/2026,PAGO QR TCO Estacion Sur,80.00,,1100.00',
  ].join('\n');

  const parsed = parseBankStatement({ text: csv, fileName: 'nov2026.csv' });
  const pv = store.previewStatementImport(parsed);
  assert.equal(pv.newCount, 4);
  assert.equal(pv.autoClassifiedCount, 3); // ASU, NIN, IVE matched; TCO not configured yet

  const res = store.importStatement(parsed);
  assert.equal(res.importedCount, 4);
  assert.equal(res.autoClassifiedCount, 3);

  const txs = store.state.transactions;
  const txSuper = txs.find((t) => t.glosa.includes('ASU'));
  const txNet = txs.find((t) => t.glosa.includes('NIN'));
  const txInc = txs.find((t) => t.glosa.includes('IVE'));
  const txFuel = txs.find((t) => t.glosa.includes('TCO'));

  assert.equal(txSuper.status, 'classified');
  assert.equal(txSuper.categoryId, 'exp_super');
  assert.equal(txSuper.autoCategorizedByCode, 'ASU');

  assert.equal(txNet.status, 'classified');
  assert.equal(txNet.categoryId, 'exp_internet');
  assert.equal(txNet.autoCategorizedByCode, 'NIN');

  assert.equal(txInc.status, 'classified');
  assert.equal(txInc.categoryId, 'inc_ventas');
  assert.equal(txInc.autoCategorizedByCode, 'IVE');

  assert.equal(txFuel.status, 'pending');
  assert.equal(txFuel.categoryId, null);

  // Retroactive apply after configuring T + CO -> TCO
  store.setCategoryCode('exp_transporte', 'T');
  store.setCategoryCode('exp_combustible', 'CO');
  assert.equal(store.countPendingCodeMatches('all'), 1);

  const applied = store.applyCategoryCodesToPending('all');
  assert.equal(applied.matchedCount, 1);
  assert.equal(txFuel.status, 'classified');
  assert.equal(txFuel.categoryId, 'exp_combustible');
  assert.equal(txFuel.autoCategorizedByCode, 'TCO');
  assert.equal(store.countPendingCodeMatches('all'), 0);
});

test('Category keywords/phrases for locked QR motives: multi-word, accents, short-word boundary, longest wins, and auto-import', () => {
  store.resetToBlank();

  store.updateCategory('exp_super', { keywords: 'Hipermaxi, Fidalga, Compra Supermercado' });
  store.updateCategory('exp_luz', { keywords: 'CRE, Pago Energía Eléctrica' });
  store.updateCategory('exp_farmacia', { keywords: 'Farmacorp, Farmacia Chavez' });
  store.updateCategory('inc_sueldo', { keywords: 'Planilla Haberes, Pago Sueldo' });

  const csv = [
    'Fecha,Glosa,Debito,Credito,Saldo',
    '01/12/2026,PAGO QR HIPERMAXI LAS BRISAS,150.00,,850.00',
    '02/12/2026,DEBITO QR PAGO ENERGIA ELECTRICA MES,90.00,,760.00',
    '03/12/2026,PAGO SERVICIO CRE FACTURA 882,45.00,,715.00',
    '04/12/2026,COMISION BANCO DE CREDITO,10.00,,705.00',
    '05/12/2026,ABONO PLANILLA HABERES DICIEMBRE,,3000.00,3705.00',
  ].join('\n');

  const parsed = parseBankStatement({ text: csv, fileName: 'dic2026.csv' });
  const pv = store.previewStatementImport(parsed);
  // Hipermaxi, Pago Energia Electrica, CRE, Planilla Haberes = 4 auto-classified; BANCO DE CREDITO must NOT match CRE!
  assert.equal(pv.autoClassifiedCount, 4);

  const res = store.importStatement(parsed);
  assert.equal(res.autoClassifiedCount, 4);

  const txs = store.state.transactions;
  const txHiper = txs.find((t) => t.glosa.includes('HIPERMAXI'));
  const txEnergia = txs.find((t) => t.glosa.includes('ENERGIA'));
  const txCre = txs.find((t) => t.glosa.includes('CRE FACTURA'));
  const txCredito = txs.find((t) => t.glosa.includes('CREDITO'));
  const txSueldo = txs.find((t) => t.glosa.includes('PLANILLA'));

  assert.equal(txHiper.status, 'classified');
  assert.equal(txHiper.categoryId, 'exp_super');
  assert.equal(txHiper.autoCategorizedByKeyword, 'Hipermaxi');

  assert.equal(txEnergia.status, 'classified');
  assert.equal(txEnergia.categoryId, 'exp_luz');
  assert.equal(txEnergia.autoCategorizedByKeyword, 'Pago Energía Eléctrica');

  assert.equal(txCre.status, 'classified');
  assert.equal(txCre.categoryId, 'exp_luz');
  assert.equal(txCre.autoCategorizedByKeyword, 'CRE');

  // Short keyword "CRE" must NOT false-match inside "CREDITO"
  assert.equal(txCredito.status, 'pending');
  assert.equal(txCredito.categoryId, null);

  assert.equal(txSueldo.status, 'classified');
  assert.equal(txSueldo.categoryId, 'inc_sueldo');
  assert.equal(txSueldo.autoCategorizedByKeyword, 'Planilla Haberes');

  // Learning a new keyword retroactively via addCategoryKeyword
  store.addCategoryKeyword('exp_farmacia', 'BANCO DE CREDITO');
  const applied = store.applyCategoryCodesToPending('all');
  assert.equal(applied.matchedCount, 1);
  assert.equal(txCredito.status, 'classified');
  assert.equal(txCredito.categoryId, 'exp_farmacia');
});

test('Counterparty account rules: extract Bolivian account numbers, apply to pending, and auto-classify future statements', () => {
  store.resetToBlank();

  // Extraction handles hyphenated BCP/BG accounts, explicit CTA labels, plain digits, ignores dates and own account
  assert.deepEqual(
    extractCounterpartyAccount('ABONO CTA 701-51234567-3-89 CLIENTE MARIA', '201-99999999-3-00'),
    { key: '70151234567389', display: '701-51234567-3-89' }
  );
  assert.deepEqual(
    extractCounterpartyAccount('TRANSF TERCEROS 1051-1234567 30/12/2026'),
    { key: '10511234567', display: '1051-1234567' }
  );
  assert.equal(
    extractCounterpartyAccount('PAGO 30-12-2026 SIN CUENTA'),
    null
  );
  assert.equal(
    extractCounterpartyAccount('TRANSF CTA 201-99999999-3-00 PROPIA', '201-99999999-3-00'),
    null
  );

  // Import first month with 2 pending transfers from same client account (one hyphenated, one plain digits)
  const csv1 = [
    'Fecha,Glosa,Debito,Credito,Saldo',
    '01/12/2026,ABONO CTA 701-51234567-3-89 VENTA PEDIDO 1,,400.00,1400.00',
    '05/12/2026,ABONO 70151234567389 PEDIDO 2,,350.00,1750.00',
    '06/12/2026,ABONO CTA 1051-9988776 OTRO CLIENTE,,100.00,1850.00',
  ].join('\n');
  const p1 = parseBankStatement({ text: csv1, fileName: 'dic1.csv' });
  const r1 = store.importStatement(p1);
  assert.equal(r1.importedCount, 3);
  assert.equal(r1.autoClassifiedCount, 0);

  // User classifies first transfer as Ventas and checks "always assign this account"
  const tx1 = store.state.transactions.find((t) => t.glosa.includes('PEDIDO 1'));
  const tx2 = store.state.transactions.find((t) => t.glosa.includes('PEDIDO 2'));
  const txOther = store.state.transactions.find((t) => t.glosa.includes('OTRO CLIENTE'));

  store.classifyNormal(tx1.id, { categoryId: 'inc_ventas' });
  store.setAccountRule({ accountNumber: '701-51234567-3-89', direction: 'credit', categoryId: 'inc_ventas' });
  const applied = store.applyCategoryCodesToPending('all');

  // Second pending transfer with same account (even without hyphens!) is auto-classified into Ventas
  assert.equal(applied.matchedCount, 1);
  assert.equal(tx2.status, 'classified');
  assert.equal(tx2.categoryId, 'inc_ventas');
  assert.equal(tx2.autoCategorizedByAccount, '701-51234567-3-89');
  assert.equal(txOther.status, 'pending');

  // Future statement automatically classifies any new transfer from that same account into Ventas
  const csv2 = [
    'Fecha,Glosa,Debito,Credito,Saldo',
    '02/01/2027,ABONO CTA 701-51234567-3-89 SIN MOTIVO,,500.00,2350.00',
    '03/01/2027,PAGO CTA 701-51234567-3-89 DEVOLUCION,50.00,,2300.00',
  ].join('\n');
  const p2 = parseBankStatement({ text: csv2, fileName: 'ene2027.csv' });
  const r2 = store.importStatement(p2, { targetAccountId: r1.account.id });
  assert.equal(r2.autoClassifiedCount, 1); // credit matched Ventas; debit ignored because rule is credit-only

  const txFutureCredit = store.state.transactions.find((t) => t.glosa.includes('SIN MOTIVO'));
  const txFutureDebit = store.state.transactions.find((t) => t.glosa.includes('DEVOLUCION'));
  assert.equal(txFutureCredit.status, 'classified');
  assert.equal(txFutureCredit.categoryId, 'inc_ventas');
  assert.equal(txFutureCredit.autoCategorizedByAccount, '701-51234567-3-89');
  assert.equal(txFutureDebit.status, 'pending');
});

test('decodeQuickCodesPayload decodes Base64URL payloads from Android', () => {
  const payload = {
    v: 1,
    enabled: true,
    ts: 1798800000000,
    totalPending: 2,
    remaining: 0,
    items: [
      { id: 'qc_1', code: 'AL', at: 1798800000000 },
      { id: 'qc_2', code: 'ASU', at: 1798800060000 },
    ],
  };
  const b64url = Buffer.from(JSON.stringify(payload), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  const decoded = decodeQuickCodesPayload(b64url);
  assert.equal(decoded.enabled, true);
  assert.equal(decoded.totalPending, 2);
  assert.equal(decoded.remaining, 0);
  assert.equal(decoded.items.length, 2);
  assert.equal(decoded.items[0].code, 'AL');
  assert.equal(decoded.items[1].code, 'ASU');
});

test('matchQuickCodeForTransaction prefers code entered after payment, allows small skew, skips midnight, and avoids reuse', () => {
  const txTime = Date.parse('2026-12-20T14:20:00-04:00');
  const codes = [
    { id: 'qc_before', code: 'TR', at: txTime - 2 * 60000, matchedTxId: null },
    { id: 'qc_after', code: 'ASU', at: txTime + 4 * 60000, matchedTxId: null },
    { id: 'qc_used', code: 'TR', at: txTime + 1 * 60000, matchedTxId: 'tx_old' },
  ];
  // Prefers positive delta (+4 min) over negative delta (-2 min) and skips already matched code
  assert.equal(matchQuickCodeForTransaction(codes, { date: '2026-12-20T14:20:00-04:00' })?.id, 'qc_after');
  // Allows small negative clock skew when no post-payment code exists
  codes[1].matchedTxId = 'tx_1';
  assert.equal(matchQuickCodeForTransaction(codes, { date: '2026-12-20T14:20:00-04:00' })?.id, 'qc_before');
  // Skips statements without real time (00:00:00)
  assert.equal(matchQuickCodeForTransaction(codes, { date: '2026-12-20T00:00:00-04:00' }), null);
  // Outside window -> null
  assert.equal(matchQuickCodeForTransaction(codes, { date: '2026-12-20T18:00:00-04:00' }), null);
});

test('receiveQuickCodes deduplicates, classifies pending statement rows, and overrides glosa on future PDF/CSV imports', () => {
  store.resetToBlank();
  store.updateCategory('exp_alimentacion', { code: 'A' });
  store.updateCategory('exp_super', { code: 'SU', keywords: ['hipermaxi'] });
  store.updateCategory('exp_almuerzos', { code: 'LM', keywords: ['almuerzo'] });

  assert.equal(matchCategoryByExactCode(store.state.categories, 'alm', 'debit')?.category.id, 'exp_almuerzos');
  assert.equal(matchCategoryByExactCode(store.state.categories, 'asu', 'debit')?.category.id, 'exp_super');
  assert.equal(matchCategoryByExactCode(store.state.categories, 'asu', 'credit'), null);

  // Case 1: Statement imported BEFORE quick codes arrive (no usable glosa)
  const csv1 = [
    'Fecha,Hora,Glosa,Debito,Credito,Saldo',
    '20/12/2026,12:30:00,PAGO QR JUAN PEREZ,45.00,,955.00',
  ].join('\n');
  const p1 = parseBankStatement({ text: csv1, fileName: 'dic_t1.csv' });
  const r1 = store.importStatement(p1);
  assert.equal(r1.importedCount, 1);
  assert.equal(r1.autoClassifiedCount, 0);

  const tx1Time = Date.parse('2026-12-20T12:30:00-04:00');
  const rec = store.receiveQuickCodes({
    v: 1,
    remaining: 0,
    items: [{ id: 'qc_100', code: 'ALM', at: tx1Time + 2 * 60000 }],
  });
  assert.equal(rec.addedCount, 1);
  assert.equal(rec.matchedCount, 1);

  const tx1 = store.state.transactions[0];
  assert.equal(tx1.status, 'classified');
  assert.equal(tx1.categoryId, 'exp_almuerzos');
  assert.equal(tx1.autoCategorizedByCode, 'ALM');
  assert.equal(tx1.autoCategorizedByQuickCode, true);

  // Re-sending same ID deduplicates strictly
  const dup = store.receiveQuickCodes({
    v: 1,
    remaining: 0,
    items: [{ id: 'qc_100', code: 'ALM', at: tx1Time + 2 * 60000 }],
  });
  assert.equal(dup.addedCount, 0);
  assert.equal(dup.duplicateCount, 1);

  // Case 2: Quick code entered BEFORE voucher upload overrides misleading glosa keyword
  const tx2Time = Date.parse('2026-12-21T19:15:00-04:00');
  const rec2 = store.receiveQuickCodes({
    v: 1,
    remaining: 0,
    items: [{ id: 'qc_101', code: 'ALM', at: tx2Time + 3 * 60000 }],
  });
  assert.equal(rec2.addedCount, 1);
  assert.equal(rec2.matchedCount, 0);

  const csv2 = [
    'Fecha,Hora,Glosa,Debito,Credito,Saldo',
    '21/12/2026,19:15:00,PAGO QR HIPERMAXI MOTIVO FIJO,60.00,,895.00',
  ].join('\n');
  const p2 = parseBankStatement({ text: csv2, fileName: 'dic_t2.csv' });
  const r2 = store.importStatement(p2, { targetAccountId: r1.account.id });
  assert.equal(r2.autoClassifiedCount, 1);

  const tx2 = store.state.transactions.find((t) => t.amount === 60);
  assert.equal(tx2.status, 'classified');
  assert.equal(tx2.categoryId, 'exp_almuerzos'); // quick code ALM overrides glosa keyword "hipermaxi"
  assert.equal(tx2.autoCategorizedByCode, 'ALM');
  assert.equal(tx2.autoCategorizedByQuickCode, true);
  assert.equal(store.state.quickCodes.find((q) => q.id === 'qc_101').matchedTxId, tx2.id);
});
