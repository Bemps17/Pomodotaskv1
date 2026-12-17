// Accès au fichier de synchro dans le dossier caché « appData » de Google Drive (scope drive.appdata).
// Fonctions réseau seulement : la fusion est dans le cœur (mergeSync), l'orchestration dans app.js.
export const SYNC_FILE_NAME = 'zenith-sync-live.json';
const API = 'https://www.googleapis.com';

export class DriveError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

async function call(token, url, init = {}, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) } });
  if (!res.ok) throw new DriveError(res.status === 401 ? 'Session Google expirée' : `Drive : erreur ${res.status}`, res.status);
  return res;
}

/** @returns {Promise<{ id: string, modifiedTime?: string } | null>} */
export async function findSyncFile(token, { name = SYNC_FILE_NAME, fetchImpl } = {}) {
  const q = encodeURIComponent(`name='${name}' and trashed=false`);
  const res = await call(token, `${API}/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,modifiedTime)&orderBy=modifiedTime desc`, {}, fetchImpl);
  const json = await res.json();
  return json.files?.[0] || null;
}

/** Contenu du fichier (texte JSON) */
export async function readSyncFile(token, id, { fetchImpl } = {}) {
  const res = await call(token, `${API}/drive/v3/files/${encodeURIComponent(id)}?alt=media`, {}, fetchImpl);
  return res.text();
}

/** Écrit le fichier (le crée s'il n'existe pas) ; renvoie son id */
export async function writeSyncFile(token, id, json, { name = SYNC_FILE_NAME, fetchImpl } = {}) {
  if (id) {
    await call(token, `${API}/upload/drive/v3/files/${encodeURIComponent(id)}?uploadType=media`,
      { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: json }, fetchImpl);
    return id;
  }
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify({ name, parents: ['appDataFolder'] })], { type: 'application/json' }));
  form.append('file', new Blob([json], { type: 'application/json' }));
  const res = await call(token, `${API}/upload/drive/v3/files?uploadType=multipart&fields=id`, { method: 'POST', body: form }, fetchImpl);
  return (await res.json()).id;
}
