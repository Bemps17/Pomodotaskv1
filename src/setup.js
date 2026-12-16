// Branchements exécutés avant l'app (src/main.js importe ce fichier en premier).
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import * as ZenithCore from './core';
import { SoundBank } from './sounds.js';

// Le Markdown des notes passe par marked puis DOMPurify
ZenithCore.setMarkdownLibs({ marked, DOMPurify });

// Accès pour le débogage et les tests de bout en bout (tests/e2e)
Object.assign(window, { ZenithCore, SoundBank });
