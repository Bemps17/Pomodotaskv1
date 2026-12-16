// =====================================================================
// Zenith — BANQUE DE SONS
// Tous les sons de l'app passent par ce fichier : ambiances du Pomodoro,
// alarmes de fin de session, petits sons d'interface et annonces vocales.
// Un seul AudioContext, un seul catalogue, une seule API : window.SoundBank.
// Aucune bibliothèque externe : Web Audio natif, fonctionne hors ligne
// (PWA et APK Android).
// =====================================================================
(function () {
'use strict';

// ── Réglages fournis par l'app (SoundBank.configure) ─────────────────
let cfg = {
  settings: () => ({ voiceEnabled: true, sound: { enabled: true, alarm: 'bell', alarmVolume: 70, taskComplete: true, voiceVolume: 100, ambientVolume: 40 } }),
  onEngine: () => {},   // (mode) → 'file' | 'synth' | 'local' | null
  onMessage: () => {},  // (html) → toast
};

// ── Contexte audio unique ─────────────────────────────────────────────
// master  : bus des ambiances (volume du curseur « Ambiance »)
// sfx     : bus des alarmes et sons d'interface (volume réglé à chaque son)
// limiter : compresseur anti-saturation commun
const AC = {
  ctx: null,
  master: null,
  sfx: null,
  limiter: null,

  init() {
    if (this.ctx) return true;
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    } catch (e) { return false; }
    this.limiter = this.ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -3;
    this.limiter.knee.value      = 3;
    this.limiter.ratio.value     = 20;
    this.limiter.attack.value    = 0.001;
    this.limiter.release.value   = 0.25;
    this.limiter.connect(this.ctx.destination);
    this.master = this.ctx.createGain();
    this.master.gain.value = ambientVolume;
    this.master.connect(this.limiter);
    this.sfx = this.ctx.createGain();
    this.sfx.connect(this.limiter);
    return true;
  },

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  },

  get t() { return this.ctx ? this.ctx.currentTime : 0; },
};

// ── État des ambiances ────────────────────────────────────────────────
let currentSound  = 'none';
let ambientVolume = 0.4;   // 0..1
let activeNodes   = [];    // noeuds Web Audio → cleanup au changement
let activeTimers  = [];    // setTimeout IDs → cleanup
let activeFile    = null;  // { src, gain } du fichier en lecture
let localFile     = null;  // { name, buffer } fichier choisi par l'utilisateur
const bufferCache = new Map(); // url → AudioBuffer décodé

// ── Helpers de synthèse ───────────────────────────────────────────────

// ── Helpers de synthèse ───────────────────────────────────────────────

/** Générateur de bruit : white | pink | brown */
function makeNoise(type = 'pink', durationSec = 30) {
  const sr  = AC.ctx.sampleRate;
  const len = Math.ceil(sr * durationSec);
  const buf = AC.ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    if (type === 'white') {
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    } else if (type === 'pink') {
      // Algoritme Voss-McCartney simplifié
      let b0=0,b1=0,b2=0,b3=0,b4=0,b5=0,b6=0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0=.99886*b0+w*.0555179; b1=.99332*b1+w*.0750759;
        b2=.96900*b2+w*.1538520; b3=.86650*b3+w*.3104856;
        b4=.55000*b4+w*.5329522; b5=-.7616*b5-w*.0168980;
        d[i] = (b0+b1+b2+b3+b4+b5+b6+w*.5362) * 0.11;
        b6 = w * 0.115926;
      }
    } else if (type === 'brown') {
      let last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      }
    }
  }
  const src = AC.ctx.createBufferSource();
  src.buffer = buf;
  src.loop   = true;
  return src;
}

/** Filtre passe-bande/bas/haut rapide */
function makeFilter(type, freq, Q = 1) {
  const f = AC.ctx.createBiquadFilter();
  f.type            = type;
  f.frequency.value = freq;
  f.Q.value         = Q;
  return f;
}

/** Gain simple */
function makeGain(val = 1) {
  const g = AC.ctx.createGain();
  g.gain.value = val;
  return g;
}

/** LFO qui module un AudioParam */
function makeLFO(freq, depth, targetParam) {
  const lfo = AC.ctx.createOscillator();
  const lfoG = AC.ctx.createGain();
  lfo.type            = 'sine';
  lfo.frequency.value = freq;
  lfoG.gain.value     = depth;
  lfo.connect(lfoG);
  lfoG.connect(targetParam);
  lfo.start();
  return { lfo, lfoG };
}

/** Enregistre nodes pour cleanup */
function reg(...nodes) { nodes.forEach(n => activeNodes.push(n)); }

/** Scheduler récursif sécurisé */
function schedule(soundName, fn, minMs, maxMs) {
  if (currentSound !== soundName) return;
  const id = setTimeout(() => {
    if (currentSound !== soundName) return;
    fn();
    schedule(soundName, fn, minMs, maxMs);
  }, minMs + Math.random() * (maxMs - minMs));
  activeTimers.push(id);
}

/** Sine one-shot avec envelope */
function ping(freq, durSec, gainDb = -20, destNode = AC.master) {
  const osc = AC.ctx.createOscillator();
  const env = AC.ctx.createGain();
  const vol = makeGain(0);
  osc.type            = 'sine';
  osc.frequency.value = freq;
  osc.connect(env); env.connect(vol); vol.connect(destNode);
  vol.gain.value = dbToGain(gainDb);
  env.gain.setValueAtTime(1, AC.t);
  env.gain.exponentialRampToValueAtTime(0.0001, AC.t + durSec);
  osc.start(); osc.stop(AC.t + durSec + 0.05);
}

// =====================================================================
// AMBIANCES
// =====================================================================

// ── 🌧 PLUIE ──────────────────────────────────────────────────────────
function soundRain() {
  // Fond continu : bruit rose filtré passe-bas + passe-haut → texture pluie
  const noise = makeNoise('pink', 20);
  const hipass = makeFilter('highpass', 500, 0.5);
  const lopass = makeFilter('lowpass', 4000, 0.8);
  const g = makeGain(0.55);
  noise.connect(hipass); hipass.connect(lopass); lopass.connect(g); g.connect(AC.master);
  noise.start();
  reg(noise, hipass, lopass, g);

  // Bruissement de fond (bruit brun grave = impact des gouttes au sol)
  const base = makeNoise('brown', 15);
  const baseF = makeFilter('lowpass', 300, 0.5);
  const baseG = makeGain(0.18);
  base.connect(baseF); baseF.connect(baseG); baseG.connect(AC.master);
  base.start();
  reg(base, baseF, baseG);

  // Gouttes individuelles (impulsions aléatoires)
  function drop() {
    const count = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < count; i++) {
      setTimeout(() => {
        if (currentSound !== 'rain') return;
        const dn = makeNoise('white', 0.08);
        const df = makeFilter('bandpass', 3000 + Math.random() * 5000, 4 + Math.random() * 4);
        const de = makeGain(0);
        dn.connect(df); df.connect(de); de.connect(AC.master);
        de.gain.setValueAtTime(0.08 + Math.random() * 0.1, AC.t);
        de.gain.exponentialRampToValueAtTime(0.0001, AC.t + 0.06 + Math.random() * 0.06);
        dn.start(); dn.stop(AC.t + 0.15);
        reg(dn, df, de);
      }, i * (20 + Math.random() * 60));
    }
  }
  // 3 flux parallèles de gouttes
  schedule('rain', drop, 50, 250);
  activeTimers.push(setTimeout(() => schedule('rain', drop, 60, 280), 90));
  activeTimers.push(setTimeout(() => schedule('rain', drop, 40, 200), 170));
}

// ── ⛈ ORAGE ───────────────────────────────────────────────────────────
function soundThunderstorm() {
  soundRain();
  currentSound = 'thunderstorm';

  // Vent rafale — bruit brun avec LFO lent sur le gain
  const wind = makeNoise('brown', 20);
  const windF = makeFilter('lowpass', 350, 0.4);
  const windG = makeGain(0.25);
  wind.connect(windF); windF.connect(windG); windG.connect(AC.master);
  wind.start();
  const lfoW = makeLFO(0.07, 0.15, windG.gain);
  reg(wind, windF, windG, lfoW);

  // Tonnerres
  function thunder() {
    // Grondement grave
    const tn = makeNoise('brown', 5);
    const tf  = makeFilter('lowpass', 100, 0.5);
    const tg  = makeGain(0);
    tn.connect(tf); tf.connect(tg); tg.connect(AC.master);
    const dur = 1.5 + Math.random() * 3;
    tg.gain.setValueAtTime(0, AC.t);
    tg.gain.linearRampToValueAtTime(0.7 + Math.random() * 0.3, AC.t + 0.04);
    tg.gain.exponentialRampToValueAtTime(0.0001, AC.t + dur);
    tn.start(); tn.stop(AC.t + dur + 0.1);
    reg(tn, tf, tg);

    // Clic initial (éclair)
    const cn = makeNoise('white', 0.02);
    const cf = makeFilter('highpass', 200, 1);
    const cg = makeGain(0.5 + Math.random() * 0.5);
    cn.connect(cf); cf.connect(cg); cg.connect(AC.master);
    cn.start(); cn.stop(AC.t + 0.03);
    reg(cn, cf, cg);
  }
  schedule('thunderstorm', thunder, 7000, 22000);
}

// ── 🌲 FORÊT ──────────────────────────────────────────────────────────
function soundForest() {
  // Vent léger dans les feuilles (bruit rose, filtre passe-bas, LFO lent)
  const wind = makeNoise('pink', 20);
  const windF = makeFilter('lowpass', 900, 0.6);
  const windG = makeGain(0.2);
  wind.connect(windF); windF.connect(windG); windG.connect(AC.master);
  wind.start();
  const lfoW = makeLFO(0.12, 0.08, windG.gain);
  reg(wind, windF, windG, lfoW);

  // Bruissements de feuilles (bruit blanc high-pass pulsé)
  const leaves = makeNoise('white', 15);
  const leafF  = makeFilter('bandpass', 6000, 1.5);
  const leafG  = makeGain(0.07);
  leaves.connect(leafF); leafF.connect(leafG); leafG.connect(AC.master);
  leaves.start();
  const lfoL = makeLFO(0.3, 0.05, leafG.gain);
  reg(leaves, leafF, leafG, lfoL);

  // Oiseaux (motifs FM)
  const SPECIES = [
    // [freq1, freq2, ...], intervalle_note_ms, volume_db
    { notes:[3200,3800,3200],       gap:80,  vol:-10 },   // mésange
    { notes:[1800,2400,1800,2400],  gap:110, vol:-12 },   // pinson
    { notes:[4200,3600,4800],       gap:70,  vol:-13 },   // sittelle
    { notes:[1400,2000,2600,2000],  gap:120, vol:-11 },   // rouge-gorge
    { notes:[2800,3200,2800,3600,2800], gap:90, vol:-14 },// fauvette
  ];

  function bird() {
    const sp  = SPECIES[Math.floor(Math.random() * SPECIES.length)];
    const osc = AC.ctx.createOscillator();
    const env = AC.ctx.createGain();
    const vol = makeGain(dbToGain(sp.vol + (Math.random() * 6 - 3)));
    osc.type = 'sine';
    osc.connect(env); env.connect(vol); vol.connect(AC.master);
    env.gain.value = 0;
    osc.start();

    sp.notes.forEach((freq, i) => {
      const t0 = AC.t + i * (sp.gap / 1000);
      const t1 = t0 + sp.gap / 1000 * 0.85;
      osc.frequency.setValueAtTime(freq, t0);
      env.gain.setValueAtTime(0, t0);
      env.gain.linearRampToValueAtTime(1, t0 + 0.012);
      env.gain.setValueAtTime(1, t1 - 0.02);
      env.gain.linearRampToValueAtTime(0, t1);
    });
    const totalDur = sp.notes.length * sp.gap / 1000 + 0.1;
    osc.stop(AC.t + totalDur);
    reg(osc, env, vol);
  }

  // 2-3 oiseaux décalés
  schedule('forest', bird, 1200, 5500);
  activeTimers.push(setTimeout(() => schedule('forest', bird, 1800, 7000), 2000));
  activeTimers.push(setTimeout(() => schedule('forest', bird, 2500, 9000), 4500));
}

// ── 🔥 FEU DE BOIS ────────────────────────────────────────────────────
function soundFire() {
  // Crépitement de base : bruit brun grave
  const base = makeNoise('brown', 20);
  const baseF = makeFilter('lowpass', 600, 0.5);
  const baseG = makeGain(0.35);
  base.connect(baseF); baseF.connect(baseG); baseG.connect(AC.master);
  base.start();
  reg(base, baseF, baseG);

  // Flammes : bruit rose moyen avec LFO sur fréquence de coupure
  const flame = makeNoise('pink', 15);
  const flamF = makeFilter('bandpass', 400, 0.8);
  const flamG = makeGain(0.22);
  flame.connect(flamF); flamF.connect(flamG); flamG.connect(AC.master);
  flame.start();
  const lfoFl = makeLFO(0.9, 150, flamF.frequency);
  const lfoFg = makeLFO(0.5, 0.1, flamG.gain);
  reg(flame, flamF, flamG, lfoFl, lfoFg);

  // Pétillements haute fréquence
  const sizzle = makeNoise('white', 10);
  const sizzF  = makeFilter('highpass', 5000, 1.2);
  const sizzG  = makeGain(0.04);
  sizzle.connect(sizzF); sizzF.connect(sizzG); sizzG.connect(AC.master);
  sizzle.start();
  const lfoSz = makeLFO(1.8, 0.025, sizzG.gain);
  reg(sizzle, sizzF, sizzG, lfoSz);

  // Craquements de branches (impulsions)
  function crackle() {
    const layers = 1 + Math.floor(Math.random() * 3);
    for (let i = 0; i < layers; i++) {
      setTimeout(() => {
        if (currentSound !== 'fire') return;
        const cn = makeNoise('white', 0.05);
        const cf = makeFilter('bandpass', 1500 + Math.random() * 4000, 3 + Math.random() * 5);
        const cg = makeGain(0);
        cn.connect(cf); cf.connect(cg); cg.connect(AC.master);
        const amp = 0.12 + Math.random() * 0.18;
        cg.gain.setValueAtTime(amp, AC.t);
        cg.gain.exponentialRampToValueAtTime(0.0001, AC.t + 0.025 + Math.random() * 0.055);
        cn.start(); cn.stop(AC.t + 0.1);
        reg(cn, cf, cg);
      }, i * (15 + Math.random() * 40));
    }
  }
  schedule('fire', crackle, 80, 700);
  activeTimers.push(setTimeout(() => schedule('fire', crackle, 100, 900), 200));
  activeTimers.push(setTimeout(() => schedule('fire', crackle, 150, 600), 450));
}

// ── ☕ CAFÉ ────────────────────────────────────────────────────────────
function soundCafe() {
  // Murmure ambiant (foule basse) — bruit brun passe-bande
  const crowd = makeNoise('brown', 20);
  const crF1  = makeFilter('highpass', 200, 0.4);
  const crF2  = makeFilter('lowpass', 900, 0.6);
  const crG   = makeGain(0.32);
  crowd.connect(crF1); crF1.connect(crF2); crF2.connect(crG); crG.connect(AC.master);
  crowd.start();
  const lfoC = makeLFO(0.08, 0.06, crG.gain);
  reg(crowd, crF1, crF2, crG, lfoC);

  // Léger sifflement machine à café
  const steam = makeNoise('white', 10);
  const stF   = makeFilter('bandpass', 3000, 4);
  const stG   = makeGain(0.03);
  steam.connect(stF); stF.connect(stG); stG.connect(AC.master);
  steam.start();
  reg(steam, stF, stG);

  // Tintements (tasses / cuillères / monnaie)
  const CLINKS = [
    { freqs:[1200, 1800], vol: -20 },   // petite cuillère
    { freqs:[900],        vol: -18 },   // fond de tasse
    { freqs:[2400, 3600], vol: -24 },   // cliquetis cuillère
    { freqs:[600, 1200],  vol: -16 },   // tasse sur soucoupe
  ];
  function clink() {
    const c = CLINKS[Math.floor(Math.random() * CLINKS.length)];
    c.freqs.forEach((freq, i) => {
      setTimeout(() => {
        if (currentSound !== 'cafe') return;
        const osc = AC.ctx.createOscillator();
        const env = AC.ctx.createGain();
        const vol = makeGain(dbToGain(c.vol + Math.random() * 4 - 2));
        osc.type = i % 2 === 0 ? 'sine' : 'triangle';
        osc.frequency.value = freq;
        osc.connect(env); env.connect(vol); vol.connect(AC.master);
        const dur = 0.3 + Math.random() * 0.5;
        env.gain.setValueAtTime(1, AC.t);
        env.gain.exponentialRampToValueAtTime(0.0001, AC.t + dur);
        osc.start(); osc.stop(AC.t + dur + 0.05);
        reg(osc, env, vol);
      }, i * (60 + Math.random() * 50));
    });
  }
  schedule('cafe', clink, 1500, 9000);
  activeTimers.push(setTimeout(() => schedule('cafe', clink, 2000, 12000), 5000));
}

// ── 🌊 VAGUES ─────────────────────────────────────────────────────────
function soundWaves() {
  // Vague principale — bruit rose avec LFO lent sur filtre (le "wash")
  const ocean = makeNoise('pink', 25);
  const ocF   = makeFilter('lowpass', 1200, 0.7);
  const ocG   = makeGain(0.45);
  ocean.connect(ocF); ocF.connect(ocG); ocG.connect(AC.master);
  ocean.start();
  // LFO sur fréquence de coupure → effet de vague qui monte/descend
  const lfoOc = makeLFO(0.10, 600, ocF.frequency);
  // LFO sur gain → respiration du volume
  const lfoVo = makeLFO(0.10, 0.15, ocG.gain);
  reg(ocean, ocF, ocG, lfoOc, lfoVo);

  // Déferlement grave (impact)
  const surf = makeNoise('brown', 20);
  const sfF  = makeFilter('lowpass', 180, 0.4);
  const sfG  = makeGain(0.25);
  surf.connect(sfF); sfF.connect(sfG); sfG.connect(AC.master);
  surf.start();
  const lfoSu = makeLFO(0.10, 0.12, sfG.gain);
  reg(surf, sfF, sfG, lfoSu);

  // Éclaboussures (fréquences hautes)
  const spray = makeNoise('white', 15);
  const spF   = makeFilter('highpass', 5000, 1);
  const spG   = makeGain(0.06);
  spray.connect(spF); spF.connect(spG); spG.connect(AC.master);
  spray.start();
  const lfoSp = makeLFO(0.10, 0.04, spG.gain);
  reg(spray, spF, spG, lfoSp);
}

// ── 🪐 ESPACE ─────────────────────────────────────────────────────────
function soundSpace() {
  // Drones harmoniques graves (sinusoïdes légèrement désaccordées)
  const DRONES = [
    { freq:55,    type:'sine',     vol:-16 },
    { freq:82.5,  type:'sine',     vol:-19 },
    { freq:110,   type:'triangle', vol:-22 },
    { freq:165,   type:'sine',     vol:-24 },
    { freq:220,   type:'sine',     vol:-26 },
  ];
  DRONES.forEach(({ freq, type, vol }, i) => {
    const osc = AC.ctx.createOscillator();
    const env = AC.ctx.createGain();
    osc.type = type;
    // Légère dérive de pitch → vivant
    osc.frequency.value = freq + (Math.random() * 0.4 - 0.2);
    osc.connect(env); env.connect(AC.master);
    env.gain.value = 0;
    osc.start();
    // Fade in progressif décalé
    env.gain.setValueAtTime(0, AC.t + i * 0.5);
    env.gain.linearRampToValueAtTime(dbToGain(vol), AC.t + i * 0.5 + 3);
    // LFO très lent (tremolo cosmique)
    const lfo = makeLFO(0.015 + i * 0.008, dbToGain(vol) * 0.3, env.gain);
    reg(osc, env, lfo);
  });

  // Nappes spatiales (bruit rose très filtré)
  const pad = makeNoise('pink', 20);
  const padF = makeFilter('bandpass', 300, 0.2);
  const padG = makeGain(0.08);
  pad.connect(padF); padF.connect(padG); padG.connect(AC.master);
  pad.start();
  const lfoP = makeLFO(0.025, 0.04, padG.gain);
  reg(pad, padF, padG, lfoP);

  // Pings cosmiques (sons métalliques espacés)
  function cosmicPing() {
    const freq = 300 + Math.random() * 1200;
    // Double oscillateur légèrement désaccordé → battemement
    [freq, freq * 1.003].forEach(f => {
      const osc = AC.ctx.createOscillator();
      const env = AC.ctx.createGain();
      const vol = makeGain(dbToGain(-22 + Math.random() * 6));
      osc.type = 'sine';
      osc.frequency.value = f;
      osc.connect(env); env.connect(vol); vol.connect(AC.master);
      const dur = 3 + Math.random() * 5;
      env.gain.setValueAtTime(1, AC.t);
      env.gain.exponentialRampToValueAtTime(0.0001, AC.t + dur);
      osc.start(); osc.stop(AC.t + dur + 0.1);
      reg(osc, env, vol);
    });
  }
  schedule('space', cosmicPing, 6000, 28000);
}


// =====================================================================
// CATALOGUE — une entrée par son
// ambiances : synth = synthèse Web Audio (toujours dispo, hors ligne)
//             files = enregistrements réels (Freesound, CC0), essayés
//                     d'abord ; mis en cache par le service worker
// alarms    : sons de fin de session Pomodoro, synthétisés
// ui        : petits sons d'interface, synthétisés
// =====================================================================
const FREESOUND = 'https://cdn.freesound.org/previews/';
const AMBIENCES = {
  rain:         { label: 'Pluie',  icon: 'cloud-rain', synth: soundRain,         files: ['346/346641-hq.mp3', '531/531375-hq.mp3'] },
  thunderstorm: { label: 'Orage',  icon: 'lightning',  synth: soundThunderstorm, files: ['72/72800-hq.mp3',   '398/398714-hq.mp3'] },
  forest:       { label: 'Forêt',  icon: 'tree',       synth: soundForest,       files: ['416/416529-hq.mp3', '462/462362-hq.mp3'] },
  fire:         { label: 'Feu',    icon: 'fire',       synth: soundFire,         files: ['270/270523-hq.mp3', '189/189485-hq.mp3'] },
  cafe:         { label: 'Café',   icon: 'coffee',     synth: soundCafe,         files: ['170/170970-hq.mp3', '174/174267-hq.mp3'] },
  waves:        { label: 'Vagues', icon: 'waves',      synth: soundWaves,        files: ['399/399934-hq.mp3', '380/380392-hq.mp3'] },
  space:        { label: 'Espace', icon: 'planet',     synth: soundSpace,        files: ['270/270402-hq.mp3', '493/493159-hq.mp3'] },
};
Object.values(AMBIENCES).forEach(a => { a.files = a.files.map(f => FREESOUND + f); });

// Une note : oscillateur + enveloppe (attaque, décroissance exponentielle)
function sfxNote(ctx, out, freq, at, dur, { type = 'sine', gain = 0.3, attack = 0.008, slideTo = null } = {}) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, at + dur * 0.8);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g); g.connect(out);
  o.start(at); o.stop(at + dur + 0.05);
}

// play(ctx, out, t) joue le son et renvoie sa durée en secondes
const ALARMS = {
  bell: { label: 'Cloche', play(ctx, out, t) {
    [0, 1.3].forEach(d => [[1, .32], [2.01, .12], [2.76, .08], [5.4, .04]].forEach(([m, g]) => sfxNote(ctx, out, 880 * m, t + d, 2.2, { gain: g })));
    return 3.4;
  } },
  chime: { label: 'Carillon', play(ctx, out, t) {
    [0, 1.1].forEach(d => [1046.5, 1318.5, 1568, 2093].forEach((f, i) => sfxNote(ctx, out, f, t + d + i * .16, 1.3, { gain: .22, type: 'triangle' })));
    return 2.8;
  } },
  digital: { label: 'Bips', play(ctx, out, t) {
    [0, .7, 1.4].forEach(d => [0, .14, .28].forEach(b => sfxNote(ctx, out, 1250, t + d + b, .1, { type: 'square', gain: .09, attack: .004 })));
    return 1.9;
  } },
  gong: { label: 'Gong', play(ctx, out, t) {
    [[1, .4], [1.48, .18], [2.12, .12], [2.93, .06]].forEach(([m, g]) => sfxNote(ctx, out, 98 * m, t, 4.5, { gain: g, attack: .02 }));
    return 4;
  } },
  soft: { label: 'Douce', play(ctx, out, t) {
    [[523.25, 0], [659.25, .45], [783.99, .9]].forEach(([f, d]) => sfxNote(ctx, out, f, t + d, 1.8, { gain: .2, attack: .25 }));
    return 2.8;
  } },
  birds: { label: 'Oiseaux', play(ctx, out, t) {
    [0, .22, .5, 1.2, 1.38, 1.7].forEach((d, i) => sfxNote(ctx, out, 2400 + (i % 3) * 350, t + d, .16, { gain: .12, slideTo: 3600 + (i % 2) * 500, attack: .01 }));
    return 2.1;
  } },
  none: { label: 'Aucun son', play() { return 0; } },
};

const UI_SOUNDS = {
  complete: { label: 'Tâche cochée', play(ctx, out, t) { sfxNote(ctx, out, 660, t, .16, { gain: .25, slideTo: 990 }); sfxNote(ctx, out, 1320, t + .1, .3, { gain: .14 }); return .4; } },
  tick:     { label: 'Sous-tâche cochée', play(ctx, out, t) { sfxNote(ctx, out, 1500, t, .08, { gain: .12, type: 'triangle' }); return .1; } },
};

// =====================================================================
// LECTURE DES AMBIANCES
// =====================================================================

/** Arrête l'ambiance en cours (fondu 300 ms) */
function stopAmbient() {
  activeTimers.forEach(id => clearTimeout(id));
  activeTimers = [];
  if (activeFile) {
    const { src, gain } = activeFile;
    try {
      gain.gain.cancelScheduledValues(AC.t);
      gain.gain.setValueAtTime(gain.gain.value, AC.t);
      gain.gain.linearRampToValueAtTime(0, AC.t + 0.3);
      setTimeout(() => { try { src.stop(); src.disconnect(); gain.disconnect(); } catch (e) {} }, 350);
    } catch (e) {}
    activeFile = null;
  }
  const nodes = activeNodes;
  activeNodes = [];
  if (nodes.length && AC.master) {
    // Les noeuds de synthèse passent par master : on le baisse puis on le remet
    AC.master.gain.cancelScheduledValues(AC.t);
    AC.master.gain.setValueAtTime(AC.master.gain.value, AC.t);
    AC.master.gain.linearRampToValueAtTime(0, AC.t + 0.3);
    setTimeout(() => {
      nodes.forEach(n => {
        try { n.lfo ? (n.lfo.stop(), n.lfoG.disconnect()) : (n.stop?.(), n.disconnect?.()); }
        catch (e) {}
      });
      if (AC.master) {
        AC.master.gain.cancelScheduledValues(AC.t);
        AC.master.gain.setValueAtTime(ambientVolume, AC.t);
      }
    }, 320);
  }
  currentSound = 'none';
}

/** Télécharge (ou reprend en mémoire) et décode un fichier audio */
async function loadBuffer(url) {
  if (bufferCache.has(url)) return bufferCache.get(url);
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const buffer = await AC.ctx.decodeAudioData(await res.arrayBuffer());
  bufferCache.set(url, buffer);
  return buffer;
}

/** Joue un AudioBuffer en boucle avec fondu d'entrée, sur le bus ambiance */
function startBuffer(buffer) {
  const src = AC.ctx.createBufferSource();
  const gain = AC.ctx.createGain();
  src.buffer = buffer;
  src.loop = true;
  gain.gain.setValueAtTime(0, AC.t);
  gain.gain.linearRampToValueAtTime(1, AC.t + 0.7);
  src.connect(gain); gain.connect(AC.master);
  src.start();
  activeFile = { src, gain };
}

function startSynth(type) {
  const a = AMBIENCES[type];
  if (!a) return;
  AC.master.gain.cancelScheduledValues(AC.t);
  AC.master.gain.setValueAtTime(ambientVolume, AC.t);
  a.synth();
  cfg.onEngine('synth');
}

/** Essaie les enregistrements, sinon synthèse. Renvoie le mode utilisé. */
async function startRecorded(type) {
  const a = AMBIENCES[type];
  for (const url of a.files) {
    try {
      const buffer = await loadBuffer(url);
      if (currentSound !== type) return null; // changé entre-temps
      startBuffer(buffer);
      cfg.onEngine('file');
      return 'file';
    } catch (e) { /* URL suivante */ }
  }
  return null;
}

let playToken = 0;
/** Point d'entrée unique des ambiances : 'none' | 'local' | clé d'AMBIENCES */
async function playAmbient(type) {
  const token = ++playToken;
  stopAmbient();
  if (type === 'none' || (!AMBIENCES[type] && type !== 'local')) { cfg.onEngine(null); return; }
  if (!AC.init()) return;
  AC.resume();
  await new Promise(r => setTimeout(r, 370)); // laisser finir le fondu
  if (token !== playToken) return;
  currentSound = type;

  if (type === 'local') {
    if (!localFile) { cfg.onMessage('<i class="ph ph-folder-open"></i> Aucun fichier local sélectionné'); return; }
    startBuffer(localFile.buffer);
    cfg.onEngine('local');
    return;
  }
  // Fichiers réels d'abord (réseau ou cache du service worker), sinon synthèse
  const mode = await startRecorded(type);
  if (!mode && currentSound === type && token === playToken) startSynth(type);
}

/** Charge un fichier audio choisi par l'utilisateur (File) */
async function loadLocalFile(file) {
  if (!AC.init()) throw new Error('Web Audio indisponible');
  const buffer = await AC.ctx.decodeAudioData(await file.arrayBuffer());
  localFile = { name: file.name.replace(/\.[^.]+$/, '').slice(0, 14) || 'Fichier local', buffer };
  return localFile.name;
}

/** Volume des ambiances (0..100) */
function setAmbientVolume(percent) {
  ambientVolume = Math.max(0, Math.min(1, Number(percent) / 100));
  if (AC.master) {
    AC.master.gain.cancelScheduledValues(AC.t);
    AC.master.gain.setValueAtTime(ambientVolume, AC.t);
  }
}

// Connexion retrouvée : la synthèse laisse place aux enregistrements
window.addEventListener('online', async () => {
  const type = currentSound;
  if (!AMBIENCES[type] || activeFile) return;
  const token = playToken;
  try {
    const buffer = await loadBuffer(AMBIENCES[type].files[0]);
    if (token !== playToken || currentSound !== type) return;
    stopAmbient(); currentSound = type;
    setTimeout(() => {
      if (token !== playToken || currentSound !== type) return;
      startBuffer(buffer); cfg.onEngine('file');
      cfg.onMessage('<i class="ph ph-wifi-high"></i> Connexion rétablie — sons réels');
    }, 370);
  } catch (e) {}
});

// =====================================================================
// ALARMES, SONS D'INTERFACE, VOIX
// =====================================================================

/** Joue une alarme. Renvoie sa durée (s) pour enchaîner l'annonce vocale. */
function playAlarm(name, volume, { force = false } = {}) {
  const s = cfg.settings().sound;
  name = name ?? s.alarm;
  volume = volume ?? s.alarmVolume;
  const alarm = ALARMS[name];
  if ((!s.enabled && !force) || !alarm || name === 'none') return 0;
  if (!AC.init()) return 0;
  AC.resume();
  const out = AC.ctx.createGain();
  out.gain.value = Math.max(0, Math.min(1, volume / 100));
  out.connect(AC.sfx);
  return alarm.play(AC.ctx, out, AC.t + 0.03);
}

/** Petit son d'interface ('complete' | 'tick') */
function playUi(kind, { force = false } = {}) {
  const s = cfg.settings().sound;
  const ui = UI_SOUNDS[kind];
  if (!ui || (!force && (!s.enabled || !s.taskComplete))) return 0;
  if (!AC.init()) return 0;
  AC.resume();
  const out = AC.ctx.createGain();
  out.gain.value = Math.max(0.05, s.alarmVolume / 100) * .8;
  out.connect(AC.sfx);
  return ui.play(AC.ctx, out, AC.t + 0.01);
}

/** Annonce vocale (synthèse vocale du système, en français) */
function speak(text, { force = false } = {}) {
  const st = cfg.settings();
  if (!text || !('speechSynthesis' in window)) return;
  if (!force && (!st.voiceEnabled || !st.sound.enabled)) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'fr-FR';
    u.volume = Math.max(0, Math.min(1, (st.sound.voiceVolume ?? 100) / 100));
    const fr = speechSynthesis.getVoices().find(v => v.lang?.startsWith('fr'));
    if (fr) u.voice = fr;
    speechSynthesis.speak(u);
  } catch (e) {}
}

/** Fin de session Pomodoro : alarme puis annonce vocale */
function announce(text) {
  const sec = playAlarm();
  setTimeout(() => speak(text), Math.min(sec, 2.5) * 1000);
}

const list = obj => Object.entries(obj).map(([key, v]) => ({ key, label: v.label, icon: v.icon }));

window.SoundBank = {
  configure(opts) { cfg = { ...cfg, ...opts }; },
  // Catalogue
  ambiences: list(AMBIENCES),
  alarms: list(ALARMS),
  ui: list(UI_SOUNDS),
  // Ambiances
  // Débloque l'audio pendant un geste de l'utilisateur (avant une alarme différée)
  unlock() { if (AC.init()) AC.resume(); },
  playAmbient, stopAmbient, setAmbientVolume, loadLocalFile,
  get current() { return currentSound; },
  get localFileName() { return localFile?.name || ''; },
  // Alarmes, interface, voix
  playAlarm, playUi, speak, announce,
};
})();
