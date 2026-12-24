/**
 * google-sync.js — Reutiliza la sesión OAuth y persistencia de Google de Bitácora.
 *   - Gmail API (gmail.readonly):
 *       · Sincronización incremental y recopilación histórica por período (7d, 30d, 90d, año, rango personalizado)
 *         con paginación nextPageToken y deduplicación por messageId antes de descargar el cuerpo.
 *       · Autodetección de remitentes bancarios/financieros en Gmail ("Detectar mis bancos").
 *   - Drive API (appDataFolder): respaldo aislado en `bitacora_finanzas_backup.json`
 *     (nunca toca `bitacora_master_backup.json`).
 */

import { DEFAULT_EXCHANGE_RATE, round2, toBOB } from './models.js';
import { extractSenderCandidates, matchBankSender } from './parser.js';
import { store } from './store.js';

const DRIVE_BACKUP_FILENAME = 'bitacora_finanzas_backup.json';

function getBridge() {
  return typeof window !== 'undefined' ? window.BitacoraGoogleBridge || null : null;
}

export function getAuthState() {
  const bridge = getBridge();
  if (!bridge || typeof bridge.getAuthState !== 'function') {
    return {
      connected: false,
      email: null,
      hadSession: false,
      gmailGranted: false,
      waiting: false,
      tokenValid: false,
    };
  }
  return bridge.getAuthState();
}

export function onAuthChange(fn) {
  const bridge = getBridge();
  if (bridge && typeof bridge.onAuthChange === 'function') {
    return bridge.onAuthChange(fn);
  }
  return () => {};
}

export async function requestBitacoraGoogleAuth() {
  const bridge = getBridge();
  if (!bridge || typeof bridge.requestFreshGmailAuth !== 'function') {
    throw new Error('El puente de Google de Bitácora no está listo.');
  }
  return bridge.requestFreshGmailAuth();
}

async function getValidToken({ requireGmail = false } = {}) {
  const bridge = getBridge();
  if (!bridge) throw new Error('Google no está disponible en este entorno.');
  const token = await bridge.ensureGmailToken({ requireGmail });
  if (!token) throw new Error('Completa la autorización en la ventana de Google para continuar.');
  return token;
}

/* ============================================================================
   Decodificación MIME UTF-8 base64url
   ============================================================================ */

function decodeBase64Url(data) {
  if (!data) return '';
  try {
    const base64 = data.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return '';
  }
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|tr|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

function extractBodyFromPayload(payload) {
  if (!payload) return '';
  let plainText = '';
  let htmlText = '';
  const walk = (part) => {
    if (!part) return;
    if (part.mimeType === 'text/plain' && part.body && part.body.data && !plainText) {
      plainText = decodeBase64Url(part.body.data);
    } else if (part.mimeType === 'text/html' && part.body && part.body.data && !htmlText) {
      htmlText = decodeBase64Url(part.body.data);
    }
    if (Array.isArray(part.parts)) part.parts.forEach(walk);
  };
  walk(payload);
  if (plainText && plainText.trim()) return plainText.trim();
  if (htmlText && htmlText.trim()) return stripHtml(htmlText);
  return '';
}

function getHeader(headers, name) {
  if (!Array.isArray(headers)) return '';
  const target = name.toLowerCase();
  const h = headers.find((item) => String(item.name || '').toLowerCase() === target);
  return h ? String(h.value || '') : '';
}

/* ============================================================================
   Construcción de consultas Gmail (incremental y por período histórico)
   ============================================================================ */

function formatGmailDate(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}/${m}/${d}`;
}

function addOneDayISO(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
  if (!m) return null;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1);
  if (Number.isNaN(dt.getTime())) return null;
  return formatGmailDate(dt);
}

function normalizeStartDate(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
  if (!m) return null;
  return `${m[1]}/${m[2]}/${m[3]}`;
}

/**
 * Construye una consulta de Gmail usando los remitentes registrados y el período pedido.
 * @param {Array} bankRules
 * @param {Object} options - { mode: 'incremental'|'7d'|'30d'|'90d'|'year'|'custom', lastSyncAt, startDate, endDate, now }
 */
export function buildGmailQuery(bankRules, options = {}) {
  const {
    mode = 'incremental',
    lastSyncAt = null,
    startDate = '',
    endDate = '',
    now = new Date(),
  } = options;

  const terms = new Set();
  for (const rule of bankRules || []) {
    if (rule.enabled === false) continue;
    for (const pat of rule.senderPatterns || []) {
      const clean = String(pat).trim().replace(/^@/, '');
      if (clean) terms.add(clean);
    }
  }
  const senderClause = terms.size
    ? `(${Array.from(terms).map((t) => `"${t}"`).join(' OR ')})`
    : '';

  const dateClauses = [];
  if (mode === '7d') {
    dateClauses.push('newer_than:7d');
  } else if (mode === '30d') {
    dateClauses.push('newer_than:30d');
  } else if (mode === '90d') {
    dateClauses.push('newer_than:90d');
  } else if (mode === 'year') {
    dateClauses.push(`after:${now.getFullYear()}/01/01`);
  } else if (mode === 'custom') {
    const startFmt = normalizeStartDate(startDate);
    if (startFmt) dateClauses.push(`after:${startFmt}`);
    const beforeFmt = addOneDayISO(endDate);
    if (beforeFmt) dateClauses.push(`before:${beforeFmt}`);
  } else if (lastSyncAt) {
    const afterSec = Math.floor((new Date(lastSyncAt).getTime() - 24 * 60 * 60 * 1000) / 1000);
    if (Number.isFinite(afterSec) && afterSec > 0) dateClauses.push(`after:${afterSec}`);
  } else {
    dateClauses.push('newer_than:7d');
  }

  return [senderClause, ...dateClauses].filter(Boolean).join(' ').trim();
}

async function gmailRequest(token, path, params = {}) {
  const url = new URL(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`);
  for (const [k, v] of Object.entries(params)) {
    if (Array.isArray(v)) {
      for (const item of v) {
        if (item !== undefined && item !== null && item !== '') url.searchParams.append(k, String(item));
      }
    } else if (v !== undefined && v !== null && v !== '') {
      url.searchParams.set(k, String(v));
    }
  }
  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) {
    throw Object.assign(new Error('La sesión de Google caducó. Reconecta para leer correos.'), { code: 'AUTH_EXPIRED' });
  }
  if (res.status === 403) {
    throw Object.assign(new Error('Falta permiso de lectura de Gmail (gmail.readonly).'), { code: 'SCOPE_MISSING' });
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Error Gmail (${res.status}): ${text.slice(0, 140)}`);
  }
  return res.json();
}

async function listAllMessageStubs(token, query, { maxTotal = 300, onProgress = null } = {}) {
  const stubs = [];
  let pageToken = null;
  do {
    const batchSize = Math.min(100, Math.max(1, maxTotal - stubs.length));
    const listRes = await gmailRequest(token, 'messages', {
      q: query,
      maxResults: batchSize,
      pageToken: pageToken || undefined,
    });
    const pageMsgs = Array.isArray(listRes.messages) ? listRes.messages : [];
    for (const m of pageMsgs) {
      if (m && m.id) stubs.push(m);
      if (stubs.length >= maxTotal) break;
    }
    if (typeof onProgress === 'function') {
      onProgress({ phase: 'listing', found: stubs.length });
    }
    pageToken = stubs.length < maxTotal ? (listRes.nextPageToken || null) : null;
  } while (pageToken);
  return stubs;
}

let isSyncing = false;

export async function syncGmail({
  mode = 'incremental',
  startDate = '',
  endDate = '',
  maxTotal = 300,
  interactive = true,
  onProgress = null,
} = {}) {
  if (isSyncing) return { skipped: true };
  isSyncing = true;
  try {
    let token;
    const auth = getAuthState();
    if (!auth.tokenValid && !interactive) return { skipped: true };
    if (auth.tokenValid && !auth.gmailGranted && interactive) {
      token = await requestBitacoraGoogleAuth();
    } else {
      token = await getValidToken({ requireGmail: true });
    }

    const query = buildGmailQuery(store.state.bankRules, {
      mode,
      lastSyncAt: store.state.settings.lastSyncAt,
      startDate,
      endDate,
    });

    let stubs;
    try {
      stubs = await listAllMessageStubs(token, query, { maxTotal, onProgress });
    } catch (err) {
      if ((err.code === 'SCOPE_MISSING' || err.code === 'AUTH_EXPIRED') && interactive) {
        token = await requestBitacoraGoogleAuth();
        stubs = await listAllMessageStubs(token, query, { maxTotal, onProgress });
      } else {
        throw err;
      }
    }

    const unseenStubs = [];
    let duplicateCount = 0;
    for (const stub of stubs) {
      if (store.hasProcessedMessage(stub.id)) duplicateCount += 1;
      else unseenStubs.push(stub);
    }

    let parsedCount = 0;
    let quarantineCount = 0;
    let ignoredCount = 0;
    let debitSumBOB = 0;
    let creditSumBOB = 0;
    const rate = store.state.settings.exchangeRate || DEFAULT_EXCHANGE_RATE;

    for (let i = 0; i < unseenStubs.length; i += 1) {
      const stub = unseenStubs[i];
      if (typeof onProgress === 'function') {
        onProgress({ phase: 'fetching', current: i + 1, total: unseenStubs.length });
      }
      const detail = await gmailRequest(token, `messages/${encodeURIComponent(stub.id)}`, { format: 'full' });
      const headers = detail.payload ? detail.payload.headers : [];
      const emailObj = {
        messageId: detail.id,
        from: getHeader(headers, 'From'),
        replyTo: getHeader(headers, 'Reply-To'),
        xOriginalFrom: getHeader(headers, 'X-Original-Sender') || getHeader(headers, 'X-Forwarded-For'),
        subject: getHeader(headers, 'Subject'),
        date: getHeader(headers, 'Date') || (detail.internalDate ? new Date(Number(detail.internalDate)).toISOString() : ''),
        body: extractBodyFromPayload(detail.payload) || detail.snippet || '',
      };
      const result = store.ingestEmail(emailObj);
      if (result.status === 'parsed') {
        parsedCount += 1;
        const bob = toBOB(result.transaction.amount, result.transaction.currency, rate);
        if (result.transaction.direction === 'credit') creditSumBOB += bob;
        else debitSumBOB += bob;
      } else if (result.status === 'quarantine') {
        quarantineCount += 1;
      } else if (result.status === 'duplicate') {
        duplicateCount += 1;
      } else {
        ignoredCount += 1;
      }
    }

    if (mode === 'incremental' || !store.state.settings.lastSyncAt) {
      store.updateSettings({ lastSyncAt: new Date().toISOString() }, { silentRemote: true });
    }

    return {
      mode,
      scanned: stubs.length,
      fetched: unseenStubs.length,
      parsedCount,
      quarantineCount,
      duplicateCount,
      ignoredCount,
      debitSumBOB: round2(debitSumBOB),
      creditSumBOB: round2(creditSumBOB),
    };
  } finally {
    isSyncing = false;
  }
}

/* ============================================================================
   Autodetección de remitentes bancarios / financieros en Gmail
   ============================================================================ */

function parseEmailAddress(rawHeader) {
  const str = String(rawHeader || '').trim();
  const angle = /<([^>\s]+@[^>\s]+)>/.exec(str);
  const email = (angle ? angle[1] : (str.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i) || [''])[0]).toLowerCase().trim();
  const displayName = angle ? str.slice(0, angle.index).replace(/["']/g, '').trim() : '';
  return { email, displayName };
}

function suggestBankName(displayName, domain) {
  const cleanDisplay = String(displayName || '').replace(/notificaciones|alertas|no[-_ ]?reply|banca\s+digital|información/gi, '').trim();
  if (cleanDisplay.length >= 3) return cleanDisplay;
  const host = String(domain || '').replace(/^@/, '').split('.')[0] || '';
  if (!host) return 'Banco detectado';
  return host.charAt(0).toUpperCase() + host.slice(1);
}

/**
 * Agrupa correos candidatos por remitente original (resolviendo reenvíos `Fwd:`)
 * y los compara contra `bankRules` para saber cuáles ya están configurados y cuáles son nuevos.
 */
export function groupDiscoveredSenders(messagesMeta, bankRules = []) {
  const map = new Map();

  for (const msg of messagesMeta || []) {
    const { email: fromEmail, displayName } = parseEmailAddress(msg.from);
    const subject = String(msg.subject || '').trim();
    const bodyForFwd = String(msg.body || msg.snippet || '');
    const isForwarded = /^(?:fwd|rv|reenviado)\s*:/i.test(subject) || /forwarded message|mensaje reenviado/i.test(bodyForFwd);

    let effectiveEmail = fromEmail;
    let effectiveDisplay = displayName;
    if (isForwarded) {
      const candidates = extractSenderCandidates({ from: '', replyTo: msg.replyTo, xOriginalFrom: msg.xOriginalFrom, body: bodyForFwd });
      const inner = candidates
        .map((c) => parseEmailAddress(c))
        .find((parsed) => parsed.email && parsed.email !== fromEmail && !/@gmail\.com$|@outlook\.com$|@hotmail\.com$|@yahoo\.com$/i.test(parsed.email));
      if (inner && inner.email) {
        effectiveEmail = inner.email;
        if (inner.displayName) effectiveDisplay = inner.displayName;
      }
    }

    if (!effectiveEmail) continue;
    const domain = `@${effectiveEmail.split('@')[1] || ''}`;
    const existing = map.get(effectiveEmail);
    const match = matchBankSender({
      from: effectiveEmail,
      replyTo: msg.replyTo || '',
      subject,
      body: bodyForFwd,
    }, bankRules);

    const msgTs = msg.date ? new Date(msg.date).getTime() : 0;
    if (!existing) {
      map.set(effectiveEmail, {
        email: effectiveEmail,
        domain,
        suggestedName: suggestBankName(effectiveDisplay, domain),
        count: 1,
        sampleSubject: subject || '(Sin asunto)',
        latestDate: msg.date || '',
        latestTs: Number.isFinite(msgTs) ? msgTs : 0,
        alreadyRegistered: Boolean(match),
        matchedRuleName: match ? match.rule.name : null,
        isForwarded,
      });
    } else {
      existing.count += 1;
      if (Number.isFinite(msgTs) && msgTs > existing.latestTs) {
        existing.latestTs = msgTs;
        existing.latestDate = msg.date || existing.latestDate;
        if (subject) existing.sampleSubject = subject;
      }
      if (!existing.alreadyRegistered && match) {
        existing.alreadyRegistered = true;
        existing.matchedRuleName = match.rule.name;
      }
      if (isForwarded) existing.isForwarded = true;
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.alreadyRegistered !== b.alreadyRegistered) return a.alreadyRegistered ? 1 : -1;
    if (b.count !== a.count) return b.count - a.count;
    return b.latestTs - a.latestTs;
  });
}

export async function discoverBankSenders({ days = 60, maxScan = 80, interactive = true, onProgress = null } = {}) {
  let token;
  const auth = getAuthState();
  if (!auth.tokenValid && !interactive) return [];
  if (auth.tokenValid && !auth.gmailGranted && interactive) {
    token = await requestBitacoraGoogleAuth();
  } else {
    token = await getValidToken({ requireGmail: true });
  }

  const query = `(Bs OR BOB OR "$us" OR USD) (débito OR debito OR abono OR transferencia OR retiro OR pago OR QR OR consumo OR compra OR banco) newer_than:${days}d`;
  let stubs;
  try {
    stubs = await listAllMessageStubs(token, query, { maxTotal: maxScan, onProgress });
  } catch (err) {
    if ((err.code === 'SCOPE_MISSING' || err.code === 'AUTH_EXPIRED') && interactive) {
      token = await requestBitacoraGoogleAuth();
      stubs = await listAllMessageStubs(token, query, { maxTotal: maxScan, onProgress });
    } else {
      throw err;
    }
  }

  const metas = [];
  for (let i = 0; i < stubs.length; i += 1) {
    const stub = stubs[i];
    if (typeof onProgress === 'function') {
      onProgress({ phase: 'scanning', current: i + 1, total: stubs.length });
    }
    const detail = await gmailRequest(token, `messages/${encodeURIComponent(stub.id)}`, {
      format: 'metadata',
      metadataHeaders: ['From', 'Subject', 'Date', 'Reply-To', 'X-Original-Sender'],
    });
    const headers = detail.payload ? detail.payload.headers : [];
    metas.push({
      id: detail.id,
      from: getHeader(headers, 'From'),
      replyTo: getHeader(headers, 'Reply-To'),
      xOriginalFrom: getHeader(headers, 'X-Original-Sender'),
      subject: getHeader(headers, 'Subject'),
      date: getHeader(headers, 'Date') || (detail.internalDate ? new Date(Number(detail.internalDate)).toISOString() : ''),
      snippet: detail.snippet || '',
    });
  }

  return groupDiscoveredSenders(metas, store.state.bankRules);
}

/* ============================================================================
   Respaldo aislado en Google Drive appDataFolder: bitacora_finanzas_backup.json
   ============================================================================ */

async function findFinanzasBackupFile(token) {
  const q = encodeURIComponent(`name='${DRIVE_BACKUP_FILENAME}' and trashed=false`);
  const url = `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,name,modifiedTime)`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`No se pudo consultar Drive (${res.status}).`);
  const data = await res.json();
  return data.files && data.files[0] ? data.files[0] : null;
}

export async function pushFinanzasToDrive({ interactive = true } = {}) {
  const auth = getAuthState();
  if (!auth.tokenValid && !interactive) return { skipped: true };
  const token = await getValidToken({ requireGmail: false });

  const existing = await findFinanzasBackupFile(token);
  const payload = store.exportJSON();
  const boundary = 'bitacora_finanzas_boundary_2026';
  const metadata = existing
    ? { name: DRIVE_BACKUP_FILENAME }
    : { name: DRIVE_BACKUP_FILENAME, parents: ['appDataFolder'] };

  const body = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    payload,
    `--${boundary}--`,
  ].join('\r\n');

  const url = existing
    ? `https://www.googleapis.com/upload/drive/v3/files/${existing.id}?uploadType=multipart`
    : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';

  const res = await fetch(url, {
    method: existing ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });
  if (!res.ok) throw new Error('Error al subir el respaldo de Finanzas a Drive.');
  const nowIso = new Date().toISOString();
  store.updateSettings({ lastDriveSyncAt: nowIso }, { silentRemote: true });
  return { ok: true, updatedAt: nowIso };
}

export async function pullFinanzasFromDrive({ onlyIfNewer = false, interactive = true } = {}) {
  const auth = getAuthState();
  if (!auth.tokenValid && !interactive) return { skipped: true };
  const token = await getValidToken({ requireGmail: false });

  const file = await findFinanzasBackupFile(token);
  if (!file) {
    if (onlyIfNewer) return { notFound: true };
    throw new Error('No se encontró todavía ningún respaldo de Finanzas en Google Drive.');
  }

  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error('No se pudo descargar el respaldo de Finanzas desde Drive.');
  const text = await res.text();
  const parsed = JSON.parse(text);

  if (onlyIfNewer) {
    const remoteTs = new Date(parsed.updatedAt || file.modifiedTime || 0).getTime();
    const localTs = new Date(store.state.updatedAt || 0).getTime();
    if (!(remoteTs > localTs + 1000)) return { upToDate: true };
  }

  store.importJSON(text, { fromRemote: true });
  return { ok: true, restored: true };
}
