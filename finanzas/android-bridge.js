/**
 * android-bridge.js — Puente entre Bitácora web y el lector de notificaciones
 * en segundo plano de la app Android (`com.lienzosbolivia.bitacoraalarms` v2.2.0).
 */

export const APK_URL = 'https://github.com/LienzosBolivia/Habitos/releases/download/timer-bridge-v2.2.0/bitacora-alarmas-2.2.0.apk';

export function buildAndroidSyncUri(ackIds = [], limit = 25) {
  const safeAck = Array.isArray(ackIds)
    ? ackIds.map((id) => String(id || '').trim()).filter(Boolean).slice(0, 120).join(',')
    : '';
  const fallback = new URL(typeof window !== 'undefined' ? window.location.href : 'https://lienzosbolivia.github.io/Habitos/');
  fallback.hash = '';
  const params = new URLSearchParams();
  params.set('op', 'sync');
  params.set('limit', String(Math.max(1, Math.min(50, limit))));
  if (safeAck) params.set('ack', safeAck);
  return `intent://notifications?${params.toString()}#Intent;scheme=bitacora-alarm;package=com.lienzosbolivia.bitacoraalarms;S.browser_fallback_url=${encodeURIComponent(fallback.href)};end`;
}

export function buildAndroidSetupUri() {
  const fallback = new URL(typeof window !== 'undefined' ? window.location.href : 'https://lienzosbolivia.github.io/Habitos/');
  fallback.hash = '';
  return `intent://notifications?op=setup#Intent;scheme=bitacora-alarm;package=com.lienzosbolivia.bitacoraalarms;S.browser_fallback_url=${encodeURIComponent(fallback.href)};end`;
}

export function decodeAndroidPayload(base64url) {
  if (!base64url || typeof base64url !== 'string') {
    throw new Error('Payload de notificaciones vacío.');
  }
  const normalized = base64url.trim().replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const json = new TextDecoder('utf-8').decode(bytes);
  const parsed = JSON.parse(json);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Formato de notificaciones inválido.');
  }
  return {
    v: Number(parsed.v) || 1,
    listenerEnabled: Boolean(parsed.listenerEnabled),
    ts: Number(parsed.ts) || Date.now(),
    remaining: Math.max(0, Number(parsed.remaining) || 0),
    totalPending: Math.max(0, Number(parsed.totalPending) || 0),
    items: Array.isArray(parsed.items) ? parsed.items : [],
    seenApps: Array.isArray(parsed.seenApps) ? parsed.seenApps : [],
  };
}

export function launchAndroidUri(uri) {
  if (typeof window === 'undefined') return;
  window.location.href = uri;
}
