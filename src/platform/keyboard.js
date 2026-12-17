// Clavier mobile : expose --kb-h (hauteur du clavier) via visualViewport et marque <html class="kb-open">
// quand un champ a le focus. Le meta viewport « interactive-widget=resizes-content » gère Chrome Android ;
// ceci couvre iOS/WebView où le clavier recouvre la page sans la redimensionner.
const FIELD = 'input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=button]):not([type=submit]), textarea, select, [contenteditable=""], [contenteditable="true"]';

export function initKeyboard() {
  const root = document.documentElement;
  const vv = window.visualViewport;
  const update = () => {
    // Si la fenêtre s'est déjà redimensionnée (resizes-content), innerHeight == vv.height et on obtient 0.
    const kb = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
    root.style.setProperty('--kb-h', (kb > 80 ? kb : 0) + 'px');   // < 80 px : barre d'URL, pas un clavier
  };
  vv?.addEventListener('resize', update);
  vv?.addEventListener('scroll', update);
  const field = () => !!document.activeElement?.matches?.(FIELD);
  document.addEventListener('focusin', () => root.classList.toggle('kb-open', field()));
  document.addEventListener('focusout', () => setTimeout(() => root.classList.toggle('kb-open', field()), 60));
  update();
}
