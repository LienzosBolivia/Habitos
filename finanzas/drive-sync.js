/**
 * drive-sync.js — Respaldo aislado en Google Drive `appDataFolder`
 * (`bitacora_finanzas_backup.json`) usando el token de sesión de Bitácora.
 * Nunca toca `bitacora_master_backup.json` ni sube datos de demostración.
 */

import { store } from './store.js';

const DRIVE_BACKUP_FILENAME = 'bitacora_finanzas_backup.json';

function getBridge() {
  return typeof window !== 'undefined' ? window.BitacoraGoogleBridge || null : null;
}

export function getAuthState() {
  const bridge = getBridge();
  if (!bridge || typeof bridge.getAuthState !== 'function') {
    return { connected: false, tokenValid: false, email: null, hadSession: false, waiting: false };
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

export async function requestBitacoraDriveAuth() {
  const bridge = getBridge();
  if (!bridge || typeof bridge.requestDriveAuth !== 'function') {
    throw new Error('El puente de Google Drive de Bitácora no está listo.');
  }
  return bridge.requestDriveAuth();
}

async function getValidToken() {
  const bridge = getBridge();
  if (!bridge || typeof bridge.ensureDriveToken !== 'function') {
    throw new Error('Google Drive no está disponible en este entorno.');
  }
  const token = await bridge.ensureDriveToken();
  if (!token) throw new Error('Completa la autorización de Google para continuar.');
  return token;
}

async function findFinanzasBackupFile(token) {
  const q = encodeURIComponent(`name='${DRIVE_BACKUP_FILENAME}' and trashed=false`);
  const url = `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,name,modifiedTime)`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`No se pudo consultar Drive (${res.status}).`);
  const data = await res.json();
  return data.files && data.files[0] ? data.files[0] : null;
}

export async function pushFinanzasToDrive({ interactive = true } = {}) {
  if (store.state.isDemo) return { skipped: true, reason: 'demo' };
  const auth = getAuthState();
  if (!auth.tokenValid && !interactive) return { skipped: true };
  const token = await getValidToken();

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
  const token = await getValidToken();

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
    if (parsed && parsed.isDemo === true) return { ignoredDemo: true };
    const remoteTs = new Date(parsed.updatedAt || file.modifiedTime || 0).getTime();
    const localTs = new Date(store.state.updatedAt || 0).getTime();
    if (!(remoteTs > localTs + 1000)) return { upToDate: true };
  }

  store.importJSON(text, { fromRemote: true });
  return { ok: true, restored: true };
}
