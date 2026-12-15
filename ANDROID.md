# Zenith sur Android (Capacitor)

L'app Android embarque la même interface que la PWA (`index.html`, `app.js`, `style.css`) dans une WebView Capacitor 9, avec quelques fonctions natives en plus.

## Ce que l'app Android ajoute

| Fonction | Comment ça marche |
|---|---|
| **Agenda du téléphone** | L'onglet Agenda lit les agendas synchronisés sur le téléphone (Google Agenda compris) via `@ebarooni/capacitor-calendar`. Les tâches datées peuvent y être ajoutées. Plus besoin du jeton Google Agenda d'une heure. |
| **Partager vers Zenith** | Depuis n'importe quelle app (dont une réponse de Gemini), *Partager → Zenith* : le texte devient une tâche (1re ligne = titre, le reste = notes). |
| **Sélection de texte** | Sélectionner un texte → menu *Ajouter à Zenith*. |
| **Raccourcis** | Appui long sur l'icône : *Nouvelle tâche*, *Agenda*. |
| **Liens `zenith://`** | `zenith://add?title=Appeler%20le%20garage&date=2026-12-16&time=15:00&priority=high` crée une tâche. `zenith://new` ouvre le formulaire. `zenith://open?tab=agenda` ouvre un onglet. Utilisable depuis Tasker, les Routines, un widget de raccourci… |
| **Google Tasks → Zenith** | Ce que tu dictes à Gemini (« ajoute la tâche… ») part dans Google Tasks. Zenith l'importe à l'ouverture et à chaque retour au premier plan, puis la coche dans Google Tasks (désactivable). Marche aussi dans la PWA, tant que le jeton Google est valide. |
| **Connexion Google native** | Google bloque l'OAuth dans une WebView : sur Android, Drive, Agenda et Tasks passent par `@capgo/capacitor-social-login`. |

Tout ce qui vient de l'extérieur passe par une **boîte de réception native** (`ZenithInboxPlugin.java`), vidée par l'interface au démarrage et au retour au premier plan. C'est là que se brancheront les AppFunctions (voir plus bas).

## Construire l'APK

### Sans rien installer : GitHub Actions
Chaque push construit l'APK (workflow *APK Android*). Il se télécharge dans l'onglet **Actions** du dépôt → dernier run → artefact `zenith-debug-apk`.

### En local
Prérequis : Node 24+, JDK 21, Android Studio (SDK 37).
```bash
npm install
npm run android:sync   # copie la PWA dans www/ puis dans le projet Android
npm run android:open   # ouvre Android Studio → Run
# ou : npm run android:apk  → android/app/build/outputs/apk/debug/app-debug.apk
```
Après chaque modification de `app.js`, `index.html` ou `style.css` : `npm run android:sync`.

## Configurer la connexion Google sur Android (une fois)

1. **Clé de signature stable.** Sur ton PC, la clé debug est `~/.android/debug.keystore` (créée par Android Studio). Pour que l'APK de GitHub Actions ait la même empreinte, ajoute-la comme secret du dépôt :
   ```bash
   base64 -w0 ~/.android/debug.keystore   # macOS : base64 -i ~/.android/debug.keystore
   ```
   GitHub → Settings → Secrets and variables → Actions → *New repository secret* `DEBUG_KEYSTORE_BASE64`.
2. **Empreinte SHA-1** : `keytool -list -v -keystore ~/.android/debug.keystore -storepass android -alias androiddebugkey` (le workflow l'affiche aussi dans ses logs).
3. **Google Cloud Console**, même projet que la sync Drive :
   - *APIs & Services → Library* : activer **Google Tasks API** (en plus de Drive et Calendar).
   - *Credentials → Create credentials → OAuth client ID → Android* : package `fr.bemps.zenith`, SHA-1 de l'étape 2.
   - Garder le client **Web** existant : c'est son Client ID qu'on colle dans l'app (Paramètres → Sync cloud).
   - Écran de consentement : ajouter les scopes `tasks` et `calendar.events`, et ton compte comme utilisateur test.

## Gemini : ce qui marche, ce qui viendra

- **Aujourd'hui** : Gemini range tâches et rappels dans Google Tasks, et les événements dans Google Agenda. Zenith récupère les deux (import Google Tasks, agenda du téléphone). Limite : Google Tasks ne garde que la date, pas l'heure.
- **Demain : AppFunctions.** C'est l'API Android (Jetpack `androidx.appfunctions`, stable depuis novembre 2026) qui permet à Gemini d'appeler directement une fonction de l'app (« crée une tâche dans Zenith »). Conditions : Android 16+, code Kotlin, et inscription au *Connected Apps Platform* de Google (accès anticipé, ouvert par vagues : developers.google.com/connected-apps). Le projet est déjà en compileSdk 37 / AGP 9.4, ce qu'exigent les AppFunctions. Une fois l'accès obtenu, il suffira d'ajouter un `AppFunctionService` dont la fonction `createTask` appelle `ZenithInboxPlugin.enqueue(...)`.
