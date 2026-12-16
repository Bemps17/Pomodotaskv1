// Point d'entrée de Zenith (chargé par index.html, assemblé par Vite).
// Polices et icônes : installées par npm et embarquées dans le build (aucun CDN).
import '@fontsource/syne/latin-400.css';
import '@fontsource/syne/latin-600.css';
import '@fontsource/syne/latin-700.css';
import '@fontsource/syne/latin-800.css';
import '@fontsource/syne/latin-ext-400.css';
import '@fontsource/syne/latin-ext-600.css';
import '@fontsource/syne/latin-ext-700.css';
import '@fontsource/syne/latin-ext-800.css';
import '@fontsource-variable/dm-sans/opsz.css';
import '@phosphor-icons/web/regular';
import '@phosphor-icons/web/fill';
import './styles/style.css';

// Branchements à faire avant l'app (les imports s'exécutent dans l'ordre)
import './setup.js';
import './app.js';
