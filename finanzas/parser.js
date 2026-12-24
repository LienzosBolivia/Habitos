/**
 * parser.js — Motor de Lectura de 3 Capas para Notificaciones Bancarias de Android.
 *   - Extrae N° de cuenta/tarjeta (priorizando cuenta propia/origen).
 *   - Capa 1: Emparejamiento por app/paquete/título.
 *   - Capa 2: Monto (latino/US/enteros), moneda (Bs/$us), débito/abono, cajero/ATM y glosa.
 *   - Capa 3: Cuarentena cuando no logra entender monto o tipo de operación (conserva texto original).
 */

import { generateId, round2 } from './models.js';

export function parseLocalizedAmount(rawStr) {
  if (rawStr === null || rawStr === undefined) return NaN;
  const cleaned = String(rawStr).trim().replace(/[^\d.,]/g, '');
  if (!cleaned) return NaN;

  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  let normalized = cleaned;
  if (hasComma && hasDot) {
    normalized = cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned.replace(/,/g, '');
  } else if (hasComma) {
    const parts = cleaned.split(',');
    if (parts.length === 2 && parts[1].length <= 2) normalized = cleaned.replace(',', '.');
    else if (parts.every((p, idx) => idx === 0 || p.length === 3)) normalized = cleaned.replace(/,/g, '');
    else normalized = cleaned.replace(',', '.');
  } else if (hasDot) {
    const parts = cleaned.split('.');
    if (parts.length > 2) normalized = cleaned.replace(/\./g, '');
    else if (parts.length === 2 && parts[1].length === 3 && parts[0].length >= 1) normalized = cleaned.replace(/\./g, '');
  }

  const val = Number.parseFloat(normalized);
  return Number.isFinite(val) && val > 0 ? round2(val) : NaN;
}

function normalizeCurrency(token) {
  if (!token) return 'BOB';
  const t = String(token).toLowerCase().replace(/\./g, '').trim();
  if (t === 'usd' || t === '$us' || t === 'us$' || t === '$') return 'USD';
  return 'BOB';
}

/**
 * Extrae el número de cuenta o tarjeta propia desde el texto de una notificación bancaria.
 * Prioriza etiquetas de cuenta propia/origen sobre menciones genéricas o destino.
 */
export function extractAccountNumber(text) {
  const src = String(text || '');
  if (!src.trim()) return null;

  const patterns = [
    // 1. Etiquetas explícitas de cuenta propia/origen/debitada/acreditada
    /(?:cuenta\s+origen|tu\s+cuenta|su\s+cuenta|cuenta\s+debitada|cuenta\s+acreditada|cuenta\s+abonada|caja\s+de\s+ahorro|cuenta\s+corriente)\s*(?:n(?:ro\.?|um\.?|[°ºo.]*)\s*)?[:\-]?\s*([*xX•]{2,}[\s\-]?\d{3,6}|\d{2,6}[\-\s]\d{4,12}(?:[\-\s]\d{1,4})?|\d{6,16})/i,
    // 2. Terminada en *4821 / ****4821
    /(?:terminad[ao]\s+en|finalizad[ao]\s+en|que\s+termina\s+en)\s*[:\-]?\s*([*xX•]*\s*\d{3,6})/i,
    // 3. Genérico: cuenta N° / cta. / tarjeta
    /(?:\bcuenta\b|\bcta(?:\.|\b)|\btarjeta\b)\s*(?:n(?:ro\.?|um\.?|[°ºo.]*)\s*)?[:\-]?\s*([*xX•]{2,}[\s\-]?\d{3,6}|\d{2,6}[\-\s]\d{4,12}(?:[\-\s]\d{1,4})?|\d{6,16})/i,
    // 4. Enmascarado suelto: ****4821, XXXX4821, ••••4821
    /(?:[*xX•]{3,}[\s\-]?(\d{4}))/,
  ];

  for (let i = 0; i < patterns.length; i += 1) {
    const m = patterns[i].exec(src);
    if (!m || !m[1]) continue;
    const raw = m[1].trim().replace(/\s+/g, '');
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 3) continue;
    const last4 = digits.length >= 4 ? digits.slice(-4) : digits;
    const display = /[*xX•]/.test(raw) ? `****${last4}` : raw;
    return { display, last4, key: last4 };
  }
  return null;
}

export function matchBankNotification(notif, bankRules = []) {
  const pkg = String(notif.pkg || '').toLowerCase();
  const app = String(notif.app || '').toLowerCase();
  const title = String(notif.title || '').toLowerCase();
  const hayApp = `${pkg} ${app} ${title}`;

  for (const rule of bankRules) {
    if (rule.enabled === false) continue;
    const patterns = (rule.appPatterns || []).map((p) => String(p).trim().toLowerCase()).filter(Boolean);
    for (const pat of patterns) {
      if (pat && hayApp.includes(pat)) {
        return { rule, matchedPattern: pat };
      }
    }
  }
  return null;
}

function extractAmountAndCurrency(text, rule) {
  const attempts = [];
  if (rule && rule.amountRegex) {
    try { attempts.push(new RegExp(rule.amountRegex, 'i')); } catch { /* noop */ }
  }
  attempts.push(
    /(?:monto|importe|total|valor|por)\s*:?\s*(Bs\.?|BOB|USD|\$us|US\$|\$)\s*([0-9]{1,3}(?:[.,][0-9]{3})*(?:[.,][0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?)/i,
    /\b(Bs\.?|BOB|USD|\$us|US\$)\s*([0-9]{1,3}(?:[.,][0-9]{3})*(?:[.,][0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?)/i,
    /([0-9]{1,3}(?:[.,][0-9]{3})*(?:[.,][0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?)\s*(Bs\.?|BOB|USD|\$us|US\$)\b/i
  );

  for (const rx of attempts) {
    const m = rx.exec(text);
    if (!m) continue;
    const g1 = m[1];
    const g2 = m[2];
    if (g1 && g2) {
      const g1IsNum = /^[\d.,]+$/.test(g1.trim());
      const rawCurrency = g1IsNum ? g2 : g1;
      const rawAmount = g1IsNum ? g1 : g2;
      const amount = parseLocalizedAmount(rawAmount);
      if (Number.isFinite(amount) && amount > 0) {
        return { amount, currency: normalizeCurrency(rawCurrency), rawMatch: m[0] };
      }
    }
  }
  return null;
}

function detectCurrencyFallback(text) {
  if (/\b(?:USD|US\$|\$us)\b/i.test(text)) return 'USD';
  return 'BOB';
}

function detectDirection(textLower, rule) {
  const debitKw = ((rule && rule.debitKeywords) || ['débito', 'debito', 'retiro', 'compra', 'pago', 'consumo', 'cargo', 'pagaste', 'enviaste', 'transferencia enviada']).map((k) => k.toLowerCase().trim()).filter(Boolean);
  const creditKw = ((rule && rule.creditKeywords) || ['abono', 'depósito', 'deposito', 'ingreso', 'recibiste', 'acredit', 'transferencia recibida', 'qr recibido']).map((k) => k.toLowerCase().trim()).filter(Boolean);

  const score = (src) => {
    let debitScore = 0;
    let creditScore = 0;
    for (const kw of debitKw) if (src.includes(kw)) debitScore += 1;
    for (const kw of creditKw) if (src.includes(kw)) creditScore += 1;
    if (/(?:se\s+realiz[oó]\s+un\s+(?:d[eé]bito|pago|retiro)|has\s+pagado|consumo\s+con\s+tarjeta|te\s+debitaron)/i.test(src)) debitScore += 2;
    if (/(?:recibiste\s+(?:un|una)|se\s+(?:recibi[oó]|acredit[oó])\s+un|abono\s+(?:a|en)\s+tu\s+cuenta|te\s+transfirieron)/i.test(src)) creditScore += 2;
    return { debitScore, creditScore };
  };

  // Priorizar el texto operativo antes de "Glosa:/Concepto:/Detalle:/Referencia:" para evitar falsos empates
  const mainOnly = textLower.replace(/\b(?:glosa|concepto|detalle|descripci[oó]n|referencia)\s*[:\-][\s\S]*$/i, ' ').trim();
  const primary = score(mainOnly || textLower);
  if (primary.debitScore !== primary.creditScore) {
    return primary.debitScore > primary.creditScore ? 'debit' : 'credit';
  }
  if (primary.debitScore === 0 && primary.creditScore === 0 && mainOnly !== textLower) {
    const fallback = score(textLower);
    if (fallback.debitScore !== fallback.creditScore) {
      return fallback.debitScore > fallback.creditScore ? 'debit' : 'credit';
    }
  }
  return null;
}

function detectAtmWithdrawal(textLower, rule) {
  const atmKw = ((rule && rule.atmKeywords) || ['cajero', 'atm', 'retiro en efectivo', 'dispensador']).map((k) => k.toLowerCase().trim());
  return atmKw.some((kw) => kw && textLower.includes(kw));
}

function extractGlosa(body, title, rule) {
  const attempts = [];
  if (rule && rule.glosaRegex) {
    try { attempts.push(new RegExp(rule.glosaRegex, 'i')); } catch { /* noop */ }
  }
  attempts.push(/(?:glosa|concepto|detalle|descripci[oó]n|establecimiento|comercio|beneficiario|referencia|en)\s*[:\-]\s*([^\n\r]{2,120})/i);
  for (const rx of attempts) {
    const m = rx.exec(body);
    if (m && m[1]) {
      const cleaned = m[1].trim().replace(/\s+/g, ' ');
      if (cleaned.length >= 2) return cleaned;
    }
  }
  const fallback = String(body || title || '').trim().replace(/\s+/g, ' ');
  return fallback.length > 90 ? `${fallback.slice(0, 89)}…` : (fallback || 'Notificación bancaria');
}

function toIsoTimestamp(notif) {
  if (notif.at) {
    const d = new Date(Number(notif.at) || notif.at);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return new Date().toISOString();
}

/**
 * Parsea una notificación bancaria en Capa 2 (transacción pendiente) o Capa 3 (Cuarentena).
 * Siempre guarda la procedencia completa del texto original de la notificación.
 */
export function parseBankNotification(notif, bankRules = [], explicitAccount = null) {
  const safe = {
    id: String(notif.id || generateId('notif')),
    pkg: String(notif.pkg || ''),
    app: String(notif.app || notif.pkg || 'App bancaria'),
    title: String(notif.title || ''),
    body: String(notif.body || ''),
    at: notif.at || Date.now(),
  };

  const match = matchBankNotification(safe, bankRules);
  const rule = match ? match.rule : null;
  const fullText = `${safe.title}\n${safe.body}`.trim();
  const fullLower = fullText.toLowerCase();

  const acct = extractAccountNumber(fullText);
  const amountInfo = extractAmountAndCurrency(fullText, rule);
  const direction = detectDirection(fullLower, rule);
  const isAtmWithdrawal = detectAtmWithdrawal(fullLower, rule);
  const glosa = extractGlosa(safe.body, safe.title, rule);
  const dateIso = toIsoTimestamp(safe);

  const missing = [];
  if (!amountInfo || !Number.isFinite(amountInfo.amount)) missing.push('monto');
  if (!direction && !isAtmWithdrawal) missing.push('tipo de operación (débito o abono)');
  const resolvedDirection = direction || (isAtmWithdrawal ? 'debit' : null);

  const bankName = explicitAccount ? explicitAccount.name : (rule ? rule.name : safe.app);
  const currency = amountInfo ? amountInfo.currency : (explicitAccount ? explicitAccount.currency : detectCurrencyFallback(fullText));

  if (missing.length > 0) {
    return {
      status: 'quarantine',
      rule,
      accountNumber: acct ? acct.display : '',
      accountLast4: acct ? acct.last4 : '',
      quarantineItem: {
        id: generateId('quar'),
        messageId: safe.id,
        accountId: explicitAccount ? explicitAccount.id : null,
        bankRuleId: rule ? rule.id : null,
        bankName,
        notifPkg: safe.pkg,
        notifApp: safe.app,
        notifTitle: safe.title,
        rawBody: fullText,
        date: dateIso,
        detectedAccountNumber: acct ? acct.display : '',
        detectedAccountLast4: acct ? acct.last4 : '',
        failureReason: `No se pudo detectar ${missing.join(' ni ')}. Revisa la notificación original y completa el dato.`,
        partial: {
          accountId: explicitAccount ? explicitAccount.id : null,
          amount: amountInfo ? amountInfo.amount : null,
          currency,
          direction: resolvedDirection,
          isAtmWithdrawal,
          glosa,
        },
        createdAt: new Date().toISOString(),
      },
    };
  }

  return {
    status: 'parsed',
    rule,
    accountNumber: acct ? acct.display : '',
    accountLast4: acct ? acct.last4 : '',
    transaction: {
      id: generateId('tx'),
      messageId: safe.id,
      accountId: explicitAccount ? explicitAccount.id : null,
      bankName,
      date: dateIso,
      amount: amountInfo.amount,
      currency,
      direction: resolvedDirection,
      glosa,
      note: '',
      status: 'pending',
      kind: 'normal',
      categoryId: null,
      splits: null,
      transferGroupId: null,
      targetAccountId: null,
      isAtmWithdrawal,
      source: 'notification',
      notifId: safe.id,
      notifPkg: safe.pkg,
      notifApp: safe.app,
      notifTitle: safe.title,
      notifBody: safe.body,
      detectedAccountNumber: acct ? acct.display : '',
      detectedAccountLast4: acct ? acct.last4 : '',
      rawSnippet: safe.body.slice(0, 260),
      createdAt: new Date().toISOString(),
    },
  };
}

/**
 * Agrupa notificaciones crudas por (Banco/App + Número de cuenta + Moneda) para que
 * el usuario marque exactamente qué cuenta(s) quiere analizar antes de calcular nada.
 */
export function groupDiscoveredNotificationAccounts(rawNotifications = [], bankRules = []) {
  const map = new Map();

  for (const raw of rawNotifications) {
    const match = matchBankNotification(raw, bankRules);
    const rule = match ? match.rule : null;
    const fullText = `${raw.title || ''}\n${raw.body || ''}`;
    const acct = extractAccountNumber(fullText);
    const amt = extractAmountAndCurrency(fullText, rule);
    const currency = amt ? amt.currency : detectCurrencyFallback(fullText);

    const bankKey = rule ? rule.id : (raw.pkg || raw.app || 'desconocido').toLowerCase();
    const bankName = rule ? rule.name : (raw.app || raw.pkg || 'App financiera');
    const acctKey = acct ? acct.key : 'sin_num';
    const groupKey = `${bankKey}|${acctKey}|${currency}`;
    const ts = Number(raw.at) || new Date(raw.at || 0).getTime() || 0;

    let group = map.get(groupKey);
    if (!group) {
      group = {
        groupKey,
        bankKey,
        bankName,
        isKnownBank: Boolean(rule),
        matchedRuleId: rule ? rule.id : null,
        color: rule && rule.color ? rule.color : '#356E9E',
        pkg: raw.pkg || '',
        app: raw.app || bankName,
        accountNumber: acct ? acct.display : '',
        accountLast4: acct ? acct.last4 : '',
        currency,
        notifCount: 0,
        sampleTitles: [],
        latestAt: ts,
        notifIds: [],
      };
      map.set(groupKey, group);
    }

    group.notifCount += 1;
    group.notifIds.push(raw.id);
    if (ts > group.latestAt) group.latestAt = ts;
    const sample = String(raw.title || raw.body || '').trim().slice(0, 80);
    if (sample && group.sampleTitles.length < 3 && !group.sampleTitles.includes(sample)) {
      group.sampleTitles.push(sample);
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.isKnownBank !== b.isKnownBank) return a.isKnownBank ? -1 : 1;
    if (b.notifCount !== a.notifCount) return b.notifCount - a.notifCount;
    return b.latestAt - a.latestAt;
  });
}
