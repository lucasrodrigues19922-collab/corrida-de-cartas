"use strict";
/* Corrida de Cartas — versão plataforma 2D com cartas.
   IP original: Faísca, uma criaturinha de chama veloz.
   Mecânicas genéricas de plataforma (pulo, anéis coletáveis, bandeira)
   com cartas como poderes durante a fase. */

// ---------------- Física (constantes puras, testáveis) ----------------
const PHYS = {
  GRAV: 2400,          // px/s² (subida)
  FALL_MULT: 1.4,      // a queda é mais rápida que a subida (pulo «seco»)
  MAX_FALL: 1150,      // velocidade terminal de queda
  SPEED: 345,          // velocidade de corrida px/s
  ACCEL_GROUND: 3000,  // arranque rápido no chão
  DECEL_GROUND: 3400,  // paragem rápida ao soltar (sem escorregar)
  ACCEL_AIR: 2000,     // controlo no ar
  TURN_MULT: 1.9,      // viragem instantânea ao inverter a direção
  JUMP: 870,           // velocidade inicial do pulo px/s
  JUMP_CUT: 320,       // teto de vy ao soltar o botão (altura variável)
  MOLA_JUMP: 1260,     // pulo gigante da carta Salto de Mola
  DASH_SPEED: 920,     // velocidade do Giro Rápido
  DASH_TIME: 0.22,     // duração do dash (s)
  COYOTE: 0.09,        // tempo de graça para pular após sair da borda
  BUFFER: 0.12,        // buffer do botão de pulo
  PLAYER_W: 34,
  PLAYER_H: 38,
  WORLD_H: 620,        // abaixo disto = caiu no buraco
};
function maxJumpHeight(v) { v = v || PHYS.JUMP; return (v * v) / (2 * PHYS.GRAV); }
function airtimeToRise(rise, v) {
  v = v || PHYS.JUMP;
  const h = maxJumpHeight(v);
  if (rise > h) return -1;
  // sobe com GRAV até ao topo, desce com GRAV*FALL_MULT até à altura pedida
  return v / PHYS.GRAV + Math.sqrt((2 * (h - rise)) / (PHYS.GRAV * PHYS.FALL_MULT));
}
function jumpRange(rise, v) {
  const t = airtimeToRise(rise, v);
  return t < 0 ? -1 : PHYS.SPEED * t;
}
const DASH_BONUS = 150; // alcance extra conservador do dash no ar

// a,b: {x,y,w} (y = topo). need: 'broto' | 'dash' | 'mola' | undefined
function canReach(a, b, need) {
  const rise = a.y - b.y; // positivo se b é mais alto
  const gap = b.x - (a.x + a.w);
  if (need === "mola") {
    const r = jumpRange(rise, PHYS.MOLA_JUMP);
    return r >= 0 && gap <= r - 10;
  }
  const r = jumpRange(rise);
  if (r < 0) return false;
  if (need === "broto") return gap <= 2 * r - 60; // plataforma no meio + novo pulo
  if (need === "dash") return gap <= r + DASH_BONUS - 10;
  return gap <= r - 10;
}

// ---------------- Cartas ----------------
const CARDS = {
  mola:     { nome: "Salto de Mola",  desc: "Pulo gigante na hora",            cor: "#e2543e" },
  giro:     { nome: "Giro Rápido",    desc: "Dash que derrota inimigos",       cor: "#3e9be2" },
  anel:     { nome: "Arranque de Anel", desc: "Ganha 5 anéis agora",           cor: "#f5b301" },
  brasa:    { nome: "Brasa",          desc: "Forma de fogo: derrete gelo",     cor: "#e2703a" },
  gota:     { nome: "Gota",           desc: "Forma de água: apaga chamas",     cor: "#3a7de2" },
  broto:    { nome: "Broto",          desc: "Cria uma plataforma sob você",    cor: "#4caf50" },
  evolucao: { nome: "Evolução",       desc: "Cresce e quebra blocos rachados", cor: "#9b59d0" },
  bandeira: { nome: "Bandeira Alta",  desc: "Escudo: ignora o próximo dano",   cor: "#e2c53a" },
};
const DECK = Object.keys(CARDS);

// ---------------- Construção das fases ----------------
function P(x, y, w, h, type) { return { x, y, w, h: h || 22, type: type || "solid" }; }
function ringLine(x, y, n, dx) { const r = []; for (let i = 0; i < n; i++) r.push({ x: x + i * (dx || 34), y }); return r; }
function ringArc(x, y, n, span, height) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : i / (n - 1);
    r.push({ x: x + t * span, y: y - Math.sin(t * Math.PI) * height });
  }
  return r;
}

const LEVELS = [
  {
    nome: "Ponte de Blocos", tema: "ponte", par: 75, largura: 2660,
    plataformas: [
      P(0, 460, 720, 80), P(780, 398, 130), P(960, 336, 130), P(1140, 398, 130),
      P(1330, 460, 620, 80), P(2020, 428, 150), P(2240, 460, 420, 80),
    ],
    rota: [0, 1, 2, 3, 4, 5, 6],
    aneis: [].concat(ringLine(240, 420, 4), ringArc(740, 430, 5, 220, 70), ringLine(1450, 420, 5), ringArc(1960, 430, 5, 240, 60), ringLine(2320, 420, 4)),
    inimigos: [{ x: 1650, y: 434, alcance: 130 }],
    espinhos: [], checkpoints: [{ x: 1380, y: 460 }], pacotes: [{ x: 1005, y: 300, give: null }],
    placas: [
      { x: 130, y: 460, texto: "→ ou D anda" }, { x: 330, y: 460, texto: "ESPAÇO pula" },
      { x: 560, y: 460, texto: "Pule nos blocos!" }, { x: 1420, y: 460, texto: "Pise no inimigo!" },
      { x: 2050, y: 428, texto: "Anéis protegem você" },
    ],
    pads: [], barreiras: [], coracoes: [], bandeira: { x: 2520, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Pista de Anéis", tema: "pista", par: 95, largura: 3400,
    plataformas: [
      P(0, 460, 600, 80), P(680, 460, 420, 80), P(1180, 400, 140), P(1400, 340, 140),
      P(1620, 400, 140), P(1840, 460, 500, 80), P(2420, 430, 130), P(2630, 370, 130), P(2840, 460, 560, 80),
    ],
    rota: [0, 1, 2, 3, 4, 5, 6, 7, 8],
    aneis: [].concat(ringArc(600, 430, 5, 200, 60), ringLine(760, 420, 6), ringArc(1320, 380, 5, 220, 60), ringLine(1920, 420, 6), ringArc(2340, 430, 5, 220, 70), ringArc(2560, 400, 5, 220, 60), ringLine(2920, 420, 6)),
    inimigos: [{ x: 2100, y: 434, alcance: 140 }, { x: 3050, y: 434, alcance: 120 }],
    espinhos: [], checkpoints: [{ x: 1900, y: 460 }], pacotes: [{ x: 1455, y: 304, give: null }],
    placas: [{ x: 150, y: 460, texto: "Pads azuis dão impulso!" }, { x: 1150, y: 460, texto: "Tecla 1, 2 ou 3 usa a carta" }],
    pads: [{ x: 980, y: 452, w: 70 }, { x: 2020, y: 452, w: 70 }],
    barreiras: [], coracoes: [{ x: 2685, y: 330 }], bandeira: { x: 3300, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Arena Elemental", tema: "arena", par: 120, largura: 3400,
    plataformas: [
      P(0, 460, 1200, 80), P(860, 260, 36, 200, "fogo"),
      P(1280, 400, 130), P(1480, 340, 130),
      P(1680, 460, 820, 80), P(1980, 280, 36, 180, "gelo"),
      P(2840, 460, 560, 80),
    ],
    rota: [0, 2, 3, 4, 6],
    rotaNecessita: { 3: "broto" }, // da rota 3 (plataforma 4) para a rota 4 (plataforma 6): buraco largo
    aneis: [].concat(ringLine(200, 420, 5), ringLine(950, 420, 4), ringArc(1220, 430, 5, 220, 60), ringLine(1760, 420, 4), ringArc(2500, 430, 7, 340, 90), ringLine(2920, 420, 5)),
    inimigos: [{ x: 3050, y: 434, alcance: 120 }],
    espinhos: [], checkpoints: [{ x: 660, y: 460 }, { x: 1720, y: 460 }, { x: 2380, y: 460 }],
    pacotes: [
      { x: 740, y: 420, give: "gota" }, { x: 1880, y: 420, give: "brasa" }, { x: 2400, y: 420, give: "broto" },
    ],
    placas: [
      { x: 620, y: 460, texto: "Pegue a Gota e apague o fogo!" },
      { x: 1760, y: 460, texto: "Brasa derrete o gelo" },
      { x: 2260, y: 460, texto: "Broto cria plataforma no buraco" },
    ],
    pads: [], barreiras: [
      { x: 860, card: "gota" }, { x: 1980, card: "brasa" },
    ],
    coracoes: [], bandeira: { x: 3300, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Fortaleza Mista", tema: "fortaleza", par: 150, largura: 3780,
    plataformas: [
      P(0, 460, 800, 80), P(700, 300, 40, 160, "rachado"),
      P(800, 460, 700, 80), P(1580, 400, 130), P(1780, 340, 130),
      P(1980, 460, 600, 80), P(2400, 260, 36, 200, "fogo"),
      P(2660, 420, 130), P(2880, 360, 130),
      P(3080, 460, 700, 80), P(3500, 280, 36, 180, "gelo"),
    ],
    rota: [0, 2, 3, 4, 5, 7, 8, 9],
    aneis: [].concat(ringLine(200, 420, 5), ringLine(850, 420, 5), ringArc(1520, 430, 5, 220, 60), ringLine(2060, 420, 5), ringArc(2600, 430, 5, 220, 60), ringLine(3160, 420, 5), ringLine(3560, 420, 4)),
    inimigos: [{ x: 1100, y: 434, alcance: 120 }, { x: 2150, y: 434, alcance: 110 }, { x: 3250, y: 434, alcance: 120 }],
    espinhos: [{ x: 1300, y: 446, w: 84 }],
    checkpoints: [{ x: 820, y: 460 }, { x: 2020, y: 460 }, { x: 3120, y: 460 }],
    pacotes: [
      { x: 600, y: 420, give: "evolucao" }, { x: 2300, y: 420, give: "gota" }, { x: 3400, y: 420, give: "brasa" },
    ],
    placas: [
      { x: 470, y: 460, texto: "Evolução quebra o bloco rachado" },
      { x: 2200, y: 460, texto: "Gota apaga as chamas" },
      { x: 3300, y: 460, texto: "Brasa derrete o gelo" },
    ],
    pads: [{ x: 2620, y: 452, w: 70 }],
    barreiras: [{ x: 700, card: "evolucao" }, { x: 2400, card: "gota" }, { x: 3500, card: "brasa" }],
    coracoes: [{ x: 2935, y: 320 }], bandeira: { x: 3680, y: 460 }, inicio: { x: 60, y: 420 },
  },
];

// ---------------- Validação de completabilidade (pura) ----------------
function validateLevel(level) {
  const problems = [];
  const plats = level.plataformas;
  const route = level.rota.map((i) => plats[i]);
  for (let i = 0; i < route.length - 1; i++) {
    const need = level.rotaNecessita && level.rotaNecessita[i];
    if (!canReach(route[i], route[i + 1], need)) {
      problems.push(`salto impossível entre rota ${i} e ${i + 1} (need=${need || "pulo"})`);
    }
    if (need) {
      const gapStart = route[i].x + route[i].w;
      const pack = level.pacotes.find((p) => p.give === need && p.x < gapStart && gapStart - p.x < 700);
      if (!pack) problems.push(`sem pacote de ${need} antes do salto ${i}`);
    }
  }
  for (const b of level.barreiras || []) {
    const pack = level.pacotes.find((p) => p.give === b.card && p.x < b.x && b.x - p.x < 700);
    if (!pack) problems.push(`barreira em x=${b.x} sem pacote de ${b.card} antes`);
    const wall = plats.find((p) => p.x === b.x && p.type !== "solid");
    if (wall && wall.h <= maxJumpHeight()) problems.push(`barreira em x=${b.x} pode ser pulada (h=${wall.h})`);
  }
  const last = route[route.length - 1];
  if (!(level.bandeira.x >= last.x && level.bandeira.x <= last.x + last.w)) {
    problems.push("bandeira fora da última plataforma da rota");
  }
  return problems;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { PHYS, CARDS, DECK, LEVELS, maxJumpHeight, jumpRange, canReach, validateLevel };
}

/* ============================================================
   JOGO (apenas no navegador)
   ============================================================ */
if (typeof document !== "undefined") {
  const $ = (s) => document.querySelector(s);
  const canvas = $("#jogo");
  const ctx = canvas.getContext("2d");
  const VW = 960, VH = 540;
  const DPR = Math.min(2, window.devicePixelRatio || 1); // nitidez sem custo exagerado
  canvas.width = VW * DPR; canvas.height = VH * DPR;

  // ---------- progresso ----------
  const SAVE_KEY = "cc_plataforma_v1";
  let save = { unlocked: 1, stars: {}, mute: false };
  try { save = Object.assign(save, JSON.parse(localStorage.getItem(SAVE_KEY) || "{}")); } catch (e) {}
  function persist() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) {} }

  // ---------- som ----------
  let audioCtx = null;
  function beep(freq, dur, type, vol, slide) {
    if (save.mute) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = type || "square"; o.frequency.value = freq;
      if (slide) o.frequency.exponentialRampToValueAtTime(slide, audioCtx.currentTime + dur);
      g.gain.value = vol || 0.05;
      g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + dur);
    } catch (e) {}
  }
  const sfx = {
    jump: () => beep(300, 0.15, "square", 0.04, 620),
    ring: () => beep(1180, 0.09, "sine", 0.05, 1560),
    card: () => beep(520, 0.12, "triangle", 0.06, 780),
    hurt: () => beep(200, 0.2, "sawtooth", 0.05, 90),
    stomp: () => beep(240, 0.12, "square", 0.06, 480),
    flag: () => { beep(523, 0.12, "triangle", 0.06); setTimeout(() => beep(659, 0.12, "triangle", 0.06), 110); setTimeout(() => beep(784, 0.2, "triangle", 0.06), 220); },
    pack: () => beep(660, 0.1, "sine", 0.05, 990),
    break: () => beep(140, 0.18, "sawtooth", 0.06, 60),
  };

  // ---------- estado ----------
  const G = {
    screen: "menu", levelIdx: 0, level: null,
    player: null, cam: { x: 0, y: 0 }, time: 0, ringsGot: 0,
    hand: [], cardCd: 0, tempPlats: [], particles: [], keys: {}, paused: false,
  };

  function cloneLevel(idx) {
    const L = JSON.parse(JSON.stringify(LEVELS[idx]));
    L.aneis.forEach((r) => (r.got = false));
    L.inimigos.forEach((e) => { e.dir = 1; e.x0 = e.x; e.dead = false; e.w = 30; e.h = 26; });
    L.pacotes.forEach((p) => (p.cd = 0));
    L.coracoes.forEach((c) => (c.got = false));
    L.checkpoints.forEach((c) => (c.ativo = false));
    return L;
  }

  function drawCard() {
    let id;
    do { id = DECK[Math.floor(Math.random() * DECK.length)]; } while (G.hand.includes(id) && DECK.length > G.hand.length);
    return id;
  }
  function fillHand() { while (G.hand.length < 3) G.hand.push(drawCard()); renderHand(); }

  function startLevel(idx) {
    G.levelIdx = idx;
    G.level = cloneLevel(idx);
    G.time = 0; G.ringsGot = 0; G.tempPlats = []; G.particles = []; G.paused = false;
    G.hand = []; fillHand();
    G.player = {
      x: G.level.inicio.x, y: G.level.inicio.y, vx: 0, vy: 0,
      w: PHYS.PLAYER_W, h: PHYS.PLAYER_H, face: 1, onGround: false,
      coyote: 0, buffer: 0, hearts: 3, rings: 0, form: null, formT: 0,
      dashT: 0, invuln: 0, shield: false, spawn: { x: G.level.inicio.x, y: G.level.inicio.y },
      runT: 0, boostT: 0,
    };
    G.cam.x = 0;
    showScreen("game");
    $("#hud-fase").textContent = `Fase ${idx + 1} · ${G.level.nome}`;
    updateHud();
  }

  // ---------- entrada ----------
  window.addEventListener("keydown", (e) => {
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "Space"].includes(e.code)) e.preventDefault();
    G.keys[e.code] = true;
    if (e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW") G.player && (G.player.buffer = PHYS.BUFFER);
    if (e.code === "Digit1") playCard(0);
    if (e.code === "Digit2") playCard(1);
    if (e.code === "Digit3") playCard(2);
    if (e.code === "KeyP" || e.code === "Escape") togglePause();
  });
  window.addEventListener("keyup", (e) => {
    G.keys[e.code] = false;
    if ((e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW") && G.player && G.player.vy < -PHYS.JUMP_CUT) {
      G.player.vy = -PHYS.JUMP_CUT; // pulo de altura variável
    }
  });
  function bindTouch(id, code) {
    const el = $(id);
    if (!el) return;
    el.addEventListener("pointerdown", (e) => { e.preventDefault(); G.keys[code] = true; if (code === "jump") G.player && (G.player.buffer = PHYS.BUFFER); });
    el.addEventListener("pointerup", (e) => { e.preventDefault(); G.keys[code] = false; if (code === "jump" && G.player && G.player.vy < -PHYS.JUMP_CUT) G.player.vy = -PHYS.JUMP_CUT; });
    el.addEventListener("pointerleave", () => { G.keys[code] = false; });
  }
  bindTouch("#btn-esq", "left"); bindTouch("#btn-dir", "right"); bindTouch("#btn-pulo", "jump");

  function inputDir() {
    let d = 0;
    if (G.keys.ArrowLeft || G.keys.KeyA || G.keys.left) d -= 1;
    if (G.keys.ArrowRight || G.keys.KeyD || G.keys.right) d += 1;
    return d;
  }

  // ---------- cartas em jogo ----------
  function playCard(i) {
    if (G.screen !== "game" || G.paused || !G.player) return;
    if (G.cardCd > 0 || !G.hand[i]) return;
    const id = G.hand[i];
    const p = G.player;
    G.cardCd = 0.35;
    sfx.card();
    if (id === "mola") { p.vy = -PHYS.MOLA_JUMP; p.onGround = false; burst(p.x + p.w / 2, p.y + p.h, "#e2543e", 8); }
    else if (id === "giro") { p.dashT = PHYS.DASH_TIME; burst(p.x + p.w / 2, p.y + p.h / 2, "#3e9be2", 8); }
    else if (id === "anel") { p.rings += 5; sfx.ring(); burst(p.x + p.w / 2, p.y, "#f5b301", 10); }
    else if (id === "brasa") { p.form = "fogo"; p.formT = 8; }
    else if (id === "gota") { p.form = "agua"; p.formT = 8; }
    else if (id === "broto") {
      p.form = "planta"; p.formT = 8;
      G.tempPlats.push({ x: p.x + p.w / 2 - 55, y: p.y + p.h + 2, w: 110, h: 18, type: "vinha", ttl: 5 });
    } else if (id === "evolucao") {
      p.form = "grande"; p.formT = 10;
      p.y -= (52 - p.h); p.w = 46; p.h = 52;
    } else if (id === "bandeira") { p.shield = true; }
    G.hand.splice(i, 1);
    G.hand.push(drawCard());
    renderHand(); updateHud();
  }

  function burst(x, y, cor, n) {
    for (let i = 0; i < n; i++) {
      G.particles.push({ x, y, vx: (Math.random() - 0.5) * 220, vy: -Math.random() * 180, ttl: 0.5, cor });
    }
  }
  function dust(x, y, n) { // poeira rasteira ao aterrar/virar/pular
    for (let i = 0; i < n; i++) {
      G.particles.push({ x: x + (Math.random() - 0.5) * 26, y: y - 2, vx: (Math.random() - 0.5) * 130, vy: -20 - Math.random() * 50, ttl: 0.32, cor: "#d9c8a8" });
    }
  }
  function approach(v, target, step) {
    return v < target ? Math.min(target, v + step) : Math.max(target, v - step);
  }

  function hurt(fromX) {
    const p = G.player;
    if (p.invuln > 0 || p.dashT > 0) return;
    if (p.shield) { p.shield = false; p.invuln = 1.2; sfx.card(); updateHud(); return; }
    sfx.hurt();
    if (p.rings > 0) { burst(p.x + p.w / 2, p.y, "#f5b301", 12); p.rings = 0; }
    else { p.hearts -= 1; }
    p.invuln = 1.4;
    p.vx = (p.x + p.w / 2 < fromX ? -1 : 1) * 260;
    p.vy = -380;
    updateHud();
    if (p.hearts <= 0) gameOver();
  }

  function respawn(fallDamage) {
    const p = G.player;
    if (fallDamage) {
      if (p.shield) p.shield = false; else p.hearts -= 1;
      sfx.hurt(); updateHud();
      if (p.hearts <= 0) { gameOver(); return; }
    }
    p.x = p.spawn.x; p.y = p.spawn.y; p.vx = 0; p.vy = 0; p.invuln = 1.5;
    G.cam.x = Math.max(0, p.x - VW / 2);
  }

  function gameOver() {
    G.screen = "over";
    showScreen("over");
  }

  function finishLevel() {
    const L = G.level;
    const total = L.aneis.length;
    const pct = total ? G.ringsGot / total : 1;
    let stars = 1;
    if (pct >= 0.7 && G.time <= L.par) stars = 3;
    else if (pct >= 0.4 || G.time <= L.par * 1.5) stars = 2;
    save.stars[G.levelIdx] = Math.max(save.stars[G.levelIdx] || 0, stars);
    save.unlocked = Math.max(save.unlocked, Math.min(LEVELS.length, G.levelIdx + 2));
    persist();
    sfx.flag();
    const last = G.levelIdx === LEVELS.length - 1;
    $("#fim-titulo").textContent = last ? "Você venceu o jogo! 🏆" : "Fase completa!";
    $("#fim-estrelas").textContent = "★★★".slice(0, stars) + "☆☆☆".slice(0, 3 - stars);
    $("#fim-detalhe").textContent = `Tempo: ${G.time.toFixed(1)}s · Anéis: ${G.ringsGot}/${total}` +
      (last ? ` · Estrelas totais: ${Object.values(save.stars).reduce((a, b) => a + b, 0)}/${LEVELS.length * 3}` : "");
    $("#btn-proxima").style.display = last ? "none" : "";
    G.screen = "fim";
    showScreen("fim");
  }

  // ---------- física / atualização ----------
  function solids() {
    if (!G.tempPlats.length) return G.level.plataformas;
    if (G._sc && G._scLevel === G.level && G._scLen === G.tempPlats.length) return G._sc;
    G._sc = G.level.plataformas.concat(G.tempPlats);
    G._scLevel = G.level; G._scLen = G.tempPlats.length;
    return G._sc;
  }
  function overlap(a, b) { return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y; }

  function update(dt) {
    if (G.screen !== "game" || G.paused) return;
    const p = G.player, L = G.level;
    G.time += dt;
    if (G.cardCd > 0) G.cardCd -= dt;
    if (p.invuln > 0) p.invuln -= dt;
    if (p.buffer > 0) p.buffer -= dt;
    if (p.coyote > 0) p.coyote -= dt;
    if (p.boostT > 0) p.boostT -= dt;
    if (p.formT > 0) {
      p.formT -= dt;
      if (p.formT <= 0) {
        if (p.form === "grande") { p.y += (p.h - PHYS.PLAYER_H); p.w = PHYS.PLAYER_W; p.h = PHYS.PLAYER_H; }
        p.form = null;
      }
    }
    G.tempPlats = G.tempPlats.filter((t) => (t.ttl -= dt) > 0);
    L.pacotes.forEach((pk) => { if (pk.cd > 0) pk.cd -= dt; });

    const dir = inputDir();
    const speed = PHYS.SPEED * (p.boostT > 0 ? 1.7 : 1);
    if (p.dashT > 0) {
      p.dashT -= dt;
      p.vx = p.face * PHYS.DASH_SPEED;
      p.vy = 0;
      // rasto do dash: fantasmas que desvanecem
      G.particles.push({ x: p.x + p.w / 2, y: p.y + p.h / 2, vx: 0, vy: 0, ttl: 0.24, cor: "#3e9be2", ghost: true, r: p.w * 0.5 });
    } else {
      // aceleração com arranque/paragem rápidos e viragem instantânea
      const target = dir * speed;
      const reversing = dir !== 0 && Math.sign(p.vx) === -dir && Math.abs(p.vx) > 30;
      let rate;
      if (p.onGround) rate = dir !== 0 ? PHYS.ACCEL_GROUND * (reversing ? PHYS.TURN_MULT : 1) : PHYS.DECEL_GROUND;
      else rate = PHYS.ACCEL_AIR * (reversing ? 1.6 : 1);
      if (reversing && p.onGround && Math.abs(p.vx) > 160) dust(p.x + p.w / 2, p.y + p.h, 3);
      p.vx = approach(p.vx, target, rate * dt);
      if (dir !== 0) p.face = dir;
      p.runT += Math.abs(p.vx) * dt * 0.06; // animação sincronizada com a velocidade real
      p.vy += PHYS.GRAV * (p.vy > 0 ? PHYS.FALL_MULT : 1) * dt;
      if (p.vy > PHYS.MAX_FALL) p.vy = PHYS.MAX_FALL;
    }
    if (p.squash) p.squash *= Math.pow(0.0001, dt); // decai depressa para 0
    if (Math.abs(p.squash || 0) < 0.01) p.squash = 0;

    if (p.buffer > 0 && (p.onGround || p.coyote > 0)) {
      p.vy = -PHYS.JUMP; p.onGround = false; p.coyote = 0; p.buffer = 0; p.squash = -0.14; sfx.jump();
      dust(p.x + p.w / 2, p.y + p.h, 4);
    }

    // eixo X
    p.x += p.vx * dt;
    if (p.x < 0) p.x = 0;
    if (p.x > L.largura - p.w) p.x = L.largura - p.w;
    for (const s of solids()) {
      if (!overlap(p, s)) continue;
      if (interactBarrier(s)) continue;
      if (p.vx > 0) p.x = s.x - p.w; else if (p.vx < 0) p.x = s.x + s.w;
    }
    // eixo Y
    const wasGround = p.onGround;
    const fallSpeed = p.vy;
    p.y += p.vy * dt;
    p.onGround = false;
    for (const s of solids()) {
      if (!overlap(p, s)) continue;
      if (interactBarrier(s)) continue;
      if (p.vy > 0) { p.y = s.y - p.h; p.vy = 0; p.onGround = true; }
      else if (p.vy < 0) { p.y = s.y + s.h; p.vy = 0; }
    }
    if (!wasGround && p.onGround) { // aterragem: poeira + squash conforme a queda
      p.squash = Math.min(0.22, fallSpeed / 4200);
      if (fallSpeed > 420) dust(p.x + p.w / 2, p.y + p.h, 6);
    }
    if (wasGround && !p.onGround && p.vy >= 0) p.coyote = PHYS.COYOTE;
    if (p.onGround) p.coyote = PHYS.COYOTE;

    // pads de impulso
    for (const pad of L.pads) {
      if (overlap(p, { x: pad.x, y: pad.y, w: pad.w, h: 10 })) { p.boostT = 0.8; p.vx = PHYS.SPEED * 1.7; }
    }
    // anéis
    for (const r of L.aneis) {
      if (!r.got && Math.abs(p.x + p.w / 2 - r.x) < 26 && Math.abs(p.y + p.h / 2 - r.y) < 30) {
        r.got = true; p.rings += 1; G.ringsGot += 1; sfx.ring(); updateHud();
      }
    }
    // corações
    for (const c of L.coracoes) {
      if (!c.got && Math.abs(p.x + p.w / 2 - c.x) < 28 && Math.abs(p.y + p.h / 2 - c.y) < 32) {
        c.got = true; p.hearts = Math.min(3, p.hearts + 1); sfx.pack(); updateHud();
      }
    }
    // pacotes de cartas
    for (const pk of L.pacotes) {
      if (pk.cd <= 0 && Math.abs(p.x + p.w / 2 - pk.x) < 30 && Math.abs(p.y + p.h / 2 - pk.y) < 36) {
        pk.cd = 4; sfx.pack(); burst(pk.x, pk.y, "#ffffff", 8);
        if (pk.give) {
          if (!G.hand.includes(pk.give)) { if (G.hand.length < 3) G.hand.push(pk.give); else G.hand[0] = pk.give; }
        } else fillHand();
        renderHand();
      }
    }
    // checkpoints
    for (const c of L.checkpoints) {
      if (!c.ativo && Math.abs(p.x + p.w / 2 - c.x) < 26 && Math.abs(p.y + p.h - c.y) < 60) {
        c.ativo = true; p.spawn = { x: c.x - 10, y: c.y - p.h - 4 }; sfx.pack();
      }
    }
    // inimigos
    for (const e of L.inimigos) {
      if (e.dead) continue;
      e.x += e.dir * 70 * dt;
      if (e.x > e.x0 + e.alcance) e.dir = -1;
      if (e.x < e.x0 - e.alcance) e.dir = 1;
      if (overlap(p, e)) {
        const stomp = p.vy > 60 && (p.y + p.h) - e.y < 20;
        if (stomp || p.dashT > 0 || p.form === "fogo" || p.form === "grande") {
          e.dead = true; sfx.stomp(); burst(e.x + 15, e.y + 10, "#8e6cc8", 10);
          if (stomp) p.vy = -560;
        } else hurt(e.x + e.w / 2);
      }
    }
    // espinhos
    for (const s of L.espinhos) {
      if (overlap(p, { x: s.x + 4, y: s.y + 6, w: s.w - 8, h: 12 })) hurt(s.x + s.w / 2);
    }
    // bandeira final
    if (Math.abs(p.x + p.w / 2 - L.bandeira.x) < 30 && Math.abs(p.y + p.h - L.bandeira.y) < 90) {
      finishLevel(); return;
    }
    // caiu
    if (p.y > PHYS.WORLD_H) respawn(true);

    // câmara com avanço na direção do movimento (vê-se mais caminho à frente)
    const look = Math.max(-110, Math.min(110, p.face * 44 + p.vx * 0.14));
    const targetX = Math.max(0, Math.min(L.largura - VW, p.x + p.w / 2 - VW / 2 + look));
    G.cam.x += (targetX - G.cam.x) * Math.min(1, dt * 9);

    G.particles = G.particles.filter((pt) => {
      pt.ttl -= dt; pt.x += pt.vx * dt; pt.y += pt.vy * dt; if (!pt.ghost) pt.vy += 500 * dt; return pt.ttl > 0;
    });
  }

  function interactBarrier(s) {
    const p = G.player;
    if (s.type === "fogo" && p.form === "agua") { removePlat(s); burst(s.x + 18, s.y + 60, "#3a7de2", 14); sfx.break(); return true; }
    if (s.type === "gelo" && p.form === "fogo") { removePlat(s); burst(s.x + 18, s.y + 60, "#bfe8ff", 14); sfx.break(); return true; }
    if (s.type === "rachado" && p.form === "grande") { removePlat(s); burst(s.x + 20, s.y + 60, "#9a9a9a", 14); sfx.break(); return true; }
    return false;
  }
  function removePlat(s) {
    const i = G.level.plataformas.indexOf(s);
    if (i >= 0) G.level.plataformas.splice(i, 1);
    G._sc = null; // invalida a cache de sólidos
  }

  // ---------- desenho ----------
  const THEMES = {
    ponte:     { sky: ["#7ec8f7", "#dff4ff"], far: "#a8d8a8", mid: "#7cb87c", plat: "#b07a45", platTop: "#5da85d" },
    pista:     { sky: ["#ffb36b", "#ffe9c9"], far: "#f2a65a", mid: "#d97f4a", plat: "#8a6d4f", platTop: "#f5b301" },
    arena:     { sky: ["#5a4a8a", "#c9b8f0"], far: "#7a68b8", mid: "#5d4f99", plat: "#6b5b95", platTop: "#b39ddb" },
    fortaleza: { sky: ["#3a4a6b", "#9db8d9"], far: "#55688c", mid: "#42536f", plat: "#5d6d7e", platTop: "#aebfd1" },
  };

  // caches de desenho (evita recriar gradientes/tiles por frame)
  const _skyCache = {}, _hillCache = {}, _bodyCache = {};
  function skyGrad(tema, th) {
    if (!_skyCache[tema]) {
      const g = ctx.createLinearGradient(0, 0, 0, VH);
      g.addColorStop(0, th.sky[0]); g.addColorStop(1, th.sky[1]);
      _skyCache[tema] = g;
    }
    return _skyCache[tema];
  }
  function hillTile(cor, r, spacing, baseY) {
    const key = cor + r + spacing + baseY;
    if (!_hillCache[key]) {
      const c = document.createElement("canvas");
      c.width = spacing; c.height = VH;
      const g = c.getContext("2d");
      g.fillStyle = cor;
      g.beginPath(); g.arc(spacing / 2, baseY, r, Math.PI, 0); g.fill();
      g.beginPath(); g.arc(spacing / 2 - spacing, baseY, r, Math.PI, 0); g.fill();
      g.beginPath(); g.arc(spacing / 2 + spacing, baseY, r, Math.PI, 0); g.fill();
      _hillCache[key] = c;
    }
    return _hillCache[key];
  }
  function drawHills(tile, factor) {
    const w = tile.width;
    let x = -((G.cam.x * factor) % w);
    if (x > 0) x -= w;
    for (; x < VW; x += w) ctx.drawImage(tile, x, 0);
  }

  function draw() {
    const L = G.level;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, VW, VH);
    if (!L) return;
    const th = THEMES[L.tema] || THEMES.ponte;
    ctx.fillStyle = skyGrad(L.tema, th); ctx.fillRect(0, 0, VW, VH);
    // parallax pré-renderizado em tiles
    drawHills(hillTile(th.far, 120, 260, 470), 0.3);
    drawHills(hillTile(th.mid, 70, 180, 500), 0.55);
    const vx0 = G.cam.x - 100, vx1 = G.cam.x + VW + 100; // culling simples por x
    const vis = (x, w) => x + (w || 0) >= vx0 && x <= vx1;
    ctx.save();
    ctx.translate(-Math.round(G.cam.x), 0);
    const t = performance.now() / 1000;
    // placas
    ctx.font = "bold 15px system-ui, sans-serif"; ctx.textAlign = "center";
    for (const s of L.placas) {
      if (!vis(s.x - 92, 184)) continue;
      ctx.fillStyle = "#8a5a2b"; ctx.fillRect(s.x - 3, s.y - 44, 6, 44);
      ctx.fillStyle = "#fff3d6"; roundRect(s.x - 92, s.y - 84, 184, 42, 8); ctx.fill();
      ctx.fillStyle = "#5a3a12"; ctx.fillText(s.texto, s.x, s.y - 57);
    }
    // plataformas
    for (const s of solids()) { if (vis(s.x, s.w)) drawPlat(s, th, t); }
    // pads
    for (const pad of L.pads) {
      if (!vis(pad.x, pad.w)) continue;
      ctx.fillStyle = "#3e9be2"; roundRect(pad.x, pad.y, pad.w, 10, 5); ctx.fill();
      ctx.fillStyle = "#fff"; ctx.font = "bold 12px system-ui"; ctx.fillText("»»»", pad.x + pad.w / 2, pad.y + 9);
    }
    // espinhos
    ctx.fillStyle = "#cfd8dc";
    for (const s of L.espinhos) {
      if (!vis(s.x, s.w)) continue;
      for (let x = s.x; x < s.x + s.w; x += 14) {
        ctx.beginPath(); ctx.moveTo(x, s.y + 14); ctx.lineTo(x + 7, s.y); ctx.lineTo(x + 14, s.y + 14); ctx.fill();
      }
    }
    // checkpoints
    for (const c of L.checkpoints) {
      if (!vis(c.x - 4, 34)) continue;
      ctx.strokeStyle = "#666"; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(c.x, c.y - 56); ctx.stroke();
      ctx.fillStyle = c.ativo ? "#4caf50" : "#bbb";
      ctx.beginPath(); ctx.moveTo(c.x, c.y - 56); ctx.lineTo(c.x + 26, c.y - 46); ctx.lineTo(c.x, c.y - 36); ctx.fill();
    }
    // bandeira final
    const b = L.bandeira;
    ctx.strokeStyle = "#444"; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x, b.y - 110); ctx.stroke();
    ctx.fillStyle = "#e2543e";
    ctx.beginPath(); ctx.moveTo(b.x, b.y - 110); ctx.lineTo(b.x + 44, b.y - 94 + Math.sin(t * 6) * 3); ctx.lineTo(b.x, b.y - 78); ctx.fill();
    // anéis
    for (const r of L.aneis) {
      if (r.got || !vis(r.x - 12, 24)) continue;
      const bob = Math.sin(t * 3 + r.x * 0.05) * 3;
      ctx.strokeStyle = "#f5b301"; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.ellipse(r.x, r.y + bob, 9, 12, 0, 0, Math.PI * 2); ctx.stroke();
    }
    // corações
    ctx.font = "22px system-ui";
    ctx.fillStyle = "#e2543e";
    for (const c of L.coracoes) { if (!c.got && vis(c.x - 14, 28)) ctx.fillText("♥", c.x, c.y + 8); }
    // pacotes
    for (const pk of L.pacotes) {
      if (pk.cd > 0 || !vis(pk.x - 18, 36)) continue;
      const cor = pk.give ? CARDS[pk.give].cor : "#ffffff";
      ctx.fillStyle = cor; roundRect(pk.x - 16, pk.y - 20, 32, 40, 5); ctx.fill();
      ctx.strokeStyle = "#333"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "#333"; ctx.font = "bold 16px system-ui";
      ctx.fillText(pk.give ? CARDS[pk.give].nome[0] : "?", pk.x, pk.y + 6);
    }
    // inimigos
    for (const e of L.inimigos) {
      if (e.dead || !vis(e.x, e.w)) continue;
      ctx.fillStyle = "#8e6cc8";
      roundRect(e.x, e.y, e.w, e.h, 8); ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.beginPath(); ctx.arc(e.x + 10, e.y + 10, 3.5, 0, 7); ctx.arc(e.x + 20, e.y + 10, 3.5, 0, 7); ctx.fill();
      ctx.fillStyle = "#333";
      ctx.beginPath(); ctx.arc(e.x + 10 + e.dir * 1.5, e.y + 10, 1.8, 0, 7); ctx.arc(e.x + 20 + e.dir * 1.5, e.y + 10, 1.8, 0, 7); ctx.fill();
    }
    // fantasmas do dash (atrás do jogador)
    for (const pt of G.particles) {
      if (!pt.ghost) continue;
      ctx.globalAlpha = Math.max(0, pt.ttl * 1.8);
      ctx.fillStyle = pt.cor;
      ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    drawPlayer(t);
    // partículas
    for (const pt of G.particles) { if (pt.ghost) continue; ctx.fillStyle = pt.cor; ctx.globalAlpha = Math.max(0, pt.ttl * 2); ctx.fillRect(pt.x - 3, pt.y - 3, 6, 6); }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  function drawPlat(s, th, t) {
    if (s.type === "fogo") {
      for (let y = s.y; y < s.y + s.h; y += 22) {
        const fx = s.x + 18 + Math.sin(t * 9 + y * 0.3) * 4;
        ctx.fillStyle = "#e2543e";
        ctx.beginPath(); ctx.moveTo(fx - 13, y + 22); ctx.quadraticCurveTo(fx, y - 8, fx + 13, y + 22); ctx.fill();
        ctx.fillStyle = "#f5b301";
        ctx.beginPath(); ctx.moveTo(fx - 7, y + 22); ctx.quadraticCurveTo(fx, y + 4, fx + 7, y + 22); ctx.fill();
      }
      return;
    }
    if (s.type === "gelo") {
      ctx.fillStyle = "#bfe8ff"; roundRect(s.x, s.y, s.w, s.h, 6); ctx.fill();
      ctx.strokeStyle = "#7fc4e8"; ctx.lineWidth = 2; ctx.stroke();
      ctx.strokeStyle = "rgba(255,255,255,.8)";
      ctx.beginPath(); ctx.moveTo(s.x + 8, s.y + 12); ctx.lineTo(s.x + 18, s.y + 40); ctx.stroke();
      return;
    }
    if (s.type === "rachado") {
      ctx.fillStyle = "#9a9a9a"; roundRect(s.x, s.y, s.w, s.h, 4); ctx.fill();
      ctx.strokeStyle = "#555"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(s.x + 6, s.y + 10); ctx.lineTo(s.x + 20, s.y + 50); ctx.lineTo(s.x + 10, s.y + 90); ctx.lineTo(s.x + 24, s.y + 130); ctx.stroke();
      return;
    }
    if (s.type === "vinha") {
      ctx.fillStyle = "#4caf50"; roundRect(s.x, s.y, s.w, s.h, 7); ctx.fill();
      ctx.fillStyle = "#388e3c";
      for (let x = s.x + 8; x < s.x + s.w; x += 20) { ctx.beginPath(); ctx.arc(x, s.y + 3, 5, 0, 7); ctx.fill(); }
      return;
    }
    ctx.fillStyle = th.plat; roundRect(s.x, s.y, s.w, s.h, 6); ctx.fill();
    ctx.fillStyle = th.platTop; roundRect(s.x, s.y, s.w, Math.min(14, s.h), 6); ctx.fill();
  }

  function drawPlayer(t) {
    const p = G.player;
    if (!p) return;
    if (p.invuln > 0 && Math.floor(t * 14) % 2 === 0) ctx.globalAlpha = 0.4;
    const cx = p.x + p.w / 2, cy = p.y + p.h / 2;
    const cores = { fogo: ["#ff8a3d", "#e2543e"], agua: ["#6db3f2", "#3a7de2"], planta: ["#8fd694", "#4caf50"], grande: ["#ffd54d", "#f5a301"] };
    const [c1, c2] = cores[p.form] || ["#ffd54d", "#f57c00"];
    // inclinação ao correr + squash/stretch (ancorado nos pés)
    const sq = p.squash || 0;
    const lean = Math.max(-0.1, Math.min(0.1, p.vx * 0.00022));
    ctx.save();
    ctx.translate(cx, p.y + p.h);
    ctx.rotate(lean);
    ctx.scale(1 + sq * 0.7, 1 - sq);
    ctx.translate(-cx, -(p.y + p.h));
    // pés (ritmo ligado à distância percorrida = velocidade real)
    ctx.fillStyle = "#5a3a12";
    const step = p.onGround && Math.abs(p.vx) > 10 ? Math.sin(p.runT) * 7 : 0;
    ctx.beginPath(); ctx.ellipse(cx - 8 + step, p.y + p.h - 3, 7, 4, 0, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.ellipse(cx + 8 - step, p.y + p.h - 3, 7, 4, 0, 0, 7); ctx.fill();
    // corpo redondo (gradiente em cache, em coordenadas locais)
    const bkey = (p.form || "base") + "_" + p.w;
    if (!_bodyCache[bkey]) {
      const g = ctx.createRadialGradient(-5, -8, 4, 0, 0, p.w * 0.75);
      g.addColorStop(0, c1); g.addColorStop(1, c2);
      _bodyCache[bkey] = g;
    }
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = _bodyCache[bkey];
    ctx.beginPath(); ctx.arc(0, 0, p.w * 0.52, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    // chama no topo (ou folha/gota conforme a forma) — agita mais a correr depressa
    const fl = Math.sin(t * (12 + Math.abs(p.vx) * 0.05)) * 3 - p.vx * 0.012;
    if (p.form === "planta") {
      ctx.fillStyle = "#388e3c";
      ctx.beginPath(); ctx.ellipse(cx, p.y - 6, 10, 5, -0.5, 0, 7); ctx.fill();
    } else if (p.form === "agua") {
      ctx.fillStyle = "#3a7de2";
      ctx.beginPath(); ctx.moveTo(cx, p.y - 14); ctx.quadraticCurveTo(cx + 7, p.y - 2, cx, p.y + 2); ctx.quadraticCurveTo(cx - 7, p.y - 2, cx, p.y - 14); ctx.fill();
    } else {
      ctx.fillStyle = p.form === "fogo" ? "#e2543e" : "#f57c00";
      ctx.beginPath();
      ctx.moveTo(cx - 8, p.y + 4);
      ctx.quadraticCurveTo(cx + fl, p.y - (p.form === "fogo" ? 26 : 16), cx + 8, p.y + 4);
      ctx.quadraticCurveTo(cx, p.y - 2, cx - 8, p.y + 4);
      ctx.fill();
      ctx.fillStyle = "#ffd54d";
      ctx.beginPath(); ctx.moveTo(cx - 4, p.y + 3); ctx.quadraticCurveTo(cx + fl * 0.6, p.y - 8, cx + 4, p.y + 3); ctx.fill();
    }
    // olhos
    ctx.fillStyle = "#fff";
    ctx.beginPath(); ctx.arc(cx + p.face * 4 - 6, cy - 3, 5, 0, 7); ctx.arc(cx + p.face * 4 + 7, cy - 3, 5, 0, 7); ctx.fill();
    ctx.fillStyle = "#222";
    ctx.beginPath(); ctx.arc(cx + p.face * 6 - 6, cy - 3, 2.4, 0, 7); ctx.arc(cx + p.face * 6 + 7, cy - 3, 2.4, 0, 7); ctx.fill();
    // escudo
    if (p.shield) {
      ctx.strokeStyle = "rgba(245,179,1,.9)"; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(cx, cy, p.w * 0.72, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore(); // fecha inclinação/squash
    ctx.globalAlpha = 1;
  }

  // ---------- HUD / telas ----------
  const CARD_ICONS = {
    mola: '<svg viewBox="0 0 24 24"><path d="M12 2v3M6 7l12 3-12 3 12 3-12 3v3" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round"/></svg>',
    giro: '<svg viewBox="0 0 24 24"><path d="M3 8h11a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M3 16h8" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round"/></svg>',
    anel: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7" stroke="currentColor" stroke-width="3.4" fill="none"/></svg>',
    brasa: '<svg viewBox="0 0 24 24"><path d="M12 2c2 4 6 6 6 11a6 6 0 1 1-12 0c0-3 2-5 3-7 0 2 1 3 2 3 0-3 0-5 1-7z" fill="currentColor"/></svg>',
    gota: '<svg viewBox="0 0 24 24"><path d="M12 2c3 5 7 8 7 12a7 7 0 1 1-14 0c0-4 4-7 7-12z" fill="currentColor"/></svg>',
    broto: '<svg viewBox="0 0 24 24"><path d="M12 22V11M12 11C12 7 9 4 5 4c0 4 3 7 7 7zm0 0c0-4 3-7 7-7 0 4-3 7-7 7z" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linecap="round"/></svg>',
    evolucao: '<svg viewBox="0 0 24 24"><path d="M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6-5.4-3-5.4 3 1.1-6L3.2 9.4l6.1-.8z" fill="currentColor"/></svg>',
    bandeira: '<svg viewBox="0 0 24 24"><path d="M5 22V3m0 1h12l-3 4 3 4H5" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  };

  function renderHand() {
    const el = $("#mao");
    el.innerHTML = "";
    G.hand.forEach((id, i) => {
      const c = CARDS[id];
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "carta";
      btn.style.setProperty("--cor", c.cor);
      btn.innerHTML = `<span class="carta-tecla">${i + 1}</span><span class="carta-icone">${CARD_ICONS[id]}</span><span class="carta-nome">${c.nome}</span><span class="carta-desc">${c.desc}</span>`;
      btn.addEventListener("click", () => playCard(i));
      el.appendChild(btn);
    });
  }

  function updateHud() {
    if (!G.player) return;
    $("#hud-coracoes").textContent = "♥".repeat(Math.max(0, G.player.hearts)) + "♡".repeat(Math.max(0, 3 - G.player.hearts));
    $("#hud-aneis").textContent = G.player.rings;
    $("#hud-escudo").style.display = G.player.shield ? "" : "none";
  }

  function showScreen(name) {
    G.screen = name === "game" ? "game" : name;
    for (const s of ["menu", "fases", "ajuda", "game", "fim", "over"]) {
      const el = $("#tela-" + s);
      if (el) el.style.display = s === name ? "" : "none";
    }
    if (name === "fases") renderFases();
    if (name === "menu") {
      const total = Object.values(save.stars).reduce((a, b) => a + b, 0);
      $("#menu-estrelas").textContent = total ? `Estrelas: ${total}/${LEVELS.length * 3}` : "";
    }
  }

  function renderFases() {
    const el = $("#lista-fases");
    el.innerHTML = "";
    LEVELS.forEach((L, i) => {
      const locked = i + 1 > save.unlocked;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "fase-btn" + (locked ? " trancada" : "");
      btn.disabled = locked;
      const st = save.stars[i] || 0;
      btn.innerHTML = `<strong>${i + 1}. ${L.nome}</strong><span>${locked ? "🔒 Vença a fase anterior" : "★".repeat(st) + "☆".repeat(3 - st)}</span>`;
      btn.addEventListener("click", () => startLevel(i));
      el.appendChild(btn);
    });
  }

  function togglePause() {
    if (G.screen !== "game") return;
    G.paused = !G.paused;
    $("#pausa").style.display = G.paused ? "" : "none";
  }

  // botões
  $("#btn-jogar").addEventListener("click", () => startLevel(Math.min(save.unlocked - 1, LEVELS.length - 1)));
  $("#btn-fases").addEventListener("click", () => showScreen("fases"));
  $("#btn-ajuda").addEventListener("click", () => showScreen("ajuda"));
  $("#btn-som").addEventListener("click", () => { save.mute = !save.mute; persist(); $("#btn-som").textContent = save.mute ? "🔇" : "🔊"; });
  $("#btn-som").textContent = save.mute ? "🔇" : "🔊";
  document.querySelectorAll("[data-voltar]").forEach((b) => b.addEventListener("click", () => showScreen("menu")));
  $("#btn-proxima").addEventListener("click", () => startLevel(Math.min(G.levelIdx + 1, LEVELS.length - 1)));
  $("#btn-repetir").addEventListener("click", () => startLevel(G.levelIdx));
  $("#btn-denovo").addEventListener("click", () => startLevel(G.levelIdx));
  $("#btn-pausa").addEventListener("click", togglePause);
  $("#btn-continuar").addEventListener("click", togglePause);
  $("#btn-sair").addEventListener("click", () => { G.paused = false; $("#pausa").style.display = "none"; showScreen("menu"); });

  // laço principal: física em passos fixos (estável a 60/120Hz e em frames lentos)
  const STEP = 1 / 120;
  let last = performance.now(), acc = 0, lastHudTenth = -1;
  function loop(now) {
    let frameDt = (now - last) / 1000;
    last = now;
    if (frameDt > 0.1) frameDt = 0.1; // evita saltos após pausa/aba lenta
    acc += frameDt;
    let steps = 0;
    while (acc >= STEP && steps < 14) { update(STEP); acc -= STEP; steps++; }
    if (steps === 14) acc = 0;
    draw();
    if (G.screen === "game") {
      const tenth = Math.floor(G.time * 10);
      if (tenth !== lastHudTenth) { lastHudTenth = tenth; $("#hud-tempo").textContent = G.time.toFixed(1) + "s"; }
    }
    requestAnimationFrame(loop);
  }
  showScreen("menu");
  requestAnimationFrame(loop);
}
