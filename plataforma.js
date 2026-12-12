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
      { x: 130, y: 460, texto: "Seta direita ou D anda" }, { x: 330, y: 460, texto: "ESPAÇO pula" },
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

  function burst(x, y, cor, n, kind) {
    if (G.particles.length > 240) G.particles.splice(0, G.particles.length - 240); // teto de partículas
    for (let i = 0; i < n; i++) {
      G.particles.push({ x, y, vx: (Math.random() - 0.5) * 220, vy: -Math.random() * 180, ttl: 0.5, cor, kind: kind || "dot" });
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
    // estrelas a aparecer uma a uma (animação CSS)
    $("#fim-estrelas").innerHTML = [0, 1, 2].map((i) =>
      i < stars ? `<span class="estrela-pop" style="animation-delay:${(i * 0.22).toFixed(2)}s">★</span>` : '<span class="estrela-vazia">☆</span>'
    ).join("");
    confetti();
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
      // rasto de faíscas ao correr depressa / forma de fogo (só visual)
      p.trailT = (p.trailT || 0) - dt;
      if (p.trailT <= 0 && ((p.onGround && Math.abs(p.vx) > 280) || p.form === "fogo")) {
        p.trailT = 0.045;
        G.particles.push({ x: p.x + p.w / 2 - p.face * 14, y: p.y + p.h - 6, vx: -p.vx * 0.25, vy: -30 - Math.random() * 40, ttl: 0.35, cor: p.form === "fogo" ? "#ff8a3d" : "#ffd54d", kind: "spark" });
      }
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
        burst(r.x, r.y, "#ffd54d", 6, "spark"); // faísca dourada ao apanhar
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
        burst(c.x + 10, c.y - 46, "#7be495", 8, "spark"); // bandeirinha acende
      }
    }
    // inimigos
    for (const e of L.inimigos) {
      if (e.dying > 0) e.dying -= dt; // animação de «pisado» (só visual)
      if (e.dead) continue;
      e.x += e.dir * 70 * dt;
      if (e.x > e.x0 + e.alcance) e.dir = -1;
      if (e.x < e.x0 - e.alcance) e.dir = 1;
      if (overlap(p, e)) {
        const stomp = p.vy > 60 && (p.y + p.h) - e.y < 20;
        if (stomp || p.dashT > 0 || p.form === "fogo" || p.form === "grande") {
          e.dead = true; e.dying = 0.45; sfx.stomp(); burst(e.x + 15, e.y + 10, "#ffd54d", 6, "star");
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
    ponte:     { sky: ["#5db9f5", "#e3f7ff"], far: "#a5dc9e", mid: "#6fb96a", plat: "#a06a3b", platDark: "#7d4f27", platTop: "#57b34c", platTopDark: "#3f8f38", sun: "#fff3b0", glow: "rgba(255,240,170,.55)" },
    pista:     { sky: ["#ff8a4d", "#ffd9a0"], far: "#d97a52", mid: "#b85a3e", plat: "#8a5a3b", platDark: "#6b4026", platTop: "#ffb03a", platTopDark: "#e08a1e", sun: "#ffe9b0", glow: "rgba(255,190,110,.6)" },
    arena:     { sky: ["#3d2f6e", "#9a7fe0"], far: "#6a55b8", mid: "#4c3d8f", plat: "#5b4a8a", platDark: "#42336b", platTop: "#b39ddb", platTopDark: "#8f76c4", sun: "#e8ddff", glow: "rgba(190,160,255,.5)" },
    fortaleza: { sky: ["#101d38", "#33507e"], far: "#2c3e5c", mid: "#1f2f49", plat: "#4a5a70", platDark: "#35455a", platTop: "#93a9c4", platTopDark: "#6f87a5", sun: "#f4f7ff", glow: "rgba(190,215,255,.45)" },
  };

  // caches de desenho: tudo o que é estático é pré-renderizado uma vez
  const _cache = {};
  function rnd(seed) { const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
  function mod(n, m) { return ((n % m) + m) % m; }
  function makeCanvas(w, h, fn) {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    fn(c.getContext("2d"), w, h);
    return c;
  }
  function cached(key, make) { return _cache[key] || (_cache[key] = make()); }

  function skyGrad(tema, th) {
    return cached("sky_" + tema, () => {
      const g = ctx.createLinearGradient(0, 0, 0, VH);
      g.addColorStop(0, th.sky[0]); g.addColorStop(0.65, th.sky[1]); g.addColorStop(1, th.sky[1]);
      return g;
    });
  }
  function glowSprite(cor) {
    return cached("glow_" + cor, () => makeCanvas(128, 128, (g) => {
      const gr = g.createRadialGradient(64, 64, 4, 64, 64, 64);
      gr.addColorStop(0, cor); gr.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    }));
  }
  function drawGlow(x, y, r, cor, alpha) {
    ctx.globalAlpha = alpha == null ? 1 : alpha;
    ctx.drawImage(glowSprite(cor), x - r, y - r, r * 2, r * 2);
    ctx.globalAlpha = 1;
  }
  function vignette() {
    return cached("vignette", () => makeCanvas(VW, VH, (g) => {
      const gr = g.createRadialGradient(VW / 2, VH * 0.42, VH * 0.42, VW / 2, VH * 0.55, VH * 0.95);
      gr.addColorStop(0, "rgba(20,10,40,0)"); gr.addColorStop(1, "rgba(20,10,40,.20)");
      g.fillStyle = gr; g.fillRect(0, 0, VW, VH);
      const gl = g.createRadialGradient(VW / 2, -60, 40, VW / 2, -60, 520);
      gl.addColorStop(0, "rgba(255,255,255,.10)"); gl.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = gl; g.fillRect(0, 0, VW, VH);
    }));
  }

  // camadas de fundo pré-renderizadas (tiles que se repetem com parallax)
  function farTile(tema, th) {
    return cached("far_" + tema, () => makeCanvas(512, VH, (g) => {
      g.fillStyle = th.far;
      if (tema === "pista") { // montanhas ao pôr do sol
        g.beginPath(); g.moveTo(0, VH);
        for (let x = 0; x <= 512; x += 64) g.lineTo(x, 330 - rnd(x + 5) * 130);
        g.lineTo(512, VH); g.closePath(); g.fill();
        g.fillStyle = "rgba(255,255,255,.35)"; // neve/brilho nos picos
        for (let x = 64; x < 512; x += 128) { const y = 330 - rnd(x + 5) * 130; g.beginPath(); g.moveTo(x - 12, y + 16); g.lineTo(x, y); g.lineTo(x + 12, y + 16); g.fill(); }
      } else if (tema === "arena") { // cristais
        for (let i = 0; i < 7; i++) {
          const x = 30 + i * 72 + rnd(i * 3) * 20, h = 90 + rnd(i * 7) * 150, w = 20 + rnd(i) * 14;
          g.beginPath(); g.moveTo(x - w, VH); g.lineTo(x, VH - h); g.lineTo(x + w, VH); g.closePath(); g.fill();
          g.fillStyle = "rgba(255,255,255,.18)";
          g.beginPath(); g.moveTo(x, VH - h); g.lineTo(x + w, VH); g.lineTo(x + w * 0.3, VH); g.closePath(); g.fill();
          g.fillStyle = th.far;
        }
      } else if (tema === "fortaleza") { // torres
        for (let i = 0; i < 4; i++) {
          const x = 20 + i * 130, w = 54 + rnd(i * 9) * 26, h = 150 + rnd(i * 4) * 120;
          g.fillRect(x, VH - h, w, h);
          for (let bx = x; bx < x + w; bx += 14) g.fillRect(bx, VH - h - 12, 8, 12); // ameias
          g.fillStyle = "rgba(255,214,120,.85)"; // janelinhas acesas
          for (let wy = VH - h + 26; wy < VH - 30; wy += 34) if (rnd(wy + x) > 0.45) g.fillRect(x + 10 + rnd(wy) * (w - 24), wy, 7, 10);
          g.fillStyle = th.far;
        }
      } else { // colinas verdes (ponte)
        for (const [cx, r, by] of [[70, 150, 500], [270, 190, 520], [470, 140, 495], [-80, 140, 495], [590, 150, 500]]) {
          g.beginPath(); g.arc(cx, by, r, Math.PI, 0); g.fill();
        }
        g.fillStyle = "rgba(255,255,255,.5)"; // flores pontuais nas colinas
        for (let i = 0; i < 26; i++) { g.beginPath(); g.arc(rnd(i * 13) * 512, 430 + rnd(i * 7) * 80, 2.2, 0, 7); g.fill(); }
      }
    }));
  }
  function midTile(tema, th) {
    return cached("mid_" + tema, () => makeCanvas(384, VH, (g) => {
      g.fillStyle = th.mid;
      if (tema === "fortaleza") { // muralha com ameias
        g.fillRect(0, VH - 92, 384, 92);
        for (let x = 0; x < 384; x += 32) g.fillRect(x, VH - 108, 18, 16);
        g.fillStyle = "rgba(0,0,0,.18)";
        for (let x = 16; x < 384; x += 64) g.fillRect(x, VH - 70, 26, 34); // arcos
      } else if (tema === "arena") { // rochas/cristais baixos
        for (let i = 0; i < 6; i++) {
          const x = 16 + i * 64 + rnd(i * 11) * 16, h = 44 + rnd(i * 5) * 56, w = 13 + rnd(i) * 10;
          g.beginPath(); g.moveTo(x - w, VH); g.lineTo(x, VH - h); g.lineTo(x + w, VH); g.closePath(); g.fill();
        }
        g.fillRect(0, VH - 26, 384, 26);
      } else { // colinas próximas com árvores
        for (const [cx, r, by] of [[60, 96, 528], [210, 120, 540], [350, 92, 524], [-40, 92, 524], [460, 96, 528]]) {
          g.beginPath(); g.arc(cx, by, r, Math.PI, 0); g.fill();
        }
        for (let i = 0; i < 4; i++) { // árvores simples
          const x = 40 + i * 96 + rnd(i * 17) * 30, y = VH - 64 - rnd(i * 3) * 26;
          g.fillStyle = tema === "pista" ? "#7a4a2b" : "#6b4a26"; g.fillRect(x - 3, y, 6, 22);
          g.fillStyle = th.mid;
          g.beginPath(); g.arc(x, y - 8, 17, 0, 7); g.arc(x - 12, y + 2, 12, 0, 7); g.arc(x + 12, y + 2, 12, 0, 7); g.fill();
        }
      }
    }));
  }
  function starTile() {
    return cached("stars", () => makeCanvas(512, 340, (g) => {
      for (let i = 0; i < 90; i++) {
        g.globalAlpha = 0.35 + rnd(i * 3) * 0.65;
        g.fillStyle = "#fff";
        const r = rnd(i * 7) > 0.85 ? 2 : 1.2;
        g.beginPath(); g.arc(rnd(i * 13) * 512, rnd(i * 29) * 330, r, 0, 7); g.fill();
      }
      g.globalAlpha = 1;
    }));
  }
  function cloudSprite(v) {
    return cached("cloud" + v, () => makeCanvas(200, 96, (g) => {
      const puffs = v === 0 ? [[62, 58, 30], [98, 46, 37], [134, 58, 29]] : v === 1 ? [[56, 60, 25], [90, 48, 31], [126, 56, 35], [152, 62, 20]] : [[72, 54, 35], [112, 60, 27], [146, 64, 20]];
      g.fillStyle = "rgba(110,160,205,.30)"; // sombra suave por baixo (contraste contra o céu)
      for (const [x, y, r] of puffs) { g.beginPath(); g.arc(x, y + 6, r, 0, 7); g.fill(); }
      g.fillStyle = "rgba(255,255,255,.97)";
      for (const [x, y, r] of puffs) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); }
      g.fillStyle = "rgba(210,232,250,.55)";
      g.beginPath(); g.ellipse(100, 70, 64, 12, 0, 0, 7); g.fill();
      g.fillStyle = "rgba(255,255,255,.85)"; // clarão no topo
      g.beginPath(); g.ellipse(96, 34, 30, 9, 0, 0, 7); g.fill();
    }));
  }
  function drawLayer(tile, factor, yOff) {
    const w = tile.width;
    let x = -mod(G.cam.x * factor, w);
    for (; x < VW; x += w) ctx.drawImage(tile, x, yOff || 0);
  }

  function drawBackground(L, th, t) {
    ctx.fillStyle = skyGrad(L.tema, th); ctx.fillRect(0, 0, VW, VH);
    const tema = L.tema;
    if (tema === "fortaleza") {
      drawLayer(starTile(), 0.12, 0);
      const mx = 800 - mod(G.cam.x * 0.03, 80), my = 84;
      drawGlow(mx, my, 90, th.glow, 0.8);
      ctx.fillStyle = "#f4f7ff"; ctx.beginPath(); ctx.arc(mx, my, 30, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(180,195,220,.7)";
      ctx.beginPath(); ctx.arc(mx - 9, my - 5, 6, 0, 7); ctx.arc(mx + 8, my + 9, 4.5, 0, 7); ctx.fill();
    } else {
      const sy = tema === "pista" ? 300 : tema === "arena" ? 120 : 92;
      const sx = (tema === "pista" ? 720 : 780) - mod(G.cam.x * 0.03, 70);
      drawGlow(sx, sy, tema === "pista" ? 190 : 130, th.glow, 0.9);
      ctx.fillStyle = th.sun; ctx.beginPath(); ctx.arc(sx, sy, tema === "pista" ? 44 : 30, 0, 7); ctx.fill();
      if (tema === "arena") { // anel mágico em volta do «sol» roxo
        ctx.strokeStyle = "rgba(230,215,255,.55)"; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.ellipse(sx, sy, 52, 14, -0.35 + Math.sin(t * 0.7) * 0.06, 0, 7); ctx.stroke();
      }
    }
    drawLayer(farTile(tema, th), 0.25, 0);
    // nuvens a derivar devagar, espaçadas de forma determinística:
    // várias já visíveis no primeiro ecrã de cada fase (incl. arranque da Fase 1)
    const nClouds = tema === "fortaleza" ? 2 : 6;
    const span = VW + 360, spacing = span / nClouds;
    for (let i = 0; i < nClouds; i++) {
      const sp = cloudSprite(i % 3);
      const drift = t * (3 + (i % 3) * 1.6);
      const x = mod(i * spacing + 60 - G.cam.x * 0.3 - drift, span) - 180;
      const y = 20 + ((i * 47) % 96);
      const sc = 0.85 + (i % 3) * 0.16;
      ctx.globalAlpha = tema === "fortaleza" ? 0.22 : tema === "arena" ? 0.55 : 0.97;
      ctx.drawImage(sp, x, y, sp.width * sc, sp.height * sc);
    }
    ctx.globalAlpha = 1;
    drawLayer(midTile(tema, th), 0.5, 0);
    // partículas ambientes determinísticas (sem estado, custo baixo)
    if (tema === "arena") {
      for (let i = 0; i < 26; i++) {
        const kind = i % 3, seed = i * 37.7;
        let x, y;
        if (kind === 0) { // brasas a subir
          x = mod(rnd(seed) * VW + Math.sin(t * 1.3 + seed) * 16, VW);
          y = VH - mod(rnd(seed + 1) * VH + t * (24 + rnd(seed + 2) * 26), VH);
          ctx.fillStyle = "rgba(255,150,70,.85)";
          ctx.beginPath(); ctx.arc(x, y, 2.2, 0, 7); ctx.fill();
        } else if (kind === 1) { // gotas a cair
          x = mod(rnd(seed) * VW, VW);
          y = mod(rnd(seed + 1) * VH + t * (120 + rnd(seed + 2) * 80), VH);
          ctx.strokeStyle = "rgba(150,200,255,.7)"; ctx.lineWidth = 1.6;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 2, y + 9); ctx.stroke();
        } else { // folhas a balançar
          x = mod(rnd(seed) * VW - t * 14 + Math.sin(t * 2 + seed) * 20, VW);
          y = mod(rnd(seed + 1) * VH + t * 18, VH);
          ctx.fillStyle = "rgba(140,230,150,.8)";
          ctx.beginPath(); ctx.ellipse(x, y, 4.5, 2.4, t + seed, 0, 7); ctx.fill();
        }
      }
    } else if (tema === "fortaleza") { // pirilampos
      for (let i = 0; i < 14; i++) {
        const seed = i * 53.3;
        const x = mod(rnd(seed) * VW + Math.sin(t * 0.8 + seed) * 26, VW);
        const y = 300 + rnd(seed + 1) * 200 + Math.cos(t * 1.1 + seed) * 12;
        ctx.globalAlpha = 0.35 + 0.4 * Math.abs(Math.sin(t * 1.6 + seed));
        ctx.fillStyle = "#ffe98a"; ctx.beginPath(); ctx.arc(x, y, 2, 0, 7); ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else if (tema === "ponte") { // pétalas/pólen suave
      for (let i = 0; i < 12; i++) {
        const seed = i * 41.9;
        const x = mod(rnd(seed) * VW - t * 9 + Math.sin(t + seed) * 14, VW);
        const y = 120 + mod(rnd(seed + 1) * 320 + t * 10, 320);
        ctx.fillStyle = "rgba(255,255,255,.75)";
        ctx.beginPath(); ctx.arc(x, y, 2, 0, 7); ctx.fill();
      }
    }
  }

  // padrões de tiles pré-renderizados
  function dirtPattern(tema, th) {
    return cached("dirt_" + tema, () => {
      const tile = makeCanvas(72, 72, (g) => {
        g.fillStyle = th.plat; g.fillRect(0, 0, 72, 72);
        for (let i = 0; i < 26; i++) {
          g.fillStyle = rnd(i * 3) > 0.5 ? th.platDark : "rgba(255,255,255,.14)";
          g.beginPath(); g.arc(rnd(i * 11) * 72, rnd(i * 17) * 72, 1.6 + rnd(i) * 2.6, 0, 7); g.fill();
        }
        g.fillStyle = "rgba(0,0,0,.10)";
        g.fillRect(0, 35, 72, 2); // junta horizontal discreta
      });
      return ctx.createPattern(tile, "repeat");
    });
  }
  function grassPattern(tema, th) {
    return cached("grass_" + tema, () => {
      const tile = makeCanvas(72, 24, (g) => {
        g.fillStyle = th.platTop; g.fillRect(0, 6, 72, 18);
        g.fillStyle = th.platTopDark; g.fillRect(0, 20, 72, 4);
        g.fillStyle = th.platTop;
        for (let x = 2; x < 72; x += 7) { // lâminas de relva
          const h = 4 + rnd(x * 3) * 5;
          g.beginPath(); g.moveTo(x, 7); g.lineTo(x + 2.4, 7 - h); g.lineTo(x + 4.8, 7); g.fill();
        }
        g.fillStyle = "rgba(255,255,255,.35)"; g.fillRect(0, 6, 72, 2);
      });
      return ctx.createPattern(tile, "repeat-x");
    });
  }
  function starGlyph(x, y, r, rot) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = rot + (i * Math.PI) / 5 - Math.PI / 2, rr = i % 2 ? r * 0.45 : r;
      const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    }
    ctx.closePath();
  }
  // glifos das cartas desenhados em canvas (pacotes e ícones)
  function drawCardGlyph(id, x, y, s, cor) {
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
    ctx.fillStyle = cor; ctx.strokeStyle = cor; ctx.lineWidth = 2.2; ctx.lineCap = "round"; ctx.lineJoin = "round";
    if (id === "mola") { ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(0, -6); ctx.moveTo(-6, -4); ctx.lineTo(6, -1); ctx.lineTo(-6, 2); ctx.lineTo(6, 5); ctx.lineTo(0, 8); ctx.lineTo(0, 11); ctx.stroke(); }
    else if (id === "giro") { ctx.beginPath(); ctx.moveTo(-10, -5); ctx.lineTo(2, -5); ctx.arc(4, -5, 3, Math.PI, 0); ctx.moveTo(-10, 0); ctx.lineTo(6, 0); ctx.moveTo(-10, 5); ctx.lineTo(-2, 5); ctx.stroke(); }
    else if (id === "anel") { ctx.lineWidth = 3.4; ctx.beginPath(); ctx.arc(0, 0, 7, 0, 7); ctx.stroke(); }
    else if (id === "brasa") { ctx.beginPath(); ctx.moveTo(0, -11); ctx.quadraticCurveTo(7, -3, 6, 3); ctx.quadraticCurveTo(5, 10, 0, 10); ctx.quadraticCurveTo(-6, 9, -6, 2); ctx.quadraticCurveTo(-6, -3, -3, -6); ctx.quadraticCurveTo(-2, -3, 0, -2); ctx.quadraticCurveTo(0, -6, 0, -11); ctx.fill(); }
    else if (id === "gota") { ctx.beginPath(); ctx.moveTo(0, -11); ctx.quadraticCurveTo(7, -2, 7, 3); ctx.quadraticCurveTo(7, 10, 0, 10); ctx.quadraticCurveTo(-7, 10, -7, 3); ctx.quadraticCurveTo(-7, -2, 0, -11); ctx.fill(); }
    else if (id === "broto") { ctx.beginPath(); ctx.moveTo(0, 11); ctx.lineTo(0, 0); ctx.stroke(); ctx.beginPath(); ctx.ellipse(-4.5, -3, 5, 3, -0.6, 0, 7); ctx.fill(); ctx.beginPath(); ctx.ellipse(4.5, -5, 5, 3, 0.6, 0, 7); ctx.fill(); }
    else if (id === "evolucao") { starGlyph(0, 0, 10, 0); ctx.fill(); }
    else if (id === "bandeira") { ctx.beginPath(); ctx.moveTo(-5, 11); ctx.lineTo(-5, -11); ctx.stroke(); ctx.beginPath(); ctx.moveTo(-5, -11); ctx.lineTo(8, -7); ctx.lineTo(-5, -3); ctx.fill(); }
    else { ctx.font = "bold 15px system-ui"; ctx.textAlign = "center"; ctx.fillText("?", 0, 5); }
    ctx.restore();
  }

  function drawTorch(x, y, t) { // tocha decorativa (fortaleza)
    drawGlow(x, y - 34, 56, "rgba(255,170,80,.5)", 0.65 + Math.sin(t * 11 + x) * 0.12);
    ctx.fillStyle = "#5a3a12"; ctx.fillRect(x - 2.5, y - 26, 5, 26);
    ctx.fillStyle = "#3a2a18"; ctx.fillRect(x - 6, y - 30, 12, 6);
    const fl = Math.sin(t * 13 + x * 0.7) * 2.4;
    ctx.fillStyle = "#e2703a";
    ctx.beginPath(); ctx.moveTo(x - 6, y - 29); ctx.quadraticCurveTo(x + fl, y - 46, x + 6, y - 29); ctx.quadraticCurveTo(x, y - 24, x - 6, y - 29); ctx.fill();
    ctx.fillStyle = "#ffd54d";
    ctx.beginPath(); ctx.moveTo(x - 3, y - 29); ctx.quadraticCurveTo(x + fl * 0.6, y - 39, x + 3, y - 29); ctx.fill();
  }

  function draw() {
    const L = G.level;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, VW, VH);
    if (!L) return;
    const th = THEMES[L.tema] || THEMES.ponte;
    const t = performance.now() / 1000;
    drawBackground(L, th, t);
    const vx0 = G.cam.x - 120, vx1 = G.cam.x + VW + 120; // culling simples por x
    const vis = (x, w) => x + (w || 0) >= vx0 && x <= vx1;
    ctx.save();
    ctx.translate(-Math.round(G.cam.x), 0);
    // tochas decorativas da fortaleza (atrás das plataformas)
    if (L.tema === "fortaleza") {
      drawTorch(L.inicio.x + 90, 460, t);
      for (const c of L.checkpoints) if (vis(c.x - 60, 40)) drawTorch(c.x - 34, c.y, t);
      if (vis(L.bandeira.x - 70, 40)) drawTorch(L.bandeira.x - 44, L.bandeira.y, t);
    }
    // placas de madeira com texto (fonte encolhe para caber, sem depender de glifos)
    ctx.textAlign = "center";
    for (const s of L.placas) {
      if (!vis(s.x - 96, 192)) continue;
      let fs = 15;
      ctx.font = "bold " + fs + "px system-ui, sans-serif";
      while (fs > 10 && ctx.measureText(s.texto).width > 168) { fs -= 1; ctx.font = "bold " + fs + "px system-ui, sans-serif"; }
      ctx.fillStyle = "rgba(0,0,0,.18)"; roundRect(s.x - 90, s.y - 80, 184, 42, 9); ctx.fill();
      ctx.fillStyle = "#8a5a2b"; ctx.fillRect(s.x - 3, s.y - 42, 6, 42);
      ctx.fillStyle = "#fff3d6"; roundRect(s.x - 92, s.y - 84, 184, 42, 9); ctx.fill();
      ctx.strokeStyle = "#c9a35f"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "#8a5a2b";
      ctx.beginPath(); ctx.arc(s.x - 82, s.y - 63, 2.4, 0, 7); ctx.arc(s.x + 82, s.y - 63, 2.4, 0, 7); ctx.fill();
      ctx.fillStyle = "#5a3a12"; ctx.fillText(s.texto, s.x, s.y - 57);
    }
    // plataformas
    for (const s of solids()) { if (vis(s.x, s.w)) drawPlat(s, th, t, L.tema); }
    // pads de impulso com brilho e setas a correr
    for (const pad of L.pads) {
      if (!vis(pad.x, pad.w)) continue;
      drawGlow(pad.x + pad.w / 2, pad.y + 4, 46, "rgba(90,180,255,.45)", 0.7 + Math.sin(t * 6) * 0.2);
      ctx.fillStyle = "#2b7fd4"; roundRect(pad.x, pad.y, pad.w, 11, 5); ctx.fill();
      ctx.fillStyle = "#7cc4ff"; roundRect(pad.x + 3, pad.y + 2, pad.w - 6, 4, 3); ctx.fill();
      ctx.fillStyle = "#fff"; ctx.font = "bold 12px system-ui";
      const off = mod(t * 46, 22);
      for (let x = pad.x + 6 + off; x < pad.x + pad.w - 8; x += 22) ctx.fillText("»", x, pad.y + 10);
    }
    // espinhos metálicos
    for (const s of L.espinhos) {
      if (!vis(s.x, s.w)) continue;
      ctx.fillStyle = "#90a4ae"; ctx.fillRect(s.x, s.y + 12, s.w, 4);
      for (let x = s.x; x < s.x + s.w; x += 14) {
        const grd = ctx.createLinearGradient(x, s.y, x + 14, s.y + 14);
        grd.addColorStop(0, "#eceff1"); grd.addColorStop(1, "#90a4ae");
        ctx.fillStyle = grd;
        ctx.beginPath(); ctx.moveTo(x, s.y + 14); ctx.lineTo(x + 7, s.y); ctx.lineTo(x + 14, s.y + 14); ctx.fill();
      }
    }
    // checkpoints: bandeirinha que acende com brilho
    for (const c of L.checkpoints) {
      if (!vis(c.x - 6, 44)) continue;
      if (c.ativo) drawGlow(c.x + 12, c.y - 46, 40, "rgba(120,255,150,.5)", 0.75);
      ctx.strokeStyle = "#5d4037"; ctx.lineWidth = 3.4; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(c.x, c.y - 58); ctx.stroke();
      ctx.fillStyle = "#ffd54d"; ctx.beginPath(); ctx.arc(c.x, c.y - 60, 3.4, 0, 7); ctx.fill();
      const wave = Math.sin(t * 7 + c.x) * 2.4;
      ctx.fillStyle = c.ativo ? "#43c94f" : "#b9c2cc";
      ctx.beginPath();
      ctx.moveTo(c.x, c.y - 57);
      ctx.quadraticCurveTo(c.x + 15, c.y - 52 + wave, c.x + 28, c.y - 47);
      ctx.quadraticCurveTo(c.x + 14, c.y - 42 + wave, c.x, c.y - 37);
      ctx.fill();
      if (c.ativo) { ctx.fillStyle = "#fff"; ctx.font = "bold 11px system-ui"; ctx.fillText("✓", c.x + 10, c.y - 44); }
    }
    // bandeira final a ondular
    const b = L.bandeira;
    drawGlow(b.x + 16, b.y - 92, 52, "rgba(255,220,120,.45)", 0.7);
    ctx.strokeStyle = "#37474f"; ctx.lineWidth = 4.4; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x, b.y - 112); ctx.stroke();
    ctx.fillStyle = "#ffd54d"; ctx.beginPath(); ctx.arc(b.x, b.y - 115, 5, 0, 7); ctx.fill();
    ctx.fillStyle = "#e2543e";
    ctx.beginPath();
    ctx.moveTo(b.x, b.y - 110);
    ctx.quadraticCurveTo(b.x + 24, b.y - 104 + Math.sin(t * 6) * 4, b.x + 48, b.y - 96 + Math.sin(t * 6 + 1.4) * 5);
    ctx.quadraticCurveTo(b.x + 24, b.y - 86 + Math.sin(t * 6 + 0.7) * 3, b.x, b.y - 79);
    ctx.fill();
    ctx.fillStyle = "#fff"; starGlyph(b.x + 15, b.y - 94, 6.4, Math.sin(t * 6) * 0.12); ctx.fill();
    // anéis com giro, halo dourado, clarão especular a viajar e faísca ocasional
    for (const r of L.aneis) {
      if (r.got || !vis(r.x - 20, 40)) continue;
      const bob = Math.sin(t * 3 + r.x * 0.05) * 3;
      const spin = Math.abs(Math.cos(t * 3.4 + r.x * 0.09));
      const rx = 3.4 + spin * 6.4;
      const cy = r.y + bob;
      drawGlow(r.x, cy, 24 + spin * 9, "rgba(255,205,60,.55)", 0.45 + spin * 0.3); // halo (sprite em cache, sem shadowBlur)
      ctx.strokeStyle = "#c98a00"; ctx.lineWidth = 5.4;
      ctx.beginPath(); ctx.ellipse(r.x, cy, rx, 12, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = "#ffd54d"; ctx.lineWidth = 3.4;
      ctx.beginPath(); ctx.ellipse(r.x, cy, rx, 12, 0, 0, Math.PI * 2); ctx.stroke();
      // clarão especular: arco branco curto que viaja pelo anel
      const ha = t * 4.6 + r.x * 0.11;
      ctx.strokeStyle = "rgba(255,255,255," + (0.35 + spin * 0.6).toFixed(2) + ")"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(r.x, cy, rx, 12, 0, ha, ha + 1.05); ctx.stroke();
      if (spin > 0.86) { // clarão forte quando o anel está de frente
        ctx.strokeStyle = "rgba(255,255,255,.95)"; ctx.lineWidth = 1.8;
        ctx.beginPath(); ctx.ellipse(r.x, cy, rx, 12, 0, -2.4, -1.2); ctx.stroke();
      }
      // faísca ocasional determinística (estrela de 4 pontas no canto do anel)
      const tw = Math.sin(t * 2.3 + r.x * 0.37);
      if (tw > 0.92) {
        const ss = 3 + (tw - 0.92) * 40;
        ctx.fillStyle = "rgba(255,255,255,.95)";
        starGlyph(r.x + rx * 0.72, cy - 10, ss, t * 3 + r.x);
        ctx.fill();
      }
    }
    // corações a pulsar
    for (const c of L.coracoes) {
      if (c.got || !vis(c.x - 16, 32)) continue;
      const pul = 1 + Math.sin(t * 4.4) * 0.12;
      drawGlow(c.x, c.y, 30, "rgba(255,110,110,.5)", 0.7);
      ctx.save(); ctx.translate(c.x, c.y); ctx.scale(pul, pul);
      ctx.fillStyle = "#e2543e";
      ctx.beginPath();
      ctx.moveTo(0, 9);
      ctx.bezierCurveTo(-13, -2, -9, -12, -3.5, -12);
      ctx.bezierCurveTo(-1, -12, 0, -9, 0, -7);
      ctx.bezierCurveTo(0, -9, 1, -12, 3.5, -12);
      ctx.bezierCurveTo(9, -12, 13, -2, 0, 9);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.55)";
      ctx.beginPath(); ctx.ellipse(-4.5, -6, 3, 2, -0.5, 0, 7); ctx.fill();
      ctx.restore();
    }
    // pacotes de cartas a flutuar com brilho e ícone da carta
    for (const pk of L.pacotes) {
      if (pk.cd > 0 || !vis(pk.x - 22, 44)) continue;
      const bob = Math.sin(t * 2.4 + pk.x * 0.05) * 4;
      const cor = pk.give ? CARDS[pk.give].cor : "#ffffff";
      drawGlow(pk.x, pk.y + bob, 40, pk.give ? cor : "rgba(255,255,255,.7)", 0.55 + Math.sin(t * 3.4) * 0.15);
      ctx.fillStyle = "rgba(0,0,0,.18)"; roundRect(pk.x - 15, pk.y - 17 + bob, 34, 42, 6); ctx.fill();
      ctx.fillStyle = "#ffffff"; roundRect(pk.x - 17, pk.y - 20 + bob, 34, 42, 6); ctx.fill();
      ctx.strokeStyle = cor; ctx.lineWidth = 3; ctx.stroke();
      ctx.fillStyle = cor; roundRect(pk.x - 17, pk.y - 20 + bob, 34, 9, 4); ctx.fill();
      drawCardGlyph(pk.give || "?", pk.x, pk.y + 4 + bob, 1.05, pk.give ? cor : "#999");
      const sp = Math.abs(Math.sin(t * 2.8 + pk.x));
      if (sp > 0.75) { ctx.fillStyle = "rgba(255,255,255,.9)"; starGlyph(pk.x + 13, pk.y - 14 + bob, 4, t * 2); ctx.fill(); }
    }
    // inimigos com cara, pés e animação de pisado
    for (const e of L.inimigos) {
      if (!vis(e.x - 6, e.w + 12)) continue;
      if (e.dead && !(e.dying > 0)) continue;
      const dying = e.dying > 0;
      const flat = dying ? Math.max(0.18, e.dying / 0.45) : 1;
      const cxE = e.x + e.w / 2, baseY = e.y + e.h;
      ctx.save();
      if (dying) ctx.globalAlpha = Math.min(1, e.dying * 2.4);
      ctx.translate(cxE, baseY); ctx.scale(1 + (1 - flat) * 0.5, flat); ctx.translate(-cxE, -baseY);
      // pés a andar
      const stepE = dying ? 0 : Math.sin(e.x * 0.16) * 4;
      ctx.fillStyle = "#4a3577";
      ctx.beginPath(); ctx.ellipse(cxE - 7 + stepE, baseY - 2, 6, 3.4, 0, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.ellipse(cxE + 7 - stepE, baseY - 2, 6, 3.4, 0, 0, 7); ctx.fill();
      // corpo
      const bg = ctx.createRadialGradient(cxE - 4, e.y + 6, 3, cxE, e.y + 13, 22);
      bg.addColorStop(0, "#b79ae8"); bg.addColorStop(1, "#7d55c7");
      ctx.fillStyle = bg; roundRect(e.x, e.y, e.w, e.h - 3, 9); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.35)";
      ctx.beginPath(); ctx.ellipse(cxE, e.y + e.h - 8, 9, 4.6, 0, 0, 7); ctx.fill(); // barriga
      // chifrinhos
      ctx.fillStyle = "#5d3f9e";
      ctx.beginPath(); ctx.moveTo(e.x + 4, e.y + 2); ctx.lineTo(e.x + 7, e.y - 5); ctx.lineTo(e.x + 11, e.y + 2); ctx.fill();
      ctx.beginPath(); ctx.moveTo(e.x + e.w - 11, e.y + 2); ctx.lineTo(e.x + e.w - 7, e.y - 5); ctx.lineTo(e.x + e.w - 4, e.y + 2); ctx.fill();
      if (dying) { // olhos X X
        ctx.strokeStyle = "#2b1b4d"; ctx.lineWidth = 2; ctx.lineCap = "round";
        for (const ex of [cxE - 6, cxE + 6]) {
          ctx.beginPath(); ctx.moveTo(ex - 3, e.y + 7); ctx.lineTo(ex + 3, e.y + 13); ctx.moveTo(ex + 3, e.y + 7); ctx.lineTo(ex - 3, e.y + 13); ctx.stroke();
        }
      } else {
        ctx.fillStyle = "#fff";
        ctx.beginPath(); ctx.arc(cxE - 6, e.y + 10, 4.4, 0, 7); ctx.arc(cxE + 6, e.y + 10, 4.4, 0, 7); ctx.fill();
        ctx.fillStyle = "#2b1b4d";
        ctx.beginPath(); ctx.arc(cxE - 6 + e.dir * 1.8, e.y + 10.6, 2.2, 0, 7); ctx.arc(cxE + 6 + e.dir * 1.8, e.y + 10.6, 2.2, 0, 7); ctx.fill();
        ctx.strokeStyle = "#2b1b4d"; ctx.lineWidth = 2; ctx.lineCap = "round"; // sobrancelhas zangadas
        ctx.beginPath(); ctx.moveTo(cxE - 10, e.y + 4.4); ctx.lineTo(cxE - 3, e.y + 6.6); ctx.moveTo(cxE + 10, e.y + 4.4); ctx.lineTo(cxE + 3, e.y + 6.6); ctx.stroke();
        ctx.beginPath(); ctx.arc(cxE, e.y + 17, 3.4, 0.15 * Math.PI, 0.85 * Math.PI, true); ctx.stroke(); // boquinha
      }
      ctx.restore();
      if (dying) { // estrelinhas a girar sobre a cabeça
        ctx.fillStyle = "#ffd54d";
        for (let i = 0; i < 3; i++) {
          const a = t * 7 + (i * Math.PI * 2) / 3;
          starGlyph(cxE + Math.cos(a) * 13, e.y - 6 + Math.sin(a) * 3.4, 4.2, a); ctx.fill();
        }
      }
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
    // partículas (pontos, faíscas e estrelas)
    for (const pt of G.particles) {
      if (pt.ghost) continue;
      ctx.fillStyle = pt.cor;
      ctx.globalAlpha = Math.max(0, Math.min(1, pt.ttl * 2.2));
      if (pt.kind === "spark") { ctx.beginPath(); ctx.arc(pt.x, pt.y, 2.4, 0, 7); ctx.fill(); }
      else if (pt.kind === "star") { starGlyph(pt.x, pt.y, 5, pt.ttl * 9); ctx.fill(); }
      else { ctx.beginPath(); ctx.arc(pt.x, pt.y, 3.2, 0, 7); ctx.fill(); }
    }
    ctx.globalAlpha = 1;
    ctx.restore();
    ctx.drawImage(vignette(), 0, 0); // vinheta + luz suave por cima de tudo
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  function drawPlat(s, th, t, tema) {
    if (s.type === "fogo") { // parede de chamas ondulantes com brilho e brasas
      drawGlow(s.x + s.w / 2, s.y + s.h / 2, s.h * 0.75, "rgba(255,120,50,.45)", 0.8);
      ctx.fillStyle = "#4a2620"; roundRect(s.x - 3, s.y + s.h - 14, s.w + 6, 16, 5); ctx.fill(); // base de rocha queimada
      for (let y = s.y + s.h - 6; y > s.y - 10; y -= 20) {
        const fx = s.x + s.w / 2 + Math.sin(t * 9 + y * 0.32) * 4.4;
        const fh = 24 + Math.sin(t * 12 + y * 0.5) * 5;
        ctx.fillStyle = "#d63c2a";
        ctx.beginPath(); ctx.moveTo(fx - 14, y); ctx.quadraticCurveTo(fx - 4, y - fh * 0.6, fx, y - fh); ctx.quadraticCurveTo(fx + 5, y - fh * 0.55, fx + 14, y); ctx.quadraticCurveTo(fx, y + 5, fx - 14, y); ctx.fill();
        ctx.fillStyle = "#ff8a3d";
        ctx.beginPath(); ctx.moveTo(fx - 9, y); ctx.quadraticCurveTo(fx, y - fh * 0.72, fx + 9, y); ctx.quadraticCurveTo(fx, y + 4, fx - 9, y); ctx.fill();
        ctx.fillStyle = "#ffd54d";
        ctx.beginPath(); ctx.moveTo(fx - 4.4, y); ctx.quadraticCurveTo(fx, y - fh * 0.42, fx + 4.4, y); ctx.fill();
      }
      for (let i = 0; i < 3; i++) { // brasas a subir (determinísticas)
        const seed = s.x + i * 61.7;
        const ey = s.y + s.h - mod(rnd(seed) * s.h + t * (26 + rnd(seed + 1) * 20), s.h + 30);
        ctx.fillStyle = "rgba(255,170,80,.9)";
        ctx.beginPath(); ctx.arc(s.x + 8 + rnd(seed + 2) * (s.w - 16) + Math.sin(t * 3 + seed) * 3, ey, 2, 0, 7); ctx.fill();
      }
      return;
    }
    if (s.type === "gelo") { // parede de gelo com facetas e brilho
      const grd = ctx.createLinearGradient(s.x, s.y, s.x + s.w, s.y + s.h);
      grd.addColorStop(0, "#e6f7ff"); grd.addColorStop(0.5, "#a8dcf7"); grd.addColorStop(1, "#7fc4e8");
      ctx.fillStyle = grd; roundRect(s.x, s.y, s.w, s.h, 7); ctx.fill();
      ctx.strokeStyle = "#5aa7d4"; ctx.lineWidth = 2.4; ctx.stroke();
      ctx.strokeStyle = "rgba(255,255,255,.75)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(s.x + 7, s.y + 14); ctx.lineTo(s.x + 17, s.y + 52); ctx.lineTo(s.x + 10, s.y + 96); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(s.x + s.w - 8, s.y + 30); ctx.lineTo(s.x + s.w - 16, s.y + 74); ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,.85)"; // estalactites no topo
      for (let x = s.x + 4; x < s.x + s.w - 2; x += 10) { ctx.beginPath(); ctx.moveTo(x, s.y + 2); ctx.lineTo(x + 4, s.y + 12 + rnd(x) * 7); ctx.lineTo(x + 8, s.y + 2); ctx.fill(); }
      const tw = Math.abs(Math.sin(t * 2.2 + s.x));
      if (tw > 0.72) { ctx.fillStyle = "rgba(255,255,255,.95)"; starGlyph(s.x + s.w / 2, s.y + s.h * 0.4, 5.4, t); ctx.fill(); }
      return;
    }
    if (s.type === "rachado") { // pedra rachada bem legível
      ctx.fillStyle = "#a8adb3"; roundRect(s.x, s.y, s.w, s.h, 5); ctx.fill();
      ctx.strokeStyle = "#6e747c"; ctx.lineWidth = 2.4; ctx.stroke();
      ctx.strokeStyle = "rgba(0,0,0,.16)"; ctx.lineWidth = 2; // juntas de blocos
      for (let y = s.y + 34; y < s.y + s.h; y += 34) { ctx.beginPath(); ctx.moveTo(s.x + 3, y); ctx.lineTo(s.x + s.w - 3, y); ctx.stroke(); }
      ctx.strokeStyle = "#3d434b"; ctx.lineWidth = 3; ctx.lineCap = "round"; // rachas grossas
      ctx.beginPath();
      ctx.moveTo(s.x + 8, s.y + 6); ctx.lineTo(s.x + 22, s.y + 44); ctx.lineTo(s.x + 12, s.y + 82); ctx.lineTo(s.x + 26, s.y + 118); ctx.lineTo(s.x + 18, s.y + s.h - 8);
      ctx.moveTo(s.x + 22, s.y + 44); ctx.lineTo(s.x + 34, s.y + 62);
      ctx.moveTo(s.x + 12, s.y + 82); ctx.lineTo(s.x + 4, s.y + 104);
      ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,.5)"; ctx.fillRect(s.x + 4, s.y + 4, s.w - 8, 3);
      return;
    }
    if (s.type === "vinha") { // plataforma de folhas criada pelo Broto
      const fade = Math.min(1, (s.ttl || 5) / 1.2);
      ctx.globalAlpha = fade;
      ctx.fillStyle = "#3f9e4d"; roundRect(s.x, s.y + 4, s.w, s.h, 8); ctx.fill();
      for (let x = s.x + 7; x < s.x + s.w; x += 15) { // folhas no topo
        ctx.fillStyle = (Math.floor(x / 15) % 2) ? "#57b34c" : "#43a047";
        ctx.beginPath(); ctx.ellipse(x, s.y + 4 + Math.sin(t * 3 + x * 0.2) * 1.4, 8.4, 5, 0.2, 0, 7); ctx.fill();
      }
      ctx.strokeStyle = "#2f7d3c"; ctx.lineWidth = 2.4; ctx.lineCap = "round"; // vinhas penduradas
      for (let x = s.x + 12; x < s.x + s.w - 4; x += 26) {
        const sway = Math.sin(t * 2.6 + x * 0.3) * 3;
        ctx.beginPath(); ctx.moveTo(x, s.y + s.h); ctx.quadraticCurveTo(x + sway, s.y + s.h + 12, x + sway * 1.4, s.y + s.h + 22); ctx.stroke();
        ctx.fillStyle = "#57b34c"; ctx.beginPath(); ctx.ellipse(x + sway * 1.4, s.y + s.h + 23, 4.6, 3, 0.5, 0, 7); ctx.fill();
      }
      ctx.globalAlpha = 1;
      return;
    }
    // plataformas sólidas: sombra suave + corpo com textura + topo de relva
    const floating = s.h < 60;
    ctx.fillStyle = "rgba(20,20,40,.20)";
    roundRect(s.x + 4, s.y + (floating ? 9 : 5), s.w, s.h, 9); ctx.fill();
    ctx.save();
    roundRect(s.x, s.y, s.w, s.h, floating ? 9 : 7); ctx.clip();
    ctx.fillStyle = dirtPattern(tema, th);
    ctx.fillRect(s.x, s.y, s.w, s.h);
    // escurece para baixo (profundidade; gradiente em cache por geometria)
    ctx.fillStyle = cached(`shade_${s.y}_${s.h}`, () => {
      const g = ctx.createLinearGradient(0, s.y, 0, s.y + s.h);
      g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,.28)");
      return g;
    });
    ctx.fillRect(s.x, s.y, s.w, s.h);
    ctx.restore();
    // topo de relva com lâminas acima da plataforma (clip próprio, padrão alinhado)
    ctx.save();
    roundRect(s.x, s.y - 6, s.w, 24, 8); ctx.clip();
    ctx.translate(0, s.y - 6);
    ctx.fillStyle = grassPattern(tema, th);
    ctx.fillRect(s.x, 0, s.w, 24);
    ctx.restore();
    ctx.strokeStyle = "rgba(0,0,0,.22)"; ctx.lineWidth = 2;
    roundRect(s.x, s.y, s.w, s.h, floating ? 9 : 7); ctx.stroke();
    if (floating) { // parafusos nos cantos dos blocos flutuantes
      ctx.fillStyle = "rgba(0,0,0,.3)";
      for (const [bx, by] of [[s.x + 8, s.y + s.h - 8], [s.x + s.w - 8, s.y + s.h - 8]]) {
        ctx.beginPath(); ctx.arc(bx, by, 2.6, 0, 7); ctx.fill();
      }
    }
  }

  function drawPlayer(t) {
    const p = G.player;
    if (!p) return;
    if (p.invuln > 0 && Math.floor(t * 14) % 2 === 0) ctx.globalAlpha = 0.4;
    const cx = p.x + p.w / 2, cy = p.y + p.h / 2;
    const cores = { fogo: ["#ffb03d", "#e2543e"], agua: ["#9fd4ff", "#3a7de2"], planta: ["#c2f0b8", "#43a047"], grande: ["#ffe082", "#f5a301"] };
    const [c1, c2] = cores[p.form] || ["#ffe082", "#f57c00"];
    const sq = p.squash || 0;
    const lean = Math.max(-0.12, Math.min(0.12, p.vx * 0.00026));
    const R = p.w * 0.52;
    // sombra no chão (ajuda a pousar)
    ctx.fillStyle = "rgba(20,20,40,.22)";
    ctx.beginPath(); ctx.ellipse(cx, p.y + p.h + 3, R * 0.85, 4.6, 0, 0, 7); ctx.fill();
    ctx.save();
    ctx.translate(cx, p.y + p.h);
    ctx.rotate(lean);
    ctx.scale(1 + sq * 0.7, 1 - sq);
    ctx.translate(-cx, -(p.y + p.h));
    // pés com sapatinhos (ritmo ligado à velocidade real)
    const running = p.onGround && Math.abs(p.vx) > 10;
    const step = running ? Math.sin(p.runT) * 8 : 0;
    const lift = running ? Math.abs(Math.cos(p.runT)) * 3.4 : 0;
    for (const [fx, fy] of [[cx - 8 + step, p.y + p.h - 3 - lift], [cx + 8 - step, p.y + p.h - 3 - (running ? Math.abs(Math.sin(p.runT)) * 3.4 : 0)]]) {
      ctx.fillStyle = "#e2543e";
      ctx.beginPath(); ctx.ellipse(fx, fy, 7.6, 4.4, 0, 0, 7); ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.beginPath(); ctx.ellipse(fx + p.face * 2.4, fy + 2.4, 6.4, 1.8, 0, 0, 7); ctx.fill();
    }
    // corpo redondo com gradiente quente (cache por forma/tamanho)
    const bodyGrad = cached("body_" + (p.form || "base") + "_" + p.w, () => {
      const g = ctx.createRadialGradient(-6, -9, 4, 0, 0, p.w * 0.78);
      g.addColorStop(0, "#fff7d6"); g.addColorStop(0.35, c1); g.addColorStop(1, c2);
      return g;
    });
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = bodyGrad;
    ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "rgba(120,50,10,.35)"; ctx.lineWidth = 2; ctx.stroke();
    // barriga clara
    ctx.fillStyle = "rgba(255,255,255,.38)";
    ctx.beginPath(); ctx.ellipse(0, R * 0.42, R * 0.52, R * 0.34, 0, 0, 7); ctx.fill();
    // brilho especular
    ctx.fillStyle = "rgba(255,255,255,.65)";
    ctx.beginPath(); ctx.ellipse(-R * 0.36, -R * 0.44, R * 0.2, R * 0.12, -0.6, 0, 7); ctx.fill();
    ctx.restore();
    // topo conforme a forma — chama em 3 camadas / folha / gota / coroa
    const fl = Math.sin(t * (13 + Math.abs(p.vx) * 0.05)) * 3.2 - p.vx * 0.014;
    const topY = cy - R;
    if (p.form === "planta") {
      ctx.strokeStyle = "#2f7d3c"; ctx.lineWidth = 3; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(cx, topY + 4); ctx.quadraticCurveTo(cx + fl * 0.4, topY - 6, cx + fl * 0.5, topY - 10); ctx.stroke();
      ctx.fillStyle = "#43a047";
      ctx.beginPath(); ctx.ellipse(cx - 7 + fl * 0.4, topY - 8, 8.6, 4.4, -0.55, 0, 7); ctx.fill();
      ctx.fillStyle = "#57b34c";
      ctx.beginPath(); ctx.ellipse(cx + 7 + fl * 0.4, topY - 11, 8.6, 4.4, 0.55, 0, 7); ctx.fill();
    } else if (p.form === "agua") {
      ctx.fillStyle = "#3a7de2";
      ctx.beginPath(); ctx.moveTo(cx + fl * 0.4, topY - 15); ctx.quadraticCurveTo(cx + 8, topY - 2, cx, topY + 3); ctx.quadraticCurveTo(cx - 8, topY - 2, cx + fl * 0.4, topY - 15); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.6)";
      ctx.beginPath(); ctx.ellipse(cx - 2.4, topY - 5, 2.2, 3.4, 0.3, 0, 7); ctx.fill();
      ctx.strokeStyle = "rgba(140,200,255,.8)"; ctx.lineWidth = 2; // bolhinhas a orbitar
      for (let i = 0; i < 3; i++) {
        const a = t * 3.4 + (i * Math.PI * 2) / 3;
        ctx.beginPath(); ctx.arc(cx + Math.cos(a) * (R + 6), cy + Math.sin(a) * (R * 0.7), 2.6, 0, 7); ctx.stroke();
      }
    } else {
      const fh = p.form === "fogo" ? 30 : p.form === "grande" ? 22 : 19;
      const layers = [["#d63c2a", 1], ["#ff8a3d", 0.68], ["#ffd54d", 0.4]];
      for (const [cor, k] of layers) {
        ctx.fillStyle = cor;
        ctx.beginPath();
        ctx.moveTo(cx - 9 * k - 2, topY + 6);
        ctx.quadraticCurveTo(cx + fl * k - 3 * k, topY - fh * k * 0.62, cx + fl * k, topY - fh * k);
        ctx.quadraticCurveTo(cx + fl * k + 4 * k, topY - fh * k * 0.55, cx + 9 * k + 2, topY + 6);
        ctx.quadraticCurveTo(cx, topY + 1, cx - 9 * k - 2, topY + 6);
        ctx.fill();
      }
      if (p.form === "grande") { // coroazinha da evolução
        ctx.fillStyle = "#ffd54d"; ctx.strokeStyle = "#c98a00"; ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(cx - 11, topY + 2); ctx.lineTo(cx - 11, topY - 7); ctx.lineTo(cx - 5.5, topY - 2); ctx.lineTo(cx, topY - 10); ctx.lineTo(cx + 5.5, topY - 2); ctx.lineTo(cx + 11, topY - 7); ctx.lineTo(cx + 11, topY + 2);
        ctx.closePath(); ctx.fill(); ctx.stroke();
      }
    }
    // bochechas
    ctx.fillStyle = "rgba(255,110,120,.5)";
    ctx.beginPath(); ctx.ellipse(cx - R * 0.58, cy + R * 0.14, 4.6, 3, 0, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.ellipse(cx + R * 0.58, cy + R * 0.14, 4.6, 3, 0, 0, 7); ctx.fill();
    // olhos que olham na direção do movimento
    const lookX = Math.max(-2.4, Math.min(2.4, p.vx * 0.006)) + p.face * 1.2;
    const lookY = Math.max(-1.8, Math.min(2.2, p.vy * 0.0022));
    const blink = Math.sin(t * 0.9 + 2) > 0.985;
    ctx.fillStyle = "#fff";
    ctx.beginPath(); ctx.ellipse(cx - 6.4 + p.face * 2.4, cy - 3.4, 5.2, blink ? 0.8 : 5.6, 0, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.ellipse(cx + 7.4 + p.face * 2.4, cy - 3.4, 5.2, blink ? 0.8 : 5.6, 0, 0, 7); ctx.fill();
    if (!blink) {
      ctx.fillStyle = "#26221f";
      ctx.beginPath(); ctx.arc(cx - 6.4 + p.face * 2.4 + lookX, cy - 3.2 + lookY, 2.6, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(cx + 7.4 + p.face * 2.4 + lookX, cy - 3.2 + lookY, 2.6, 0, 7); ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.beginPath(); ctx.arc(cx - 7.2 + p.face * 2.4 + lookX, cy - 4.4 + lookY, 1, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(cx + 6.6 + p.face * 2.4 + lookX, cy - 4.4 + lookY, 1, 0, 7); ctx.fill();
    }
    // boca: sorriso, ou «o» a cair depressa
    ctx.strokeStyle = "#7a3b12"; ctx.lineWidth = 2; ctx.lineCap = "round";
    if (!p.onGround && p.vy > 520) {
      ctx.fillStyle = "#7a3b12";
      ctx.beginPath(); ctx.ellipse(cx + p.face * 2.4, cy + R * 0.3, 2.8, 3.6, 0, 0, 7); ctx.fill();
    } else {
      ctx.beginPath(); ctx.arc(cx + p.face * 2.4, cy + R * 0.16, 5.2, 0.2 * Math.PI, 0.8 * Math.PI); ctx.stroke();
    }
    // escudo: bolha dourada com brilho
    if (p.shield) {
      drawGlow(cx, cy, R * 1.5, "rgba(255,210,90,.5)", 0.8);
      ctx.strokeStyle = "rgba(245,179,1,.95)"; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(cx, cy, R * 1.22, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = "rgba(255,255,255,.85)"; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.arc(cx, cy, R * 1.22, -2.5, -1.7); ctx.stroke();
      ctx.fillStyle = "#ffd54d";
      starGlyph(cx + Math.cos(t * 3) * R * 1.22, cy + Math.sin(t * 3) * R * 1.22, 4.4, t * 2); ctx.fill();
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

  function confetti() { // confete DOM no ecrã de fim de fase
    const box = $("#confete");
    if (!box) return;
    box.innerHTML = "";
    const cores = ["#e2543e", "#f5b301", "#3e9be2", "#4caf50", "#9b59d0", "#ff8a3d"];
    for (let i = 0; i < 42; i++) {
      const s = document.createElement("span");
      s.className = "confete-papel";
      s.style.left = Math.random() * 100 + "%";
      s.style.background = cores[i % cores.length];
      s.style.animationDelay = (Math.random() * 0.5).toFixed(2) + "s";
      s.style.animationDuration = (1.7 + Math.random() * 1.3).toFixed(2) + "s";
      if (i % 3 === 0) s.style.borderRadius = "50%";
      box.appendChild(s);
    }
    setTimeout(() => { box.innerHTML = ""; }, 3600);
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
      btn.classList.add("tema-" + L.tema);
      btn.innerHTML = `<span class="fase-info"><span class="fase-mini" aria-hidden="true"></span><strong>${i + 1}. ${L.nome}</strong></span><span class="fase-estrelas">${locked ? "🔒 Vença a fase anterior" : "★".repeat(st) + "☆".repeat(3 - st)}</span>`;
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
