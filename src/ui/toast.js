// Messages éphémères en bas de l'écran (#toast), avec un bouton d'action facultatif.
let timer = null;

function clear() {
  if (timer) { clearTimeout(timer); timer = null; }
}

/**
 * Affiche un message, avec un bouton facultatif.
 * @param {string} msg HTML du message (contenu de l'app uniquement)
 * @param {{ duration?: number | null, action?: { label: string, run: () => void } }} [opts]
 *   duration null = reste affiché jusqu'au clic sur le bouton
 */
export function showActionToast(msg, { duration = 2400, action } = {}) {
  clear();
  document.getElementById('toastMsg').innerHTML = msg;
  const toast = document.getElementById('toast');
  toast.querySelector('.toast-undo')?.remove();
  if (action) {
    const btn = document.createElement('button');
    btn.className = 'toast-undo';
    btn.textContent = action.label;
    btn.addEventListener('click', () => { action.run(); toast.classList.remove('show'); });
    toast.appendChild(btn);
  }
  toast.classList.add('show');
  if (duration !== null) timer = setTimeout(() => toast.classList.remove('show'), duration);
}

/** @param {string} msg @param {number} [dur] */
export function showToast(msg, dur = 2400) {
  showActionToast(msg, { duration: dur });
}

/** Message avec « Annuler ↩ » pendant 5 secondes */
export function showUndoToast(msg, undoFn) {
  showActionToast(msg, { duration: 5000, action: { label: 'Annuler ↩', run: undoFn } });
}
