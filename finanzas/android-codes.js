/**
 * android-codes.js — Puente para recibir códigos rápidos de 2-3 letras
 * enviados desde la barra fija interactiva de Android (v2.5.0).
 * No lee notificaciones bancarias ni usa internet; solo sincroniza los
 * códigos que tú escribes con su hora exacta para cruzarlos con extractos PDF/CSV.
 */

export const APK_URL = 'https://github.com/LienzosBolivia/Habitos/releases/download/timer-bridge-v2.5.0/bitacora-alarmas-2.5.0.apk';

function getFallbackUrl() {
  try {
    const u = new URL(window.location.href);
    u.hash = '';
    return u.href;
  } catch {
    return 'https://lienzosbolivia.github.io/Habitos/';
  }
}

export function buildQuickCodesSyncUri(ackIds = []) {
  const cleanAck = Array.isArray(ackIds)
    ? ackIds.map((id) => String(id || '').trim()).filter(Boolean).slice(-200)
    : [];
  const params = new URLSearchParams({ op: 'sync' });
  if (cleanAck.length) params.set('ack', cleanAck.join(','));
  const fallback = encodeURIComponent(getFallbackUrl());
  return `intent://codes?${params.toString()}#Intent;scheme=bitacora-alarm;package=com.lienzosbolivia.bitacoraalarms;S.browser_fallback_url=${fallback};end`;
}

export function buildQuickCodesSetupUri() {
  const fallback = encodeURIComponent(getFallbackUrl());
  return `intent://codes?op=setup#Intent;scheme=bitacora-alarm;package=com.lienzosbolivia.bitacoraalarms;S.browser_fallback_url=${fallback};end`;
}

function base64UrlToBytes(b64url) {
  const clean = String(b64url || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
  if (typeof atob === 'function') {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  return new Uint8Array(Buffer.from(padded, 'base64'));
}

export function decodeQuickCodesPayload(encodedBase64Url) {
  const bytes = base64UrlToBytes(encodedBase64Url);
  const jsonText = new TextDecoder('utf-8').decode(bytes);
  const parsed = JSON.parse(jsonText);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Paquete de códigos inválido.');
  }
  const items = Array.isArray(parsed.items) ? parsed.items : [];
  return {
    v: Number(parsed.v) || 1,
    enabled: Boolean(parsed.enabled),
    ts: Number(parsed.ts) || Date.now(),
    totalPending: Number(parsed.totalPending) || items.length,
    remaining: Math.max(0, Number(parsed.remaining) || 0),
    items: items.filter((it) => it && typeof it === 'object' && it.id && it.code),
  };
}

export function launchAndroidCodesUri(uri) {
  if (!uri) return;
  window.location.assign(uri);
}
