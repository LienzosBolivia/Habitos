/**
 * parser.js — Motor de Lectura de 3 Capas y Cuarentena (Bitácora · Finanzas)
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
    const lastComma = cleaned.lastIndexOf(',');
    const lastDot = cleaned.lastIndexOf('.');
    if (lastComma > lastDot) {
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = cleaned.split(',');
    if (parts.length === 2 && parts[1].length <= 2) {
      normalized = cleaned.replace(',', '.');
    } else if (parts.every((p, idx) => idx === 0 || p.length === 3)) {
      normalized = cleaned.replace(/,/g, '');
    } else {
      normalized = cleaned.replace(',', '.');
    }
  } else if (hasDot) {
    const parts = cleaned.split('.');
    if (parts.length > 2) {
      normalized = cleaned.replace(/\./g, '');
    } else if (parts.length === 2 && parts[1].length === 3 && parts[0].length >= 1) {
      normalized = cleaned.replace(/\./g, '');
    } else {
      normalized = cleaned;
    }
  }

  const val = Number.parseFloat(normalized);
  return Number.isFinite(val) && val > 0 ? round2(val) : NaN;
}

function normalizeCurrency(token) {
  if (!token) return 'BOB';
  const t = token.toLowerCase().replace(/\./g, '').trim();
  if (t === 'usd' || t === '$us' || t === 'us$' || t === '$') return 'USD';
  return 'BOB';
}

export function extractSenderCandidates(email) {
  const candidates = [];
  const push = (val) => {
    if (val && String(val).trim()) candidates.push(String(val).toLowerCase());
  };

  push(email.from);
  push(email.replyTo);
  push(email.xOriginalFrom);

  const body = String(email.body || '');
  const fwdHeaderPatterns = [
    /(?:^|\n)\s*(?:de|from)\s*:\s*([^\n\r]+)/gi,
    /forwarded message[\s\S]{0,180}?(?:from|de)\s*:\s*([^\n\r]+)/gi,
  ];
  for (const regex of fwdHeaderPatterns) {
    let match;
    while ((match = regex.exec(body)) !== null) {
      push(match[1]);
    }
  }

  const headSlice = body.slice(0, 600);
  const emailMatches = headSlice.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi);
  if (emailMatches) {
    for (const addr of emailMatches) push(addr);
  }

  return Array.from(new Set(candidates));
}

export function matchBankSender(email, bankRules) {
  const candidates = extractSenderCandidates(email);
  const subjectLower = String(email.subject || '').toLowerCase();
  const isForwarded = /(?:^|\s)(?:fwd|rv|reenviado)\s*:/i.test(String(email.subject || '')) ||
    /forwarded message|mensaje reenviado/i.test(String(email.body || ''));

  for (const rule of bankRules) {
    if (rule.enabled === false) continue;
    const patterns = (rule.senderPatterns || [])
      .map((p) => String(p).trim().toLowerCase())
      .filter(Boolean);

    for (const pattern of patterns) {
      if (candidates.some((cand) => cand.includes(pattern))) {
        return { rule, matchedPattern: pattern, isForwarded };
      }
      if (isForwarded && subjectLower.includes(pattern.replace(/^@/, ''))) {
        return { rule, matchedPattern: pattern, isForwarded };
      }
    }
  }
  return null;
}

function extractAmountAndCurrency(text, rule) {
  const attempts = [];
  if (rule.amountRegex) {
    try {
      attempts.push(new RegExp(rule.amountRegex, 'i'));
    } catch {
      // Regex inválida editada por usuario
    }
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
    } else if (g1) {
      const amount = parseLocalizedAmount(g1);
      if (Number.isFinite(amount) && amount > 0) {
        return { amount, currency: 'BOB', rawMatch: m[0] };
      }
    }
  }
  return null;
}

function detectDirection(textLower, rule) {
  const debitKeywords = (rule.debitKeywords || []).map((k) => k.toLowerCase().trim()).filter(Boolean);
  const creditKeywords = (rule.creditKeywords || []).map((k) => k.toLowerCase().trim()).filter(Boolean);

  let debitScore = 0;
  let creditScore = 0;
  for (const kw of debitKeywords) if (kw && textLower.includes(kw)) debitScore += 1;
  for (const kw of creditKeywords) if (kw && textLower.includes(kw)) creditScore += 1;

  if (/(?:se\s+ha\s+realizado\s+un\s+(?:d[eé]bito|pago|retiro)|has\s+pagado|consumo\s+con\s+tarjeta)/i.test(textLower)) debitScore += 2;
  if (/(?:se\s+ha\s+(?:recibido|acreditado)\s+un\s+(?:abono|dep[oó]sito|pago)|recibiste\s+(?:una\s+transferencia|un\s+pago)|abono\s+a\s+tu\s+cuenta)/i.test(textLower)) creditScore += 2;

  if (debitScore === 0 && creditScore === 0) return null;
  if (debitScore === creditScore) return null;
  return debitScore > creditScore ? 'debit' : 'credit';
}

function detectAtmWithdrawal(textLower, rule) {
  const atmKeywords = (rule.atmKeywords || ['cajero', 'atm', 'retiro en efectivo']).map((k) => k.toLowerCase().trim());
  return atmKeywords.some((kw) => kw && textLower.includes(kw));
}

function extractGlosa(body, subject, rule) {
  const attempts = [];
  if (rule.glosaRegex) {
    try {
      attempts.push(new RegExp(rule.glosaRegex, 'i'));
    } catch {
      // Ignorar regex inválida
    }
  }
  attempts.push(
    /(?:glosa|concepto|detalle|descripci[oó]n|establecimiento|comercio|beneficiario|referencia)\s*[:\-]\s*([^\n\r]{2,120})/i
  );

  for (const rx of attempts) {
    const m = rx.exec(body);
    if (m && m[1]) {
      const cleaned = m[1].trim().replace(/\s+/g, ' ');
      if (cleaned && cleaned.length >= 2) return cleaned;
    }
  }
  return String(subject || '').replace(/^(?:fwd|rv|re)\s*:\s*/i, '').trim() || 'Movimiento bancario';
}

function extractDate(email, text) {
  const dMatch = /\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})(?:\s+(?:a\s+las\s+)?(\d{1,2}):(\d{2}))?/i.exec(text);
  if (dMatch) {
    const day = Number(dMatch[1]);
    const month = Number(dMatch[2]) - 1;
    let year = Number(dMatch[3]);
    if (year < 100) year += 2000;
    const hour = dMatch[4] ? Number(dMatch[4]) : 12;
    const min = dMatch[5] ? Number(dMatch[5]) : 0;
    if (day >= 1 && day <= 31 && month >= 0 && month <= 11 && year >= 2000 && year <= 2100) {
      const candidate = new Date(year, month, day, hour, min);
      if (!Number.isNaN(candidate.getTime())) return candidate.toISOString();
    }
  }
  if (email.date) {
    const d = new Date(email.date);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return new Date().toISOString();
}

export function parseBankEmail(email, bankRules, fallbackAccountId = null) {
  const safeEmail = {
    messageId: email.messageId || generateId('msg'),
    from: String(email.from || ''),
    replyTo: String(email.replyTo || ''),
    subject: String(email.subject || ''),
    date: email.date || new Date().toISOString(),
    body: String(email.body || ''),
  };

  const senderMatch = matchBankSender(safeEmail, bankRules);
  if (!senderMatch) {
    return {
      status: 'ignored',
      reason: 'El remitente no coincide con ningún banco registrado.',
    };
  }

  const { rule, matchedPattern, isForwarded } = senderMatch;
  const fullText = `${safeEmail.subject}\n${safeEmail.body}`;
  const fullTextLower = fullText.toLowerCase();

  const amountInfo = extractAmountAndCurrency(fullText, rule);
  const direction = detectDirection(fullTextLower, rule);
  const isAtmWithdrawal = detectAtmWithdrawal(fullTextLower, rule);
  const glosa = extractGlosa(safeEmail.body, safeEmail.subject, rule);
  const dateIso = extractDate(safeEmail, fullText);

  const missing = [];
  if (!amountInfo || !Number.isFinite(amountInfo.amount)) missing.push('monto');
  if (!direction && !isAtmWithdrawal) missing.push('tipo de operación (débito o abono)');

  const resolvedDirection = direction || (isAtmWithdrawal ? 'debit' : null);

  if (missing.length > 0) {
    const targetCurrency = amountInfo ? amountInfo.currency : 'BOB';
    const preferredAccountId = (targetCurrency === 'USD' && rule.usdAccountId)
      ? rule.usdAccountId
      : (rule.accountId || fallbackAccountId || null);

    return {
      status: 'quarantine',
      rule,
      isForwarded,
      quarantineItem: {
        id: generateId('quar'),
        messageId: safeEmail.messageId,
        bankRuleId: rule.id,
        bankName: rule.name,
        matchedPattern,
        isForwarded,
        from: safeEmail.from,
        subject: safeEmail.subject,
        date: dateIso,
        rawBody: safeEmail.body,
        failureReason: `No se pudo detectar ${missing.join(' ni ')}. Revisa el texto original y ajusta la regla de ${rule.name} si cambió su formato.`,
        partial: {
          accountId: preferredAccountId,
          amount: amountInfo ? amountInfo.amount : null,
          currency: targetCurrency,
          direction: resolvedDirection,
          isAtmWithdrawal,
          glosa,
        },
        createdAt: new Date().toISOString(),
      },
    };
  }

  const currency = amountInfo.currency;
  const accountId = (currency === 'USD' && rule.usdAccountId)
    ? rule.usdAccountId
    : (rule.accountId || fallbackAccountId);

  return {
    status: 'parsed',
    rule,
    isForwarded,
    transaction: {
      id: generateId('tx'),
      messageId: safeEmail.messageId,
      accountId,
      bankName: rule.name,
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
      isForwarded,
      source: 'email',
      rawSnippet: safeEmail.body.slice(0, 280),
      createdAt: new Date().toISOString(),
    },
  };
}
