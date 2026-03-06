# ⚡ Zenith — Application de productivité PWA

Application de productivité offline-first : gestion de tâches, timer Pomodoro, notes Markdown, statistiques.

## ✨ Fonctionnalités

- **Tâches** — priorités, catégories, tags, sous-tâches, drag & drop manuel
- **Pomodoro** — durées configurables, historique de sessions, ambiances sonores
- **Notes** — éditeur Markdown avec prévisualisation, couleurs, épingle
- **Stats** — graphiques de productivité, streak, répartition par catégorie
- **Ambiance sonore** — 8 sons synthétisés (offline) + qualité HD via Freesound (online)
- **Cloud Sync** — sauvegarde JSON sur Google Drive (optionnel)
- **PWA** — installable, 100% offline grâce au Service Worker

## 🚀 Déploiement

### Prérequis
- Compte [GitHub](https://github.com)
- Compte [Netlify](https://netlify.com)

### 1 — GitHub

```bash
git init
git add .
git commit -m "feat: Zenith v3 initial deploy"
git branch -M main
git remote add origin https://github.com/TON_USERNAME/zenith.git
git push -u origin main
```

### 2 — Netlify (depuis l'interface)

1. [app.netlify.com](https://app.netlify.com) → **Add new site** → **Import an existing project**
2. Connecte ton compte GitHub
3. Sélectionne le repo `zenith`
4. **Build settings** : tout laisser vide (site statique)
5. **Deploy site** → ✅

### 3 — Google Drive Sync (optionnel)

1. Va sur [console.cloud.google.com](https://console.cloud.google.com)
2. Crée un projet → **APIs & Services** → **Enable APIs** → cherche **Google Drive API** → Activer
3. **Credentials** → **Create Credentials** → **OAuth 2.0 Client ID**
4. Type : **Web application**
5. **Authorized JavaScript origins** :
   ```
   https://ton-app.netlify.app
   https://ton-domaine.fr   ← si domaine perso
   ```
6. Copie le **Client ID** → dans l'app : Paramètres → Sync Cloud → Coller

## 🛠 Stack technique

| Couche | Techno |
|--------|--------|
| UI | Vanilla JS, CSS custom (Material You inspired) |
| Données | IndexedDB via `idb@8` |
| Recherche | Fuse.js |
| Dates | Day.js (fr) |
| Animations | Anime.js, canvas-confetti |
| Graphiques | Chart.js 4 |
| Markdown | Marked.js |
| Drag & Drop | SortableJS |
| Audio | Web Audio API (offline) + Howler.js (online) |
| PWA | Service Worker, Web App Manifest |

## 📁 Structure

```
zenith/
├── index.html          ← App complète (single-file)
├── manifest.json       ← PWA manifest
├── sw.js               ← Service Worker
├── netlify.toml        ← Config Netlify
├── favicon.ico
└── icons/
    ├── icon.svg        ← Source vectorielle
    ├── icon-192x192.png
    ├── icon-512x512.png
    ├── apple-touch-icon.png
    └── ...
```

## 📝 Licence

MIT — libre d'utilisation, modification et distribution.
