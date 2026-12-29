/**
 * parser.js — Escáner y verificador matemático de extractos bancarios de Bolivia.
 * Soporta:
 *   1. Banco de Crédito BCP Bolivia (PDF "Extracto de Cuenta por Mes" con coordenadas X/Y y multilínea).
 *   2. Banco Ganadero Bolivia — GanaMóvil / GanaNet (PDF con columnas Débito/Crédito + verificación por saldo).
 *   3. Extractos genéricos PDF de otros bancos bolivianos (BNB, BMSC, BISA, Unión, Económico, BancoSol, FIE).
 *   4. Archivos CSV / TSV / TXT exportados de banca por internet.
 *
 * Calcula y audita matemáticamente:
 *   Saldo Inicial + ∑ Créditos − ∑ Débitos = Saldo Final
 * y verifica fila por fila el saldo corrido (runningBalance).
 */

import { BOLIVIAN_BANKS, getBankMeta, round2 } from './models.js';

const MONTHS_ES = {
  enero: 1, ene: 1,
  febrero: 2, feb: 2,
  marzo: 3, mar: 3,
  abril: 4, abr: 4,
  mayo: 5, may: 5,
  junio: 6, jun: 6,
  julio: 7, jul: 7,
  agosto: 8, ago: 8,
  septiembre: 9, setiembre: 9, sep: 9, set: 9,
  octubre: 10, oct: 10,
  noviembre: 11, nov: 11,
  diciembre: 12, dic: 12,
};

const ATM_RX = /\b(cajero|atm|dispensador|retiro\s+(?:en\s+)?efectivo|retiro\s+cajero)\b/i;

function stripAccents(str) {
  return String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function normalizeGlosaKey(glosa) {
  return stripAccents(String(glosa || '').toLowerCase())
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function detectAtmWithdrawal(glosa, channel = '') {
  return ATM_RX.test(`${glosa || ''} ${channel || ''}`);
}

/**
 * Convierte cadenas numéricas en formato US (`1,234.56`), boliviano/europeo (`1.234,56`)
 * o contable `(15.00)` a número redondeado a 2 decimales.
 */
export function parseStatementNumber(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? round2(raw) : null;
  let s = String(raw).trim();
  if (!s || s === '-' || s === '—' || s === '--') return null;

  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  s = s.replace(/\b(?:Bs\.?|BOB|USD|\$us|US\$|\$)\b/gi, '').replace(/\s+/g, '').trim();
  if (s.startsWith('-')) {
    negative = true;
    s = s.slice(1);
  } else if (s.startsWith('+')) {
    s = s.slice(1);
  }
  s = s.replace(/[^\d.,]/g, '');
  if (!s || !/\d/.test(s)) return null;

  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');

  if (lastComma !== -1 && lastDot !== -1) {
    if (lastComma > lastDot) {
      // Formato boliviano/europeo: 1.234,56
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      // Formato US: 1,234.56
      s = s.replace(/,/g, '');
    }
  } else if (lastComma !== -1) {
    const afterComma = s.length - lastComma - 1;
    if (afterComma === 1 || afterComma === 2) {
      s = s.replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (lastDot !== -1) {
    const dots = (s.match(/\./g) || []).length;
    const afterDot = s.length - lastDot - 1;
    if (dots > 1 || (afterDot === 3 && /^\d{1,3}\.\d{3}$/.test(s))) {
      s = s.replace(/\./g, '');
    }
  }

  const num = Number(s);
  if (!Number.isFinite(num)) return null;
  return round2(negative ? -num : num);
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function validCalendarDate(year, month, day) {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

/**
 * Parsea fechas `DDMMYYYY`, `DD/MM/YYYY`, `DD-MM-YYYY` o `YYYY-MM-DD` con hora opcional.
 * Siempre adjunta el huso horario de Bolivia (`-04:00`) para evitar desfases de día.
 */
export function parseStatementDate(dateStr, timeStr = '00:00:00') {
  const s = String(dateStr || '').trim();
  let yyyy = 0; let mm = 0; let dd = 0;

  let m = s.match(/^(\d{2})(\d{2})(\d{4})$/);
  if (m) {
    dd = Number(m[1]); mm = Number(m[2]); yyyy = Number(m[3]);
  } else if ((m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/))) {
    dd = Number(m[1]); mm = Number(m[2]); yyyy = Number(m[3]);
    if (yyyy < 100) yyyy += 2000;
  } else if ((m = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:[ T](\d{2}:\d{2}(?::\d{2})?))?$/))) {
    yyyy = Number(m[1]); mm = Number(m[2]); dd = Number(m[3]);
    if (m[4] && (!timeStr || timeStr === '00:00:00')) timeStr = m[4];
  } else {
    return null;
  }

  if (!validCalendarDate(yyyy, mm, dd)) return null;

  let hh = 0; let min = 0; let sec = 0;
  const tm = String(timeStr || '').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (tm) {
    hh = Math.min(23, Math.max(0, Number(tm[1])));
    min = Math.min(59, Math.max(0, Number(tm[2])));
    sec = Math.min(59, Math.max(0, Number(tm[3] || 0)));
  }

  const dateKey = `${yyyy}-${pad2(mm)}-${pad2(dd)}`;
  const time = `${pad2(hh)}:${pad2(min)}:${pad2(sec)}`;
  const iso = `${dateKey}T${time}-04:00`;
  return { iso, dateKey, time };
}

function parseCurrencyFromText(text) {
  const norm = stripAccents(String(text || '').toLowerCase());
  if (/\b(dolares|usd|\$us|us\$|moneda extranjera|me)\b/.test(norm)) return 'USD';
  if (/\b(bolivianos|bob|bs\.?|moneda nacional|mn)\b/.test(norm)) return 'BOB';
  return 'BOB';
}

function monthRangeFromLabel(label) {
  const norm = stripAccents(String(label || '').toLowerCase());
  const m = norm.match(/\b(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic)\b[\s\-\/de]+(\d{4})/);
  if (!m) return null;
  const month = MONTHS_ES[m[1]];
  const year = Number(m[2]);
  if (!month || year < 1990 || year > 2100) return null;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    periodStart: `${year}-${pad2(month)}-01`,
    periodEnd: `${year}-${pad2(month)}-${pad2(lastDay)}`,
  };
}

function isBcpLayout(text) {
  const norm = stripAccents(String(text || '').toLowerCase());
  const hasBcpTitle = /extracto de cuenta por mes/.test(norm);
  const hasBcpCols = /medio\s+atencion/.test(norm) && /nro\.?\s*cuenta/.test(norm);
  const hasBcpAcct = /\b\d{3}-\d{5,12}-\d-\d{2}\b/.test(text || '');
  return (hasBcpTitle && (hasBcpCols || hasBcpAcct)) || (hasBcpCols && hasBcpAcct);
}

function isBancoGanaderoLayout(text) {
  const norm = stripAccents(String(text || '').toLowerCase());
  const hasName = /banco ganadero|ganamovil|gananet|bg\.com\.bo/.test(norm);
  const hasCols = /saldo\s+anterior/.test(norm) && /oficina\s*\/?\s*canal|cantidad\s+debitos|expresado\s+en/.test(norm);
  return hasName || (hasCols && /nro\.?\s*de\s*cuenta/.test(norm));
}

export function detectBankFromText(text, fileName = '') {
  const combined = `${text || ''}\n${fileName || ''}`;
  if (isBcpLayout(text)) return getBankMeta('bcp');
  if (isBancoGanaderoLayout(text)) return getBankMeta('bg');

  const norm = stripAccents(combined.toLowerCase());
  for (const bank of BOLIVIAN_BANKS) {
    if (bank.code === 'generic') continue;
    if (bank.patterns.some((p) => norm.includes(stripAccents(p.toLowerCase())))) {
      return bank;
    }
  }
  return getBankMeta('generic');
}

function extractItemsInBand(items, minX, maxX) {
  return items
    .filter((it) => {
      const center = it.x + Math.min(it.width || 0, 20) * 0.25;
      return center >= minX && center < maxX;
    })
    .sort((a, b) => a.x - b.x)
    .map((it) => it.str.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sortRowsAndResolveOrder(rows, openingBalance) {
  if (rows.length <= 1) return rows.slice();
  const first = rows[0];
  const last = rows[rows.length - 1];
  const tFirst = new Date(first.date).getTime();
  const tLast = new Date(last.date).getTime();

  // Si los timestamps ya están claramente ascendentes o descendentes
  if (tFirst < tLast) return rows.slice();
  if (tFirst > tLast) return rows.slice().reverse();

  // Si todas las filas son del mismo segundo, probar orden directo vs inverso contra Saldo Inicial
  if (openingBalance !== null && openingBalance !== undefined) {
    const matchesFirst = (candidate) => {
      if (candidate.runningBalance === null || candidate.runningBalance === undefined) return false;
      const signed = candidate.direction === 'debit' ? -candidate.amount : candidate.amount;
      return Math.abs(round2(openingBalance + signed) - candidate.runningBalance) <= 0.01;
    };
    if (!matchesFirst(first) && matchesFirst(last)) return rows.slice().reverse();
  }
  return rows.slice();
}

function resolveDirectionByBalance(prevBalance, amount, runningBalance) {
  if (prevBalance === null || prevBalance === undefined) return null;
  if (runningBalance === null || runningBalance === undefined) return null;
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const ifDebit = Math.abs(round2(prevBalance - amount) - runningBalance) <= 0.015;
  const ifCredit = Math.abs(round2(prevBalance + amount) - runningBalance) <= 0.015;
  if (ifDebit && !ifCredit) return 'debit';
  if (ifCredit && !ifDebit) return 'credit';
  return null;
}

function guessDirectionByKeyword(text) {
  const norm = stripAccents(String(text || '').toLowerCase());
  if (/\b(abono|deposito|acreditacion|interesganado|interes\s+ganado|ingreso|sueldo|transferencia\s+recibida|qr\s+recibido|devolucion|reversion|reembolso)\b/.test(norm)) {
    return 'credit';
  }
  if (/\b(debito|retiro|compra|pago|consumo|comision|cargo|envio|transferencia\s+enviada|qr\s+pagado|itf|mantenimiento|seguro)\b/.test(norm)) {
    return 'debit';
  }
  return 'debit';
}

/* ============================================================================
   Parser 1: Banco de Crédito BCP Bolivia (PDF "Extracto de Cuenta por Mes")
   ============================================================================ */

const BCP_STOP_RX = /^(?:Resumen de Saldos|Principales Movimientos|Distribuci[oó]n por Categor[ií]a|Observaciones y Recomendaciones|Esta informaci[oó]n est[aá] sujeta|Variaci[oó]n de Saldos)/i;
const BCP_IGNORE_RX = /^P[aá]gina\s+\d+\s+de\s+\d+/i;

function parseBcpMetadata(text) {
  const clean = String(text || '');
  const accountMatch = clean.match(/Nro\.?\s*Cuenta\s*:\s*([0-9A-Za-z\-]+)/i);
  const periodMatch = clean.match(/Periodo\s*:\s*([A-Za-zÁÉÍÓÚáéíóúñÑ]+\s+\d{4}|\d{2}[\/\-]\d{2}[\/\-]\d{4}\s*(?:al|-|a)\s*\d{2}[\/\-]\d{2}[\/\-]\d{4})/i);
  const holderMatch = clean.match(/Cliente\s*:\s*(.+?)(?:\s+Moneda\s*:|\n|$)/i);
  const currencyMatch = clean.match(/Moneda\s*:\s*([A-Za-zÁÉÍÓÚáéíóúñÑ$ ]+?)(?:\n|$)/i);
  const openingMatch = clean.match(/Saldo\s+Inicial\s*:\s*([\-+]?\(?[\d.,]+\)?)/i);
  const closingMatch = clean.match(/Saldo\s+Final\s*:\s*([\-+]?\(?[\d.,]+\)?)/i);
  const typeMatch = clean.match(/Tipo\s+Cuenta\s*:\s*(.+?)(?:\n|$)/i);

  const periodLabel = periodMatch ? periodMatch[1].trim() : '';
  const periodRange = monthRangeFromLabel(periodLabel) || {};

  return {
    accountNumber: accountMatch ? accountMatch[1].trim() : '',
    accountType: typeMatch ? typeMatch[1].trim() : 'Caja de Ahorro',
    holderName: holderMatch ? holderMatch[1].trim() : '',
    currency: currencyMatch ? parseCurrencyFromText(currencyMatch[1]) : parseCurrencyFromText(clean),
    periodLabel,
    periodStart: periodRange.periodStart || '',
    periodEnd: periodRange.periodEnd || '',
    openingBalance: openingMatch ? parseStatementNumber(openingMatch[1]) : null,
    declaredClosingBalance: closingMatch ? parseStatementNumber(closingMatch[1]) : null,
    declaredLiveBalance: null,
    declaredDebitCount: null,
    declaredCreditCount: null,
  };
}

function detectBcpColumns(headerLine) {
  if (!headerLine || !Array.isArray(headerLine.items)) return null;
  const findX = (rx) => {
    const it = headerLine.items.find((x) => rx.test(stripAccents(x.str.toLowerCase())));
    return it ? it.x : null;
  };
  const fechaX = findX(/fecha/);
  const horaX = findX(/hora/);
  const descX = findX(/descrip/);
  const medioX = findX(/medio|atencion/);
  const lugarX = findX(/lugar/);
  const montoX = findX(/monto/);
  const saldoX = findX(/saldo/);
  if (fechaX === null || descX === null || montoX === null) return null;

  return {
    fechaStart: 0,
    horaStart: horaX !== null ? (fechaX + horaX) * 0.5 + 10 : descX - 65,
    descStart: horaX !== null ? horaX + 42 : descX - 60,
    medioStart: medioX !== null ? medioX - 42 : descX + 120,
    lugarStart: lugarX !== null ? lugarX - 60 : (medioX !== null ? medioX + 90 : montoX - 150),
    montoStart: montoX - 15,
    saldoStart: saldoX !== null ? saldoX - 12 : montoX + 55,
  };
}

export function parseBcpStatement(pdfDoc, plainText, fileName = '') {
  const bank = getBankMeta('bcp');
  const meta = parseBcpMetadata(plainText);
  const rows = [];

  if (pdfDoc && Array.isArray(pdfDoc.pages) && pdfDoc.pages.length > 0) {
    let cols = null;
    let inTable = false;
    let stopped = false;

    for (const page of pdfDoc.pages) {
      if (stopped) break;
      for (const line of page.lines) {
        const text = line.text.trim();
        if (!text || BCP_IGNORE_RX.test(text)) continue;

        if (BCP_STOP_RX.test(text)) {
          if (inTable || rows.length > 0) {
            stopped = true;
            break;
          }
          continue;
        }

        const norm = stripAccents(text.toLowerCase());
        if (/\bfecha\b/.test(norm) && /\bdescrip/.test(norm) && /\bmonto\b/.test(norm) && /\bsaldo\b/.test(norm)) {
          cols = detectBcpColumns(line) || cols;
          inTable = true;
          continue;
        }

        if (!inTable) continue;

        const firstItem = line.items[0];
        const dateToken = firstItem ? firstItem.str.trim() : '';
        const isDateRow = /^(\d{8}|\d{2}[\/\-]\d{2}[\/\-]\d{4})$/.test(dateToken) && firstItem.x < 120;

        if (isDateRow) {
          const timeToken = cols
            ? extractItemsInBand(line.items, cols.horaStart, cols.descStart)
            : (line.items[1]?.str || '00:00:00');
          const parsedDate = parseStatementDate(dateToken, timeToken || '00:00:00');
          if (!parsedDate) continue;

          let glosa = '';
          let channel = '';
          let location = '';
          let montoStr = '';
          let saldoStr = '';

          if (cols) {
            glosa = extractItemsInBand(line.items, cols.descStart, cols.medioStart);
            channel = extractItemsInBand(line.items, cols.medioStart, cols.lugarStart);
            location = extractItemsInBand(line.items, cols.lugarStart, cols.montoStart);
            montoStr = extractItemsInBand(line.items, cols.montoStart, cols.saldoStart);
            saldoStr = extractItemsInBand(line.items, cols.saldoStart, Infinity);
          } else {
            const tailNums = text.match(/([\-+]?\d[\d.,]*)\s+([\-+]?\d[\d.,]*)\s*$/);
            montoStr = tailNums ? tailNums[1] : '';
            saldoStr = tailNums ? tailNums[2] : '';
            glosa = text.replace(/^(\d{8}|\d{2}[\/\-]\d{2}[\/\-]\d{4})\s+(\d{2}:\d{2}:\d{2})?\s*/, '');
            if (tailNums) glosa = glosa.slice(0, glosa.lastIndexOf(tailNums[0])).trim();
          }

          const signedMonto = parseStatementNumber(montoStr);
          const runningBalance = parseStatementNumber(saldoStr);
          if (signedMonto === null || signedMonto === 0) continue;

          rows.push({
            date: parsedDate.iso,
            dateKey: parsedDate.dateKey,
            time: parsedDate.time,
            amount: Math.abs(signedMonto),
            direction: signedMonto < 0 ? 'debit' : 'credit',
            runningBalance,
            glosa: glosa || 'Movimiento bancario',
            channel,
            location,
            txRef: '',
            isAtmWithdrawal: detectAtmWithdrawal(glosa, channel),
          });
        } else if (rows.length > 0 && cols) {
          // Línea de continuación (descripción, medio o lugar multilínea)
          const extraDesc = extractItemsInBand(line.items, cols.descStart, cols.medioStart);
          const extraMedio = extractItemsInBand(line.items, cols.medioStart, cols.lugarStart);
          const extraLugar = extractItemsInBand(line.items, cols.lugarStart, cols.montoStart);
          const hasAmount = extractItemsInBand(line.items, cols.montoStart, Infinity);
          if (!hasAmount && (extraDesc || extraMedio || extraLugar)) {
            const lastRow = rows[rows.length - 1];
            if (extraDesc) {
              lastRow.glosa = `${lastRow.glosa} ${extraDesc}`.replace(/\s+/g, ' ').trim();
            }
            if (extraMedio) {
              lastRow.channel = `${lastRow.channel} ${extraMedio}`.replace(/\s+/g, ' ').trim();
            }
            if (extraLugar) {
              lastRow.location = `${lastRow.location} ${extraLugar}`.replace(/\s+/g, ' ').trim();
            }
            lastRow.isAtmWithdrawal = detectAtmWithdrawal(lastRow.glosa, lastRow.channel);
          }
        }
      }
    }
  } else {
    // Fallback de texto plano (útil para pruebas o texto pegado sin coordenadas)
    const lines = String(plainText || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    let inTable = false;
    for (const line of lines) {
      if (BCP_STOP_RX.test(line)) {
        if (inTable || rows.length > 0) break;
        continue;
      }
      if (BCP_IGNORE_RX.test(line)) continue;
      const norm = stripAccents(line.toLowerCase());
      if (/\bfecha\b/.test(norm) && /\bdescrip/.test(norm) && /\bmonto\b/.test(norm) && /\bsaldo\b/.test(norm)) {
        inTable = true;
        continue;
      }
      if (!inTable) continue;

      const rowMatch = line.match(/^(\d{8}|\d{2}[\/\-]\d{2}[\/\-]\d{4})\s+(\d{2}:\d{2}(?::\d{2})?)\s+(.+?)\s+([\-+]?\(?[\d.,]+\)?)\s+([\-+]?\(?[\d.,]+\)?)$/);
      if (rowMatch) {
        const parsedDate = parseStatementDate(rowMatch[1], rowMatch[2]);
        const signedMonto = parseStatementNumber(rowMatch[4]);
        const runningBalance = parseStatementNumber(rowMatch[5]);
        if (!parsedDate || signedMonto === null || signedMonto === 0) continue;
        const glosa = rowMatch[3].replace(/\s+/g, ' ').trim();
        rows.push({
          date: parsedDate.iso,
          dateKey: parsedDate.dateKey,
          time: parsedDate.time,
          amount: Math.abs(signedMonto),
          direction: signedMonto < 0 ? 'debit' : 'credit',
          runningBalance,
          glosa,
          channel: '',
          location: '',
          txRef: '',
          isAtmWithdrawal: detectAtmWithdrawal(glosa),
        });
      } else if (rows.length > 0) {
        const lastRow = rows[rows.length - 1];
        lastRow.glosa = `${lastRow.glosa} ${line}`.replace(/\s+/g, ' ').trim();
        lastRow.isAtmWithdrawal = detectAtmWithdrawal(lastRow.glosa);
      }
    }
  }

  const ordered = sortRowsAndResolveOrder(rows, meta.openingBalance);
  return finalizeParsedStatement({
    bank,
    fileName,
    format: 'bcp_pdf',
    ...meta,
    rows: ordered,
  });
}

/* ============================================================================
   Parser 2: Banco Ganadero Bolivia (GanaMóvil / GanaNet PDF)
   ============================================================================ */

const BG_STOP_RX = /^(?:SALDO\s+ACTUAL|CANTIDAD\s+D[ÉE]BITOS|CANTIDAD\s+CR[ÉE]DITOS|TOTAL\s+D[ÉE]BITOS|TOTAL\s+CR[ÉE]DITOS|RESUMEN\s+DE\s+MOVIMIENTOS|Este\s+documento\s+es\s+de\s+car[aá]cter)/i;
const BG_IGNORE_RX = /^(?:P[aá]gina\s+\d+|Page\s+\d+|\d+\s*\/\s*\d+$|Banco\s+Ganadero)/i;

function parseBgMetadata(text) {
  const clean = String(text || '');
  const accountMatch = clean.match(/NRO\.?\s*(?:DE\s*)?CUENTA\s*:?\s*([0-9A-Za-z\-]+)/i);
  const currencyMatch = clean.match(/EXPRESADO\s+EN\s+([A-Za-zÁÉÍÓÚáéíóúñÑ ]+?)(?:\n|$)/i);
  const periodMatch = clean.match(/PERIODO\s*:?\s*(\d{2}[\/\-]\d{2}[\/\-]\d{4})\s*(?:al|-|a)\s*(\d{2}[\/\-]\d{2}[\/\-]\d{4})/i);
  const openingMatch = clean.match(/SALDO\s+(?:ANTERIOR|INICIAL)\s*:?\s*([\-+]?\(?[\d.,]+\)?)/i);
  const liveMatch = clean.match(/SALDO\s+ACTUAL\s*:?\s*([\-+]?\(?[\d.,]+\)?)/i);
  const debCntMatch = clean.match(/CANTIDAD\s+(?:DE\s+)?D[ÉE]BITOS\s*:?\s*(\d+)/i);
  const credCntMatch = clean.match(/CANTIDAD\s+(?:DE\s+)?CR[ÉE]DITOS\s*:?\s*(\d+)/i);

  const pStart = periodMatch ? parseStatementDate(periodMatch[1]) : null;
  const pEnd = periodMatch ? parseStatementDate(periodMatch[2]) : null;

  return {
    accountNumber: accountMatch ? accountMatch[1].trim() : '',
    accountType: 'Caja de Ahorro',
    holderName: '',
    currency: currencyMatch ? parseCurrencyFromText(currencyMatch[1]) : parseCurrencyFromText(clean),
    periodLabel: periodMatch ? `${periodMatch[1]} al ${periodMatch[2]}` : '',
    periodStart: pStart ? pStart.dateKey : '',
    periodEnd: pEnd ? pEnd.dateKey : '',
    openingBalance: openingMatch ? parseStatementNumber(openingMatch[1]) : null,
    declaredClosingBalance: null, // Se fija con el saldo de la última fila cronológica
    declaredLiveBalance: liveMatch ? parseStatementNumber(liveMatch[1]) : null,
    declaredDebitCount: debCntMatch ? Number(debCntMatch[1]) : null,
    declaredCreditCount: credCntMatch ? Number(credCntMatch[1]) : null,
  };
}

function detectBgColumns(headerLine) {
  if (!headerLine || !Array.isArray(headerLine.items)) return null;
  const findCol = (rx) => {
    const it = headerLine.items.find((x) => rx.test(stripAccents(x.str.toLowerCase())));
    return it ? { x: it.x, center: it.x + (it.width || 0) / 2 } : null;
  };
  const fecha = findCol(/fecha/);
  const debito = findCol(/debito|cargo|retiro/);
  const credito = findCol(/credito|abono|deposito/);
  const saldo = findCol(/saldo/);
  if (!fecha || (!debito && !credito) || !saldo) return null;

  return {
    debitoCenter: debito ? debito.center : null,
    creditoCenter: credito ? credito.center : null,
    debitStart: debito ? debito.x - 18 : credito.x - 80,
    saldoStart: saldo.x - 18,
  };
}

function parseBgRowTextFallback(lineText) {
  // Extraer fecha + hora opcional al inicio
  const head = lineText.match(/^(\d{2}[\/\-]\d{2}[\/\-]\d{4})\s+(\d{2}:\d{2}(?::\d{2})?)?\s*(.*)$/);
  if (!head) return null;
  const parsedDate = parseStatementDate(head[1], head[2] || '00:00:00');
  if (!parsedDate) return null;

  let rest = head[3].trim();
  const trailingNums = [];
  while (trailingNums.length < 2) {
    const m = rest.match(/\s+([\-+]?\(?[\d]{1,3}(?:[.,]\d{3})*(?:[.,]\d{2})?\)?|[\-+]?\d+[.,]\d{2})$/);
    if (!m) break;
    trailingNums.unshift(m[1]);
    rest = rest.slice(0, m.index).trim();
  }
  if (trailingNums.length < 2) return null;

  const runningBalance = parseStatementNumber(trailingNums[trailingNums.length - 1]);
  const rawAmt = parseStatementNumber(trailingNums[trailingNums.length - 2]);
  if (rawAmt === null || rawAmt === 0) return null;

  // Separar canal / transacción si vienen al inicio
  let channel = '';
  let txRef = '';
  let glosa = rest;
  const metaMatch = rest.match(/^([A-Z0-9]{2,}(?:\/[A-Z0-9]{2,})+)\s+(\d{5,15})\s+(.*)$/);
  if (metaMatch) {
    channel = metaMatch[1].trim();
    txRef = metaMatch[2].trim();
    glosa = metaMatch[3].trim();
  } else {
    const refOnly = rest.match(/^(\d{6,15})\s+(.*)$/);
    if (refOnly) {
      txRef = refOnly[1].trim();
      glosa = refOnly[2].trim();
    }
  }

  return {
    date: parsedDate.iso,
    dateKey: parsedDate.dateKey,
    time: parsedDate.time,
    amount: Math.abs(rawAmt),
    rawSigned: rawAmt,
    columnDirection: null,
    runningBalance,
    glosa: glosa || 'Movimiento bancario',
    channel,
    location: '',
    txRef,
  };
}

export function parseBancoGanaderoStatement(pdfDoc, plainText, fileName = '') {
  const bank = getBankMeta('bg');
  const meta = parseBgMetadata(plainText);
  const rawRows = [];

  const flushBlock = (block, cols) => {
    if (!block || !block.lines.length) return;
    let parsed = parseBgRowTextFallback(block.lines[0]);
    if (parsed) {
      if (block.lines.length > 1) {
        parsed.glosa = `${parsed.glosa} ${block.lines.slice(1).join(' ')}`.replace(/\s+/g, ' ').trim();
      }
    } else {
      parsed = parseBgRowTextFallback(block.lines.join(' '));
    }
    if (!parsed) return;

    if (cols && cols.debitoCenter !== null && cols.creditoCenter !== null && block.items.length > 0) {
      const numericItems = block.items.filter((it) => (
        it.x >= cols.debitStart
        && it.x < cols.saldoStart
        && parseStatementNumber(it.str) !== null
        && parseStatementNumber(it.str) !== 0
      ));
      if (numericItems.length === 1) {
        const itemCenter = numericItems[0].x + (numericItems[0].width || 0) / 2;
        const dDeb = Math.abs(itemCenter - cols.debitoCenter);
        const dCred = Math.abs(itemCenter - cols.creditoCenter);
        parsed.columnDirection = dDeb <= dCred ? 'debit' : 'credit';
      }
    }
    rawRows.push(parsed);
  };

  if (pdfDoc && Array.isArray(pdfDoc.pages) && pdfDoc.pages.length > 0) {
    let cols = null;
    let inTable = false;
    let currentBlock = null;

    for (const page of pdfDoc.pages) {
      for (const line of page.lines) {
        const text = line.text.trim();
        if (!text || BG_IGNORE_RX.test(text)) continue;

        if (BG_STOP_RX.test(text)) {
          flushBlock(currentBlock, cols);
          currentBlock = null;
          if (rawRows.length > 0) inTable = false;
          continue;
        }

        const norm = stripAccents(text.toLowerCase());
        if (/\bfecha\b/.test(norm) && /\bsaldo\b/.test(norm) && (/debito|credito/.test(norm))) {
          flushBlock(currentBlock, cols);
          currentBlock = null;
          cols = detectBgColumns(line) || cols;
          inTable = true;
          continue;
        }

        if (!inTable && !/^\d{2}[\/\-]\d{2}[\/\-]\d{4}\b/.test(text)) continue;

        if (/^\d{2}[\/\-]\d{2}[\/\-]\d{4}\b/.test(text)) {
          flushBlock(currentBlock, cols);
          inTable = true;
          currentBlock = { lines: [text], items: Array.isArray(line.items) ? line.items.slice() : [] };
        } else if (currentBlock && inTable) {
          currentBlock.lines.push(text);
          if (Array.isArray(line.items)) currentBlock.items.push(...line.items);
        }
      }
      flushBlock(currentBlock, cols);
      currentBlock = null;
    }
  } else {
    const lines = String(plainText || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    let inTable = false;
    let currentBlock = null;
    for (const line of lines) {
      if (BG_STOP_RX.test(line)) {
        flushBlock(currentBlock, null);
        currentBlock = null;
        if (rawRows.length > 0) inTable = false;
        continue;
      }
      if (BG_IGNORE_RX.test(line)) continue;
      const norm = stripAccents(line.toLowerCase());
      if (/\bfecha\b/.test(norm) && /\bsaldo\b/.test(norm) && /debito|credito/.test(norm)) {
        flushBlock(currentBlock, null);
        currentBlock = null;
        inTable = true;
        continue;
      }
      if (/^\d{2}[\/\-]\d{2}[\/\-]\d{4}\b/.test(line)) {
        flushBlock(currentBlock, null);
        inTable = true;
        currentBlock = { lines: [line], items: [] };
      } else if (inTable && currentBlock) {
        currentBlock.lines.push(line);
      }
    }
    flushBlock(currentBlock, null);
  }

  // Normalizar orden cronológico
  const ordered = sortRowsAndResolveOrder(
    rawRows.map((r) => ({ ...r, direction: r.columnDirection || guessDirectionByKeyword(r.glosa) })),
    meta.openingBalance
  );

  // Resolver signo exacto usando recurrencia matemática del saldo corrido
  let prevSaldo = meta.openingBalance;
  const resolved = ordered.map((row) => {
    const byMath = resolveDirectionByBalance(prevSaldo, row.amount, row.runningBalance);
    let direction = byMath || row.columnDirection || (row.rawSigned < 0 ? 'debit' : guessDirectionByKeyword(row.glosa));
    prevSaldo = row.runningBalance !== null ? row.runningBalance : (prevSaldo !== null ? round2(prevSaldo + (direction === 'credit' ? row.amount : -row.amount)) : null);
    return {
      date: row.date,
      dateKey: row.dateKey,
      time: row.time,
      amount: row.amount,
      direction,
      runningBalance: row.runningBalance,
      glosa: row.glosa,
      channel: row.channel,
      location: row.location,
      txRef: row.txRef,
      isAtmWithdrawal: detectAtmWithdrawal(row.glosa, row.channel),
    };
  });

  // Para Banco Ganadero, el cierre exacto del periodo es el último runningBalance (NO SALDO ACTUAL en vivo)
  const periodClosing = resolved.length > 0 && resolved[resolved.length - 1].runningBalance !== null
    ? resolved[resolved.length - 1].runningBalance
    : meta.openingBalance;

  return finalizeParsedStatement({
    bank,
    fileName,
    format: 'bg_pdf',
    ...meta,
    declaredClosingBalance: periodClosing,
    rows: resolved,
  });
}

/* ============================================================================
   Parser 3: CSV / TSV genérico (exportaciones web de bancos bolivianos)
   ============================================================================ */

function detectDelimiter(lines) {
  const sample = lines.slice(0, 10).join('\n');
  const counts = [
    { d: ';', c: (sample.match(/;/g) || []).length },
    { d: '\t', c: (sample.match(/\t/g) || []).length },
    { d: ',', c: (sample.match(/,/g) || []).length },
  ].sort((a, b) => b.c - a.c);
  return counts[0].c > 0 ? counts[0].d : ',';
}

function splitCsvLine(line, delimiter) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function parseGenericCsvStatement(text, fileName = '') {
  const raw = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
  const bank = detectBankFromText(raw, fileName);
  const delimiter = detectDelimiter(lines);

  let accountNumber = '';
  let currency = parseCurrencyFromText(raw);
  let openingBalance = null;
  let declaredClosingBalance = null;

  let headerIdx = -1;
  let colMap = null;

  for (let i = 0; i < Math.min(lines.length, 25); i += 1) {
    const cells = splitCsvLine(lines[i], delimiter);
    const normCells = cells.map((c) => stripAccents(c.toLowerCase()));

    if (headerIdx === -1) {
      const joined = lines[i];
      if (!accountNumber) {
        const am = joined.match(/(?:nro\.?\s*(?:de\s*)?cuenta|cuenta)\s*[:;,]\s*([0-9A-Za-z\-]+)/i);
        if (am) accountNumber = am[1].trim();
      }
      if (openingBalance === null) {
        const om = joined.match(/saldo\s*(?:inicial|anterior)\s*[:;,]\s*\"?([\-+]?\(?[\d.,]+\)?)\"?/i);
        if (om) openingBalance = parseStatementNumber(om[1]);
      }
      if (declaredClosingBalance === null) {
        const cm = joined.match(/saldo\s*(?:final|cierre)\s*[:;,]\s*\"?([\-+]?\(?[\d.,]+\)?)\"?/i);
        if (cm) declaredClosingBalance = parseStatementNumber(cm[1]);
      }

      const dateIdx = normCells.findIndex((c) => /\b(fecha|date)\b/.test(c));
      const hasDesc = normCells.some((c) => /descrip|glosa|detalle|concepto|referencia/.test(c));
      const hasMoney = normCells.some((c) => /monto|importe|debito|credito|cargo|abono|retiro|deposito|salida|entrada/.test(c));
      if (dateIdx !== -1 && (hasDesc || hasMoney)) {
        headerIdx = i;
        colMap = {
          date: dateIdx,
          time: normCells.findIndex((c) => /\b(hora|time)\b/.test(c)),
          glosa: normCells.findIndex((c) => /descrip|glosa|detalle|concepto/.test(c)),
          channel: normCells.findIndex((c) => /canal|oficina|medio/.test(c)),
          location: normCells.findIndex((c) => /lugar|agencia|sucursal/.test(c)),
          txRef: normCells.findIndex((c) => /referencia|transaccion|nro|operacion|documento|comprobante/.test(c)),
          debit: normCells.findIndex((c) => /debito|cargo|retiro|salida|egreso/.test(c)),
          credit: normCells.findIndex((c) => /credito|abono|deposito|entrada|ingreso/.test(c)),
          amount: normCells.findIndex((c) => /\b(monto|importe|amount|valor)\b/.test(c)),
          balance: normCells.findIndex((c) => /saldo|balance/.test(c)),
        };
      }
    }
  }

  if (headerIdx === -1 || !colMap) {
    throw new Error('No se encontraron encabezados de columnas (Fecha, Descripción, Monto/Débito/Crédito) en el archivo CSV.');
  }

  const rows = [];
  for (let i = headerIdx + 1; i < lines.length; i += 1) {
    const cells = splitCsvLine(lines[i], delimiter);
    const dateVal = cells[colMap.date] || '';
    const timeVal = colMap.time >= 0 ? (cells[colMap.time] || '00:00:00') : '00:00:00';
    const parsedDate = parseStatementDate(dateVal, timeVal);
    if (!parsedDate) continue;

    const debit = colMap.debit >= 0 ? parseStatementNumber(cells[colMap.debit]) : null;
    const credit = colMap.credit >= 0 ? parseStatementNumber(cells[colMap.credit]) : null;
    const signedAmt = colMap.amount >= 0 ? parseStatementNumber(cells[colMap.amount]) : null;
    const runningBalance = colMap.balance >= 0 ? parseStatementNumber(cells[colMap.balance]) : null;

    let amount = null;
    let direction = 'debit';
    if (debit !== null && debit !== 0 && (credit === null || credit === 0)) {
      amount = Math.abs(debit);
      direction = 'debit';
    } else if (credit !== null && credit !== 0 && (debit === null || debit === 0)) {
      amount = Math.abs(credit);
      direction = 'credit';
    } else if (signedAmt !== null && signedAmt !== 0) {
      amount = Math.abs(signedAmt);
      direction = signedAmt < 0 ? 'debit' : 'credit';
    } else {
      continue;
    }

    const glosa = (colMap.glosa >= 0 ? cells[colMap.glosa] : '') || 'Movimiento bancario';
    const channel = colMap.channel >= 0 ? (cells[colMap.channel] || '') : '';
    const location = colMap.location >= 0 ? (cells[colMap.location] || '') : '';
    const txRef = colMap.txRef >= 0 ? (cells[colMap.txRef] || '') : '';

    rows.push({
      date: parsedDate.iso,
      dateKey: parsedDate.dateKey,
      time: parsedDate.time,
      amount,
      direction,
      runningBalance,
      glosa: glosa.replace(/\s+/g, ' ').trim(),
      channel: channel.trim(),
      location: location.trim(),
      txRef: txRef.trim(),
      isAtmWithdrawal: detectAtmWithdrawal(glosa, channel),
    });
  }

  const ordered = sortRowsAndResolveOrder(rows, openingBalance);
  if (openingBalance === null && ordered.length > 0 && ordered[0].runningBalance !== null) {
    const first = ordered[0];
    openingBalance = round2(first.runningBalance - (first.direction === 'credit' ? first.amount : -first.amount));
  }
  if (declaredClosingBalance === null && ordered.length > 0 && ordered[ordered.length - 1].runningBalance !== null) {
    declaredClosingBalance = ordered[ordered.length - 1].runningBalance;
  }

  return finalizeParsedStatement({
    bank,
    fileName,
    format: 'csv',
    accountNumber,
    accountType: 'Cuenta Bancaria',
    holderName: '',
    currency,
    periodLabel: '',
    periodStart: '',
    periodEnd: '',
    openingBalance,
    declaredClosingBalance,
    declaredLiveBalance: null,
    declaredDebitCount: null,
    declaredCreditCount: null,
    rows: ordered,
  });
}

/* ============================================================================
   Parser 4: PDF genérico de otros bancos bolivianos (BNB, BMSC, BISA, Unión, etc.)
   ============================================================================ */

export function parseGenericPdfStatement(pdfDoc, plainText, fileName = '') {
  const text = String(plainText || '');
  const bank = detectBankFromText(text, fileName);
  const accountMatch = text.match(/(?:nro\.?\s*(?:de\s*)?cuenta|cuenta(?:\s+nro\.?)?)\s*:?\s*([0-9A-Za-z\-]{5,})/i);
  const openingMatch = text.match(/saldo\s+(?:inicial|anterior)\s*:?\s*([\-+]?\(?[\d.,]+\)?)/i);
  const closingMatch = text.match(/saldo\s+(?:final|cierre)\s*:?\s*([\-+]?\(?[\d.,]+\)?)/i);

  const openingBalance = openingMatch ? parseStatementNumber(openingMatch[1]) : null;
  const declaredClosingBalance = closingMatch ? parseStatementNumber(closingMatch[1]) : null;

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const rawRows = [];

  for (const line of lines) {
    if (BCP_STOP_RX.test(line) || BG_STOP_RX.test(line)) break;
    const m = line.match(/^(\d{2}[\/\-]\d{2}[\/\-]\d{4}|\d{8}|\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}(?::\d{2})?)?\s*(.+?)\s+([\-+]?\(?[\d.,]+\)?)(?:\s+([\-+]?\(?[\d.,]+\)?))?$/);
    if (!m) continue;
    const parsedDate = parseStatementDate(m[1], m[2] || '00:00:00');
    if (!parsedDate) continue;
    const amt = parseStatementNumber(m[4]);
    const bal = m[5] !== undefined ? parseStatementNumber(m[5]) : null;
    if (amt === null || amt === 0) continue;
    rawRows.push({
      date: parsedDate.iso,
      dateKey: parsedDate.dateKey,
      time: parsedDate.time,
      amount: Math.abs(amt),
      rawSigned: amt,
      runningBalance: bal,
      glosa: m[3].replace(/\s+/g, ' ').trim(),
      channel: '',
      location: '',
      txRef: '',
    });
  }

  const ordered = sortRowsAndResolveOrder(
    rawRows.map((r) => ({ ...r, direction: r.rawSigned < 0 ? 'debit' : guessDirectionByKeyword(r.glosa) })),
    openingBalance
  );

  let prevSaldo = openingBalance;
  const resolved = ordered.map((row) => {
    const byMath = resolveDirectionByBalance(prevSaldo, row.amount, row.runningBalance);
    const direction = byMath || (row.rawSigned < 0 ? 'debit' : guessDirectionByKeyword(row.glosa));
    prevSaldo = row.runningBalance !== null ? row.runningBalance : (prevSaldo !== null ? round2(prevSaldo + (direction === 'credit' ? row.amount : -row.amount)) : null);
    return {
      date: row.date,
      dateKey: row.dateKey,
      time: row.time,
      amount: row.amount,
      direction,
      runningBalance: row.runningBalance,
      glosa: row.glosa,
      channel: row.channel,
      location: row.location,
      txRef: row.txRef,
      isAtmWithdrawal: detectAtmWithdrawal(row.glosa, row.channel),
    };
  });

  const inferredOpen = openingBalance !== null
    ? openingBalance
    : (resolved.length > 0 && resolved[0].runningBalance !== null
      ? round2(resolved[0].runningBalance - (resolved[0].direction === 'credit' ? resolved[0].amount : -resolved[0].amount))
      : 0);

  return finalizeParsedStatement({
    bank,
    fileName,
    format: 'generic_pdf',
    accountNumber: accountMatch ? accountMatch[1].trim() : '',
    accountType: 'Cuenta Bancaria',
    holderName: '',
    currency: parseCurrencyFromText(text),
    periodLabel: '',
    periodStart: '',
    periodEnd: '',
    openingBalance: inferredOpen,
    declaredClosingBalance: declaredClosingBalance !== null
      ? declaredClosingBalance
      : (resolved.length > 0 ? resolved[resolved.length - 1].runningBalance : inferredOpen),
    declaredLiveBalance: null,
    declaredDebitCount: null,
    declaredCreditCount: null,
    rows: resolved,
  });
}

/* ============================================================================
   Auditoría Matemática & Fingerprinting Determinista
   ============================================================================ */

export function verifyStatementMath(parsed) {
  const opening = parsed.openingBalance !== null && parsed.openingBalance !== undefined && Number.isFinite(parsed.openingBalance)
    ? round2(parsed.openingBalance)
    : 0;
  const rows = Array.isArray(parsed.rows) ? parsed.rows : [];

  let totalCredits = 0;
  let totalDebits = 0;
  let creditCount = 0;
  let debitCount = 0;
  let running = opening;
  let verifiedRowsCount = 0;
  const rowMismatches = [];

  rows.forEach((row, index) => {
    const amt = round2(Number(row.amount) || 0);
    if (row.direction === 'credit') {
      totalCredits = round2(totalCredits + amt);
      creditCount += 1;
      running = round2(running + amt);
    } else {
      totalDebits = round2(totalDebits + amt);
      debitCount += 1;
      running = round2(running - amt);
    }

    if (row.runningBalance !== null && row.runningBalance !== undefined && Number.isFinite(row.runningBalance)) {
      const diff = round2(running - row.runningBalance);
      if (Math.abs(diff) <= 0.01) {
        verifiedRowsCount += 1;
      } else {
        rowMismatches.push({
          index,
          dateKey: row.dateKey,
          glosa: row.glosa,
          expectedBalance: running,
          declaredBalance: row.runningBalance,
          difference: diff,
        });
      }
    }
  });

  const calculatedClosingBalance = round2(opening + totalCredits - totalDebits);
  const declaredClosingBalance = parsed.declaredClosingBalance !== null && parsed.declaredClosingBalance !== undefined && Number.isFinite(parsed.declaredClosingBalance)
    ? round2(parsed.declaredClosingBalance)
    : calculatedClosingBalance;
  const discrepancy = round2(calculatedClosingBalance - declaredClosingBalance);

  const debitCountMatch = parsed.declaredDebitCount !== null && parsed.declaredDebitCount !== undefined
    ? debitCount === parsed.declaredDebitCount
    : null;
  const creditCountMatch = parsed.declaredCreditCount !== null && parsed.declaredCreditCount !== undefined
    ? creditCount === parsed.declaredCreditCount
    : null;

  const verified = rowMismatches.length === 0
    && Math.abs(discrepancy) <= 0.01
    && debitCountMatch !== false
    && creditCountMatch !== false;

  return {
    openingBalance: opening,
    totalCredits,
    totalDebits,
    netDelta: round2(totalCredits - totalDebits),
    creditCount,
    debitCount,
    calculatedClosingBalance,
    declaredClosingBalance,
    discrepancy,
    verifiedRowsCount,
    rowMismatches,
    debitCountMatch,
    creditCountMatch,
    verified,
  };
}

function finalizeParsedStatement(raw) {
  const bank = raw.bank || getBankMeta('generic');
  const rows = Array.isArray(raw.rows) ? raw.rows : [];
  const accountDigits = String(raw.accountNumber || '').replace(/\D/g, '');
  const accountLast4 = accountDigits.length >= 4 ? accountDigits.slice(-4) : accountDigits;

  // Asignar fingerprint determinista por transacción (soporta 2 compras idénticas en el mismo segundo)
  const slotCounter = new Map();
  const transactions = rows.map((row) => {
    const baseKey = [
      bank.code,
      accountDigits || 'sin_cuenta',
      raw.currency || 'BOB',
      row.dateKey,
      row.time || '00:00:00',
      row.direction,
      Number(row.amount).toFixed(2),
      row.runningBalance !== null && row.runningBalance !== undefined ? Number(row.runningBalance).toFixed(2) : '',
      row.txRef || '',
      normalizeGlosaKey(row.glosa).slice(0, 160),
    ].join('|');
    const occ = (slotCounter.get(baseKey) || 0) + 1;
    slotCounter.set(baseKey, occ);
    return {
      ...row,
      amount: round2(row.amount),
      runningBalance: row.runningBalance !== null && row.runningBalance !== undefined ? round2(row.runningBalance) : null,
      fingerprint: occ > 1 ? `${baseKey}#${occ}` : baseKey,
    };
  });

  const dateKeys = transactions.map((t) => t.dateKey).filter(Boolean).sort();
  const periodStart = raw.periodStart || dateKeys[0] || '';
  const periodEnd = raw.periodEnd || dateKeys[dateKeys.length - 1] || '';

  const mathAudit = verifyStatementMath({
    openingBalance: raw.openingBalance,
    declaredClosingBalance: raw.declaredClosingBalance,
    declaredDebitCount: raw.declaredDebitCount,
    declaredCreditCount: raw.declaredCreditCount,
    rows: transactions,
  });

  const statementKey = [
    bank.code,
    accountDigits || 'sin_cuenta',
    raw.currency || 'BOB',
    periodStart,
    periodEnd,
    mathAudit.openingBalance.toFixed(2),
    mathAudit.calculatedClosingBalance.toFixed(2),
    transactions.length,
  ].join('|');

  return {
    statementKey,
    fileName: raw.fileName || 'extracto',
    format: raw.format || 'generic_pdf',
    bankCode: bank.code,
    bankName: bank.name,
    shortCode: bank.shortCode,
    color: bank.color,
    accountNumber: raw.accountNumber || '',
    accountLast4,
    accountType: raw.accountType || 'Cuenta Bancaria',
    holderName: raw.holderName || '',
    currency: raw.currency || 'BOB',
    periodLabel: raw.periodLabel || (periodStart && periodEnd ? `${periodStart} al ${periodEnd}` : ''),
    periodStart,
    periodEnd,
    openingBalance: mathAudit.openingBalance,
    declaredClosingBalance: mathAudit.declaredClosingBalance,
    calculatedClosingBalance: mathAudit.calculatedClosingBalance,
    declaredLiveBalance: raw.declaredLiveBalance ?? null,
    declaredDebitCount: raw.declaredDebitCount ?? null,
    declaredCreditCount: raw.declaredCreditCount ?? null,
    mathAudit,
    transactions,
  };
}

/**
 * Punto de entrada unificado para parsear un extracto PDF o CSV/TSV/TXT.
 */
export function parseBankStatement({ pdfDoc = null, text = '', fileName = '', fileType = 'pdf' } = {}) {
  const lower = String(fileName || '').toLowerCase();
  const isCsv = fileType === 'text' || lower.endsWith('.csv') || lower.endsWith('.tsv');
  const plainText = text || (pdfDoc ? pdfDoc.pages.map((p) => p.lines.map((l) => l.text).join('\n')).join('\n') : '');

  if (isCsv) {
    return parseGenericCsvStatement(plainText, fileName);
  }
  if (isBcpLayout(plainText)) {
    return parseBcpStatement(pdfDoc, plainText, fileName);
  }
  if (isBancoGanaderoLayout(plainText)) {
    return parseBancoGanaderoStatement(pdfDoc, plainText, fileName);
  }
  return parseGenericPdfStatement(pdfDoc, plainText, fileName);
}
