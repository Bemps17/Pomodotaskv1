// Analyse de la saisie rapide par l'IA de Groq (API compatible OpenAI), appelée directement depuis l'appareil.
// Pas de serveur : la clé est saisie dans les Paramètres et reste dans le localStorage de l'appareil
// (hors des réglages exportés et des sauvegardes Drive). Sans clé, hors ligne, trop lent ou en erreur :
// on garde l'analyse locale (parseQuickAdd).
import { buildGroqBody, mergeGroqResult, parseQuickAdd, GROQ_DEFAULT_MODEL, todayStr, buildAssistantBody, parseAssistantResult, localPlan, cleanDictation } from '../core';

export const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const LS_KEY = 'zenith_groq_key';
const LS_MODEL = 'zenith_groq_model';

export const groqConfig = {
  get key() { try { return localStorage.getItem(LS_KEY) || ''; } catch { return ''; } },
  set key(v) { try { v ? localStorage.setItem(LS_KEY, String(v).trim()) : localStorage.removeItem(LS_KEY); } catch {} },
  get model() { try { return localStorage.getItem(LS_MODEL) || GROQ_DEFAULT_MODEL; } catch { return GROQ_DEFAULT_MODEL; } },
  set model(v) { try { v && v !== GROQ_DEFAULT_MODEL ? localStorage.setItem(LS_MODEL, v) : localStorage.removeItem(LS_MODEL); } catch {} },
};

/** Appel brut : renvoie le contenu JSON (texte) du message, ou lève une erreur. */
export async function groqChat(body, { apiKey, timeoutMs = 5000, fetchImpl = globalThis.fetch } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(GROQ_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const err = new Error(res.status === 401 ? 'Clé Groq refusée' : res.status === 429 ? 'Quota Groq atteint' : `Groq : erreur ${res.status}`);
      err.status = res.status;
      throw err;
    }
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new Error('Réponse Groq vide');
    return content;
  } finally { clearTimeout(timer); }
}

/**
 * Analyse « intelligente » d'une saisie : Groq si possible, sinon l'analyse locale.
 * @returns {Promise<{ result: import('../types').QuickAdd, source: 'ai' | 'local', error?: string }>}
 */
export async function smartParse(text, { categories = [], today = todayStr(), apiKey = groqConfig.key, model = groqConfig.model,
  timeoutMs = 5000, fetchImpl = globalThis.fetch, online = globalThis.navigator?.onLine ?? true } = {}) {
  const local = parseQuickAdd(text, { today, categories });
  if (!apiKey || !online || !fetchImpl) return { result: local, source: 'local' };
  try {
    const content = await groqChat(buildGroqBody(text, { today, categories, model }), { apiKey, timeoutMs, fetchImpl });
    const merged = mergeGroqResult(content, local, { today, categories });
    return merged ? { result: merged, source: 'ai' } : { result: local, source: 'local', error: 'Réponse Groq illisible' };
  } catch (e) {
    return { result: local, source: 'local', error: e?.name === 'AbortError' ? 'Groq trop lent' : (e?.message || 'Groq indisponible') };
  }
}

/**
 * Assistant du bouton + : conversation → plan de tâches (avec sous-tâches) ou question de précision.
 * @param {{ role: 'user' | 'assistant', content: string }[]} history
 * @returns {Promise<{ plan: import('../core').AssistantPlan, source: 'ai' | 'local', error?: string }>}
 */
export async function assistantPlan(history, { categories = [], today = todayStr(), apiKey = groqConfig.key, model = groqConfig.model,
  allowQuestion = true, timeoutMs = 20000, fetchImpl = globalThis.fetch, online = globalThis.navigator?.onLine ?? true } = {}) {
  const userText = history.filter(t => t.role === 'user').map(t => t.content).join('\n');
  const sent = cleanDictation(userText);
  const local = () => localPlan(sent || userText, { today, categories });
  const debug = { sent, model: 'local', ms: 0, raw: '' };
  if (!apiKey || !online || !fetchImpl) return { plan: local(), source: 'local', debug };
  const t0 = Date.now();
  try {
    const content = await groqChat(buildAssistantBody(history, { today, categories, model, allowQuestion }), { apiKey, timeoutMs, fetchImpl });
    Object.assign(debug, { model, ms: Date.now() - t0, raw: content });
    const plan = parseAssistantResult(content, { today, categories });
    return plan ? { plan, source: 'ai', debug } : { plan: local(), source: 'local', error: 'Réponse Groq illisible', debug };
  } catch (e) {
    Object.assign(debug, { model, ms: Date.now() - t0 });
    return { plan: local(), source: 'local', error: e?.name === 'AbortError' ? 'Groq trop lent' : (e?.message || 'Groq indisponible'), debug };
  }
}

export const GROQ_STT_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
/** Transcription d'un enregistrement (Whisper sur Groq) → texte */
export async function transcribe(blob, { apiKey = groqConfig.key, timeoutMs = 20000, fetchImpl = globalThis.fetch } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const form = new FormData();
    const ext = (blob.type.split('/')[1] || 'webm').split(';')[0];
    form.append('file', blob, `dictee.${ext}`);
    form.append('model', 'whisper-large-v3-turbo');
    form.append('language', 'fr');
    form.append('response_format', 'json');
    const res = await fetchImpl(GROQ_STT_URL, { method: 'POST', headers: { Authorization: `Bearer ${apiKey}` }, body: form, signal: ctrl.signal });
    if (!res.ok) throw new Error(res.status === 401 ? 'Clé Groq refusée' : `Transcription : erreur ${res.status}`);
    return String((await res.json())?.text || '').trim();
  } finally { clearTimeout(timer); }
}
