// Messages éphémères en bas de l'écran (#toast), avec un bouton d'action facultatif.
// Mise en page : icône | texte (2 lignes max, coupé par « … ») | bouton. Rien ne déborde du cadre.
import { escHtml } from '../core';
import { haptic } from '../platform/haptics.js';

let timer = null;

function clear() {
  if (timer) { clearTimeout(timer); timer = null; }
}

/**
 * @typedef {{ icon?: string, title: string, detail?: string }} ToastContent
 *   Texte brut (échappé ici) : titre en gras sur une ligne, détail en dessous.
 */

/** @param {string | ToastContent} msg HTML (contenu de l'app uniquement) ou contenu structuré */
function render(msg) {
  if (typeof msg === 'string') return `<span class="toast-text">${msg}</span>`;
  const icon = msg.icon ? `<i class="ph ${escHtml(msg.icon)} toast-icon" aria-hidden="true"></i>` : '';
  const title = `<span class="toast-title">${escHtml(msg.title)}</span>`;
  const detail = msg.detail ? `<span class="toast-detail">${escHtml(msg.detail)}</span>` : '';
  return `${icon}<span class="toast-lines">${title}${detail}</span>`;
}

/**
 * Affiche un message, avec un bouton facultatif.
 * @param {string | ToastContent} msg
 * @param {{ duration?: number | null, action?: { label: string, run: () => void } }} [opts]
 *   duration null = reste affiché jusqu'au clic sur le bouton
 */
export function showActionToast(msg, { duration = 2400, action } = {}) {
  clear();
  const box = document.getElementById('toastMsg');
  box.innerHTML = render(msg);
  box.title = box.textContent.trim();          // texte complet au survol si coupé
  const toast = document.getElementById('toast');
  toast.querySelector('.toast-undo')?.remove();
  toast.classList.toggle('has-action', !!action);
  if (action) {
    const btn = document.createElement('button');
    btn.className = 'toast-undo';
    btn.type = 'button';
    btn.innerHTML = `<i class="ph ph-arrow-counter-clockwise" aria-hidden="true"></i><span>${escHtml(action.label)}</span>`;
    btn.addEventListener('click', () => { clear(); haptic('light'); action.run(); toast.classList.remove('show'); });
    toast.appendChild(btn);
  }
  toast.classList.add('show');
  if (duration !== null) timer = setTimeout(() => toast.classList.remove('show'), duration);
}

/** @param {string | ToastContent} msg @param {number} [dur] */
export function showToast(msg, dur = 2400) {
  showActionToast(msg, { duration: dur });
}

/** Message avec « Annuler » pendant 5 secondes */
export function showUndoToast(msg, undoFn) {
  showActionToast(msg, { duration: 5000, action: { label: 'Annuler', run: undoFn } });
}
