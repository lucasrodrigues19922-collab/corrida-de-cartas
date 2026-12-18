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
  WORLD_TOP: -60,      // acima disto (p.y + p.h < WORLD_TOP) = caiu para cima (Fase 7)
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

// ---------------- Mecânicas do Mundo 2 (constantes puras, testáveis) ----------------
// A física base (PHYS) não muda: gelo/molas/correntes são superfícies e objetos.
const MECH = {
  ICE_ACCEL: 1000,   // arranque sobre gelo (mais mole)
  ICE_DECEL: 340,    // travagem sobre gelo: desliza antes de parar
  ICE_TURN: 1.25,    // viragem mais larga no gelo
  SPRING_V: 1220,    // velocidade vertical da mola (spring)
  MOVER_MAX_SPEED: 160, // velocidade máxima segura das plataformas móveis
};
function iceStopDistance() { return (PHYS.SPEED * PHYS.SPEED) / (2 * MECH.ICE_DECEL); }
function springHeight() { return (MECH.SPRING_V * MECH.SPRING_V) / (2 * PHYS.GRAV); }
function pingpong(u) { u = ((u % 1) + 1) % 1; return u < 0.5 ? u * 2 : 2 - u * 2; }
function moverRectAt(m, s) { return { x: m.x + (m.dx || 0) * s, y: m.y + (m.dy || 0) * s, w: m.w, type: m.type }; }
function moverSpeed(m) { return Math.hypot(m.dx || 0, m.dy || 0) / ((m.period || 3) / 2); }
// Resultado puro de tocar num perigo (lava/água): escudo > anéis > coração.
function hazardOutcome(rings, shield) {
  if (shield) return { rings, shield: false, heartsDelta: 0 };
  if (rings > 0) return { rings: 0, shield: false, heartsDelta: 0 };
  return { rings: 0, shield: false, heartsDelta: -1 };
}
function springCanReach(m, p) { // a mola m alcança a plataforma p?
  const rise = m.y - p.y;
  if (rise < 40 || rise > springHeight() - 15) return false;
  const dist = m.x < p.x ? p.x - m.x : m.x > p.x + p.w ? m.x - (p.x + p.w) : 0;
  return dist <= PHYS.SPEED * airtimeToRise(rise, MECH.SPRING_V) * 0.7;
}

// ---------------- Pacote velocidade: rampas, loops, arranque (puro) ----------------
// Mecânicas genéricas do género de velocidade, desenho original: a física base
// (PHYS) não muda — rampas/loops são peças de pista novas e o excesso de
// velocidade (momentum) tem teto e decai suavemente no plano.
const SONIC = {
  MOMENTUM_MAX: 540,   // teto de velocidade por momentum (rampas/arranque)
  MOMENTUM_DECAY: 300, // decaimento do excesso no plano (px/s por segundo)
  SLOPE_GRAV: 2400,    // gravidade tangencial nas rampas
  LOOP_R: 80,          // raio padrão do loop
  LOOP_MIN: 340,       // velocidade mínima para entrar no loop
  LOOP_GRAV: 300,      // gravidade tangencial no loop (suave, estilo clássico)
  LOOP_FAIL: 55,       // abaixo disto no loop, cai da pista (sem dano)
  CHARGE_TIME: 0.7,    // segundos para carregar o arranque ao máximo
  CHARGE_MIN: 360,     // velocidade do arranque com carga mínima
  CHARGE_MAX: 560,     // velocidade do arranque com carga máxima
  BALL_SPEED: 430,     // acima disto a Faísca enrola-se em bolinha de chama
  LAUNCH_MAX: 300,     // impulso vertical máximo ao pular de uma rampa a subir
};
function rampAngle(r) { return Math.atan2(r.y2 - r.y1, r.x2 - r.x1); }
function rampSurfaceY(r, x) {
  const t = Math.max(0, Math.min(1, (x - r.x1) / (r.x2 - r.x1)));
  return r.y1 + t * (r.y2 - r.y1);
}
// Aceleração horizontal da gravidade sobre a rampa (descer para a direita acelera).
function slopeAccel(r) {
  const len = Math.hypot(r.x2 - r.x1, r.y2 - r.y1);
  return SONIC.SLOPE_GRAV * ((r.y2 - r.y1) / len);
}
// Velocidade ao sair da rampa só por energia (sem input), com teto de momentum.
function slopeExitSpeed(v0, r) {
  const v2 = v0 * v0 + 2 * SONIC.SLOPE_GRAV * (r.y2 - r.y1);
  return v2 <= 0 ? 0 : Math.min(SONIC.MOMENTUM_MAX, Math.sqrt(v2));
}
// Impulso vertical extra ao pular de uma rampa que sobe na direção do movimento.
function launchBoost(vx, r) {
  const dir = vx >= 0 ? 1 : -1;
  const risePerX = dir > 0 ? (r.y1 - r.y2) / (r.x2 - r.x1) : (r.y2 - r.y1) / (r.x2 - r.x1);
  if (risePerX <= 0) return 0;
  return Math.min(SONIC.LAUNCH_MAX, Math.abs(vx) * risePerX * 0.9);
}
function spindashSpeed(charge) { return SONIC.CHARGE_MIN + (SONIC.CHARGE_MAX - SONIC.CHARGE_MIN) * Math.max(0, Math.min(1, charge)); }
function loopMinEntry(r) {
  r = r || SONIC.LOOP_R;
  return Math.sqrt(4 * SONIC.LOOP_GRAV * r + SONIC.LOOP_FAIL * SONIC.LOOP_FAIL) + 20;
}
// Simulação paramétrica do loop: θ a partir do fundo, velocidade tangencial s
// com gravidade tangencial. Completa se der a volta sem cair abaixo de LOOP_FAIL.
function loopSimulate(v0, r) {
  r = r || SONIC.LOOP_R;
  let ang = Math.PI / 2, s = v0, traveled = 0, minSpeed = v0;
  const dt = 1 / 480;
  for (let i = 0; i < 480 * 6; i++) {
    s += -SONIC.LOOP_GRAV * Math.cos(ang) * dt;
    if (s < SONIC.LOOP_FAIL) return { completed: false, minSpeed, exitSpeed: s };
    ang += -(s / r) * dt;
    traveled += (s / r) * dt;
    minSpeed = Math.min(minSpeed, s);
    if (traveled >= Math.PI * 2) return { completed: true, minSpeed, exitSpeed: s };
  }
  return { completed: false, minSpeed, exitSpeed: s };
}

// ---------------- Chefe final: Golem de Pedra (constantes puras) ----------------
// Luta justa por desenho: ataques telegrafados, brasas com janela de reação
// larga, onda do pisão mais baixa que o pulo e atordoamento para sair.
const BOSS = {
  W: 84, H: 110, HP: 3,
  PATROL_MIN: 150, PATROL_MAX: 726, // limites do x (canto esquerdo) na arena
  SPEED: [55, 75, 95],               // velocidade por fase (hp 3, 2, 1)
  ATTACK_EVERY: [3.4, 2.8, 2.3],     // pausa entre ataques
  EMBERS: [2, 3, 3],                 // brasas por cuspe
  EMBER_GAP: 0.28,                   // espaçamento entre brasas (s)
  EMBER_GRAV: 1400, EMBER_R: 9,
  TELEGRAPH_SPIT: 0.45, TELEGRAPH_STOMP: 0.4,
  STUN: 1.5, INVULN_AFTER: 0.6, BOUNCE: 620,
  JUMP_V: 720, JUMP_GRAV_MULT: 1.15, // pisão
  WAVE_SPEED: 260, WAVE_W: 34, WAVE_H: 26,
  MIN_REACTION: 0.6,
};
// Tempo de voo da brasa: nunca abaixo de 0,78s (janela de reação generosa).
function emberFlightTime(dx) { return Math.max(0.78, Math.min(1.15, Math.abs(dx) / 430)); }
function emberVelocity(x0, y0, x1, y1) { // arco balístico que pousa no alvo
  const T = emberFlightTime(x1 - x0);
  return { vx: (x1 - x0) / T, vy: (y1 - y0 - 0.5 * BOSS.EMBER_GRAV * T * T) / T, T };
}

// ---------------- Fase 2: nado e Serpente do Rio (puro) ----------------
// Nado: gravidade reduzida em zonas de água profunda; pulo repetido = braçada
// para cima; junto à superfície, a braçada vira salto para fora da água.
const SWIM = {
  GRAV_MULT: 0.16,   // gravidade dentro de água
  MAX_SINK: 150,     // velocidade máxima a afundar
  STROKE: 340,       // impulso de cada braçada
  LEAP: 540,         // salto para fora junto à superfície
  SPEED_MULT: 0.78,  // corrida mais lenta a nadar
  SURGE_SPEED: 780,  // velocidade da carta Correnteza
  SURGE_TIME: 0.5,   // duração do impulso da Correnteza
};
function swimLeapHeight() { return (SWIM.LEAP * SWIM.LEAP) / (2 * PHYS.GRAV); }
function swimStrokeRise() { // altura ganha por braçada (sobe com gravidade de água)
  return (SWIM.STROKE * SWIM.STROKE) / (2 * PHYS.GRAV * SWIM.GRAV_MULT);
}
// Um vão entre a e b é atravessável a nado se uma zona de nado o cobre e a
// superfície permite sair para b (salto de saída ou margem ao nível da água).
function swimBridge(level, a, b) {
  for (const z of level.nados || []) {
    const coversGap = z.x <= a.x + a.w + 6 && z.x + z.w >= b.x - 6;
    if (!coversGap) continue;
    const entryOk = Math.abs(z.y - a.y) <= 90 || z.y < a.y; // cai/entra na água a partir de a
    const exitOk = b.y >= z.y - swimLeapHeight() + 12; // b não está alto demais acima da superfície
    if (entryOk && exitOk) return true;
  }
  return false;
}
// Serpente do Rio: emerge em 3 pontos, cospe jatos, baixa a cabeça (pisável).
const SERP = {
  HP: 4, HEAD_W: 64, HEAD_H: 48,
  POINTS: [150, 480, 810],     // x do centro da cabeça em cada emergência
  HIGH_Y: 322,                 // topo da cabeça emergida (cospe)
  LOW_Y: 404,                  // topo da cabeça baixa (pisável do chão)
  SUBMERGE: [1.5, 1.25, 1.05, 0.9],  // pausa submersa por fase (hp 4, 3, 2, 1)
  TELEGRAPH: 0.8,              // bolhas de aviso antes de emergir
  RISE_TIME: 0.45,             // tempo a emergir/baixar
  JETS: [2, 3, 3, 4],          // jatos por emergência
  JET_GAP: [0.5, 0.42, 0.36, 0.32],  // espaçamento entre jatos
  LOW_TIME: 1.7,               // janela de cabeça baixa
  JET_GRAV: 1200, JET_R: 10,
  BOUNCE: 600, INVULN_AFTER: 0.7,
  MIN_REACTION: 0.6,
  FISH_LEAP_H: 150, FISH_CYCLE: 2.1, FISH_SAFE: 1.0, // peixe saltador: ciclo e janela segura
};
function jetFlightTime(dx) { return Math.max(0.68, Math.min(1.2, Math.abs(dx) / 460)); }
function jetVelocity(x0, y0, x1, y1) {
  const T = jetFlightTime(x1 - x0);
  return { vx: (x1 - x0) / T, vy: (y1 - y0 - 0.5 * SERP.JET_GRAV * T * T) / T, T };
}

// ---------------- Fase 3: chamas, lava e Fénix Menor (puro) ----------------
// Crostas de pedra arrefecida sobre lava (temporárias afundam e regeneram),
// plataformas de calor que sobem com jato térmico e descem devagar, cortinas
// de chamas com ciclo telegrafado e a brasa viva que salta em arco.
const FIRE = {
  CRUST_SINK: 1.2,        // segundos em pé até a crosta temporária afundar
  CRUST_REGEN: 2.2,       // segundos até a crosta afundada regenerar
  CRUST_SINK_DEPTH: 30,   // profundidade do afundamento (px)
  CRUST_MIN_W: 90,        // largura mínima segura de uma crosta temporária
  HEAT_RISE: 150,         // velocidade de subida com o jato térmico (px/s)
  HEAT_FALL: 55,          // descida lenta (px/s)
  HEAT_TOP_PAUSE: 0.9,    // pausa no topo (s)
  HEAT_BOT_PAUSE: 0.7,    // pausa em baixo (s)
  HEAT_MAX_SPEED: 160,    // teto de velocidade validado
  CURTAIN_OFF: 1.4,       // janela apagada (atravessável a correr)
  CURTAIN_WARN: 0.5,      // aviso visual antes de acender
  CURTAIN_ON: 1.6,        // jato aceso
  CURTAIN_W: 34,          // espessura do jato vertical
  CURTAIN_MIN_OFF: 1.2,   // janela apagada mínima aceitável
  EMBERLING_HOP_H: 70,    // altura do salto da brasa viva
  EMBERLING_HOP_T: 0.62,  // tempo no ar por salto
  EMBERLING_PAUSE: 0.35,  // pausa entre saltos
  RAIN_TIME: 4,           // duração da carta Chuva
  RAIN_W: 420,            // largura da zona de chuva (segue o jogador)
  RAIN_CRUST_TTL: 5,      // vida da crosta criada pela chuva
};
// Ciclo da cortina: apagada → aviso → acesa (determinístico por tempo).
function curtainPeriod() { return FIRE.CURTAIN_OFF + FIRE.CURTAIN_WARN + FIRE.CURTAIN_ON; }
function curtainPhaseU(c, t) {
  const per = curtainPeriod();
  return (((t + (c.phase || 0) * per) % per) + per) % per;
}
function curtainState(c, t) {
  const u = curtainPhaseU(c, t);
  return u < FIRE.CURTAIN_OFF ? "off" : u < FIRE.CURTAIN_OFF + FIRE.CURTAIN_WARN ? "warn" : "on";
}
function curtainOffLeft(c, t) { // segundos restantes da janela apagada (0 se acesa/aviso)
  const u = curtainPhaseU(c, t);
  return u < FIRE.CURTAIN_OFF ? FIRE.CURTAIN_OFF - u : 0;
}
function curtainRect(c) { // retângulo do jato: vertical sobe da boca; lateral sai da parede
  return c.dir === "lado"
    ? { x: c.x - c.w, y: c.y, w: c.w, h: c.h }
    : { x: c.x - FIRE.CURTAIN_W / 2, y: c.y - c.h, w: FIRE.CURTAIN_W, h: c.h };
}
// Plataforma de calor: sobe depressa, pausa, desce devagar, pausa (ciclo puro).
function heatPeriod(h) {
  return h.rise / FIRE.HEAT_RISE + FIRE.HEAT_TOP_PAUSE + h.rise / FIRE.HEAT_FALL + FIRE.HEAT_BOT_PAUSE;
}
function heatYAt(h, t) { // deslocamento vertical: 0 em baixo, -rise no topo
  const per = heatPeriod(h);
  let u = (((t + (h.phase || 0) * per) % per) + per) % per;
  const up = h.rise / FIRE.HEAT_RISE;
  if (u < up) return -h.rise * (u / up);
  u -= up;
  if (u < FIRE.HEAT_TOP_PAUSE) return -h.rise;
  u -= FIRE.HEAT_TOP_PAUSE;
  const down = h.rise / FIRE.HEAT_FALL;
  if (u < down) return -h.rise * (1 - u / down);
  return 0;
}
function heatRectAt(h, s) { return { x: h.x, y: h.y - h.rise * s, w: h.w, type: h.type }; }
// Tempo para atravessar uma crosta a correr e reagir (tem de caber no afundamento).
function crustCrossTime(c) { return c.w / PHYS.SPEED + 0.35; }
// Salto balístico da brasa viva: pousa à mesma altura, ápice no meio do voo.
function emberlingHop(dx) {
  const T = FIRE.EMBERLING_HOP_T;
  const vy = (4 * FIRE.EMBERLING_HOP_H) / T;
  return { vx: dx / T, vy: -vy, grav: (vy * vy) / (2 * FIRE.EMBERLING_HOP_H), T };
}
// Fénix Menor: voa em arco, rasante telegrafado, pousa com escudo de chamas
// (Gota/Chuva apaga → corpo pisável), 5 pisadas. Afinação de justiça v16
// (feedback humano em controlos táteis): janelas mais largas, UMA só
// aceleração, brasas com vão seguro sobre as crostas e ferramenta garantida
// a cada pouso — desafio mantido, punições injustas removidas.
const PHX = {
  HP: 5, W: 76, H: 64,
  PERCH_Y: 236,                 // topo do corpo pousada (poleiro a 300)
  FLY_TIME: 2.6,                // arco de voo entre ataques
  TELEGRAPH: 0.9,               // aviso do rasante (sombra + grito visual)
  SWOOP_SPEED: [470, 570],      // por fase (0,1): uma aceleração, teto 570
  SWOOP_TOP: 388,               // topo do corpo no rasante (saltável por cima)
  PERCH_TIME: [3.6, 3.6],       // tempo pousada com escudo (reagir com a carta)
  EXPOSED_TIME: 3.4,            // janela pisável após apagar o escudo
  EMBERS: [0, 2],               // brasas por voo, por fase (salva curta)
  EMBER_GAP: 0.8,
  EMBER_GRAV: 1400, EMBER_R: 9,
  BOUNCE: 620, INVULN_AFTER: 1.0,
  MIN_REACTION: 0.7,
  STOMP_MARGIN: 8,              // margem lateral extra da pisada exposta
  CYCLE_PACK_Y: 262,            // pacote garantido junto ao poleiro (faixas livres)
  CYCLE_PACK_X: [408, 552],
};
function phxPhase(hp) { return hp <= 3 ? 1 : 0; } // acelera só à 2ª pisada (sem 2ª aceleração)
function phxEmberFlightTime(dx) { return Math.max(0.9, Math.min(1.25, Math.abs(dx) / 430)); }
// Vão seguro das brasas: o alvo nunca cai dentro das zonas das crostas —
// ficar sobre uma crosta é sempre seguro durante a chuva de brasas.
function phxEmberTargetX(tx, zones) {
  let x = tx;
  for (const z of zones) {
    if (x > z[0] && x < z[1]) x = (x - z[0] < z[1] - x) ? z[0] : z[1];
  }
  return x;
}
function phxEmberVelocity(x0, y0, x1, y1) {
  const T = phxEmberFlightTime(x1 - x0);
  return { vx: (x1 - x0) / T, vy: (y1 - y0 - 0.5 * PHX.EMBER_GRAV * T * T) / T, T };
}

// ---------------- Fase 4: vento, térmicas, nuvens e Águia (puro) ----------------
// Rajadas telegrafadas (calma → aviso >= 1s → sopro vencível a correr),
// térmicas que sobem o jogador, plataformas de nuvem (as temporárias
// dissipam devagar e regeneram) e a carta Vendaval (dash de ar + planar).
const WIND = {
  GUST_CALM: 2.6,       // calma entre rajadas (s)
  GUST_WARN: 1.1,       // aviso visual antes do sopro (s) — nunca < 1s
  GUST_BLOW: 2.2,       // duração do sopro (s)
  GUST_MAX_FORCE: 200,  // empurrão máximo no ar (px/s); no chão é *0.55
  GUST_GROUND_MULT: 0.55,
  UPDRAFT_LIFT: 300,    // velocidade de subida dentro da térmica (px/s)
  UPDRAFT_ACCEL: 4200,  // agarra a queda (tem de vencer a gravidade de 2400/3360)
  CLOUD_STAND: 2.2,     // segundos em pé até a nuvem temporária dissipar
  CLOUD_REGEN: 2.2,     // segundos até regenerar
  CLOUD_MIN_W: 100,     // largura mínima segura de uma nuvem
  CLOUD_SINK_DEPTH: 26, // afundamento ao dissipar (px)
  GLIDE_TIME: 3.0,      // duração do planar do Vendaval (s)
  GLIDE_DASH_TIME: 0.26,
  GLIDE_DASH_SPEED: 820,
  GLIDE_FALL: 120,      // queda lenta ao planar (segurar o pulo)
  GLIDE_BONUS: 270,     // alcance extra conservador do Vendaval (validação)
};
function gustPeriod() { return WIND.GUST_CALM + WIND.GUST_WARN + WIND.GUST_BLOW; }
function gustPhaseU(g, t) {
  const per = gustPeriod();
  return (((t + (g.phase || 0) * per) % per) + per) % per;
}
function gustStateAt(g, t) { // "calm" | "warn" | "blow"
  const u = gustPhaseU(g, t);
  return u < WIND.GUST_CALM ? "calm" : u < WIND.GUST_CALM + WIND.GUST_WARN ? "warn" : "blow";
}
function gustBlowLeft(g, t) { // segundos restantes do sopro (0 se não sopra)
  const u = gustPhaseU(g, t);
  const start = WIND.GUST_CALM + WIND.GUST_WARN;
  return u >= start ? gustPeriod() - u : 0;
}
function gustPush(g, onGround) { // empurrão (px/s) da rajada; no chão é mais fraco
  return (g.dir || 1) * (g.forca || 150) * (onGround ? WIND.GUST_GROUND_MULT : 1);
}
function updraftVy(vy, dt) { // a térmica leva vy para -UPDRAFT_LIFT sem solavancos
  const target = -WIND.UPDRAFT_LIFT;
  return vy > target ? Math.max(target, vy - WIND.UPDRAFT_ACCEL * dt) : vy;
}
function cloudCrossTime(c) { return c.w / PHYS.SPEED + 0.35; }
function glideRange(rise) { // alcance com Vendaval (dash + planar), conservador
  const r = jumpRange(rise);
  return r < 0 ? -1 : r + WIND.GLIDE_BONUS;
}
// A térmica liga a plataforma a à b? (coluna entre as duas, saída no topo)
function updraftBridge(level, a, b) {
  for (const t of level.termicas || []) {
    if (t.x < b.x + b.w && t.x + t.w > a.x + a.w - 40 &&
        t.y <= b.y + 6 && t.y + t.h >= a.y - 30 &&
        b.x - (t.x + t.w) <= 200 && t.x - (a.x + a.w) <= 160) return true;
  }
  return false;
}
// A coluna de luz liga a plataforma a à b? (entrada na base, saída no topo)
function luzBridge(level, a, b) {
  for (const c of level.colunasLuz || []) {
    if (luzEntryOk(c, a) && luzExitOk(c, b)) return true;
  }
  return false;
}
// Águia da Tempestade: mergulha telegrafada, pousa atrás de um escudo de
// vento (quebra com o dash do Vendaval/Giro) e fica exposta para a pisada.
const EAG = {
  HP: 5, W: 84, H: 62,
  PERCH_Y: 238,                 // topo do corpo pousada (poleiro a 300)
  FLY_TIME: 2.6,
  TELEGRAPH: 1.1,               // aviso do mergulho (grito + sombra) >= 1s
  DIVE_SPEED: [460, 560],       // por fase: uma só aceleração, teto 560
  DIVE_TOP: 390,                // topo do corpo no mergulho (saltável por cima)
  PERCH_TIME: [3.8, 3.8],       // pousada com escudo (tempo de usar a carta)
  EXPOSED_TIME: 3.6,            // janela pisável (>= 3.4s, com anel de tempo)
  FEATHERS: [0, 2],             // penas por voo, por fase
  FEATHER_GAP: 0.85,
  FEATHER_GRAV: 1300, FEATHER_R: 9,
  BOUNCE: 620, INVULN_AFTER: 1.0,
  MIN_REACTION: 1.0,
  STOMP_MARGIN: 10,             // margem lateral extra da pisada exposta
  CYCLE_PACK_Y: 262,            // pacote garantido junto ao poleiro
  CYCLE_PACK_X: [392, 568],
};
function eagPhase(hp) { return hp <= 3 ? 1 : 0; } // acelera só à 2ª pisada
function featherFlightTime(dx) { return Math.max(0.9, Math.min(1.25, Math.abs(dx) / 430)); }
// Vão seguro das penas: o alvo nunca cai sobre as nuvens laterais.
function featherTargetX(tx, zones) {
  let x = tx;
  for (const z of zones) {
    if (x > z[0] && x < z[1]) x = (x - z[0] < z[1] - x) ? z[0] : z[1];
  }
  return x;
}
function featherVelocity(x0, y0, x1, y1) {
  const T = featherFlightTime(x1 - x0);
  return { vx: (x1 - x0) / T, vy: (y1 - y0 - 0.5 * EAG.FEATHER_GRAV * T * T) / T, T };
}

// ---------------- Fase 5: cristais, luz e Guardião (puro) ----------------
// Zonas de escuridão com círculo de luz à volta da Faísca (cristais de luz e
// anéis servem de guias; há sempre chão de segurança), interruptores de
// cristal que alternam plataformas em pares e portas, feixes de luz
// telegrafados desviados por espelhos para cristais-alvo e o eco de cristal
// que se parte em fragmentos ao ser pisado. A carta Lume alarga a luz e
// acende cristais próximos.
const LIGHT = {
  DARK_RADIUS: 150,     // raio de visão nas zonas escuras (px)
  GLOW_TIME: 6,         // duração da carta Lume (s)
  GLOW_RADIUS: 430,     // raio de visão com Lume ativo
  GLOW_RANGE: 230,      // distância a que o Lume acende cristais
  CRYSTAL_RADIUS: 190,  // luz local dos cristais de luz fixos
  GUIDE_GAP: 320,       // distância máxima entre guias luminosos no escuro
  BEAM_OFF: 1.6,        // janela apagada do feixe (atravessável)
  BEAM_WARN: 0.9,       // aviso antes de o feixe acender (>= 0,7s)
  BEAM_ON: 1.8,         // feixe aceso (magoa como cortina de chamas)
  BEAM_W: 18,           // espessura do feixe
  BEAM_MIN_OFF: 1.2,    // janela apagada mínima aceitável
  MIN_REACTION: 0.7,
  SWITCH_CD: 0.8,       // arrefecimento do interruptor (não alterna em rajada)
  ECHO_SPEED: 68,       // patrulha do eco de cristal (px/s, bem abaixo da corrida)
  ECHO_FRAG_TIME: 3,    // vida dos fragmentos do eco (s)
  ECHO_FRAG_SPEED: 38,  // deriva lenta dos fragmentos
  ECHO_SPAWN_TELEGRAPH: 0.8, // materialização do eco sem dano (s)
};
function lightRadius(lumeT) { return lumeT > 0 ? LIGHT.GLOW_RADIUS : LIGHT.DARK_RADIUS; }
function beamPeriod() { return LIGHT.BEAM_OFF + LIGHT.BEAM_WARN + LIGHT.BEAM_ON; }
function beamPhaseU(b, t) {
  const per = beamPeriod();
  return (((t + (b.phase || 0) * per) % per) + per) % per;
}
function beamStateAt(b, t) { // "off" | "warn" | "on"
  const u = beamPhaseU(b, t);
  return u < LIGHT.BEAM_OFF ? "off" : u < LIGHT.BEAM_OFF + LIGHT.BEAM_WARN ? "warn" : "on";
}
function beamOffLeft(b, t) { // segundos restantes da janela apagada
  const u = beamPhaseU(b, t);
  return u < LIGHT.BEAM_OFF ? LIGHT.BEAM_OFF - u : 0;
}
const BEAM_DIRS = { right: [1, 0], left: [-1, 0], down: [0, 1], up: [0, -1] };
function beamReflect(dir, ori) { // espelho "/" ou "\\" desvia o feixe 90°
  const key = dir[0] + "," + dir[1];
  if (ori === "/") return { "1,0": [0, -1], "0,-1": [1, 0], "-1,0": [0, 1], "0,1": [-1, 0] }[key] || dir;
  return { "1,0": [0, 1], "0,1": [1, 0], "-1,0": [0, -1], "0,-1": [-1, 0] }[key] || dir;
}
// Segmentos do feixe: do emissor até ao fim, desviado pelos espelhos.
function beamSegments(level, b) {
  const segs = [];
  let dir = BEAM_DIRS[b.dir] || [1, 0];
  let x = b.x, y = b.y, remaining = b.len || 300;
  const used = new Set();
  for (let bounce = 0; bounce < 4 && remaining > 0; bounce++) {
    let best = null, bestDist = remaining;
    for (const m of level.espelhos || []) {
      if (used.has(m)) continue;
      const dx = m.x - x, dy = m.y - y;
      const along = dx * dir[0] + dy * dir[1];
      const perp = Math.abs(dx * dir[1] - dy * dir[0]);
      if (along > 24 && along < bestDist && perp <= 12) { best = m; bestDist = along; }
    }
    const ex = best ? best.x : x + dir[0] * remaining;
    const ey = best ? best.y : y + dir[1] * remaining;
    segs.push({ x1: x, y1: y, x2: ex, y2: ey });
    if (!best) break;
    used.add(best);
    remaining -= bestDist;
    x = best.x; y = best.y;
    dir = beamReflect(dir, best.ori);
  }
  return segs;
}
function beamSegRect(s) { // retângulo do segmento com a espessura do feixe
  const half = LIGHT.BEAM_W / 2;
  return {
    x: Math.min(s.x1, s.x2) - (s.x1 === s.x2 ? half : 0),
    y: Math.min(s.y1, s.y2) - (s.y1 === s.y2 ? half : 0),
    w: Math.abs(s.x2 - s.x1) + (s.x1 === s.x2 ? LIGHT.BEAM_W : 0),
    h: Math.abs(s.y2 - s.y1) + (s.y1 === s.y2 ? LIGHT.BEAM_W : 0),
  };
}
function beamHitsTarget(level, b, target) { // algum segmento passa pelo cristal-alvo?
  for (const s of beamSegments(level, b)) {
    const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
    const len2 = dx * dx + dy * dy || 1;
    const u = Math.max(0, Math.min(1, ((target.x - s.x1) * dx + (target.y - s.y1) * dy) / len2));
    const px = s.x1 + dx * u, py = s.y1 + dy * u;
    if (Math.hypot(target.x - px, target.y - py) <= 26) return true;
  }
  return false;
}
// Guardião de Cristal: casca fechada; acender os 2 cristais laterais (6s
// cada) abre o núcleo durante 3,6s para a pisada. Feixes telegrafados e
// ecos invocados com materialização segura; uma só aceleração (à 2ª pisada).
const GUARD = {
  HP: 5, W: 100, H: 112,
  BODY_Y: 188,                  // topo do corpo (poleiro central a 300)
  CORE: { x: 451, y: 222, w: 58, h: 48 }, // núcleo pisável quando aberto
  CRYSTALS: [{ x: 180, y: 286 }, { x: 780, y: 286 }], // cristais laterais
  CRYSTAL_TIME: 6,              // tempo aceso de cada cristal (s)
  OPEN_TIME: 3.6,               // janela do núcleo aberto (>= 3,4s)
  BEAM_WARN: 1.0,               // telegrafia dos feixes (>= 0,9s)
  BEAM_ON: 1.5,
  BEAM_OFF: [1.8, 1.25],        // pausa entre feixes por fase (uma aceleração)
  SUMMON_EVERY: [5.2, 4.4],     // invocação de ecos por fase
  MAX_ECHOES: [1, 2],           // teto de ecos ativos por fase
  BOUNCE: 620, INVULN_AFTER: 1.0,
  MIN_REACTION: 1.0,
  STOMP_MARGIN: 10,             // margem lateral extra da pisada no núcleo
  CYCLE_PACK_Y: 262,            // pacote de Lume garantido junto ao núcleo
  CYCLE_PACK_X: [360, 600],
};
function guardPhase(hp) { return hp <= 3 ? 1 : 0; } // acelera só à 2ª pisada
function guardBeamSegments(kind) { // feixes da arena: horizontais baixos ou verticais laterais
  return kind === "v"
    ? [{ x1: 300, y1: 120, x2: 300, y2: 460 }, { x1: 660, y1: 120, x2: 660, y2: 460 }]
    : [{ x1: 120, y1: 430, x2: 430, y2: 430 }, { x1: 530, y1: 430, x2: 840, y2: 430 }];
}

// ---------------- Fase 6: raízes, estações e Árvore Anciã (puro) ----------------
// Vinhas que crescem (sobem como elevador orgânico ou estendem-se como ponte),
// totens de estação que ciclam primavera→verão→outono→inverno e trocam as
// plataformas de estação, e a semente saltadora. A carta Florescer faz as
// vinhas próximas crescerem já e cria uma ponte de vinha temporária.
const NATURE = {
  SEASONS: ["primavera", "verao", "outono", "inverno"],
  VINE_DORMANT: 1.2,      // vinha recolhida (sólida na base, contorno do destino)
  VINE_WARN: 1.0,         // aviso de crescimento (>= 1s)
  VINE_GROW: 1.8,         // crescimento até ao topo/extensão total
  VINE_HOLD: 2.2,         // vinha crescida (tempo de sair)
  VINE_RETRACT_WARN: 1.0, // aviso de recolhimento (folhas murcham) — piso de telegrafia da casa (>= 0,9s)
  VINE_RETRACT: 2.0,      // recolhimento lento (dá tempo de voltar)
  VINE_MAX_SPEED: 140,    // teto de velocidade de crescimento/recolhimento
  VINE_MIN_W: 120,        // largura mínima segura de uma vinha
  VINE_STUB_MIN: 40,      // toco sempre sólido das vinhas que estendem
  TOTEM_CD: 0.8,          // arrefecimento do totem de estação
  BLOOM_TIME: 5,          // duração do efeito da carta Florescer (s)
  BLOOM_RANGE: 270,       // distância a que Florescer acorda vinhas/totens/botões
  BLOOM_BRIDGE_W: 170,    // ponte de vinha temporária da carta
  BLOOM_BRIDGE_TTL: 6,    // vida da ponte de vinha
  SEED_HOP_H: 64,         // altura do salto da semente
  SEED_HOP_T: 0.6,        // tempo no ar por salto
  SEED_PAUSE: 0.4,        // pausa entre saltos
  MIN_REACTION: 1.0,
};
function vinePeriod() {
  return NATURE.VINE_DORMANT + NATURE.VINE_WARN + NATURE.VINE_GROW + NATURE.VINE_HOLD + NATURE.VINE_RETRACT_WARN + NATURE.VINE_RETRACT;
}
function vineCycleU(v, t) {
  const per = vinePeriod();
  return (((t + (v.phase || 0) * per) % per) + per) % per;
}
function vineStateAt(v, t) { // "dormant" | "warn" | "grow" | "hold" | "retractWarn" | "retract"
  const u = vineCycleU(v, t);
  const a = NATURE.VINE_DORMANT, b = a + NATURE.VINE_WARN, c = b + NATURE.VINE_GROW, d = c + NATURE.VINE_HOLD, e = d + NATURE.VINE_RETRACT_WARN;
  return u < a ? "dormant" : u < b ? "warn" : u < c ? "grow" : u < d ? "hold" : u < e ? "retractWarn" : "retract";
}
function vineHoldStart() { return NATURE.VINE_DORMANT + NATURE.VINE_WARN + NATURE.VINE_GROW; }
function vineGrow01(v, t) { // 0 recolhida → 1 crescida
  const u = vineCycleU(v, t);
  const a = NATURE.VINE_DORMANT + NATURE.VINE_WARN, b = a + NATURE.VINE_GROW;
  const d = b + NATURE.VINE_HOLD + NATURE.VINE_RETRACT_WARN;
  if (u < a) return 0;
  if (u < b) return (u - a) / NATURE.VINE_GROW;
  if (u < d) return 1;
  return Math.max(0, 1 - (u - d) / NATURE.VINE_RETRACT);
}
function vineRectAt(v, s) { // retângulo da vinha com crescimento s (0..1)
  const g = Math.max(0, Math.min(1, s));
  if (v.mode === "out") return { x: v.x, y: v.y, w: (v.stubW || 48) + (v.w - (v.stubW || 48)) * g, type: v.type };
  return { x: v.x, y: (v.baseY != null ? v.baseY : v.y) - ((v.baseY != null ? v.baseY : v.y) - v.y) * g, w: v.w, type: v.type };
}
function vineSpeed(v) { // maior velocidade do ciclo (crescer ou recolher)
  const dist = v.mode === "out" ? v.w - (v.stubW || 48) : (v.baseY != null ? v.baseY : v.y) - v.y;
  return Math.max(dist / NATURE.VINE_GROW, dist / NATURE.VINE_RETRACT);
}
function vineCrossTime(v) { return (v.mode === "out" ? v.w : v.w) / PHYS.SPEED + 0.35; }
function nextSeason(s) { // ciclo das estações (sempre para a frente)
  const i = NATURE.SEASONS.indexOf(s);
  return NATURE.SEASONS[(i + 1 + NATURE.SEASONS.length) % NATURE.SEASONS.length];
}
// Salto balístico da semente: pousa à mesma altura, ápice no meio do voo.
function seedHop(dx) {
  const T = NATURE.SEED_HOP_T;
  const vy = (4 * NATURE.SEED_HOP_H) / T;
  return { vx: dx / T, vy: -vy, grav: (vy * vy) / (2 * NATURE.SEED_HOP_H), T };
}
// Árvore Anciã: tronco fechado; acender os 2 botões laterais (6s cada) abre o
// coração florido durante 3,6s para a pisada. As estações ciclam na luta
// (primavera = respiro; verão = ondas de pólen; outono = raízes; inverno =
// ondas lentas) com telegrafia >= 1s e uma só aceleração (à 2ª pisada).
const TREE = {
  HP: 5, W: 100, H: 112,
  BODY_Y: 188,                  // topo do tronco (copa central a 300)
  CORE: { x: 451, y: 222, w: 58, h: 48 }, // coração florido pisável quando aberto
  BUDS: [{ x: 180, y: 286 }, { x: 780, y: 286 }], // botões laterais
  BUD_TIME: 6,                  // tempo florido de cada botão (s)
  OPEN_TIME: 3.6,               // janela do coração aberto (>= 3,4s)
  ROOT_WARN: 1.0,               // telegrafia das raízes (>= 1s)
  ROOT_ON: 0.9,                 // raízes erguidas
  ROOT_H: 34,                   // altura das raízes (saltável)
  ROOT_SLOTS: [150, 300, 480, 660, 810], // pontos de erupção no chão
  ROOT_MAX: [2, 2],             // raízes por erupção, por fase
  PUFF_WARN: 1.0,               // telegrafia da onda de pólen (>= 1s)
  PUFF_SPEED: [240, 270],       // velocidade da onda por fase (vencível a correr)
  PUFF_W: 36, PUFF_H: 30,       // onda baixa e saltável
  SEASON_TIME: [6.5, 5.5],      // duração de cada estação por fase (uma aceleração)
  ATTACK_EVERY: [3.4, 2.7],     // pausa entre ataques por fase
  BOUNCE: 620, INVULN_AFTER: 1.0,
  MIN_REACTION: 1.0,
  STOMP_MARGIN: 10,             // margem lateral extra da pisada no coração
  CYCLE_PACK_Y: 262,            // pacote de Florescer garantido junto ao coração
  CYCLE_PACK_X: [360, 600],
};
function treePhase(hp) { return hp <= 3 ? 1 : 0; } // acelera só à 2ª pisada
function treeSeasonAttack(season) { // ataque de cada estação (primavera = respiro)
  return season === "verao" ? "pollen" : season === "outono" ? "roots" : season === "inverno" ? "pollen" : null;
}

// Leviatã Lunar (chefe da Fase 7): emerge das bacias de água (gravidade
// normal) ou desce do teto (invertida), cospe jatos de maré com balística
// espelhada e baixa a cabeça para a pisada dos dois lados. A cada 2 pisadas
// inverte a gravidade da arena com aviso de 1s. Números de justiça do
// Guardião/Árvore (janela 3,6s, telegrafias >= 0,9s), nunca os da Serpente.
const LEVI = {
  HP: 5, HEAD_W: 72, HEAD_H: 56,
  POINTS: [150, 810],          // colunas de emergência (bacias de água)
  LOW_Y: 396,                  // topo da cabeça baixa, gravidade normal (pisável do chão)
  HIGH_Y: 320,                 // topo da cabeça emergida (cospe)
  LOW_Y_INV: 88,               // topo da cabeça baixa invertida (face inferior a 144)
  HIGH_Y_INV: 164,             // topo da cabeça descida do teto (cospe)
  WATER_Y: 470,                // superfície das bacias da arena
  CEIL_FACE: 80,               // face inferior do teto andável
  FLOOR_Y: 460,                // topo do chão central
  EMERGE_WARN: 0.9,            // telegrafia de emergência (bolhas/sombra) >= 0,9s
  SPIT_WARN: 0.9,              // telegrafia dos jatos (cabeça recua + mira) >= 0,9s
  FLIP_WARN: 1.0,              // aviso de inversão de gravidade >= 1s
  LOW_TIME: 3.6,               // janela de cabeça baixa (>= 3,4s)
  RISE_TIME: 0.5,              // tempo a emergir/descer
  SUBMERGE: [1.6, 1.2],        // pausa submersa por fase (uma aceleração)
  JETS: [2, 3],                // jatos por emergência, por fase
  JET_GAP: [0.55, 0.45],       // espaçamento entre jatos, por fase
  JET_GRAV: 1200, JET_R: 10,
  JET_MIN_T: 1.15,             // tempo de voo mínimo do jato (reação + fuga)
  BOUNCE: 620, INVULN_AFTER: 1.0,
  MIN_REACTION: 1.0,
  STOMP_MARGIN: 10,            // margem lateral extra da pisada na cabeça
  CYCLE_PACK_X: [360, 600],    // pacote de Âncora garantido por ciclo (lado do jogador)
  CYCLE_PACK_Y: 420,           // pacote no chão central
  CYCLE_PACK_Y_INV: 104,       // pacote junto ao teto (gravidade invertida)
  REFUGE_ZONES: [[72, 308], [652, 888]], // colunas de refúgio (chão+teto) que os jatos nunca cobrem
};
function leviPhase(hp) { return hp <= 3 ? 1 : 0; } // acelera só à 2ª pisada
function leviJetFlightTime(dx) { return Math.max(LEVI.JET_MIN_T, Math.min(1.5, Math.abs(dx) / 380)); }
function leviJetVelocity(x0, y0, x1, y1, grav) { // balística espelhada pela gravidade atual
  const T = leviJetFlightTime(x1 - x0), g = LEVI.JET_GRAV * (grav < 0 ? -1 : 1);
  return { vx: (x1 - x0) / T, vy: (y1 - y0 - 0.5 * g * T * T) / T, T };
}
function leviJetTargetX(tx) { // o alvo do jato nunca cai numa coluna de refúgio
  let x = tx;
  for (const [z0, z1] of LEVI.REFUGE_ZONES) {
    if (x > z0 && x < z1) x = (x - z0 < z1 - x) ? z0 : z1;
  }
  return Math.max(20, Math.min(940, x));
}
function leviHeadBox(x, grav, low) { // caixa da cabeça num dos lados da gravidade
  const y = grav < 0 ? (low ? LEVI.LOW_Y_INV : LEVI.HIGH_Y_INV) : (low ? LEVI.LOW_Y : LEVI.HIGH_Y);
  return { x: x - LEVI.HEAD_W / 2, y, w: LEVI.HEAD_W, h: LEVI.HEAD_H };
}


// ---------------- Fase 7: Marés da Lua — fundação gravDir (puro) ----------------
// Gravidade invertida por zonas: p.grav = +1 (normal) ou -1 (invertida).
// Toda a física espelha em torno da «face da superfície»: com grav>0 a
// superfície é o topo da plataforma (pés); com grav<0 é a face inferior
// (cabeça). Caminho rápido: grav===1 é byte-equivalente ao comportamento
// das Fases 1–6. A inversão só ativa em níveis com moon:true.
const MOON = {
  ANCHOR_TIME: 5,        // carta Âncora: gravidade normal garantida (s)
  FLIP_WARN: 1.0,        // aviso de inversão de gravidade do Leviatã (>= 1s)
  EMERGE_WARN: 0.9,      // telegrafia de emergência do Leviatã (>= 0,9s)
  MIN_REACTION: 1.0,
  TRANSITION_MIN: 120,   // largura mínima de plataforma de transição (px)
  CEIL_MIN_Y: 20,        // faixa visível dos tetos andáveis: face inferior em [20, 160], y >= 0
  CEIL_MAX_Y: 160,
  TIDE_PERIOD: 14,       // ciclo completo da maré (s) = baixa+subida+alta+descida
  TIDE_LOW_T: 4,         // maré baixa parada (s)
  TIDE_RISE_T: 3,        // subida da maré (s)
  TIDE_HIGH_T: 4,        // maré alta parada (s)
  TIDE_FALL_T: 3,        // descida da maré (s)
  TIDE_RISE: 3,          // alias de TIDE_RISE_T (nome da fundação)
  TIDE_FALL: 3,          // alias de TIDE_FALL_T
  TIDE_RISE_MAX: 55,     // teto de velocidade de subida vencível (px/s)
  TIDE_MAX_RISE_SPEED: 55, // alias de TIDE_RISE_MAX
  TIDE_MIN_DEPTH: 50,    // profundidade mínima para a maré ser nadável (px)
  WADE_MAX: 50,          // profundidade máxima a vau (de pé no fundo, sem nadar)
  TIDE_DANGER_DEPTH: 100, // profundidade a partir da qual é preciso refúgio (px)
  SWIM_EXIT_GAP: 120,    // vão máximo conservador da saída a nado (px)
  MEDUSA_W: 44,          // caixa da medusa lunar (px)
  MEDUSA_H: 30,
  MEDUSA_MIN_PERIOD: 2.2, // senoide da medusa: período são (s)
  MEDUSA_MAX_PERIOD: 8,
  MEDUSA_MAX_AMP: 56,    // amplitude vertical máxima (px)
  MEDUSA_MAX_VSPEED: 120, // velocidade vertical máxima (px/s)
  MEDUSA_STOMP_MARGIN: 8, // margem lateral da pisada, estilo chefe (px)
  // Runtime (etapa 4): marés, cristais, medusa e Âncora
  TIDE_CURRENT: 75,      // corrente horizontal da maré a subir/descer (px/s, <= 90)
  SWIM_BUOY: 160,        // impulso de flutuação ao engatar o nado submerso de pé (px/s)
  GRAV_SWITCH_CD: 0.8,   // arrefecimento do cristal de gravidade (padrão F5)
  GRAV_TELEGRAPH: 0.3,   // ciclo de pisca do telégrafo de inversão pendente (s)
  ANCHOR_WARN: 1.0,      // telégrafo da Âncora no último segundo (s)
  MEDUSA_BOX_W: 34,      // caixa de colisão da medusa (o envelope validado é MEDUSA_W)
  MEDUSA_BOX_H: 30,
};
// Zona de gravidade sob o centro do jogador (fronteira nítida no centro).
function gravZoneAt(level, player) {
  if (!level || !player) return null;
  const zones = level._gravZones || level.gravZones || [];
  const cx = player.x + player.w / 2, cy = player.y + player.h / 2;
  for (const z of zones) {
    if (cx >= z.x && cx < z.x + z.w && cy >= z.y && cy < z.y + z.h) return z;
  }
  return null;
}
function zoneSwitched(level, zone) { // cristal de gravidade ligado para esta zona?
  if (!zone) return false;
  if (zone.switched) return true;
  const switches = (level && (level._gravSwitches || level.gravSwitches)) || [];
  for (const sw of switches) {
    if (!(sw.on || sw.active)) continue;
    if (sw.zone === zone) return true;
    if (sw.zoneId != null && zone.id != null && sw.zoneId === zone.id) return true;
    if (sw.group != null && zone.group != null && sw.group === zone.group) return true;
  }
  return false;
}
function zoneSign(level, zone) { // sinal efetivo: base (omissão -1) alternado se o cristal estiver ligado
  const base = zone.sign === 1 || zone.sign === -1 ? zone.sign : -1;
  return zoneSwitched(level, zone) ? -base : base;
}
// Prioridade: Âncora (1) > chefe (gravSign) > nado (1) > zona/cristal > omissão (1).
// Fora de níveis moon devolve sempre 1 (Fases 1–6 intactas).
function resolveGravSign(level, player, state) {
  if (!level || !level.moon) return 1;
  const st = state || {};
  if (st.anchorT > 0) return 1;
  if (st.leviathan && (st.leviathan.gravSign === 1 || st.leviathan.gravSign === -1)) return st.leviathan.gravSign;
  if (player && player.swimming) return 1; // a água tem superfície para cima
  const z = gravZoneAt(level, player);
  if (z) return zoneSign(level, z);
  return 1;
}
// Física espelhada pura (grav=+1 reproduz exatamente os valores atuais).
function gravStepVy(vy, grav, dt) { // gravidade + FALL_MULT na queda + terminal nos dois sentidos
  let v = vy + PHYS.GRAV * (vy * grav > 0 ? PHYS.FALL_MULT : 1) * grav * dt;
  if (v * grav > PHYS.MAX_FALL) v = PHYS.MAX_FALL * grav;
  return v;
}
function jumpVelocity(grav, extra) { return -(PHYS.JUMP + (extra || 0)) * grav; }
function jumpCutVy(vy, grav) { return vy * grav < -PHYS.JUMP_CUT ? -PHYS.JUMP_CUT * grav : vy; }
function glideClampVy(vy, grav) { return vy * grav > WIND.GLIDE_FALL ? WIND.GLIDE_FALL * grav : vy; }
function coyoteStarts(wasGround, onGround, vy, grav) { return wasGround && !onGround && vy * grav >= 0; }
function bounceVy(v, grav) { return -v * grav; } // impulso para longe da superfície
function landingY(s, p, grav) { return grav > 0 ? s.y - p.h : s.y + s.h; } // pousa na face da superfície
function headBumpY(s, p, grav) { return grav > 0 ? s.y + s.h : s.y - p.h; } // impacto de cabeça espelhado
function sideExempt(p, s, grav) { // isenção lateral: apoiado na face da superfície não bloqueia de lado
  return grav > 0 ? p.y + p.h <= s.y + 12 : p.y >= s.y + s.h - 12;
}
function stompHit(p, box, grav, minVy, depth) { // pisada: cair em direção à superfície, penetração < depth
  if (!(p.vy * grav > minVy)) return false;
  const pen = grav > 0 ? (p.y + p.h) - box.y : (box.y + box.h) - p.y;
  return pen < depth;
}
function surfacePlatY(p, h, grav) { // plataforma temporária encostada à face da superfície (Broto/Florescer)
  return grav > 0 ? p.y + p.h + 2 : p.y - 2 - h;
}
function resizedY(p, newH, grav) { // crescer/encolher ancorado na face da superfície
  return grav > 0 ? p.y - (newH - p.h) : p.y;
}
function outOfWorld(p) { return p.y > PHYS.WORLD_H || p.y + p.h < PHYS.WORLD_TOP; }
// Marés (puro): ciclo fechado derivado de MOON — baixa (TIDE_LOW_T) → subida
// (TIDE_RISE_T) → alta (TIDE_HIGH_T) → descida (TIDE_FALL_T). tide.period
// diferente de 14 escala as quatro durações na mesma proporção; tide.phase
// (0..1) desloca o ciclo. Superfície linear na subida/descida: a velocidade
// de subida é exatamente (lowY-highY)/TIDE_RISE_T (validada <= TIDE_RISE_MAX).
function tidePeriodOf(tide) { return tide && Number.isFinite(tide.period) && tide.period > 0 ? tide.period : MOON.TIDE_PERIOD; }
function tideDurations(tide) {
  const per = tidePeriodOf(tide), k = per / MOON.TIDE_PERIOD;
  return { low: MOON.TIDE_LOW_T * k, rise: MOON.TIDE_RISE_T * k, high: MOON.TIDE_HIGH_T * k, fall: MOON.TIDE_FALL_T * k, per };
}
function tideU(tide, t) {
  const per = tidePeriodOf(tide);
  return (((t + (tide.phase || 0) * per) % per) + per) % per;
}
function tideStateAt(tide, t) { // "low" | "rise" | "high" | "fall"
  const d = tideDurations(tide), u = tideU(tide, t);
  return u < d.low ? "low" : u < d.low + d.rise ? "rise" : u < d.low + d.rise + d.high ? "high" : "fall";
}
function tideSurfaceAt(tide, t) { // y da superfície da água no instante t
  const d = tideDurations(tide), u = tideU(tide, t), lo = tide.lowY, hi = tide.highY;
  if (u < d.low) return lo;
  if (u < d.low + d.rise) return lo + (hi - lo) * ((u - d.low) / d.rise);
  if (u < d.low + d.rise + d.high) return hi;
  return hi + (lo - hi) * ((u - d.low - d.rise - d.high) / d.fall);
}
function tideRiseSpeed(tide) { return (tide.lowY - tide.highY) / tideDurations(tide).rise; }
function tideZoneAt(tide, t) { // zona de nado derivada da maré no instante t
  const s = tideSurfaceAt(tide, t);
  return { x: tide.x, y: s, w: tide.w, h: tide.baseY - s };
}
// Medusa lunar (puro): topo a oscilar em senoide em torno de m.y.
function medusaTopAt(m, t) {
  const per = m.period || 3.2;
  return m.y + (m.amp || 0) * Math.sin(2 * Math.PI * (t / per + (m.phase || 0)));
}
function medusaVMax(m) { return 2 * Math.PI * (m.amp || 0) / (m.period || 3.2); }
// Corrente da maré (px/s): só na subida/descida. Direção base = tide.currentDir
// (omissão +1): subida empurra +base, descida empurra -base; baixa/alta = 0.
function tideCurrentAt(tide, t) {
  const st = tideStateAt(tide, t);
  const base = tide.currentDir === -1 ? -1 : 1;
  return st === "rise" ? base * MOON.TIDE_CURRENT : st === "fall" ? -base * MOON.TIDE_CURRENT : 0;
}
// Patrulha paramétrica da medusa: x (canto esquerdo do envelope) em
// [m.x, m.x+alcance] em pingpong com o mesmo período da senoide. Paramétrica:
// não cai nem acumula com inversões de gravidade.
function medusaXAt(m, t) {
  const per = m.period || 3.2;
  return m.x + (m.alcance || 0) * pingpong(t / per + (m.phase || 0));
}
function medusaBoxAt(m, t) { // caixa de colisão 34x30 centrada no envelope validado
  const envW = m.w || MOON.MEDUSA_W, bw = m.boxW || MOON.MEDUSA_BOX_W;
  return { x: medusaXAt(m, t) + (envW - bw) / 2, y: medusaTopAt(m, t), w: bw, h: m.h || MOON.MEDUSA_BOX_H };
}
// Sinal só-zona: ignora cristal/chefe/Âncora (só a base da zona e o nado).
function zoneBaseSign(zone) { return zone.sign === 1 || zone.sign === -1 ? zone.sign : -1; }
function gravZoneOnlySign(level, player) {
  if (!level || !level.moon) return 1;
  if (player && player.swimming) return 1;
  const z = gravZoneAt(level, player);
  return z ? zoneBaseSign(z) : 1;
}
// Regra de inversão adiada (justiça): uma mudança causada por cristal, chefe
// ou expiração da Âncora não se aplica a meio de salto — fica pendente até
// pousar. Cruzar a fronteira de zona (zoneSign mudou) aplica já; forceApply
// (ativação voluntária da Âncora) também aplica já.
function gravApplyDecision(prevZoneSign, zoneSign, targetSign, currentSign, onGround, forceApply) {
  if (targetSign === currentSign) return { sign: currentSign, pending: false };
  if (forceApply || onGround || zoneSign !== prevZoneSign) return { sign: targetSign, pending: false };
  return { sign: currentSign, pending: true };
}
// Caixa generosa do cristal de gravidade em torno de {x,y}: espelhada por
// construção (centrada), alcança-se de pé no chão ou pendurado no teto.
function gravSwitchBox(sw) { return { x: sw.x - 24, y: sw.y - 32, w: 48, h: 64 }; }

// ---------------- Fase 8: forja, tapetes e Colosso de Ferro (puro) ----------------
// Tapetes rolantes empurram quem está em cima (vencíveis a correr); prensas-
// martelo caem em ciclo telegrafado (pisáveis no topo recolhidas); placas-
// forja aquecem em ciclo (fria -> aviso -> quente); carris de íman estelar
// transportam ao longo do segmento (pula-se para sair). Metal fundido
// reutiliza perigos "lava" + crostas da Fase 3. A carta Luar reduz a
// magnitude da gravidade nos dois sentidos (nunca inverte).
const FORGE = {
  BELT_SPEED: 110,       // velocidade do tapete rolante (px/s, vencível a correr)
  BELT_MAX_SPEED: 150,   // teto validado (< SPEED*0.45)
  BELT_MIN_W: 120,       // largura mínima de um tapete (px)
  PRESS_WARN: 1.0,       // telegrafia da prensa: sombra + tremor (>= 0,9s)
  PRESS_DOWN: 0.55,      // descida do martelo (s)
  PRESS_HOLD: 0.5,       // martelo esmagado em baixo (s)
  PRESS_UP: 0.8,         // subida do martelo (s)
  PRESS_REST: 1.1,       // descanso recolhida: topo pisável (s)
  PRESS_W: 120,          // largura do martelo (px)
  PRESS_H: 70,           // altura do martelo (px)
  PRESS_DROP: 150,       // distância de queda do martelo (px)
  PRESS_MIN_SAFE: 90,    // vão seguro mínimo ao lado da zona de impacto (px)
  PLATE_COOL: 2.6,       // placa-forja fria: atravessável (>= 2s)
  PLATE_WARN: 1.1,       // aquecimento telegrafado: brilho crescente (>= 1s)
  PLATE_HOT: 1.6,        // placa quente: magoa ao contacto (s)
  PLATE_MIN_W: 110,      // largura mínima de uma placa-forja (px)
  RAIL_SPEED: 260,       // velocidade do carril de íman (px/s)
  RAIL_MAX_SPEED: 320,   // teto validado
  RAIL_CAPTURE: 26,      // distância de atração ao carril (px)
  RAIL_MIN_LEN: 160,     // comprimento mínimo de um carril (px)
  LUNAR_TIME: 4,         // carta Luar: gravidade lunar (s)
  LUNAR_GRAV: 0.45,      // escala da gravidade sob o Luar (saltos ~2,2x mais altos)
  LUNAR_WARN: 1.0,       // telégrafo do Luar no último segundo (s)
  MIN_REACTION: 0.7,
};
// Tapete rolante: velocidade efetiva (omissão BELT_SPEED, sempre positiva).
function beltSpeedOf(s) { return Number.isFinite(s && s.speed) && s.speed > 0 ? s.speed : FORGE.BELT_SPEED; }
function beltPushOf(s) { return s && s.type === "tapete" ? (s.dir === -1 ? -1 : 1) * beltSpeedOf(s) : 0; } // empurrão com sinal (px/s); só tapetes empurram
// Prensa-martelo: ciclo recolhida(rest) -> aviso(warn) -> desce(down) ->
// esmagada(hold) -> sobe(up). press.phase (0..1) desloca o ciclo.
function pressPeriod() { return FORGE.PRESS_REST + FORGE.PRESS_WARN + FORGE.PRESS_DOWN + FORGE.PRESS_HOLD + FORGE.PRESS_UP; }
function pressU(pr, t) {
  const per = pressPeriod();
  return (((t + (pr.phase || 0) * per) % per) + per) % per;
}
function pressStateAt(pr, t) { // "rest" | "warn" | "down" | "hold" | "up"
  const u = pressU(pr, t);
  if (u < FORGE.PRESS_REST) return "rest";
  if (u < FORGE.PRESS_REST + FORGE.PRESS_WARN) return "warn";
  if (u < FORGE.PRESS_REST + FORGE.PRESS_WARN + FORGE.PRESS_DOWN) return "down";
  if (u < FORGE.PRESS_REST + FORGE.PRESS_WARN + FORGE.PRESS_DOWN + FORGE.PRESS_HOLD) return "hold";
  return "up";
}
// Deslocamento vertical do martelo: 0 recolhido (topo em pr.y), PRESS_DROP esmagado.
function pressDropAt(pr, t) {
  const u = pressU(pr, t);
  const tDown = FORGE.PRESS_REST + FORGE.PRESS_WARN;
  const tHold = tDown + FORGE.PRESS_DOWN;
  const tUp = tHold + FORGE.PRESS_HOLD;
  if (u < tDown) return 0;
  if (u < tHold) return FORGE.PRESS_DROP * ((u - tDown) / FORGE.PRESS_DOWN);
  if (u < tUp) return FORGE.PRESS_DROP;
  return FORGE.PRESS_DROP * (1 - (u - tUp) / FORGE.PRESS_UP);
}
function pressHeadRectAt(pr, t) { return { x: pr.x, y: pr.y + pressDropAt(pr, t), w: pr.w || FORGE.PRESS_W, h: pr.h || FORGE.PRESS_H }; }
function pressRestRect(pr) { return { x: pr.x, y: pr.y, w: pr.w || FORGE.PRESS_W, h: pr.h || FORGE.PRESS_H }; }
// Janela segura por ciclo para atravessar por baixo: o fundo do martelo fica
// acima da cabeça do jogador durante rest+warn e nas frações de down/up em
// que ainda não desceu até à altura da cabeça.
function pressSafeWindow(pr) {
  const floorY = Number.isFinite(pr.floorY) ? pr.floorY : pr.y + FORGE.PRESS_DROP + (pr.h || FORGE.PRESS_H);
  const headLine = floorY - PHYS.PLAYER_H; // fundo do martelo acima disto = passagem livre
  const restBottom = pr.y + (pr.h || FORGE.PRESS_H);
  const frac = Math.max(0, Math.min(1, (headLine - restBottom) / FORGE.PRESS_DROP));
  return FORGE.PRESS_REST + FORGE.PRESS_WARN + FORGE.PRESS_DOWN * frac + FORGE.PRESS_UP * frac;
}
function pressCrossTime(pr) { return ((pr.w || FORGE.PRESS_W) + PHYS.PLAYER_W) / PHYS.SPEED; }
// Placa-forja: ciclo fria(cool) -> aviso(warn) -> quente(hot). As fases
// desfasadas são 0 ou 0,5 (validadas), o que fecha 4 baldes globais.
function platePeriod() { return FORGE.PLATE_COOL + FORGE.PLATE_WARN + FORGE.PLATE_HOT; }
function plateU(pl, t) {
  const per = platePeriod();
  return (((t + (pl.phase || 0) * per) % per) + per) % per;
}
function plateStateAt(pl, t) { // "cool" | "warn" | "hot"
  const u = plateU(pl, t);
  return u < FORGE.PLATE_COOL ? "cool" : u < FORGE.PLATE_COOL + FORGE.PLATE_WARN ? "warn" : "hot";
}
function plateHeat01(pl, t) { // 0 fria -> 1 quente (brilho do aviso + quente)
  const u = plateU(pl, t);
  if (u < FORGE.PLATE_COOL) return 0;
  if (u < FORGE.PLATE_COOL + FORGE.PLATE_WARN) return (u - FORGE.PLATE_COOL) / FORGE.PLATE_WARN;
  return 1;
}
function plateCrossTime(pl) { return (pl.w + PHYS.PLAYER_W) / PHYS.SPEED; }
// Baldes globais do ciclo das placas (fases 0/0,5): 0 = A fria/B aviso,
// 1 = A fria/B quente, 2 = A aviso/B fria, 3 = A quente/B fria.
function plateBucketAt(t) {
  const a = plateStateAt({ phase: 0 }, t), b = plateStateAt({ phase: 0.5 }, t);
  if (a === "hot") return 3;
  if (b === "hot") return 1;
  return a === "warn" ? 2 : 0;
}
function plateHotInBucket(pl, bucket) {
  const half = (pl.phase || 0) >= 0.25 && (pl.phase || 0) < 0.75;
  return half ? bucket === 1 : bucket === 3;
}
// Carril de íman estelar: segmento (x1,y1)->(x2,y2); os pés seguem a linha.
function railLen(r) { return Math.hypot(r.x2 - r.x1, r.y2 - r.y1); }
function railPointAt(r, s) { // s em px ao longo do segmento
  const len = railLen(r) || 1, u = Math.max(0, Math.min(1, s / len));
  return { x: r.x1 + (r.x2 - r.x1) * u, y: r.y1 + (r.y2 - r.y1) * u };
}
function railClosestS(r, px, py) { // parâmetro (px) do ponto mais próximo do segmento
  const dx = r.x2 - r.x1, dy = r.y2 - r.y1, len2 = dx * dx + dy * dy || 1;
  const u = Math.max(0, Math.min(1, ((px - r.x1) * dx + (py - r.y1) * dy) / len2));
  return u * Math.sqrt(len2);
}
function railDistTo(r, px, py) {
  const pt = railPointAt(r, railClosestS(r, px, py));
  return Math.hypot(px - pt.x, py - pt.y);
}
function railSpeedOf(r) { return Number.isFinite(r && r.speed) && r.speed > 0 ? r.speed : FORGE.RAIL_SPEED; }
// Luar: escala da gravidade ativa (1 = normal). A expiração a meio do ar tem
// graça até pousar (grace fica ativo enquanto !onGround).
function lunarScale(lunarT, grace, onGround) {
  return lunarT > 0 || (grace && !onGround) ? FORGE.LUNAR_GRAV : 1;
}
function lunarStepVy(vy, grav, dt) { // gravidade lunar espelhada (magnitude reduzida, sinal intacto)
  const sc = FORGE.LUNAR_GRAV;
  let v = vy + PHYS.GRAV * sc * (vy * grav > 0 ? PHYS.FALL_MULT : 1) * grav * dt;
  const term = PHYS.MAX_FALL * 0.55;
  if (v * grav > term) v = term * grav;
  return v;
}
function lunarJumpHeight() { return maxJumpHeight() / FORGE.LUNAR_GRAV; }
// Colosso de Ferro (puro): arena 960, bigorna central, 2 foles laterais.
const COLOSSUS = {
  HP: 6, BODY_X: 480, FLOOR_Y: 460,
  ANVIL: { x: 415, y: 384, w: 130, h: 76 },     // bigorna central (topo pisável)
  CORE_Y: 296, CORE_W: 64, CORE_H: 54,          // núcleo-estrela aberto (topo, ajoelhado)
  CORE_CLOSED_Y: 262,                           // núcleo fechado (mais alto, blindado)
  BELLOWS: [{ x: 115, y: 392 }, { x: 845, y: 392 }], // foles sobre as prateleiras (y = topo da prateleira)
  BELLOWS_W: 72, BELLOWS_H: 26,
  BELLOWS_TIME: 6,        // janela para pisar os 2 foles (s)
  OPEN_TIME: 3.6,         // núcleo aberto (>= 3,4s)
  FIST_WARN: 1.1,         // telegrafia do punho (>= 0,9s; aviso+descida cobre reação+fuga)
  FIST_DOWN: 0.22, FIST_HOLD: 0.5, FIST_UP: 0.6,
  FIST_W: 110, FIST_H: 170, // caixa do punho (desce até ao chão)
  FIST_ZONES: [[250, 340], [620, 710]], // centros de mira (nunca cobrem bigorna nem prateleiras)
  SPARK_WARN: 0.9,        // telegrafia das faíscas (>= 0,9s)
  SPARK_Y: 70, SPARK_FALL: 430, SPARK_R: 9, SPARKS: 3,
  IDLE: [2.2, 1.7],       // pausa entre ataques por fase (uma aceleração)
  BOUNCE: 620, INVULN_AFTER: 1.0,
  MIN_REACTION: 1.0,
  STOMP_MARGIN: 10,
  CYCLE_PACK_X: [330, 630], CYCLE_PACK_Y: 420,
  REFUGE_ZONES: [[40, 190], [415, 545], [770, 920]], // prateleiras + bigorna (faíscas nunca miram)
};
function colossusPhase(hp) { return hp <= 4 ? 1 : 0; } // acelera só à 2ª pisada
function colossusFistTargetX(tx) { // centro do punho: sempre dentro de uma zona de mira
  const z = tx < 480 ? COLOSSUS.FIST_ZONES[0] : COLOSSUS.FIST_ZONES[1];
  return Math.max(z[0], Math.min(z[1], tx));
}
function colossusSparkTargetX(tx) { // coluna da faísca: nunca sobre um refúgio (margem do raio + folga)
  let x = Math.max(24, Math.min(936, tx));
  for (const [z0, z1] of COLOSSUS.REFUGE_ZONES) {
    if (x > z0 - 12 && x < z1 + 12) x = (x - z0 < z1 - x) ? z0 - 12 : z1 + 12;
  }
  return Math.max(24, Math.min(936, x));
}
function colossusCoreBox(open) {
  const y = open ? COLOSSUS.CORE_Y : COLOSSUS.CORE_CLOSED_Y;
  return { x: COLOSSUS.BODY_X - COLOSSUS.CORE_W / 2, y, w: COLOSSUS.CORE_W, h: COLOSSUS.CORE_H };
}
function colossusBellowsBox(b) { return { x: b.x - COLOSSUS.BELLOWS_W / 2, y: b.y - COLOSSUS.BELLOWS_H, w: COLOSSUS.BELLOWS_W, h: COLOSSUS.BELLOWS_H }; }
function colossusSparkFallTime() { return (COLOSSUS.FLOOR_Y - COLOSSUS.SPARK_Y) / COLOSSUS.SPARK_FALL; }

// ---------------- Fase 9: Espelhos do Véu (puro) ----------------
// Portais do Véu em pares por cor: entrar num sai no par preservando a
// velocidade (arrefecimento 0,4s; seta de saída + prévia fantasma desenhadas
// no portal de entrada). Zonas-espelho: o clone espelhado copia os movimentos
// invertidos na horizontal sobre as plataformas-espelho do lado refletido —
// prime prismas e apanha anéis do lado dele; nunca magoa nem bloqueia, e
// dissolve-se sem penalização ao sair da zona. Plataformas-espelho: sólidas
// para o clone e, com a Estrela Guia ativa, para a Faísca — contorno prateado
// pulsante sempre legível (regra da fase: nada invisível a sério, nunca teste
// de memória; ao expirar a carta, a plataforma sob os pés fica sólida até o
// jogador sair dela). Prismas alternam conjuntos de plataformas-espelho e
// portas de cristal. Sentinela do Véu: pisável só quando o clone a distrai
// (brilho de aviso >= 0,9s). Nenhum portal/clone prende o jogador: o grafo de
// estados prova rota e alcançabilidade reversa (validateVeil).
const VEIL = {
  PORTAL_W: 46, PORTAL_H: 74, PORTAL_CD: 0.4, PORTAL_INSET: 6,
  GUIA_TIME: 6, GUIA_WARN: 1.2,
  CLONE_SPEED: 380, CLONE_REFORM: 0.8,
  PRISM_CD: 0.6,
  SENTINEL_TELE: 0.9, SENTINEL_RANGE: 120, SENTINEL_GRACE: 0.6, SENTINEL_BOB: 12, SENTINEL_W: 34, SENTINEL_H: 40,
  ESPELHO_MIN_W: 90, ESPELHO_H: 16,
  MIN_REACTION: 0.7,
  PORTAL_COLORS: { prata: "#cfd8e8", violeta: "#b06ae0", dourado: "#f2c94c" },
};
function portalPairOf(level, po) { return (level.portais || []).find((q) => q !== po && q.pair === po.pair) || null; }
function portalCenterX(po) { return po.x + VEIL.PORTAL_W / 2; }
function portalExitFeet(po) { return po.y + VEIL.PORTAL_H; } // pés à saída: assenta no topo da plataforma
function portalStandsOn(pl, po) { // o portal assenta nesta plataforma (saída segura)
  return Math.abs(portalExitFeet(po) - pl.y) <= 6 && portalCenterX(po) >= pl.x - 30 && portalCenterX(po) <= pl.x + pl.w + 30;
}
function portalCorrect(level, po) { // o portal «certo» do par: entrar aqui sai mais à frente
  const q = portalPairOf(level, po);
  return !!q && portalCenterX(q) > portalCenterX(po);
}
function portalBridge(level, a, b) { // a rota liga a->b por um par de portais?
  for (const p1 of level.portais || []) {
    if (!portalStandsOn(a, p1)) continue;
    const p2 = portalPairOf(level, p1);
    if (!p2) continue;
    if (portalStandsOn(b, p2)) return true;
    const dy = b.y - portalExitFeet(p2); // sair e cair para b
    if (dy > 0 && portalCenterX(p2) >= b.x - moonFallDrift(dy) && portalCenterX(p2) <= b.x + b.w + moonFallDrift(dy)) return true;
  }
  return false;
}
function zoneAt(level, cx) { return (level.zonasEspelho || []).find((z) => cx >= z.x && cx <= z.x + z.w) || null; }
function cloneMirrorCx(zone, cx) { return 2 * zone.axis - cx; } // centro do clone espelhado
function espelhoGroupActive(pl, groups) { return !!groups && groups[pl.group] === pl.activeWhen; }
// Sólida para o jogador: grupo ativo + (Estrela Guia ou «pegajosa» sob os pés);
// na arena, o lado «real» da troca também é sólido sem carta.
function espelhoSolidForPlayer(pl, groups, guiaOn, swapSide, sticky) {
  if (pl.swapSide) return swapSide === (pl.swapSide === "R" ? 1 : 0) || guiaOn || sticky;
  return espelhoGroupActive(pl, groups) && (guiaOn || sticky);
}
function espelhoSolidForClone(pl, groups) {
  if (pl.swapSide) return true; // a arena não tem clone; por segurança, sólido
  return espelhoGroupActive(pl, groups);
}
function prismBox(pr) { return { x: pr.x - 16, y: pr.y - 40, w: 32, h: 40 }; }
function sentinelDistracted(level, e, cloneCx) { // clone ativo perto do reflexo da sentinela
  if (cloneCx == null) return false;
  const z = zoneAt(level, e.x + VEIL.SENTINEL_W / 2);
  if (!z) return false;
  return Math.abs(cloneCx - cloneMirrorCx(z, e.x + VEIL.SENTINEL_W / 2)) <= VEIL.SENTINEL_RANGE;
}
// O Reflexo (chefe da Fase 9): Faísca espelhada que copia a posição invertida
// e repete saltos/dashes com atraso telegrafado por eco fantasma; atravessar
// um portal desincroniza-o (janela de pisada 3,6s no estrado central). A cada
// 2 pisadas o espelho troca o lado «real» (aviso 1,0s; plataformas seguras
// dos dois lados). Uma só aceleração (hp <= 2): espelha mais rápido e o
// dash-surto vem mais cedo — telegrafias intactas.
const REFLEXO = {
  HP: 5, W: 30, H: 40,
  FLOOR_Y: 460, CENTER_Y: 364, SIDE_Y: 400,
  PORTAL_X: [110, 850],
  OPEN_TIME: 3.6, ECHO_DELAY: 1.0, ECHO_TELE: 0.9,
  SWAP_WARN: 1.0, RECOMPOE: 0.8, DESYNC_GLIDE: 0.5,
  MIRROR_SPEED: 300, MIRROR_SPEED_FAST: 330, ACCEL_HP: 2,
  SURGE_PERIOD: 4.5, SURGE_PERIOD_FAST: 3.6,
  DASH_SPEED: 380, DASH_TIME: 0.45,
  STOMP_PAD: 9, STOMP_MIN_VY: 40, BOUNCE: 560,
  MIN_REACTION: 0.7,
  CYCLE_PACK_Y: 420,
};
function reflexoPhase(hp) { return hp <= REFLEXO.ACCEL_HP ? 1 : 0; } // uma só aceleração
function reflexoMirrorCx(pcx) { return 960 - pcx; }
function reflexoStompBox(rx, ry) { return { x: rx - REFLEXO.STOMP_PAD, y: ry, w: REFLEXO.W + REFLEXO.STOMP_PAD * 2, h: REFLEXO.H }; }
function reflexoDashCrossTime() { return (REFLEXO.W + PHYS.PLAYER_W) / REFLEXO.DASH_SPEED; }

// ---------------- Fase 10: Areias do Tempo (puro) ----------------
// Fluxo temporal por escala de dt: dentro de uma zona, a Faísca e os perigos
// integram com dt × fator (lento 0,55 / rápido 1,35). Como as velocidades são
// por segundo-tempo-escalado, a forma da trajetória (altura e alcance do
// pulo) é idêntica nos dois fluxos — só muda o tempo real de reação. O fator
// aplica-se ao pousar (nunca a meio de salto), como a decisão de gravidade.
const TIME = {
  SLOW: 0.55, FAST: 1.35,
  SWITCH_CD: 0.8, ZONE_MIN_W: 240,
  AREIA_WARN: 0.6, AREIA_CRUMBLE: 1.2, AREIA_REGEN: 2.5, AREIA_MIN_W: 90, AREIA_MAX_W: 240, AREIA_H: 18,
  DUNE_PERIOD: 6.2, DUNE_UP: 2.4, DUNE_HOLD: 0.7, DUNE_MAX_SPEED: 72, DUNE_MIN_W: 110, DUNE_H: 20,
  SCARAB_SPEED: 62, SCARAB_TELE: 0.75, SCARAB_W: 34, SCARAB_H: 26,
  CLONE_CARD_TIME: 6, CLONE_CARD_WARN: 1.0,
  MIN_REACTION: 0.7,
};
function flowZoneAt(level, x) { // zona de fluxo que contém x (faixa vertical completa)
  for (const z of level.zonasTempo || []) if (x >= z.x && x <= z.x + z.w) return z;
  return null;
}
function zoneFlowOf(zone, inverted) { // fluxo efetivo da zona (ampulheta inverte)
  if (!zone) return "normal";
  const base = zone.fluxo === "rapido" ? "rapido" : "lento";
  if (!inverted) return base;
  return base === "lento" ? "rapido" : "lento";
}
function flowFactorOf(flowName) { return flowName === "lento" ? TIME.SLOW : flowName === "rapido" ? TIME.FAST : 1; }
function flowFactorAt(level, x, inv) { // fator em x; inv = estados das ampulhetas por zona
  const zones = level.zonasTempo || [];
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    if (x >= z.x && x <= z.x + z.w) return flowFactorOf(zoneFlowOf(z, !!(inv && inv[i])));
  }
  return 1;
}
function flowApplyDecision(applied, target, onGround) { // fluxo novo só ao pousar (nunca a meio de salto)
  if (onGround) return { flow: target, pending: false };
  return { flow: applied, pending: target !== applied };
}
// Alcance sob fluxo: o tempo de voo real escala com 1/fator e a velocidade
// horizontal é por segundo escalado — o produto (alcance em px) é invariante.
function jumpRangeFlow(rise, flow) {
  const t = airtimeToRise(rise);
  if (t < 0) return -1;
  return PHYS.SPEED * (t / flow) * flow;
}
function canReachFlow(a, b, flow) {
  const rise = a.y - b.y, gap = b.x - (a.x + a.w);
  const r = jumpRangeFlow(rise, flow);
  return r >= 0 && gap <= r - 10;
}
function areiaCrossTime(w) { return (w + PHYS.PLAYER_W) / PHYS.SPEED; } // tempo escalado (invariante)
function areiaStateOf(standT) { return standT >= TIME.AREIA_CRUMBLE ? "desmorona" : standT >= TIME.AREIA_WARN ? "treme" : "firme"; }
function dunePeriod() { return TIME.DUNE_PERIOD; }
function duneOffsetAt(s, u) { // 0 em baixo, -rise no topo (sobe, segura, desce, segura)
  const rise = s.rise || 120, up = TIME.DUNE_UP, hold = TIME.DUNE_HOLD, per = TIME.DUNE_PERIOD;
  const t = ((u % per) + per) % per;
  if (t < up) return -rise * (t / up);
  if (t < up + hold) return -rise;
  if (t < up + hold + up) return -rise * (1 - (t - up - hold) / up);
  return 0;
}
function duneRectAt(s, u) { return { x: s.x, y: s.y + duneOffsetAt(s, u), w: s.w, h: s.h || TIME.DUNE_H }; }
function duneSpeedOf(s) { return (s.rise || 120) / TIME.DUNE_UP; }
function scarabSpeedAt(flow) { return TIME.SCARAB_SPEED * flow; }
function hourglassBox(h) { return { x: h.x - 18, y: h.y - 52, w: 36, h: 52 }; }
// A Esfinge do Tempo (chefe da Fase 10): mostra uma sequência de símbolos
// (sol/lua/estrela) em loop; pisar as estátuas na ordem abre o núcleo 3,6s.
// Ordem errada dispara uma onda de areia telegrafada e esquivável (saltável
// ou refúgio nas estátuas) e a sequência recomeça com aviso — nunca dano
// instantâneo. Uma só aceleração: a partir da 2ª pisada a sequência passa a
// 4 símbolos (a onda não acelera). A runa repete a sequência sem castigo.
const SPHINX = {
  HP: 6, FLOOR_Y: 460, CENTER_Y: 364, STATUE_Y: 372, STATUE_MIN_W: 110,
  STATUES: [{ x: 175, sym: 0 }, { x: 480, sym: 1 }, { x: 785, sym: 2 }], // sol, lua, estrela
  CORE: { x: 452, y: 296, w: 56, h: 52 }, CORE_CLOSED_Y: 268, CORE_CLOSED_H: 40,
  OPEN_TIME: 3.6, SHOW_ON: 0.5, SHOW_GAP: 0.18, SHOW_PAUSE: 1.0,
  WAVE_TELE: 0.95, WAVE_SPEED: 220, WAVE_W: 76, WAVE_H: 34,
  STOMP_PAD: 10, STOMP_MIN_VY: 40, BOUNCE: 560, INVULN_AFTER: 0.8,
  ACCEL_HP: 4, SEQ_LEN: [3, 4], RECOVER: 0.9,
  RUNE_X: 480, CYCLE_PACK_X: [180, 780], CYCLE_PACK_Y: 420,
  MIN_REACTION: 0.7,
};
function esfingePhase(hp) { return hp <= SPHINX.ACCEL_HP ? 1 : 0; } // uma só aceleração
function esfingeSeqLen(hp) { return SPHINX.SEQ_LEN[esfingePhase(hp)]; }
function esfingeWaveSpeed(hp) { return SPHINX.WAVE_SPEED; } // a onda nunca acelera (uma só aceleração)
function esfingeSequence(rng, len) { // símbolos 0..2 sem repetições imediatas (passo determinístico: nunca encrava)
  const out = [Math.floor(rng() * 3) % 3];
  while (out.length < len) out.push((out[out.length - 1] + 1 + (Math.floor(rng() * 2) % 2)) % 3);
  return out;
}
function esfingeShowCycle(len) { return len * (SPHINX.SHOW_ON + SPHINX.SHOW_GAP) + SPHINX.SHOW_PAUSE; }
function esfingeShowLit(len, showT) { // índice do símbolo aceso no ciclo (-1 = pausa)
  const step = SPHINX.SHOW_ON + SPHINX.SHOW_GAP;
  const t = ((showT % esfingeShowCycle(len)) + esfingeShowCycle(len)) % esfingeShowCycle(len);
  const i = Math.floor(t / step);
  return i < len && t - i * step < SPHINX.SHOW_ON ? i : -1;
}
function esfingeCoreBox(open) {
  return open ? { ...SPHINX.CORE } : { x: SPHINX.CORE.x, y: SPHINX.CORE_CLOSED_Y, w: SPHINX.CORE.w, h: SPHINX.CORE_CLOSED_H };
}
function esfingeWaveCrossTime() { return (SPHINX.WAVE_W + PHYS.PLAYER_W) / SPHINX.WAVE_SPEED; }

// ---------------- Fase 11: Coro dos Anjos (puro) ----------------
// Plataformas-nota aparecem/desaparecem num ciclo melódico fechado de 8
// batidas (1s cada) no relógio do mundo (G.time): cada nota toca um tom ao
// surgir, brilha 1,0s antes de sumir e mostra o contorno fantasma 1 batida
// antes de voltar — o ritmo nunca exige precisão de frame (janelas de 2–4s,
// espera segura sempre provada pelo grafo). Sinos fazem surgir pontes de
// notas (1,0s de brilho crescente + 6s sólidas, pulso de aviso no fim).
// Colunas de luz elevam suavemente (entrada/saída com salto, nunca prendem).
// Querubins patrulham em senoide lenta e, em coro, trocam de altura com
// telegrafia de 1,0s. A carta Tempo abranda o relógio do mundo para 0,5×
// (inimigos, perigos e ciclos) sem tocar na Faísca: todas as janelas do
// validador são em tempo-mundo, por isso a carta só ajuda.
const CHOIR = {
  BEAT: 1.0, CYCLE_BEATS: 8,
  NOTE_WARN: 1.0, NOTE_GHOST: 1.0,
  NOTE_MIN_W: 90, NOTE_MAX_W: 210, NOTE_H: 18,
  NOTE_MIN_BEATS: 2, NOTE_MAX_BEATS: 4,
  BRIDGE_TELE: 1.0, BRIDGE_TIME: 6, BRIDGE_WARN: 1.2, BELL_CD: 1.0,
  LUZ_LIFT: 210, LUZ_ACCEL: 4200, LUZ_MIN_W: 56, LUZ_MAX_W: 110, // LUZ_ACCEL vence a gravidade (como a térmica)
  QUER_W: 30, QUER_H: 26, QUER_SPEED: 46, QUER_AMP: 26, QUER_PERIOD: 2.6,
  QUER_VMAX: 90, QUER_SHIFT_PERIOD: 5.2, QUER_SHIFT_TELE: 1.0,
  PAUTA_R: 22,
  TEMPO_TIME: 4, TEMPO_FACTOR: 0.5, TEMPO_WARN: 1.0,
  NOTE_FREQS: [523.25, 587.33, 659.25, 783.99, 880], // pentatónica C5 D5 E5 G5 A5
  MIN_REACTION: 0.7,
};
function choirCycle() { return CHOIR.BEAT * CHOIR.CYCLE_BEATS; }
function notaPhaseAt(t) { // fase melódica 0..7 (uma por batida) no relógio do mundo
  const c = choirCycle();
  return Math.floor((((t % c) + c) % c) / CHOIR.BEAT) % CHOIR.CYCLE_BEATS;
}
function notaStateAt(pl, t) { // "on" | "warn" (brilha, ainda sólida) | "ghost" (contorno) | "off"
  const c = choirCycle();
  const beatPos = (((t % c) + c) % c) / CHOIR.BEAT;
  const rel = (((beatPos - (pl.beat || 0)) % CHOIR.CYCLE_BEATS) + CHOIR.CYCLE_BEATS) % CHOIR.CYCLE_BEATS;
  const beats = pl.beats || 2;
  if (rel < beats) return rel >= beats - CHOIR.NOTE_WARN / CHOIR.BEAT ? "warn" : "on";
  return rel >= CHOIR.CYCLE_BEATS - CHOIR.NOTE_GHOST / CHOIR.BEAT ? "ghost" : "off";
}
function notaSolidAt(pl, t) { const s = notaStateAt(pl, t); return s === "on" || s === "warn"; }
function notaOnTime(pl) { return (pl.beats || 2) * CHOIR.BEAT; }
function notaCrossTime(w) { return (w + PHYS.PLAYER_W) / PHYS.SPEED; }
function bridgeStateAt(bridgeT) { // bridgeT desce de BRIDGE_TELE+BRIDGE_TIME até 0
  if (bridgeT > CHOIR.BRIDGE_TIME) return "tele";
  if (bridgeT > CHOIR.BRIDGE_WARN) return "on";
  return bridgeT > 0 ? "warn" : "off";
}
function bridgeSolidAt(bridgeT) { const s = bridgeStateAt(bridgeT); return s === "on" || s === "warn"; }
function bellBox(b) { return { x: b.x - 20, y: b.y - 48, w: 40, h: 48 }; }
function luzVy(vy, dt) { // a coluna de luz leva vy para -LUZ_LIFT sem solavancos
  const target = -CHOIR.LUZ_LIFT;
  return vy > target ? Math.max(target, vy - CHOIR.LUZ_ACCEL * dt) : vy;
}
function luzEntryOk(col, pl) { // a plataforma deixa os pés entrar na coluna
  return pl.x + pl.w >= col.x - 20 && pl.x <= col.x + col.w + 20 && pl.y >= col.y - 10 && pl.y <= col.y + col.h + 40;
}
function luzExitOk(col, pl) { // saída no topo: deriva lateral + salto curto alcança a plataforma
  const gap = Math.max(0, Math.max(col.x - (pl.x + pl.w), pl.x - (col.x + col.w)));
  return gap <= 190 && pl.y >= col.y - 120 && pl.y <= col.y + 120;
}
function querSlots(n) { return n >= 3 ? [-26, 0, 26] : n === 2 ? [-20, 20] : [0]; }
function querShiftIndex(t) { return Math.floor(t / CHOIR.QUER_SHIFT_PERIOD); }
function querTeleAt(t) { // 0..1: progresso da telegrafia da próxima troca de altura (1,0s)
  const frac = ((t % CHOIR.QUER_SHIFT_PERIOD) + CHOIR.QUER_SHIFT_PERIOD) % CHOIR.QUER_SHIFT_PERIOD;
  const start = CHOIR.QUER_SHIFT_PERIOD - CHOIR.QUER_SHIFT_TELE;
  return frac >= start ? (frac - start) / CHOIR.QUER_SHIFT_TELE : 0;
}
function querTargetY(e, t) { // altura-alvo do querubim (slot do coro + balanço suave)
  const n = e.coroN || 1;
  const slots = querSlots(n);
  const slot = slots[((e.coroIdx || 0) + querShiftIndex(t)) % slots.length];
  const bob = Math.sin((t * Math.PI * 2) / CHOIR.QUER_PERIOD + (e.phase || 0)) * (n > 1 ? 4 : CHOIR.QUER_AMP);
  return e.y + slot + bob;
}
function querYRange(e, n) { // extremos de py (topo da caixa) ao longo do ciclo completo
  const slots = querSlots(n || 1);
  const bob = (n || 1) > 1 ? 4 : CHOIR.QUER_AMP;
  return { min: e.y + Math.min(...slots) - bob, max: e.y + Math.max(...slots) + bob };
}
function tempoFactorAt(tempoT) { return tempoT > 0 ? CHOIR.TEMPO_FACTOR : 1; }
// O Serafim do Coro (chefe da Fase 11): mostra uma melodia de sinos em loop;
// tocar os 3 sinos na ordem faz descer o núcleo-halo por 3,6s (▼) para 1 de
// 6 pisadas. Sino errado dispara uma rajada de notas telegrafada (colunas
// marcadas, vão seguro) e a melodia recomeça com aviso — nunca dano
// instantâneo. Rajadas e ondas do coro alternam a cada 7s, sempre
// telegrafadas e esquiváveis. Uma só aceleração: à 2ª pisada a melodia
// passa a 4 notas (rajadas e ondas nunca aceleram). A runa repete a
// melodia sem castigo. Contacto corporal empurra/ricochete sem magoar.
const SERAPHIM = {
  HP: 6, FLOOR_Y: 460, BELL_Y: 372, CENTER_Y: 364, BELL_MIN_W: 110,
  BELLS: [{ x: 175, sym: 0 }, { x: 480, sym: 1 }, { x: 785, sym: 2 }], // grave, médio, agudo
  CORE: { x: 452, y: 296, w: 56, h: 52 }, CORE_CLOSED_Y: 196, CORE_CLOSED_H: 44,
  OPEN_TIME: 3.6, DESCEND_TIME: 0.6,
  SHOW_ON: 0.55, SHOW_GAP: 0.18, SHOW_PAUSE: 1.0,
  VOLLEY_TELE: 0.95, VOLLEY_SPEED: 380, VOLLEY_W: 64, VOLLEY_TOP: 110, NOTE_W: 22, NOTE_H: 26,
  VOLLEY_SLOTS: [120, 280, 440, 600, 760],
  VOLLEY_PATTERNS: [[0, 2, 4], [1, 3], [0, 3], [1, 4]],
  WAVE_TELE: 0.95, WAVE_SPEED: 220, WAVE_W: 76, WAVE_H: 34,
  ATK_PERIOD: 7,
  STOMP_PAD: 10, STOMP_MIN_VY: 40, BOUNCE: 560, INVULN_AFTER: 0.8,
  ACCEL_HP: 4, MELODY_LEN: [3, 4], RECOVER: 0.9,
  RUNE_X: 480, CYCLE_PACK_X: [180, 780], CYCLE_PACK_Y: 420,
  MIN_REACTION: 0.7,
};
function seraphimPhase(hp) { return hp <= SERAPHIM.ACCEL_HP ? 1 : 0; } // uma só aceleração
function seraphimMelodyLen(hp) { return SERAPHIM.MELODY_LEN[seraphimPhase(hp)]; }
function seraphimVolleySpeed(hp) { return SERAPHIM.VOLLEY_SPEED; } // a rajada nunca acelera
function seraphimWaveSpeed(hp) { return SERAPHIM.WAVE_SPEED; } // a onda nunca acelera
function seraphimMelody(rng, len) { // sinos 0..2 sem repetições imediatas (legível)
  const out = [Math.floor(rng() * 3) % 3];
  while (out.length < len) out.push((out[out.length - 1] + 1 + (Math.floor(rng() * 2) % 2)) % 3);
  return out;
}
function seraphimShowCycle(len) { return len * (SERAPHIM.SHOW_ON + SERAPHIM.SHOW_GAP) + SERAPHIM.SHOW_PAUSE; }
function seraphimShowLit(len, showT) { // índice da nota acesa no ciclo (-1 = pausa)
  const step = SERAPHIM.SHOW_ON + SERAPHIM.SHOW_GAP;
  const cyc = seraphimShowCycle(len);
  const t = (((showT % cyc) + cyc) % cyc);
  const i = Math.floor(t / step);
  return i < len && t - i * step < SERAPHIM.SHOW_ON ? i : -1;
}
function seraphimCoreBox(open) {
  return open ? { ...SERAPHIM.CORE } : { x: SERAPHIM.CORE.x, y: SERAPHIM.CORE_CLOSED_Y, w: SERAPHIM.CORE.w, h: SERAPHIM.CORE_CLOSED_H };
}
function seraphimVolleyPattern(cycle) { return SERAPHIM.VOLLEY_PATTERNS[((cycle % SERAPHIM.VOLLEY_PATTERNS.length) + SERAPHIM.VOLLEY_PATTERNS.length) % SERAPHIM.VOLLEY_PATTERNS.length]; }
function seraphimVolleySafeZones(pattern) { // trechos de chão fora das colunas marcadas
  const cols = pattern.map((i) => [SERAPHIM.VOLLEY_SLOTS[i] - SERAPHIM.VOLLEY_W / 2, SERAPHIM.VOLLEY_SLOTS[i] + SERAPHIM.VOLLEY_W / 2]).sort((a, b) => a[0] - b[0]);
  const zones = [];
  let x0 = 0;
  for (const [c0, c1] of cols) { if (c0 > x0) zones.push({ x0, x1: c0 }); x0 = Math.max(x0, c1); }
  if (x0 < 960) zones.push({ x0, x1: 960 });
  return zones;
}
function seraphimVolleyMaxDist(pattern) { // maior distância de qualquer ponto do chão ao vão seguro
  const zones = seraphimVolleySafeZones(pattern);
  let maxD = 0;
  for (let x = 0; x <= 960; x += 8) {
    let d = Infinity;
    for (const z of zones) d = Math.min(d, x < z.x0 ? z.x0 - x : x > z.x1 ? x - z.x1 : 0);
    maxD = Math.max(maxD, d);
  }
  return maxD;
}
function seraphimVolleyFallTime() { return (SERAPHIM.FLOOR_Y - SERAPHIM.VOLLEY_TOP) / SERAPHIM.VOLLEY_SPEED; }
function seraphimWaveCrossTime() { return (SERAPHIM.WAVE_W + PHYS.PLAYER_W) / SERAPHIM.WAVE_SPEED; }

// ---------------- Jornada ao Pleroma: fases, chaves e save (puro) ----------------
// 12 fases (4 níveis + chefe = 1 Chave) + Fase Celestial (Selo da 13ª Fita).
// A Fase 1 é o jogo original (9 níveis + bónus); as seguintes têm 5 níveis.
const PHASES = [
  { key: 1,  nome: "O Despertar",        levels: [0, 1, 2, 3, 4, 5, 6, 7, 8], bonus: [9], cor: "#e2543e" },
  { key: 2,  nome: "Águas Primordiais",  levels: [10, 11, 12, 13, 14], bonus: [], cor: "#2e9fd8" },
  { key: 3,  nome: "Chamas do Éter",     levels: [15, 16, 17, 18, 19], bonus: [], cor: "#ff8a3d" },
  { key: 4,  nome: "Ventos do Alto",     levels: [20, 21, 22, 23, 24], bonus: [], cor: "#7ec8f7" },
  { key: 5,  nome: "Cristais do Silêncio", levels: [25, 26, 27, 28, 29], bonus: [], cor: "#b39ddb" },
  { key: 6,  nome: "Raízes do Mundo",    levels: [30, 31, 32, 33, 34], bonus: [], cor: "#57b34c" },
  { key: 7,  nome: "Marés da Lua",       levels: [35, 36, 37, 38, 39], bonus: [], cor: "#5a7fd4" },
  { key: 8,  nome: "Forja das Estrelas", levels: [40, 41, 42, 43, 44], bonus: [], cor: "#f5b301" },
  { key: 9,  nome: "Espelhos do Véu",    levels: [45, 46, 47, 48, 49], bonus: [], cor: "#9b59d0" },
  { key: 10, nome: "Areias do Tempo",    levels: [50, 51, 52, 53, 54], bonus: [], cor: "#e2c53a" },
  { key: 11, nome: "Coro dos Anjos",     levels: [55, 56, 57, 58, 59], bonus: [], cor: "#ffd9ec" },
  { key: 12, nome: "Limiar do Uno",      levels: [], bonus: [], cor: "#ffffff" },
  { key: 13, nome: "Fase Celestial",     levels: [], bonus: [], cor: "#fff3b0", celestial: true },
];
function chainLevels() { // níveis da cadeia principal (sem bónus), por ordem
  const out = [];
  for (const ph of PHASES) for (const i of ph.levels) out.push(i);
  return out;
}
function chainPos(idx) { return chainLevels().indexOf(idx); }
function phaseOf(idx) {
  for (let i = 0; i < PHASES.length; i++) {
    if (PHASES[i].levels.includes(idx) || (PHASES[i].bonus || []).includes(idx)) return i;
  }
  return -1;
}
function localNumber(idx) { // número do nível dentro da sua fase (1-based, para o HUD/lista)
  const ph = PHASES[phaseOf(idx)];
  if (!ph) return idx + 1;
  const pos = ph.levels.indexOf(idx);
  return pos >= 0 ? pos + 1 : ph.levels.length + 1; // bónus depois dos níveis da fase
}
function keyForLevel(idx) { // índice da chave (0-11) se o nível for o chefe da sua fase; senão null
  const ph = phaseOf(idx);
  if (ph < 0 || ph >= 12) return null;
  const lv = PHASES[ph].levels;
  return lv.length && lv[lv.length - 1] === idx ? ph : null;
}
function keysCount(save) { return (save.keys || []).filter(Boolean).length; }
// Aura da Faísca por nº de chaves: anel dourado + fragmentos em órbita.
function auraParams(n) {
  n = Math.max(0, Math.min(12, n || 0));
  return { ring: n > 0, radius: 6 + n * 1.3, alpha: Math.min(0.85, 0.3 + n * 0.05), fragments: Math.min(n, 8) };
}
// Save normalizado com migração: quem já venceu um chefe recebe a sua chave.
function normalizeSave(raw) {
  const save = Object.assign({ unlocked: 1, stars: {}, mute: false, lang: "en", keys: [], seal: false }, raw || {});
  save.stars = save.stars && typeof save.stars === "object" ? save.stars : {};
  save.unlocked = Math.max(1, Math.min(chainLevels().length, save.unlocked || 1));
  const keys = [];
  for (let i = 0; i < 12; i++) keys.push(!!(save.keys && save.keys[i]));
  for (let i = 0; i < 12; i++) { // migração: chefe vencido -> chave correspondente
    const lv = PHASES[i].levels;
    if (lv.length && (save.stars[lv[lv.length - 1]] || 0) > 0) keys[i] = true;
  }
  // migração: nível da cadeia vencido -> o seguinte fica desbloqueado (a cadeia
  // cresceu na v15; quem terminou a Fase 2 na v14 tinha unlocked preso a 14)
  const chain = chainLevels();
  for (let p = 0; p < chain.length; p++) {
    if ((save.stars[chain[p]] || 0) > 0) save.unlocked = Math.max(save.unlocked, Math.min(chain.length, p + 2));
  }
  save.keys = keys;
  save.seal = !!save.seal;
  save.lang = normalizeLang(save.lang);
  return save;
}

// Núcleo de alcance: rise = altura a ganhar contra a gravidade (px),
// gap = vão horizontal a atravessar (px). need: 'broto'|'dash'|'mola'|'spring'|'vendaval'.
function reachRiseGap(rise, gap, need) {
  if (need === "mola") {
    const r = jumpRange(rise, PHYS.MOLA_JUMP);
    return r >= 0 && gap <= r - 10;
  }
  if (need === "spring") { // mola: sobe muito, deriva pouco (conservador)
    const r = jumpRange(rise, MECH.SPRING_V);
    return r >= 0 && gap <= r * 0.75;
  }
  const r = jumpRange(rise);
  if (r < 0) return false;
  if (need === "broto") return gap <= 2 * r - 60; // plataforma no meio + novo pulo
  if (need === "dash") return gap <= r + DASH_BONUS - 10;
  if (need === "vendaval") return gap <= glideRange(rise) - 10; // dash de ar + planar
  return gap <= r - 10;
}
// a,b: {x,y,w} (y = topo). need: 'broto' | 'dash' | 'mola' | 'spring' | undefined
function canReach(a, b, need) {
  return reachRiseGap(a.y - b.y, b.x - (a.x + a.w), need); // rise>0 se b é mais alto
}
// Transições com plataformas móveis: vale o melhor extremo do vaivém.
function bestReach(a, b, need) {
  const rects = (p) => p.type === "movel" ? [0, 0.5, 1].map((s) => moverRectAt(p, s))
    : p.type === "calor" ? [0, 0.5, 1].map((s) => heatRectAt(p, s))
    : p.type === "duna" ? [0, 0.5, 1].map((s) => duneRectAt(p, s * dunePeriod()))
    : p.type === "vinhaG" ? [0, 0.5, 1].map((s) => vineRectAt(p, s)) : [p];
  for (const ra of rects(a)) for (const rb of rects(b)) if (canReach(ra, rb, need)) return true;
  return false;
}
// Alcance espelhado (Fase 7): superfícies conscientes do lado. Com sign>0 a
// superfície andável é o topo (y); com sign<0 é a face inferior (y+h). Em
// gravidade invertida, saltar afasta da face inferior em +y e «subir» contra
// a gravidade é alcançar uma face inferior com y+h MAIOR: rise invertido =
// (b.y+b.h) - (a.y+a.h). jumpRange/airtimeToRise são simétricos, por isso o
// espelho é exato: canReachGrav(a,b,need,-1) sobre geometria espelhada
// (y' = -(y+h)) devolve o mesmo que canReach sobre a geometria original.
function canReachGrav(a, b, need, sign) {
  if (sign == null || sign >= 0) return canReach(a, b, need);
  const ma = { x: a.x, y: -(a.y + (a.h || 22)), w: a.w };
  const mb = { x: b.x, y: -(b.y + (b.h || 22)), w: b.w };
  return canReach(ma, mb, need);
}
// Variante simétrica do grafo lunar: o vão é a distância entre intervalos
// (a direção importa só no rise, não no sinal do vão).
function reachGravDir(a, b, need, sign) {
  const rise = sign < 0 ? (b.y + (b.h || 22)) - (a.y + (a.h || 22)) : a.y - b.y;
  const gap = Math.max(0, Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w)));
  return reachRiseGap(rise, gap, need);
}
function gravRects(p) { // retângulos extremos com altura (a face inferior precisa de h)
  const h = p.h || 22;
  const base = p.type === "movel" ? [0, 0.5, 1].map((s) => moverRectAt(p, s))
    : p.type === "calor" ? [0, 0.5, 1].map((s) => heatRectAt(p, s))
    : p.type === "duna" ? [0, 0.5, 1].map((s) => duneRectAt(p, s * dunePeriod()))
    : p.type === "vinhaG" ? [0, 0.5, 1].map((s) => vineRectAt(p, s)) : [p];
  return base.map((r) => ({ x: r.x, y: r.y, w: r.w, h }));
}
function bestReachGrav(a, b, need, sign) {
  for (const ra of gravRects(a)) for (const rb of gravRects(b)) if (canReachGrav(ra, rb, need, sign)) return true;
  return false;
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
  correnteza: { nome: "Correnteza",   desc: "Impulso de água: atravessa correntes", cor: "#2e9fd8" },
  chuva:    { nome: "Chuva",          desc: "Apaga chamas e cria crosta na lava",  cor: "#5aa8e8" },
  vendaval: { nome: "Vendaval",       desc: "Dash de ar e planar: segure o pulo",  cor: "#7ec8f7" },
  lume:     { nome: "Lume",           desc: "Luz intensa: vê no escuro e acende cristais", cor: "#b39ddb" },
  florescer: { nome: "Florescer",     desc: "Faz crescer vinhas e pontes de folhas", cor: "#57b34c" },
  ancora:   { nome: "Âncora",        desc: "Gravidade normal por 5s: ignora inversão e correntes", cor: "#5a7fd4" },
  luar:     { nome: "Luar",          desc: "Gravidade da lua por 4s: saltos gigantes e queda lenta", cor: "#c8d8f0" },
  estrelaguia: { nome: "Estrela Guia", desc: "Plataformas-espelho te seguram por 6s; portais certos brilham dourados", cor: "#f2c94c" },
  reflexo:  { nome: "Reflexo",        desc: "Invoca o seu reflexo por 6s: prime interruptores e pega anéis", cor: "#b06ae0" },
  tempo:    { nome: "Tempo",          desc: "Abranda inimigos e perigos por 4s: você move-se normalmente", cor: "#5db9f2" },
};
// Baralho base (8 cartas originais) + cartas desbloqueadas por chaves.
const DECK = ["mola", "giro", "anel", "brasa", "gota", "broto", "evolucao", "bandeira"];
const ALL_CARDS = DECK.concat(["correnteza", "chuva", "vendaval", "lume", "florescer", "ancora", "luar", "estrelaguia", "reflexo", "tempo"]);
const CARD_UNLOCK = { correnteza: 1, chuva: 2, vendaval: 3, lume: 4, florescer: 5, ancora: 6, luar: 7, estrelaguia: 8, reflexo: 9, tempo: 10 }; // nº de chaves necessário
function availableDeck(keysCount) {
  return ALL_CARDS.filter((id) => (CARD_UNLOCK[id] || 0) <= (keysCount || 0));
}
// ---------------- Idiomas EN/PT (puro, testável) ----------------
// Predefinido: inglês (requisito CrazyGames). PT-BR mantém todos os textos
// originais. Nomes próprios (Corrida de Cartas, Faísca) não se traduzem.
const I18N = {
  en: {
    ui: {
      docTitle: "Corrida de Cartas — platformer with power cards",
      subtitle: "Run, jump and use cards to reach the flag!",
      soundAria: "Toggle sound", langAria: "Switch language", langBtn: "PT",
      heroAlt: "Faísca, the little flame creature from the game",
      intro: "You are <strong>Faísca</strong>, a speedy little flame creature. Race through the levels, collect rings, stomp enemies and use <strong>power cards</strong> to get past obstacles. Reach the <strong>flag</strong> at the end of each level!",
      play: "▶ Play", levels: "Levels", howto: "📖 How to Play",
      classicLink: "Classic card version", classicText: " — the original 1v1 card game",
      chooseLevel: "Choose a level", back: "← Back",
      help1: "<strong>1.</strong> <kbd>←</kbd> <kbd>→</kbd> or <kbd>A</kbd> <kbd>D</kbd> to move · <kbd>SPACE</kbd> to jump (hold to jump higher). On mobile, use the on-screen buttons.",
      help2: "<strong>2.</strong> Reach the <strong>red flag</strong> at the end of the level. <strong>Rings</strong> are your shield: when you take a hit, you lose rings instead of a heart.",
      help3: "<strong>3.</strong> <strong>Stomp enemies</strong> to defeat them. Spikes and pits cost a heart — green flags are checkpoints.",
      help4: "<strong>4.</strong> In <strong>World 2</strong>: <strong>ice is slippery</strong> (brake early), <strong>moving platforms</strong> carry you, <strong>springs</strong> launch you up and <strong>lava/water</strong> send you back to the checkpoint. <strong>Droplet</strong> ignores currents and <strong>Ember</strong> passes through flame curtains.",
      help5: "<strong>5.</strong> In the <strong>Golem Arena</strong> (final boss): <strong>stomp his head 3 times</strong> to win! Use the <strong>spring</strong> and the <strong>platforms</strong> to climb. Dodge the <strong>embers</strong> (Droplet douses them) and jump the <strong>shockwaves</strong>. Rings and card packs respawn — grab them for protection.",
      help6: "<strong>6.</strong> <strong>Speed!</strong> On <strong>ramps</strong>, going down builds speed and jumping while climbing launches you far. To complete a <strong>loop</strong>, arrive running fast — slowly, you pass underneath unharmed. <strong>Charge dash:</strong> standing still, hold <kbd>↓</kbd> and tap <kbd>SPACE</kbd> to charge; release <kbd>↓</kbd> to blast off! The bonus level <strong>Speedy Hills</strong> (opens after beating Level 2) is full of ramps, loops and double routes.",
      help7: "<strong>7.</strong> Use your <strong>cards</strong> (keys <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> or tap). Card packs in the level refill your hand:",
      heartsAria: "Hearts", shield: "🛡 shield", pauseAria: "Pause", paused: "Paused",
      resume: "Resume", exitMenu: "Exit to menu", handAria: "Your cards", touchAria: "Touch controls",
      leftAria: "Left", rightAria: "Right", downAria: "Down (charge dash)", jumpAria: "Jump", jumpLabel: "⬆ Jump",
      hint: "Arrows or A/D to move · SPACE to jump · ↓ + SPACE charges the dash · 1/2/3 uses a card · P pauses",
      next: "Next level →", repeat: "↻ Replay level", menu: "Menu",
      overTitle: "Out of hearts 💔", overText: "Don't give up! Grab more rings to protect yourself and try again.", tryAgain: "Try again",
      footer: "Corrida de Cartas · made with the indie team · ",
      stars: "Stars: {n}/{max}", world1: "World 1", world2: "World 2", finalBoss: "👑 Final Boss",
      bossSeal: "BOSS", bonusSeal: "BONUS", bonusTitle: "★ Bonus — {name}", levelTitle: "{n}. {name}",
      lockedBonus: "🔒 Beat Level 2", lockedPrev: "🔒 Beat the previous level",
      hudLevel: "Level {n} · {name}", hudBonus: "★ Bonus · {name}",
      finishBeat: "You beat the game! 🏆", finishBonus: "Bonus level complete! ★", finishWorld2: "World 2 complete!", finishLevel: "Level complete!",
      detail: "Time: {t}s · Rings: {r}/{total}", detailTotal: " · Total stars: {s}/{max}", detailBossWait: " · The boss awaits: the Golem Arena! 👑",
      bossName: "👑 STONE GOLEM", bossHint: "Use the spring or the platforms to climb and stomp his head!",
      bossDown: "The Golem is down!", bossTwo: "Yes! 2 stomps to go!", bossOne: "Almost! 1 stomp to go!",
      journey: "✦ Journey to the Pleroma", journeyTitle: "Journey to the Pleroma",
      journeyIntro: "12 Keys return you to the One — one for each strand of human DNA. Earn them all to open the Celestial Phase and receive the Seal of the 13th Strand.",
      keysCount: "Keys: {n}/12", phaseTitle: "Phase {n} · {name}", keyLabel: "Key {n} · {name}",
      keyWon: "You earned Key {n} · {name}! 🗝", keySub: "Strand {n} of your DNA lights up on the helix.",
      sealWon: "The Seal of the 13th Strand! ✦", sealSub: "You return to the Pleroma, the Source.",
      viewJourney: "✦ View the Journey", continueBtn: "Continue →",
      comingSoon: "Coming soon", lockedKey: "🔒 Earn Key {n}", phaseDone: "Phase {n} complete!",
      phaseLocked: "🔒 Beat the previous boss", celestialLocked: "🔒 Earn all 12 Keys",
      serpentName: "🐍 RIVER SERPENT", serpentHint: "Stomp her head when she dips low! Droplet blocks the jets.",
      serpentDown: "The Serpent retreats!", serpentThree: "Yes! 3 stomps to go!", serpentTwo: "2 stomps to go!", serpentOne: "Almost! 1 stomp to go!",
      phoenixName: "🔥 LESSER PHOENIX", phoenixHint: "Douse her flame shield with Droplet or Rain, then stomp her!",
      phoenixDown: "The Phoenix falls!", phoenixFour: "Yes! 4 stomps to go!", phoenixThree: "3 stomps to go!", phoenixTwo: "2 stomps to go!", phoenixOne: "Almost! 1 stomp to go!",
      phoenixShield: "Her shield is out — stomp now!", phoenixShieldUp: "Her shield is up — douse it with Droplet or Rain!",
      eagleName: "🦅 STORM EAGLE", eagleHint: "Break her wind shield with a Gale or Speed Spin dash, then stomp her!",
      eagleDown: "The Eagle falls!", eagleFour: "Yes! 4 stomps to go!", eagleThree: "3 stomps to go!", eagleTwo: "2 stomps to go!", eagleOne: "Almost! 1 stomp to go!",
      eagleShield: "Her shield broke — stomp now!", eagleShieldUp: "Wind shield up — dash through it with Gale or Speed Spin!",
      guardianName: "🔮 CRYSTAL GUARDIAN", guardianHint: "Light both side crystals, then stomp the open core!",
      guardianDown: "The Guardian shatters!", guardianFour: "Yes! 4 stomps to go!", guardianThree: "3 stomps to go!", guardianTwo: "2 stomps to go!", guardianOne: "Almost! 1 stomp to go!",
      guardianOpen: "The core is open — stomp it now!", guardianClosed: "The core closed — light both crystals again!",
      guardianCrystal: "Crystal lit! Light the other one!",
      treeName: "🌳 ANCIENT TREE", treeHint: "Bloom both side buds, then stomp the open heart!",
      treeDown: "The Ancient Tree rests!", treeFour: "Yes! 4 stomps to go!", treeThree: "3 stomps to go!", treeTwo: "2 stomps to go!", treeOne: "Almost! 1 stomp to go!",
      treeOpen: "The heart bloomed — stomp it now!", treeClosed: "The heart closed — bloom both buds again!",
      treeBud: "Bud bloomed! Bloom the other one!",
      treeSpring: "Spring: the tree rests…", treeSummer: "Summer: pollen waves — jump them!",
      treeAutumn: "Autumn: roots erupt — watch the cracks!", treeWinter: "Winter: slow pollen — jump it!",
      leviName: "🌙 MOON LEVIATHAN", leviHint: "Stomp his head when it dips low — from the floor and from the ceiling!",
      leviDown: "The Leviathan retreats to the deep!", leviFour: "Yes! 4 stomps to go!", leviThree: "3 stomps to go!", leviTwo: "2 stomps to go!", leviOne: "Almost! 1 stomp to go!",
      leviLow: "His head is low — stomp it now!", leviFlip: "Gravity is about to flip — reach a refuge!", leviFlipped: "Gravity flipped! Walk on the ceiling!",
      leviSpit: "He is about to spit — refuges are safe from the jets!",
      colossusName: "🔩 IRON COLOSSUS", colossusHint: "Stomp both bellows to overheat his core, then stomp the open star-core!",
      colossusDown: "The Colossus falls!", colossusFive: "Yes! 5 stomps to go!", colossusFour: "4 stomps to go!", colossusThree: "3 stomps to go!", colossusTwo: "2 stomps to go!", colossusOne: "Almost! 1 stomp to go!",
      colossusOpen: "The core overheated — stomp it now!", colossusClosed: "The core cooled — stomp both bellows again!",
      colossusBellows: "Bellows pumped! Pump the other one!",
      colossusFist: "His fist is coming down — leave the marked zone!", colossusSpark: "Sparks incoming — watch the marks!",
      reflexoName: "🪞 THE REFLECTION", reflexoHint: "It copies you! Cross a portal to desync it — then stomp it!",
      reflexoDown: "The Reflection shatters!", reflexoFour: "Yes! 4 stomps to go!", reflexoThree: "3 stomps to go!", reflexoTwo: "2 stomps to go!", reflexoOne: "Almost! 1 stomp to go!",
      reflexoOpen: "Desynced — stomp it now!", reflexoClosed: "It recomposed — cross a portal again!",
      reflexoSwap: "The mirror is swapping sides — reach safe ground!", reflexoEcho: "An echo is coming — watch the ghost!",
      esfingeName: "⏳ SPHINX OF TIME", esfingeHint: "Step on the statues in the symbol order to open her core!",
      esfingeDown: "The Sphinx bows to time!", esfingeFive: "Yes! 5 stomps to go!", esfingeFour: "4 stomps to go!", esfingeThree: "3 stomps to go!", esfingeTwo: "2 stomps to go!", esfingeOne: "Almost! 1 stomp to go!",
      esfingeOpen: "The core is open — stomp it now!", esfingeClosed: "The core closed — follow the symbols again!",
      esfingeWrong: "Wrong statue — jump the sand wave!", esfingeWave: "Sand wave! Jump it or take refuge on the statues!",
      esfingeGood: "Correct! Keep going…", esfingeRepeat: "Watch again — no penalty!", esfingeFourSymbols: "Now the sequence has 4 symbols!",
      esfingeShow: "Watch the symbols above her head…",
      serafimName: "🎵 SERAPHIM OF THE CHOIR", serafimHint: "Ring the bells in the melody order to bring him down!",
      serafimDown: "The Seraphim bows to harmony!", serafimFive: "Yes! 5 stomps to go!", serafimFour: "4 stomps to go!", serafimThree: "3 stomps to go!", serafimTwo: "2 stomps to go!", serafimOne: "Almost! 1 stomp to go!",
      serafimOpen: "The halo is open — stomp it now!", serafimClosed: "The halo closed — follow the melody again!",
      serafimWrong: "Wrong bell — dodge the note volley!", serafimVolley: "Note volley! Stand outside the marked columns!",
      serafimWave: "Choir wave! Jump it or take refuge on the bells!",
      serafimGood: "Correct note! Keep going…", serafimRepeat: "Listen again — no penalty!", serafimFourNotes: "Now the melody has 4 notes!",
      serafimShow: "Watch the melody above his head…",
      detailNextPhase: " · Next: Phase {n} · {name}!",
      help8: "<strong>8.</strong> <strong>Journey to the Pleroma:</strong> beat each phase's boss to earn a <strong>Key of Return to the One</strong> (12 Keys = 12 DNA strands). Each Key unlocks a new card — Key 1 unlocks <strong>Surge</strong>, Key 2 unlocks <strong>Rain</strong>, Key 3 unlocks <strong>Gale</strong>, Key 4 unlocks <strong>Glow</strong>, Key 5 unlocks <strong>Bloom</strong>, Key 6 unlocks <strong>Anchor</strong>, Key 7 unlocks <strong>Moonlight</strong>, Key 8 unlocks <strong>Guiding Star</strong>, Key 9 unlocks <strong>Reflection</strong> and Key 10 unlocks <strong>Time</strong>. In <strong>Phase 2</strong>, tap jump repeatedly to <strong>swim</strong> up; near the surface you leap out of the water.",
      help10: "<strong>10.</strong> In <strong>Phase 4</strong>: <strong>wind gusts</strong> warn you before they blow — wait on a safe ledge or run against them. <strong>Updrafts</strong> lift you: jump inside one and float up. <strong>Cloud platforms</strong> hold you (temporary ones fade — keep moving, there is always ground below). The <strong>Gale</strong> card is an air dash: use it mid-jump, then <strong>hold jump to glide</strong> across long gaps. The <strong>Storm Eagle</strong> perches behind a wind shield: a <strong>Gale</strong> or <strong>Speed Spin</strong> pack appears by the perch every cycle — dash through the shield and stomp her 5 times!",
      help9: "<strong>9.</strong> In <strong>Phase 3</strong>: cross lava lakes on <strong>crusts</strong> (temporary ones <strong>sink</strong> — keep moving!), ride <strong>heat platforms</strong> up on thermal jets and cross <strong>flame curtains</strong> while they are out — or douse them with <strong>Rain</strong>, which also crusts the lava under you. The <strong>Lesser Phoenix</strong> perches behind a flame shield: a <strong>Droplet</strong> or <strong>Rain</strong> pack appears by the perch every cycle — douse the shield and stomp her 5 times!",
      help11: "<strong>11.</strong> In <strong>Phase 5</strong>: in the <strong>dark zones</strong> you only see a circle of light around you — follow the glowing <strong>rings and light crystals</strong> (there is always safe ground below). Touch <strong>crystal switches</strong> to swap crystal platforms in pairs and open crystal doors. Cross <strong>light beams</strong> while they are off; <strong>mirrors</strong> bend beams onto target crystals that open the way. Stomp <strong>crystal echoes</strong> and they split into slow fragments. The <strong>Glow</strong> card lights up the dark and switches on nearby crystals. The <strong>Crystal Guardian</strong> opens its core only while both side crystals are lit — a <strong>Glow</strong> pack appears by the core every cycle: light both crystals and stomp the core 5 times!",
      help13: "<strong>13.</strong> In <strong>Phase 7</strong>: <strong>tides</strong> rise and fall — at low tide you walk on the seabed, at high tide you <strong>swim</strong> (tap jump to stroke up and leap out near the surface) and rest on dry <strong>shells</strong>. Rising and falling tides carry a gentle <strong>current</strong>. In <strong>gravity zones</strong> (glowing bands with arrows) gravity flips: you fall up and <strong>walk on the ceiling</strong>; touch a <strong>gravity crystal</strong> to flip its zone back. Stomp <strong>moon jellies</strong> from above as they drift. The <strong>Anchor</strong> card keeps gravity normal for 5 seconds and ignores currents — it blinks before it runs out, and gravity never flips mid-jump: it waits until you land. The <strong>Moon Leviathan</strong> flips the arena's gravity — heed the warning, reach safe ground and stomp him from both sides!",
      help14: "<strong>14.</strong> In <strong>Phase 8</strong>: <strong>conveyor belts</strong> carry you (follow the arrows — you can always run against them). <strong>Forge hammers</strong> warn with a growing shadow before they slam: cross under them while they rest, or stand on top while they are up — there is always safe ground beside the impact zone. <strong>Metal plates</strong> heat up in a cycle: cross while they are cold, flee when they glow. Cross <strong>molten metal</strong> on crusts, like lava. Touch a <strong>magnet rail</strong> and it carries you along — jump off whenever you like. The <strong>Moonlight</strong> card gives you moon gravity for 4 seconds: giant leaps and slow falls (it blinks before it ends, and never drops you mid-jump). The <strong>Iron Colossus</strong> slams his fists and rains sparks — stomp both <strong>bellows</strong> to overheat his core, climb the anvil and stomp the open star-core 6 times!",
      help15: "<strong>15.</strong> In <strong>Phase 9</strong>: <strong>Veil portals</strong> come in same-colour pairs — step into one and out the other, keeping your speed (the <strong>arrow</strong> and the <strong>ghost preview</strong> show where you will come out, and exits are always safe). In <strong>mirror zones</strong> your <strong>reflection clone</strong> copies your moves in reverse on the other side: it presses <strong>prisms</strong> and grabs <strong>silver rings</strong> for you — it never hurts you and never blocks the way. <strong>Mirror platforms</strong> hold only the clone (their silver outline is always visible, with safe ground below); the <strong>Guiding Star</strong> card makes them hold you too for 6 seconds and lights the true portal gold (it blinks before it ends, and never drops you mid-step). Prisms swap mirror-platform sets and open crystal doors. Stomp a <strong>Veil Sentinel</strong> only while your clone distracts her — she glows first. <strong>The Reflection</strong> copies your every move and echoes your jumps and dashes: cross a portal to desync it, then stomp it 5 times — and watch for the mirror swapping sides!",
      help12: "<strong>12.</strong> In <strong>Phase 6</strong>: <strong>growing vines</strong> warn you before they grow — stand on one and ride it up, or wait for a vine bridge to stretch out (there is always safe ground below). Touch <strong>season totems</strong> to cycle spring → summer → autumn → winter: each season grows its own platforms (winter ones are <strong>icy</strong> — brake early!). Stomp <strong>seedlings</strong> as they hop. The <strong>Bloom</strong> card makes nearby vines grow at once and grows a leaf bridge under you. The <strong>Ancient Tree</strong> opens its heart only while both side buds are bloomed — a <strong>Bloom</strong> pack appears by the heart every cycle: bloom both buds and stomp the heart 5 times! Watch the seasons: jump the <strong>pollen waves</strong> and dodge the <strong>roots</strong> where the ground cracks.",
      help16: "<strong>16.</strong> In <strong>Phase 10</strong>: <strong>time zones</strong> change the flow — inside a <strong>golden hourglass</strong> band everything slows down (your jumps cover the same distance, with much more time to steer); inside a <strong>blue</strong> band everything speeds up. The flow never changes mid-jump: it waits until you land, and the glowing edge warns you first. Touch an <strong>hourglass switch</strong> to flip its zone between slow and fast. <strong>Sand platforms</strong> tremble, then crumble — keep moving (they regrow, and there is always safe ground below). Ride <strong>moving dunes</strong> up and down, and stomp <strong>time scarabs</strong> as they roll (they pause and flash before turning). The <strong>Reflection</strong> card summons your mirrored clone for 6 seconds: it presses switches and grabs rings for you, and never hurts or blocks you. The <strong>Sphinx of Time</strong> shows a symbol sequence — step on the <strong>sun, moon and star statues</strong> in order to open her crystal core and stomp it 6 times! A wrong statue sends a <strong>sand wave</strong>: jump it or take refuge on the statues. Touch the <strong>rune</strong> to see the sequence again — no penalty for forgetting!",
      help17: "<strong>17.</strong> In <strong>Phase 11</strong>: <strong>note platforms</strong> appear and vanish to a melody — each note glows before it fades and shows its ghost outline before it returns, and there is always safe ground to wait on. Touch a <strong>choir bell</strong> and a <strong>bridge of notes</strong> shines into place for a few seconds (it pulses before it fades). <strong>Light columns</strong> lift you gently: walk in, float up and jump out at the top. Stomp <strong>cherub messengers</strong> from above — in a choir they swap heights, but they glow first. Cross the floating <strong>sky-staff notes</strong> to play them (optional). The <strong>Time</strong> card slows enemies, hazards and the melody itself for 4 seconds while you move normally — it blinks before it ends. The <strong>Seraphim of the Choir</strong> sings a melody — ring the <strong>three bells</strong> in order to bring him down and stomp his halo 6 times! A wrong bell calls a <strong>note volley</strong>: stand outside the marked columns. Jump the <strong>choir waves</strong> or take refuge on the bells, and touch the <strong>rune</strong> to hear the melody again — no penalty for forgetting!",
    },
    levels: ["Block Bridge", "Ring Track", "Elemental Arena", "Mixed Fortress", "Slippery Snow", "Wild River", "Volcano", "Fast Night", "Golem Arena", "Speedy Hills", "Deep River", "High Falls", "Mist Lake", "Bright Estuary", "Serpent Arena", "Ash Fields", "Underground Furnace", "Magma River", "Burning Summit", "Phoenix Arena", "Windy Peak", "High Currents", "Sea of Clouds", "Storm Crest", "Eagle Arena", "Quartz Grotto", "Hall of Mirrors", "Silent Abyss", "Crystal Cathedral", "Guardian Arena", "Seed Valley", "Season Grove", "Root River", "Heart of the Forest", "Ancient Tree Arena", "Full Moon Beach", "Inverted Grotto", "Silver Sea", "Tide Temple", "Leviathan Arena", "Forge Gates", "Metal River", "Celestial Anvil", "Heart of the Star", "Colossus Arena", "Veil Gallery", "The Other Side", "Shattered Prisms", "Hall of a Thousand Reflections", "Reflection Arena", "Dawn Dunes", "Temple of Hourglasses", "Sand River", "Sphinx Chamber", "Sphinx Arena", "Celestial Staircase", "Bells of Dawn", "River of Light", "Choir Cathedral", "Seraphim Arena"],
    phases: ["The Awakening", "Primordial Waters", "Flames of the Ether", "Winds of the Heights", "Crystals of Silence", "Roots of the World", "Moon Tides", "Forge of Stars", "Mirrors of the Veil", "Sands of Time", "Choir of Angels", "Threshold of the One", "Celestial Phase"],
    keyNames: ["Earth", "Water", "Fire", "Air", "Light", "Life", "Moon", "Star", "Veil", "Time", "Harmony", "One"],
    cards: {
      mola: { name: "Spring Jump", desc: "Huge jump right now" },
      giro: { name: "Speed Spin", desc: "Dash that defeats enemies" },
      anel: { name: "Ring Boost", desc: "Gain 5 rings now" },
      brasa: { name: "Ember", desc: "Fire form: melts ice" },
      gota: { name: "Droplet", desc: "Water form: douses flames" },
      broto: { name: "Sprout", desc: "Creates a platform under you" },
      evolucao: { name: "Evolution", desc: "Grow and break cracked blocks" },
      bandeira: { name: "High Flag", desc: "Shield: ignores the next hit" },
      correnteza: { name: "Surge", desc: "Water boost: crosses currents" },
      chuva: { name: "Rain", desc: "Douses flames and crusts lava" },
      vendaval: { name: "Gale", desc: "Air dash + glide: hold jump to float" },
      lume: { name: "Glow", desc: "Intense light: see in the dark, light crystals" },
      florescer: { name: "Bloom", desc: "Grows vines and leaf bridges at once" },
      ancora: { name: "Anchor", desc: "Normal gravity for 5s: ignores flips and currents" },
      luar: { name: "Moonlight", desc: "Moon gravity for 4s: giant leaps, slow falls" },
      estrelaguia: { name: "Guiding Star", desc: "Mirror platforms hold you for 6s; true portals shine gold" },
      reflexo: { name: "Reflection", desc: "Summons your reflection for 6s: presses switches and grabs rings" },
      tempo: { name: "Time", desc: "Slows enemies and hazards for 4s — you move normally" },
    },
    signs: {
      "Seta direita ou D anda": "Right arrow or D to move",
      "ESPAÇO pula": "SPACE to jump",
      "Pule nos blocos!": "Jump on the blocks!",
      "Pise no inimigo!": "Stomp the enemy!",
      "Anéis protegem você": "Rings protect you",
      "Pads azuis dão impulso!": "Blue pads give you a boost!",
      "Rampa: suba correndo!": "Ramp: run up it!",
      "Tecla 1, 2 ou 3 usa a carta": "Press 1, 2 or 3 to use a card",
      "Pegue a Gota e apague o fogo!": "Grab Droplet and douse the fire!",
      "Brasa derrete o gelo": "Ember melts the ice",
      "Broto cria plataforma no buraco": "Sprout makes a platform over the pit",
      "Evolução quebra o bloco rachado": "Evolution breaks the cracked block",
      "Gota apaga as chamas": "Droplet douses the flames",
      "Gelo escorrega! Freie cedo": "Ice is slippery! Brake early",
      "Segure o pulo e suba": "Hold jump and climb",
      "Segure o pulo no buraco": "Hold jump over the pit",
      "Suba na plataforma móvel": "Ride the moving platform",
      "Gota ignora a correnteza": "Droplet ignores the current",
      "Atravesse o rio de novo": "Cross the river again",
      "Cuidado com a lava!": "Watch out for lava!",
      "Mola lança você pra cima": "Springs launch you up",
      "Brasa atravessa as chamas": "Ember passes through flames",
      "Giro Rápido atravessa o vão": "Speed Spin crosses the gap",
      "Gelo rápido, freia cedo": "Fast ice — brake early",
      "Mola pra cima!": "Spring up!",
      "Último vão: dash!": "Last gap: dash!",
      "Pise na cabeça do Golem 3 vezes!": "Stomp the Golem's head 3 times!",
      "Segure ↓ e toque ESPAÇO: arranque!": "Hold ↓ and tap SPACE: charge dash!",
      "Ganhe velocidade para fazer o loop!": "Build speed to make the loop!",
      "Rota de cima é mais rápida!": "The top route is faster!",
      "Pad azul: velocidade pro loop!": "Blue pad: speed for the loop!",
      "Molas em cadeia: voe!": "Spring chain: fly!",
      "Nade: toque pulo para subir": "Swim: tap jump to rise",
      "Corrente forte: Gota ou Correnteza": "Strong current: Droplet or Surge",
      "Cuidado com o peixe!": "Watch out for the fish!",
      "A maré sobe e desce": "The tide rises and falls",
      "Suba nadando pela cascata": "Swim up the waterfall",
      "Névoa: siga os anéis": "Mist: follow the rings",
      "A corrente ajuda aqui": "The current helps here",
      "Último trecho: tudo junto!": "Last stretch: everything at once!",
      "Pise na cabeça da Serpente 4 vezes!": "Stomp the Serpent's head 4 times!",
      "Lava não se nada!": "Lava is not for swimming!",
      "Crosta temporária afunda: não pare!": "Temporary crusts sink: keep moving!",
      "Plataforma de calor sobe com o jato": "Heat platforms rise on the jet",
      "Cortina apagada: atravesse!": "Curtain's out: cross now!",
      "Chuva apaga as chamas": "Rain douses the flames",
      "Cuidado com a brasa viva!": "Watch out for the living ember!",
      "Pise na Fénix 5 vezes!": "Stomp the Phoenix 5 times!",
      "Apaga o escudo com Gota ou Chuva — depois pisa!": "Douse the shield with Drop or Rain — then stomp!",
      "Gota ou Chuva apaga o escudo": "Droplet or Rain douses her shield",
      "Rajada de vento: espere o aviso!": "Wind gust: wait for the warning!",
      "Térmica sobe: pule e flutue!": "Updraft: jump in and float up!",
      "Nuvem segura você": "Clouds hold you up",
      "Vendaval: segure o pulo e plane!": "Gale: hold jump and glide!",
      "Rajada contra: corra com força!": "Headwind: run hard against it!",
      "Térmica: pule dentro dela!": "Updraft: jump inside it!",
      "Nuvem some: não pare muito!": "Clouds fade: keep moving!",
      "Vendaval: plane sobre o vão!": "Gale: glide over the gap!",
      "Vento ajuda nas nuvens": "The wind helps on the clouds",
      "Pise na Águia 5 vezes!": "Stomp the Eagle 5 times!",
      "Quebra o escudo com Vendaval ou Giro — depois pisa!": "Break the shield with Gale or Spin — then stomp!",
      "Toque no cristal para trocar as plataformas!": "Touch the crystal to swap the platforms!",
      "Escuro: siga os anéis e cristais de luz": "Darkness: follow the rings and light crystals",
      "Lume ilumina o caminho": "Glow lights the way",
      "Feixe aceso magoa: atravesse apagado!": "A lit beam hurts: cross while it's off!",
      "Espelho desvia o feixe para o cristal-alvo": "Mirrors bend the beam onto the target crystal",
      "Eco de cristal: pise e ele se parte!": "Crystal echo: stomp it and it splits!",
      "Lume acende cristais próximos": "Glow switches on nearby crystals",
      "Siga os anéis: há chão seguro no escuro": "Follow the rings: safe ground in the dark",
      "Interruptores em cadeia: um abre o próximo": "Chained switches: one opens the next",
      "Pise no núcleo do Guardião 5 vezes!": "Stomp the Guardian's core 5 times!",
      "Acende os 2 cristais e pise no núcleo aberto!": "Light both crystals and stomp the open core!",
      "Vinha cresce: suba nela!": "Vines grow: ride them up!",
      "Toque no totem para mudar a estação!": "Touch the totem to change the season!",
      "Florescer faz a vinha crescer já": "Bloom makes vines grow at once",
      "Cuidado com a semente saltadora!": "Watch out for the hopping seedling!",
      "Ponte de vinha: espere crescer!": "Vine bridge: wait for it to grow!",
      "Inverno: plataforma de gelo, freia cedo!": "Winter: icy platform — brake early!",
      "Cada estação tem a sua plataforma": "Every season has its own platform",
      "Raízes por baixo: há chão seguro": "Roots below: safe ground underneath",
      "Tudo junto: vinha, estação e sementes!": "All together: vines, seasons and seedlings!",
      "Pise no coração da Árvore 5 vezes!": "Stomp the Tree's heart 5 times!",
      "Faz florir os 2 botões e pisa no coração aberto!": "Bloom both buds and stomp the open heart!",
      "A maré sobe e desce — espere no refúgio": "The tide rises and falls — wait on the refuge",
      "Na faixa violeta, você cai para cima!": "In the violet band, you fall upward!",
      "Conchas são refúgio seco": "Shells are dry refuges",
      "Toque no cristal para inverter a gravidade": "Touch the crystal to flip gravity",
      "Um cristal por zona: toque de novo para desfazer": "One crystal per zone: touch again to undo",
      "Pise na medusa por cima!": "Stomp the jellyfish from above!",
      "A corrente empurra: use a Âncora": "The current pushes you: use the Anchor",
      "Pise no Leviatã 5 vezes — dos dois lados!": "Stomp the Leviathan 5 times — from both sides!",
      "Quando a arena piscar, a gravidade vai inverter!": "When the arena flashes, gravity is about to flip!",
      "A Âncora ignora a inversão": "The Anchor ignores the flip",
      "Refúgios estão a salvo dos jatos": "Refuges are safe from the jets",
      "Tapete rolante: ele te leva — ou corre contra ele!": "Conveyor belt: it carries you — or run against it!",
      "Martelo da forja: espera a sombra e atravessa!": "Forge hammer: wait for the shadow, then cross!",
      "Fique no topo do martelo enquanto ele descansa!": "Stand on the hammer top while it rests!",
      "Placa de metal: atravessa fria, foge quando brilhar!": "Metal plate: cross it cold, flee when it glows!",
      "Metal fundido não se nada!": "Molten metal is not for swimming!",
      "Carril de íman: encosta e ele te leva!": "Magnet rail: touch it and it carries you!",
      "Pule do carril quando quiser!": "Jump off the rail whenever you like!",
      "Luar: gravidade da lua, saltos gigantes!": "Moonlight: moon gravity, giant leaps!",
      "Tudo junto: tapete, martelo, placa e carril!": "All together: belt, hammer, plate and rail!",
      "Pise nos 2 foles e pise no núcleo do Colosso 6 vezes!": "Stomp both bellows and stomp the Colossus core 6 times!",
      "Portais do Véu: entra num e sai no par da mesma cor!": "Veil portals: step in one and out its same-colour pair!",
      "A seta mostra onde vais sair!": "The arrow shows where you will come out!",
      "Zona-espelho: o teu reflexo copia-te ao contrário!": "Mirror zone: your reflection copies you in reverse!",
      "O reflexo prime os prismas do outro lado!": "Your reflection presses the prisms on the other side!",
      "Prismas trocam as plataformas-espelho de conjunto!": "Prisms swap the mirror-platform sets!",
      "Estrela Guia: as plataformas-espelho seguram-te por 6s!": "Guiding Star: mirror platforms hold you for 6s!",
      "Atravessa o portal: a zona-espelho está do outro lado!": "Cross the portal: the mirror zone is on the other side!",
      "Sentinela do Véu: só é pisável quando o reflexo a distrai!": "Veil Sentinel: stompable only while your reflection distracts her!",
      "O Reflexo copia-te! Atravessa um portal para o desincronizar — e pisa-o!": "The Reflection copies you! Cross a portal to desync it — then stomp it!",
      "Núcleo aberto: pise já!": "Core open: stomp now!",
      "Os punhos marcam o chão: sai da sombra!": "His fists mark the floor: leave the shadow!",
      "Faíscas caem do céu: olha as marcas!": "Sparks fall from the sky: watch the marks!",
      "Ampulheta dourada: o tempo abranda — saltos com calma!": "Golden hourglass: time slows down — calm jumps!",
      "Ampulheta azul: o tempo acelera!": "Blue hourglass: time speeds up!",
      "Areia desmorona: não pares!": "Sand crumbles: keep moving!",
      "Ampulheta-interruptor: toca para inverter o tempo da zona!": "Hourglass switch: touch it to flip the zone's time!",
      "Reflexo: o teu clone prime interruptores e pega anéis!": "Reflection: your clone presses switches and grabs rings!",
      "Reflexo: o clone prime a ampulheta por ti!": "Reflection: your clone flips the hourglass for you!",
      "Dunas móveis: sobe e desce com elas!": "Moving dunes: ride them up and down!",
      "Escaravelho do tempo: pisa-o quando ele virar!": "Time scarab: stomp it as it turns!",
      "Tudo junto: tempo, areia, dunas e escaravelhos!": "All together: time, sand, dunes and scarabs!",
      "Esfinge: pisa as estátuas na ordem dos símbolos!": "Sphinx: step on the statues in symbol order!",
      "Onda de areia: salta ou refugia-te nas estátuas!": "Sand wave: jump it or take refuge on the statues!",
      "A runa repete os símbolos — sem castigo!": "The rune repeats the symbols — no penalty!",
      "Notas brilham antes de sumir: espera a tua nota!": "Notes glow before fading: wait for your note!",
      "A melodia repete-se: há sempre chão seguro para esperar": "The melody repeats: there is always safe ground to wait on",
      "Sino do coro: toca para fazer surgir a ponte de notas!": "Choir bell: touch it to raise the note bridge!",
      "A ponte dura pouco: atravessa sem parar!": "The bridge lasts a few seconds: cross without stopping!",
      "Coluna de luz: entra e sobe — salta para sair no topo!": "Light column: step in and rise — jump out at the top!",
      "Querubim mensageiro: pisa-o por cima!": "Cherub messenger: stomp it from above!",
      "No coro, os querubins trocam de altura: olha o brilho!": "In a choir, cherubs swap heights: watch the glow!",
      "Pauta do céu: atravessa as notas para as tocar (opcional)!": "Sky staff: cross the notes to play them (optional)!",
      "Tempo: abranda inimigos e perigos por 4s!": "Time: slows enemies and hazards for 4s!",
      "Tudo junto: notas, sinos, luz e querubins!": "All together: notes, bells, light and cherubs!",
      "Serafim: toca os sinos na ordem da melodia!": "Seraphim: ring the bells in the melody order!",
      "Rajada de notas: fica fora das colunas marcadas!": "Note volley: stay out of the marked columns!",
      "Onda do coro: salta ou refugia-te nos sinos!": "Choir wave: jump it or take refuge on the bells!",
      "A runa repete a melodia — sem castigo!": "The rune repeats the melody — no penalty!"
},
  },
  pt: {
    ui: {
      docTitle: "Corrida de Cartas — jogo de plataforma com cartas",
      subtitle: "Corra, pule e use cartas para chegar à bandeira!",
      soundAria: "Alternar som", langAria: "Alternar idioma", langBtn: "EN",
      heroAlt: "Faísca, a criaturinha de chama do jogo",
      intro: "Você é a <strong>Faísca</strong>, uma criaturinha veloz. Corra pelas fases, pegue anéis, pise nos inimigos e use <strong>cartas de poder</strong> para passar dos obstáculos. Chegue à <strong>bandeira</strong> no fim de cada fase!",
      play: "▶ Jogar", levels: "Fases", howto: "📖 Como Jogar",
      classicLink: "Versão cartas (clássica)", classicText: " — o jogo de cartas 1v1 original",
      chooseLevel: "Escolha a fase", back: "← Voltar",
      help1: "<strong>1.</strong> <kbd>←</kbd> <kbd>→</kbd> ou <kbd>A</kbd> <kbd>D</kbd> anda · <kbd>ESPAÇO</kbd> pula (segure para pular mais alto). No celular, use os botões na tela.",
      help2: "<strong>2.</strong> Chegue à <strong>bandeira vermelha</strong> no fim da fase. <strong>Anéis</strong> são seu escudo: ao levar dano, você perde os anéis em vez de um coração.",
      help3: "<strong>3.</strong> <strong>Pise nos inimigos</strong> para derrotá-los. Espinhos e buracos tiram coração — bandeirinhas verdes são pontos de retorno.",
      help4: "<strong>4.</strong> No <strong>Mundo 2</strong>: <strong>gelo escorrega</strong> (freie cedo), <strong>plataformas móveis</strong> levam você, <strong>molas</strong> lançam para cima e <strong>lava/água</strong> fazem voltar ao ponto de retorno. A <strong>Gota</strong> ignora a correnteza e a <strong>Brasa</strong> atravessa cortinas de chamas.",
      help5: "<strong>5.</strong> Na <strong>Arena do Golem</strong> (chefe final): <strong>pise na cabeça dele 3 vezes</strong> para vencer! Use a <strong>mola</strong> e as <strong>plataformas</strong> para subir. Desvie das <strong>brasas</strong> (a Gota apaga) e pule as <strong>ondas</strong> do pisão. Anéis e pacotes voltam com o tempo — pegue para se proteger.",
      help6: "<strong>6.</strong> <strong>Velocidade!</strong> Nas <strong>rampas</strong>, descer ganha velocidade e pular subindo lança você longe. Para fazer o <strong>loop</strong> (a volta completa), chegue correndo bem rápido — devagar, você passa por baixo sem dano. <strong>Arranque carregado:</strong> parado, segure <kbd>↓</kbd> e toque <kbd>ESPAÇO</kbd> para carregar; solte o <kbd>↓</kbd> para sair voando! A fase bónus <strong>Colinas Velozes</strong> (abre ao vencer a Fase 2) é cheia de rampas, loops e rotas duplas.",
      help7: "<strong>7.</strong> Use as <strong>cartas</strong> (teclas <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> ou toque). Pacotes na fase repõem suas cartas:",
      heartsAria: "Corações", shield: "🛡 escudo", pauseAria: "Pausar", paused: "Pausa",
      resume: "Continuar", exitMenu: "Sair para o menu", handAria: "Suas cartas", touchAria: "Controles de toque",
      leftAria: "Esquerda", rightAria: "Direita", downAria: "Baixo (arranque)", jumpAria: "Pular", jumpLabel: "⬆ Pular",
      hint: "Setas ou A/D anda · ESPAÇO pula · ↓ + ESPAÇO carrega o arranque · 1/2/3 usa a carta · P pausa",
      next: "Próxima fase →", repeat: "↻ Repetir fase", menu: "Menu",
      overTitle: "Acabaram os corações 💔", overText: "Não desista! Pegue mais anéis para se proteger e tente de novo.", tryAgain: "Tentar de novo",
      footer: "Corrida de Cartas · feito com a equipe indie · ",
      stars: "Estrelas: {n}/{max}", world1: "Mundo 1", world2: "Mundo 2", finalBoss: "👑 Chefe Final",
      bossSeal: "CHEFE", bonusSeal: "BÓNUS", bonusTitle: "★ Bónus — {name}", levelTitle: "{n}. {name}",
      lockedBonus: "🔒 Vença a Fase 2", lockedPrev: "🔒 Vença a fase anterior",
      hudLevel: "Fase {n} · {name}", hudBonus: "★ Bónus · {name}",
      finishBeat: "Você zerou o jogo! 🏆", finishBonus: "Fase bónus completa! ★", finishWorld2: "Mundo 2 completo!", finishLevel: "Fase completa!",
      detail: "Tempo: {t}s · Anéis: {r}/{total}", detailTotal: " · Estrelas totais: {s}/{max}", detailBossWait: " · Falta o chefe: a Arena do Golem te espera! 👑",
      bossName: "👑 GOLEM DE PEDRA", bossHint: "Use a mola ou as plataformas para subir e pisar na cabeça!",
      bossDown: "O Golem caiu!", bossTwo: "Isso! Faltam 2 pisadas!", bossOne: "Quase! Falta 1 pisada!",
      journey: "✦ Jornada ao Pleroma", journeyTitle: "Jornada ao Pleroma",
      journeyIntro: "12 Chaves fazem você retornar ao Uno — uma por cada fita do DNA humano. Ganhe todas para abrir a Fase Celestial e receber o Selo da 13ª Fita.",
      keysCount: "Chaves: {n}/12", phaseTitle: "Fase {n} · {name}", keyLabel: "Chave {n} · {name}",
      keyWon: "Você ganhou a Chave {n} · {name}! 🗝", keySub: "A fita {n} do seu DNA ilumina-se na hélice.",
      sealWon: "O Selo da 13ª Fita! ✦", sealSub: "Você retorna ao Pleroma, a Fonte.",
      viewJourney: "✦ Ver a Jornada", continueBtn: "Continuar →",
      comingSoon: "Em breve", lockedKey: "🔒 Ganhe a Chave {n}", phaseDone: "Fase {n} completa!",
      phaseLocked: "🔒 Vença o chefe anterior", celestialLocked: "🔒 Ganhe as 12 Chaves",
      serpentName: "🐍 SERPENTE DO RIO", serpentHint: "Pise na cabeça quando ela baixar! A Gota protege dos jatos.",
      serpentDown: "A Serpente recuou!", serpentThree: "Isso! Faltam 3 pisadas!", serpentTwo: "Faltam 2 pisadas!", serpentOne: "Quase! Falta 1 pisada!",
      phoenixName: "🔥 FÉNIX MENOR", phoenixHint: "Apague o escudo de chamas com Gota ou Chuva e pise nela!",
      phoenixDown: "A Fénix caiu!", phoenixFour: "Isso! Faltam 4 pisadas!", phoenixThree: "Faltam 3 pisadas!", phoenixTwo: "Faltam 2 pisadas!", phoenixOne: "Quase! Falta 1 pisada!",
      phoenixShield: "O escudo apagou — pise agora!", phoenixShieldUp: "Escudo aceso — apague com Gota ou Chuva!",
      eagleName: "🦅 ÁGUIA DA TEMPESTADE", eagleHint: "Quebre o escudo de vento com o dash do Vendaval ou do Giro e pise nela!",
      eagleDown: "A Águia caiu!", eagleFour: "Isso! Faltam 4 pisadas!", eagleThree: "Faltam 3 pisadas!", eagleTwo: "Faltam 2 pisadas!", eagleOne: "Quase! Falta 1 pisada!",
      eagleShield: "O escudo quebrou — pise agora!", eagleShieldUp: "Escudo de vento: atravesse com o dash do Vendaval ou do Giro!",
      guardianName: "🔮 GUARDIÃO DE CRISTAL", guardianHint: "Acenda os 2 cristais laterais e pise no núcleo aberto!",
      guardianDown: "O Guardião estilhaçou!", guardianFour: "Isso! Faltam 4 pisadas!", guardianThree: "Faltam 3 pisadas!", guardianTwo: "Faltam 2 pisadas!", guardianOne: "Quase! Falta 1 pisada!",
      guardianOpen: "O núcleo abriu — pise agora!", guardianClosed: "O núcleo fechou — acenda os 2 cristais outra vez!",
      guardianCrystal: "Cristal aceso! Acenda o outro!",
      treeName: "🌳 ÁRVORE ANCIÃ", treeHint: "Faça florir os 2 botões laterais e pise no coração aberto!",
      treeDown: "A Árvore Anciã descansa!", treeFour: "Isso! Faltam 4 pisadas!", treeThree: "Faltam 3 pisadas!", treeTwo: "Faltam 2 pisadas!", treeOne: "Quase! Falta 1 pisada!",
      treeOpen: "O coração floresceu — pise agora!", treeClosed: "O coração fechou — faça florir os 2 botões outra vez!",
      treeBud: "Botão florido! Faça florir o outro!",
      treeSpring: "Primavera: a árvore descansa…", treeSummer: "Verão: ondas de pólen — pule por cima!",
      treeAutumn: "Outono: raízes a erupir — olhe as fendas!", treeWinter: "Inverno: pólen lento — pule por cima!",
      leviName: "🌙 LEVIATÃ LUNAR", leviHint: "Pise na cabeça quando ela baixar — do chão e do teto!",
      leviDown: "O Leviatã recuou para o fundo!", leviFour: "Isso! Faltam 4 pisadas!", leviThree: "Faltam 3 pisadas!", leviTwo: "Faltam 2 pisadas!", leviOne: "Quase! Falta 1 pisada!",
      leviLow: "A cabeça baixou — pise agora!", leviFlip: "A gravidade vai inverter — alcance um refúgio!", leviFlipped: "A gravidade inverteu! Ande no teto!",
      leviSpit: "Ele vai cuspir — os refúgios estão a salvo dos jatos!",
      colossusName: "🔩 COLOSSO DE FERRO", colossusHint: "Pise nos 2 foles para sobreaquecer o núcleo e pise no núcleo-estrela aberto!",
      colossusDown: "O Colosso caiu!", colossusFive: "Isso! Faltam 5 pisadas!", colossusFour: "Faltam 4 pisadas!", colossusThree: "Faltam 3 pisadas!", colossusTwo: "Faltam 2 pisadas!", colossusOne: "Quase! Falta 1 pisada!",
      colossusOpen: "O núcleo sobreaqueceu — pise agora!", colossusClosed: "O núcleo arrefeceu — pise nos 2 foles outra vez!",
      colossusBellows: "Fole bombeado! Bombeie o outro!",
      colossusFist: "O punho vai descer — saia da zona marcada!", colossusSpark: "Faíscas a cair — olhe as marcas!",
      reflexoName: "🪞 O REFLEXO", reflexoHint: "Ele copia você! Atravesse um portal para desincronizá-lo — e pise nele!",
      reflexoDown: "O Reflexo se partiu!", reflexoFour: "Isso! Faltam 4 pisadas!", reflexoThree: "Faltam 3 pisadas!", reflexoTwo: "Faltam 2 pisadas!", reflexoOne: "Quase! Falta 1 pisada!",
      reflexoOpen: "Desincronizado — pise agora!", reflexoClosed: "Ele se recompôs — atravesse um portal outra vez!",
      reflexoSwap: "O espelho vai trocar de lado — alcance chão seguro!", reflexoEcho: "Um eco vem aí — olhe o fantasma!",
      esfingeName: "⏳ ESFINGE DO TEMPO", esfingeHint: "Pise nas estátuas na ordem dos símbolos para abrir o núcleo!",
      esfingeDown: "A Esfinge curva-se ao tempo!", esfingeFive: "Isso! Faltam 5 pisadas!", esfingeFour: "Faltam 4 pisadas!", esfingeThree: "Faltam 3 pisadas!", esfingeTwo: "Faltam 2 pisadas!", esfingeOne: "Quase! Falta 1 pisada!",
      esfingeOpen: "O núcleo abriu — pise agora!", esfingeClosed: "O núcleo fechou — siga os símbolos outra vez!",
      esfingeWrong: "Estátua errada — salte a onda de areia!", esfingeWave: "Onda de areia! Salte ou refugie-se nas estátuas!",
      esfingeGood: "Certo! Continue…", esfingeRepeat: "Veja outra vez — sem castigo!", esfingeFourSymbols: "Agora a sequência tem 4 símbolos!",
      esfingeShow: "Olhe os símbolos acima da cabeça dela…",
      serafimName: "🎵 SERAFIM DO CORO", serafimHint: "Toque os sinos na ordem da melodia para ele descer!",
      serafimDown: "O Serafim curva-se à harmonia!", serafimFive: "Isso! Faltam 5 pisadas!", serafimFour: "Faltam 4 pisadas!", serafimThree: "Faltam 3 pisadas!", serafimTwo: "Faltam 2 pisadas!", serafimOne: "Quase! Falta 1 pisada!",
      serafimOpen: "O halo abriu — pise já!", serafimClosed: "O halo fechou — siga a melodia outra vez!",
      serafimWrong: "Sino errado — desvie da rajada de notas!", serafimVolley: "Rajada de notas! Fique fora das colunas marcadas!",
      serafimWave: "Onda do coro! Salte ou refugie-se nos sinos!",
      serafimGood: "Nota certa! Continue…", serafimRepeat: "Ouça outra vez — sem castigo!", serafimFourNotes: "Agora a melodia tem 4 notas!",
      serafimShow: "Olhe a melodia acima da cabeça dele…",
      detailNextPhase: " · A seguir: Fase {n} · {name}!",
      help8: "<strong>8.</strong> <strong>Jornada ao Pleroma:</strong> vença o chefe de cada fase para ganhar uma <strong>Chave de Retorno ao Uno</strong> (12 Chaves = 12 fitas do DNA). Cada Chave desbloqueia uma carta nova — a Chave 1 desbloqueia a <strong>Correnteza</strong>, a Chave 2 desbloqueia a <strong>Chuva</strong>, a Chave 3 desbloqueia o <strong>Vendaval</strong>, a Chave 4 desbloqueia o <strong>Lume</strong>, a Chave 5 desbloqueia o <strong>Florescer</strong>, a Chave 6 desbloqueia a <strong>Âncora</strong>, a Chave 7 desbloqueia o <strong>Luar</strong>, a Chave 8 desbloqueia a <strong>Estrela Guia</strong>, a Chave 9 desbloqueia o <strong>Reflexo</strong> e a Chave 10 desbloqueia o <strong>Tempo</strong>. Na <strong>Fase 2</strong>, toque pulo repetidamente para <strong>nadares</strong> para cima; junto à superfície, você salta para fora da água.",
      help10: "<strong>10.</strong> Na <strong>Fase 4</strong>: as <strong>rajadas de vento</strong> avisam antes de soprar — espere numa borda segura ou corra contra elas. As <strong>térmicas</strong> sobem você: pule dentro de uma e flutue para cima. As <strong>plataformas de nuvem</strong> seguram você (as temporárias somem — não pare muito, há sempre chão por baixo). A carta <strong>Vendaval</strong> é um dash de ar: use no meio do pulo e <strong>segure o pulo para planar</strong> sobre vãos longos. A <strong>Águia da Tempestade</strong> pousa atrás de um escudo de vento: a cada ciclo aparece um pacote de <strong>Vendaval</strong> ou <strong>Giro Rápido</strong> junto ao poleiro — atravesse o escudo com o dash e pise nela 5 vezes!",
      help9: "<strong>9.</strong> Na <strong>Fase 3</strong>: atravesse os lagos de lava pelas <strong>crostas</strong> (as temporárias <strong>afundam</strong> — não pare!), suba nas <strong>plataformas de calor</strong> com o jato térmico e atravesse as <strong>cortinas de chamas</strong> enquanto estiverem apagadas — ou apague-as com a <strong>Chuva</strong>, que também cria crosta na lava sob você. A <strong>Fénix Menor</strong> pousa atrás de um escudo de chamas: a cada ciclo aparece um pacote de <strong>Gota</strong> ou <strong>Chuva</strong> junto ao poleiro — apague o escudo e pise nela 5 vezes!",
      help11: "<strong>11.</strong> Na <strong>Fase 5</strong>: nas <strong>zonas escuras</strong> você só vê um círculo de luz à sua volta — siga os <strong>anéis e cristais de luz</strong> brilhantes (há sempre chão seguro por baixo). Toque nos <strong>interruptores de cristal</strong> para trocar as plataformas de cristal em pares e abrir portas de cristal. Atravesse os <strong>feixes de luz</strong> enquanto estiverem apagados; os <strong>espelhos</strong> desviam os feixes para cristais-alvo que abrem caminho. Pise nos <strong>ecos de cristal</strong> e eles se partem em fragmentos lentos. A carta <strong>Lume</strong> ilumina o escuro e acende os cristais próximos. O <strong>Guardião de Cristal</strong> só abre o núcleo com os dois cristais laterais acesos — a cada ciclo aparece um pacote de <strong>Lume</strong> junto ao núcleo: acenda os dois cristais e pise no núcleo 5 vezes!",
      help13: "<strong>13.</strong> Na <strong>Fase 7</strong>: as <strong>marés</strong> sobem e descem — na maré baixa você anda no fundo do mar, na maré alta você <strong>nada</strong> (toque pulo para subir e salte para fora junto à superfície) e descanse nas <strong>conchas</strong> secas. A maré a subir e a descer traz uma <strong>corrente</strong> suave. Nas <strong>zonas de gravidade</strong> (faixas brilhantes com setas) a gravidade inverte: você cai para cima e <strong>anda no teto</strong>; toque num <strong>cristal de gravidade</strong> para inverter a zona de volta. Pise nas <strong>medusas lunares</strong> por cima enquanto flutuam. A carta <strong>Âncora</strong> mantém a gravidade normal por 5 segundos e ignora correntes — ela pisca antes de acabar, e a gravidade nunca inverte a meio de um pulo: espera você pousar. O <strong>Leviatã Lunar</strong> inverte a gravidade da arena — ouça o aviso, alcance chão seguro e pise nele dos dois lados!",
      help14: "<strong>14.</strong> Na <strong>Fase 8</strong>: os <strong>tapetes rolantes</strong> levam você (siga as setas — dá sempre para correr contra eles). Os <strong>martelos da forja</strong> avisam com uma sombra crescente antes de esmagar: atravesse por baixo enquanto descansam, ou fique no topo enquanto estiverem recolhidos — há sempre chão seguro ao lado da zona de impacto. As <strong>placas de metal</strong> aquecem em ciclo: atravesse frias, fuja quando brilharem. Atravesse o <strong>metal fundido</strong> pelas crostas, como na lava. Encoste num <strong>carril de íman</strong> e ele leva você — pule para fora quando quiser. A carta <strong>Luar</strong> dá gravidade da lua por 4 segundos: saltos gigantes e queda lenta (ela pisca antes de acabar e nunca te larga a meio do pulo). O <strong>Colosso de Ferro</strong> esmaga com os punhos e faz chover faíscas — pise nos 2 <strong>foles</strong> para sobreaquecer o núcleo, suba na bigorna e pise no núcleo-estrela aberto 6 vezes!",
      help15: "<strong>15.</strong> Na <strong>Fase 9</strong>: os <strong>portais do Véu</strong> vêm em pares da mesma cor — entre num e saia no outro mantendo a velocidade (a <strong>seta</strong> e a <strong>prévia fantasma</strong> mostram onde você vai sair, e as saídas são sempre seguras). Nas <strong>zonas-espelho</strong>, o seu <strong>clone reflexo</strong> copia os seus movimentos ao contrário do outro lado: ele prime <strong>prismas</strong> e pega <strong>anéis prateados</strong> para você — nunca machuca nem bloqueia o caminho. As <strong>plataformas-espelho</strong> só seguram o clone (o contorno prateado está sempre visível, com chão seguro por baixo); a carta <strong>Estrela Guia</strong> faz elas segurarem você também por 6 segundos e acende o portal certo em dourado (ela pisca antes de acabar e nunca te larga a meio do passo). Os prismas trocam os conjuntos de plataformas-espelho e abrem portas de cristal. Pise na <strong>Sentinela do Véu</strong> só enquanto o clone a distrai — ela brilha antes. <strong>O Reflexo</strong> copia cada movimento seu e repete os seus pulos e dashes: atravesse um portal para desincronizá-lo e pise nele 5 vezes — e cuidado com a troca de lado do espelho!",
      help12: "<strong>12.</strong> Na <strong>Fase 6</strong>: as <strong>vinhas que crescem</strong> avisam antes de crescer — fique em pé numa e suba com ela, ou espere uma ponte de vinha estender-se (há sempre chão seguro por baixo). Toque nos <strong>totens de estação</strong> para ciclar primavera → verão → outono → inverno: cada estação faz crescer as suas plataformas (as de inverno são de <strong>gelo</strong> — freia cedo!). Pise nas <strong>sementes</strong> enquanto saltam. A carta <strong>Florescer</strong> faz as vinhas próximas crescerem já e cria uma ponte de folhas sob você. A <strong>Árvore Anciã</strong> só abre o coração com os dois botões laterais floridos — a cada ciclo aparece um pacote de <strong>Florescer</strong> junto ao coração: faça florir os dois botões e pise no coração 5 vezes! Olhe as estações: pule as <strong>ondas de pólen</strong> e desvie das <strong>raízes</strong> onde o chão racha.",
      help16: "<strong>16.</strong> Na <strong>Fase 10</strong>: as <strong>zonas de tempo</strong> mudam o fluxo — dentro de uma faixa de <strong>ampulheta dourada</strong> tudo abranda (os seus pulos cobrem a mesma distância, com muito mais tempo para guiar); dentro de uma faixa <strong>azul</strong> tudo acelera. O fluxo nunca muda a meio de um pulo: espera você pousar, e a borda brilhante avisa antes. Toque numa <strong>ampulheta-interruptor</strong> para inverter a zona entre lento e rápido. As <strong>plataformas de areia</strong> tremem e desmoronam — não pare (elas voltam a crescer e há sempre chão seguro por baixo). Suba e desça nas <strong>dunas móveis</strong> e pise nos <strong>escaravelhos do tempo</strong> enquanto rolam (eles param e piscam antes de virar). A carta <strong>Reflexo</strong> invoca o seu clone espelhado por 6 segundos: ele prime interruptores e pega anéis por você, e nunca machuca nem bloqueia o caminho. A <strong>Esfinge do Tempo</strong> mostra uma sequência de símbolos — pise nas estátuas do <strong>sol, da lua e da estrela</strong> na ordem certa para abrir o núcleo de cristal e pisá-lo 6 vezes! Uma estátua errada manda uma <strong>onda de areia</strong>: salte por cima ou refugie-se nas estátuas. Toque na <strong>runa</strong> para ver a sequência outra vez — sem castigo por esquecer!",
      help17: "<strong>17.</strong> Na <strong>Fase 11</strong>: as <strong>plataformas-nota</strong> surgem e somem ao ritmo de uma melodia — cada nota brilha antes de sumir e mostra o contorno fantasma antes de voltar, e há sempre chão seguro para esperar. Toque num <strong>sino do coro</strong> e uma <strong>ponte de notas</strong> surge brilhando por alguns segundos (ela pulsa antes de sumir). As <strong>colunas de luz</strong> sobem você suavemente: entre, flutue e salte para sair no topo. Pise nos <strong>querubins mensageiros</strong> por cima — em coro eles trocam de altura, mas brilham antes. Atravesse as <strong>notas da pauta do céu</strong> para as tocar (opcional). A carta <strong>Tempo</strong> abranda inimigos, perigos e a própria melodia por 4 segundos enquanto você se move normalmente — ela pisca antes de acabar. O <strong>Serafim do Coro</strong> canta uma melodia — toque os <strong>3 sinos</strong> na ordem certa para ele descer e pise no halo dele 6 vezes! Um sino errado chama uma <strong>rajada de notas</strong>: fique fora das colunas marcadas. Salte as <strong>ondas do coro</strong> ou refugie-se nos sinos, e toque na <strong>runa</strong> para ouvir a melodia outra vez — sem castigo por esquecer!",
    },
    levels: ["Ponte de Blocos", "Pista de Anéis", "Arena Elemental", "Fortaleza Mista", "Neve Escorregadia", "Rio Selvagem", "Vulcão", "Noite Veloz", "Arena do Golem", "Colinas Velozes", "Rio Profundo", "Cascata Alta", "Lago de Névoa", "Foz Luminosa", "Arena da Serpente", "Campos de Cinza", "Fornalha Subterrânea", "Rio de Magma", "Cume Ardente", "Arena da Fénix", "Pico Ventoso", "Correntes do Alto", "Mar de Nuvens", "Crista da Tempestade", "Arena da Águia", "Gruta de Quartzo", "Salão dos Espelhos", "Abismo Silencioso", "Catedral de Cristal", "Arena do Guardião", "Vale das Sementes", "Bosque das Estações", "Rio das Raízes", "Coração da Floresta", "Arena da Árvore Anciã", "Praia da Lua Cheia", "Gruta Invertida", "Mar de Prata", "Templo da Maré", "Arena do Leviatã", "Portas da Forja", "Rio de Metal", "Bigorna Celeste", "Coração da Estrela", "Arena do Colosso", "Galeria dos Véus", "O Outro Lado", "Prismas Partidos", "Salão dos Mil Reflexos", "Arena do Reflexo", "Dunas do Amanhecer", "Templo das Ampulhetas", "Rio de Areia", "Câmara da Esfinge", "Arena da Esfinge", "Escadaria Celeste", "Sinos do Amanhecer", "Rio de Luz", "Catedral do Coro", "Arena do Serafim"],
    phases: ["O Despertar", "Águas Primordiais", "Chamas do Éter", "Ventos do Alto", "Cristais do Silêncio", "Raízes do Mundo", "Marés da Lua", "Forja das Estrelas", "Espelhos do Véu", "Areias do Tempo", "Coro dos Anjos", "Limiar do Uno", "Fase Celestial"],
    keyNames: ["Terra", "Água", "Fogo", "Ar", "Luz", "Vida", "Lua", "Estrela", "Véu", "Tempo", "Harmonia", "Uno"],
    cards: {
      mola: { name: "Salto de Mola", desc: "Pulo gigante na hora" },
      giro: { name: "Giro Rápido", desc: "Dash que derrota inimigos" },
      anel: { name: "Arranque de Anel", desc: "Ganha 5 anéis agora" },
      brasa: { name: "Brasa", desc: "Forma de fogo: derrete gelo" },
      gota: { name: "Gota", desc: "Forma de água: apaga chamas" },
      broto: { name: "Broto", desc: "Cria uma plataforma sob você" },
      evolucao: { name: "Evolução", desc: "Cresce e quebra blocos rachados" },
      bandeira: { name: "Bandeira Alta", desc: "Escudo: ignora o próximo dano" },
      correnteza: { name: "Correnteza", desc: "Impulso de água: atravessa correntes" },
      chuva: { name: "Chuva", desc: "Apaga chamas e cria crosta na lava" },
      vendaval: { name: "Vendaval", desc: "Dash de ar e planar: segure o pulo" },
      lume: { name: "Lume", desc: "Luz intensa: vê no escuro e acende cristais" },
      florescer: { name: "Florescer", desc: "Faz crescer vinhas e pontes de folhas" },
      ancora: { name: "Âncora", desc: "Gravidade normal por 5s: ignora inversão e correntes" },
      luar: { name: "Luar", desc: "Gravidade da lua por 4s: saltos gigantes e queda lenta" },
      estrelaguia: { name: "Estrela Guia", desc: "Plataformas-espelho te seguram por 6s; portais certos brilham dourados" },
      reflexo: { name: "Reflexo", desc: "Invoca o seu reflexo por 6s: prime interruptores e pega anéis" },
      tempo: { name: "Tempo", desc: "Abranda inimigos e perigos por 4s — você move-se normalmente" },
    },
    signs: {
      "Seta direita ou D anda": "Seta direita ou D anda",
      "ESPAÇO pula": "ESPAÇO pula",
      "Pule nos blocos!": "Pule nos blocos!",
      "Pise no inimigo!": "Pise no inimigo!",
      "Anéis protegem você": "Anéis protegem você",
      "Pads azuis dão impulso!": "Pads azuis dão impulso!",
      "Rampa: suba correndo!": "Rampa: suba correndo!",
      "Tecla 1, 2 ou 3 usa a carta": "Tecla 1, 2 ou 3 usa a carta",
      "Pegue a Gota e apague o fogo!": "Pegue a Gota e apague o fogo!",
      "Brasa derrete o gelo": "Brasa derrete o gelo",
      "Broto cria plataforma no buraco": "Broto cria plataforma no buraco",
      "Evolução quebra o bloco rachado": "Evolução quebra o bloco rachado",
      "Gota apaga as chamas": "Gota apaga as chamas",
      "Gelo escorrega! Freie cedo": "Gelo escorrega! Freie cedo",
      "Segure o pulo e suba": "Segure o pulo e suba",
      "Segure o pulo no buraco": "Segure o pulo no buraco",
      "Suba na plataforma móvel": "Suba na plataforma móvel",
      "Gota ignora a correnteza": "Gota ignora a correnteza",
      "Atravesse o rio de novo": "Atravesse o rio de novo",
      "Cuidado com a lava!": "Cuidado com a lava!",
      "Mola lança você pra cima": "Mola lança você pra cima",
      "Brasa atravessa as chamas": "Brasa atravessa as chamas",
      "Giro Rápido atravessa o vão": "Giro Rápido atravessa o vão",
      "Gelo rápido, freia cedo": "Gelo rápido, freia cedo",
      "Mola pra cima!": "Mola pra cima!",
      "Último vão: dash!": "Último vão: dash!",
      "Pise na cabeça do Golem 3 vezes!": "Pise na cabeça do Golem 3 vezes!",
      "Segure ↓ e toque ESPAÇO: arranque!": "Segure ↓ e toque ESPAÇO: arranque!",
      "Ganhe velocidade para fazer o loop!": "Ganhe velocidade para fazer o loop!",
      "Rota de cima é mais rápida!": "Rota de cima é mais rápida!",
      "Pad azul: velocidade pro loop!": "Pad azul: velocidade pro loop!",
      "Molas em cadeia: voe!": "Molas em cadeia: voe!",
      "Nade: toque pulo para subir": "Nade: toque pulo para subir",
      "Corrente forte: Gota ou Correnteza": "Corrente forte: Gota ou Correnteza",
      "Cuidado com o peixe!": "Cuidado com o peixe!",
      "A maré sobe e desce": "A maré sobe e desce",
      "Suba nadando pela cascata": "Suba nadando pela cascata",
      "Névoa: siga os anéis": "Névoa: siga os anéis",
      "A corrente ajuda aqui": "A corrente ajuda aqui",
      "Último trecho: tudo junto!": "Último trecho: tudo junto!",
      "Pise na cabeça da Serpente 4 vezes!": "Pise na cabeça da Serpente 4 vezes!",
      "Lava não se nada!": "Lava não se nada!",
      "Crosta temporária afunda: não pare!": "Crosta temporária afunda: não pare!",
      "Plataforma de calor sobe com o jato": "Plataforma de calor sobe com o jato",
      "Cortina apagada: atravesse!": "Cortina apagada: atravesse!",
      "Chuva apaga as chamas": "Chuva apaga as chamas",
      "Cuidado com a brasa viva!": "Cuidado com a brasa viva!",
      "Pise na Fénix 5 vezes!": "Pise na Fénix 5 vezes!",
      "Apaga o escudo com Gota ou Chuva — depois pisa!": "Apaga o escudo com Gota ou Chuva — depois pisa!",
      "Gota ou Chuva apaga o escudo": "Gota ou Chuva apaga o escudo",
      "Rajada de vento: espere o aviso!": "Rajada de vento: espere o aviso!",
      "Térmica sobe: pule e flutue!": "Térmica sobe: pule e flutue!",
      "Nuvem segura você": "Nuvem segura você",
      "Vendaval: segure o pulo e plane!": "Vendaval: segure o pulo e plane!",
      "Rajada contra: corra com força!": "Rajada contra: corra com força!",
      "Térmica: pule dentro dela!": "Térmica: pule dentro dela!",
      "Nuvem some: não pare muito!": "Nuvem some: não pare muito!",
      "Vendaval: plane sobre o vão!": "Vendaval: plane sobre o vão!",
      "Vento ajuda nas nuvens": "Vento ajuda nas nuvens",
      "Pise na Águia 5 vezes!": "Pise na Águia 5 vezes!",
      "Quebra o escudo com Vendaval ou Giro — depois pisa!": "Quebra o escudo com Vendaval ou Giro — depois pisa!",
      "Toque no cristal para trocar as plataformas!": "Toque no cristal para trocar as plataformas!",
      "Escuro: siga os anéis e cristais de luz": "Escuro: siga os anéis e cristais de luz",
      "Lume ilumina o caminho": "Lume ilumina o caminho",
      "Feixe aceso magoa: atravesse apagado!": "Feixe aceso magoa: atravesse apagado!",
      "Espelho desvia o feixe para o cristal-alvo": "Espelho desvia o feixe para o cristal-alvo",
      "Eco de cristal: pise e ele se parte!": "Eco de cristal: pise e ele se parte!",
      "Lume acende cristais próximos": "Lume acende cristais próximos",
      "Siga os anéis: há chão seguro no escuro": "Siga os anéis: há chão seguro no escuro",
      "Interruptores em cadeia: um abre o próximo": "Interruptores em cadeia: um abre o próximo",
      "Pise no núcleo do Guardião 5 vezes!": "Pise no núcleo do Guardião 5 vezes!",
      "Acende os 2 cristais e pise no núcleo aberto!": "Acende os 2 cristais e pise no núcleo aberto!",
      "Vinha cresce: suba nela!": "Vinha cresce: suba nela!",
      "Toque no totem para mudar a estação!": "Toque no totem para mudar a estação!",
      "Florescer faz a vinha crescer já": "Florescer faz a vinha crescer já",
      "Cuidado com a semente saltadora!": "Cuidado com a semente saltadora!",
      "Ponte de vinha: espere crescer!": "Ponte de vinha: espere crescer!",
      "Inverno: plataforma de gelo, freia cedo!": "Inverno: plataforma de gelo, freia cedo!",
      "Cada estação tem a sua plataforma": "Cada estação tem a sua plataforma",
      "Raízes por baixo: há chão seguro": "Raízes por baixo: há chão seguro",
      "Tudo junto: vinha, estação e sementes!": "Tudo junto: vinha, estação e sementes!",
      "Pise no coração da Árvore 5 vezes!": "Pise no coração da Árvore 5 vezes!",
      "Faz florir os 2 botões e pisa no coração aberto!": "Faz florir os 2 botões e pisa no coração aberto!",
      "A maré sobe e desce — espere no refúgio": "A maré sobe e desce — espere no refúgio",
      "Na faixa violeta, você cai para cima!": "Na faixa violeta, você cai para cima!",
      "Conchas são refúgio seco": "Conchas são refúgio seco",
      "Toque no cristal para inverter a gravidade": "Toque no cristal para inverter a gravidade",
      "Um cristal por zona: toque de novo para desfazer": "Um cristal por zona: toque de novo para desfazer",
      "Pise na medusa por cima!": "Pise na medusa por cima!",
      "A corrente empurra: use a Âncora": "A corrente empurra: use a Âncora",
      "Pise no Leviatã 5 vezes — dos dois lados!": "Pise no Leviatã 5 vezes — dos dois lados!",
      "Quando a arena piscar, a gravidade vai inverter!": "Quando a arena piscar, a gravidade vai inverter!",
      "A Âncora ignora a inversão": "A Âncora ignora a inversão",
      "Refúgios estão a salvo dos jatos": "Refúgios estão a salvo dos jatos",
      "Tapete rolante: ele te leva — ou corre contra ele!": "Tapete rolante: ele te leva — ou corre contra ele!",
      "Martelo da forja: espera a sombra e atravessa!": "Martelo da forja: espera a sombra e atravessa!",
      "Fique no topo do martelo enquanto ele descansa!": "Fique no topo do martelo enquanto ele descansa!",
      "Placa de metal: atravessa fria, foge quando brilhar!": "Placa de metal: atravessa fria, foge quando brilhar!",
      "Metal fundido não se nada!": "Metal fundido não se nada!",
      "Carril de íman: encosta e ele te leva!": "Carril de íman: encosta e ele te leva!",
      "Pule do carril quando quiser!": "Pule do carril quando quiser!",
      "Luar: gravidade da lua, saltos gigantes!": "Luar: gravidade da lua, saltos gigantes!",
      "Tudo junto: tapete, martelo, placa e carril!": "Tudo junto: tapete, martelo, placa e carril!",
      "Pise nos 2 foles e pise no núcleo do Colosso 6 vezes!": "Pise nos 2 foles e pise no núcleo do Colosso 6 vezes!",
      "Portais do Véu: entra num e sai no par da mesma cor!": "Portais do Véu: entra num e sai no par da mesma cor!",
      "A seta mostra onde vais sair!": "A seta mostra onde vais sair!",
      "Zona-espelho: o teu reflexo copia-te ao contrário!": "Zona-espelho: o teu reflexo copia-te ao contrário!",
      "O reflexo prime os prismas do outro lado!": "O reflexo prime os prismas do outro lado!",
      "Prismas trocam as plataformas-espelho de conjunto!": "Prismas trocam as plataformas-espelho de conjunto!",
      "Estrela Guia: as plataformas-espelho seguram-te por 6s!": "Estrela Guia: as plataformas-espelho seguram-te por 6s!",
      "Atravessa o portal: a zona-espelho está do outro lado!": "Atravessa o portal: a zona-espelho está do outro lado!",
      "Sentinela do Véu: só é pisável quando o reflexo a distrai!": "Sentinela do Véu: só é pisável quando o reflexo a distrai!",
      "O Reflexo copia-te! Atravessa um portal para o desincronizar — e pisa-o!": "O Reflexo copia-te! Atravessa um portal para o desincronizar — e pisa-o!",
      "Núcleo aberto: pise já!": "Núcleo aberto: pise já!",
      "Os punhos marcam o chão: sai da sombra!": "Os punhos marcam o chão: sai da sombra!",
      "Faíscas caem do céu: olha as marcas!": "Faíscas caem do céu: olha as marcas!",
      "Ampulheta dourada: o tempo abranda — saltos com calma!": "Ampulheta dourada: o tempo abranda — saltos com calma!",
      "Ampulheta azul: o tempo acelera!": "Ampulheta azul: o tempo acelera!",
      "Areia desmorona: não pares!": "Areia desmorona: não pares!",
      "Ampulheta-interruptor: toca para inverter o tempo da zona!": "Ampulheta-interruptor: toca para inverter o tempo da zona!",
      "Reflexo: o teu clone prime interruptores e pega anéis!": "Reflexo: o teu clone prime interruptores e pega anéis!",
      "Reflexo: o clone prime a ampulheta por ti!": "Reflexo: o clone prime a ampulheta por ti!",
      "Dunas móveis: sobe e desce com elas!": "Dunas móveis: sobe e desce com elas!",
      "Escaravelho do tempo: pisa-o quando ele virar!": "Escaravelho do tempo: pisa-o quando ele virar!",
      "Tudo junto: tempo, areia, dunas e escaravelhos!": "Tudo junto: tempo, areia, dunas e escaravelhos!",
      "Esfinge: pisa as estátuas na ordem dos símbolos!": "Esfinge: pisa as estátuas na ordem dos símbolos!",
      "Onda de areia: salta ou refugia-te nas estátuas!": "Onda de areia: salta ou refugia-te nas estátuas!",
      "A runa repete os símbolos — sem castigo!": "A runa repete os símbolos — sem castigo!",
      "Notas brilham antes de sumir: espera a tua nota!": "Notas brilham antes de sumir: espera a tua nota!",
      "A melodia repete-se: há sempre chão seguro para esperar": "A melodia repete-se: há sempre chão seguro para esperar",
      "Sino do coro: toca para fazer surgir a ponte de notas!": "Sino do coro: toca para fazer surgir a ponte de notas!",
      "A ponte dura pouco: atravessa sem parar!": "A ponte dura pouco: atravessa sem parar!",
      "Coluna de luz: entra e sobe — salta para sair no topo!": "Coluna de luz: entra e sobe — salta para sair no topo!",
      "Querubim mensageiro: pisa-o por cima!": "Querubim mensageiro: pisa-o por cima!",
      "No coro, os querubins trocam de altura: olha o brilho!": "No coro, os querubins trocam de altura: olha o brilho!",
      "Pauta do céu: atravessa as notas para as tocar (opcional)!": "Pauta do céu: atravessa as notas para as tocar (opcional)!",
      "Tempo: abranda inimigos e perigos por 4s!": "Tempo: abranda inimigos e perigos por 4s!",
      "Tudo junto: notas, sinos, luz e querubins!": "Tudo junto: notas, sinos, luz e querubins!",
      "Serafim: toca os sinos na ordem da melodia!": "Serafim: toca os sinos na ordem da melodia!",
      "Rajada de notas: fica fora das colunas marcadas!": "Rajada de notas: fica fora das colunas marcadas!",
      "Onda do coro: salta ou refugia-te nos sinos!": "Onda do coro: salta ou refugia-te nos sinos!",
      "A runa repete a melodia — sem castigo!": "A runa repete a melodia — sem castigo!"
},
  },
};
function normalizeLang(l) { return l === "pt" ? "pt" : "en"; }
function tr(lang, key, vars) {
  const table = (I18N[normalizeLang(lang)] || I18N.en).ui;
  let out = table[key] != null ? table[key] : (I18N.en.ui[key] || key);
  if (vars) for (const k of Object.keys(vars)) out = out.split("{" + k + "}").join(String(vars[k]));
  return out;
}
function levelName(lang, idx) { return I18N[normalizeLang(lang)].levels[idx] || LEVELS[idx].nome; }
function cardName(lang, id) { const c = I18N[normalizeLang(lang)].cards[id]; return c ? c.name : CARDS[id].nome; }
function cardDesc(lang, id) { const c = I18N[normalizeLang(lang)].cards[id]; return c ? c.desc : CARDS[id].desc; }
function signText(lang, texto) { const m = I18N[normalizeLang(lang)].signs; return (m && m[texto]) || texto; }
function phaseName(lang, i) { return (I18N[normalizeLang(lang)].phases || [])[i] || (PHASES[i] ? PHASES[i].nome : ""); }
function keyName(lang, i) { return (I18N[normalizeLang(lang)].keyNames || [])[i] || ""; }


// ---------------- Construção das fases ----------------
function P(x, y, w, h, type, surface) {
  // Defesa: P(x,y,w,"solid","gelo") (altura omitida) deslocava os argumentos —
  // h="solid" tornava a plataforma não-sólida e fazia o canvas lançar ao desenhar.
  if (typeof h === "string") { surface = type; type = h; h = 22; }
  if (!Number.isFinite(h) || h <= 0) h = 22;
  if (!Number.isFinite(x)) x = 0;
  if (!Number.isFinite(y)) y = 0;
  if (!Number.isFinite(w) || w <= 0) w = 22;
  const TIPOS = { solid: 1, movel: 1, gelo: 1, fogo: 1, cortina: 1, rachado: 1, vinha: 1, crosta: 1, calor: 1, nuvem: 1, cristal: 1, porta: 1, concha: 1, tapete: 1, forja: 1, prensa: 1, espelho: 1, areia: 1, duna: 1, nota: 1 };
  if (!TIPOS[type]) type = "solid";
  if (surface !== "gelo") surface = null;
  return { x, y, w, h, type, surface };
}
function MV(x, y, w, dx, dy, period) { return { x, y, w, h: 20, type: "movel", surface: null, dx: dx || 0, dy: dy || 0, period: period || 3.4, phase: 0 }; }
// Crosta de pedra arrefecida sobre a lava: permanente ou temporária (afunda
// após CRUST_SINK segundos em pé e regenera). y = topo da crosta.
function CR(x, y, w) { return { x, y, w, h: 16, type: "crosta", surface: null, temp: false }; }
function CRT(x, y, w) { return { x, y, w, h: 16, type: "crosta", surface: null, temp: true }; }
// Plataforma de calor: y = posição em baixo; sobe `rise` px com o jato térmico.
function HT(x, y, w, rise, phase) { return { x, y, w, h: 20, type: "calor", surface: null, rise: rise || 150, phase: phase || 0 }; }
// Plataforma de nuvem: sólida; a temporária dissipa após CLOUD_STAND em pé.
function NU(x, y, w) { return { x, y, w, h: 18, type: "nuvem", surface: null, temp: false }; }
function NUT(x, y, w) { return { x, y, w, h: 18, type: "nuvem", surface: null, temp: true }; }
// Plataforma de cristal: ativa quando o estado do grupo == activeWhen; os
// pares alternam com o interruptor (a inativa fica como contorno fantasma).
function CRYS(x, y, w, group, activeWhen) { return { x, y, w, h: 20, type: "cristal", surface: null, group, activeWhen: !!activeWhen }; }
// Porta de cristal: bloqueia até o grupo acender (interruptor ou cristal-alvo).
function DOOR(x, y, w, h, group) { return { x, y, w, h, type: "porta", surface: null, group }; }
// Fase 6: vinha que sobe de baseY até y (elevador orgânico) e vinha que se
// estende de stubW até w (ponte). phase desloca o ciclo (0..1).
function VG(x, y, w, baseY, phase) { return { x, y, w, h: 20, type: "vinhaG", surface: null, mode: "up", baseY, phase: phase || 0 }; }
function VO(x, y, w, stubW, phase) { return { x, y, w, h: 20, type: "vinhaG", surface: null, mode: "out", stubW: stubW || 48, phase: phase || 0 }; }
// Plataforma de estação: sólida só quando o grupo está na sua estação
// (totens ciclam primavera→verão→outono→inverno); inverno = superfície gelada.
function EST(x, y, w, group, season) { return { x, y, w, h: 22, type: "estacao", surface: season === "inverno" ? "gelo" : null, group, season }; }
// Fase 7: concha de maré — sólida sempre (refúgio seco em maré alta).
function CON(x, y, w) { return { x, y, w, h: 20, type: "concha", surface: null }; }
// Fase 8: tapete rolante (empurra na direção dir), placa-forja (aquece em
// ciclo; phase 0 ou 0,5) e prensa-martelo (y = topo recolhido; floorY = chão
// esmagado). A prensa é sólida: topo pisável recolhida, transporta quem está
// em cima ao descer/subir.
function TAP(x, y, w, dir, speed) { return { x, y, w, h: 22, type: "tapete", surface: null, dir: dir === -1 ? -1 : 1, speed: speed || FORGE.BELT_SPEED }; }
function FORJA(x, y, w, phase) { return { x, y, w, h: 20, type: "forja", surface: null, phase: phase || 0 }; }
function PRESS(x, floorY, phase) { return { x, y: floorY - FORGE.PRESS_DROP - FORGE.PRESS_H, w: FORGE.PRESS_W, h: FORGE.PRESS_H, type: "prensa", surface: null, floorY, phase: phase || 0 }; }
// Fase 9: plataforma-espelho (sólida para o clone; para a Faísca só com a
// Estrela Guia — ou no lado «real» da arena, ESPX), portal do Véu (par por
// cor; y = topo, assenta VEIL.PORTAL_H acima da plataforma), zona-espelho
// (axis = eixo vertical do clone) e prisma (interruptor pressível dos dois
// lados; y = topo da plataforma onde assenta).
function ESP(x, y, w, group, activeWhen) { return { x, y, w, h: VEIL.ESPELHO_H, type: "espelho", surface: null, group: group || "veu", activeWhen: !!activeWhen }; }
function ESPX(x, y, w, side) { return { x, y, w, h: VEIL.ESPELHO_H, type: "espelho", surface: null, group: "lado", activeWhen: side === "R", swapSide: side }; }
function POR(x, y, pair, cor) { return { x, y, w: VEIL.PORTAL_W, h: VEIL.PORTAL_H, pair, cor: cor || "prata" }; }
function ZE(x, w, axis) { return { x, y: 0, w, h: PHYS.WORLD_H, axis }; }
function PRI(x, y, group) { return { x, y, group }; }
// Fase 10: plataforma de areia (treme aos 0,6s, desmorona aos 1,2s em pé e
// regenera em 2,5s — tempos no fluxo local), duna móvel (sobe `rise` px em
// ciclo lento com relógio próprio de fluxo), zona de fluxo (faixa x..x+w,
// fluxo "lento"|"rapido"), ampulheta-interruptor (y = topo da plataforma onde
// assenta; inverte a zona `zone`) e plataforma-estátua da arena (sólida com
// símbolo 0=sol, 1=lua, 2=estrela).
function AREIA(x, y, w) { return { x, y, w, h: TIME.AREIA_H, type: "areia", surface: null }; }
function DUNA(x, y, w, rise, phase) { return { x, y, w, h: TIME.DUNE_H, type: "duna", surface: null, rise: rise || 120, phase: phase || 0 }; }
function ZF(x, w, fluxo) { return { x, y: 0, w, h: PHYS.WORLD_H, fluxo: fluxo === "rapido" ? "rapido" : "lento" }; }
function AMP(x, y, zone) { return { x, y, zone: zone || 0 }; }
function ESTATUA(x, y, w, sym) { return { x, y, w, h: 20, type: "solid", surface: null, estatua: sym }; }
// Fase 11: nota melódica (surge na batida `beat` por `beats` batidas do ciclo
// de 8, no relógio do mundo), nota de ponte (surge com o sino `bell`), sino
// do coro (x, y = topo da plataforma onde assenta), plataforma-sino da arena
// (sino: 0 grave, 1 médio, 2 agudo), coluna de luz ascendente e pauta do céu.
function NOTA(x, y, w, note, beat, beats) { return { x, y, w, h: 18, type: "nota", surface: null, note, beat, beats }; }
function PONTE(x, y, w, note, bell) { return { x, y, w, h: 18, type: "nota", surface: null, note, bridge: true, bell }; }
function SINO(x, y, note) { return { x, y, note: note || 0 }; }
function SINO_PLAT(x, y, w, sym) { return { x, y, w, h: 20, type: "solid", surface: null, sino: sym }; }
function LUZ(x, y, w, h) { return { x, y, w, h }; }
function PAUTA(x, y, note) { return { x, y, note }; }
function ringLine(x, y, n, dx) { const r = []; for (let i = 0; i < n; i++) r.push({ x: x + i * (dx || 34), y }); return r; }
function ringArc(x, y, n, span, height) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : i / (n - 1);
    r.push({ x: x + t * span, y: y - Math.sin(t * Math.PI) * height });
  }
  return r;
}
function ringLoop(cx, cy, r, n) { // trilha de anéis a acompanhar a volta do loop
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = Math.PI * 0.5 - (i / n) * Math.PI * 2;
    out.push({ x: Math.round(cx + (r - 26) * Math.cos(a)), y: Math.round(cy + (r - 26) * Math.sin(a)) });
  }
  return out;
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
      P(1100, 460, 740, 80),
    ],
    rota: [0, 1, 2, 3, 4, 5, 6, 7, 8],
    rotas: { alta: [0, 1, 2, 3, 4, 5, 6, 7, 8], baixa: [0, 1, 9, 5, 6, 7, 8] },
    rampas: [{ x1: 1080, y1: 460, x2: 1200, y2: 398 }],
    aneis: [].concat(ringArc(600, 430, 5, 200, 60), ringLine(760, 420, 6), ringArc(1320, 380, 5, 220, 60), ringLine(1920, 420, 6), ringArc(2340, 430, 5, 220, 70), ringArc(2560, 400, 5, 220, 60), ringLine(2920, 420, 6), ringArc(1090, 448, 5, 130, 52)),
    inimigos: [{ x: 2100, y: 434, alcance: 140 }, { x: 3050, y: 434, alcance: 120 }],
    espinhos: [], checkpoints: [{ x: 1900, y: 460 }], pacotes: [{ x: 1455, y: 304, give: null }],
    placas: [{ x: 150, y: 460, texto: "Pads azuis dão impulso!" }, { x: 990, y: 460, texto: "Rampa: suba correndo!" }, { x: 1150, y: 460, texto: "Tecla 1, 2 ou 3 usa a carta" }],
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
  // ---------------- MUNDO 2 ----------------
  {
    nome: "Neve Escorregadia", tema: "neve", par: 110, largura: 3600,
    plataformas: [
      P(0, 460, 700, 80), P(760, 460, 560, 80, "solid", "gelo"), P(1380, 460, 1060, 80),
      P(1680, 420, 230), P(1950, 375, 230), P(2220, 405, 250, 22, "solid", "gelo"),
      P(2440, 460, 700, 80, "solid", "gelo"), P(3230, 460, 370, 80),
    ],
    rota: [0, 1, 2, 3, 4, 5, 6, 7],
    aneis: [].concat(ringLine(200, 420, 4), ringArc(700, 430, 4, 120, 40), ringLine(900, 420, 5), ringArc(1640, 430, 5, 200, 60), ringLine(2260, 365, 4), ringLine(2600, 420, 6), ringArc(3140, 430, 5, 180, 50), ringLine(3300, 420, 4)),
    inimigos: [{ x: 1050, y: 434, alcance: 120 }, { x: 3350, y: 434, alcance: 90 }],
    espinhos: [{ x: 1570, y: 446, w: 56 }],
    checkpoints: [{ x: 1420, y: 460 }, { x: 1980, y: 375 }, { x: 2480, y: 460 }],
    pacotes: [{ x: 2040, y: 335, give: null }],
    placas: [
      { x: 180, y: 460, texto: "Gelo escorrega! Freie cedo" },
      { x: 1660, y: 460, texto: "Segure o pulo e suba" },
      { x: 2500, y: 460, texto: "Segure o pulo no buraco" },
    ],
    pads: [], barreiras: [], coracoes: [{ x: 1600, y: 420 }, { x: 2300, y: 365 }],
    perigos: [], molas: [], correntes: [],
    bandeira: { x: 3520, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Rio Selvagem", tema: "rio", par: 130, largura: 3700,
    plataformas: [
      P(0, 460, 600, 80), MV(640, 430, 120, 220, 0, 3.2), P(1020, 460, 320, 80),
      MV(1400, 440, 110, 0, -160, 3.6), P(1580, 300, 170), P(1820, 380, 150),
      P(2040, 460, 430, 80), MV(2540, 420, 120, 300, 0, 4.4), P(3020, 460, 680, 80),
    ],
    rota: [0, 1, 2, 3, 4, 5, 6, 7, 8],
    aneis: [].concat(ringLine(200, 420, 4), ringArc(620, 420, 5, 260, 50), ringLine(1060, 420, 4), ringArc(1380, 380, 5, 200, 80), ringLine(2100, 420, 5), ringArc(2480, 420, 6, 320, 50), ringLine(3150, 420, 5)),
    inimigos: [{ x: 2200, y: 434, alcance: 120 }, { x: 3300, y: 434, alcance: 110 }],
    espinhos: [],
    checkpoints: [{ x: 1120, y: 460 }, { x: 1620, y: 300 }, { x: 2080, y: 460 }],
    pacotes: [{ x: 1050, y: 420, give: "gota" }, { x: 1660, y: 260, give: null }, { x: 3060, y: 420, give: "gota" }],
    placas: [
      { x: 140, y: 460, texto: "Suba na plataforma móvel" },
      { x: 1030, y: 460, texto: "Gota ignora a correnteza" },
      { x: 2070, y: 460, texto: "Atravesse o rio de novo" },
    ],
    pads: [], barreiras: [], coracoes: [{ x: 1895, y: 340 }],
    perigos: [
      { x: 600, y: 505, w: 420, h: 115, tipo: "agua" },
      { x: 1340, y: 505, w: 240, h: 115, tipo: "agua" },
      { x: 2470, y: 505, w: 550, h: 115, tipo: "agua" },
    ],
    molas: [],
    correntes: [
      { x: 1090, y: 370, w: 220, h: 90, forca: -110 },
      { x: 3120, y: 370, w: 260, h: 90, forca: 120 },
    ],
    bandeira: { x: 3620, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Vulcão", tema: "vulcao", par: 140, largura: 3800,
    plataformas: [
      P(0, 460, 650, 80), P(760, 420, 120), P(950, 380, 120), P(1140, 420, 120),
      P(1330, 460, 520, 80), P(1920, 300, 160), P(2150, 360, 140),
      P(2360, 460, 440, 80), { x: 2620, y: 280, w: 36, h: 180, type: "cortina", surface: null },
      P(2870, 420, 130), P(3070, 460, 730, 80), P(3320, 300, 150),
    ],
    rota: [0, 1, 2, 3, 4, 5, 6, 7, 9, 10],
    rotaNecessita: { 4: "spring" }, // da plataforma 4 para a 5: só com a mola
    aneis: [].concat(ringLine(200, 420, 4), ringArc(700, 420, 6, 360, 70), ringLine(1400, 420, 5), ringArc(1860, 380, 5, 180, 110), ringLine(2430, 420, 4), ringArc(2810, 430, 5, 200, 50), ringLine(3150, 420, 5)),
    inimigos: [{ x: 1500, y: 434, alcance: 120 }, { x: 3250, y: 434, alcance: 110 }],
    espinhos: [],
    checkpoints: [{ x: 1370, y: 460 }, { x: 2400, y: 460 }, { x: 3110, y: 460 }],
    pacotes: [{ x: 1000, y: 340, give: null }, { x: 2500, y: 420, give: "brasa" }],
    placas: [
      { x: 140, y: 460, texto: "Cuidado com a lava!" },
      { x: 1650, y: 460, texto: "Mola lança você pra cima" },
      { x: 2420, y: 460, texto: "Brasa atravessa as chamas" },
    ],
    pads: [], barreiras: [{ x: 2620, card: "brasa" }], coracoes: [{ x: 3395, y: 262 }],
    perigos: [
      { x: 650, y: 505, w: 680, h: 115, tipo: "lava" },
      { x: 1850, y: 505, w: 70, h: 115, tipo: "lava" },
      { x: 2080, y: 505, w: 280, h: 115, tipo: "lava" },
      { x: 2800, y: 505, w: 270, h: 115, tipo: "lava" },
    ],
    molas: [{ x: 1800, y: 460 }, { x: 3220, y: 460 }],
    correntes: [],
    bandeira: { x: 3720, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Noite Veloz", tema: "noite", par: 160, largura: 4300,
    plataformas: [
      P(0, 460, 550, 80), P(810, 460, 300, 80), P(1190, 460, 320, 80, "solid", "gelo"),
      P(1590, 460, 250, 80), MV(1900, 430, 120, 260, 0, 3.4), P(2320, 460, 360, 80),
      P(2750, 290, 160), P(2970, 350, 140), P(3180, 460, 500, 80), P(3920, 460, 380, 80),
    ],
    rota: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    rotaNecessita: { 0: "dash", 5: "spring", 8: "dash" },
    aneis: [].concat(ringLine(160, 420, 4), ringArc(560, 430, 6, 260, 60), ringLine(1240, 420, 5), ringArc(1850, 420, 6, 320, 50), ringArc(2680, 380, 5, 180, 110), ringLine(3260, 420, 6), ringArc(3680, 432, 6, 250, 84), ringLine(3980, 420, 4), ringArc(1180, 424, 5, 300, 36)),
    inimigos: [{ x: 950, y: 434, alcance: 90 }, { x: 2450, y: 434, alcance: 100 }, { x: 3350, y: 434, alcance: 100 }],
    espinhos: [{ x: 1700, y: 446, w: 70 }],
    checkpoints: [{ x: 1620, y: 460 }, { x: 2360, y: 460 }, { x: 3220, y: 460 }],
    pacotes: [
      { x: 460, y: 420, give: "giro" }, { x: 2820, y: 250, give: null }, { x: 3560, y: 420, give: "giro" },
    ],
    placas: [
      { x: 130, y: 460, texto: "Giro Rápido atravessa o vão" },
      { x: 1210, y: 460, texto: "Gelo rápido, freia cedo" },
      { x: 2520, y: 460, texto: "Mola pra cima!" },
      { x: 3240, y: 460, texto: "Último vão: dash!" },
    ],
    pads: [{ x: 3300, y: 452, w: 70 }, { x: 3460, y: 452, w: 70 }],
    barreiras: [], coracoes: [{ x: 3040, y: 312 }],
    perigos: [], molas: [{ x: 2620, y: 460 }], correntes: [],
    rampas: [{ x1: 3680, y1: 460, x2: 3800, y2: 400 }],
    bandeira: { x: 4220, y: 460 }, inicio: { x: 60, y: 420 },
  },
  // ---------------- CHEFE FINAL ----------------
  {
    nome: "Arena do Golem", tema: "golem", par: 180, largura: 960,
    plataformas: [
      P(0, 460, 960, 80), P(60, 350, 170), P(730, 330, 170), P(400, 210, 160),
    ],
    rota: [0],
    // anéis com respawn: nunca ficar sem escudo durante a luta
    aneis: [].concat(ringLine(300, 420, 2), ringLine(626, 420, 2), ringLine(120, 314, 2), ringLine(790, 294, 2), ringLine(460, 174, 2))
      .map((r) => ({ x: r.x, y: r.y, respawn: 6 })),
    inimigos: [], espinhos: [],
    checkpoints: [{ x: 70, y: 460 }],
    pacotes: [
      { x: 145, y: 314, give: "gota" }, { x: 815, y: 294, give: "mola" }, { x: 430, y: 420, give: "bandeira" },
    ],
    placas: [
      { x: 210, y: 460, texto: "Pise na cabeça do Golem 3 vezes!" },
    ],
    pads: [], barreiras: [], coracoes: [{ x: 480, y: 170 }],
    perigos: [], molas: [{ x: 480, y: 460 }], correntes: [],
    boss: { x: 640 },
    bandeira: { x: 480, y: 460 }, inicio: { x: 50, y: 420 },
  },
  // ---------------- FASE BÓNUS (desbloqueia ao vencer a Fase 2) ----------------
  {
    nome: "Colinas Velozes", tema: "colinas", par: 120, largura: 5420,
    bonus: true, unlockAfter: 1,
    plataformas: [
      P(0, 460, 500, 80), P(760, 540, 500, 80), P(1520, 460, 420, 80),
      P(1940, 540, 900, 80), P(2260, 300, 170), P(2500, 260, 150), P(2720, 180, 150),
      P(3040, 460, 500, 80), P(3800, 540, 420, 80), P(4240, 330, 150), P(4440, 190, 150),
      P(4220, 540, 700, 80), P(5120, 460, 300, 80), P(4720, 300, 150),
    ],
    rota: [0, 1, 2, 3, 7, 8, 11, 12],
    rotas: { alta: [0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 13, 12], baixa: [0, 1, 2, 3, 7, 8, 11, 12] },
    rotasNecessita: { alta: { 4: "spring", 7: "spring", 8: "spring" } },
    rampas: [
      { x1: 500, y1: 460, x2: 760, y2: 540 }, { x1: 1260, y1: 540, x2: 1520, y2: 460 },
      { x1: 1940, y1: 460, x2: 2140, y2: 380 }, { x1: 2840, y1: 540, x2: 3040, y2: 460 },
      { x1: 3540, y1: 460, x2: 3800, y2: 540 }, { x1: 4920, y1: 540, x2: 5120, y2: 460 },
    ],
    loops: [{ cx: 1750, cy: 380, r: 80 }, { cx: 3300, cy: 380, r: 80 }],
    aneis: [].concat(
      ringLine(180, 420, 4), ringArc(510, 452, 6, 250, 30), ringLine(820, 500, 5),
      ringArc(1270, 532, 5, 240, 44), ringLoop(1750, 380, 80, 8), ringLine(2050, 500, 5),
      ringArc(1950, 452, 5, 220, 70), ringLine(2290, 262, 4), ringArc(2440, 262, 5, 300, 90),
      ringLine(2750, 142, 3), ringLoop(3300, 380, 80, 8), ringArc(3550, 452, 6, 250, 30),
      ringLine(3860, 500, 4), ringArc(4160, 500, 5, 160, 190), ringArc(4310, 292, 5, 160, 110),
      ringLine(4280, 500, 5), ringLine(5160, 420, 4)
    ),
    inimigos: [{ x: 2300, y: 514, alcance: 120 }, { x: 3460, y: 434, alcance: 50 }],
    espinhos: [],
    checkpoints: [{ x: 1560, y: 460 }, { x: 3080, y: 460 }, { x: 3840, y: 540 }, { x: 4260, y: 540 }],
    pacotes: [
      { x: 420, y: 420, give: "giro" }, { x: 2330, y: 262, give: null }, { x: 4780, y: 262, give: null },
    ],
    placas: [
      { x: 160, y: 460, texto: "Segure ↓ e toque ESPAÇO: arranque!" },
      { x: 1585, y: 460, texto: "Ganhe velocidade para fazer o loop!" },
      { x: 1990, y: 540, texto: "Rota de cima é mais rápida!" },
      { x: 3060, y: 460, texto: "Pad azul: velocidade pro loop!" },
      { x: 3870, y: 540, texto: "Molas em cadeia: voe!" },
    ],
    pads: [{ x: 3100, y: 452, w: 70 }],
    barreiras: [], coracoes: [{ x: 2795, y: 142 }],
    perigos: [], molas: [{ x: 2560, y: 260 }, { x: 4150, y: 540 }, { x: 4300, y: 330 }], correntes: [],
    bandeira: { x: 5320, y: 460 }, inicio: { x: 60, y: 420 },
  },
  // ---------------- FASE 2 · ÁGUAS PRIMORDIAIS ----------------
  {
    nome: "Rio Profundo", tema: "riofundo", par: 150, largura: 3800,
    plataformas: [
      P(0, 460, 600, 80), P(700, 460, 420, 80), P(1120, 560, 420, 60),
      P(1540, 460, 380, 80), P(1920, 460, 760, 80), P(2040, 395, 200),
      P(2300, 345, 200), MV(2560, 400, 140, 0, -70, 3.6), P(2860, 460, 500, 80), P(3440, 460, 360, 80),
    ],
    rota: [0, 1, 3, 4, 5, 6, 7, 8, 9],
    aneis: [].concat(ringLine(200, 420, 4), ringLine(820, 420, 5), ringArc(1150, 470, 5, 340, 60), ringLine(1700, 420, 4), ringArc(2050, 360, 5, 420, 60), ringLine(2900, 420, 5), ringLine(3500, 420, 4)),
    inimigos: [{ x: 1330, y: 452, tipo: "peixe" }, { x: 3600, y: 434, alcance: 80 }],
    espinhos: [{ x: 3550, y: 446, w: 56 }],
    checkpoints: [{ x: 1600, y: 460 }, { x: 2500, y: 460 }, { x: 3500, y: 460 }],
    pacotes: [{ x: 560, y: 420, give: "gota" }, { x: 2140, y: 355, give: "correnteza" }, { x: 2650, y: 355, give: "gota" }, { x: 3200, y: 420, give: null }],
    placas: [
      { x: 700, y: 460, texto: "Corrente forte: Gota ou Correnteza" },
      { x: 1080, y: 460, texto: "Cuidado com o peixe!" },
      { x: 1600, y: 460, texto: "Nade: toque pulo para subir" },
    ],
    pads: [], barreiras: [], coracoes: [{ x: 2400, y: 305 }],
    perigos: [], molas: [],
    correntes: [
      { x: 760, y: 370, w: 300, h: 90, forca: -140 },
      { x: 2900, y: 370, w: 320, h: 90, forca: -150 },
    ],
    nados: [{ x: 1120, y: 452, w: 420, h: 168 }],
    bandeira: { x: 3720, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Cascata Alta", tema: "cascata", par: 160, largura: 4100,
    plataformas: [
      P(0, 460, 560, 80), MV(620, 430, 120, 0, -150, 3.4), P(820, 300, 200), P(1090, 350, 180),
      P(1340, 460, 420, 80), P(1760, 560, 300, 60), P(2060, 330, 220), P(2280, 460, 700, 80),
      P(2380, 280, 180), P(2620, 210, 180), P(2880, 460, 520, 80), P(3400, 560, 300, 60), P(3700, 460, 320, 80),
    ],
    rota: [0, 1, 2, 3, 4, 6, 7, 8, 9, 10, 12],
    rotaNecessita: { 6: "spring" },
    aneis: [].concat(ringLine(200, 420, 4), ringArc(620, 400, 4, 160, 90), ringLine(880, 260, 4), ringArc(1780, 420, 5, 240, 120), ringLine(2140, 290, 4), ringArc(2400, 240, 5, 300, 60), ringLine(2950, 420, 5), ringArc(3430, 470, 4, 240, 50)),
    inimigos: [{ x: 1910, y: 300, tipo: "peixe" }, { x: 3050, y: 434, alcance: 100 }],
    espinhos: [{ x: 3250, y: 446, w: 56 }],
    checkpoints: [{ x: 1400, y: 460 }, { x: 2100, y: 330 }, { x: 2920, y: 460 }, { x: 3740, y: 460 }],
    pacotes: [{ x: 900, y: 260, give: "correnteza" }, { x: 1500, y: 420, give: "gota" }, { x: 2700, y: 170, give: null }],
    placas: [
      { x: 140, y: 460, texto: "A maré sobe e desce" },
      { x: 1500, y: 460, texto: "Suba nadando pela cascata" },
      { x: 1680, y: 460, texto: "Cuidado com o peixe!" },
    ],
    pads: [], barreiras: [], coracoes: [{ x: 2480, y: 240 }],
    perigos: [], molas: [{ x: 2400, y: 460 }], correntes: [],
    nados: [{ x: 1760, y: 300, w: 300, h: 320 }, { x: 3400, y: 452, w: 300, h: 168 }],
    bandeira: { x: 3940, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Lago de Névoa", tema: "lagoa", par: 170, largura: 4200,
    plataformas: [
      P(0, 460, 520, 80), P(520, 560, 700, 60), P(1220, 460, 300, 80), MV(1580, 430, 120, 240, 0, 4.0),
      P(1960, 460, 340, 80), P(2300, 460, 800, 80), P(2420, 390, 190), P(2680, 340, 190),
      P(2940, 390, 200), P(3140, 560, 520, 60), P(3660, 460, 440, 80),
    ],
    rota: [0, 2, 3, 4, 5, 6, 7, 8, 10],
    aneis: [].concat(ringLine(180, 420, 4), ringArc(560, 470, 6, 620, 40), ringLine(1280, 420, 3), ringArc(1600, 400, 5, 320, 50), ringLine(2020, 420, 4), ringArc(2450, 360, 5, 440, 50), ringArc(3180, 470, 5, 420, 40), ringLine(3740, 420, 4)),
    inimigos: [{ x: 900, y: 452, tipo: "peixe" }, { x: 3400, y: 452, tipo: "peixe" }, { x: 3850, y: 434, alcance: 90 }],
    espinhos: [{ x: 1330, y: 446, w: 56 }],
    checkpoints: [{ x: 1260, y: 460 }, { x: 2000, y: 460 }, { x: 2500, y: 460 }, { x: 3700, y: 460 }],
    pacotes: [{ x: 420, y: 420, give: "gota" }, { x: 2050, y: 420, give: null }, { x: 2500, y: 420, give: "correnteza" }, { x: 3050, y: 350, give: "gota" }],
    placas: [
      { x: 160, y: 460, texto: "Névoa: siga os anéis" },
      { x: 1240, y: 460, texto: "Cuidado com o peixe!" },
      { x: 3000, y: 390, texto: "A corrente ajuda aqui" },
    ],
    pads: [], barreiras: [], coracoes: [{ x: 2770, y: 300 }],
    perigos: [], molas: [],
    correntes: [
      { x: 700, y: 452, w: 400, h: 120, forca: -120 },
      { x: 3200, y: 452, w: 300, h: 120, forca: 110 },
    ],
    nados: [{ x: 520, y: 452, w: 700, h: 168 }, { x: 3140, y: 452, w: 520, h: 168 }],
    bandeira: { x: 4020, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Foz Luminosa", tema: "foz", par: 180, largura: 4400,
    plataformas: [
      P(0, 460, 520, 80), P(520, 560, 640, 60), MV(580, 430, 120, 200, 0, 3.6), P(1160, 460, 320, 80),
      P(1480, 460, 820, 80), P(1600, 390, 190), P(1860, 335, 190), MV(2120, 380, 130, 0, -90, 3.2),
      P(2320, 300, 180), P(2560, 170, 170), P(2820, 460, 420, 80), P(3240, 560, 560, 60), P(3800, 460, 500, 80),
    ],
    rota: [0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12],
    rotaNecessita: { 7: "spring" },
    aneis: [].concat(ringLine(180, 420, 4), ringArc(540, 470, 5, 560, 40), ringLine(1220, 420, 4), ringArc(1620, 360, 5, 400, 50), ringLine(2360, 260, 4), ringLine(2600, 130, 3), ringLine(2880, 420, 5), ringArc(3280, 470, 5, 460, 40), ringLine(3880, 420, 4)),
    inimigos: [{ x: 3450, y: 452, tipo: "peixe" }, { x: 3680, y: 452, tipo: "peixe" }, { x: 4000, y: 434, alcance: 100 }],
    espinhos: [{ x: 3000, y: 446, w: 56 }],
    checkpoints: [{ x: 1200, y: 460 }, { x: 2400, y: 300 }, { x: 2860, y: 460 }, { x: 3840, y: 460 }],
    pacotes: [{ x: 1180, y: 420, give: "gota" }, { x: 1680, y: 350, give: "correnteza" }, { x: 2650, y: 130, give: null }],
    placas: [
      { x: 160, y: 460, texto: "Último trecho: tudo junto!" },
      { x: 1180, y: 460, texto: "Corrente forte: Gota ou Correnteza" },
      { x: 2860, y: 460, texto: "Cuidado com o peixe!" },
    ],
    pads: [], barreiras: [], coracoes: [{ x: 2180, y: 250 }],
    perigos: [], molas: [{ x: 2400, y: 300 }],
    correntes: [{ x: 1260, y: 370, w: 220, h: 90, forca: -150 }],
    nados: [{ x: 520, y: 452, w: 640, h: 168 }, { x: 3240, y: 452, w: 560, h: 168 }],
    bandeira: { x: 4220, y: 460 }, inicio: { x: 60, y: 420 },
  },
  // ---------------- CHEFE DA FASE 2: SERPENTE DO RIO ----------------
  {
    nome: "Arena da Serpente", tema: "serpente", par: 200, largura: 960,
    plataformas: [
      P(240, 460, 480, 80), P(70, 340, 150), P(740, 340, 150), P(400, 225, 160),
    ],
    rota: [0],
    aneis: [].concat(ringLine(300, 420, 2), ringLine(620, 420, 2), ringLine(120, 304, 2), ringLine(790, 304, 2), ringLine(460, 189, 2))
      .map((r) => ({ x: r.x, y: r.y, respawn: 6 })),
    inimigos: [], espinhos: [],
    checkpoints: [{ x: 270, y: 460 }],
    pacotes: [
      { x: 300, y: 420, give: "gota" }, { x: 660, y: 420, give: "correnteza" }, { x: 480, y: 185, give: "bandeira" },
    ],
    placas: [
      { x: 300, y: 460, texto: "Pise na cabeça da Serpente 4 vezes!" },
    ],
    pads: [], barreiras: [], coracoes: [{ x: 815, y: 304 }],
    perigos: [
      { x: 0, y: 505, w: 240, h: 115, tipo: "agua" },
      { x: 720, y: 505, w: 240, h: 115, tipo: "agua" },
    ],
    molas: [{ x: 480, y: 460 }], correntes: [], nados: [],
    boss2: { x: 480 },
    bandeira: { x: 480, y: 460 }, inicio: { x: 280, y: 420 },
  },
  // ---------------- FASE 3: CHAMAS DO ÉTER ----------------
  {
    nome: "Campos de Cinza", tema: "cinza", par: 170, largura: 4000,
    plataformas: [
      P(0, 460, 560, 80), CR(640, 448, 110), CR(820, 448, 110), P(1010, 460, 400, 80),
      P(1160, 388, 150), P(1360, 322, 150), P(1410, 460, 420, 80),
      CRT(1900, 436, 105), CR(2075, 436, 110), P(2260, 460, 380, 80),
      CRT(2720, 442, 100), CRT(2890, 442, 100), CR(3060, 442, 110), P(3240, 460, 760, 80),
      P(3400, 388, 140), P(3580, 326, 140),
    ],
    rota: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
    aneis: [].concat(ringLine(180, 420, 4), ringArc(600, 430, 5, 340, 40), ringLine(1080, 420, 4), ringArc(1200, 350, 5, 280, 60), ringLine(1500, 420, 4), ringArc(1900, 420, 5, 340, 40), ringLine(2330, 420, 4), ringArc(2720, 424, 5, 420, 40), ringLine(3320, 420, 4), ringArc(3420, 350, 4, 260, 50)),
    inimigos: [{ x: 2400, y: 434, tipo: "brasaviva", alcance: 110 }, { x: 3450, y: 434, alcance: 110 }],
    espinhos: [],
    checkpoints: [{ x: 1050, y: 460 }, { x: 2300, y: 460 }, { x: 3280, y: 460 }],
    pacotes: [{ x: 1450, y: 282, give: "chuva" }, { x: 2350, y: 420, give: "gota" }, { x: 3350, y: 420, give: null }],
    placas: [
      { x: 140, y: 460, texto: "Lava não se nada!" },
      { x: 1050, y: 460, texto: "Crosta temporária afunda: não pare!" },
      { x: 2300, y: 460, texto: "Chuva apaga as chamas" },
      { x: 3280, y: 460, texto: "Cuidado com a brasa viva!" },
    ],
    pads: [], barreiras: [], coracoes: [{ x: 3650, y: 286 }],
    perigos: [
      { x: 560, y: 505, w: 450, h: 115, tipo: "lava" },
      { x: 1830, y: 505, w: 430, h: 115, tipo: "lava" },
      { x: 2640, y: 505, w: 600, h: 115, tipo: "lava" },
    ],
    molas: [], correntes: [], cortinas: [],
    bandeira: { x: 3920, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Fornalha Subterrânea", tema: "fornalha", par: 180, largura: 4200,
    plataformas: [
      P(0, 460, 520, 80), HT(600, 442, 110, 150), P(770, 302, 160), P(980, 362, 140),
      P(1160, 460, 560, 80), HT(1800, 442, 110, 190), P(1970, 262, 150), P(2160, 332, 140),
      P(2340, 460, 620, 80), P(2960, 460, 360, 80), HT(3400, 442, 110, 160),
      P(3570, 292, 150), P(3760, 460, 440, 80),
    ],
    rota: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    aneis: [].concat(ringLine(160, 420, 4), ringArc(620, 400, 5, 300, 60), ringLine(800, 262, 3), ringLine(1230, 420, 4), ringArc(1820, 390, 5, 320, 70), ringLine(2000, 222, 3), ringLine(2420, 420, 4), ringLine(3040, 420, 3), ringArc(3420, 390, 5, 300, 60), ringLine(3840, 420, 4)),
    inimigos: [{ x: 3100, y: 434, tipo: "brasaviva", alcance: 100 }],
    espinhos: [],
    checkpoints: [{ x: 1200, y: 460 }, { x: 2380, y: 460 }, { x: 3000, y: 460 }, { x: 3800, y: 460 }],
    pacotes: [{ x: 1240, y: 420, give: "chuva" }, { x: 2450, y: 420, give: "brasa" }, { x: 3650, y: 252, give: null }],
    placas: [
      { x: 140, y: 460, texto: "Plataforma de calor sobe com o jato" },
      { x: 1200, y: 460, texto: "Cortina apagada: atravesse!" },
      { x: 2380, y: 460, texto: "Chuva apaga as chamas" },
      { x: 3000, y: 460, texto: "Cuidado com a brasa viva!" },
    ],
    pads: [], barreiras: [], coracoes: [{ x: 2045, y: 222 }],
    perigos: [
      { x: 520, y: 505, w: 640, h: 115, tipo: "lava" },
      { x: 1720, y: 505, w: 620, h: 115, tipo: "lava" },
      { x: 3320, y: 505, w: 440, h: 115, tipo: "lava" },
    ],
    molas: [], correntes: [],
    cortinas: [
      { x: 1420, y: 460, h: 190, dir: "cima", phase: 0 },
      { x: 2560, y: 460, h: 190, dir: "cima", phase: 0 },
      { x: 2720, y: 460, h: 190, dir: "cima", phase: 0.5 },
    ],
    bandeira: { x: 4120, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Rio de Magma", tema: "magma", par: 190, largura: 4400,
    plataformas: [
      P(0, 460, 480, 80), CR(560, 448, 100), CRT(730, 448, 100), CRT(900, 448, 100),
      CR(1070, 448, 110), CRT(1250, 448, 100), P(1420, 460, 360, 80),
      HT(1860, 442, 110, 170), P(2030, 282, 150), P(2220, 352, 140), P(2400, 460, 370, 80),
      P(2770, 340, 40, 120), P(2810, 460, 420, 80),
      CRT(3300, 444, 100), HT(3470, 442, 110, 140), CRT(3650, 444, 100), P(3820, 460, 580, 80),
    ],
    rota: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
    aneis: [].concat(ringLine(160, 420, 4), ringArc(580, 430, 6, 760, 36), ringLine(1480, 420, 4), ringArc(1880, 390, 5, 320, 60), ringLine(2060, 242, 3), ringLine(2480, 420, 4), ringLine(2880, 420, 4), ringArc(3320, 424, 5, 420, 40), ringLine(3900, 420, 4)),
    inimigos: [{ x: 2920, y: 434, tipo: "brasaviva", alcance: 90 }, { x: 3060, y: 434, tipo: "brasaviva", alcance: 90 }],
    espinhos: [{ x: 1600, y: 446, w: 56 }],
    checkpoints: [{ x: 1460, y: 460 }, { x: 2440, y: 460 }, { x: 2850, y: 460 }, { x: 3860, y: 460 }],
    pacotes: [{ x: 1500, y: 420, give: "chuva" }, { x: 2500, y: 420, give: "gota" }, { x: 3900, y: 420, give: null }],
    placas: [
      { x: 140, y: 460, texto: "Crosta temporária afunda: não pare!" },
      { x: 1460, y: 460, texto: "Plataforma de calor sobe com o jato" },
      { x: 2440, y: 460, texto: "Cortina apagada: atravesse!" },
      { x: 3860, y: 460, texto: "Último trecho: tudo junto!" },
    ],
    pads: [], barreiras: [], coracoes: [{ x: 2105, y: 242 }],
    perigos: [
      { x: 480, y: 505, w: 940, h: 115, tipo: "lava" },
      { x: 1780, y: 505, w: 620, h: 115, tipo: "lava" },
      { x: 3230, y: 505, w: 590, h: 115, tipo: "lava" },
    ],
    molas: [], correntes: [],
    cortinas: [
      { x: 2770, y: 398, w: 170, h: 34, dir: "lado", phase: 0.2 },
    ],
    bandeira: { x: 4320, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Cume Ardente", tema: "cume", par: 200, largura: 4600,
    plataformas: [
      P(0, 460, 460, 80), CR(540, 448, 150), P(770, 460, 330, 80),
      P(920, 388, 140), P(1100, 322, 140), P(1280, 262, 140), P(1100, 460, 520, 80),
      CRT(1690, 440, 95), CRT(1865, 440, 95), CRT(2040, 440, 95), CR(2215, 440, 110),
      P(2400, 460, 360, 80), HT(2840, 442, 105, 200), P(3010, 252, 140), P(3200, 342, 140),
      P(3380, 460, 640, 80), CRT(4090, 446, 95), CRT(4265, 446, 95), P(4440, 460, 160, 80),
    ],
    rota: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18],
    aneis: [].concat(ringLine(150, 420, 4), ringArc(560, 424, 4, 200, 36), ringLine(830, 420, 3), ringArc(940, 348, 5, 420, 60), ringLine(1330, 222, 3), ringLine(1180, 420, 4), ringArc(1700, 420, 6, 640, 36), ringLine(2470, 420, 4), ringArc(2860, 380, 5, 300, 70), ringLine(3460, 420, 4), ringArc(4100, 424, 4, 300, 36)),
    inimigos: [{ x: 3560, y: 434, tipo: "brasaviva", alcance: 80 }, { x: 3680, y: 434, tipo: "brasaviva", alcance: 80 }],
    espinhos: [{ x: 2560, y: 446, w: 56 }],
    checkpoints: [{ x: 810, y: 460 }, { x: 1500, y: 460 }, { x: 2440, y: 460 }, { x: 3420, y: 460 }],
    pacotes: [{ x: 380, y: 420, give: "chuva" }, { x: 1350, y: 222, give: null }, { x: 2500, y: 420, give: "gota" }, { x: 3080, y: 212, give: "chuva" }],
    placas: [
      { x: 140, y: 460, texto: "Cortina apagada: atravesse!" },
      { x: 810, y: 460, texto: "Crosta temporária afunda: não pare!" },
      { x: 2440, y: 460, texto: "Plataforma de calor sobe com o jato" },
      { x: 3420, y: 460, texto: "Último trecho: tudo junto!" },
    ],
    pads: [], barreiras: [], coracoes: [{ x: 1170, y: 282 }],
    perigos: [
      { x: 460, y: 505, w: 310, h: 115, tipo: "lava" },
      { x: 1620, y: 505, w: 780, h: 115, tipo: "lava" },
      { x: 2760, y: 505, w: 620, h: 115, tipo: "lava" },
      { x: 4020, y: 505, w: 420, h: 115, tipo: "lava" },
    ],
    molas: [], correntes: [],
    cortinas: [
      { x: 575, y: 448, h: 170, dir: "cima", phase: 0 },
      { x: 655, y: 448, h: 170, dir: "cima", phase: 0.35 },
      { x: 2960, y: 505, h: 260, dir: "cima", phase: 0.15 },
      { x: 3840, y: 460, h: 190, dir: "cima", phase: 0 },
      { x: 3940, y: 460, h: 190, dir: "cima", phase: 0.4 },
    ],
    bandeira: { x: 4520, y: 460 }, inicio: { x: 60, y: 420 },
  },
  // ---------------- CHEFE DA FASE 3: FÉNIX MENOR ----------------
  {
    nome: "Arena da Fénix", tema: "fenix", par: 210, largura: 960,
    plataformas: [
      P(330, 460, 300, 80), CR(90, 430, 130), CR(740, 430, 130),
      P(120, 330, 120), P(720, 330, 120), P(380, 300, 200),
    ],
    rota: [0],
    aneis: [].concat(ringLine(380, 420, 2), ringLine(560, 420, 2), ringLine(130, 392, 2), ringLine(780, 392, 2), ringLine(160, 292, 2), ringLine(760, 292, 2), ringLine(460, 262, 2))
      .map((r) => ({ x: r.x, y: r.y, respawn: 6 })),
    inimigos: [], espinhos: [],
    checkpoints: [{ x: 350, y: 460 }],
    pacotes: [
      { x: 360, y: 420, give: "gota" }, { x: 600, y: 420, give: "chuva" }, { x: 480, y: 262, give: "bandeira" },
    ],
    placas: [
      { x: 480, y: 460, texto: "Apaga o escudo com Gota ou Chuva — depois pisa!" },
    ],
    pads: [], barreiras: [], coracoes: [{ x: 780, y: 292 }],
    perigos: [
      { x: 0, y: 505, w: 330, h: 115, tipo: "lava" },
      { x: 630, y: 505, w: 330, h: 115, tipo: "lava" },
    ],
    molas: [{ x: 480, y: 460 }], correntes: [], cortinas: [],
    boss3: { x: 480 },
    bandeira: { x: 480, y: 460 }, inicio: { x: 360, y: 420 },
  },
  // ---------------- FASE 4: VENTOS DO ALTO ----------------
  {
    nome: "Pico Ventoso", tema: "pico", par: 180, largura: 4200,
    plataformas: [
      P(0, 460, 560, 80), P(700, 398, 140), P(900, 460, 520, 80),
      P(1500, 392, 150), P(1720, 230, 150), P(1720, 460, 560, 80),
      NU(2360, 448, 130), NU(2570, 448, 130), P(2780, 460, 500, 80),
      P(3580, 420, 140), P(3800, 460, 300, 80),
      P(2320, 540, 420, 80), P(3260, 540, 360, 80),
    ],
    rota: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    rotaNecessita: { 8: "vendaval" },
    aneis: [].concat(ringLine(160, 420, 4), ringArc(700, 360, 5, 320, 50), ringLine(1080, 420, 4), ringLine(1760, 192, 3), ringLine(1900, 420, 4), ringArc(2380, 420, 5, 320, 36), ringLine(2900, 420, 4), ringArc(3300, 400, 5, 340, 46), ringLine(3880, 420, 3)),
    inimigos: [{ x: 2050, y: 434, alcance: 110 }, { x: 3050, y: 434, alcance: 110 }],
    espinhos: [{ x: 2000, y: 446, w: 56 }],
    checkpoints: [{ x: 950, y: 460 }, { x: 1780, y: 460 }, { x: 2840, y: 460 }, { x: 3840, y: 460 }],
    pacotes: [{ x: 1100, y: 420, give: "gota" }, { x: 1790, y: 192, give: null }, { x: 3200, y: 420, give: "vendaval" }],
    placas: [
      { x: 950, y: 460, texto: "Rajada de vento: espere o aviso!" },
      { x: 1380, y: 460, texto: "Térmica sobe: pule e flutue!" },
      { x: 2840, y: 460, texto: "Nuvem segura você" },
      { x: 3060, y: 460, texto: "Vendaval: segure o pulo e plane!" },
    ],
    dicas: [{ x: 1050, y: 330 }, { x: 1605, y: 250 }, { x: 3300, y: 380 }],
    pads: [], barreiras: [], coracoes: [{ x: 1790, y: 192 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    rajadas: [
      { x: 1000, y: 300, w: 420, h: 180, dir: 1, forca: 150, phase: 0 },
      { x: 1820, y: 300, w: 400, h: 180, dir: -1, forca: 150, phase: 0.4 },
    ],
    termicas: [{ x: 1540, y: 170, w: 130, h: 230 }],
    bandeira: { x: 4040, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Correntes do Alto", tema: "alto", par: 190, largura: 4400,
    plataformas: [
      P(0, 460, 520, 80), P(640, 398, 130), P(850, 336, 130),
      P(1060, 460, 460, 80), P(1820, 290, 150), P(2060, 360, 140),
      P(2500, 460, 380, 80), NUT(2980, 446, 120), NUT(3190, 446, 120),
      P(3400, 460, 360, 80), P(3900, 392, 140), P(4060, 460, 300, 80),
      P(2940, 540, 480, 80), P(2180, 540, 360, 80),
    ],
    rota: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    rotaNecessita: { 5: "vendaval" },
    aneis: [].concat(ringLine(150, 420, 4), ringArc(650, 350, 5, 300, 56), ringLine(1160, 420, 4), ringArc(1620, 330, 5, 300, 60), ringLine(1860, 252, 3), ringArc(2220, 400, 5, 320, 44), ringLine(2580, 420, 3), ringArc(3000, 420, 5, 320, 36), ringLine(3500, 420, 4), ringLine(4120, 420, 3)),
    inimigos: [{ x: 1250, y: 434, alcance: 100 }, { x: 3550, y: 434, alcance: 100 }],
    espinhos: [],
    checkpoints: [{ x: 1100, y: 460 }, { x: 2540, y: 460 }, { x: 3440, y: 460 }, { x: 4100, y: 460 }],
    pacotes: [{ x: 1200, y: 420, give: "gota" }, { x: 2120, y: 322, give: "vendaval" }, { x: 3960, y: 354, give: null }],
    placas: [
      { x: 1100, y: 460, texto: "Rajada contra: corra com força!" },
      { x: 1440, y: 460, texto: "Térmica: pule dentro dela!" },
      { x: 2080, y: 360, texto: "Vendaval: plane sobre o vão!" },
      { x: 3440, y: 460, texto: "Nuvem some: não pare muito!" },
    ],
    dicas: [{ x: 1150, y: 330 }, { x: 1665, y: 210 }, { x: 2230, y: 380 }, { x: 3040, y: 410 }],
    pads: [], barreiras: [], coracoes: [{ x: 1895, y: 252 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    rajadas: [
      { x: 1100, y: 300, w: 400, h: 180, dir: -1, forca: 170, phase: 0.2 },
      { x: 2960, y: 320, w: 380, h: 140, dir: 1, forca: 160, phase: 0 },
    ],
    termicas: [
      { x: 1600, y: 150, w: 130, h: 320 },
      { x: 3760, y: 220, w: 120, h: 250 },
    ],
    bandeira: { x: 4280, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Mar de Nuvens", tema: "nuvens", par: 200, largura: 4700,
    plataformas: [
      P(0, 460, 480, 80), NU(560, 446, 120), NUT(760, 446, 120), NU(960, 446, 120),
      P(1160, 460, 420, 80), P(1660, 392, 140), P(2060, 280, 150),
      NUT(2300, 430, 120), NUT(2510, 430, 120), NU(2720, 430, 120),
      P(2920, 460, 400, 80), P(3660, 420, 140), P(3900, 460, 360, 80),
      P(4340, 460, 300, 80),
      P(520, 540, 640, 80), P(2260, 540, 640, 80), P(3300, 540, 420, 80),
    ],
    rota: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
    rotaNecessita: { 10: "vendaval" },
    aneis: [].concat(ringLine(150, 420, 4), ringArc(580, 420, 6, 480, 36), ringLine(1260, 420, 4), ringArc(1880, 320, 5, 300, 60), ringLine(2100, 242, 3), ringArc(2320, 400, 6, 480, 36), ringLine(3020, 420, 4), ringArc(3340, 400, 5, 360, 46), ringLine(4000, 420, 3), ringLine(4420, 420, 3)),
    inimigos: [{ x: 1350, y: 434, alcance: 100 }, { x: 4050, y: 434, alcance: 100 }],
    espinhos: [{ x: 1450, y: 446, w: 56 }],
    checkpoints: [{ x: 1200, y: 460 }, { x: 2960, y: 460 }, { x: 3940, y: 460 }],
    pacotes: [{ x: 1300, y: 420, give: "gota" }, { x: 2130, y: 242, give: "bandeira" }, { x: 3200, y: 420, give: "vendaval" }],
    placas: [
      { x: 140, y: 460, texto: "Nuvem segura você" },
      { x: 1200, y: 460, texto: "Térmica: pule dentro dela!" },
      { x: 2960, y: 460, texto: "Rajada contra: corra com força!" },
      { x: 3160, y: 460, texto: "Vendaval: plane sobre o vão!" },
    ],
    dicas: [{ x: 620, y: 410 }, { x: 1925, y: 200 }, { x: 2360, y: 395 }, { x: 3340, y: 380 }],
    pads: [], barreiras: [], coracoes: [{ x: 2130, y: 242 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    rajadas: [
      { x: 2280, y: 320, w: 620, h: 130, dir: 1, forca: 160, phase: 0.1 },
      { x: 2960, y: 300, w: 340, h: 180, dir: -1, forca: 170, phase: 0.5 },
    ],
    termicas: [{ x: 1860, y: 140, w: 130, h: 330 }],
    bandeira: { x: 4560, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Crista da Tempestade", tema: "tempestade", par: 215, largura: 5000,
    plataformas: [
      P(0, 460, 500, 80), P(600, 392, 130), P(810, 322, 130),
      P(1020, 460, 440, 80), P(1740, 270, 150),
      NUT(1980, 420, 115), NUT(2185, 420, 115), NU(2390, 420, 120),
      P(2590, 460, 400, 80), P(3320, 410, 140), P(3560, 460, 380, 80),
      P(4020, 388, 140), P(4420, 300, 140), P(4640, 460, 320, 80),
      P(1940, 540, 620, 80), P(2970, 540, 420, 80),
    ],
    rota: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
    rotaNecessita: { 8: "vendaval" },
    aneis: [].concat(ringLine(150, 420, 4), ringArc(620, 340, 5, 300, 56), ringLine(1120, 420, 4), ringArc(1540, 320, 5, 300, 60), ringLine(1790, 232, 3), ringArc(2000, 392, 6, 480, 36), ringLine(2690, 420, 4), ringArc(3010, 390, 5, 360, 46), ringLine(3660, 420, 4), ringArc(4240, 330, 4, 260, 50), ringLine(4720, 420, 3)),
    inimigos: [{ x: 1150, y: 434, alcance: 100 }, { x: 2750, y: 434, alcance: 100 }, { x: 3750, y: 434, alcance: 100 }],
    espinhos: [{ x: 1200, y: 446, w: 56 }, { x: 3700, y: 446, w: 56 }],
    checkpoints: [{ x: 1060, y: 460 }, { x: 2630, y: 460 }, { x: 3600, y: 460 }, { x: 4680, y: 460 }],
    pacotes: [{ x: 1200, y: 420, give: "gota" }, { x: 2900, y: 420, give: "vendaval" }, { x: 4080, y: 350, give: "mola" }],
    placas: [
      { x: 1060, y: 460, texto: "Rajada contra: corra com força!" },
      { x: 1400, y: 460, texto: "Térmica: pule dentro dela!" },
      { x: 2630, y: 460, texto: "Vento ajuda nas nuvens" },
      { x: 2860, y: 460, texto: "Vendaval: plane sobre o vão!" },
    ],
    dicas: [{ x: 1110, y: 330 }, { x: 1585, y: 190 }, { x: 2040, y: 385 }, { x: 3010, y: 370 }],
    pads: [], barreiras: [], coracoes: [{ x: 1810, y: 232 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    rajadas: [
      { x: 1060, y: 300, w: 360, h: 180, dir: -1, forca: 190, phase: 0 },
      { x: 1960, y: 310, w: 600, h: 130, dir: 1, forca: 170, phase: 0.3 },
      { x: 3600, y: 300, w: 300, h: 180, dir: -1, forca: 190, phase: 0.6 },
    ],
    termicas: [
      { x: 1520, y: 130, w: 130, h: 340 },
      { x: 4220, y: 180, w: 120, h: 290 },
    ],
    bandeira: { x: 4880, y: 460 }, inicio: { x: 60, y: 420 },
  },
  // ---------------- CHEFE DA FASE 4: ÁGUIA DA TEMPESTADE ----------------
  {
    nome: "Arena da Águia", tema: "aguia", par: 230, largura: 960,
    plataformas: [
      P(330, 460, 300, 80), NU(90, 430, 130), NU(740, 430, 130),
      P(120, 330, 120), P(720, 330, 120), P(360, 300, 240),
    ],
    rota: [0],
    aneis: [].concat(ringLine(380, 420, 2), ringLine(560, 420, 2), ringLine(130, 392, 2), ringLine(780, 392, 2), ringLine(160, 292, 2), ringLine(760, 292, 2), ringLine(460, 262, 2))
      .map((r) => ({ x: r.x, y: r.y, respawn: 6 })),
    inimigos: [], espinhos: [],
    checkpoints: [{ x: 350, y: 460 }],
    pacotes: [
      { x: 360, y: 420, give: "vendaval" }, { x: 600, y: 420, give: "giro" }, { x: 480, y: 262, give: "bandeira" },
    ],
    placas: [
      { x: 480, y: 460, texto: "Quebra o escudo com Vendaval ou Giro — depois pisa!" },
    ],
    dicas: [{ x: 480, y: 210 }],
    pads: [], barreiras: [], coracoes: [{ x: 780, y: 292 }],
    perigos: [], molas: [{ x: 480, y: 460 }], correntes: [], cortinas: [],
    rajadas: [{ x: 400, y: 300, w: 160, h: 170, dir: -1, forca: 110, phase: 0 }],
    termicas: [],
    boss4: { x: 480 },
    bandeira: { x: 480, y: 460 }, inicio: { x: 360, y: 420 },
  },
  // ---------------- FASE 5: CRISTAIS DO SILÊNCIO ----------------
  {
    nome: "Gruta de Quartzo", tema: "quartzo", par: 190, largura: 4300,
    plataformas: [
      P(0, 460, 620, 80), P(700, 398, 140), P(920, 460, 520, 80),
      CRYS(1520, 430, 150, "q1", false), CRYS(1520, 340, 150, "q1", true),
      P(1760, 460, 520, 80), P(2360, 398, 140), P(2580, 460, 560, 80),
      P(3220, 392, 150),
      CRYS(3460, 430, 150, "q2", false), CRYS(3460, 330, 150, "q2", true),
      P(3700, 460, 520, 80), DOOR(3960, 290, 34, 170, "q2"),
      P(1460, 540, 360, 80), P(2300, 540, 360, 80), P(3400, 540, 360, 80),
    ],
    rota: [0, 1, 2, 3, 5, 6, 7, 8, 9, 11],
    aneis: [].concat(ringLine(150, 420, 4), ringArc(710, 350, 4, 200, 40), ringLine(1000, 420, 4), ringArc(1530, 390, 4, 200, 36), ringLine(1950, 420, 6), ringArc(2380, 360, 5, 180, 40), ringLine(2650, 420, 6), ringLine(2900, 420, 3), ringArc(3230, 350, 4, 200, 40), ringArc(3470, 390, 4, 200, 36), ringLine(3780, 420, 3)),
    inimigos: [{ x: 1100, y: 434, alcance: 90 }, { x: 2000, y: 400, alcance: 140, tipo: "eco" }, { x: 2750, y: 434, alcance: 90 }],
    espinhos: [],
    checkpoints: [{ x: 950, y: 460 }, { x: 1800, y: 460 }, { x: 2620, y: 460 }, { x: 3740, y: 460 }],
    pacotes: [{ x: 1050, y: 420, give: "gota" }, { x: 1850, y: 420, give: "lume" }, { x: 3300, y: 354, give: "mola" }],
    placas: [
      { x: 1200, y: 460, texto: "Toque no cristal para trocar as plataformas!" },
      { x: 1780, y: 460, texto: "Escuro: siga os anéis e cristais de luz" },
      { x: 2620, y: 460, texto: "Lume ilumina o caminho" },
    ],
    dicas: [{ x: 1380, y: 390 }, { x: 2050, y: 360 }, { x: 3340, y: 320 }],
    pads: [], barreiras: [], coracoes: [{ x: 1595, y: 302 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    escuridoes: [{ x: 1900, y: 0, w: 1100, h: 540 }],
    interruptores: [{ x: 1380, y: 460, group: "q1" }, { x: 3340, y: 392, group: "q2" }, { x: 3760, y: 460, group: "q2" }],
    feixes: [], espelhos: [], alvos: [],
    cristaisLuz: [{ x: 2050, y: 430 }, { x: 2430, y: 360 }, { x: 2850, y: 430 }],
    bandeira: { x: 4080, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Salão dos Espelhos", tema: "espelhos", par: 205, largura: 4600,
    plataformas: [
      P(0, 460, 560, 80), P(640, 398, 140), P(860, 460, 520, 80),
      P(1460, 392, 150), P(1700, 460, 520, 80), DOOR(2140, 290, 34, 170, "m1"),
      P(2300, 460, 480, 80), P(2480, 350, 140), P(2860, 392, 150),
      CRYS(3100, 430, 150, "e1", false), CRYS(3100, 330, 150, "e1", true),
      P(3340, 460, 520, 80), P(3500, 350, 130), P(3940, 398, 140), P(4160, 460, 360, 80),
      P(3040, 540, 360, 80),
    ],
    rota: [0, 1, 2, 3, 4, 6, 8, 9, 11, 13, 14],
    aneis: [].concat(ringLine(150, 420, 4), ringArc(650, 350, 4, 200, 40), ringLine(950, 420, 4), ringArc(1470, 350, 4, 200, 40), ringLine(1800, 420, 4), ringArc(2500, 390, 4, 200, 36), ringArc(3110, 390, 4, 200, 36), ringLine(3400, 420, 5), ringLine(3650, 420, 3), ringArc(3950, 350, 4, 200, 40), ringLine(4250, 420, 3)),
    inimigos: [{ x: 950, y: 434, alcance: 70 }, { x: 2500, y: 400, alcance: 120, tipo: "eco" }],
    espinhos: [],
    checkpoints: [{ x: 900, y: 460 }, { x: 1740, y: 460 }, { x: 2300, y: 460 }, { x: 3380, y: 460 }, { x: 4200, y: 460 }],
    pacotes: [{ x: 900, y: 420, give: "lume" }, { x: 2400, y: 420, give: "lume" }, { x: 3980, y: 360, give: "mola" }],
    placas: [
      { x: 900, y: 460, texto: "Feixe aceso magoa: atravesse apagado!" },
      { x: 1760, y: 460, texto: "Espelho desvia o feixe para o cristal-alvo" },
      { x: 2860, y: 392, texto: "Toque no cristal para trocar as plataformas!" },
    ],
    dicas: [{ x: 1120, y: 300 }, { x: 2020, y: 230 }, { x: 2940, y: 320 }],
    pads: [], barreiras: [], coracoes: [{ x: 3175, y: 292 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    escuridoes: [{ x: 3300, y: 0, w: 560, h: 540 }],
    interruptores: [{ x: 2940, y: 392, group: "e1" }],
    feixes: [
      { x: 1120, y: 180, dir: "down", len: 280, phase: 0.1 },
      { x: 1760, y: 300, dir: "right", len: 420, phase: 0.35, targetGroup: "m1" },
      { x: 2760, y: 430, dir: "left", len: 420, phase: 0.6 },
      { x: 3600, y: 170, dir: "down", len: 290, phase: 0.8 },
    ],
    espelhos: [{ x: 2020, y: 300, ori: "/" }],
    alvos: [{ x: 2020, y: 170, group: "m1" }],
    cristaisLuz: [{ x: 3450, y: 430 }, { x: 3800, y: 430 }],
    bandeira: { x: 4400, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Abismo Silencioso", tema: "abismo", par: 220, largura: 4800,
    plataformas: [
      P(0, 460, 520, 80), P(600, 398, 140), P(820, 460, 460, 80),
      P(1360, 392, 150), P(1590, 460, 520, 80),
      CRYS(2190, 430, 150, "a1", false), CRYS(2190, 330, 150, "a1", true),
      P(2420, 460, 520, 80), P(3020, 392, 150), P(3250, 460, 520, 80),
      P(3850, 398, 140), P(4070, 460, 560, 80),
      P(1300, 540, 420, 80), P(2130, 540, 360, 80), P(2960, 540, 360, 80),
    ],
    rota: [0, 1, 2, 3, 4, 5, 7, 8, 9, 10, 11],
    aneis: [].concat(ringLine(150, 420, 4), ringLine(950, 420, 5), ringArc(1380, 350, 5, 200, 40), ringLine(1650, 420, 6), ringArc(2200, 390, 5, 200, 36), ringLine(2500, 420, 6), ringLine(2750, 420, 5), ringArc(3040, 350, 5, 200, 40), ringLine(3300, 420, 4), ringArc(3860, 350, 4, 200, 40), ringLine(4200, 420, 4)),
    inimigos: [{ x: 1700, y: 400, alcance: 140, tipo: "eco" }, { x: 2500, y: 400, alcance: 140, tipo: "eco" }, { x: 3050, y: 354, alcance: 110, tipo: "eco" }, { x: 4150, y: 434, alcance: 70 }],
    espinhos: [],
    checkpoints: [{ x: 860, y: 460 }, { x: 1630, y: 460 }, { x: 2460, y: 460 }, { x: 3290, y: 460 }, { x: 4110, y: 460 }],
    pacotes: [{ x: 880, y: 420, give: "lume" }, { x: 1700, y: 420, give: "bandeira" }, { x: 2500, y: 420, give: "lume" }, { x: 3900, y: 360, give: "mola" }],
    placas: [
      { x: 840, y: 460, texto: "Siga os anéis: há chão seguro no escuro" },
      { x: 1600, y: 460, texto: "Eco de cristal: pise e ele se parte!" },
      { x: 2420, y: 460, texto: "Lume acende cristais próximos" },
    ],
    dicas: [{ x: 1000, y: 360 }, { x: 2040, y: 390 }, { x: 2600, y: 360 }, { x: 4300, y: 300 }],
    pads: [], barreiras: [], coracoes: [{ x: 2265, y: 292 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    escuridoes: [{ x: 900, y: 0, w: 2500, h: 540 }],
    interruptores: [{ x: 2040, y: 460, group: "a1" }],
    feixes: [{ x: 4300, y: 170, dir: "down", len: 290, phase: 0.25 }],
    espelhos: [], alvos: [],
    cristaisLuz: [{ x: 1000, y: 430 }, { x: 1430, y: 354 }, { x: 1900, y: 430 }, { x: 2600, y: 430 }, { x: 3100, y: 354 }, { x: 3350, y: 430 }],
    bandeira: { x: 4480, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Catedral de Cristal", tema: "catedral", par: 235, largura: 5100,
    plataformas: [
      P(0, 460, 540, 80), P(620, 398, 140), P(840, 460, 480, 80),
      CRYS(1400, 430, 150, "c1", false), CRYS(1400, 330, 150, "c1", true),
      P(1630, 392, 150),
      CRYS(1870, 430, 150, "c2", false), CRYS(1870, 320, 150, "c2", true),
      P(2100, 460, 500, 80), DOOR(2520, 290, 34, 170, "m2"),
      P(2680, 392, 150),
      CRYS(2920, 430, 150, "c3", false), CRYS(2920, 320, 150, "c3", true),
      P(3150, 460, 520, 80), P(3750, 392, 150), P(3980, 460, 520, 80),
      DOOR(4520, 290, 34, 170, "c4"), P(4580, 460, 420, 80),
      P(1340, 540, 360, 80), P(1810, 540, 360, 80), P(2860, 540, 360, 80),
    ],
    rota: [0, 1, 2, 3, 5, 6, 8, 10, 11, 13, 14, 15, 17],
    aneis: [].concat(ringLine(150, 420, 4), ringLine(900, 420, 4), ringArc(1410, 390, 4, 200, 36), ringArc(1880, 390, 4, 200, 36), ringLine(2200, 420, 4), ringArc(2930, 390, 4, 200, 36), ringLine(3200, 420, 6), ringLine(3450, 420, 4), ringArc(3760, 350, 4, 200, 40), ringLine(4100, 420, 4), ringLine(4650, 420, 3)),
    inimigos: [{ x: 1100, y: 434, alcance: 80 }, { x: 2300, y: 400, alcance: 120, tipo: "eco" }, { x: 3300, y: 400, alcance: 140, tipo: "eco" }, { x: 4100, y: 400, alcance: 120, tipo: "eco" }],
    espinhos: [],
    checkpoints: [{ x: 880, y: 460 }, { x: 1670, y: 460 }, { x: 2140, y: 460 }, { x: 3190, y: 460 }, { x: 4020, y: 460 }, { x: 4620, y: 460 }],
    pacotes: [{ x: 900, y: 420, give: "lume" }, { x: 2200, y: 420, give: "lume" }, { x: 3200, y: 420, give: "lume" }, { x: 4020, y: 420, give: "mola" }, { x: 4400, y: 420, give: "lume" }],
    placas: [
      { x: 880, y: 460, texto: "Interruptores em cadeia: um abre o próximo" },
      { x: 2140, y: 460, texto: "Espelho desvia o feixe para o cristal-alvo" },
      { x: 3150, y: 460, texto: "Escuro: siga os anéis e cristais de luz" },
    ],
    dicas: [{ x: 1180, y: 390 }, { x: 1700, y: 322 }, { x: 2420, y: 230 }, { x: 2750, y: 322 }, { x: 4420, y: 390 }],
    pads: [], barreiras: [], coracoes: [{ x: 1475, y: 292 }, { x: 1945, y: 282 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    escuridoes: [{ x: 3150, y: 0, w: 750, h: 540 }],
    interruptores: [{ x: 1180, y: 460, group: "c1" }, { x: 1700, y: 392, group: "c2" }, { x: 2750, y: 392, group: "c3" }, { x: 4420, y: 460, group: "c4" }],
    feixes: [
      { x: 2160, y: 300, dir: "right", len: 420, phase: 0.2, targetGroup: "m2" },
      { x: 3600, y: 170, dir: "down", len: 290, phase: 0.5 },
    ],
    espelhos: [{ x: 2420, y: 300, ori: "/" }],
    alvos: [{ x: 2420, y: 170, group: "m2" }],
    cristaisLuz: [{ x: 3300, y: 430 }, { x: 3750, y: 354 }],
    bandeira: { x: 4880, y: 460 }, inicio: { x: 60, y: 420 },
  },
  // ---------------- CHEFE DA FASE 5: GUARDIÃO DE CRISTAL ----------------
  {
    nome: "Arena do Guardião", tema: "guardiao", par: 250, largura: 960,
    plataformas: [
      P(0, 460, 960, 80),
      P(96, 330, 168, 22), P(696, 330, 168, 22),
      P(340, 300, 280, 22),
      P(300, 392, 110, 20), P(550, 392, 110, 20),
    ],
    rota: [0],
    aneis: [].concat(ringLine(380, 420, 2), ringLine(560, 420, 2), ringLine(160, 292, 2), ringLine(760, 292, 2), ringLine(460, 262, 2), ringLine(330, 354, 2), ringLine(600, 354, 2))
      .map((r) => ({ x: r.x, y: r.y, respawn: 6 })),
    inimigos: [], espinhos: [],
    checkpoints: [{ x: 350, y: 460 }],
    pacotes: [
      { x: 360, y: 420, give: "lume" }, { x: 600, y: 420, give: "lume" }, { x: 330, y: 354, give: "bandeira" },
    ],
    placas: [
      { x: 480, y: 460, texto: "Acende os 2 cristais e pise no núcleo aberto!" },
    ],
    dicas: [{ x: 180, y: 240 }, { x: 780, y: 240 }, { x: 480, y: 150 }],
    pads: [], barreiras: [], coracoes: [{ x: 780, y: 292 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    boss5: { x: 480 },
    bandeira: { x: 480, y: 460 }, inicio: { x: 360, y: 420 },
  },
  // ---------------- FASE 6: RAÍZES DO MUNDO ----------------
  {
    nome: "Vale das Sementes", tema: "sementes", par: 260, largura: 4800,
    plataformas: [
      P(0, 460, 900, 80), P(960, 392, 150, 20), P(1180, 460, 520, 80),
      VG(1780, 300, 150, 460, 0.1), P(2020, 330, 150, 20), P(2240, 392, 150, 20),
      P(2460, 460, 560, 80),
      EST(3100, 430, 150, "s1", "primavera"), EST(3100, 330, 150, "s1", "verao"),
      P(3330, 460, 470, 80),
      VG(3880, 320, 150, 460, 0.55), P(4120, 350, 150, 20), P(4340, 460, 460, 80),
      P(1720, 540, 360, 40), P(3030, 540, 380, 40), P(3820, 540, 360, 40),
      P(1660, 492, 110, 20), P(3020, 492, 100, 20), P(3810, 492, 110, 20),
    ],
    rota: [0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12],
    aneis: [].concat(ringLine(150, 420, 4), ringArc(1830, 360, 4, 160, 60), ringLine(2560, 420, 4), ringArc(3130, 390, 4, 160, 40), ringLine(4400, 420, 4)),
    inimigos: [
      { x: 1350, y: 434, alcance: 120, tipo: "semente" }, { x: 2600, y: 434, alcance: 140, tipo: "semente" },
      { x: 3500, y: 434, alcance: 100 },
    ],
    espinhos: [],
    checkpoints: [{ x: 850, y: 460 }, { x: 1250, y: 460 }, { x: 2500, y: 460 }, { x: 3400, y: 460 }, { x: 4400, y: 460 }],
    pacotes: [
      { x: 1300, y: 420, give: "florescer" }, { x: 2550, y: 420, give: "florescer" },
      { x: 3900, y: 420, give: "florescer" }, { x: 4450, y: 420, give: "mola" },
    ],
    placas: [
      { x: 120, y: 460, texto: "Vinha cresce: suba nela!" },
      { x: 1240, y: 460, texto: "Cuidado com a semente saltadora!" },
      { x: 2820, y: 460, texto: "Toque no totem para mudar a estação!" },
      { x: 3700, y: 460, texto: "Florescer faz a vinha crescer já" },
    ],
    dicas: [{ x: 1855, y: 390 }, { x: 2900, y: 390 }, { x: 3955, y: 390 }],
    pads: [], barreiras: [], coracoes: [{ x: 3175, y: 292 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [{ x: 2900, y: 460, group: "s1" }],
    bandeira: { x: 4720, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Bosque das Estações", tema: "estacoes", par: 275, largura: 5000,
    plataformas: [
      P(0, 460, 860, 80), VO(930, 392, 260, 48, 0.15), P(1260, 392, 150, 20),
      P(1480, 460, 540, 80),
      EST(2100, 430, 150, "e1", "primavera"), EST(2100, 330, 150, "e1", "verao"), EST(2100, 380, 150, "e1", "outono"),
      P(2330, 460, 480, 80),
      VG(2890, 300, 150, 460, 0.4), P(3130, 330, 150, 20),
      P(3350, 460, 520, 80),
      EST(3950, 430, 260, "e2", "inverno"), EST(3950, 330, 150, "e2", "primavera"),
      P(4300, 460, 700, 80),
      P(870, 540, 420, 40), P(2030, 540, 380, 40), P(2830, 540, 360, 40), P(3880, 540, 460, 40),
      P(2020, 492, 100, 20), P(2820, 492, 110, 20), P(3870, 492, 100, 20), P(3920, 392, 100, 20),
    ],
    rota: [0, 1, 2, 3, 4, 7, 8, 9, 10, 11, 13],
    aneis: [].concat(ringLine(150, 420, 4), ringArc(960, 350, 4, 220, 30), ringLine(2400, 420, 4), ringArc(2940, 360, 4, 160, 60), ringLine(4400, 420, 4)),
    inimigos: [
      { x: 1600, y: 434, alcance: 130, tipo: "semente" }, { x: 3450, y: 434, alcance: 150, tipo: "semente" },
      { x: 2500, y: 434, alcance: 100 },
    ],
    espinhos: [{ x: 4500, y: 446, w: 90 }],
    checkpoints: [{ x: 800, y: 460 }, { x: 1520, y: 460 }, { x: 2380, y: 460 }, { x: 3400, y: 460 }, { x: 4350, y: 460 }],
    pacotes: [
      { x: 700, y: 420, give: "florescer" }, { x: 2450, y: 420, give: "florescer" },
      { x: 3500, y: 420, give: "florescer" }, { x: 4400, y: 420, give: "mola" },
    ],
    placas: [
      { x: 120, y: 460, texto: "Ponte de vinha: espere crescer!" },
      { x: 1880, y: 460, texto: "Cada estação tem a sua plataforma" },
      { x: 3700, y: 460, texto: "Inverno: plataforma de gelo, freia cedo!" },
    ],
    dicas: [{ x: 1060, y: 330 }, { x: 1920, y: 390 }, { x: 3780, y: 390 }],
    pads: [], barreiras: [], coracoes: [{ x: 2175, y: 292 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [{ x: 1920, y: 460, group: "e1" }, { x: 3780, y: 460, group: "e2" }],
    bandeira: { x: 4920, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Rio das Raízes", tema: "raizes", par: 290, largura: 5100,
    plataformas: [
      P(0, 460, 820, 80), VG(900, 310, 150, 460, 0.3), P(1140, 340, 150, 20),
      VO(1360, 340, 280, 48, 0.6),
      P(1710, 460, 500, 80),
      EST(2290, 430, 150, "r1", "primavera"), EST(2290, 330, 260, "r1", "inverno"),
      P(2630, 460, 480, 80),
      VG(3190, 290, 150, 460, 0.15), P(3430, 320, 150, 20), P(3650, 392, 150, 20),
      P(3870, 460, 1230, 80),
      P(840, 540, 360, 40), P(1300, 540, 420, 40), P(2220, 540, 420, 40), P(3130, 540, 360, 40),
      P(830, 492, 110, 20), P(1290, 492, 100, 20), P(1340, 430, 100, 20),
      P(2210, 492, 100, 20), P(2240, 392, 100, 20), P(3120, 492, 110, 20),
    ],
    rota: [0, 1, 2, 3, 4, 5, 7, 8, 9, 10, 11],
    aneis: [].concat(ringLine(150, 420, 4), ringArc(930, 370, 4, 160, 60), ringArc(1390, 300, 4, 240, 30), ringLine(2700, 420, 4), ringArc(3220, 350, 4, 160, 60), ringLine(4600, 420, 4)),
    inimigos: [
      { x: 1800, y: 434, alcance: 140, tipo: "semente" }, { x: 4000, y: 434, alcance: 150, tipo: "semente" },
      { x: 2750, y: 434, alcance: 110 }, { x: 4600, y: 434, alcance: 130, tipo: "semente" },
    ],
    espinhos: [{ x: 4300, y: 446, w: 100 }],
    checkpoints: [{ x: 760, y: 460 }, { x: 1760, y: 460 }, { x: 2680, y: 460 }, { x: 3920, y: 460 }],
    pacotes: [
      { x: 600, y: 420, give: "florescer" }, { x: 1850, y: 420, give: "florescer" },
      { x: 2800, y: 420, give: "florescer" }, { x: 4050, y: 420, give: "florescer" },
    ],
    placas: [
      { x: 120, y: 460, texto: "Raízes por baixo: há chão seguro" },
      { x: 1200, y: 340, texto: "Ponte de vinha: espere crescer!" },
      { x: 2050, y: 460, texto: "Inverno: plataforma de gelo, freia cedo!" },
      { x: 3050, y: 460, texto: "Florescer faz a vinha crescer já" },
    ],
    dicas: [{ x: 975, y: 380 }, { x: 1500, y: 280 }, { x: 3265, y: 360 }],
    pads: [], barreiras: [], coracoes: [{ x: 2420, y: 292 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [{ x: 2120, y: 460, group: "r1" }],
    bandeira: { x: 5020, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Coração da Floresta", tema: "coracao", par: 305, largura: 5300,
    plataformas: [
      P(0, 460, 840, 80),
      EST(920, 430, 150, "h1", "primavera"), EST(920, 330, 150, "h1", "verao"),
      P(1150, 460, 460, 80),
      VG(1690, 300, 150, 460, 0.5), P(1930, 330, 150, 20), VO(2150, 330, 270, 48, 0.2),
      P(2490, 460, 520, 80),
      EST(3090, 430, 260, "h2", "inverno"), EST(3090, 330, 150, "h2", "outono"),
      P(3440, 460, 480, 80),
      VG(4000, 290, 150, 460, 0.7), P(4240, 320, 150, 20), P(4460, 392, 150, 20),
      P(4680, 460, 620, 80),
      P(850, 540, 380, 40), P(1630, 540, 360, 40), P(2090, 540, 420, 40), P(3020, 540, 460, 40), P(3940, 540, 360, 40),
      P(850, 492, 100, 20), P(880, 392, 100, 20), P(1620, 492, 110, 20),
      P(2080, 492, 100, 20), P(2130, 430, 100, 20), P(3010, 492, 100, 20), P(3040, 392, 100, 20), P(3930, 492, 110, 20),
    ],
    rota: [0, 1, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14],
    aneis: [].concat(ringLine(150, 420, 4), ringArc(950, 390, 4, 160, 40), ringArc(1720, 360, 4, 160, 60), ringArc(2180, 290, 4, 240, 30), ringLine(3550, 420, 4), ringArc(4030, 350, 4, 160, 60), ringLine(4900, 420, 4)),
    inimigos: [
      { x: 1250, y: 434, alcance: 140, tipo: "semente" }, { x: 2600, y: 434, alcance: 150, tipo: "semente" },
      { x: 3550, y: 434, alcance: 110 }, { x: 4800, y: 434, alcance: 140, tipo: "semente" },
    ],
    espinhos: [{ x: 4900, y: 446, w: 100 }],
    checkpoints: [{ x: 780, y: 460 }, { x: 1200, y: 460 }, { x: 2540, y: 460 }, { x: 3490, y: 460 }, { x: 4730, y: 460 }],
    pacotes: [
      { x: 500, y: 420, give: "florescer" }, { x: 1300, y: 420, give: "florescer" },
      { x: 2650, y: 420, give: "florescer" }, { x: 3600, y: 420, give: "florescer" }, { x: 4780, y: 420, give: "mola" },
    ],
    placas: [
      { x: 120, y: 460, texto: "Tudo junto: vinha, estação e sementes!" },
      { x: 700, y: 460, texto: "Toque no totem para mudar a estação!" },
      { x: 2850, y: 460, texto: "Inverno: plataforma de gelo, freia cedo!" },
      { x: 3850, y: 460, texto: "Florescer faz a vinha crescer já" },
    ],
    dicas: [{ x: 740, y: 390 }, { x: 1765, y: 380 }, { x: 2920, y: 390 }],
    pads: [], barreiras: [], coracoes: [{ x: 995, y: 292 }, { x: 3165, y: 292 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [{ x: 740, y: 460, group: "h1" }, { x: 2920, y: 460, group: "h2" }],
    bandeira: { x: 5220, y: 460 }, inicio: { x: 60, y: 420 },
  },
  // ---------------- CHEFE DA FASE 6: ÁRVORE ANCIÃ ----------------
  {
    nome: "Arena da Árvore Anciã", tema: "arvore", par: 320, largura: 960,
    plataformas: [
      P(0, 460, 960, 80),
      P(96, 330, 168, 22), P(696, 330, 168, 22),
      P(340, 300, 280, 22),
      P(300, 392, 110, 20), P(550, 392, 110, 20),
    ],
    rota: [0],
    aneis: [].concat(ringLine(380, 420, 2), ringLine(560, 420, 2), ringLine(160, 292, 2), ringLine(760, 292, 2), ringLine(460, 262, 2), ringLine(330, 354, 2), ringLine(600, 354, 2))
      .map((r) => ({ x: r.x, y: r.y, respawn: 6 })),
    inimigos: [], espinhos: [],
    checkpoints: [{ x: 350, y: 460 }],
    pacotes: [
      { x: 360, y: 420, give: "florescer" }, { x: 600, y: 420, give: "florescer" }, { x: 330, y: 354, give: "bandeira" },
    ],
    placas: [
      { x: 480, y: 460, texto: "Faz florir os 2 botões e pisa no coração aberto!" },
    ],
    dicas: [{ x: 180, y: 240 }, { x: 780, y: 240 }, { x: 480, y: 150 }],
    pads: [], barreiras: [], coracoes: [{ x: 780, y: 292 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [],
    boss6: { x: 480 },
    bandeira: { x: 480, y: 460 }, inicio: { x: 360, y: 420 },
  },
  // ---------------- FASE 7: MARÉS DA LUA (níveis 35–38; a arena 39 e a ligação da fase são a etapa 6) ----------------
  {
    nome: "Praia da Lua Cheia", tema: "praiaLua", par: 335, largura: 5680, moon: true,
    plataformas: [
      P(0, 460, 1000, 80), P(1000, 460, 800, 80),
      CON(1180, 320, 180), CON(1450, 320, 180), P(1760, 320, 260, 80), P(2090, 392, 150, 20),
      P(2240, 460, 160, 80), P(2400, 460, 340, 80),
      P(2620, 60, 260, 20), P(2950, 60, 230, 20),
      P(2740, 460, 320, 80), P(3060, 460, 340, 80),
      P(3400, 460, 310, 80), P(3710, 460, 900, 80),
      CON(3920, 320, 180), CON(4210, 320, 180), P(4570, 320, 260, 80), P(4900, 392, 150, 20),
      P(5120, 460, 560, 80),
      P(2000, 540, 340, 40), P(2260, 492, 110, 20), P(4810, 540, 340, 40), P(5070, 492, 110, 20),
    ],
    rota: [0, 1, 4, 5, 6, 7, 8, 9, 11, 12, 13, 16, 17, 18],
    aneis: [].concat(ringLine(150, 420, 4), ringLine(1080, 415, 3), ringLine(1490, 280, 3), ringLine(2700, 104, 3), ringLine(3000, 104, 3), ringLine(3450, 420, 3), ringLine(3790, 415, 3), ringLine(4240, 280, 3), ringLine(5200, 420, 3)),
    inimigos: [
      { x: 600, y: 434, alcance: 120 }, { x: 3500, y: 434, alcance: 110 },
    ],
    espinhos: [{ x: 5350, y: 446, w: 90 }],
    checkpoints: [{ x: 900, y: 460 }, { x: 1520, y: 320 }, { x: 1900, y: 320 }, { x: 2350, y: 460 }, { x: 3350, y: 460 }, { x: 3650, y: 460 }, { x: 4280, y: 320 }, { x: 5200, y: 460 }],
    pacotes: [
      { x: 2480, y: 420, give: "ancora" }, { x: 5450, y: 420, give: "mola" },
    ],
    placas: [
      { x: 120, y: 460, texto: "A maré sobe e desce — espere no refúgio" },
      { x: 2500, y: 460, texto: "Na faixa violeta, você cai para cima!" },
      { x: 3450, y: 460, texto: "Conchas são refúgio seco" },
    ],
    dicas: [{ x: 1270, y: 250 }, { x: 2560, y: 390 }, { x: 2700, y: 150 }],
    pads: [], barreiras: [], coracoes: [{ x: 1540, y: 282 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [],
    gravZones: [{ x: 2620, y: 0, w: 560, h: 540, id: "p1" }],
    gravSwitches: [],
    tides: [
      { x: 1000, w: 800, baseY: 460, lowY: 430, highY: 330, period: 14, phase: 0 },
      { x: 3710, w: 900, baseY: 460, lowY: 430, highY: 330, period: 14, phase: 0 },
    ],
    medusas: [],
    bandeira: { x: 5580, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Gruta Invertida", tema: "grutaLua", par: 350, largura: 5160, moon: true,
    plataformas: [
      P(0, 460, 680, 80), P(680, 460, 340, 80),
      P(900, 60, 340, 20), P(1310, 60, 390, 20),
      P(1020, 460, 560, 80), P(1580, 460, 340, 80),
      P(1920, 460, 300, 80), P(2220, 460, 340, 80),
      P(2440, 60, 300, 20), P(2810, 90, 300, 20), P(3180, 120, 260, 20),
      P(2560, 460, 760, 80), P(3320, 460, 340, 80),
      P(3660, 460, 800, 80), P(4460, 460, 700, 80),
      P(2050, 392, 150, 20), P(3800, 392, 150, 20), P(4020, 330, 150, 20),
    ],
    rota: [0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 12, 13, 14],
    aneis: [].concat(ringLine(150, 420, 4), ringLine(960, 104, 3), ringLine(1400, 104, 3), ringLine(2000, 420, 3), ringLine(2520, 104, 3), ringLine(2890, 134, 3), ringLine(3240, 164, 3), ringLine(3700, 420, 3), ringLine(4060, 290, 3), ringLine(4550, 420, 4)),
    inimigos: [
      { x: 500, y: 434, alcance: 120 }, { x: 2000, y: 434, alcance: 110 }, { x: 3900, y: 434, alcance: 130 },
    ],
    espinhos: [{ x: 4700, y: 446, w: 90 }],
    checkpoints: [{ x: 780, y: 460 }, { x: 1900, y: 460 }, { x: 2300, y: 460 }, { x: 3600, y: 460 }, { x: 4520, y: 460 }],
    pacotes: [
      { x: 760, y: 420, give: "ancora" }, { x: 2320, y: 420, give: "ancora" },
      { x: 2960, y: 118, give: "ancora" }, { x: 4900, y: 420, give: "mola" },
    ],
    placas: [
      { x: 120, y: 460, texto: "Na faixa violeta, você cai para cima!" },
      { x: 700, y: 460, texto: "Toque no cristal para inverter a gravidade" },
      { x: 2250, y: 460, texto: "Um cristal por zona: toque de novo para desfazer" },
    ],
    dicas: [{ x: 1120, y: 205 }, { x: 2660, y: 205 }, { x: 2960, y: 170 }],
    pads: [], barreiras: [], coracoes: [{ x: 4095, y: 292 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [],
    gravZones: [
      { x: 900, y: 0, w: 800, h: 540, id: "g1" },
      { x: 2440, y: 0, w: 1000, h: 540, id: "g2" },
    ],
    gravSwitches: [
      { x: 1120, y: 270, zoneId: "g1" },
      { x: 2660, y: 270, zoneId: "g2" },
    ],
    tides: [],
    medusas: [],
    bandeira: { x: 5060, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Mar de Prata", tema: "marPrata", par: 365, largura: 5600, moon: true,
    plataformas: [
      P(0, 460, 900, 80), P(900, 460, 1100, 80),
      CON(1120, 320, 180), CON(1420, 320, 220), CON(1740, 320, 180),
      P(1960, 320, 280, 80), P(2310, 392, 150, 20), P(2530, 460, 640, 80),
      P(3170, 460, 1200, 80),
      CON(3390, 320, 180), CON(3690, 320, 220), CON(4010, 320, 180),
      P(4330, 320, 280, 80), P(4680, 392, 150, 20), P(4900, 460, 700, 80),
      P(2220, 540, 340, 40), P(2500, 492, 110, 20), P(4590, 540, 340, 40), P(4870, 492, 110, 20),
    ],
    rota: [0, 1, 5, 6, 7, 8, 12, 13, 14],
    aneis: [].concat(ringLine(150, 420, 4), ringLine(960, 415, 3), ringLine(1150, 280, 3), ringLine(1780, 280, 3), ringLine(2000, 280, 3), ringLine(2600, 420, 3), ringLine(3240, 415, 3), ringLine(3430, 280, 3), ringLine(4050, 280, 3), ringLine(4960, 420, 4)),
    inimigos: [
      { x: 500, y: 434, alcance: 120 }, { x: 2750, y: 434, alcance: 110 },
    ],
    espinhos: [{ x: 5200, y: 446, w: 90 }],
    checkpoints: [{ x: 820, y: 460 }, { x: 1210, y: 320 }, { x: 2100, y: 320 }, { x: 2600, y: 460 }, { x: 3480, y: 320 }, { x: 4470, y: 320 }, { x: 4960, y: 460 }],
    pacotes: [
      { x: 1200, y: 282, give: "ancora" }, { x: 3050, y: 420, give: "ancora" }, { x: 5300, y: 420, give: "mola" },
    ],
    placas: [
      { x: 120, y: 460, texto: "A maré sobe e desce — espere no refúgio" },
      { x: 760, y: 460, texto: "Pise na medusa por cima!" },
      { x: 2900, y: 460, texto: "A corrente empurra: use a Âncora" },
    ],
    dicas: [{ x: 1520, y: 180 }, { x: 3220, y: 390 }, { x: 3800, y: 180 }],
    pads: [], barreiras: [], coracoes: [{ x: 3820, y: 282 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [],
    gravZones: [],
    gravSwitches: [],
    tides: [
      { x: 900, w: 1100, baseY: 460, lowY: 430, highY: 330, period: 14, phase: 0 },
      { x: 3170, w: 1200, baseY: 460, lowY: 430, highY: 330, period: 14, phase: 0, currentDir: -1 },
    ],
    medusas: [
      { x: 1480, y: 230, amp: 15, period: 4, phase: 0, alcance: 80 },
      { x: 3750, y: 230, amp: 15, period: 4, phase: 0.5, alcance: 80 },
    ],
    bandeira: { x: 5500, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Templo da Maré", tema: "temploMare", par: 380, largura: 7320, moon: true,
    plataformas: [
      P(0, 460, 820, 80), P(820, 460, 800, 80),
      CON(1000, 320, 200), CON(1300, 320, 220), P(1580, 320, 260, 80), P(1910, 392, 150, 20),
      P(2060, 460, 120, 80), P(2180, 460, 340, 80),
      P(2400, 60, 330, 20), P(2800, 90, 400, 20),
      P(2520, 460, 560, 80), P(3080, 460, 340, 80), P(3420, 460, 230, 80),
      P(3650, 460, 1000, 80),
      CON(3850, 320, 180), CON(4130, 320, 220), P(4610, 320, 260, 80), P(4940, 392, 150, 20),
      P(5090, 460, 90, 80), P(5180, 460, 340, 80),
      P(5400, 60, 640, 20),
      P(5520, 460, 400, 80), P(5920, 460, 340, 80),
      P(6200, 90, 300, 20), P(6570, 60, 270, 20),
      P(6260, 460, 460, 80), P(6720, 460, 340, 80), P(7060, 460, 260, 80),
      P(1820, 540, 340, 40), P(2100, 492, 110, 20), P(4850, 540, 340, 40), P(5130, 492, 110, 20),
    ],
    rota: [0, 1, 4, 5, 6, 7, 8, 9, 11, 12, 13, 16, 17, 18, 19, 20, 22, 23, 24, 26, 27],
    aneis: [].concat(ringLine(150, 420, 4), ringLine(880, 415, 3), ringLine(1040, 280, 3), ringLine(2460, 104, 3), ringLine(2880, 134, 3), ringLine(3450, 420, 3), ringLine(3720, 415, 3), ringLine(3890, 280, 3), ringLine(5480, 104, 3), ringLine(6260, 134, 3), ringLine(6640, 104, 3), ringLine(7100, 420, 3)),
    inimigos: [
      { x: 400, y: 434, alcance: 120 }, { x: 5250, y: 434, alcance: 120 },
    ],
    espinhos: [{ x: 7050, y: 446, w: 90 }],
    checkpoints: [{ x: 740, y: 460 }, { x: 1100, y: 320 }, { x: 1700, y: 320 }, { x: 2320, y: 460 }, { x: 3350, y: 460 }, { x: 3940, y: 320 }, { x: 4730, y: 320 }, { x: 5220, y: 460 }, { x: 6120, y: 460 }, { x: 6950, y: 460 }],
    pacotes: [
      { x: 2280, y: 420, give: "ancora" }, { x: 3550, y: 420, give: "ancora" },
      { x: 5300, y: 420, give: "ancora" }, { x: 6320, y: 118, give: "ancora" }, { x: 7000, y: 420, give: "mola" },
    ],
    placas: [
      { x: 640, y: 460, texto: "Pise na medusa por cima!" },
      { x: 2200, y: 460, texto: "Toque no cristal para inverter a gravidade" },
      { x: 3600, y: 460, texto: "A corrente empurra: use a Âncora" },
      { x: 5150, y: 460, texto: "Interruptores em cadeia: um abre o próximo" },
    ],
    dicas: [{ x: 1400, y: 180 }, { x: 2620, y: 205 }, { x: 3490, y: 300 }, { x: 5620, y: 205 }, { x: 6420, y: 205 }],
    pads: [], barreiras: [], coracoes: [{ x: 4240, y: 282 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [],
    gravZones: [
      { x: 2400, y: 0, w: 800, h: 540, id: "t1" },
      { x: 5400, y: 0, w: 640, h: 540, id: "t2" },
      { x: 6200, y: 0, w: 640, h: 540, id: "t3" },
    ],
    gravSwitches: [
      { x: 2620, y: 270, zoneId: "t1" },
      { x: 5620, y: 270, zoneId: "t2" },
      { x: 6420, y: 270, zoneId: "t3" },
    ],
    tides: [
      { x: 820, w: 800, baseY: 460, lowY: 430, highY: 330, period: 14, phase: 0 },
      { x: 3650, w: 1000, baseY: 460, lowY: 430, highY: 330, period: 14, phase: 0, currentDir: -1 },
    ],
    medusas: [
      { x: 1360, y: 230, amp: 15, period: 4, phase: 0, alcance: 70 },
      { x: 3450, y: 385, amp: 15, period: 4, phase: 0.25, alcance: 70 },
      { x: 4190, y: 230, amp: 15, period: 4, phase: 0.5, alcance: 70 },
    ],
    bandeira: { x: 7220, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Arena do Leviatã", tema: "arenaLeviata", par: 395, largura: 960, moon: true,
    plataformas: [
      P(300, 460, 360, 80),
      P(0, 60, 960, 20),
      P(0, 540, 300, 80), P(660, 540, 300, 80),
      P(120, 400, 140, 20), P(700, 400, 140, 20),
      P(120, 140, 140, 20), P(700, 140, 140, 20),
    ],
    rota: [0],
    aneis: [].concat(ringLine(120, 420, 2), ringLine(790, 420, 2), ringLine(120, 118, 2), ringLine(790, 118, 2), ringLine(460, 420, 2), ringLine(460, 118, 2), ringLine(170, 362, 2), ringLine(750, 179, 2))
      .map((r) => ({ x: r.x, y: r.y, respawn: 6 })),
    inimigos: [], espinhos: [],
    checkpoints: [{ x: 350, y: 460 }],
    pacotes: [
      { x: 360, y: 420, give: "ancora" }, { x: 600, y: 420, give: "ancora" },
      { x: 360, y: 104, give: "ancora" }, { x: 600, y: 104, give: "ancora" },
      { x: 480, y: 420, give: "gota" }, { x: 480, y: 104, give: "bandeira" },
    ],
    placas: [
      { x: 480, y: 460, texto: "Pise no Leviatã 5 vezes — dos dois lados!" },
      { x: 360, y: 460, texto: "Quando a arena piscar, a gravidade vai inverter!" },
      { x: 600, y: 460, texto: "A Âncora ignora a inversão" },
    ],
    dicas: [{ x: 150, y: 330 }, { x: 810, y: 330 }, { x: 190, y: 230 }, { x: 770, y: 230 }],
    pads: [], barreiras: [], coracoes: [{ x: 480, y: 420 }, { x: 480, y: 118 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [],
    nados: [{ x: 0, y: 470, w: 300, h: 150 }, { x: 660, y: 470, w: 300, h: 150 }],
    gravZones: [], gravSwitches: [], tides: [], medusas: [],
    boss7: { x: 480 },
    bandeira: { x: 480, y: 460 }, inicio: { x: 360, y: 420 },
  },
  {
    nome: "Portas da Forja", tema: "portasForja", par: 410, largura: 3900, forge: true,
    plataformas: [
      P(0, 460, 700, 80), TAP(700, 460, 360, 1), P(1060, 460, 700, 80),
      P(1090, 360, 140, 20), PRESS(1250, 460, 0), P(1420, 300, 180, 20),
      P(1660, 392, 150, 20), P(1870, 460, 250, 80), TAP(2120, 460, 420, -1),
      P(2540, 460, 560, 80), P(2580, 360, 140, 20), PRESS(2750, 460, 0.5),
      P(2930, 300, 200, 20), P(3190, 392, 150, 20), P(3400, 460, 500, 80),
    ],
    rota: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
    aneis: [].concat(ringLine(150, 420, 4), ringLine(760, 420, 4), ringLine(1280, 200, 3), ringLine(1460, 262, 3), ringArc(1900, 420, 4, 200, 40), ringLine(2200, 420, 4), ringLine(2780, 200, 3), ringLine(2970, 262, 3), ringLine(3480, 420, 4)),
    inimigos: [
      { x: 400, y: 434, alcance: 110 }, { x: 3550, y: 434, alcance: 100 },
    ],
    espinhos: [{ x: 3680, y: 446, w: 90 }],
    checkpoints: [{ x: 600, y: 460 }, { x: 1150, y: 460 }, { x: 1900, y: 460 }, { x: 2650, y: 460 }, { x: 3450, y: 460 }],
    pacotes: [
      { x: 300, y: 420, give: "luar" }, { x: 2250, y: 420, give: "mola" }, { x: 3500, y: 420, give: null },
    ],
    placas: [
      { x: 120, y: 460, texto: "Tapete rolante: ele te leva — ou corre contra ele!" },
      { x: 320, y: 460, texto: "Luar: gravidade da lua, saltos gigantes!" },
      { x: 1050, y: 460, texto: "Martelo da forja: espera a sombra e atravessa!" },
      { x: 1120, y: 360, texto: "Fique no topo do martelo enquanto ele descansa!" },
    ],
    dicas: [{ x: 760, y: 420 }, { x: 1310, y: 180 }, { x: 2330, y: 420 }, { x: 2810, y: 180 }],
    pads: [], barreiras: [], coracoes: [{ x: 1725, y: 354 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [], gravZones: [], gravSwitches: [], tides: [], medusas: [], railes: [],
    bandeira: { x: 3820, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Rio de Metal", tema: "rioMetal", par: 425, largura: 4700, forge: true,
    plataformas: [
      P(0, 460, 640, 80),
      FORJA(700, 460, 150, 0), FORJA(880, 460, 150, 0.5), FORJA(1060, 460, 150, 0),
      FORJA(1240, 460, 150, 0.5), FORJA(1420, 460, 150, 0),
      P(1740, 460, 420, 80), HT(2220, 442, 110, 160), P(2380, 300, 170, 20),
      P(2600, 392, 150, 20), P(2810, 460, 300, 80),
      CRT(3130, 460, 130), FORJA(3310, 460, 150, 0.5), FORJA(3490, 460, 150, 0),
      FORJA(3670, 460, 150, 0.5), FORJA(3850, 460, 150, 0), P(4110, 460, 590, 80),
    ],
    rota: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
    aneis: [].concat(ringLine(150, 420, 4), ringLine(730, 420, 3), ringLine(1090, 420, 3), ringLine(1450, 420, 3), ringLine(1800, 420, 4), ringArc(2200, 400, 4, 240, 50), ringLine(2420, 262, 3), ringLine(3160, 420, 3), ringLine(3520, 420, 3), ringLine(3880, 420, 3), ringLine(4200, 420, 4)),
    inimigos: [
      { x: 1950, y: 434, tipo: "brasaviva", alcance: 110 }, { x: 4300, y: 434, alcance: 110 },
    ],
    espinhos: [{ x: 4450, y: 446, w: 90 }],
    checkpoints: [{ x: 560, y: 460 }, { x: 1800, y: 460 }, { x: 3060, y: 460 }, { x: 4160, y: 460 }],
    pacotes: [
      { x: 200, y: 420, give: "luar" }, { x: 2050, y: 420, give: "chuva" }, { x: 4200, y: 420, give: null },
    ],
    placas: [
      { x: 140, y: 460, texto: "Metal fundido não se nada!" },
      { x: 560, y: 460, texto: "Placa de metal: atravessa fria, foge quando brilhar!" },
      { x: 1800, y: 460, texto: "Crosta temporária afunda: não pare!" },
      { x: 2860, y: 460, texto: "Placa de metal: atravessa fria, foge quando brilhar!" },
    ],
    dicas: [{ x: 775, y: 400 }, { x: 1155, y: 400 }, { x: 2280, y: 300 }, { x: 3445, y: 400 }],
    pads: [], barreiras: [], coracoes: [{ x: 2465, y: 262 }],
    perigos: [
      { x: 640, y: 505, w: 1100, h: 115, tipo: "lava" },
      { x: 3110, y: 505, w: 1000, h: 115, tipo: "lava" },
    ],
    molas: [], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [], gravZones: [], gravSwitches: [], tides: [], medusas: [], railes: [],
    bandeira: { x: 4620, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Bigorna Celeste", tema: "bigorna", par: 440, largura: 5100, forge: true,
    plataformas: [
      P(0, 460, 560, 80), P(560, 392, 140, 20), P(1430, 330, 200, 20),
      P(1740, 360, 170, 20), P(2000, 150, 230, 20), P(3140, 460, 440, 80),
      PRESS(3300, 460, 0), P(3200, 360, 130, 20), P(3480, 300, 180, 20),
      P(3720, 392, 150, 20), P(3930, 460, 300, 80), P(4790, 460, 310, 80),
    ],
    rota: [0, 1, 2, 3, 4, 5, 7, 6, 8, 9, 10, 11],
    aneis: [].concat(ringLine(150, 420, 4), ringLine(590, 354, 3), ringLine(800, 262, 4), ringLine(1100, 262, 3), ringLine(1520, 292, 3), ringLine(1980, 220, 3), ringLine(2070, 112, 3), [{ x: 2500, y: 188 }, { x: 2620, y: 223 }, { x: 2740, y: 258 }], ringLine(3360, 200, 3), ringLine(3520, 262, 3), ringLine(4400, 282, 4), ringLine(4830, 420, 3)),
    inimigos: [
      { x: 300, y: 434, alcance: 100 }, { x: 4900, y: 434, alcance: 80 },
    ],
    espinhos: [],
    checkpoints: [{ x: 480, y: 460 }, { x: 1520, y: 330 }, { x: 2070, y: 150 }, { x: 3180, y: 460 }, { x: 3960, y: 460 }, { x: 4830, y: 460 }],
    pacotes: [
      { x: 200, y: 420, give: "luar" }, { x: 2100, y: 112, give: "mola" }, { x: 4000, y: 420, give: null },
    ],
    placas: [
      { x: 140, y: 460, texto: "Carril de íman: encosta e ele te leva!" },
      { x: 560, y: 392, texto: "Pule do carril quando quiser!" },
      { x: 3180, y: 460, texto: "Martelo da forja: espera a sombra e atravessa!" },
      { x: 3960, y: 460, texto: "Carril de íman: encosta e ele te leva!" },
    ],
    dicas: [{ x: 640, y: 240 }, { x: 1980, y: 240 }, { x: 2700, y: 200 }, { x: 3300, y: 180 }],
    pads: [], barreiras: [], coracoes: [{ x: 2130, y: 112 }],
    perigos: [
      { x: 4230, y: 505, w: 560, h: 115, tipo: "lava" },
    ],
    molas: [], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [], gravZones: [], gravSwitches: [], tides: [], medusas: [],
    railes: [
      { x1: 620, y1: 300, x2: 1420, y2: 300 },
      { x1: 1980, y1: 360, x2: 1980, y2: 130 },
      { x1: 2300, y1: 150, x2: 3100, y2: 380 },
      { x1: 4290, y1: 320, x2: 4850, y2: 320 },
    ],
    bandeira: { x: 5020, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Coração da Estrela", tema: "coracaoEstrela", par: 455, largura: 6300, forge: true,
    plataformas: [
      P(0, 460, 600, 80), TAP(600, 460, 380, 1), P(980, 460, 380, 80),
      P(1010, 360, 140, 20), PRESS(1150, 460, 0.5), P(1350, 300, 180, 20),
      P(1590, 460, 260, 80),
      FORJA(1910, 460, 150, 0), FORJA(2080, 460, 150, 0.5), FORJA(2290, 460, 150, 0),
      FORJA(2490, 460, 150, 0.5), CR(2690, 460, 140), P(2900, 460, 340, 80),
      P(3160, 392, 140, 20), P(4120, 330, 200, 20), P(4420, 460, 280, 80),
      TAP(4700, 460, 400, -1), P(5100, 460, 560, 80), P(5140, 360, 140, 20),
      PRESS(5310, 460, 0), P(5480, 300, 180, 20), P(5720, 392, 150, 20),
      P(5930, 460, 370, 80),
    ],
    rota: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22],
    aneis: [].concat(ringLine(150, 420, 4), ringLine(660, 420, 4), ringLine(1180, 200, 3), ringLine(1390, 262, 3), ringLine(1940, 420, 3), ringLine(2320, 420, 3), ringLine(2520, 420, 3), ringLine(2940, 420, 4), ringLine(3500, 262, 4), ringLine(4200, 292, 3), ringLine(4760, 420, 4), ringLine(5340, 200, 3), ringLine(5520, 262, 3), ringLine(5960, 420, 3)),
    inimigos: [
      { x: 300, y: 434, alcance: 100 }, { x: 3000, y: 434, tipo: "brasaviva", alcance: 100 }, { x: 6050, y: 434, alcance: 90 },
    ],
    espinhos: [{ x: 6100, y: 446, w: 90 }],
    checkpoints: [{ x: 520, y: 460 }, { x: 1020, y: 460 }, { x: 1620, y: 460 }, { x: 2940, y: 460 }, { x: 4200, y: 330 }, { x: 4460, y: 460 }, { x: 5140, y: 460 }, { x: 5960, y: 460 }],
    pacotes: [
      { x: 200, y: 420, give: "luar" }, { x: 2950, y: 420, give: "chuva" }, { x: 4500, y: 420, give: "luar" }, { x: 5980, y: 420, give: null },
    ],
    placas: [
      { x: 140, y: 460, texto: "Tudo junto: tapete, martelo, placa e carril!" },
      { x: 560, y: 460, texto: "Placa de metal: atravessa fria, foge quando brilhar!" },
      { x: 3160, y: 392, texto: "Carril de íman: encosta e ele te leva!" },
      { x: 5140, y: 460, texto: "Martelo da forja: espera a sombra e atravessa!" },
    ],
    dicas: [{ x: 1210, y: 180 }, { x: 1990, y: 400 }, { x: 3700, y: 240 }, { x: 5370, y: 180 }],
    pads: [], barreiras: [], coracoes: [{ x: 4260, y: 292 }],
    perigos: [
      { x: 1850, y: 505, w: 1050, h: 115, tipo: "lava" },
    ],
    molas: [], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [], gravZones: [], gravSwitches: [], tides: [], medusas: [],
    railes: [
      { x1: 3300, y1: 300, x2: 4100, y2: 300 },
    ],
    bandeira: { x: 6220, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Arena do Colosso", tema: "arenaColosso", par: 470, largura: 960, forge: true,
    plataformas: [
      P(0, 460, 200, 80), TAP(200, 460, 200, 1), P(400, 460, 160, 80),
      TAP(560, 460, 200, -1), P(760, 460, 200, 80),
      P(415, 384, 130, 76), P(50, 392, 130, 20), P(780, 392, 130, 20),
    ],
    rota: [2],
    aneis: [].concat(ringLine(430, 346, 2), ringLine(90, 354, 2), ringLine(800, 354, 2), ringLine(250, 420, 2), ringLine(660, 420, 2), ringLine(460, 420, 2))
      .map((r) => ({ x: r.x, y: r.y, respawn: 6 })),
    inimigos: [], espinhos: [],
    checkpoints: [{ x: 470, y: 460 }],
    pacotes: [
      { x: 330, y: 420, give: "luar" }, { x: 630, y: 420, give: "luar" }, { x: 480, y: 346, give: "bandeira" },
    ],
    placas: [
      { x: 480, y: 460, texto: "Pise nos 2 foles e pise no núcleo do Colosso 6 vezes!" },
      { x: 330, y: 460, texto: "Os punhos marcam o chão: sai da sombra!" },
      { x: 630, y: 460, texto: "Faíscas caem do céu: olha as marcas!" },
    ],
    dicas: [{ x: 115, y: 320 }, { x: 845, y: 320 }, { x: 480, y: 230 }],
    pads: [], barreiras: [], coracoes: [{ x: 480, y: 346 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [], gravZones: [], gravSwitches: [], tides: [], medusas: [], railes: [],
    boss8: { x: 480 },
    bandeira: { x: 480, y: 460 }, inicio: { x: 80, y: 420 },
  },
  {
    nome: "Galeria dos Véus", tema: "galeriaVeus", par: 485, largura: 3000, veil: true,
    plataformas: [
      P(0, 460, 700, 80), P(1200, 460, 760, 80), P(1950, 290, 320, 20),
      P(2350, 340, 300, 20), P(2650, 460, 350, 80),
      P(720, 545, 220, 75), P(2050, 540, 600, 80), P(1930, 290, 30, 170),
    ],
    rota: [0, 1, 2, 3, 4],
    aneis: [].concat(ringLine(180, 420, 6, 70), ringArc(740, 420, 3, 140, 40), ringLine(1350, 420, 6, 70), ringLine(2000, 250, 4, 70), ringLine(2400, 300, 3, 80), ringLine(2700, 420, 4, 70)),
    inimigos: [
      { x: 1500, y: 434, alcance: 120 }, { x: 2750, y: 434, alcance: 100 },
    ],
    espinhos: [],
    checkpoints: [{ x: 1250, y: 460 }, { x: 2400, y: 340 }],
    pacotes: [
      { x: 300, y: 420, give: "anel" }, { x: 1400, y: 420, give: "mola" },
    ],
    placas: [
      { x: 140, y: 460, texto: "Portais do Véu: entra num e sai no par da mesma cor!" },
      { x: 1820, y: 460, texto: "A seta mostra onde vais sair!" },
    ],
    dicas: [{ x: 560, y: 400 }, { x: 1900, y: 400 }, { x: 2050, y: 250 }],
    pads: [], barreiras: [], coracoes: [],
    perigos: [], molas: [{ x: 760, y: 545 }, { x: 2300, y: 540 }], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [], gravZones: [], gravSwitches: [], tides: [], medusas: [], railes: [],
    portais: [POR(600, 386, 1, "prata"), POR(1237, 386, 1, "prata"), POR(1877, 386, 2, "violeta"), POR(2027, 216, 2, "violeta")],
    zonasEspelho: [], prismas: [],
    bandeira: { x: 2950, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "O Outro Lado", tema: "outroLado", par: 500, largura: 2800, veil: true,
    plataformas: [
      P(0, 460, 900, 80), P(900, 460, 1000, 80), P(1900, 460, 900, 80),
      ESP(1700, 392, 150), ESP(1480, 332, 150), ESP(1260, 282, 150), ESP(1040, 332, 170),
      DOOR(1980, 240, 26, 220, "porta1"),
    ],
    rota: [0, 1, 2],
    aneis: [].concat(ringLine(180, 420, 6, 70), ringLine(1000, 420, 7, 110), ringLine(2100, 420, 7, 80),
      [{ x: 1775, y: 352, mirror: true }, { x: 1555, y: 292, mirror: true }, { x: 1335, y: 242, mirror: true }, { x: 1125, y: 292, mirror: true }]),
    inimigos: [
      { x: 2300, y: 434, alcance: 110 },
    ],
    espinhos: [],
    checkpoints: [{ x: 1850, y: 460 }, { x: 2050, y: 460 }],
    pacotes: [
      { x: 400, y: 420, give: "anel" }, { x: 850, y: 420, give: "estrelaguia" },
    ],
    placas: [
      { x: 140, y: 460, texto: "Zona-espelho: o teu reflexo copia-te ao contrário!" },
      { x: 950, y: 460, texto: "O reflexo prime os prismas do outro lado!" },
    ],
    dicas: [{ x: 500, y: 400 }, { x: 1400, y: 400 }, { x: 1125, y: 300 }],
    pads: [], barreiras: [], coracoes: [],
    perigos: [], molas: [], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [], gravZones: [], gravSwitches: [], tides: [], medusas: [], railes: [],
    portais: [],
    zonasEspelho: [ZE(900, 1000, 1400)],
    prismas: [PRI(1125, 332, "porta1")],
    bandeira: { x: 2720, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Prismas Partidos", tema: "prismas", par: 515, largura: 3200, veil: true,
    plataformas: [
      P(0, 460, 800, 80), P(800, 460, 1100, 80), P(1900, 460, 500, 80),
      P(2400, 460, 200, 80), ESP(2620, 400, 150), ESP(2820, 400, 150), P(3000, 460, 200, 80),
      ESP(1620, 392, 150, "pa", false), ESP(1400, 332, 150, "pa", false),
      ESP(1350, 392, 140, "pa", true), ESP(1180, 322, 150, "pa", true), ESP(960, 352, 170, "pa", true),
      DOOR(1980, 240, 26, 220, "porta2"), P(2600, 540, 400, 80),
    ],
    rota: [0, 1, 2, 3, 4, 5, 6],
    aneis: [].concat(ringLine(180, 420, 5, 70), ringLine(900, 420, 6, 120), ringLine(2050, 420, 5, 70), ringLine(3040, 420, 3, 50),
      [{ x: 1695, y: 352, mirror: true }, { x: 1475, y: 292, mirror: true }, { x: 1420, y: 352, mirror: true }, { x: 1255, y: 282, mirror: true }, { x: 1045, y: 312, mirror: true },
       { x: 2695, y: 360 }, { x: 2895, y: 360 }]),
    inimigos: [
      { x: 2200, y: 434, alcance: 100 }, { x: 3060, y: 434, alcance: 50 },
    ],
    espinhos: [],
    checkpoints: [{ x: 1850, y: 460 }, { x: 2050, y: 460 }, { x: 2450, y: 460 }],
    pacotes: [
      { x: 400, y: 420, give: "anel" }, { x: 750, y: 420, give: "estrelaguia" }, { x: 2520, y: 420, give: "estrelaguia" },
    ],
    placas: [
      { x: 140, y: 460, texto: "Prismas trocam as plataformas-espelho de conjunto!" },
      { x: 2450, y: 460, texto: "Estrela Guia: as plataformas-espelho seguram-te por 6s!" },
    ],
    dicas: [{ x: 850, y: 400 }, { x: 2550, y: 400 }, { x: 1700, y: 300 }],
    pads: [], barreiras: [], coracoes: [],
    perigos: [], molas: [{ x: 2950, y: 540 }], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [], gravZones: [], gravSwitches: [], tides: [], medusas: [], railes: [],
    portais: [],
    zonasEspelho: [ZE(800, 1100, 1350), ZE(2400, 800, 2800)],
    prismas: [PRI(1475, 332, "pa"), PRI(1045, 352, "porta2")],
    bandeira: { x: 3120, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Salão dos Mil Reflexos", tema: "salaoReflexos", par: 530, largura: 3400, veil: true,
    plataformas: [
      P(0, 460, 700, 80), P(820, 460, 500, 80), P(1320, 460, 1000, 80),
      P(2320, 460, 400, 80), P(2720, 460, 680, 80), P(700, 540, 620, 80),
      ESP(2080, 392, 150), ESP(1860, 332, 150), ESP(1640, 282, 150),
      DOOR(2400, 240, 26, 220, "porta3"),
      ESP(2850, 380, 150), ESP(3050, 330, 150),
    ],
    rota: [0, 1, 2, 3, 4],
    aneis: [].concat(ringLine(180, 420, 5, 70), ringLine(900, 420, 5, 80), ringLine(1400, 420, 6, 120), ringLine(2500, 420, 4, 70), ringLine(2780, 420, 5, 110),
      [{ x: 2155, y: 352, mirror: true }, { x: 1935, y: 292, mirror: true }, { x: 1715, y: 242, mirror: true },
       { x: 2000, y: 320 }, { x: 2067, y: 320 }, { x: 2130, y: 320 }, { x: 2925, y: 340 }, { x: 3125, y: 290 }]),
    inimigos: [
      { x: 1000, y: 434, alcance: 90 },
      { x: 2050, y: 360, tipo: "sentinela" },
      { x: 3150, y: 350, tipo: "sentinela" },
    ],
    espinhos: [],
    checkpoints: [{ x: 900, y: 460 }, { x: 2280, y: 460 }, { x: 2500, y: 460 }],
    pacotes: [
      { x: 300, y: 420, give: "anel" }, { x: 2780, y: 420, give: "estrelaguia" },
    ],
    placas: [
      { x: 140, y: 460, texto: "Atravessa o portal: a zona-espelho está do outro lado!" },
      { x: 2750, y: 460, texto: "Sentinela do Véu: só é pisável quando o reflexo a distrai!" },
    ],
    dicas: [{ x: 620, y: 400 }, { x: 1500, y: 400 }, { x: 2050, y: 300 }, { x: 2900, y: 400 }],
    pads: [], barreiras: [], coracoes: [],
    perigos: [], molas: [{ x: 1250, y: 540 }], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [], gravZones: [], gravSwitches: [], tides: [], medusas: [], railes: [],
    portais: [POR(597, 386, 1, "dourado"), POR(877, 386, 1, "dourado")],
    zonasEspelho: [ZE(1320, 1000, 1820), ZE(2720, 680, 3060)],
    prismas: [PRI(1935, 332, "porta3")],
    bandeira: { x: 3320, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Arena do Reflexo", tema: "arenaReflexo", par: 545, largura: 960, veil: true,
    plataformas: [
      P(0, 460, 960, 80), P(400, 364, 160, 20),
      ESPX(150, 400, 150, "L"), ESPX(660, 400, 150, "R"),
    ],
    rota: [0],
    aneis: [
      { x: 180, y: 420, respawn: 6 }, { x: 300, y: 420, respawn: 6 }, { x: 440, y: 324, respawn: 6 },
      { x: 520, y: 324, respawn: 6 }, { x: 660, y: 420, respawn: 6 }, { x: 780, y: 420, respawn: 6 },
      { x: 480, y: 420, respawn: 6 }, { x: 225, y: 360, respawn: 6 },
    ],
    inimigos: [], espinhos: [],
    checkpoints: [{ x: 60, y: 460 }],
    pacotes: [
      { x: 200, y: 420, give: "estrelaguia" },
    ],
    placas: [
      { x: 150, y: 460, texto: "O Reflexo copia-te! Atravessa um portal para o desincronizar — e pisa-o!" },
    ],
    dicas: [{ x: 480, y: 300 }, { x: 110, y: 380 }, { x: 850, y: 380 }],
    pads: [], barreiras: [], coracoes: [{ x: 480, y: 324 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [], gravZones: [], gravSwitches: [], tides: [], medusas: [], railes: [],
    portais: [POR(87, 386, 1, "violeta"), POR(827, 386, 1, "violeta")],
    zonasEspelho: [], prismas: [],
    boss9: { x: 480 },
    bandeira: { x: 905, y: 460 }, inicio: { x: 40, y: 420 },
  },
  {
    nome: "Dunas do Amanhecer", tema: "dunasAmanhecer", par: 560, largura: 3000, tempo: true,
    plataformas: [
      P(0, 460, 760, 80), P(760, 460, 800, 80), P(1100, 392, 150, 20),
      AREIA(1580, 460, 200), AREIA(1810, 460, 150),
      P(1990, 460, 510, 80), P(2620, 460, 380, 80),
      P(1540, 545, 500, 75),
    ],
    rota: [0, 1, 3, 4, 5, 6],
    aneis: [].concat(ringLine(180, 420, 6, 70), ringLine(800, 420, 5, 110), ringLine(1120, 352, 3, 50), ringArc(1560, 420, 5, 380, 40), ringLine(2050, 420, 6, 70), ringArc(2480, 420, 4, 160, 50), ringLine(2680, 420, 4, 70)),
    inimigos: [
      { x: 950, y: 434, alcance: 180, tipo: "escaravelho" }, { x: 2720, y: 434, alcance: 90, tipo: "escaravelho" },
    ],
    espinhos: [],
    checkpoints: [{ x: 1500, y: 460 }, { x: 2450, y: 460 }],
    pacotes: [
      { x: 300, y: 420, give: "anel" }, { x: 1300, y: 420, give: "mola" }, { x: 2200, y: 420, give: "reflexo" },
    ],
    placas: [
      { x: 140, y: 460, texto: "Ampulheta dourada: o tempo abranda — saltos com calma!" },
      { x: 900, y: 460, texto: "Escaravelho do tempo: pisa-o quando ele virar!" },
      { x: 1450, y: 460, texto: "Areia desmorona: não pares!" },
      { x: 2150, y: 460, texto: "Reflexo: o teu clone prime interruptores e pega anéis!" },
      { x: 2350, y: 460, texto: "Ampulheta azul: o tempo acelera!" },
    ],
    dicas: [{ x: 480, y: 400 }, { x: 1175, y: 350 }, { x: 1660, y: 400 }, { x: 2550, y: 400 }],
    pads: [], barreiras: [], coracoes: [],
    perigos: [], molas: [{ x: 1980, y: 545 }], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [], gravZones: [], gravSwitches: [], tides: [], medusas: [], railes: [],
    portais: [], zonasEspelho: [], prismas: [],
    zonasTempo: [ZF(640, 860, "lento"), ZF(2400, 500, "rapido")], ampulhetas: [],
    bandeira: { x: 2940, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Templo das Ampulhetas", tema: "temploAmpulhetas", par: 575, largura: 3200, tempo: true,
    plataformas: [
      P(0, 460, 760, 80), P(760, 460, 540, 80),
      AREIA(1330, 460, 180), AREIA(1540, 460, 180),
      P(1750, 460, 370, 80), P(2120, 460, 430, 80), P(2150, 372, 160, 20),
      P(2700, 460, 500, 80),
      P(1280, 545, 560, 75),
    ],
    rota: [0, 1, 2, 3, 4, 5, 7],
    aneis: [].concat(ringLine(180, 420, 6, 70), ringLine(800, 420, 5, 90), ringArc(1310, 420, 5, 420, 40), ringLine(1780, 420, 4, 70), ringLine(2180, 420, 5, 70), ringLine(2180, 332, 3, 50), ringArc(2530, 420, 4, 190, 50), ringLine(2750, 420, 5, 70)),
    inimigos: [
      { x: 950, y: 434, alcance: 140, tipo: "escaravelho" }, { x: 1850, y: 434, alcance: 80, tipo: "escaravelho" }, { x: 2750, y: 434, alcance: 60, tipo: "escaravelho" },
    ],
    espinhos: [],
    checkpoints: [{ x: 1250, y: 460 }, { x: 2200, y: 460 }],
    pacotes: [
      { x: 300, y: 420, give: "anel" }, { x: 1900, y: 420, give: "mola" }, { x: 2450, y: 420, give: "reflexo" },
    ],
    placas: [
      { x: 140, y: 460, texto: "Ampulheta-interruptor: toca para inverter o tempo da zona!" },
      { x: 900, y: 460, texto: "Escaravelho do tempo: pisa-o quando ele virar!" },
      { x: 1250, y: 460, texto: "Areia desmorona: não pares!" },
      { x: 2400, y: 460, texto: "Reflexo: o clone prime a ampulheta por ti!" },
    ],
    dicas: [{ x: 820, y: 400 }, { x: 1420, y: 400 }, { x: 2230, y: 320 }, { x: 2600, y: 400 }],
    pads: [], barreiras: [], coracoes: [],
    perigos: [], molas: [{ x: 1800, y: 545 }], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [], gravZones: [], gravSwitches: [], tides: [], medusas: [], railes: [],
    portais: [], zonasEspelho: [], prismas: [],
    zonasTempo: [ZF(700, 1100, "lento"), ZF(2050, 800, "rapido")],
    ampulhetas: [AMP(820, 460, 0), AMP(2230, 372, 1)],
    bandeira: { x: 3140, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Rio de Areia", tema: "rioAreia", par: 590, largura: 3200, tempo: true,
    plataformas: [
      P(0, 460, 760, 80),
      DUNA(800, 470, 150, 130, 0), DUNA(1080, 470, 150, 150, 0.5), DUNA(1400, 470, 150, 130, 0.25), DUNA(1680, 470, 150, 110, 0.75),
      P(1840, 460, 560, 80),
      AREIA(2440, 460, 170), AREIA(2640, 460, 170),
      P(2850, 460, 350, 80),
      P(700, 545, 1200, 75), P(2400, 545, 500, 75),
    ],
    rota: [0, 1, 2, 3, 4, 5, 6, 7, 8],
    aneis: [].concat(ringLine(180, 420, 6, 70), ringLine(820, 400, 3, 55), ringLine(1100, 380, 3, 55), ringLine(1420, 400, 3, 55), ringLine(1700, 400, 3, 55), ringLine(1900, 420, 6, 70), ringArc(2420, 420, 5, 400, 40), ringLine(2880, 420, 4, 60)),
    inimigos: [
      { x: 1000, y: 519, alcance: 150, tipo: "escaravelho" }, { x: 2100, y: 434, alcance: 130, tipo: "escaravelho" }, { x: 2950, y: 434, alcance: 80, tipo: "escaravelho" },
    ],
    espinhos: [],
    checkpoints: [{ x: 1950, y: 460 }, { x: 2880, y: 460 }],
    pacotes: [
      { x: 300, y: 420, give: "anel" }, { x: 2050, y: 420, give: "reflexo" },
    ],
    placas: [
      { x: 140, y: 460, texto: "Dunas móveis: sobe e desce com elas!" },
      { x: 560, y: 460, texto: "Ampulheta dourada: o tempo abranda — saltos com calma!" },
      { x: 700, y: 460, texto: "Escaravelho do tempo: pisa-o quando ele virar!" },
      { x: 2000, y: 460, texto: "Escaravelho do tempo: pisa-o quando ele virar!" },
      { x: 2380, y: 460, texto: "Areia desmorona: não pares!" },
    ],
    dicas: [{ x: 875, y: 400 }, { x: 1155, y: 380 }, { x: 2120, y: 400 }, { x: 2520, y: 400 }],
    pads: [], barreiras: [], coracoes: [],
    perigos: [], molas: [{ x: 1800, y: 545 }, { x: 2820, y: 545 }], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [], gravZones: [], gravSwitches: [], tides: [], medusas: [], railes: [],
    portais: [], zonasEspelho: [], prismas: [],
    zonasTempo: [ZF(700, 1200, "lento"), ZF(2350, 600, "rapido")], ampulhetas: [],
    bandeira: { x: 3140, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Câmara da Esfinge", tema: "camaraEsfinge", par: 605, largura: 3400, tempo: true,
    plataformas: [
      P(0, 460, 700, 80), P(700, 460, 360, 80),
      AREIA(1090, 460, 180), AREIA(1300, 460, 180),
      P(1510, 460, 360, 80),
      DUNA(1920, 470, 150, 150, 0), DUNA(2240, 470, 150, 170, 0.5),
      P(2540, 372, 300, 20), P(2900, 460, 500, 80),
      P(1050, 545, 560, 75), P(1870, 545, 700, 75),
    ],
    rota: [0, 1, 2, 3, 4, 5, 6, 7, 8],
    aneis: [].concat(ringLine(180, 420, 6, 70), ringLine(740, 420, 4, 70), ringArc(1070, 420, 5, 420, 40), ringLine(1540, 420, 4, 70), ringLine(1940, 380, 3, 55), ringLine(2260, 360, 3, 55), ringLine(2560, 332, 4, 60), ringLine(2940, 420, 5, 70)),
    inimigos: [
      { x: 800, y: 434, alcance: 120, tipo: "escaravelho" }, { x: 3000, y: 434, alcance: 110, tipo: "escaravelho" },
    ],
    espinhos: [],
    checkpoints: [{ x: 1000, y: 460 }, { x: 2620, y: 372 }],
    pacotes: [
      { x: 300, y: 420, give: "anel" }, { x: 2580, y: 332, give: "reflexo" },
    ],
    placas: [
      { x: 140, y: 460, texto: "Tudo junto: tempo, areia, dunas e escaravelhos!" },
      { x: 1000, y: 460, texto: "Areia desmorona: não pares!" },
      { x: 1800, y: 460, texto: "Dunas móveis: sobe e desce com elas!" },
      { x: 1550, y: 460, texto: "Ampulheta-interruptor: toca para inverter o tempo da zona!" },
      { x: 2580, y: 372, texto: "Reflexo: o clone prime a ampulheta por ti!" },
    ],
    dicas: [{ x: 800, y: 400 }, { x: 1180, y: 400 }, { x: 1995, y: 380 }, { x: 2680, y: 320 }],
    pads: [], barreiras: [], coracoes: [],
    perigos: [], molas: [{ x: 1560, y: 545 }, { x: 2500, y: 545 }], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [], gravZones: [], gravSwitches: [], tides: [], medusas: [], railes: [],
    portais: [], zonasEspelho: [], prismas: [],
    zonasTempo: [ZF(640, 900, "lento"), ZF(2600, 800, "rapido")],
    ampulhetas: [AMP(1600, 460, 0), AMP(2680, 372, 1)],
    bandeira: { x: 3340, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Arena da Esfinge", tema: "arenaEsfinge", par: 620, largura: 960, tempo: true,
    plataformas: [
      P(0, 460, 960, 80),
      ESTATUA(110, 372, 130, 0), ESTATUA(415, 364, 130, 1), ESTATUA(720, 372, 130, 2),
    ],
    rota: [0],
    aneis: [
      { x: 175, y: 332, respawn: 6 }, { x: 480, y: 324, respawn: 6 }, { x: 785, y: 332, respawn: 6 },
      { x: 180, y: 420, respawn: 6 }, { x: 300, y: 420, respawn: 6 }, { x: 480, y: 420, respawn: 6 },
      { x: 660, y: 420, respawn: 6 }, { x: 780, y: 420, respawn: 6 },
    ],
    inimigos: [], espinhos: [],
    checkpoints: [{ x: 60, y: 460 }],
    pacotes: [
      { x: 200, y: 420, give: "reflexo" },
    ],
    placas: [
      { x: 150, y: 460, texto: "Esfinge: pisa as estátuas na ordem dos símbolos!" },
      { x: 720, y: 460, texto: "Onda de areia: salta ou refugia-te nas estátuas!" },
    ],
    dicas: [{ x: 480, y: 300 }, { x: 175, y: 330 }, { x: 785, y: 330 }],
    pads: [], barreiras: [], coracoes: [{ x: 480, y: 324 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [], gravZones: [], gravSwitches: [], tides: [], medusas: [], railes: [],
    portais: [], zonasEspelho: [], prismas: [],
    zonasTempo: [], ampulhetas: [],
    boss10: { x: 480 },
    bandeira: { x: 905, y: 460 }, inicio: { x: 40, y: 420 },
  },
  // ---------------- Fase 11 · Coro dos Anjos ----------------
  {
    nome: "Escadaria Celeste", tema: "escadariaCeleste", par: 635, largura: 3000, coro: true,
    plataformas: [
      P(0, 460, 700, 80), P(800, 460, 620, 80), P(1520, 460, 520, 80), P(2140, 460, 700, 80),
      P(560, 545, 1600, 75), // chão de segurança sob a escadaria
      NOTA(716, 392, 150, 2, 0, 3), NOTA(892, 324, 150, 3, 1, 3), NOTA(1068, 256, 150, 4, 2, 3),
      NOTA(1244, 324, 150, 3, 3, 3), NOTA(1420, 392, 150, 2, 4, 3),
      P(1600, 320, 180, 22),
      NOTA(1806, 368, 150, 1, 6, 3), NOTA(1982, 392, 150, 0, 7, 3),
      P(2680, 372, 180, 22),
      NOTA(2320, 392, 150, 2, 1, 3), NOTA(2496, 324, 150, 3, 2, 3),
    ],
    rota: [0, 5, 6, 7, 8, 9, 2, 10, 11, 12, 3],
    aneis: [
      ...ringLine(120, 420, 5, 34), ...ringLine(360, 420, 4, 34),
      ...ringArc(756, 348, 3, 80, 22), ...ringArc(932, 280, 3, 80, 22), ...ringArc(1108, 212, 3, 80, 22),
      ...ringArc(1284, 280, 3, 80, 22), ...ringArc(1460, 348, 3, 80, 22),
      ...ringLine(1660, 420, 4, 34), ...ringLine(2200, 420, 5, 34),
      ...ringArc(2360, 348, 3, 80, 22), ...ringArc(2536, 280, 3, 80, 22), ...ringArc(2720, 328, 3, 80, 22),
    ],
    inimigos: [{ x: 430, alcance: 130, y: 434, vel: 52 }], espinhos: [],
    checkpoints: [{ x: 60, y: 460 }, { x: 1560, y: 460 }, { x: 2200, y: 460 }],
    pacotes: [{ x: 240, y: 420, give: "tempo" }, { x: 1620, y: 280, give: "mola" }],
    placas: [
      { x: 120, y: 460, texto: "Notas brilham antes de sumir: espera a tua nota!" },
      { x: 820, y: 460, texto: "A melodia repete-se: há sempre chão seguro para esperar" },
      { x: 1560, y: 460, texto: "Pauta do céu: atravessa as notas para as tocar (opcional)!" },
    ],
    dicas: [{ x: 791, y: 300 }, { x: 1143, y: 220 }, { x: 1690, y: 280 }],
    pads: [], barreiras: [], coracoes: [{ x: 1690, y: 280 }],
    perigos: [], molas: [{ x: 780, y: 545 }], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [], gravZones: [], gravSwitches: [], tides: [], medusas: [], railes: [],
    portais: [], zonasEspelho: [], prismas: [], zonasTempo: [], ampulhetas: [],
    sinos: [], colunasLuz: [],
    pautas: [PAUTA(796, 326, 2), PAUTA(972, 258, 3), PAUTA(1148, 190, 4), PAUTA(1324, 258, 3), PAUTA(1500, 326, 2), PAUTA(2400, 326, 2), PAUTA(2576, 258, 3)],
    bandeira: { x: 2800, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Sinos do Amanhecer", tema: "sinosAmanhecer", par: 650, largura: 3200, coro: true,
    plataformas: [
      P(0, 460, 760, 80), P(1200, 460, 600, 80), P(2240, 460, 760, 80),
      P(640, 545, 1760, 75), // chão de segurança sob as pontes
      PONTE(800, 392, 170, 2, 0), PONTE(1004, 392, 170, 3, 0),
      P(1360, 340, 170, 22),
      PONTE(1564, 300, 170, 4, 1), PONTE(1768, 260, 170, 3, 1),
      P(1972, 320, 170, 22),
    ],
    rota: [0, 4, 5, 1, 6, 7, 8, 9, 2],
    aneis: [
      ...ringLine(120, 420, 5, 34),
      ...ringArc(845, 348, 3, 80, 22), ...ringArc(1049, 348, 3, 80, 22),
      ...ringLine(1260, 420, 4, 34), ...ringArc(1405, 296, 3, 80, 22),
      ...ringArc(1609, 256, 3, 80, 22), ...ringArc(1813, 216, 3, 80, 22), ...ringArc(2017, 276, 3, 80, 22),
      ...ringLine(2300, 420, 5, 34), ...ringLine(2660, 420, 4, 34),
    ],
    inimigos: [
      { x: 460, alcance: 180, y: 434, vel: 54 },
      { x: 2640, alcance: 260, y: 434, vel: 58 },
    ], espinhos: [],
    checkpoints: [{ x: 60, y: 460 }, { x: 1240, y: 460 }, { x: 2280, y: 460 }],
    pacotes: [{ x: 240, y: 420, give: "tempo" }, { x: 1400, y: 300, give: "mola" }],
    placas: [
      { x: 120, y: 460, texto: "Sino do coro: toca para fazer surgir a ponte de notas!" },
      { x: 700, y: 460, texto: "A ponte dura pouco: atravessa sem parar!" },
      { x: 1240, y: 460, texto: "Tempo: abranda inimigos e perigos por 4s!" },
    ],
    dicas: [{ x: 885, y: 300 }, { x: 1649, y: 210 }, { x: 2057, y: 260 }],
    pads: [], barreiras: [], coracoes: [{ x: 2057, y: 280 }],
    perigos: [], molas: [{ x: 1180, y: 545 }], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [], gravZones: [], gravSwitches: [], tides: [], medusas: [], railes: [],
    portais: [], zonasEspelho: [], prismas: [], zonasTempo: [], ampulhetas: [],
    sinos: [SINO(700, 460, 0), SINO(1440, 340, 1)], colunasLuz: [],
    pautas: [PAUTA(885, 326, 2), PAUTA(1649, 234, 4), PAUTA(2057, 254, 3)],
    bandeira: { x: 2920, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Rio de Luz", tema: "rioLuz", par: 665, largura: 3400, coro: true,
    plataformas: [
      P(0, 460, 700, 80), P(900, 300, 190, 22), P(1300, 460, 520, 80),
      P(1960, 460, 700, 80), P(2800, 460, 500, 80),
      P(640, 545, 2260, 75), // chão de segurança sob colunas e notas
      NOTA(1300, 380, 150, 2, 2, 3), NOTA(1484, 380, 150, 3, 3, 3),
      P(1700, 330, 180, 22), P(2860, 300, 180, 22),
    ],
    rota: [0, 1, 2, 6, 7, 8, 3, 9, 4],
    aneis: [
      ...ringLine(120, 420, 5, 34), ...ringArc(945, 256, 3, 80, 22),
      ...ringLine(1360, 420, 4, 34), ...ringArc(1335, 336, 3, 80, 22), ...ringArc(1519, 336, 3, 80, 22),
      ...ringArc(1740, 286, 3, 80, 22), ...ringLine(2020, 420, 5, 34), ...ringLine(2380, 420, 4, 34),
      ...ringArc(2900, 256, 3, 80, 22), ...ringLine(3060, 420, 3, 34),
    ],
    inimigos: [
      { x: 360, alcance: 160, y: 434, vel: 56 },
      { x: 1500, min: 1400, max: 1750, y: 340, vel: 46, tipo: "querubim" },
      { x: 2100, min: 2050, max: 2200, y: 356, vel: 46, tipo: "querubim", coro: 1, coroIdx: 0 },
      { x: 2280, min: 2220, max: 2370, y: 356, vel: 46, tipo: "querubim", coro: 1, coroIdx: 1 },
      { x: 2460, min: 2390, max: 2540, y: 356, vel: 46, tipo: "querubim", coro: 1, coroIdx: 2 },
    ], espinhos: [],
    checkpoints: [{ x: 60, y: 460 }, { x: 1340, y: 460 }, { x: 2000, y: 460 }, { x: 2840, y: 460 }],
    pacotes: [{ x: 240, y: 420, give: "tempo" }, { x: 1750, y: 290, give: "mola" }],
    placas: [
      { x: 120, y: 460, texto: "Coluna de luz: entra e sobe — salta para sair no topo!" },
      { x: 1320, y: 460, texto: "Notas brilham antes de sumir: espera a tua nota!" },
      { x: 2000, y: 460, texto: "No coro, os querubins trocam de altura: olha o brilho!" },
    ],
    dicas: [{ x: 995, y: 240 }, { x: 1790, y: 270 }, { x: 2950, y: 240 }],
    pads: [], barreiras: [], coracoes: [{ x: 995, y: 260 }],
    perigos: [], molas: [{ x: 900, y: 545 }], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [], gravZones: [], gravSwitches: [], tides: [], medusas: [], railes: [],
    portais: [], zonasEspelho: [], prismas: [], zonasTempo: [], ampulhetas: [],
    sinos: [], colunasLuz: [LUZ(680, 180, 80, 365), LUZ(2620, 190, 80, 355)],
    pautas: [PAUTA(720, 300, 2), PAUTA(1375, 314, 2), PAUTA(2660, 300, 3), PAUTA(2940, 234, 4)],
    bandeira: { x: 3240, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Catedral do Coro", tema: "catedralCoro", par: 680, largura: 3800, coro: true,
    plataformas: [
      P(0, 460, 640, 80), P(1240, 460, 560, 80), P(2380, 460, 620, 80), P(3160, 460, 640, 80),
      P(560, 545, 3000, 75), // chão de segurança sob notas e pontes
      NOTA(672, 392, 150, 2, 0, 3), NOTA(848, 324, 150, 3, 1, 3), NOTA(1024, 392, 150, 2, 2, 3),
      P(1480, 340, 170, 22),
      PONTE(1684, 300, 170, 4, 0), PONTE(1888, 260, 170, 3, 0),
      P(2092, 320, 170, 22), P(2620, 290, 300, 22),
      NOTA(3200, 380, 150, 1, 5, 3), NOTA(3376, 380, 150, 0, 6, 3),
    ],
    rota: [0, 5, 6, 7, 1, 8, 9, 10, 11, 2, 12, 3],
    aneis: [
      ...ringLine(100, 420, 5, 34),
      ...ringArc(707, 348, 3, 80, 22), ...ringArc(883, 280, 3, 80, 22), ...ringArc(1059, 348, 3, 80, 22),
      ...ringLine(1300, 420, 4, 34), ...ringArc(1525, 296, 3, 80, 22),
      ...ringArc(1729, 256, 3, 80, 22), ...ringArc(1933, 216, 3, 80, 22), ...ringArc(2137, 276, 3, 80, 22),
      ...ringLine(2420, 420, 4, 34), ...ringArc(2725, 246, 3, 80, 22),
      ...ringLine(3220, 420, 4, 34), ...ringArc(3235, 336, 3, 80, 22), ...ringArc(3411, 336, 3, 80, 22),
    ],
    inimigos: [
      { x: 1400, min: 1300, max: 1600, y: 340, vel: 46, tipo: "querubim" },
      { x: 2500, min: 2460, max: 2620, y: 356, vel: 46, tipo: "querubim", coro: 1, coroIdx: 0 },
      { x: 2750, min: 2700, max: 2900, y: 356, vel: 46, tipo: "querubim", coro: 1, coroIdx: 1 },
      { x: 3410, alcance: 190, y: 434, vel: 60 },
    ], espinhos: [],
    checkpoints: [{ x: 60, y: 460 }, { x: 1280, y: 460 }, { x: 2420, y: 460 }, { x: 3200, y: 460 }],
    pacotes: [{ x: 220, y: 420, give: "tempo" }, { x: 1520, y: 300, give: "mola" }],
    placas: [
      { x: 120, y: 460, texto: "Tudo junto: notas, sinos, luz e querubins!" },
      { x: 600, y: 460, texto: "Notas brilham antes de sumir: espera a tua nota!" },
      { x: 1280, y: 460, texto: "Sino do coro: toca para fazer surgir a ponte de notas!" },
      { x: 2420, y: 460, texto: "Coluna de luz: entra e sobe — salta para sair no topo!" },
    ],
    dicas: [{ x: 923, y: 260 }, { x: 1769, y: 210 }, { x: 2765, y: 230 }],
    pads: [], barreiras: [], coracoes: [{ x: 2765, y: 250 }],
    perigos: [], molas: [{ x: 1200, y: 545 }], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [], gravZones: [], gravSwitches: [], tides: [], medusas: [], railes: [],
    portais: [], zonasEspelho: [], prismas: [], zonasTempo: [], ampulhetas: [],
    sinos: [SINO(1550, 340, 0)], colunasLuz: [LUZ(2440, 170, 80, 375)],
    pautas: [PAUTA(747, 326, 2), PAUTA(1769, 234, 4), PAUTA(2480, 300, 3), PAUTA(3275, 314, 1)],
    bandeira: { x: 3720, y: 460 }, inicio: { x: 60, y: 420 },
  },
  {
    nome: "Arena do Serafim", tema: "arenaSerafim", par: 695, largura: 960, coro: true,
    plataformas: [
      P(0, 460, 960, 80),
      SINO_PLAT(110, 372, 130, 0), SINO_PLAT(415, 364, 130, 1), SINO_PLAT(720, 372, 130, 2),
    ],
    rota: [0],
    aneis: [
      { x: 175, y: 332, respawn: 6 }, { x: 480, y: 324, respawn: 6 }, { x: 785, y: 332, respawn: 6 },
      { x: 180, y: 420, respawn: 6 }, { x: 300, y: 420, respawn: 6 }, { x: 480, y: 420, respawn: 6 },
      { x: 660, y: 420, respawn: 6 }, { x: 780, y: 420, respawn: 6 },
    ],
    inimigos: [], espinhos: [],
    checkpoints: [{ x: 60, y: 460 }],
    pacotes: [{ x: 200, y: 420, give: "tempo" }],
    placas: [
      { x: 150, y: 460, texto: "Serafim: toca os sinos na ordem da melodia!" },
      { x: 720, y: 460, texto: "Rajada de notas: fica fora das colunas marcadas!" },
      { x: 480, y: 460, texto: "Onda do coro: salta ou refugia-te nos sinos!" },
    ],
    dicas: [{ x: 480, y: 300 }, { x: 175, y: 330 }, { x: 785, y: 330 }],
    pads: [], barreiras: [], coracoes: [{ x: 480, y: 324 }],
    perigos: [], molas: [], correntes: [], cortinas: [],
    escuridoes: [], interruptores: [], feixes: [], espelhos: [], alvos: [], cristaisLuz: [],
    totens: [], gravZones: [], gravSwitches: [], tides: [], medusas: [], railes: [],
    portais: [], zonasEspelho: [], prismas: [], zonasTempo: [], ampulhetas: [],
    sinos: [], colunasLuz: [], pautas: [],
    boss11: { x: 480 },
    bandeira: { x: 905, y: 460 }, inicio: { x: 40, y: 420 },
  },
];

// ---------------- Validação de completabilidade (pura) ----------------
// Rampa liga duas plataformas (extremos encostados aos topos)?
function rampLink(level, a, b) {
  const near = (x, y, p) => x >= p.x - 46 && x <= p.x + p.w + 46 && Math.abs(y - p.y) <= 26;
  for (const r of level.rampas || []) {
    if (near(r.x1, r.y1, a) && near(r.x2, r.y2, b)) return true;
    if (near(r.x2, r.y2, a) && near(r.x1, r.y1, b)) return true;
  }
  return false;
}
// Rampa no fim de `a` lança (pulo com impulso) até `b`?
function rampLaunchReach(level, a, b) {
  for (const r of level.rampas || []) {
    const nearA = r.x1 >= a.x - 46 && r.x1 <= a.x + a.w + 46 && Math.abs(r.y1 - a.y) <= 26;
    if (!nearA || b.x < r.x2 - 46) continue;
    const vx = 420, vy = PHYS.JUMP + launchBoost(vx, r);
    const t = airtimeToRise(r.y2 - b.y, vy);
    if (t > 0 && b.x - r.x2 <= vx * t - 10) return true;
  }
  return false;
}
function validateSonic(level) {
  const problems = [];
  const plats = level.plataformas;
  for (const r of level.rampas || []) {
    const ang = Math.abs(rampAngle(r)) * 180 / Math.PI;
    if (ang > 50) problems.push(`rampa em x=${r.x1} inclinada demais (${ang.toFixed(0)}°)`);
    if (Math.hypot(r.x2 - r.x1, r.y2 - r.y1) < 80) problems.push(`rampa em x=${r.x1} curta demais`);
    const endNear = (x, y) => plats.some((p) => x >= p.x - 46 && x <= p.x + p.w + 46 && Math.abs(y - p.y) <= 26) ||
      (level.rampas || []).some((o) => o !== r && Math.abs(o.x1 - x) < 46 && Math.abs(o.y1 - y) <= 26);
    if (!endNear(r.x1, r.y1)) problems.push(`rampa em x=${r.x1} sem plataforma no início`);
    const launchOk = plats.some((p) => p.x > r.x2 - 46 && rampLaunchReach(level, { x: r.x1, y: r.y1, w: 1 }, p));
    if (!endNear(r.x2, r.y2) && !launchOk) problems.push(`rampa em x=${r.x1} não chega a plataforma nenhuma`);
    if (Math.abs(slopeAccel(r)) > PHYS.ACCEL_GROUND * 0.8 && slopeExitSpeed(PHYS.SPEED, r) <= 0) {
      problems.push(`rampa em x=${r.x1} impossível de subir`);
    }
    if (slopeExitSpeed(PHYS.SPEED, r) > SONIC.MOMENTUM_MAX + 1) problems.push(`rampa em x=${r.x1} passa do teto de momentum`);
  }
  for (const lp of level.loops || []) {
    const bottom = lp.cy + lp.r;
    const ground = plats.find((p) => Math.abs(p.y - bottom) <= 6 && p.x <= lp.cx - 30 && p.x + p.w >= lp.cx + 30);
    if (!ground) { problems.push(`loop em x=${lp.cx} sem chão por baixo (entrar devagar tem de ser seguro)`); continue; }
    let entry = 0;
    const pad = (level.pads || []).find((pd) => pd.x < lp.cx && lp.cx - pd.x < 420 && Math.abs(pd.y + 8 - bottom) < 30);
    if (pad) entry = PHYS.SPEED * 1.7;
    const rampDown = (level.rampas || []).find((r) => r.x2 <= lp.cx + 10 && lp.cx - r.x2 < 500 && r.y2 > r.y1);
    if (rampDown) entry = Math.max(entry, slopeExitSpeed(PHYS.SPEED, rampDown));
    if (lp.cx - ground.x >= 140) entry = Math.max(entry, PHYS.SPEED); // corrida plana chega à velocidade base
    if (entry < SONIC.LOOP_MIN + 4) problems.push(`loop em x=${lp.cx} sem velocidade de entrada garantida (${entry.toFixed(0)}px/s)`);
    const sim = loopSimulate(Math.max(entry, SONIC.LOOP_MIN), lp.r);
    if (!sim.completed) problems.push(`loop em x=${lp.cx} não completa à velocidade de entrada`);
    if (sim.exitSpeed < 180) problems.push(`loop em x=${lp.cx} sai devagar demais`);
    if (loopSimulate(SONIC.LOOP_MIN - 60, lp.r).completed) problems.push(`loop em x=${lp.cx} completa devagar demais (limiar sem sentido)`);
  }
  if (level.rotas) {
    for (const [nome, rota] of Object.entries(level.rotas)) {
      const needs = (level.rotasNecessita && level.rotasNecessita[nome]) || {};
      for (let i = 0; i < rota.length - 1; i++) {
        const a = plats[rota[i]], b = plats[rota[i + 1]];
        const need = needs[i];
        if (need === "spring") {
          const m = (level.molas || []).find((mm) => mm.x >= a.x && mm.x <= a.x + a.w + 40 && springCanReach(mm, b));
          if (!m) problems.push(`rota ${nome}: salto ${i} pede mola que alcance o alvo`);
        } else if (!bestReach(a, b, need) && !rampLink(level, a, b) && !rampLaunchReach(level, a, b)) {
          problems.push(`rota ${nome}: salto impossível entre ${i} e ${i + 1}`);
        }
      }
    }
    if (level.rotas.alta && level.rotas.baixa) {
      const baixas = level.rotas.baixa.map((i) => plats[i]);
      for (const i of level.rotas.alta) {
        const a = plats[i];
        if (level.rotas.baixa.includes(i)) continue;
        const under = baixas.some((b) => b.y > a.y && b.x < a.x + a.w && b.x + b.w > a.x);
        if (!under) problems.push(`rota alta em x=${a.x} sem rota baixa por baixo (queda mortal)`);
        for (const hz of level.perigos || []) {
          if (hz.x < a.x + a.w && hz.x + hz.w > a.x) problems.push(`perigo por baixo da rota alta em x=${a.x}`);
        }
      }
    }
  }
  return problems;
}
function validateLevel(level) {
  const problems = [];
  const plats = level.plataformas;
  // geometria sã: valores não-finitos quebram colisão e fazem o canvas lançar
  const TIPOS = { solid: 1, movel: 1, gelo: 1, fogo: 1, cortina: 1, rachado: 1, vinha: 1, crosta: 1, calor: 1, nuvem: 1, cristal: 1, porta: 1, vinhaG: 1, estacao: 1, concha: 1, tapete: 1, forja: 1, prensa: 1, espelho: 1, areia: 1, duna: 1, nota: 1 };
  for (const s of plats) {
    if (![s.x, s.y, s.w, s.h].every(Number.isFinite) || s.w <= 0 || s.h <= 0) {
      problems.push(`plataforma x=${s.x} com geometria não-finita (h=${JSON.stringify(s.h)})`);
    }
    if (!TIPOS[s.type]) problems.push(`plataforma x=${s.x} com tipo inválido ${JSON.stringify(s.type)}`);
    if (s.surface !== null && s.surface !== "gelo") problems.push(`plataforma x=${s.x} com superfície inválida ${JSON.stringify(s.surface)}`);
  }
  for (const c of level.checkpoints || []) {
    if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) problems.push("checkpoint com geometria não-finita");
  }
  if (!Number.isFinite(level.bandeira.x) || !Number.isFinite(level.bandeira.y)) problems.push("bandeira com geometria não-finita");
  if (!Number.isFinite(level.inicio.x) || !Number.isFinite(level.inicio.y)) problems.push("início com geometria não-finita");
  const route = level.rota.map((i) => plats[i]);
  for (let i = 0; i < route.length - 1; i++) {
    const need = level.rotaNecessita && level.rotaNecessita[i];
    if (!bestReach(route[i], route[i + 1], need) && !rampLink(level, route[i], route[i + 1]) && !rampLaunchReach(level, route[i], route[i + 1]) && !swimBridge(level, route[i], route[i + 1]) && !updraftBridge(level, route[i], route[i + 1]) && !(level.moon && moonRouteBridge(level, route[i], route[i + 1])) && !railBridge(level, route[i], route[i + 1]) && !portalBridge(level, route[i], route[i + 1]) && !luzBridge(level, route[i], route[i + 1])) {
      problems.push(`salto impossível entre rota ${i} e ${i + 1} (need=${need || "pulo"})`);
    }
    if (need && need !== "spring") {
      const gapStart = route[i].x + route[i].w;
      const cardId = { dash: "giro", mola: "mola", broto: "broto" }[need] || need;
      const pack = level.pacotes.find((p) => p.give === cardId && p.x < gapStart && gapStart - p.x < 700);
      if (!pack) problems.push(`sem pacote de ${cardId} antes do salto ${i}`);
    }
    if (need === "spring") {
      const mola = (level.molas || []).find((m) => m.x >= route[i].x && m.x <= route[i].x + route[i].w + 40);
      if (!mola) problems.push(`salto ${i} pede mola mas não há mola na plataforma`);
    }
    // gelo: tem de dar para travar antes do vão (margem generosa)
    if (route[i].surface === "gelo" && route[i].w < iceStopDistance() + 60) {
      problems.push(`gelo na rota ${i} curto demais para travar (${route[i].w}px < ${(iceStopDistance() + 60).toFixed(0)}px)`);
    }
  }
  // plataformas móveis: velocidade segura
  for (const p of plats) {
    if (p.type === "movel" && moverSpeed(p) > MECH.MOVER_MAX_SPEED) {
      problems.push(`plataforma móvel em x=${p.x} rápida demais (${moverSpeed(p).toFixed(0)}px/s)`);
    }
  }
  // molas: cada uma alcança uma plataforma acima
  for (const m of level.molas || []) {
    if (!plats.some((p) => springCanReach(m, p))) {
      problems.push(`mola em x=${m.x} não alcança plataforma nenhuma`);
    }
  }
  // perigos (lava/água): checkpoint/início antes e rota sem tocar no perigo
  const spawns = [level.inicio.x].concat((level.checkpoints || []).map((c) => c.x));
  for (const hz of level.perigos || []) {
    if (!spawns.some((sx) => Math.abs(hz.x + hz.w / 2 - sx) < 1100)) {
      problems.push(`perigo em x=${hz.x} sem checkpoint perto`);
    }
    for (const p of route) {
      const overlapX = p.x < hz.x + hz.w && p.x + p.w > hz.x;
      if (overlapX && p.y + p.h > hz.y + 4) problems.push(`rota toca no perigo em x=${hz.x}`);
    }
  }
  // correntes: fracas o bastante para vencer a correr + pacote de Gota antes
  for (const c of level.correntes || []) {
    if (Math.abs(c.forca) > PHYS.SPEED * 0.45) problems.push(`corrente em x=${c.x} forte demais`);
    const pack = level.pacotes.find((p) => p.give === "gota" && p.x < c.x && c.x - p.x < 700);
    if (!pack) problems.push(`corrente em x=${c.x} sem pacote de gota antes`);
  }
  for (const b of level.barreiras || []) {
    const pack = level.pacotes.find((p) => p.give === b.card && p.x < b.x && b.x - p.x < 700);
    if (!pack) problems.push(`barreira em x=${b.x} sem pacote de ${b.card} antes`);
    const wall = plats.find((p) => p.x === b.x && p.type !== "solid");
    if (wall && wall.h <= maxJumpHeight()) problems.push(`barreira em x=${b.x} pode ser pulada (h=${wall.h})`);
  }
  // zonas de nado: fundo seguro, saída alcançável e sem armadilha mortal
  for (const z of level.nados || []) {
    const floor = plats.some((pl) => pl.x < z.x + z.w && pl.x + pl.w > z.x && pl.y >= z.y && pl.y <= z.y + z.h);
    if (!floor && z.y + z.h < PHYS.WORLD_H) problems.push(`zona de nado em x=${z.x} sem fundo (queda mortal)`);
    // saída/entrada a nado: plataforma da rota encostada a qualquer dos lados
    // (a arena do Leviatã tem água dos dois lados do chão central)
    const exitPlat = route.some((pl) => ((pl.x >= z.x + z.w - 40 && pl.x <= z.x + z.w + 260) || (pl.x + pl.w <= z.x + 40 && pl.x + pl.w >= z.x - 260)) && pl.y >= z.y - swimLeapHeight() + 12);
    const entryPlat = route.some((pl) => (pl.x + pl.w >= z.x - 260 && pl.x + pl.w <= z.x + 40) || (pl.x >= z.x + z.w - 40 && pl.x <= z.x + z.w + 260));
    if (!exitPlat) problems.push(`zona de nado em x=${z.x} sem saída alcançável a nado`);
    if (!entryPlat) problems.push(`zona de nado em x=${z.x} sem entrada da rota`);
    if (swimStrokeRise() < 40) problems.push("braçada de nado fraca demais para subir");
  }
  // peixes saltadores: sobre água, com janela segura e sem bloquear a rota
  for (const e of level.inimigos || []) {
    if (e.tipo !== "peixe") continue;
    const overWater = (level.nados || []).some((z) => e.x >= z.x && e.x <= z.x + z.w) ||
      (level.perigos || []).some((hz) => hz.tipo === "agua" && e.x >= hz.x && e.x <= hz.x + hz.w);
    if (!overWater) problems.push(`peixe em x=${e.x} fora de água`);
    if (SERP.FISH_SAFE < 0.8) problems.push(`peixe em x=${e.x} sem janela segura`);
    const apex = e.y - SERP.FISH_LEAP_H;
    const blocks = route.some((pl) => e.x > pl.x - 10 && e.x < pl.x + pl.w + 10 && apex < pl.y + 6 && pl.y > e.y - SERP.FISH_LEAP_H - 40 && pl.y <= e.y + 40);
    if (blocks) problems.push(`peixe em x=${e.x} bloqueia a rota sem janela`);
  }
  // crostas sobre lava: temporárias largas o bastante e atravessáveis antes de afundar
  for (const s of plats) {
    if (s.type !== "crosta") continue;
    const overLava = (level.perigos || []).some((hz) => hz.tipo === "lava" && s.x < hz.x + hz.w && s.x + s.w > hz.x);
    if (!overLava) problems.push(`crosta em x=${s.x} fora de lava`);
    if (s.temp) {
      if (s.w < FIRE.CRUST_MIN_W) problems.push(`crosta temporária em x=${s.x} estreita demais (${s.w}px)`);
      if (crustCrossTime(s) >= FIRE.CRUST_SINK) problems.push(`crosta temporária em x=${s.x} afunda antes de atravessar`);
      if (!(FIRE.CRUST_SINK >= 1.0)) problems.push("crosta temporária afunda depressa demais");
    }
  }
  // plataformas de calor: subida válida e velocidades seguras
  for (const s of plats) {
    if (s.type !== "calor") continue;
    if (!Number.isFinite(s.rise) || s.rise <= 0) problems.push(`plataforma de calor em x=${s.x} sem subida válida`);
    if (Math.max(FIRE.HEAT_RISE, FIRE.HEAT_FALL) > FIRE.HEAT_MAX_SPEED) problems.push(`plataforma de calor em x=${s.x} rápida demais`);
    if (!(heatYAt(s, 0) === 0 && heatYAt(s, heatPeriod(s)) === 0)) problems.push(`plataforma de calor em x=${s.x} com ciclo que não fecha`);
    if (s.y - s.rise < 40) problems.push(`plataforma de calor em x=${s.x} sobe acima do mundo`);
  }
  // cortinas de chamas: janela apagada atravessável e aviso generoso
  for (const c of level.cortinas || []) {
    const r = curtainRect(c);
    if (![r.x, r.y, r.w, r.h].every(Number.isFinite) || r.w <= 0 || r.h <= 0) {
      problems.push(`cortina em x=${c.x} com geometria não-finita`); continue;
    }
    if (FIRE.CURTAIN_OFF < FIRE.CURTAIN_MIN_OFF) problems.push(`cortina em x=${c.x} com janela apagada curta demais`);
    if (FIRE.CURTAIN_WARN < 0.5) problems.push(`cortina em x=${c.x} com aviso curto demais`);
    const thick = c.dir === "lado" ? r.w : FIRE.CURTAIN_W;
    const cross = (thick + PHYS.PLAYER_W) / PHYS.SPEED;
    if (cross >= FIRE.CURTAIN_OFF - 0.3) problems.push(`cortina em x=${c.x} não atravessável na janela apagada`);
    if (c.dir !== "lado" && c.h < 100) problems.push(`cortina vertical em x=${c.x} baixa demais (trivial)`);
    if (c.dir === "lado" && !(460 - maxJumpHeight() < r.y - 6)) problems.push(`cortina lateral em x=${c.x} nem saltável nem justa`);
  }
  // brasas vivas: saltam sobre chão sólido e são pisáveis no ápice
  for (const e of level.inimigos || []) {
    if (e.tipo !== "brasaviva") continue;
    const spanMid = e.x + (e.alcance || 0) / 2;
    const onGround = plats.some((pl) => spanMid >= pl.x && spanMid <= pl.x + pl.w && Math.abs(pl.y - (e.y + 26)) < 34);
    if (!onGround) problems.push(`brasa viva em x=${e.x} sem chão por baixo do salto`);
    if (!(FIRE.EMBERLING_HOP_H < maxJumpHeight())) problems.push(`brasa viva em x=${e.x} salta acima do alcance de pisada`);
    const hop = emberlingHop(e.alcance || 100);
    if (!(hop.T > 0.4 && hop.T < 0.9)) problems.push(`brasa viva em x=${e.x} com salto ilegível`);
  }
  // vento (Fase 4): rajadas telegrafadas e vencíveis, térmicas com entrada
  // e saída, nuvens justas e ensino visual na primeira utilização
  const recoveryBelow = (x0, x1, yTop) => plats.some((pl) => pl.y > yTop && pl.x < x1 && pl.x + pl.w > x0 && pl.w >= 150);
  for (const g of level.rajadas || []) {
    if (![g.x, g.y, g.w, g.h].every(Number.isFinite) || g.w <= 0 || g.h <= 0) { problems.push(`rajada em x=${g.x} com geometria não-finita`); continue; }
    if (WIND.GUST_WARN < 1.0) problems.push(`rajada em x=${g.x} com aviso curto demais (${WIND.GUST_WARN}s)`);
    if ((g.forca || 150) > WIND.GUST_MAX_FORCE) problems.push(`rajada em x=${g.x} forte demais`);
    if (Math.abs(gustPush(g, true)) >= PHYS.SPEED * 0.55) problems.push(`rajada em x=${g.x} invencível a correr no chão`);
    const wideGround = plats.some((pl) => pl.w >= 240 && pl.x < g.x + g.w && pl.x + pl.w > g.x && pl.y >= g.y + g.h - 40);
    const ledgeBefore = plats.some((pl) => pl.w >= 100 && pl.x + pl.w >= g.x - 280 && pl.x + pl.w <= g.x + 60);
    if (!wideGround && !(ledgeBefore && recoveryBelow(g.x, g.x + g.w, g.y))) {
      problems.push(`rajada em x=${g.x} sem borda segura nem chão de recuperação`);
    }
    const g0 = { x: g.x, y: g.y, w: g.w, h: g.h, dir: g.dir, forca: g.forca, phase: 0 };
    if (!(gustStateAt(g0, 0) === "calm" && gustStateAt(g0, WIND.GUST_CALM + 0.01) === "warn" && gustStateAt(g0, gustPeriod() - 0.01) === "blow" &&
          gustStateAt(g, 1.37) === gustStateAt(g, 1.37 + gustPeriod()))) {
      problems.push(`rajada em x=${g.x} com ciclo que não fecha`);
    }
  }
  for (const t of level.termicas || []) {
    if (![t.x, t.y, t.w, t.h].every(Number.isFinite) || t.w <= 0 || t.h <= 0) { problems.push(`térmica em x=${t.x} com geometria não-finita`); continue; }
    if (t.y < 60) problems.push(`térmica em x=${t.x} sai do mundo`);
    if (!(WIND.UPDRAFT_LIFT > 0 && WIND.UPDRAFT_LIFT < PHYS.MAX_FALL)) problems.push("térmica com subida inválida");
    const entry = plats.some((pl) => pl.x + pl.w >= t.x - 170 && pl.x <= t.x + t.w + 40 && Math.abs(pl.y - (t.y + t.h)) <= 90);
    if (!entry) problems.push(`térmica em x=${t.x} sem plataforma de entrada`);
    const exit = plats.some((pl) => pl.y <= t.y + 240 && pl.y >= t.y - 40 && pl.x + pl.w >= t.x - 300 && pl.x <= t.x + t.w + 300);
    if (!exit) problems.push(`térmica em x=${t.x} sem saída no topo`);
    if (!(updraftVy(400, 1) === -WIND.UPDRAFT_LIFT)) problems.push("térmica não agarra a queda");
  }
  for (const s of plats) {
    if (s.type !== "nuvem") continue;
    if (s.w < WIND.CLOUD_MIN_W) problems.push(`nuvem em x=${s.x} estreita demais (${s.w}px)`);
    if (s.temp) {
      if (cloudCrossTime(s) >= WIND.CLOUD_STAND) problems.push(`nuvem temporária em x=${s.x} dissipa antes de atravessar`);
      if (!(WIND.CLOUD_STAND >= 2.0)) problems.push("nuvem temporária dissipa depressa demais");
      if (!recoveryBelow(s.x, s.x + s.w, s.y)) problems.push(`nuvem temporária em x=${s.x} sem chão de recuperação por baixo`);
    }
  }
  if ((level.rajadas || []).length || (level.termicas || []).length) {
    const teach = (level.placas || []).map((pl) => pl.x).concat((level.dicas || []).map((d) => d.x));
    const firstGust = (level.rajadas || [])[0];
    if (firstGust && !teach.some((x) => Math.abs(x - firstGust.x) < 460)) problems.push("primeira rajada sem ensino visual (placa/dica)");
    const firstUp = (level.termicas || [])[0];
    if (firstUp && !teach.some((x) => Math.abs(x - firstUp.x) < 460)) problems.push("primeira térmica sem ensino visual (placa/dica)");
  }
  // cristais e luz (Fase 5): escuridão guiada com chão de segurança,
  // interruptores com pares alcançáveis nos dois estados, feixes com janela
  // atravessável e espelhos que acertam no cristal-alvo
  const crystalPlats = plats.filter((s) => s.type === "cristal");
  const doors = plats.filter((s) => s.type === "porta");
  const switches = level.interruptores || [];
  const targets = level.alvos || [];
  const finitePt = (o) => o && Number.isFinite(o.x) && Number.isFinite(o.y);
  for (const s of crystalPlats) {
    if (s.w < 110) problems.push(`plataforma de cristal em x=${s.x} estreita demais (${s.w}px)`);
    if (!s.group) problems.push(`plataforma de cristal em x=${s.x} sem grupo`);
  }
  for (const d of doors) {
    if (!(d.h > maxJumpHeight())) problems.push(`porta de cristal em x=${d.x} saltável (não bloqueia)`);
    const opened = switches.some((sw) => sw.group === d.group) || targets.some((t) => t.group === d.group) || (level.prismas || []).some((pr) => pr.group === d.group);
    if (!opened) problems.push(`porta de cristal em x=${d.x} sem interruptor nem cristal-alvo que a abra`);
  }
  for (const sw of switches) {
    if (!finitePt(sw)) { problems.push(`interruptor com geometria não-finita`); continue; }
    const under = plats.some((pl) => pl.type !== "porta" && sw.x >= pl.x - 20 && sw.x <= pl.x + pl.w + 20 && Math.abs(pl.y - sw.y) <= 24);
    if (!under) problems.push(`interruptor em x=${sw.x} sem plataforma por baixo (inalcançável)`);
    const effect = crystalPlats.some((s) => s.group === sw.group) || doors.some((d) => d.group === sw.group);
    if (!effect) problems.push(`interruptor em x=${sw.x} sem plataformas nem portas do grupo`);
  }
  const groups = [...new Set(crystalPlats.map((s) => s.group))];
  for (const gname of groups) {
    const pair = crystalPlats.filter((s) => s.group === gname);
    if (!pair.some((s) => s.activeWhen) || !pair.some((s) => !s.activeWhen)) {
      problems.push(`grupo de cristal ${gname} sem par alternável (falta um dos estados)`);
    }
    for (const s of pair) {
      // nos dois estados há caminho: uma plataforma da rota antes alcança a
      // plataforma do par e ela alcança uma plataforma da rota depois
      const before = route.some((a) => a.x + a.w <= s.x + 40 && bestReach(a, s) >= 0);
      const after = route.some((b) => b.x >= s.x + s.w - 40 && bestReach(s, b) >= 0);
      if (!before || !after) problems.push(`plataforma de cristal em x=${s.x} (grupo ${gname}) sem caminho num dos estados`);
      if (!recoveryBelow(s.x, s.x + s.w, s.y) && !route.some((b) => b.y > s.y && b.x < s.x + s.w && b.x + b.w > s.x)) {
        problems.push(`plataforma de cristal em x=${s.x} sem chão de segurança por baixo`);
      }
    }
  }
  for (const z of level.escuridoes || []) {
    if (![z.x, z.y, z.w, z.h].every(Number.isFinite) || z.w <= 0 || z.h <= 0) { problems.push(`zona escura em x=${z.x} com geometria não-finita`); continue; }
    const guides = []
      .concat((level.aneis || []).filter((r) => r.x >= z.x - 40 && r.x <= z.x + z.w + 40).map((r) => r.x))
      .concat((level.cristaisLuz || []).filter((c) => c.x >= z.x - 40 && c.x <= z.x + z.w + 40).map((c) => c.x))
      .concat(switches.filter((sw) => sw.x >= z.x - 40 && sw.x <= z.x + z.w + 40).map((sw) => sw.x))
      .sort((a, b) => a - b);
    const marks = [z.x, ...guides, z.x + z.w];
    for (let i = 1; i < marks.length; i++) {
      if (marks[i] - marks[i - 1] > LIGHT.GUIDE_GAP) { problems.push(`zona escura em x=${z.x} com trecho sem guia luminoso (${Math.round(marks[i] - marks[i - 1])}px)`); break; }
    }
    for (let sx = z.x; sx <= z.x + z.w; sx += 100) {
      const safe = plats.some((pl) => pl.type !== "porta" && sx >= pl.x && sx <= pl.x + pl.w && pl.y >= 380 && pl.y <= 560);
      if (!safe) { problems.push(`zona escura em x=${z.x} sem chão de segurança em x=${sx}`); break; }
    }
    const teach = (level.placas || []).map((pl) => pl.x).concat((level.dicas || []).map((d) => d.x));
    if (!teach.some((x) => Math.abs(x - z.x) < 460)) problems.push(`zona escura em x=${z.x} sem ensino visual (placa/dica)`);
  }
  for (const b of level.feixes || []) {
    if (!finitePt(b) || !Number.isFinite(b.len) || b.len <= 0) { problems.push(`feixe em x=${b.x} com geometria não-finita`); continue; }
    if (LIGHT.BEAM_OFF < LIGHT.BEAM_MIN_OFF) problems.push(`feixe em x=${b.x} com janela apagada curta demais (${LIGHT.BEAM_OFF}s)`);
    if (LIGHT.BEAM_WARN < LIGHT.MIN_REACTION) problems.push(`feixe em x=${b.x} com aviso curto demais (${LIGHT.BEAM_WARN}s)`);
    const crossT = (LIGHT.BEAM_W + PHYS.PLAYER_W) / PHYS.SPEED;
    if (crossT > LIGHT.BEAM_OFF - 0.3) problems.push(`feixe em x=${b.x} não atravessável na janela apagada`);
    const segs = beamSegments(level, b);
    if (!segs.length || !segs.every((s) => [s.x1, s.y1, s.x2, s.y2].every(Number.isFinite))) problems.push(`feixe em x=${b.x} com segmentos inválidos`);
    if (b.targetGroup) {
      const t = targets.find((tg) => tg.group === b.targetGroup);
      if (!t) problems.push(`feixe em x=${b.x} sem cristal-alvo do grupo ${b.targetGroup}`);
      else if (!beamHitsTarget(level, b, t)) problems.push(`espelho do feixe em x=${b.x} não acerta no cristal-alvo`);
      else if (!doors.some((d) => d.group === b.targetGroup) && !crystalPlats.some((s) => s.group === b.targetGroup)) {
        problems.push(`cristal-alvo em x=${t.x} não abre caminho nenhum`);
      }
    }
    for (const c of level.checkpoints || []) {
      const onCp = segs.some((s) => { const r = beamSegRect(s); return c.x >= r.x - 10 && c.x <= r.x + r.w + 10 && c.y >= r.y && c.y - 38 <= r.y + r.h; });
      if (onCp) problems.push(`feixe em x=${b.x} sobre o checkpoint em x=${c.x}`);
    }
  }
  for (const m of level.espelhos || []) {
    if (!finitePt(m) || (m.ori !== "/" && m.ori !== "\\")) problems.push(`espelho em x=${m.x} inválido`);
  }
  for (const e of level.inimigos || []) {
    if (e.tipo !== "eco") continue;
    if (!(LIGHT.ECHO_SPEED < PHYS.SPEED * 0.4)) problems.push(`eco em x=${e.x} rápido demais`);
    if (LIGHT.ECHO_FRAG_TIME !== 3) problems.push(`eco em x=${e.x} com fragmentos de duração errada`);
    if (LIGHT.ECHO_SPAWN_TELEGRAPH < LIGHT.MIN_REACTION) problems.push(`eco em x=${e.x} materializa sem aviso`);
    const span = [e.x, e.x + (e.alcance || 100)];
    const below = plats.some((pl) => pl.type !== "porta" && pl.x < span[1] && pl.x + pl.w > span[0] && pl.y > e.y && pl.y <= e.y + 200);
    if (!below) problems.push(`eco em x=${e.x} sem plataforma por baixo da patrulha`);
  }
  if (switches.length || (level.feixes || []).length) {
    const teach = (level.placas || []).map((pl) => pl.x).concat((level.dicas || []).map((d) => d.x));
    if (switches.length && !teach.some((x) => Math.abs(x - switches[0].x) < 460)) problems.push("primeiro interruptor sem ensino visual (placa/dica)");
    if ((level.feixes || []).length && !teach.some((x) => Math.abs(x - level.feixes[0].x) < 460)) problems.push("primeiro feixe sem ensino visual (placa/dica)");
  }
  const last = route[route.length - 1];
  if (!(level.bandeira.x >= last.x && level.bandeira.x <= last.x + last.w)) {
    problems.push("bandeira fora da última plataforma da rota");
  }
  problems.push(...validateSonic(level));
  if (level.boss) problems.push(...validateBoss(level));
  if (level.boss2) problems.push(...validateSerpent(level));
  if (level.boss3) problems.push(...validatePhoenix(level));
  if (level.boss4) problems.push(...validateEagle(level));
  // Fase 6: vinhas que crescem, plataformas de estação, totens e sementes.
  // Toda a travessia tem chão de recuperação por baixo e as plataformas de
  // estação são alcançáveis nos dois sentidos (o totem cicla as 4 estações).
  const vines = plats.filter((s) => s.type === "vinhaG");
  const estPlats = plats.filter((s) => s.type === "estacao");
  const totens = level.totens || [];
  if (vines.length || estPlats.length || totens.length) {
    const recoveryBelow = (x0, x1, yTop) => plats.some((pl) => pl.type === "solid" && pl.y >= yTop + 40 && pl.y <= 560 && pl.x <= x0 + 30 && pl.x + pl.w >= x1 - 30);
    const routeIdx = (level.rota || []).map((ri) => plats[ri]);
    const routeBeforeAfter = (pl) => { // plataformas da rota antes/depois (por x)
      let before = null, after = null;
      for (const rp of routeIdx) { if (rp.x + rp.w <= pl.x + 4) before = rp; if (!after && rp.x >= pl.x + pl.w - 4) after = rp; }
      return { before, after };
    };
    for (const v of vines) {
      if (![v.x, v.y, v.w].every(Number.isFinite)) { problems.push("vinha com geometria inválida"); continue; }
      if (v.w < NATURE.VINE_MIN_W) problems.push(`vinha em x=${v.x} estreita demais (${v.w}px)`);
      if (vineSpeed(v) > NATURE.VINE_MAX_SPEED) problems.push(`vinha em x=${v.x} cresce depressa demais (${vineSpeed(v).toFixed(0)}px/s)`);
      if (v.mode === "out") {
        if ((v.stubW || 48) < NATURE.VINE_STUB_MIN) problems.push(`vinha-ponte em x=${v.x} com toco curto demais`);
        if (v.w - (v.stubW || 48) < 80) problems.push(`vinha-ponte em x=${v.x} estende pouco`);
      } else if (!Number.isFinite(v.baseY) || v.baseY <= v.y) problems.push(`vinha em x=${v.x} sem subida válida`);
      const { before, after } = routeBeforeAfter(v);
      if (before && !bestReach(before, v)) problems.push(`vinha em x=${v.x} inalcançável a partir da rota`);
      if (after && !bestReach(v, after)) problems.push(`vinha em x=${v.x} não chega à rota seguinte`);
      if (!recoveryBelow(v.x, v.x + v.w, v.y)) problems.push(`vinha em x=${v.x} sem chão de recuperação por baixo`);
    }
    if (vines.length) {
      const first = vines.reduce((a, b) => (a.x <= b.x ? a : b));
      const taught = (level.placas || []).some((s) => Math.abs(s.x - first.x) <= 520) || (level.dicas || []).some((d) => Math.abs(d.x - first.x) <= 320);
      if (!taught) problems.push("primeira vinha sem ensino (placa/dica)");
    }
    const groups = new Map();
    for (const e of estPlats) {
      if (!groups.has(e.group)) groups.set(e.group, []);
      groups.get(e.group).push(e);
    }
    for (const [g, list] of groups) {
      const seasons = new Set(list.map((e) => e.season));
      if (seasons.size < 2) problems.push(`grupo de estação ${g} com menos de 2 estações`);
      const totem = totens.find((t) => t.group === g);
      if (!totem) { problems.push(`grupo de estação ${g} sem totem`); continue; }
      if (totem.x > Math.min(...list.map((e) => e.x)) + 40) problems.push(`totem ${g} depois das plataformas`);
      for (const e of list) {
        if (!NATURE.SEASONS.includes(e.season)) problems.push(`plataforma de estação com estação inválida (${e.season})`);
        if (e.season === "inverno" && e.w < iceStopDistance(PHYS.SPEED) + 60) problems.push(`plataforma de inverno em x=${e.x} curta para travar (${e.w}px)`);
        if (e.w < 110) problems.push(`plataforma de estação em x=${e.x} estreita demais (${e.w}px)`);
        const { before, after } = routeBeforeAfter(e);
        if (before && !bestReach(before, e)) problems.push(`plataforma de estação ${e.season} em x=${e.x} inalcançável`);
        if (after && !bestReach(e, after)) problems.push(`plataforma de estação ${e.season} em x=${e.x} não chega à rota`);
        if (!recoveryBelow(e.x, e.x + e.w, e.y)) problems.push(`plataforma de estação em x=${e.x} sem chão de recuperação`);
      }
    }
    for (const t of totens) {
      if (!groups.has(t.group)) problems.push(`totem ${t.group} sem plataformas`);
      const under = plats.some((pl) => pl.type === "solid" && t.x >= pl.x - 20 && t.x <= pl.x + pl.w + 20 && Math.abs(pl.y - t.y) <= 24);
      if (!under) problems.push(`totem ${t.group} sem plataforma por baixo`);
    }
    if (totens.length) {
      const first = totens.reduce((a, b) => (a.x <= b.x ? a : b));
      const taught = (level.placas || []).some((s) => Math.abs(s.x - first.x) <= 520) || (level.dicas || []).some((d) => Math.abs(d.x - first.x) <= 320);
      if (!taught) problems.push("primeiro totem sem ensino (placa/dica)");
    }
  }
  for (const e of level.inimigos || []) {
    if (e.tipo !== "semente") continue;
    const ground = plats.some((pl) => e.x >= pl.x - 10 && e.x + (e.alcance || 0) <= pl.x + pl.w + 10 && Math.abs(pl.y - (e.y + 26)) <= 8);
    if (!ground) problems.push(`semente em x=${e.x} sem chão para saltar`);
    if (NATURE.SEED_HOP_H >= maxJumpHeight()) problems.push("salto da semente alto demais");
    if (NATURE.SEED_HOP_T < 0.4 || NATURE.SEED_HOP_T > 0.9) problems.push("tempo de salto da semente injusto");
  }
  for (const sp of level.espinhos || []) {
    if (sp.w > 150) problems.push(`espinhos em x=${sp.x} largos demais (${sp.w}px)`);
    for (const cp of level.checkpoints || []) {
      if (Math.abs(cp.x - (sp.x + sp.w / 2)) < 70) problems.push(`espinhos em x=${sp.x} sobre checkpoint`);
    }
  }
  // Fase 8: tapetes rolantes, prensas-martelo, placas-forja e carris de íman.
  // Regras locais de justiça; a rota e a reversibilidade são provadas pelo
  // grafo de estados em validateForge.
  const belts = plats.filter((s) => s.type === "tapete");
  const presses = plats.filter((s) => s.type === "prensa");
  const plates = plats.filter((s) => s.type === "forja");
  const rails = level.railes || [];
  if (belts.length || presses.length || plates.length || rails.length) {
    const teachPts = (level.placas || []).map((pl) => pl.x).concat((level.dicas || []).map((d) => d.x));
    const taught = (x) => teachPts.some((tx) => Math.abs(tx - x) <= 520);
    const walkable = (pl) => pl.type !== "porta" && pl.type !== "fogo" && pl.type !== "cortina";
    for (const b of belts) {
      if (![b.x, b.y, b.w, b.h].every(Number.isFinite)) { problems.push("tapete com geometria inválida"); continue; }
      if (b.dir !== -1 && b.dir !== 1) problems.push(`tapete em x=${b.x} com direção inválida`);
      const sp = beltSpeedOf(b);
      if (sp > FORGE.BELT_MAX_SPEED || sp >= PHYS.SPEED * 0.45) problems.push(`tapete em x=${b.x} rápido demais (${sp}px/s)`);
      if (b.w < FORGE.BELT_MIN_W) problems.push(`tapete em x=${b.x} curto demais (${b.w}px)`);
      const edge = b.dir > 0 ? b.x + b.w : b.x;
      const lo = b.dir > 0 ? edge - 10 : edge - 220, hi = b.dir > 0 ? edge + 220 : edge + 10;
      const landing = plats.some((pl) => pl !== b && walkable(pl) && pl.y >= b.y - 40 && pl.y <= b.y + 240 && pl.x < hi && pl.x + pl.w > lo);
      if (!landing) problems.push(`tapete em x=${b.x} empurra para perigo sem saída`);
      const support = plats.some((pl) => pl !== b && Math.abs(pl.y - b.y) <= 24 && pl.x < b.x + b.w + 40 && pl.x + pl.w > b.x - 40);
      if (!support) problems.push(`tapete em x=${b.x} flutua sem apoio`);
    }
    if (belts.length && !taught(Math.min(...belts.map((b) => b.x)))) problems.push("primeiro tapete sem ensino (placa/dica)");
    for (const pr of presses) {
      if (![pr.x, pr.y, pr.w, pr.h, pr.floorY].every(Number.isFinite)) { problems.push("prensa com geometria inválida"); continue; }
      if (FORGE.PRESS_WARN < 0.9) problems.push(`prensa em x=${pr.x} com telegrafia curta demais (${FORGE.PRESS_WARN}s)`);
      if (!(pressStateAt(pr, 0.37) === pressStateAt(pr, 0.37 + pressPeriod()) && Math.abs(pressDropAt(pr, 1.37) - pressDropAt(pr, 1.37 + pressPeriod())) < 1e-9)) {
        problems.push(`prensa em x=${pr.x} com ciclo que não fecha`);
      }
      if (pr.floorY - (pr.y + pr.h) < PHYS.PLAYER_H + 40) problems.push(`prensa em x=${pr.x} sem passagem por baixo recolhida`);
      if (pressSafeWindow(pr) < pressCrossTime(pr) + FORGE.MIN_REACTION) problems.push(`prensa em x=${pr.x} sem janela segura de travessia (${pressSafeWindow(pr).toFixed(2)}s)`);
      const floorPlat = plats.find((pl) => pl !== pr && walkable(pl) && Math.abs(pl.y - pr.floorY) <= 24 && pl.x < pr.x + pr.w && pl.x + pl.w > pr.x);
      if (!floorPlat) problems.push(`prensa em x=${pr.x} sem chão de impacto`);
      else {
        const leftFree = pr.x - floorPlat.x, rightFree = floorPlat.x + floorPlat.w - (pr.x + pr.w);
        if (Math.max(leftFree, rightFree) < FORGE.PRESS_MIN_SAFE) problems.push(`prensa em x=${pr.x} sem vão seguro ao lado (${Math.max(leftFree, rightFree)}px)`);
      }
      const headTop = pressRestRect(pr);
      if (!plats.some((pl) => pl !== pr && walkable(pl) && bestReach(pl, headTop))) problems.push(`topo da prensa em x=${pr.x} inalcançável`);
      for (const cp of level.checkpoints || []) {
        if (Math.abs(cp.x - (pr.x + pr.w / 2)) < pr.w / 2 + 40 && Math.abs(cp.y - pr.floorY) <= 26) problems.push(`prensa em x=${pr.x} sobre checkpoint`);
      }
    }
    if (presses.length && !taught(Math.min(...presses.map((pr) => pr.x)))) problems.push("primeira prensa sem ensino (placa/dica)");
    for (const pl of plates) {
      if (![pl.x, pl.y, pl.w, pl.h].every(Number.isFinite)) { problems.push("placa-forja com geometria inválida"); continue; }
      if (pl.w < FORGE.PLATE_MIN_W) problems.push(`placa-forja em x=${pl.x} estreita demais (${pl.w}px)`);
      const ph = pl.phase || 0;
      if (Math.abs(ph) > 1e-9 && Math.abs(ph - 0.5) > 1e-9) problems.push(`placa-forja em x=${pl.x} com fase inválida (${ph})`);
      if (FORGE.PLATE_COOL < 2.0) problems.push(`placa-forja em x=${pl.x} com fase fria curta demais (${FORGE.PLATE_COOL}s)`);
      if (FORGE.PLATE_WARN < 1.0) problems.push(`placa-forja em x=${pl.x} com aviso curto demais (${FORGE.PLATE_WARN}s)`);
      if (plateCrossTime(pl) >= FORGE.PLATE_COOL) problems.push(`placa-forja em x=${pl.x} não atravessável fria`);
      if (!(plateStateAt(pl, 1.37) === plateStateAt(pl, 1.37 + platePeriod()))) problems.push(`placa-forja em x=${pl.x} com ciclo que não fecha`);
      const escape = plats.some((p) => p !== pl && walkable(p) && p.type !== "forja" && (bestReach(p, pl) || bestReach(pl, p))) ||
        plates.some((p) => p !== pl && (bestReach(p, pl) || bestReach(pl, p)));
      if (!escape) problems.push(`placa-forja em x=${pl.x} sem rota de saída`);
      const belowPlat = plats.some((p) => p !== pl && walkable(p) && p.y > pl.y && p.y <= pl.y + 280 && p.x < pl.x + pl.w && p.x + p.w > pl.x);
      const belowHazard = (level.perigos || []).some((hz) => hz.x < pl.x + pl.w && hz.x + hz.w > pl.x && hz.y >= pl.y);
      if (!belowPlat && !belowHazard) problems.push(`placa-forja em x=${pl.x} sem chão nem perigo controlado por baixo`);
    }
    const sortedPlates = [...plates].sort((a, b) => a.x - b.x);
    for (let i = 0; i < sortedPlates.length - 1; i++) {
      const a = sortedPlates[i], b = sortedPlates[i + 1];
      if (b.x - (a.x + a.w) > jumpRange(0) + 60) continue; // não é cadeia saltável
      const d = Math.abs((a.phase || 0) - (b.phase || 0)), dist = Math.min(d, 1 - d);
      if (dist < FORGE.PLATE_HOT / platePeriod() + 0.04) problems.push(`placas-forja em x=${a.x} e x=${b.x} aquecem ao mesmo tempo (cadeia sem saída fria)`);
    }
    if (plates.length && !taught(Math.min(...plates.map((pl) => pl.x)))) problems.push("primeira placa-forja sem ensino (placa/dica)");
    for (const r of rails) {
      if (!r || ![r.x1, r.y1, r.x2, r.y2].every(Number.isFinite)) { problems.push("carril com geometria inválida"); continue; }
      if (railLen(r) < FORGE.RAIL_MIN_LEN) problems.push(`carril em x=${r.x1} curto demais (${railLen(r).toFixed(0)}px)`);
      if (railSpeedOf(r) > FORGE.RAIL_MAX_SPEED) problems.push(`carril em x=${r.x1} rápido demais (${railSpeedOf(r)}px/s)`);
      if (!plats.some((pl) => walkable(pl) && railEntryOk(pl, r))) problems.push(`carril em x=${r.x1} sem entrada alcançável`);
      const exitOk = plats.some((pl) => walkable(pl) && railExitOk(r, pl)) ||
        rails.some((r2) => r2 !== r && railEntryOk({ x: r.x2 - 1, y: r.y2, w: 2 }, r2));
      if (!exitOk) problems.push(`carril em x=${r.x1} sem saída segura`);
      const len = railLen(r);
      for (let s = len * 0.08; s <= len * 0.92; s += len / 9) {
        const pt = railPointAt(r, s);
        const box = { x: pt.x - PHYS.PLAYER_W / 2, y: pt.y - PHYS.PLAYER_H, w: PHYS.PLAYER_W, h: PHYS.PLAYER_H };
        const hit = plats.some((pl) => walkable(pl) && box.x < pl.x + pl.w && box.x + box.w > pl.x && box.y < pl.y + pl.h && box.y + box.h > pl.y);
        if (hit) { problems.push(`carril em x=${r.x1} atravessa plataforma em x=${Math.round(pt.x)}`); break; }
      }
    }
    if (rails.length && !taught(Math.min(...rails.map((r) => Math.min(r.x1, r.x2))))) problems.push("primeiro carril sem ensino (placa/dica)");
  }
  if (level.boss6) problems.push(...validateTree(level));
  if (level.boss5) problems.push(...validateGuardian(level));
  if (level.boss7) problems.push(...validateLeviathan(level));
  if (level.moon) problems.push(...validateMoon(level));
  if (level.boss8) problems.push(...validateColossus(level));
  if (level.forge) problems.push(...validateForge(level));
  if (level.boss9) problems.push(...validateReflexo(level));
  if (level.tempo) problems.push(...validateTime(level));
  if (level.boss10) problems.push(...validateSphinx(level));
  if (level.coro) problems.push(...validateChoir(level));
  if (level.boss11) problems.push(...validateSeraphim(level));
  if (level.veil) problems.push(...validateVeil(level));
  return problems;
}

// Validação da Fénix Menor: poleiro e crostas alcançáveis, rasante telegrafado
// e saltável, brasas desviáveis, escudo apagável e recursos com respawn.
function validatePhoenix(level) {
  const problems = [];
  const plats = level.plataformas;
  const island = plats.find((pl) => pl.type === "solid" && pl.y === 460 && pl.w >= 300);
  if (!island) { problems.push("arena da fénix sem ilha central"); return problems; }
  const perch = plats.find((pl) => pl.type === "solid" && pl.y === 300);
  if (!perch) { problems.push("arena da fénix sem poleiro central"); return problems; }
  // crostas laterais seguras: sobre lava e alcançáveis da ilha (ida e volta)
  const crusts = plats.filter((pl) => pl.type === "crosta");
  if (crusts.length < 2) problems.push("arena da fénix sem as 2 crostas laterais");
  for (const c of crusts) {
    if (!canReach(island, c)) problems.push(`crosta em x=${c.x} inalcançável da ilha`);
    if (!canReach(c, island)) problems.push(`da crosta x=${c.x} não se volta à ilha`);
  }
  // plataformas laterais e poleiro alcançáveis
  for (const pl of plats) {
    if (pl === island || pl.type === "crosta") continue;
    const reachable = canReach(island, pl) || (level.molas || []).some((m) => springCanReach(m, pl)) ||
      crusts.some((c) => canReach(c, pl)) || plats.some((o) => o !== pl && o !== island && canReach(o, pl));
    if (!reachable) problems.push(`plataforma da arena da fénix em x=${pl.x} inalcançável`);
  }
  if (!(level.molas || []).some((m) => springCanReach(m, perch))) problems.push("mola não alcança o poleiro da fénix");
  // pisada: do poleiro alcança-se o topo do corpo pousado
  if (!(perch.y - maxJumpHeight() < PHX.PERCH_Y - 10)) problems.push("corpo pousado da fénix inalcançável do poleiro");
  if (perch.w < PHX.W + PHYS.PLAYER_W) problems.push("poleiro sem espaço para pousar ao lado da fénix");
  // rasante: telegrafado, saltável por cima e com janela de reação
  if (PHX.TELEGRAPH < PHX.MIN_REACTION) problems.push(`rasante com aviso curto demais (${PHX.TELEGRAPH}s)`);
  if (PHX.MIN_REACTION < 0.7) problems.push("reação mínima do rasante abaixo de 0,7s");
  if (!(island.y - maxJumpHeight() < PHX.SWOOP_TOP - 10)) problems.push("rasante não saltável por cima da ilha");
  const airtime = jumpRange(0) / PHYS.SPEED;
  const topSpeed = PHX.SWOOP_SPEED[PHX.SWOOP_SPEED.length - 1];
  const crossT = (PHX.W + PHYS.PLAYER_W) / topSpeed;
  if (!(crossT < airtime * 0.7)) problems.push("rasante rápido demais para saltar");
  if (topSpeed > 600) problems.push("rasante rápido demais na fase 3");
  // uma só aceleração (à 2ª pisada), sem segunda à 4ª
  if (!(PHX.SWOOP_SPEED.length === 2 && PHX.SWOOP_SPEED[0] < PHX.SWOOP_SPEED[1])) problems.push("fénix deve acelerar uma só vez");
  if (!(phxPhase(5) === 0 && phxPhase(4) === 0 && phxPhase(3) === 1 && phxPhase(2) === 1 && phxPhase(1) === 1)) problems.push("aceleração única à 2ª pisada");
  // brasas: voo >= 0,9s, salva curta e vão seguro sobre as crostas
  const tMin = phxEmberFlightTime(0);
  if (tMin < 0.9) problems.push(`brasa da fénix sem janela de reação (${tMin.toFixed(2)}s)`);
  if (PHYS.SPEED * tMin < 120) problems.push("sem espaço para desviar da brasa da fénix");
  if (Math.max(...PHX.EMBERS) > 2) problems.push("brasas demais por salva");
  const emberZones = crusts.map((c) => [c.x - 18, c.x + c.w + 18]);
  for (let tx = 0; tx <= level.largura; tx += 30) {
    const x = phxEmberTargetX(tx, emberZones);
    if (emberZones.some(([z0, z1]) => x > z0 && x < z1)) problems.push(`brasa pode cair sobre a crosta (alvo ${tx})`);
  }
  // janelas da luta: escudo apagável e tempo de pisar
  if (!(PHX.EXPOSED_TIME >= 3.0)) problems.push("janela exposta da fénix curta demais");
  if (!(PHYS.SPEED * PHX.EXPOSED_TIME > PHX.W + PHYS.PLAYER_W)) problems.push("janela exposta sem tempo de chegar e pisar");
  if (Math.min(...PHX.PERCH_TIME) < 3.0) problems.push("pouso com escudo curto demais para apagar");
  if (!((PHX.BOUNCE * PHX.BOUNCE) / (2 * PHYS.GRAV) > 50)) problems.push("bounce da pisada na fénix fraco demais");
  if (PHX.STOMP_MARGIN < 8) problems.push("margem lateral da pisada pequena demais");
  // ferramenta garantida por ciclo: pacote Gota/Chuva junto ao poleiro,
  // apanhável a partir da faixa livre sem tocar no escudo
  const shieldX0 = 480 - PHX.W / 2 - 12, shieldX1 = shieldX0 + PHX.W + 24;
  const half = PHYS.PLAYER_W / 2;
  for (const px of PHX.CYCLE_PACK_X) {
    if (px < perch.x || px > perch.x + perch.w) problems.push(`pacote de ciclo fora do poleiro (x=${px})`);
    const safeL = px - 30 < shieldX0 - half && px + 30 > perch.x + half;
    const safeR = px + 30 > shieldX1 + half && px - 30 < perch.x + perch.w - half;
    if (!(safeL || safeR)) problems.push(`pacote de ciclo inalcançável sem tocar no escudo (x=${px})`);
  }
  if (level.aneis.filter((r) => r.respawn > 0 && r.y < 320).length < 2) problems.push("anéis perto do poleiro insuficientes");
  // recursos com respawn: anéis, Gota e Chuva (apagam o escudo), checkpoint na ilha
  if (level.aneis.filter((r) => r.respawn > 0).length < 4) problems.push("anéis com respawn insuficientes na arena da fénix");
  for (const need of ["gota", "chuva"]) {
    if (!level.pacotes.some((pk) => pk.give === need)) problems.push(`arena da fénix sem pacote de ${need}`);
  }
  if (!level.checkpoints.some((c) => c.x >= island.x && c.x <= island.x + island.w)) problems.push("arena da fénix sem checkpoint na ilha");
  if ((level.perigos || []).some((hz) => hz.x < island.x + island.w && hz.x + hz.w > island.x)) problems.push("lava por baixo da ilha da fénix");
  return problems;
}

// Validação da Águia da Tempestade: poleiro largo alcançável, mergulho
// telegrafado e saltável, penas com vão seguro sobre as nuvens, escudo
// quebrável com a ferramenta garantida por ciclo e janela exposta generosa.
function validateEagle(level) {
  const problems = [];
  const plats = level.plataformas;
  const island = plats.find((pl) => pl.type === "solid" && pl.y === 460 && pl.w >= 300);
  if (!island) { problems.push("arena da águia sem ilha central"); return problems; }
  const perch = plats.find((pl) => pl.type === "solid" && pl.y === 300);
  if (!perch) { problems.push("arena da águia sem poleiro central"); return problems; }
  const clouds = plats.filter((pl) => pl.type === "nuvem");
  if (clouds.length < 2) problems.push("arena da águia sem as 2 nuvens laterais");
  for (const c of clouds) {
    if (!canReach(island, c)) problems.push(`nuvem em x=${c.x} inalcançável da ilha`);
    if (!canReach(c, island)) problems.push(`da nuvem x=${c.x} não se volta à ilha`);
  }
  for (const pl of plats) {
    if (pl === island || pl.type === "nuvem") continue;
    const reachable = canReach(island, pl) || (level.molas || []).some((m) => springCanReach(m, pl)) ||
      clouds.some((c) => canReach(c, pl)) || plats.some((o) => o !== pl && o !== island && canReach(o, pl));
    if (!reachable) problems.push(`plataforma da arena da águia em x=${pl.x} inalcançável`);
  }
  if (!(level.molas || []).some((m) => springCanReach(m, perch))) problems.push("mola não alcança o poleiro da águia");
  if (!(perch.y - maxJumpHeight() < EAG.PERCH_Y - 10)) problems.push("corpo pousado da águia inalcançável do poleiro");
  if (perch.w < EAG.W + PHYS.PLAYER_W + 60) problems.push("poleiro da águia sem faixas livres largas");
  if (EAG.TELEGRAPH < EAG.MIN_REACTION) problems.push(`mergulho com aviso curto demais (${EAG.TELEGRAPH}s)`);
  if (EAG.MIN_REACTION < 1.0) problems.push("reação mínima do mergulho abaixo de 1s");
  if (!(island.y - maxJumpHeight() < EAG.DIVE_TOP - 10)) problems.push("mergulho não saltável por cima da ilha");
  const airtime = jumpRange(0) / PHYS.SPEED;
  const topSpeed = EAG.DIVE_SPEED[EAG.DIVE_SPEED.length - 1];
  if (!((EAG.W + PHYS.PLAYER_W) / topSpeed < airtime * 0.7)) problems.push("mergulho rápido demais para saltar");
  if (topSpeed > 600) problems.push("mergulho rápido demais na fase 2");
  if (!(EAG.DIVE_SPEED.length === 2 && EAG.DIVE_SPEED[0] < EAG.DIVE_SPEED[1])) problems.push("águia deve acelerar uma só vez");
  if (!(eagPhase(5) === 0 && eagPhase(4) === 0 && eagPhase(3) === 1 && eagPhase(2) === 1 && eagPhase(1) === 1)) problems.push("aceleração única à 2ª pisada");
  const tMin = featherFlightTime(0);
  if (tMin < 0.9) problems.push(`pena sem janela de reação (${tMin.toFixed(2)}s)`);
  if (PHYS.SPEED * tMin < 120) problems.push("sem espaço para desviar da pena");
  if (Math.max(...EAG.FEATHERS) > 2) problems.push("penas demais por salva");
  const zones = clouds.map((c) => [c.x - 18, c.x + c.w + 18]);
  for (let tx = 0; tx <= level.largura; tx += 30) {
    const x = featherTargetX(tx, zones);
    if (zones.some(([z0, z1]) => x > z0 && x < z1)) problems.push(`pena pode cair sobre a nuvem (alvo ${tx})`);
  }
  if (!(EAG.EXPOSED_TIME >= 3.4)) problems.push("janela exposta da águia curta demais");
  if (!(PHYS.SPEED * EAG.EXPOSED_TIME > EAG.W + PHYS.PLAYER_W)) problems.push("janela exposta sem tempo de chegar e pisar");
  if (Math.min(...EAG.PERCH_TIME) < 3.0) problems.push("pouso com escudo curto demais para quebrar");
  if (!((EAG.BOUNCE * EAG.BOUNCE) / (2 * PHYS.GRAV) > 50)) problems.push("bounce da pisada na águia fraco demais");
  if (EAG.STOMP_MARGIN < 8) problems.push("margem lateral da pisada pequena demais");
  const shieldX0 = 480 - EAG.W / 2 - 12, shieldX1 = shieldX0 + EAG.W + 24;
  const half = PHYS.PLAYER_W / 2;
  for (const px of EAG.CYCLE_PACK_X) {
    if (px < perch.x || px > perch.x + perch.w) problems.push(`pacote de ciclo fora do poleiro (x=${px})`);
    const safeL = px - 30 < shieldX0 - half && px + 30 > perch.x + half;
    const safeR = px + 30 > shieldX1 + half && px - 30 < perch.x + perch.w - half;
    if (!(safeL || safeR)) problems.push(`pacote de ciclo inalcançável sem tocar no escudo (x=${px})`);
  }
  if (level.aneis.filter((r) => r.respawn > 0 && r.y < 320).length < 2) problems.push("anéis perto do poleiro insuficientes");
  if (level.aneis.filter((r) => r.respawn > 0).length < 4) problems.push("anéis com respawn insuficientes na arena da águia");
  for (const need of ["vendaval", "giro"]) {
    if (!level.pacotes.some((pk) => pk.give === need)) problems.push(`arena da águia sem pacote de ${need}`);
  }
  if (!level.checkpoints.some((c) => c.x >= island.x && c.x <= island.x + island.w)) problems.push("arena da águia sem checkpoint na ilha");
  for (const g of level.rajadas || []) {
    if (Math.abs(gustPush(g, true)) >= PHYS.SPEED * 0.5) problems.push("rajada da arena invencível no chão");
  }
  return problems;
}

// Validação do Guardião de Cristal: cristais laterais alcançáveis sem dano
// forçado, núcleo pisável com janela larga, feixes com vão seguro e
// telegrafia, pacotes de Lume garantidos e anéis com respawn.
function validateGuardian(level) {
  const problems = [];
  const plats = level.plataformas;
  const floor = plats.find((pl) => pl.type === "solid" && pl.y === 460 && pl.x === 0 && pl.w >= 900);
  if (!floor) { problems.push("arena do guardião sem chão completo"); return problems; }
  const ledgeFor = (cx) => plats.find((pl) => pl !== floor && cx >= pl.x && cx <= pl.x + pl.w && pl.y >= 320 && pl.y <= 340);
  const ledges = GUARD.CRYSTALS.map((c) => ledgeFor(c.x));
  GUARD.CRYSTALS.forEach((c, i) => {
    if (!ledges[i]) { problems.push(`cristal lateral ${i} sem plataforma por baixo`); return; }
    const ledge = ledges[i];
    if (ledge.w < 150) problems.push(`plataforma do cristal ${i} estreita demais (${ledge.w}px)`);
    // subida por saltos: chão -> prateleira -> plataforma do cristal
    // (molas debaixo das plataformas lançariam contra o lado inferior)
    const reachSym = (a, b) => {
      const gap = Math.max(0, Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w)));
      const rise = a.y - b.y;
      return rise <= maxJumpHeight() && jumpRange(Math.max(0, rise)) >= gap;
    };
    const shelf = plats.find((pl) => pl !== floor && pl !== ledge && pl.y >= 380 && pl.y <= 400 && reachSym(floor, pl) && reachSym(pl, ledge));
    const reachable = !!shelf || (level.molas || []).some((m) => springCanReach(m, ledge));
    if (!reachable) problems.push(`plataforma do cristal ${i} inalcançável do chão (sem prateleira de subida)`);
    // tocar o cristal de pé na plataforma (sem salto de precisão)
    const touchable = c.y + 30 >= ledge.y - PHYS.PLAYER_H && c.y - 34 <= ledge.y;
    if (!touchable) problems.push(`cristal lateral ${i} intocável de pé na plataforma`);
  });
  const central = plats.find((pl) => pl !== floor && 480 >= pl.x && 480 <= pl.x + pl.w && pl.y >= 290 && pl.y <= 310);
  if (!central) { problems.push("arena do guardião sem plataforma central do núcleo"); return problems; }
  if (central.w < 280) problems.push(`plataforma central estreita demais (${central.w}px)`);
  // faixas laterais largas para aterrar ao lado do corpo sem precisão
  const stripL = (480 - GUARD.W / 2) - central.x, stripR = (central.x + central.w) - (480 + GUARD.W / 2);
  if (stripL < 90 || stripR < 90) problems.push("faixas de aterragem ao lado do guardião estreitas demais");
  for (const ledge of ledges) {
    if (ledge && !(canReach(ledge, central) || canReach(central, ledge))) problems.push(`sem salto entre a plataforma do cristal x=${ledge.x} e a central`);
  }
  // núcleo pisável a partir da plataforma central, com margem lateral
  if (!(central.y - maxJumpHeight() < GUARD.CORE.y - 10)) problems.push("núcleo do guardião inalcançável da plataforma central");
  if (GUARD.OPEN_TIME < 3.4) problems.push(`janela do núcleo curta demais (${GUARD.OPEN_TIME}s)`);
  if (GUARD.BEAM_WARN < 0.9) problems.push(`telegrafia dos feixes curta demais (${GUARD.BEAM_WARN}s)`);
  if (GUARD.BEAM_OFF.some((v) => v < LIGHT.BEAM_MIN_OFF)) problems.push("pausa entre feixes do guardião curta demais");
  if (GUARD.BEAM_OFF.length !== 2 || !(GUARD.BEAM_OFF[1] < GUARD.BEAM_OFF[0])) problems.push("guardião sem exatamente uma aceleração");
  if (GUARD.MAX_ECHOES.some((v) => v > 2)) problems.push("guardião invoca ecos demais");
  if (GUARD.STOMP_MARGIN < 8) problems.push("margem de pisada do núcleo pequena demais");
  // tempo para acender os dois cristais: viagem entre plataformas + saltos
  const travel = Math.abs(GUARD.CRYSTALS[1].x - GUARD.CRYSTALS[0].x) / PHYS.SPEED + 1.4;
  if (!(travel < GUARD.CRYSTAL_TIME)) problems.push(`cristais apagam antes da viagem entre plataformas (${travel.toFixed(1)}s > ${GUARD.CRYSTAL_TIME}s)`);
  // feixes com vão seguro: os verticais não caem sobre os cristais nem sobre
  // o núcleo; os horizontais passam por baixo das plataformas dos cristais
  for (const s of guardBeamSegments("v")) {
    for (const c of GUARD.CRYSTALS) if (Math.abs(s.x1 - c.x) < 90) problems.push("feixe vertical sobre um cristal lateral");
    if (Math.abs(s.x1 - 480) < 90) problems.push("feixe vertical sobre o núcleo");
  }
  for (const s of guardBeamSegments("h")) {
    for (const ledge of ledges) {
      if (ledge && s.y1 - LIGHT.BEAM_W / 2 < ledge.y && s.y1 + LIGHT.BEAM_W / 2 > ledge.y - PHYS.PLAYER_H) {
        problems.push("feixe horizontal atinge quem está na plataforma do cristal");
      }
    }
    if (!(s.y1 + LIGHT.BEAM_W / 2 > floor.y - PHYS.PLAYER_H)) problems.push("feixe horizontal não é saltável do chão");
  }
  // pacote de Lume garantido junto ao núcleo, em faixas seguras da central
  for (const px of GUARD.CYCLE_PACK_X) {
    const safe = px >= central.x + 20 && px <= central.x + central.w - 20 && Math.abs(px - 480) > GUARD.W / 2 + 24;
    if (!safe) problems.push(`pacote de ciclo em x=${px} fora das faixas seguras da plataforma central`);
  }
  if (!level.pacotes.some((pk) => pk.give === "lume")) problems.push("arena do guardião sem pacote de Lume");
  if (level.aneis.filter((r) => r.respawn > 0 && r.y < 320).length < 2) problems.push("anéis perto do núcleo insuficientes");
  if (level.aneis.filter((r) => r.respawn > 0).length < 6) problems.push("anéis com respawn insuficientes na arena do guardião");
  if (!level.checkpoints.some((c) => c.x >= floor.x && c.x <= floor.x + floor.w)) problems.push("arena do guardião sem checkpoint");
  const teach = (level.placas || []).map((pl) => pl.x).concat((level.dicas || []).map((d) => d.x));
  if (!teach.some((x) => Math.abs(x - 480) < 460)) problems.push("arena do guardião sem placa de ensino");
  return problems;
}

// Validação da Serpente do Rio: cabeça baixa pisável, jatos desviáveis,
// plataformas alcançáveis e recursos com respawn (sem softlock).
// Validação da Árvore Anciã: botões laterais alcançáveis sem dano forçado,
// coração pisável com janela larga, raízes e pólen com telegrafia e zonas
// seguras (prateleiras/ramos/copa), pacotes de Florescer garantidos.
function validateTree(level) {
  const problems = [];
  const plats = level.plataformas;
  const floor = plats.find((pl) => pl.type === "solid" && pl.y === 460 && pl.x === 0 && pl.w >= 900);
  if (!floor) { problems.push("arena da árvore sem chão completo"); return problems; }
  const ledgeFor = (cx) => plats.find((pl) => pl !== floor && cx >= pl.x && cx <= pl.x + pl.w && pl.y >= 320 && pl.y <= 340);
  const ledges = TREE.BUDS.map((c) => ledgeFor(c.x));
  TREE.BUDS.forEach((c, i) => {
    if (!ledges[i]) { problems.push(`botão lateral ${i} sem plataforma por baixo`); return; }
    const ledge = ledges[i];
    if (ledge.w < 150) problems.push(`plataforma do botão ${i} estreita demais (${ledge.w}px)`);
    const reachSym = (a, b) => {
      const gap = Math.max(0, Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w)));
      const rise = a.y - b.y;
      return rise <= maxJumpHeight() && jumpRange(Math.max(0, rise)) >= gap;
    };
    const shelf = plats.find((pl) => pl !== floor && pl !== ledge && pl.y >= 380 && pl.y <= 400 && reachSym(floor, pl) && reachSym(pl, ledge));
    const reachable = !!shelf || (level.molas || []).some((m) => springCanReach(m, ledge));
    if (!reachable) problems.push(`plataforma do botão ${i} inalcançável do chão (sem prateleira de subida)`);
    const touchable = c.y + 30 >= ledge.y - PHYS.PLAYER_H && c.y - 34 <= ledge.y;
    if (!touchable) problems.push(`botão lateral ${i} intocável de pé na plataforma`);
  });
  const central = plats.find((pl) => pl !== floor && pl.y >= 290 && pl.y <= 310 && TREE.CORE.x >= pl.x && TREE.CORE.x + TREE.CORE.w <= pl.x + pl.w);
  if (!central) problems.push("coração sem plataforma central por baixo");
  else {
    const stripL = TREE.CORE.x - central.x, stripR = central.x + central.w - (TREE.CORE.x + TREE.CORE.w);
    if (stripL < 90 || stripR < 90) problems.push(`faixas laterais do coração estreitas (${stripL}/${stripR}px)`);
    const coreTopGap = central.y - (TREE.CORE.y + TREE.CORE.h);
    if (coreTopGap < 24 || coreTopGap > 60) problems.push(`coração a ${coreTopGap}px da plataforma (pisada injusta)`);
    if (TREE.CORE.y + TREE.CORE.h - TREE.CORE.y < PHYS.PLAYER_H) problems.push("coração baixo demais para pisar");
    for (const ledge of ledges) {
      if (!ledge) continue;
      const gap = Math.max(0, Math.max(ledge.x - (central.x + central.w), central.x - (ledge.x + ledge.w)));
      const rise = ledge.y - central.y;
      if (!(rise <= maxJumpHeight() && jumpRange(Math.max(0, rise)) >= gap)) problems.push("plataforma do botão não alcança a plataforma central");
    }
  }
  if (TREE.OPEN_TIME < 3.4) problems.push(`janela do coração curta demais (${TREE.OPEN_TIME}s)`);
  if (TREE.BUD_TIME < 4) problems.push(`botão florido pouco tempo (${TREE.BUD_TIME}s)`);
  if (TREE.ROOT_WARN < TREE.MIN_REACTION) problems.push(`telegrafia das raízes curta demais (${TREE.ROOT_WARN}s)`);
  if (TREE.PUFF_WARN < TREE.MIN_REACTION) problems.push(`telegrafia do pólen curta demais (${TREE.PUFF_WARN}s)`);
  if (TREE.ROOT_H > maxJumpHeight() * 0.5) problems.push("raízes altas demais para saltar");
  for (const sp of TREE.PUFF_SPEED) if (sp >= PHYS.SPEED) problems.push(`pólen rápido demais (${sp}px/s)`);
  if (TREE.PUFF_H > maxJumpHeight() * 0.5) problems.push("onda de pólen alta demais para saltar");
  for (const slot of TREE.ROOT_SLOTS) {
    for (const cp of level.checkpoints || []) {
      if (Math.abs(cp.x - slot) < 50) problems.push(`raiz em x=${slot} sobre checkpoint`);
    }
  }
  for (const arr of [TREE.SEASON_TIME, TREE.ATTACK_EVERY, TREE.ROOT_MAX, TREE.PUFF_SPEED]) {
    if (arr.length > 2) problems.push("árvore com mais de uma aceleração");
  }
  for (const px of TREE.CYCLE_PACK_X) {
    const onCentral = central && px >= central.x && px <= central.x + central.w;
    if (!onCentral) problems.push(`pacote de ciclo em x=${px} fora da plataforma central`);
    if (px >= TREE.CORE.x - 40 && px <= TREE.CORE.x + TREE.CORE.w + 40) problems.push(`pacote de ciclo em x=${px} sobre o coração`);
  }
  const ringsRespawn = (level.aneis || []).filter((r) => r.respawn > 0).length;
  if (ringsRespawn < 6) problems.push(`arena da árvore com poucos anéis com respawn (${ringsRespawn})`);
  const teach = (level.placas || []).some((s) => Math.abs(s.x - 480) <= 300);
  if (!teach) problems.push("arena da árvore sem placa de ensino");
  const packs = (level.pacotes || []).filter((p) => p.give === "florescer");
  if (packs.length < 2) problems.push("arena da árvore sem pacotes de Florescer garantidos");
  return problems;
}
function validateSerpent(level) {
  const problems = [];
  const plats = level.plataformas;
  const island = plats.find((pl) => pl.type === "solid" && pl.y === 460 && pl.w >= 300);
  if (!island) { problems.push("arena da serpente sem ilha central"); return problems; }
  const floorY = island.y;
  // cabeça baixa alcançável do chão da ilha e das plataformas laterais
  if (!(floorY - maxJumpHeight() < SERP.LOW_Y - 16)) problems.push("cabeça baixa da serpente inalcançável da ilha");
  for (const pl of plats) {
    if (pl === island) continue;
    const reachable = canReach(island, pl) || (level.molas || []).some((m) => springCanReach(m, pl));
    if (!reachable) problems.push(`plataforma da arena da serpente em x=${pl.x} inalcançável`);
    if (!(pl.y - maxJumpHeight() < SERP.LOW_Y)) problems.push(`da plataforma x=${pl.x} não se alcança a cabeça baixa`);
  }
  if (!(level.molas || []).length) problems.push("arena da serpente sem mola");
  // pontos de emergência: cabeça sobre água ou ilha, sem cair em cima do spawn
  for (const px of SERP.POINTS) {
    const overIsland = px >= island.x - 20 && px <= island.x + island.w + 20;
    const overWater = (level.perigos || []).some((hz) => hz.tipo === "agua" && px >= hz.x && px <= hz.x + hz.w);
    if (!overIsland && !overWater) problems.push(`ponto de emergência x=${px} sem água nem ilha`);
    if (Math.abs(px - level.inicio.x) < 120) problems.push(`ponto de emergência x=${px} em cima do spawn`);
  }
  // jatos desviáveis: janela de reação e velocidade vencível a correr
  const tMin = jetFlightTime(0);
  if (tMin < SERP.MIN_REACTION) problems.push(`jato sem janela de reação (${tMin.toFixed(2)}s)`);
  if (PHYS.SPEED * tMin < 110) problems.push("sem espaço para desviar do jato");
  if (!(SERP.LOW_TIME >= 1.2)) problems.push("janela de cabeça baixa curta demais");
  if (!(PHYS.SPEED * SERP.LOW_TIME > SERP.HEAD_W + PHYS.PLAYER_W)) problems.push("cabeça baixa sem tempo de chegar e pisar");
  if (!((SERP.BOUNCE * SERP.BOUNCE) / (2 * PHYS.GRAV) > 50)) problems.push("bounce da pisada na serpente fraco demais");
  // recursos com respawn: anéis, Gota (protege dos jatos) e checkpoint na ilha
  if (level.aneis.filter((r) => r.respawn > 0).length < 4) problems.push("anéis com respawn insuficientes na arena da serpente");
  if (!level.pacotes.some((pk) => pk.give === "gota")) problems.push("arena da serpente sem pacote de Gota");
  if (!level.checkpoints.some((c) => c.x >= island.x && c.x <= island.x + island.w)) problems.push("arena da serpente sem checkpoint na ilha");
  return problems;
}

// Validação da luta contra o chefe: cabeça alcançável, ataques desviáveis
// e recursos com respawn (sem softlock).
function validateBoss(level) {
  const problems = [];
  const B = BOSS;
  const floor = level.plataformas.find((p) => p.type === "solid" && p.x === 0 && p.x + p.w >= level.largura);
  if (!floor) { problems.push("arena sem chão completo (risco de queda infinita)"); return problems; }
  const floorY = floor.y;
  const headY = floorY - B.H; // topo da cabeça do golem em pé no chão
  // cabeça alcançável: do chão (pulo), de cada plataforma e da mola
  if (!(floorY - maxJumpHeight() < headY - 20)) problems.push("cabeça do golem inalcançável do chão");
  for (const pl of level.plataformas) {
    if (pl === floor) continue;
    const reachable = canReach(floor, pl) || (level.molas || []).some((m) => springCanReach(m, pl));
    if (!reachable) problems.push(`plataforma da arena em x=${pl.x} inalcançável`);
    if (!(pl.y - maxJumpHeight() < headY)) problems.push(`da plataforma x=${pl.x} não se alcança a cabeça`);
  }
  if (!(level.molas || []).length) problems.push("arena sem mola");
  for (const m of level.molas || []) {
    if (!(m.y - springHeight() < headY - 40)) problems.push(`mola em x=${m.x} não alcança a cabeça do golem`);
  }
  // brasas desviáveis: janela de reação e espaço para fugir do pouso
  const tMin = emberFlightTime(0);
  if (tMin < B.MIN_REACTION) problems.push(`brasa sem janela de reação (${tMin.toFixed(2)}s)`);
  if (PHYS.SPEED * tMin < 120) problems.push("sem espaço para desviar da brasa");
  // onda do pisão saltável: baixa, mais lenta que o jogador, cruzamento curto
  if (!(B.WAVE_H < maxJumpHeight() * 0.5)) problems.push("onda do pisão alta demais");
  if (!(B.WAVE_SPEED < PHYS.SPEED)) problems.push("onda do pisão mais rápida que o jogador");
  const airtime = jumpRange(0) / PHYS.SPEED;
  if (!((B.WAVE_W + PHYS.PLAYER_W) / B.WAVE_SPEED < airtime * 0.7)) problems.push("onda do pisão larga/rápida demais para saltar");
  // pisão telegrafado: aviso total (agachamento + voo) confortável
  const stompWarn = B.TELEGRAPH_STOMP + 2 * (B.JUMP_V / (PHYS.GRAV * B.JUMP_GRAV_MULT));
  if (stompWarn < 0.8) problems.push(`pisão com aviso curto demais (${stompWarn.toFixed(2)}s)`);
  // recursos com respawn: anéis, pacotes úteis e checkpoint na entrada
  if (level.aneis.filter((r) => r.respawn > 0).length < 4) problems.push("anéis com respawn insuficientes na arena");
  for (const need of ["gota", "mola", "bandeira"]) {
    if (!level.pacotes.some((p) => p.give === need)) problems.push(`arena sem pacote de ${need}`);
  }
  if (!level.checkpoints.some((c) => c.x < 200)) problems.push("arena sem checkpoint na entrada");
  // patrulha com margem de fuga dos dois lados
  if (B.PATROL_MIN < 110 || level.largura - (B.PATROL_MAX + B.W) < 110) problems.push("patrulha do golem sem margem de fuga");
  // bounce da pisada + atordoamento dão tempo de sair de cima do golem
  if (!(PHYS.SPEED * B.STUN > B.W + PHYS.PLAYER_W)) problems.push("atordoamento curto demais para sair");
  if (!((B.BOUNCE * B.BOUNCE) / (2 * PHYS.GRAV) > 50)) problems.push("bounce da pisada fraco demais");
  if (!(B.SPEED[2] < PHYS.SPEED * 0.4)) problems.push("golem rápido demais na fase 3");
  return problems;
}

// Validação do Leviatã Lunar: cabeça alcançável dos dois lados da
// gravidade, jatos com vão seguro nos refúgios, inversão com aviso e
// refúgios alcançáveis dentro do aviso, Âncora garantida por ciclo e
// checkpoint seguro nos dois estados.
function validateLeviathan(level) {
  const problems = [];
  const plats = level.plataformas || [];
  const floor = plats.find((pl) => pl.type === "solid" && pl.y === LEVI.FLOOR_Y && 480 >= pl.x && 480 <= pl.x + pl.w && pl.w >= 300);
  if (!floor) { problems.push("arena do leviatã sem chão central"); return problems; }
  // teto andável: face inferior na faixa visível sobre toda a arena
  const ceilFaceAt = (cx) => {
    let best = null;
    for (const pl of plats) {
      if (cx < pl.x || cx > pl.x + pl.w) continue;
      const face = pl.y + pl.h;
      if (pl.y >= 0 && face >= MOON.CEIL_MIN_Y && face <= MOON.CEIL_MAX_Y && (best === null || face > best)) best = face;
    }
    return best;
  };
  for (let cx = 20; cx < level.largura; cx += 40) {
    if (ceilFaceAt(cx) === null) { problems.push(`arena do leviatã sem teto andável em x=${cx} (queda para cima sem rede)`); break; }
  }
  // refúgios: plataformas laterais do chão (topo entre 300 e 460) e do teto
  // (face entre 100 e 200), fora do chão central e do teto principal
  const floorRefuges = plats.filter((pl) => pl !== floor && pl.y > 300 && pl.y < LEVI.FLOOR_Y && pl.w >= 100);
  const ceilRefuges = plats.filter((pl) => pl.y > LEVI.CEIL_FACE && pl.y + pl.h > 100 && pl.y + pl.h <= 200 && pl.w >= 100);
  if (!floorRefuges.length) problems.push("arena do leviatã sem refúgio no chão");
  if (!ceilRefuges.length) problems.push("inversão insegura: arena do leviatã sem refúgio no teto");
  const refugeCols = (refs) => refs.map((pl) => [pl.x, pl.x + pl.w]);
  const distToCols = (x, cols) => cols.length ? Math.min(...cols.map(([a, b]) => Math.max(0, Math.max(a - x, x - b)))) : Infinity;
  // cabeça alcançável dos dois lados, com margem >= 8px
  const marginFloor = LEVI.LOW_Y - (floor.y - maxJumpHeight());
  if (marginFloor < 8) problems.push(`cabeça baixa do leviatã inalcançável do chão (margem ${marginFloor.toFixed(0)}px < 8)`);
  const ceilFace = ceilFaceAt(480);
  const headBottomInv = LEVI.LOW_Y_INV + LEVI.HEAD_H;
  if (ceilFace !== null && maxJumpHeight() - (headBottomInv - ceilFace) < 8) {
    problems.push(`cabeça baixa invertida do leviatã inalcançável do teto (margem ${(maxJumpHeight() - (headBottomInv - ceilFace)).toFixed(0)}px < 8)`);
  }
  if (LEVI.STOMP_MARGIN < 8) problems.push("margem de pisada do leviatã pequena demais");
  if (!((LEVI.BOUNCE * LEVI.BOUNCE) / (2 * PHYS.GRAV) > 50)) problems.push("bounce da pisada no leviatã fraco demais");
  // janelas e telegrafias de justiça
  if (LEVI.LOW_TIME < 3.4) problems.push(`janela de cabeça baixa do leviatã curta demais (${LEVI.LOW_TIME}s)`);
  if (LEVI.EMERGE_WARN < 0.9) problems.push(`emergência do leviatã com telegrafia curta demais (${LEVI.EMERGE_WARN}s)`);
  if (LEVI.SPIT_WARN < 0.9) problems.push(`jatos do leviatã com telegrafia curta demais (${LEVI.SPIT_WARN}s)`);
  if (LEVI.FLIP_WARN < 1.0) problems.push(`inversão do leviatã com aviso curto demais (${LEVI.FLIP_WARN}s)`);
  if (LEVI.INVULN_AFTER < 1.0) problems.push("invulnerabilidade pós-pisada do leviatã curta demais");
  if (LEVI.HP !== 5) problems.push(`leviatã com HP != 5 (${LEVI.HP})`);
  if (!(LEVI.SUBMERGE.length === 2 && LEVI.JETS.length === 2 && LEVI.JET_GAP.length === 2)) problems.push("leviatã com mais de uma aceleração");
  if (!(leviPhase(5) === 0 && leviPhase(4) === 0 && leviPhase(3) === 1 && leviPhase(2) === 1 && leviPhase(1) === 1)) problems.push("aceleração única do leviatã à 2ª pisada");
  // emergência: sobre água, longe do spawn, com teto por cima (lado invertido)
  for (const px of LEVI.POINTS) {
    const overWater = (level.nados || []).some((z) => px >= z.x && px <= z.x + z.w);
    if (!overWater) problems.push(`ponto de emergência do leviatã x=${px} sem água por baixo`);
    if (Math.abs(px - level.inicio.x) < 140) problems.push(`ponto de emergência do leviatã x=${px} em cima do spawn`);
    if (ceilFaceAt(px) === null) problems.push(`ponto de emergência do leviatã x=${px} sem teto (lado invertido)`);
  }
  // água dos dois lados: nadável, com fundo e saída por leap para o chão
  const waters = level.nados || [];
  if (!waters.some((z) => z.x + z.w <= floor.x + 40)) problems.push("arena do leviatã sem água do lado esquerdo");
  if (!waters.some((z) => z.x >= floor.x + floor.w - 40)) problems.push("arena do leviatã sem água do lado direito");
  for (const z of waters) {
    const basin = plats.some((pl) => pl.x < z.x + z.w && pl.x + pl.w > z.x && pl.y >= 500 && pl.y <= z.y + z.h);
    if (!basin) problems.push(`água em x=${z.x} sem fundo de bacia`);
    if (!(floor.y >= z.y - swimLeapHeight() + 12)) problems.push(`água em x=${z.x} sem saída por leap para o chão central`);
  }
  // jatos: voo >= reação + fuga e vão seguro (nunca cobrem os refúgios)
  const flee = (LEVI.JET_R + PHYS.PLAYER_W) / PHYS.SPEED;
  const tMin = leviJetFlightTime(0);
  if (tMin < LEVI.MIN_REACTION + flee) problems.push(`jato do leviatã sem janela de reação+fuga (${tMin.toFixed(2)}s)`);
  const derivedSafe = floorRefuges.concat(ceilRefuges).map((pl) => [pl.x - 48, pl.x + pl.w + 48]);
  for (let tx = 0; tx <= level.largura; tx += 20) {
    const x = leviJetTargetX(tx);
    if (derivedSafe.some(([a, b]) => x > a && x < b)) { problems.push(`jato do leviatã pode cobrir um refúgio (alvo ${tx})`); break; }
  }
  // inversão: refúgio do lado alvo alcançável dentro do aviso, de qualquer
  // posição jogável (chão, teto, refúgios e superfície da água)
  const reach = PHYS.SPEED * LEVI.FLIP_WARN;
  const reachSwim = PHYS.SPEED * SWIM.SPEED_MULT * LEVI.FLIP_WARN;
  const ceilCols = refugeCols(ceilRefuges), floorCols = refugeCols(floorRefuges);
  let flipBad = 0;
  const flipCheck = (x, cols, maxDist, onde) => {
    if (distToCols(x, cols) > maxDist) {
      flipBad++;
      if (flipBad <= 3) problems.push(`inversão insegura: de ${onde} em x=${x} não se alcança refúgio dentro do aviso de ${LEVI.FLIP_WARN}s`);
    }
  };
  for (let x = floor.x + 17; x < floor.x + floor.w; x += 40) flipCheck(x, ceilCols, reach, "chão central");
  for (const pl of floorRefuges) flipCheck(pl.x + pl.w / 2, ceilCols, reach, "refúgio do chão");
  for (let x = 17; x < level.largura; x += 40) flipCheck(x, floorCols, reach, "teto");
  for (const pl of ceilRefuges) flipCheck(pl.x + pl.w / 2, floorCols, reach, "refúgio do teto");
  for (const z of waters) for (let x = z.x + 17; x < z.x + z.w; x += 40) flipCheck(x, ceilCols, reachSwim, "água");
  if (flipBad > 3) problems.push(`inversão insegura: ${flipBad} posições sem refúgio alcançável dentro do aviso`);
  // Âncora garantida: pacotes dos dois lados + pacote de ciclo em faixa segura
  const ancora = (level.pacotes || []).filter((pk) => pk.give === "ancora");
  if (!ancora.some((pk) => pk.y > 300)) problems.push("arena do leviatã sem pacote de Âncora do lado do chão");
  if (!ancora.some((pk) => pk.y < 200)) problems.push("arena do leviatã sem pacote de Âncora do lado do teto");
  for (const px of LEVI.CYCLE_PACK_X) {
    if (px < floor.x || px > floor.x + floor.w) problems.push(`pacote de ciclo do leviatã em x=${px} fora do chão central`);
    if (ceilFaceAt(px) === null) problems.push(`pacote de ciclo do leviatã em x=${px} sem teto por cima`);
  }
  // anéis com respawn: >= 6, com >= 2 perto da cabeça de cada lado
  const respawnRings = (level.aneis || []).filter((r) => r.respawn > 0);
  if (respawnRings.length < 6) problems.push(`arena do leviatã com poucos anéis com respawn (${respawnRings.length})`);
  const nearHead = (cy) => respawnRings.filter((r) => LEVI.POINTS.some((px) => Math.abs(r.x - px) <= 140) && Math.abs(r.y - cy) <= 80).length;
  if (nearHead(LEVI.LOW_Y + LEVI.HEAD_H / 2) < 2) problems.push("anéis com respawn perto da cabeça (lado do chão) insuficientes");
  if (nearHead(LEVI.LOW_Y_INV + LEVI.HEAD_H / 2) < 2) problems.push("anéis com respawn perto da cabeça (lado do teto) insuficientes");
  // checkpoint seguro nos dois estados: apoio no chão e teto por cima
  const cpOk = (level.checkpoints || []).some((c) => c.x >= floor.x && c.x <= floor.x + floor.w && Math.abs(c.y - floor.y) <= 26 && ceilFaceAt(c.x) !== null);
  if (!cpOk) problems.push("arena do leviatã sem checkpoint seguro nos dois estados de gravidade");
  // ensino
  const teach = (level.placas || []).some((s) => Math.abs(s.x - 480) <= 460);
  if (!teach) problems.push("arena do leviatã sem placa de ensino");
  return problems;
}

// ---------------- Fase 7: validador espelhado + grafo de estados ----------------
// Modelo de dados (o runtime é a etapa 4; aqui só se valida):
//  tides: [{x,w,baseY,lowY,highY,period,phase}] — baseY = fundo fixo;
//    lowY = y da superfície em maré baixa (maior = água mais baixa);
//    highY = y da superfície em maré alta. Zona de nado derivada:
//    {x, y: tideSurfaceAt(tide,t), w, h: baseY - superfície}.
//  gravSwitches: [{x,y,zoneId}] — cristal de gravidade; (x,y) é o ponto de
//    disparo, tocável de pé ou em salto a partir da superfície vizinha (a
//    caixa espelhada: do chão ou do teto conforme a posição); alterna o
//    estado das zonas com esse zoneId/group (resolveGravSign já o lê).
//  medusas: [{x,y,amp,period,phase,alcance}] — patrulha horizontal em
//    [x, x+alcance] com o topo a oscilar y±amp em senoide; pisada mata.
//  plataformas "concha": sólidos sempre (refúgios secos de maré).
// Decisões fechadas (brief §6): água (nados/marés), medusas e rampas/loops
// são proibidos dentro de zonas de gravidade invertida — o validador acusa
// qualquer interseção de retângulos.
const MOON_WALKABLE = { solid: 1, movel: 1, gelo: 1, rachado: 1, vinha: 1, crosta: 1, calor: 1, nuvem: 1, cristal: 1, vinhaG: 1, estacao: 1, concha: 1 };
const TIDE_PHASES = ["low", "rise", "high", "fall"];
function moonRectsHit(a, b) { return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y; }
function moonIntervalGap(a, b) { return Math.max(0, Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w))); }
function moonSwitchMatches(sw, zone) {
  return sw.zone === zone ||
    (sw.zoneId != null && zone.id != null && sw.zoneId === zone.id) ||
    (sw.group != null && zone.group != null && sw.group === zone.group);
}
function moonZoneSwitched(level, zone, mask) { // espelho de zoneSwitched com máscara de cristais
  if (zone.switched) return true;
  const sws = level.gravSwitches || [];
  for (let i = 0; i < sws.length; i++) if ((mask & (1 << i)) && moonSwitchMatches(sws[i], zone)) return true;
  return false;
}
function moonZoneSignAt(level, px, py, mask) { // sinal efetivo num ponto (sem Âncora/chefe/nado)
  for (const z of level.gravZones || []) {
    if (px >= z.x && px < z.x + z.w && py >= z.y && py < z.y + z.h) {
      const base = z.sign === 1 || z.sign === -1 ? z.sign : -1;
      return moonZoneSwitched(level, z, mask) ? -base : base;
    }
  }
  return 1;
}
function moonMasks(level) { // máscaras de cristais a considerar (cap defensivo)
  const n = (level.gravSwitches || []).length;
  const mask0 = (level.gravSwitches || []).reduce((m, sw, i) => m | ((sw.on || sw.active) ? (1 << i) : 0), 0);
  if (n <= 4) { const out = []; for (let m = 0; m < (1 << n); m++) out.push(m); return { mask0, all: out }; }
  const all = [mask0]; for (let i = 0; i < n; i++) all.push(mask0 ^ (1 << i));
  return { mask0, all };
}
// Superfícies do grafo: tops (side+1) e bottoms (side-1) das plataformas
// sólidas, cortadas nas fronteiras das zonas de gravidade e das marés (o
// sinal e a submersão são homogéneos dentro de cada segmento). Plataformas
// móveis/de calor/vinhas geram segmentos nos dois extremos do vaivém.
function moonSegments(level) {
  const cuts = new Set();
  for (const z of level.gravZones || []) { cuts.add(z.x); cuts.add(z.x + z.w); }
  for (const t of level.tides || []) { cuts.add(t.x); cuts.add(t.x + t.w); }
  const segs = [];
  (level.plataformas || []).forEach((p, pi) => {
    if (!MOON_WALKABLE[p.type] || ![p.x, p.y, p.w, p.h].every(Number.isFinite)) return;
    const rects = gravRects(p);
    const extremes = rects.length > 1 ? [rects[0], rects[rects.length - 1]] : rects;
    for (const r of extremes) {
      const xs = [r.x, r.x + r.w];
      cuts.forEach((c) => { if (c > r.x && c < r.x + r.w) xs.push(c); });
      xs.sort((a, b) => a - b);
      for (let i = 0; i < xs.length - 1; i++) {
        const x0 = xs[i], x1 = xs[i + 1];
        if (x1 - x0 < 24) continue; // estreito demais para estar de pé
        const rect = { x: x0, y: r.y, w: x1 - x0, h: r.h };
        segs.push({ plat: p, pi, side: 1, x: x0, w: x1 - x0, y: r.y, rect });
        segs.push({ plat: p, pi, side: -1, x: x0, w: x1 - x0, y: r.y + r.h, rect });
      }
    }
  });
  return segs;
}
function moonPhaseSurface(tide, phIdx) { // superfície representativa da fase amostrada
  return phIdx === 0 ? tide.lowY : phIdx === 2 ? tide.highY : (tide.lowY + tide.highY) / 2;
}
function moonSegSign(level, seg, mask) {
  return moonZoneSignAt(level, seg.x + seg.w / 2, seg.side > 0 ? seg.y - 19 : seg.y + 19, mask);
}
function moonSegSubmerged(level, seg, ph) { // água acima do vau sobre o topo
  if (seg.side < 0) return false;
  const tides = level.tides || [], mid = seg.x + seg.w / 2;
  for (let i = 0; i < tides.length; i++) {
    const t = tides[i];
    if (mid >= t.x && mid < t.x + t.w && seg.y - moonPhaseSurface(t, ph[i]) > MOON.WADE_MAX) return true;
  }
  return false;
}
function moonSegValid(level, seg, mask, ph) {
  return moonSegSign(level, seg, mask) === seg.side && !moonSegSubmerged(level, seg, ph);
}
function moonSwimValid(tide, phIdx) { return tide.baseY - moonPhaseSurface(tide, phIdx) >= MOON.TIDE_MIN_DEPTH; }
function moonFallDrift(dy) { // deriva horizontal conservadora de uma queda de dy px
  return Math.max(60, Math.min(240, PHYS.SPEED * Math.sqrt((2 * Math.max(0, dy)) / (PHYS.GRAV * PHYS.FALL_MULT)) * 0.7));
}
function moonGapCols(a, b) { // colunas entre os intervalos (ou a sobreposição, se gap=0)
  if (b.x >= a.x + a.w) return [a.x + a.w, b.x];
  if (a.x >= b.x + b.w) return [b.x + b.w, a.x];
  return [Math.max(a.x, b.x), Math.min(a.x + a.w, b.x + b.w)];
}
function moonJumpBlocked(level, a, b) { // parede no vão mais alta que o arco do salto bloqueia
  const [c0, c1] = moonGapCols(a, b);
  if (c1 - c0 <= 0) return false;
  for (const p of level.plataformas || []) {
    if (p === a.plat || p === b.plat || !MOON_WALKABLE[p.type]) continue;
    if (p.x >= c1 || p.x + p.w <= c0) continue;
    if (a.side > 0) { // corpo no ápice: [a.y-maxJump-38, a.y-maxJump]
      const apex = a.y - maxJumpHeight();
      if (p.y < apex + 6 && p.y + p.h > apex - PHYS.PLAYER_H + 6) return true;
    } else { // invertido: corpo no ápice [a.y+maxJump, a.y+maxJump+38]
      const apex = a.y + maxJumpHeight();
      if (p.y + p.h > apex - 6 && p.y < apex + PHYS.PLAYER_H - 6) return true;
    }
  }
  return false;
}
function moonFallEdge(level, a, b) { // cair da superfície a para b na direção da gravidade
  const dy = a.side > 0 ? b.y - a.y : a.y - b.y;
  if (dy <= 4 || moonIntervalGap(a, b) > moonFallDrift(dy)) return false;
  const [c0, c1] = moonGapCols(a, b);
  for (const p of level.plataformas || []) { // plataforma no caminho da queda bloqueia
    if (p === a.plat || p === b.plat || !MOON_WALKABLE[p.type]) continue;
    if (p.x >= c1 || p.x + p.w <= c0) continue;
    if (a.side > 0 ? (p.y > a.y + 2 && p.y < b.y - 2) : (p.y + p.h < a.y - 2 && p.y + p.h > b.y + 2)) return false;
  }
  return true;
}
function moonTransitionEdge(a, b) { // cruzar a fronteira: cai para a superfície espelhada
  if (a.side > 0) { // cai para cima: a cabeça tem de caber sob b
    const dy = a.y - PHYS.PLAYER_H - b.y;
    return dy >= 0 && moonIntervalGap(a, b) <= moonFallDrift(dy);
  }
  const dy = b.y - (a.y + PHYS.PLAYER_H); // cai para baixo: os pés têm de caber sobre b
  return dy >= 0 && moonIntervalGap(a, b) <= moonFallDrift(dy);
}
function moonToggleCapable(seg, sw) { // cristal tocável de pé ou em salto a partir do segmento
  if (sw.x < seg.x - 24 || sw.x > seg.x + seg.w + 24) return false;
  const reach = PHYS.PLAYER_H + maxJumpHeight() + 12;
  return seg.side > 0 ? (sw.y >= seg.y - reach && sw.y <= seg.y + 24) : (sw.y <= seg.y + reach && sw.y >= seg.y - 24);
}
function moonToggleLanding(level, segs, sw, mask, ph, fromSeg) { // onde aterra depois de alternar
  const sgn = moonZoneSignAt(level, sw.x, sw.y, mask);
  // de pé num segmento que continua válido no novo estado: fica onde está
  if (fromSeg && fromSeg.side === sgn && sw.x >= fromSeg.x - 24 && sw.x <= fromSeg.x + fromSeg.w + 24 && moonSegValid(level, fromSeg, mask, ph)) return fromSeg;
  let best = null;
  for (const s of segs) {
    if (s.side !== sgn || sw.x < s.x || sw.x > s.x + s.w || !moonSegValid(level, s, mask, ph)) continue;
    // a superfície de aterragem fica na direção da nova gravidade a partir do
    // corpo que tocou o cristal (nunca o topo da plataforma de onde pendia)
    if (sgn > 0 ? s.y < sw.y + 24 : s.y > sw.y - 24) continue;
    if (!best || (sgn > 0 ? s.y < best.y : s.y > best.y)) best = s;
  }
  return best;
}
const moonGraphCache = new WeakMap();
function moonGraph(level) {
  if (moonGraphCache.has(level)) return moonGraphCache.get(level);
  const segs = moonSegments(level);
  const tides = (level.tides || []).filter((t) => [t.x, t.w, t.baseY, t.lowY, t.highY].every(Number.isFinite));
  const switches = level.gravSwitches || [];
  const { mask0 } = moonMasks(level);
  const startPh = tides.map((t) => TIDE_PHASES.indexOf(tideStateAt(t, 0)));
  const samePeriod = tides.every((t) => tidePeriodOf(t) === tidePeriodOf(tides[0]));
  const validCache = new Map();
  const segValid = (si, mask, ph) => {
    const k = si + "|" + mask + "|" + ph.join(",");
    if (!validCache.has(k)) validCache.set(k, moonSegValid(level, segs[si], mask, ph));
    return validCache.get(k);
  };
  const segKey = (si, mask, ph) => "s" + si + "|" + mask + "|" + ph.join(",");
  const swimKey = (ti, mask, ph) => "w" + ti + "|" + mask + "|" + ph.join(",");
  const parseKey = (key) => {
    const [id, mask, phs] = key.split("|");
    return { swim: id[0] === "w", idx: Number(id.slice(1)), mask: Number(mask), ph: phs === "" ? [] : phs.split(",").map(Number) };
  };
  const nextPhases = (ph) => { // esperar a maré: órbita sincronizada (períodos iguais) ou deriva por maré
    if (!ph.length) return [];
    if (samePeriod) return [ph.map((p) => (p + 1) % 4)];
    return ph.map((_, i) => ph.map((p, j) => (j === i ? (p + 1) % 4 : p)));
  };
  function neighbors(key, frozen) {
    const { swim, idx, mask, ph } = parseKey(key);
    const out = [];
    const pushSeg = (si, m, p) => { if (segValid(si, m, p)) out.push(segKey(si, m, p)); };
    const pushSwim = (ti, m, p) => { if (moonSwimValid(tides[ti], p[ti])) out.push(swimKey(ti, m, p)); };
    if (!swim) {
      const seg = segs[idx];
      for (let j = 0; j < segs.length; j++) {
        if (j === idx || !segValid(j, mask, ph)) continue;
        const o = segs[j];
        if (o.side === seg.side) {
          if (o.plat === seg.plat) out.push(segKey(j, mask, ph)); // andar / transporte do vaivém
          else if ((reachGravDir(seg.rect, o.rect, undefined, seg.side) && !moonJumpBlocked(level, seg, o)) || moonFallEdge(level, seg, o)) out.push(segKey(j, mask, ph));
        } else if (moonTransitionEdge(seg, o) && !moonJumpBlocked(level, seg, o)) out.push(segKey(j, mask, ph));
      }
      tides.forEach((t, ti) => { // entrar na água
        if (seg.side > 0 && moonIntervalGap(seg, t) <= 120 && seg.y <= t.baseY + 40 && seg.y >= moonPhaseSurface(t, ph[ti]) - 260) pushSwim(ti, mask, ph);
      });
      switches.forEach((sw, i) => { // alternar cristal
        if (!Number.isFinite(sw.x) || !Number.isFinite(sw.y) || !moonToggleCapable(seg, sw)) return;
        const nm = mask ^ (1 << i);
        const land = moonToggleLanding(level, segs, sw, nm, ph, seg);
        if (land) out.push(segKey(segs.indexOf(land), nm, ph));
      });
      if (!frozen) for (const np of nextPhases(ph)) { // esperar a maré
        if (segValid(idx, mask, np)) out.push(segKey(idx, mask, np));
        else tides.forEach((t, ti) => { // a água subiu sobre os pés: passa a nadar
          const mid = seg.x + seg.w / 2;
          if (mid >= t.x && mid < t.x + t.w) pushSwim(ti, mask, np);
        });
      }
    } else {
      const tide = tides[idx], surf = moonPhaseSurface(tide, ph[idx]);
      for (let j = 0; j < segs.length; j++) { // sair a nado (braçada + leap)
        const o = segs[j];
        if (o.side > 0 && segValid(j, mask, ph) && o.y >= surf - swimLeapHeight() + 12 && moonIntervalGap(o, tide) <= MOON.SWIM_EXIT_GAP) out.push(segKey(j, mask, ph));
      }
      tides.forEach((t, ti) => { if (ti !== idx && moonIntervalGap(tide, t) <= 60) pushSwim(ti, mask, ph); });
      switches.forEach((sw, i) => { // cristal tocável a nadar
        if (!Number.isFinite(sw.x) || !Number.isFinite(sw.y)) return;
        if (sw.x < tide.x - 24 || sw.x > tide.x + tide.w + 24 || sw.y < surf - 60 || sw.y > tide.baseY) return;
        const nm = mask ^ (1 << i);
        const land = moonToggleLanding(level, segs, sw, nm, ph);
        if (land) out.push(segKey(segs.indexOf(land), nm, ph));
      });
      if (!frozen) for (const np of nextPhases(ph)) {
        if (moonSwimValid(tide, np[idx])) out.push(swimKey(idx, mask, np));
        else for (let j = 0; j < segs.length; j++) { // a água baixou: aterra no fundo
          const o = segs[j];
          if (o.side > 0 && segValid(j, mask, np) && o.x < tide.x + tide.w && o.x + o.w > tide.x && Math.abs(o.y - tide.baseY) <= 60) out.push(segKey(j, mask, np));
        }
      }
    }
    return out;
  }
  const supportSeg = (px, py) => { // segmento de apoio de um ponto (início/checkpoint/bandeira)
    let best = null;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (px < s.x || px > s.x + s.w || Math.abs(s.y - py) > 26) continue;
      if (!best || Math.abs(s.y - py) < Math.abs(segs[best].y - py)) best = i;
    }
    return best;
  };
  const startSeg = supportSeg(level.inicio.x + PHYS.PLAYER_W / 2, level.inicio.y + PHYS.PLAYER_H);
  const flagSeg = supportSeg(level.bandeira.x, level.bandeira.y);
  const respawnSegs = new Set();
  if (startSeg != null) respawnSegs.add(startSeg);
  for (const cp of level.checkpoints || []) { const s = supportSeg(cp.x, cp.y); if (s != null) respawnSegs.add(s); }
  const adjacency = new Map(), visited = new Set();
  let startKey = null;
  if (startSeg != null && segValid(startSeg, mask0, startPh)) {
    startKey = segKey(startSeg, mask0, startPh);
    const queue = [startKey]; visited.add(startKey);
    while (queue.length) {
      const k = queue.shift();
      const ns = neighbors(k, false);
      adjacency.set(k, ns);
      for (const n of ns) if (!visited.has(n)) { visited.add(n); queue.push(n); }
    }
  }
  // Alcançabilidade reversa: da bandeira/respawns para trás sobre as arestas.
  const safe = new Set();
  if (visited.size) {
    const rev = new Map();
    for (const [k, ns] of adjacency) for (const n of ns) { if (!rev.has(n)) rev.set(n, []); rev.get(n).push(k); }
    const queue = [];
    for (const k of visited) {
      const p = parseKey(k);
      if (!p.swim && (p.idx === flagSeg || respawnSegs.has(p.idx))) { safe.add(k); queue.push(k); }
    }
    while (queue.length) {
      const k = queue.shift();
      for (const prev of rev.get(k) || []) if (!safe.has(prev)) { safe.add(prev); queue.push(prev); }
    }
  }
  const traps = [...visited].filter((k) => !safe.has(k));
  const flagReached = flagSeg != null && [...visited].some((k) => { const p = parseKey(k); return !p.swim && p.idx === flagSeg; });
  function frozenReachable(ph) { // BFS com a maré congelada numa fase (sem esperar)
    const seen = new Set();
    if (startSeg == null || !segValid(startSeg, mask0, ph)) return seen;
    const queue = [segKey(startSeg, mask0, ph)]; seen.add(queue[0]);
    while (queue.length) {
      const k = queue.shift();
      for (const n of neighbors(k, true)) if (!seen.has(n)) { seen.add(n); queue.push(n); }
    }
    return seen;
  }
  const graph = { segs, tides, switches, mask0, startPh, startSeg, flagSeg, respawnSegs, visited, adjacency, safe, traps, flagReached, supportSeg, segValid, neighbors, parseKey, frozenReachable };
  moonGraphCache.set(level, graph);
  return graph;
}
function moonRouteBridge(level, aPlat, bPlat) { // a rota lunar liga aPlat a bPlat pelo grafo?
  const g = moonGraph(level);
  const queue = [...g.visited].filter((k) => { const p = g.parseKey(k); return !p.swim && g.segs[p.idx].plat === aPlat; });
  const seen = new Set(queue);
  while (queue.length) {
    const k = queue.shift();
    const p = g.parseKey(k);
    if (!p.swim && g.segs[p.idx].plat === bPlat) return true;
    for (const n of g.adjacency.get(k) || []) if (!seen.has(n)) { seen.add(n); queue.push(n); }
  }
  return false;
}
function validateMoon(level) {
  const problems = [];
  if (!level || !level.moon) return problems;
  const plats = (level.plataformas || []).filter((p) => MOON_WALKABLE[p.type]);
  const zones = level.gravZones || [], tides = level.tides || [], switches = level.gravSwitches || [], medusas = level.medusas || [];
  const finiteRect = (r) => r && [r.x, r.y, r.w, r.h].every(Number.isFinite) && r.w > 0 && r.h > 0;
  for (const z of zones) if (!finiteRect(z)) problems.push(`zona de gravidade em x=${z && z.x} com geometria inválida`);
  for (const t of tides) if (!t || ![t.x, t.w, t.baseY, t.lowY, t.highY].every(Number.isFinite) || t.w <= 0) problems.push(`maré em x=${t && t.x} com geometria inválida`);
  for (const sw of switches) if (!sw || !Number.isFinite(sw.x) || !Number.isFinite(sw.y)) problems.push("cristal de gravidade com geometria inválida");
  for (const m of medusas) if (!m || ![m.x, m.y, m.amp, m.period].every(Number.isFinite)) problems.push(`medusa em x=${m && m.x} com geometria inválida`);
  const okZones = zones.filter(finiteRect), okTides = tides.filter((t) => t && [t.x, t.w, t.baseY, t.lowY, t.highY].every(Number.isFinite) && t.w > 0);
  const { mask0, all: masks } = moonMasks(level);
  const invertible = (z) => masks.some((m) => { const base = z.sign === 1 || z.sign === -1 ? z.sign : -1; return (moonZoneSwitched(level, z, m) ? -base : base) === -1; });
  const invZones = okZones.filter(invertible);
  // Proibições: água, medusas e rampas/loops fora das zonas invertidas.
  for (const z of level.nados || []) for (const gz of invZones) {
    if (finiteRect(z) && moonRectsHit(z, gz)) problems.push(`nado em x=${z.x} intersecta zona invertida em x=${gz.x}`);
  }
  for (const t of okTides) for (const gz of invZones) {
    if (moonRectsHit({ x: t.x, y: t.highY, w: t.w, h: t.baseY - t.highY }, gz)) problems.push(`maré em x=${t.x} intersecta zona invertida em x=${gz.x}`);
  }
  for (const m of medusas) {
    if (!m || ![m.x, m.y, m.amp, m.period].every(Number.isFinite)) continue;
    const rect = { x: m.x - MOON.MEDUSA_STOMP_MARGIN, y: m.y - m.amp, w: (m.alcance || 0) + (m.w || MOON.MEDUSA_W) + 2 * MOON.MEDUSA_STOMP_MARGIN, h: 2 * m.amp + (m.h || MOON.MEDUSA_H) };
    for (const gz of invZones) if (moonRectsHit(rect, gz)) problems.push(`medusa em x=${m.x} dentro de zona invertida em x=${gz.x}`);
  }
  for (const r of level.rampas || []) {
    const rect = { x: Math.min(r.x1, r.x2), y: Math.min(r.y1, r.y2), w: Math.abs(r.x2 - r.x1), h: Math.abs(r.y2 - r.y1) };
    for (const gz of invZones) if (moonRectsHit(rect, gz)) problems.push(`rampa em x=${r.x1} dentro de zona invertida em x=${gz.x}`);
  }
  for (const lp of level.loops || []) {
    const rect = { x: lp.cx - lp.r, y: lp.cy - lp.r, w: 2 * lp.r, h: 2 * lp.r };
    for (const gz of invZones) if (moonRectsHit(rect, gz)) problems.push(`loop em x=${lp.cx} dentro de zona invertida em x=${gz.x}`);
  }
  const g = moonGraph(level);
  const segs = g.segs;
  // Zonas invertidas: transições, tetos andáveis, ensino e checkpoints.
  const transitionPlat = (bx) => plats.find((p) => p.x < bx && p.x + p.w > bx && p.w >= MOON.TRANSITION_MIN && bx - p.x >= 36 && p.x + p.w - bx >= 36);
  for (const z of invZones) {
    for (const bx of [z.x, z.x + z.w]) {
      if (bx <= 0 || bx >= level.largura) continue;
      const tp = transitionPlat(bx);
      if (!tp) { problems.push(`zona invertida em x=${z.x} sem plataforma de transição >= ${MOON.TRANSITION_MIN}px no extremo x=${bx}`); continue; }
      const linked = masks.some((m) => segs.some((a) => a.plat === tp && a.side > 0 && moonSegValid(level, a, m, g.startPh) &&
        segs.some((b) => b.side < 0 && b.x < z.x + z.w && b.x + b.w > z.x && moonSegValid(level, b, m, g.startPh) && (moonTransitionEdge(a, b) || moonTransitionEdge(b, a)))));
      if (!linked) problems.push(`transição em x=${bx} sem ligação ao teto da zona invertida em x=${z.x}`);
      for (let cx = Math.max(z.x, tp.x) + 10; cx < Math.min(z.x + z.w, tp.x + tp.w); cx += 20) {
        const ceil = segs.some((s) => s.side < 0 && s.y < 280 && cx >= s.x && cx <= s.x + s.w);
        if (!ceil) { problems.push(`coluna de queda invertida sem teto em x=${cx} (zona em x=${z.x})`); break; }
      }
    }
    const ceils = segs.filter((s) => s.side < 0 && s.y < 280 && s.x < z.x + z.w && s.x + s.w > z.x).sort((a, b) => a.x - b.x);
    for (const s of ceils) {
      if (s.plat.y < 0 || s.y < MOON.CEIL_MIN_Y || s.y > MOON.CEIL_MAX_Y) {
        problems.push(`teto andável em x=${s.x} fora da faixa visível (face inferior y=${s.y}, faixa ${MOON.CEIL_MIN_Y}–${MOON.CEIL_MAX_Y})`);
      }
    }
    for (let i = 0; i < ceils.length - 1; i++) {
      const a = ceils[i], b = ceils[i + 1];
      if (b.x - (a.x + a.w) > 0 && !reachGravDir(a.rect, b.rect, undefined, -1) && !reachGravDir(b.rect, a.rect, undefined, -1)) {
        problems.push(`vão no teto entre x=${a.x + a.w} e x=${b.x} maior que o alcance invertido (zona em x=${z.x})`);
      }
    }
    if (ceils.length) {
      const last = ceils[ceils.length - 1];
      if (last.x + last.w < z.x + z.w) {
        const exit = segs.some((s) => s.side > 0 && s.x + s.w > z.x + z.w && moonTransitionEdge(last, s));
        if (!exit) problems.push(`teto da zona em x=${z.x} termina em x=${last.x + last.w} sem saída (vão no teto)`);
      }
      const first = ceils[0];
      if (first.x > z.x) {
        const entry = segs.some((s) => s.side > 0 && s.x < z.x && moonTransitionEdge(s, first));
        if (!entry) problems.push(`teto da zona em x=${z.x} começa em x=${first.x} sem entrada (vão no teto)`);
      }
    } else problems.push(`zona invertida em x=${z.x} sem teto andável`);
  }
  if (invZones.length) {
    const firstX = Math.min(...invZones.map((z) => z.x));
    const teach = (level.placas || []).map((p) => p.x).concat((level.dicas || []).map((d) => d.x));
    if (!teach.some((x) => x <= firstX + 20 && firstX - x < 460)) problems.push(`primeira zona invertida em x=${firstX} sem placa de ensino a <460px`);
  }
  for (const cp of level.checkpoints || []) {
    const top = segs.some((s) => s.side > 0 && cp.x >= s.x && cp.x <= s.x + s.w && Math.abs(s.y - cp.y) <= 26);
    if (!top) problems.push(`checkpoint em x=${cp.x} sem apoio`);
    for (const z of invZones) {
      if (Math.abs(cp.x - z.x) < 30 || Math.abs(cp.x - (z.x + z.w)) < 30) problems.push(`checkpoint em x=${cp.x} em faixa de aterragem invertida (zona em x=${z.x})`);
      if (cp.x >= z.x - 60 && cp.x <= z.x + z.w + 60) {
        const ceil = segs.some((s) => s.side < 0 && cp.x >= s.x && cp.x <= s.x + s.w && s.y >= MOON.CEIL_MIN_Y && s.y <= MOON.CEIL_MAX_Y);
        if (!ceil) problems.push(`checkpoint em x=${cp.x} junto a zona invertida sem apoio no teto (dois sinais)`);
      }
    }
  }
  // Marés: ciclo, subida vencível, fundo, refúgios e respawn seco.
  const phLow = okTides.map(() => 0), phHigh = okTides.map(() => 2);
  const frozenLow = okTides.length ? g.frozenReachable(phLow) : new Set();
  const frozenHigh = okTides.length ? g.frozenReachable(phHigh) : new Set();
  const segInFrozen = (set, si) => [...set].some((k) => { const p = g.parseKey(k); return !p.swim && p.idx === si; });
  for (const t of okTides) {
    if (!(t.highY < t.lowY)) problems.push(`maré em x=${t.x} com highY >= lowY`);
    if (t.lowY > t.baseY) problems.push(`maré em x=${t.x} com superfície de baixa abaixo do fundo`);
    if (t.baseY - t.highY < MOON.TIDE_MIN_DEPTH) problems.push(`maré em x=${t.x} rasa demais em maré alta (${t.baseY - t.highY}px)`);
    if (tideRiseSpeed(t) > MOON.TIDE_RISE_MAX + 1e-9) problems.push(`subida da maré em x=${t.x} rápida demais (${tideRiseSpeed(t).toFixed(1)}px/s > ${MOON.TIDE_RISE_MAX})`);
    for (const tt of [0, 1.7, 5.5, 9.2, 12.8]) {
      if (Math.abs(tideSurfaceAt(t, tt) - tideSurfaceAt(t, tt + tidePeriodOf(t))) > 1e-9) { problems.push(`maré em x=${t.x} com ciclo que não fecha`); break; }
    }
    for (let cx = t.x + 10; cx < t.x + t.w; cx += 40) {
      if (!plats.some((p) => cx >= p.x && cx <= p.x + p.w && Math.abs(p.y - t.baseY) <= 24)) { problems.push(`maré em x=${t.x} sem fundo em x=${cx}`); break; }
    }
    const refuges = plats.filter((p) => p.y <= t.highY && p.w >= 60 && p.x < t.x + t.w + 200 && p.x + p.w > t.x - 200);
    if (!refuges.length) problems.push(`maré em x=${t.x} sem refúgio seco em maré alta`);
    const depthLow = t.baseY - t.lowY;
    const tReact = depthLow >= MOON.TIDE_DANGER_DEPTH ? tideDurations(t).rise : (MOON.TIDE_DANGER_DEPTH - depthLow) / tideRiseSpeed(t);
    if (tReact < 1.0) problems.push(`maré em x=${t.x} com tempo de reação curto demais (${tReact.toFixed(2)}s)`);
    const maxDist = PHYS.SPEED * SWIM.SPEED_MULT * tReact;
    if (refuges.length) {
      for (let cx = t.x + 10; cx < t.x + t.w; cx += 40) {
        const d = Math.min(...refuges.map((p) => Math.max(0, Math.max(p.x - cx, cx - (p.x + p.w)))));
        if (d > maxDist) { problems.push(`maré em x=${t.x}: coluna x=${cx} sem refúgio alcançável dentro do tempo de reação (${d.toFixed(0)}px > ${maxDist.toFixed(0)}px)`); break; }
      }
      for (const ri of level.rota || []) {
        const p = (level.plataformas || [])[ri];
        if (!p || !(p.x < t.x + t.w && p.x + p.w > t.x) || p.y <= t.highY) continue;
        const d = Math.min(...refuges.map((r) => moonIntervalGap(p, r)));
        if (d > maxDist) problems.push(`segmento da rota em x=${p.x} sem refúgio de maré alcançável`);
      }
    }
    const exitOk = segs.some((s) => s.side > 0 && s.y >= t.highY - swimLeapHeight() + 12 && s.y <= t.highY + MOON.WADE_MAX && moonIntervalGap(s, t) <= MOON.SWIM_EXIT_GAP);
    if (!exitOk) problems.push(`maré em x=${t.x} sem saída a nado em maré alta`);
    const entryOk = segs.some((s) => s.side > 0 && s.y <= t.baseY + 40 && moonIntervalGap(s, t) <= 160);
    if (!entryOk) problems.push(`maré em x=${t.x} sem entrada da rota`);
    const spawns = [{ x: level.inicio.x, y: level.inicio.y + PHYS.PLAYER_H }].concat(level.checkpoints || []);
    for (const sp of spawns) {
      if (sp.x >= t.x && sp.x <= t.x + t.w && sp.y > t.highY) problems.push(`respawn em x=${sp.x} submerso em maré alta (maré em x=${t.x})`);
    }
  }
  if (okTides.length) {
    if (g.flagSeg == null || !segInFrozen(frozenLow, g.flagSeg)) problems.push("bandeira inalcançável em maré baixa (grafo congelado)");
    if (g.flagSeg == null || !segInFrozen(frozenHigh, g.flagSeg)) problems.push("bandeira inalcançável em maré alta (grafo congelado)");
    for (const cp of level.checkpoints || []) {
      const si = g.supportSeg(cp.x, cp.y);
      if (si == null) continue;
      if (!segInFrozen(frozenLow, si)) problems.push(`checkpoint em x=${cp.x} inalcançável em maré baixa`);
      if (!segInFrozen(frozenHigh, si)) problems.push(`checkpoint em x=${cp.x} inalcançável em maré alta`);
    }
  }
  // Cristais: alcançáveis nos dois sinais e no estado que criam, com apoio.
  switches.forEach((sw, i) => {
    if (!Number.isFinite(sw.x) || !Number.isFinite(sw.y)) return;
    if (!okZones.some((z) => moonSwitchMatches(sw, z))) problems.push(`cristal em x=${sw.x} sem zona de gravidade correspondente`);
    const toggleNodes = (mask) => [...g.visited].filter((k) => { const p = g.parseKey(k); return !p.swim && p.mask === mask && moonToggleCapable(segs[p.idx], sw); });
    if (!toggleNodes(mask0).length) problems.push(`cristal em x=${sw.x} inalcançável`);
    if (!toggleNodes(mask0 ^ (1 << i)).length) problems.push(`cristal em x=${sw.x} sem retorno no estado que cria (soft-lock)`);
    const anySide = (side) => [...g.visited].some((k) => { const p = g.parseKey(k); return !p.swim && segs[p.idx].side === side && moonToggleCapable(segs[p.idx], sw); });
    if (!anySide(1)) problems.push(`cristal em x=${sw.x} inalcançável com gravidade normal`);
    if (!anySide(-1)) problems.push(`cristal em x=${sw.x} inalcançável com gravidade invertida`);
    const unsafe = [...g.visited].some((k) => {
      const p = g.parseKey(k);
      return !p.swim && moonToggleCapable(segs[p.idx], sw) && !moonToggleLanding(level, segs, sw, p.mask ^ (1 << i), p.ph, segs[p.idx]);
    });
    if (unsafe) problems.push(`cristal em x=${sw.x} sem apoio seguro após alternar`);
  });
  // Medusas: senoide sã, topo pisável todo o ciclo e refúgio por baixo.
  for (const m of medusas) {
    if (!m || ![m.x, m.y, m.amp, m.period].every(Number.isFinite)) continue;
    const w = m.w || MOON.MEDUSA_W, h = m.h || MOON.MEDUSA_H, alc = m.alcance || 0;
    if (m.amp < 0 || m.amp > MOON.MEDUSA_MAX_AMP) problems.push(`medusa em x=${m.x} com amplitude inválida (${m.amp}px)`);
    if (m.period < MOON.MEDUSA_MIN_PERIOD || m.period > MOON.MEDUSA_MAX_PERIOD) problems.push(`medusa em x=${m.x} com período inválido (${m.period}s)`);
    if (medusaVMax(m) > MOON.MEDUSA_MAX_VSPEED) problems.push(`medusa em x=${m.x} rápida demais na vertical (${medusaVMax(m).toFixed(0)}px/s)`);
    if (m.period / 4 < 0.7) problems.push(`medusa em x=${m.x} com reação curta demais (quarto de ciclo ${(m.period / 4).toFixed(2)}s < 0,7s)`);
    const cover = plats.filter((p) => p.x <= m.x - MOON.MEDUSA_STOMP_MARGIN && p.x + p.w >= m.x + alc + w + MOON.MEDUSA_STOMP_MARGIN && p.y > m.y + m.amp + h)
      .sort((a, b) => a.y - b.y)[0];
    if (!cover) { problems.push(`medusa em x=${m.x} sem plataforma por baixo da patrulha (margem ±${MOON.MEDUSA_STOMP_MARGIN}px)`); continue; }
    if (!(cover.y - maxJumpHeight() < m.y - m.amp - 2)) problems.push(`topo da medusa em x=${m.x} inalcançável no topo do ciclo`);
    if (m.y + m.amp + h > cover.y - 6) problems.push(`medusa em x=${m.x} toca a plataforma no fundo do ciclo`);
    for (const t of okTides) {
      if (m.x < t.x + t.w && m.x + alc + w > t.x && cover.y > t.highY) problems.push(`medusa em x=${m.x} sem refúgio seco em maré alta`);
    }
  }
  // Grafo de estados: rota até à bandeira e ausência de armadilhas.
  if (g.startSeg == null) problems.push("início sem superfície de apoio no grafo lunar");
  if (g.flagSeg == null) problems.push("bandeira sem superfície de apoio no grafo lunar");
  if (g.startSeg != null && !g.flagReached) problems.push("grafo lunar: bandeira inalcançável a partir do início");
  g.traps.slice(0, 3).forEach((k) => {
    const p = g.parseKey(k);
    const phName = p.ph.length ? p.ph.map((i) => TIDE_PHASES[i]).join("/") : "sem maré";
    if (p.swim) problems.push(`grafo lunar: armadilha de estado a nadar na maré em x=${g.tides[p.idx].x} (máscara ${p.mask}, maré ${phName}) sem caminho para a bandeira nem respawn`);
    else problems.push(`grafo lunar: armadilha de estado em x=${segs[p.idx].x} (${segs[p.idx].side > 0 ? "chão" : "teto"}, máscara ${p.mask}, maré ${phName}) sem caminho para a bandeira nem respawn`);
  });
  if (g.traps.length > 3) problems.push(`grafo lunar: ${g.traps.length} nós em armadilha de estado no total`);
  return problems;
}

// ---------------- Fase 8: carris, grafo de estados e Colosso ----------------
// Entrada no carril: saltar da plataforma p e o centro entrar na faixa de
// atração de um ponto amostrado do segmento. Saída: largar do carril (fim ou
// a meio) e aterrar em p por queda (deriva conservadora + impulso do carril)
// ou por salto a partir da linha do carril.
function railSamples(r) {
  const len = railLen(r), out = [];
  for (let i = 0; i <= 8; i++) out.push(railPointAt(r, (len * i) / 8));
  return out;
}
function railEntryOk(p, r) {
  for (const pt of railSamples(r)) {
    const rise = p.y - pt.y; // altura a ganhar até à linha do carril
    if (rise > maxJumpHeight() + FORGE.RAIL_CAPTURE + PHYS.PLAYER_H / 2) continue;
    const gap = Math.max(0, Math.max(p.x - pt.x, pt.x - (p.x + p.w)));
    const range = jumpRange(Math.max(0, Math.min(maxJumpHeight(), rise - FORGE.RAIL_CAPTURE - PHYS.PLAYER_H / 2)));
    if (gap <= range + FORGE.RAIL_CAPTURE) return true;
  }
  return false;
}
function railExitOk(r, p) {
  for (const pt of railSamples(r)) {
    const gap = Math.max(0, Math.max(p.x - pt.x, pt.x - (p.x + p.w)));
    const dy = p.y - pt.y;
    if (dy >= -30 && gap <= moonFallDrift(Math.max(0, dy)) + 20) return true; // largar e cair
    if (reachRiseGap(pt.y - p.y, gap, undefined)) return true; // saltar do carril
  }
  return false;
}
function railBridge(level, a, b) { // a rota liga a->b por um carril (ou cadeia)?
  const rails = level.railes || [];
  if (!rails.length) return false;
  const seen = new Set();
  const queue = rails.filter((r) => railEntryOk(a, r));
  queue.forEach((r) => seen.add(r));
  while (queue.length) {
    const r = queue.shift();
    if (railExitOk(r, b)) return true;
    for (const r2 of rails) {
      if (!seen.has(r2) && railEntryOk({ x: r.x2 - 1, y: r.y2, w: 2 }, r2)) { seen.add(r2); queue.push(r2); }
    }
  }
  return false;
}
// Grafo de estados da forja: nós (segmento × balde de placas) + nós de
// carril. Arestas: andar/saltar/cair no mesmo balde, esperar (balde+1 se o
// segmento continuar válido), embarcar/desembarcar de carris. A reversa a
// partir da bandeira/respawns prova que nenhum nó alcançável é armadilha.
const FORGE_WALKABLE = { solid: 1, movel: 1, gelo: 1, rachado: 1, vinha: 1, crosta: 1, calor: 1, nuvem: 1, cristal: 1, vinhaG: 1, estacao: 1, concha: 1, tapete: 1, forja: 1, prensa: 1 };
function forgeSegments(level) {
  const segs = [];
  (level.plataformas || []).forEach((p, pi) => {
    if (!FORGE_WALKABLE[p.type] || ![p.x, p.y, p.w, p.h].every(Number.isFinite)) return;
    const rects = gravRects(p);
    const extremes = rects.length > 1 ? [rects[0], rects[rects.length - 1]] : rects;
    for (const r of extremes) {
      if (r.w < 24) continue;
      segs.push({ plat: p, pi, side: 1, x: r.x, w: r.w, y: r.y, rect: r });
    }
  });
  return segs;
}
function forgeSegValid(seg, bucket) {
  return !(seg.plat.type === "forja" && plateHotInBucket(seg.plat, bucket));
}
function forgeFallEdge(level, a, b) {
  const dy = b.y - a.y;
  if (dy <= 4 || moonIntervalGap(a, b) > moonFallDrift(dy)) return false;
  const [c0, c1] = moonGapCols(a, b);
  for (const p of level.plataformas || []) {
    if (p === a.plat || p === b.plat || !FORGE_WALKABLE[p.type]) continue;
    if (p.x >= c1 || p.x + p.w <= c0) continue;
    if (p.y > a.y + 2 && p.y < b.y - 2) return false;
  }
  return true;
}
const forgeGraphCache = new WeakMap();
function forgeGraph(level) {
  if (forgeGraphCache.has(level)) return forgeGraphCache.get(level);
  const segs = forgeSegments(level);
  const rails = (level.railes || []).filter((r) => r && [r.x1, r.y1, r.x2, r.y2].every(Number.isFinite));
  const segKey = (si, b) => "s" + si + "|" + b;
  const railKey = (ri, b) => "r" + ri + "|" + b;
  const parseKey = (key) => { const [id, b] = key.split("|"); return { rail: id[0] === "r", idx: Number(id.slice(1)), bucket: Number(b) }; };
  function neighbors(key) {
    const { rail, idx, bucket } = parseKey(key);
    const out = [];
    const nb = (bucket + 1) % 4;
    if (!rail) {
      const seg = segs[idx];
      for (let j = 0; j < segs.length; j++) {
        if (j === idx || !forgeSegValid(segs[j], bucket)) continue;
        const o = segs[j];
        if (o.plat === seg.plat) out.push(segKey(j, bucket)); // andar / transporte do vaivém
        else if ((reachGravDir(seg.rect, o.rect, undefined, 1) && !moonJumpBlocked(level, seg, o)) || forgeFallEdge(level, seg, o)) out.push(segKey(j, bucket));
      }
      rails.forEach((r, ri) => { if (railEntryOk(seg.rect, r)) out.push(railKey(ri, bucket)); });
      // esperar o ciclo das placas — nunca numa crosta temporária (afunda em 1,2s < balde)
      if (!(seg.plat.type === "crosta" && seg.plat.temp) && forgeSegValid(seg, nb)) out.push(segKey(idx, nb));
    } else {
      const r = rails[idx];
      for (let j = 0; j < segs.length; j++) {
        if (forgeSegValid(segs[j], bucket) && railExitOk(r, segs[j].rect)) out.push(segKey(j, bucket));
      }
      rails.forEach((r2, ri) => { if (ri !== idx && railEntryOk({ x: r.x2 - 1, y: r.y2, w: 2 }, r2)) out.push(railKey(ri, bucket)); });
      out.push(railKey(idx, nb)); // o carril espera consigo
    }
    return out;
  }
  const supportSeg = (px, py) => {
    let best = null;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (px < s.x || px > s.x + s.w || Math.abs(s.y - py) > 26) continue;
      if (!best || Math.abs(s.y - py) < Math.abs(segs[best].y - py)) best = i;
    }
    return best;
  };
  const startSeg = supportSeg(level.inicio.x + PHYS.PLAYER_W / 2, level.inicio.y + PHYS.PLAYER_H);
  const flagSeg = supportSeg(level.bandeira.x, level.bandeira.y);
  const respawnSegs = new Set();
  if (startSeg != null) respawnSegs.add(startSeg);
  for (const cp of level.checkpoints || []) { const s = supportSeg(cp.x, cp.y); if (s != null) respawnSegs.add(s); }
  const adjacency = new Map(), visited = new Set();
  let startKey = null;
  if (startSeg != null && forgeSegValid(segs[startSeg], 0)) {
    startKey = segKey(startSeg, 0);
    const queue = [startKey]; visited.add(startKey);
    while (queue.length) {
      const k = queue.shift();
      const ns = neighbors(k);
      adjacency.set(k, ns);
      for (const n of ns) if (!visited.has(n)) { visited.add(n); queue.push(n); }
    }
  }
  const safe = new Set();
  if (visited.size) {
    const rev = new Map();
    for (const [k, ns] of adjacency) for (const n of ns) { if (!rev.has(n)) rev.set(n, []); rev.get(n).push(k); }
    const queue = [];
    for (const k of visited) {
      const p = parseKey(k);
      if (!p.rail && (p.idx === flagSeg || respawnSegs.has(p.idx))) { safe.add(k); queue.push(k); }
    }
    while (queue.length) {
      const k = queue.shift();
      for (const prev of rev.get(k) || []) if (!safe.has(prev)) { safe.add(prev); queue.push(prev); }
    }
  }
  const traps = [...visited].filter((k) => !safe.has(k));
  const flagReached = flagSeg != null && [...visited].some((k) => { const p = parseKey(k); return !p.rail && p.idx === flagSeg; });
  const graph = { segs, rails, startSeg, flagSeg, respawnSegs, visited, adjacency, safe, traps, flagReached, supportSeg, parseKey };
  forgeGraphCache.set(level, graph);
  return graph;
}
function validateForge(level) {
  const problems = [];
  if (!level || !level.forge) return problems;
  const g = forgeGraph(level);
  if (g.startSeg == null) problems.push("início sem superfície de apoio no grafo da forja");
  if (g.flagSeg == null) problems.push("bandeira sem superfície de apoio no grafo da forja");
  if (g.startSeg != null && !g.flagReached) problems.push("grafo da forja: bandeira inalcançável a partir do início");
  for (const cp of level.checkpoints || []) {
    const si = g.supportSeg(cp.x, cp.y);
    if (si == null) { problems.push(`checkpoint em x=${cp.x} sem apoio no grafo da forja`); continue; }
    const reached = [...g.visited].some((k) => { const p = g.parseKey(k); return !p.rail && p.idx === si; });
    if (!reached) problems.push(`checkpoint em x=${cp.x} inalcançável no grafo da forja`);
  }
  // crosta temporária encostada a placas precisa de chão seguro alcançável
  // (recuo): ela afunda em 1,2s e não permite esperar o ciclo das placas
  for (let i = 0; i < g.segs.length; i++) {
    const seg = g.segs[i];
    if (!(seg.plat.type === "crosta" && seg.plat.temp)) continue;
    let retreat = false, plateNear = false;
    for (let j = 0; j < g.segs.length; j++) {
      if (j === i || g.segs[j].plat === seg.plat) continue;
      const o = g.segs[j];
      const adj = (reachGravDir(seg.rect, o.rect, undefined, 1) && !moonJumpBlocked(level, seg, o)) || forgeFallEdge(level, seg, o) ||
        (reachGravDir(o.rect, seg.rect, undefined, 1) && !moonJumpBlocked(level, o, seg)) || forgeFallEdge(level, o, seg);
      if (!adj) continue;
      if (o.plat.type === "forja") plateNear = true; else retreat = true;
    }
    if (plateNear && !retreat) problems.push(`crosta temporária em x=${seg.x} entre placas sem chão seguro de recuo (afunda em 1,2s e não espera o ciclo)`);
  }
  g.traps.slice(0, 3).forEach((k) => {
    const p = g.parseKey(k);
    if (p.rail) problems.push(`grafo da forja: armadilha de estado no carril em x=${g.rails[p.idx].x1} (balde ${p.bucket}) sem caminho para a bandeira nem respawn`);
    else problems.push(`grafo da forja: armadilha de estado em x=${g.segs[p.idx].x} (balde ${p.bucket}) sem caminho para a bandeira nem respawn`);
  });
  if (g.traps.length > 3) problems.push(`grafo da forja: ${g.traps.length} nós em armadilha de estado no total`);
  return problems;
}
// Validação do Colosso de Ferro: bigorna e foles alcançáveis, núcleo pisável
// da bigorna, punhos/faíscas com vão seguro sobre os refúgios, janela justa,
// uma só aceleração e pacote garantido por ciclo.
function validateColossus(level) {
  const problems = [];
  const plats = level.plataformas || [];
  const floor = plats.find((pl) => pl.y === COLOSSUS.FLOOR_Y && 480 >= pl.x && 480 <= pl.x + pl.w);
  if (!floor) { problems.push("arena do colosso sem chão central"); return problems; }
  const anvil = plats.find((pl) => pl.y === COLOSSUS.ANVIL.y && pl.x <= COLOSSUS.ANVIL.x + 10 && pl.x + pl.w >= COLOSSUS.ANVIL.x + COLOSSUS.ANVIL.w - 10);
  if (!anvil) problems.push("arena do colosso sem bigorna central");
  const shelves = plats.filter((pl) => pl.y > 300 && pl.y < COLOSSUS.FLOOR_Y && pl.w >= 100 && (pl.x + pl.w <= 300 || pl.x >= 660));
  if (shelves.length < 2) problems.push("arena do colosso sem as 2 prateleiras dos foles");
  const refugeSpans = shelves.map((pl) => [pl.x, pl.x + pl.w]);
  if (anvil) refugeSpans.push([anvil.x, anvil.x + anvil.w]);
  // núcleo pisável a partir da bigorna, com margem >= 8px
  if (anvil && maxJumpHeight() - (anvil.y - COLOSSUS.CORE_Y) < 8) {
    problems.push(`núcleo do colosso inalcançável da bigorna (margem ${(maxJumpHeight() - (anvil.y - COLOSSUS.CORE_Y)).toFixed(0)}px < 8)`);
  }
  if (COLOSSUS.STOMP_MARGIN < 8) problems.push("margem de pisada do colosso pequena demais");
  if (!((COLOSSUS.BOUNCE * COLOSSUS.BOUNCE) / (2 * PHYS.GRAV) > 50)) problems.push("bounce da pisada no colosso fraco demais");
  // janelas e telegrafias de justiça
  if (COLOSSUS.OPEN_TIME < 3.4) problems.push(`janela do núcleo do colosso curta demais (${COLOSSUS.OPEN_TIME}s)`);
  if (COLOSSUS.FIST_WARN < 0.9) problems.push(`punho do colosso com telegrafia curta demais (${COLOSSUS.FIST_WARN}s)`);
  if (COLOSSUS.SPARK_WARN < 0.9) problems.push(`faíscas do colosso com telegrafia curta demais (${COLOSSUS.SPARK_WARN}s)`);
  if (COLOSSUS.INVULN_AFTER < 1.0) problems.push("invulnerabilidade pós-pisada do colosso curta demais");
  if (COLOSSUS.HP !== 6) problems.push(`colosso com HP != 6 (${COLOSSUS.HP})`);
  if (!(COLOSSUS.IDLE.length === 2)) problems.push("colosso com mais de uma aceleração");
  if (!(colossusPhase(6) === 0 && colossusPhase(5) === 0 && colossusPhase(4) === 1 && colossusPhase(3) === 1 && colossusPhase(2) === 1 && colossusPhase(1) === 1)) problems.push("aceleração única do colosso à 2ª pisada");
  // foles: sobre as prateleiras, alcançáveis e bombeáveis dentro da janela
  for (const b of COLOSSUS.BELLOWS) {
    const shelf = shelves.find((pl) => b.x >= pl.x && b.x <= pl.x + pl.w && Math.abs(pl.y - b.y) <= 4);
    if (!shelf) { problems.push(`fole em x=${b.x} sem prateleira por baixo`); continue; }
    if (!bestReach(floor, shelf) && !plats.some((pl) => pl.y === COLOSSUS.FLOOR_Y && bestReach(pl, shelf))) problems.push(`prateleira do fole em x=${b.x} inalcançável do chão`);
    if (COLOSSUS.BELLOWS_H > maxJumpHeight()) problems.push(`fole em x=${b.x} alto demais para pisar`);
  }
  const bellowsDist = Math.abs(COLOSSUS.BELLOWS[1].x - COLOSSUS.BELLOWS[0].x);
  if (bellowsDist / PHYS.SPEED + 1.5 >= COLOSSUS.BELLOWS_TIME) problems.push(`janela dos foles curta demais para a travessia (${COLOSSUS.BELLOWS_TIME}s)`);
  // punhos: o retângulo de impacto nunca cobre um refúgio (vão seguro)
  for (let tx = 0; tx <= level.largura; tx += 20) {
    const t = colossusFistTargetX(tx);
    const r0 = t - COLOSSUS.FIST_W / 2, r1 = t + COLOSSUS.FIST_W / 2;
    if (refugeSpans.some(([a, b]) => r0 < b && r1 > a)) { problems.push(`punho do colosso pode cobrir um refúgio (alvo ${tx})`); break; }
  }
  const fistEscape = (COLOSSUS.FIST_W / 2 + PHYS.PLAYER_W) / PHYS.SPEED;
  if (COLOSSUS.FIST_WARN + COLOSSUS.FIST_DOWN < COLOSSUS.MIN_REACTION + fistEscape) problems.push("punho do colosso sem janela de reação+fuga");
  // faíscas: queda com reação+fuga e colunas fora dos refúgios
  const sparkEscape = (COLOSSUS.SPARK_R + PHYS.PLAYER_W) / PHYS.SPEED;
  if (COLOSSUS.SPARK_WARN + colossusSparkFallTime() < COLOSSUS.MIN_REACTION + sparkEscape) problems.push("faísca do colosso sem janela de reação+fuga");
  for (let tx = 0; tx <= level.largura; tx += 20) {
    const x = colossusSparkTargetX(tx);
    if (COLOSSUS.REFUGE_ZONES.some(([a, b]) => x + COLOSSUS.SPARK_R > a && x - COLOSSUS.SPARK_R < b)) { problems.push(`faísca do colosso pode cair num refúgio (alvo ${tx})`); break; }
  }
  // pacote de Luar garantido por ciclo sobre o chão
  for (const px of COLOSSUS.CYCLE_PACK_X) {
    if (!plats.some((pl) => pl.y === COLOSSUS.FLOOR_Y && px >= pl.x && px <= pl.x + pl.w)) problems.push(`pacote de ciclo do colosso em x=${px} fora do chão`);
  }
  if (!(level.pacotes || []).some((pk) => pk.give === "luar")) problems.push("arena do colosso sem pacote de Luar");
  // anéis com respawn: >= 6, com >= 2 junto ao núcleo e >= 2 junto aos foles
  const respawnRings = (level.aneis || []).filter((r) => r.respawn > 0);
  if (respawnRings.length < 6) problems.push(`arena do colosso com poucos anéis com respawn (${respawnRings.length})`);
  const nearCore = respawnRings.filter((r) => Math.abs(r.x - 480) <= 120 && Math.abs(r.y - (COLOSSUS.ANVIL.y - 38)) <= 80).length;
  if (nearCore < 2) problems.push("anéis com respawn junto ao núcleo insuficientes");
  const nearBellows = respawnRings.filter((r) => COLOSSUS.BELLOWS.some((b) => Math.abs(r.x - b.x) <= 110 && Math.abs(r.y - (b.y - 38)) <= 80)).length;
  if (nearBellows < 2) problems.push("anéis com respawn junto aos foles insuficientes");
  // checkpoint seguro: fora das zonas de punho
  const cpOk = (level.checkpoints || []).some((c) => {
    const t = colossusFistTargetX(c.x);
    return Math.abs(c.x - t) > COLOSSUS.FIST_W / 2 + 20 && plats.some((pl) => c.x >= pl.x && c.x <= pl.x + pl.w && Math.abs(pl.y - c.y) <= 26);
  });
  if (!cpOk) problems.push("arena do colosso sem checkpoint seguro fora das zonas de punho");
  const teach = (level.placas || []).some((s) => Math.abs(s.x - 480) <= 460);
  if (!teach) problems.push("arena do colosso sem placa de ensino");
  return problems;
}

// ---------------- Fase 9: grafo de estados do Véu + Reflexo ----------------
// Nós (segmento × bits de prismas × Estrela Guia × lado do espelho). Arestas:
// andar/saltar/cair (espelho só sólido com a carta ou no lado «real»), pares
// de portais, alternar prisma (jogador junto ao prisma ou clone alcançável
// na cadeia-espelho do estado), ganhar a Estrela Guia junto a um pacote,
// expirar a carta (cair para o chão seguro por baixo) e a troca de lado do
// chefe (cai para o chão seguro). Portas de cristal fechadas bloqueiam as
// arestas que as cruzam sem as saltar. A reversa a partir da bandeira e dos
// respawns prova que nenhum nó alcançável é armadilha: nenhum portal, clone
// ou prisma prende o jogador (soft-lock).
const VEIL_WALKABLE = { solid: 1, movel: 1, gelo: 1, rachado: 1, vinha: 1, crosta: 1, calor: 1, nuvem: 1, cristal: 1, vinhaG: 1, estacao: 1, concha: 1, espelho: 1, areia: 1, duna: 1 };
function veilSegments(level) {
  // segmentos cortados nas fronteiras das portas e das zonas-espelho: uma
  // porta fechada parte o chão em duas regiões e o grafo tem de o ver.
  const cuts = new Set();
  for (const d of level.plataformas || []) if (d.type === "porta") { cuts.add(d.x); cuts.add(d.x + d.w); }
  for (const z of level.zonasEspelho || []) { cuts.add(z.x); cuts.add(z.x + z.w); }
  const segs = [];
  (level.plataformas || []).forEach((p, pi) => {
    if (!VEIL_WALKABLE[p.type] || ![p.x, p.y, p.w, p.h].every(Number.isFinite)) return;
    const rects = gravRects(p);
    const extremes = rects.length > 1 ? [rects[0], rects[rects.length - 1]] : rects;
    for (const r of extremes) {
      const xs = [r.x, r.x + r.w];
      cuts.forEach((c) => { if (c > r.x && c < r.x + r.w) xs.push(c); });
      xs.sort((a, b) => a - b);
      for (let i = 0; i < xs.length - 1; i++) {
        const x0 = xs[i], x1 = xs[i + 1];
        if (x1 - x0 < 24) continue;
        segs.push({ plat: p, pi, side: 1, x: x0, w: x1 - x0, y: r.y, rect: { x: x0, y: r.y, w: x1 - x0, h: r.h } });
      }
    }
  });
  return segs;
}
function veilPrismGroups(level) { // grupos que os prismas alternam (bits do grafo)
  return [...new Set((level.prismas || []).map((pr) => pr.group))];
}
function veilGroupsAt(level, bits) { // estado dos grupos: todos falsos, bits dos prismas por cima
  const groups = {};
  for (const pl of level.plataformas || []) if (pl.group) groups[pl.group] = false;
  for (const pr of level.prismas || []) groups[pr.group] = false;
  veilPrismGroups(level).forEach((g, i) => { groups[g] = !!(bits & (1 << i)); });
  return groups;
}
function veilSegValid(level, seg, bits, guia, swap) {
  const pl = seg.plat;
  if (pl.type === "espelho") return espelhoSolidForPlayer(pl, veilGroupsAt(level, bits), guia === 1, swap, false);
  if (pl.type === "cristal") return veilGroupsAt(level, bits)[pl.group] === pl.activeWhen;
  return true;
}
function veilFallEdge(level, a, b) {
  const dy = b.y - a.y;
  if (dy <= 4 || moonIntervalGap(a, b) > moonFallDrift(dy)) return false;
  const [c0, c1] = moonGapCols(a, b);
  for (const p of level.plataformas || []) {
    if (p === a.plat || p === b.plat || !VEIL_WALKABLE[p.type]) continue;
    if (p.x >= c1 || p.x + p.w <= c0) continue;
    if (p.y > a.y + 2 && p.y < b.y - 2) return false;
  }
  return true;
}
function veilDoorBlocks(level, a, b, bits) { // porta fechada no caminho sem salto que a passe
  const groups = veilGroupsAt(level, bits);
  const lo = Math.min(a.x + a.w, b.x + b.w), hi = Math.max(a.x, b.x);
  for (const d of level.plataformas || []) {
    if (d.type !== "porta" || groups[d.group]) continue; // aberta não bloqueia
    if (d.x + d.w <= lo || d.x >= hi) continue; // fora do vão entre os segmentos
    if (d.y + d.h <= a.y - PHYS.PLAYER_H + 4) continue; // passa-se por baixo
    if (d.y > a.y - maxJumpHeight() + 6) continue; // salta-se por cima
    return true;
  }
  return false;
}
function veilCloneSolid(pl, groups) { // plataformas onde o clone se apoia
  if (!VEIL_WALKABLE[pl.type]) return false;
  if (pl.type === "espelho") return espelhoSolidForClone(pl, groups);
  if (pl.type === "cristal") return groups[pl.group] === pl.activeWhen;
  return true;
}
function veilCloneSpawnPlat(level, zone, groups, entryFeet) { // onde o clone nasce (jogador entra em z.x)
  const cx = cloneMirrorCx(zone, zone.x + 15);
  let best = null;
  for (const pl of level.plataformas || []) {
    if (!veilCloneSolid(pl, groups) || cx < pl.x - 4 || cx > pl.x + pl.w + 4) continue;
    if (pl.y < entryFeet - 4) continue; // nasce à altura do jogador e cai
    if (!best || pl.y < best.y) best = pl;
  }
  return best;
}
function veilCloneReach(level, zone, bits, entryFeet) { // plataformas que o clone alcança no estado
  const groups = veilGroupsAt(level, bits);
  const spawn = veilCloneSpawnPlat(level, zone, groups, entryFeet);
  const reach = new Set();
  if (!spawn) return reach;
  const plats = (level.plataformas || []).filter((pl) => veilCloneSolid(pl, groups));
  const queue = [spawn]; reach.add(spawn);
  while (queue.length) {
    const a = queue.shift();
    for (const b of plats) {
      if (reach.has(b)) continue;
      const ra = { x: a.x, y: a.y, w: a.w }, rb = { x: b.x, y: b.y, w: b.w };
      const ok = reachGravDir(ra, rb, undefined, 1) || veilFallEdge(level, { plat: a, ...ra }, { plat: b, ...rb });
      if (ok) { reach.add(b); queue.push(b); }
    }
  }
  return reach;
}
function veilPrismPlat(level, pr) { // plataforma onde o prisma assenta
  return (level.plataformas || []).find((pl) => VEIL_WALKABLE[pl.type] && pr.x >= pl.x - 4 && pr.x <= pl.x + pl.w + 4 && Math.abs(pl.y - pr.y) <= 4) || null;
}
function veilPrismPressable(level, pr, seg, bits, guia, swap, entryFeetOf) {
  // jogador junto ao prisma (de pé ou em salto a partir do segmento)
  if (pr.x >= seg.x - 24 && pr.x <= seg.x + seg.w + 24 && seg.y <= pr.y + 24 && seg.y >= pr.y - (maxJumpHeight() + 40)) return true;
  // clone: plataforma do prisma alcançável na cadeia-espelho e jogador na zona
  const zone = (level.zonasEspelho || []).find((z) => pr.x >= z.x - 4 && pr.x <= z.x + z.w + 4);
  if (!zone) return false;
  if (seg.x + seg.w < zone.x || seg.x > zone.x + zone.w) return false; // jogador fora da zona: sem clone
  const plat = veilPrismPlat(level, pr);
  if (!plat) return false;
  const reach = veilCloneReach(level, zone, bits, entryFeetOf(zone));
  if (!reach.has(plat)) return false;
  const needCx = cloneMirrorCx(zone, pr.x); // onde o jogador tem de estar para o clone tocar no prisma
  return needCx >= seg.x - 30 && needCx <= seg.x + seg.w + 30;
}
const veilGraphCache = new WeakMap();
function veilGraph(level) {
  if (veilGraphCache.has(level)) return veilGraphCache.get(level);
  const segs = veilSegments(level);
  const prismGroups = veilPrismGroups(level);
  const hasSwap = (level.plataformas || []).some((pl) => pl.swapSide);
  const keyOf = (si, bits, guia, swap) => `s${si}|${bits}|${guia}|${swap}`;
  const parseKey = (key) => { const [id, bits, guia, swap] = key.split("|"); return { idx: Number(id.slice(1)), bits: Number(bits), guia: Number(guia), swap: Number(swap) }; };
  const supportSeg = (px, py) => {
    let best = null;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (px < s.x || px > s.x + s.w || Math.abs(s.y - py) > 26) continue;
      if (!best || Math.abs(s.y - py) < Math.abs(segs[best].y - py)) best = i;
    }
    return best;
  };
  const entryFeetOf = (zone) => { const si = supportSeg(zone.x + 15, PHYS.WORLD_H); return si != null ? segs[si].y : 460; };
  const fallTarget = (seg, bits, guia, swap) => { // segmento seguro por baixo (expiração/troca)
    let best = null;
    for (let j = 0; j < segs.length; j++) {
      if (segs[j].plat === seg.plat || !veilSegValid(level, segs[j], bits, guia, swap)) continue;
      if (veilFallEdge(level, seg, segs[j]) && !veilDoorBlocks(level, seg, segs[j], bits)) {
        if (best == null || segs[j].y < segs[best].y) best = j;
      }
    }
    return best;
  };
  function neighbors(key) {
    const { idx, bits, guia, swap } = parseKey(key);
    const seg = segs[idx];
    const out = [];
    const valid = (j, b2, g2, s2) => veilSegValid(level, segs[j], b2, g2, s2);
    // andar / saltar / cair no mesmo estado
    for (let j = 0; j < segs.length; j++) {
      if (j === idx || !valid(j, bits, guia, swap)) continue;
      const o = segs[j];
      if (o.plat === seg.plat) { out.push(keyOf(j, bits, guia, swap)); continue; }
      if (veilDoorBlocks(level, seg, o, bits)) continue;
      if ((reachGravDir(seg.rect, o.rect, undefined, 1) && !moonJumpBlocked(level, seg, o)) || veilFallEdge(level, seg, o)) out.push(keyOf(j, bits, guia, swap));
    }
    // molas: do segmento da mola para os segmentos que ela alcança
    for (const m of level.molas || []) {
      if (m.x < seg.x - 10 || m.x > seg.x + seg.w + 10 || Math.abs(m.y - seg.y) > 26) continue;
      for (let j = 0; j < segs.length; j++) {
        if (j !== idx && valid(j, bits, guia, swap) && springCanReach(m, segs[j].plat)) out.push(keyOf(j, bits, guia, swap));
      }
    }
    // portais: entrar no par a partir deste segmento
    for (const p1 of level.portais || []) {
      if (!portalStandsOn(seg.plat, p1)) continue;
      const p2 = portalPairOf(level, p1);
      if (!p2) continue;
      let landed = false;
      for (let j = 0; j < segs.length; j++) {
        if (portalStandsOn(segs[j].plat, p2) && valid(j, bits, guia, swap)) { out.push(keyOf(j, bits, guia, swap)); landed = true; }
      }
      if (!landed) { // sair e cair para o segmento seguro por baixo da saída
        const fake = { plat: null, x: portalCenterX(p2) - 15, w: 30, y: portalExitFeet(p2) };
        const dy = (j) => segs[j].y - fake.y;
        for (let j = 0; j < segs.length; j++) {
          if (valid(j, bits, guia, swap) && dy(j) > 0 && portalCenterX(p2) >= segs[j].x - moonFallDrift(dy(j)) && portalCenterX(p2) <= segs[j].x + segs[j].w + moonFallDrift(dy(j))) out.push(keyOf(j, bits, guia, swap));
        }
      }
    }
    // alternar prisma (jogador ou clone)
    (level.prismas || []).forEach((pr) => {
      const bit = 1 << prismGroups.indexOf(pr.group);
      if (!veilPrismPressable(level, pr, seg, bits, guia, swap, entryFeetOf)) return;
      const nb = bits ^ bit;
      if (valid(idx, nb, guia, swap)) out.push(keyOf(idx, nb, guia, swap));
      else { const ft = fallTarget(seg, nb, guia, swap); if (ft != null) out.push(keyOf(ft, nb, guia, swap)); }
    });
    // ganhar a Estrela Guia junto a um pacote (respawn: sempre disponível)
    if (guia === 0) {
      const pack = (level.pacotes || []).some((pk) => pk.give === "estrelaguia" && pk.x >= seg.x - 30 && pk.x <= seg.x + seg.w + 30 && Math.abs(pk.y + 40 - seg.y) <= 70);
      if (pack) out.push(keyOf(idx, bits, 1, swap));
    } else {
      // expirar a carta: fica (se o segmento aguentar) ou cai para chão seguro
      if (valid(idx, bits, 0, swap)) out.push(keyOf(idx, bits, 0, swap));
      else { const ft = fallTarget(seg, bits, 0, swap); if (ft != null) out.push(keyOf(ft, bits, 0, swap)); }
    }
    // troca de lado do espelho (chefe): o lado fantasma cai para chão seguro
    if (hasSwap) {
      const ns = swap ^ 1;
      if (valid(idx, bits, guia, ns)) out.push(keyOf(idx, bits, guia, ns));
      else { const ft = fallTarget(seg, bits, guia, ns); if (ft != null) out.push(keyOf(ft, bits, guia, ns)); }
    }
    return out;
  }
  const startSeg = supportSeg(level.inicio.x + PHYS.PLAYER_W / 2, level.inicio.y + PHYS.PLAYER_H);
  const flagSeg = supportSeg(level.bandeira.x, level.bandeira.y);
  const respawnSegs = new Set();
  if (startSeg != null) respawnSegs.add(startSeg);
  for (const cp of level.checkpoints || []) { const s = supportSeg(cp.x, cp.y); if (s != null) respawnSegs.add(s); }
  const adjacency = new Map(), visited = new Set();
  let startKey = null;
  if (startSeg != null && veilSegValid(level, segs[startSeg], 0, 0, 0)) {
    startKey = keyOf(startSeg, 0, 0, 0);
    const queue = [startKey]; visited.add(startKey);
    while (queue.length) {
      const k = queue.shift();
      const ns = neighbors(k);
      adjacency.set(k, ns);
      for (const n of ns) if (!visited.has(n)) { visited.add(n); queue.push(n); }
    }
  }
  const safe = new Set();
  if (visited.size) {
    const rev = new Map();
    for (const [k, ns] of adjacency) for (const n of ns) { if (!rev.has(n)) rev.set(n, []); rev.get(n).push(k); }
    const queue = [];
    for (const k of visited) {
      const p = parseKey(k);
      if (p.idx === flagSeg || respawnSegs.has(p.idx)) { safe.add(k); queue.push(k); }
    }
    while (queue.length) {
      const k = queue.shift();
      for (const prev of rev.get(k) || []) if (!safe.has(prev)) { safe.add(prev); queue.push(prev); }
    }
  }
  const traps = [...visited].filter((k) => !safe.has(k));
  const flagReached = flagSeg != null && [...visited].some((k) => parseKey(k).idx === flagSeg);
  const graph = { segs, startSeg, flagSeg, respawnSegs, visited, adjacency, safe, traps, flagReached, supportSeg, parseKey, entryFeetOf };
  veilGraphCache.set(level, graph);
  return graph;
}
function validateVeil(level) {
  const problems = [];
  if (!level || !level.veil) return problems;
  const plats = level.plataformas || [];
  const walkable = (pl) => VEIL_WALKABLE[pl.type];
  const teachPts = (level.placas || []).map((pl) => pl.x).concat((level.dicas || []).map((d) => d.x));
  const taught = (x) => teachPts.some((tx) => Math.abs(tx - x) <= 520);
  // portais: pares completos, saídas seguras e ensino visual
  const portais = level.portais || [];
  for (const po of portais) {
    if (![po.x, po.y].every(Number.isFinite) || !VEIL.PORTAL_COLORS[po.cor]) { problems.push(`portal em x=${po.x} com geometria ou cor inválida`); continue; }
    const pair = portalPairOf(level, po);
    if (!pair) { problems.push(`portal em x=${po.x} sem par`); continue; }
    if (pair.cor !== po.cor) problems.push(`par de portais em x=${po.x} com cores diferentes`);
    const stands = plats.some((pl) => walkable(pl) && portalStandsOn(pl, po));
    if (!stands) {
      const dy = (pl) => pl.y - portalExitFeet(po);
      const falls = plats.some((pl) => walkable(pl) && dy(pl) > 0 && portalCenterX(po) >= pl.x - moonFallDrift(dy(pl)) && portalCenterX(po) <= pl.x + pl.w + moonFallDrift(dy(pl)));
      if (!falls) problems.push(`portal em x=${po.x} sem saída segura (flutua sobre o vazio)`);
    }
    const exitBox = { x: po.x, y: po.y, w: VEIL.PORTAL_W, h: VEIL.PORTAL_H };
    const feet = portalExitFeet(po);
    if ((level.perigos || []).some((hz) => exitBox.x < hz.x + hz.w && exitBox.x + exitBox.w > hz.x && feet >= hz.y - 6 && feet <= hz.y + hz.h)) {
      problems.push(`portal em x=${po.x} com saída sobre perigo`);
    }
    if ((level.espinhos || []).some((sp) => po.x < sp.x + sp.w && po.x + VEIL.PORTAL_W > sp.x && Math.abs(portalExitFeet(po) - (sp.y + 14)) < 30)) {
      problems.push(`portal em x=${po.x} com saída sobre espinhos`);
    }
  }
  if (portais.length && !taught(Math.min(...portais.map((po) => po.x)))) problems.push("primeiro portal sem ensino (placa/dica)");
  if (!(VEIL.PORTAL_CD >= 0.3 && VEIL.PORTAL_CD <= 0.6)) problems.push("arrefecimento de portal fora da faixa justa (0,3–0,6s)");
  // plataformas-espelho: largas, com grupo e chão seguro por baixo
  const espelhos = plats.filter((pl) => pl.type === "espelho");
  for (const s of espelhos) {
    if (s.w < VEIL.ESPELHO_MIN_W) problems.push(`plataforma-espelho em x=${s.x} estreita demais (${s.w}px)`);
    if (!s.group) problems.push(`plataforma-espelho em x=${s.x} sem grupo`);
    const below = plats.some((pl) => pl !== s && walkable(pl) && pl.type !== "espelho" && pl.y > s.y && pl.y <= 560 && pl.x < s.x + s.w && pl.x + pl.w > s.x);
    if (!below) problems.push(`plataforma-espelho em x=${s.x} sem chão seguro por baixo (a carta expira e o clone cai)`);
  }
  if (espelhos.length && !taught(Math.min(...espelhos.map((s) => s.x)))) problems.push("primeira plataforma-espelho sem ensino (placa/dica)");
  // zonas-espelho: eixo dentro da zona, clone nasce e cadeia alcançável
  const g = veilGraph(level);
  for (const z of level.zonasEspelho || []) {
    if (![z.x, z.w, z.axis].every(Number.isFinite) || z.w < 300) { problems.push(`zona-espelho em x=${z.x} com geometria inválida`); continue; }
    if (z.axis < z.x || z.axis > z.x + z.w) problems.push(`zona-espelho em x=${z.x} com eixo fora da zona`);
    if (!veilCloneSpawnPlat(level, z, veilGroupsAt(level, 0), g.entryFeetOf(z))) problems.push(`zona-espelho em x=${z.x}: o clone não tem onde nascer`);
    if (!taught(z.x)) problems.push(`zona-espelho em x=${z.x} sem ensino (placa/dica)`);
  }
  // prismas: assentam numa plataforma, têm efeito e são pressíveis (grafo)
  for (const pr of level.prismas || []) {
    if (![pr.x, pr.y].every(Number.isFinite)) { problems.push("prisma com geometria não-finita"); continue; }
    if (!veilPrismPlat(level, pr)) problems.push(`prisma em x=${pr.x} sem plataforma por baixo`);
    const effect = espelhos.some((s) => s.group === pr.group) || plats.some((pl) => pl.type === "porta" && pl.group === pr.group);
    if (!effect) problems.push(`prisma em x=${pr.x} sem plataformas-espelho nem portas do grupo`);
    const bit = 1 << veilPrismGroups(level).indexOf(pr.group);
    let toggles = false;
    for (const [k, ns] of g.adjacency) if (ns.some((n) => (g.parseKey(n).bits & bit) !== (g.parseKey(k).bits & bit))) { toggles = true; break; }
    if (!toggles) problems.push(`prisma em x=${pr.x} inalcançável (nem jogador nem clone o prime)`);
  }
  if ((level.prismas || []).length && !taught(Math.min(...level.prismas.map((pr) => pr.x)))) problems.push("primeiro prisma sem ensino (placa/dica)");
  // carta Estrela Guia: pacote garantido antes das travessias de espelho da rota
  const rotaEspelho = (level.rota || []).map((i) => plats[i]).filter((pl) => pl && pl.type === "espelho");
  if (rotaEspelho.length) {
    const first = Math.min(...rotaEspelho.map((pl) => pl.x));
    if (!(level.pacotes || []).some((pk) => pk.give === "estrelaguia" && pk.x < first)) {
      problems.push("travessia de plataformas-espelho sem pacote de Estrela Guia antes");
    }
    if (!(VEIL.GUIA_TIME >= 5)) problems.push("Estrela Guia curta demais para atravessar");
    if (!(VEIL.GUIA_WARN >= 1.0)) problems.push("Estrela Guia sem aviso de expiração generoso");
  }
  // anéis do clone: alcançáveis a partir da cadeia-espelho em algum estado
  const allBits = [];
  for (let b = 0; b < (1 << veilPrismGroups(level).length); b++) allBits.push(b);
  for (const r of level.aneis || []) {
    if (!r.mirror) continue;
    const zone = zoneAt(level, r.x);
    if (!zone) { problems.push(`anel espelho em x=${r.x} fora de zona-espelho`); continue; }
    const ok = allBits.some((b) => [...veilCloneReach(level, zone, b, g.entryFeetOf(zone))]
      .some((pl) => r.x >= pl.x - 60 && r.x <= pl.x + pl.w + 60 && r.y >= pl.y - 170 && r.y <= pl.y + 10));
    if (!ok) problems.push(`anel espelho em x=${r.x} inalcançável pelo clone`);
  }
  // sentinelas: dentro de zona, distração alcançável, sem bloquear a rota
  for (const e of level.inimigos || []) {
    if (e.tipo !== "sentinela") continue;
    const cx = e.x + VEIL.SENTINEL_W / 2;
    const zone = zoneAt(level, cx);
    if (!zone) { problems.push(`sentinela em x=${e.x} fora de zona-espelho (o clone nunca a distrai)`); continue; }
    if (VEIL.SENTINEL_TELE < 0.9) problems.push(`sentinela em x=${e.x} com telegrafia curta demais (${VEIL.SENTINEL_TELE}s)`);
    const mirrorCx = cloneMirrorCx(zone, cx);
    const distract = allBits.some((b) => [...veilCloneReach(level, zone, b, g.entryFeetOf(zone))]
      .some((pl) => pl.x - VEIL.SENTINEL_RANGE <= mirrorCx && mirrorCx <= pl.x + pl.w + VEIL.SENTINEL_RANGE));
    if (!distract) problems.push(`sentinela em x=${e.x} sem distração alcançável pelo clone`);
    const under = plats.filter((pl) => walkable(pl) && cx >= pl.x && cx <= pl.x + pl.w && pl.y > e.y).sort((a, b) => a.y - b.y)[0];
    if (under) {
      if (under.y - (e.y + VEIL.SENTINEL_H + VEIL.SENTINEL_BOB) < PHYS.PLAYER_H + 8) problems.push(`sentinela em x=${e.x} bloqueia a rota (não dá para passar por baixo)`);
      if (!(under.y - maxJumpHeight() < e.y + VEIL.SENTINEL_H - 10)) problems.push(`sentinela em x=${e.x} alta demais para pisar`);
    }
  }
  // grafo: rota completa, checkpoints alcançáveis e zero armadilhas
  if (g.startSeg == null) problems.push("início sem superfície de apoio no grafo do véu");
  if (g.flagSeg == null) problems.push("bandeira sem superfície de apoio no grafo do véu");
  if (g.startSeg != null && !g.flagReached) problems.push("grafo do véu: bandeira inalcançável a partir do início");
  for (const cp of level.checkpoints || []) {
    const si = g.supportSeg(cp.x, cp.y);
    if (si == null) { problems.push(`checkpoint em x=${cp.x} sem apoio no grafo do véu`); continue; }
    if (![...g.visited].some((k) => g.parseKey(k).idx === si)) problems.push(`checkpoint em x=${cp.x} inalcançável no grafo do véu`);
  }
  g.traps.slice(0, 3).forEach((k) => {
    const p = g.parseKey(k);
    problems.push(`grafo do véu: armadilha de estado em x=${g.segs[p.idx].x} (prismas ${p.bits}, guia ${p.guia}) sem caminho para a bandeira nem respawn`);
  });
  if (g.traps.length > 3) problems.push(`grafo do véu: ${g.traps.length} nós em armadilha de estado no total`);
  return problems;
}
// Validação d'O Reflexo: desincronia sempre alcançável por portal, janela
// >= 3,4s, ecos telegrafados >= 0,9s com vão seguro (saltável / refúgios),
// troca de lado com aviso >= 1s e plataformas seguras dos dois lados, pacote
// de Estrela Guia garantido por ciclo e uma só aceleração.
function validateReflexo(level) {
  const problems = [];
  if (!level) return problems;
  if (!level.boss9) { problems.push("arena do Reflexo sem boss9"); return problems; }
  const plats = level.plataformas || [];
  const floor = plats.find((pl) => pl.y === REFLEXO.FLOOR_Y && pl.x <= 0 && pl.x + pl.w >= level.largura);
  if (!floor) { problems.push("arena do reflexo sem chão completo"); return problems; }
  const center = plats.find((pl) => Math.abs(pl.y - REFLEXO.CENTER_Y) <= 4 && pl.w >= 120 && 480 >= pl.x && 480 <= pl.x + pl.w);
  if (!center) problems.push("arena do reflexo sem estrado central");
  else if (REFLEXO.FLOOR_Y - center.y > maxJumpHeight() - 30) problems.push("estrado central inalcançável do chão");
  const sides = { L: null, R: null };
  for (const pl of plats) if (pl.swapSide) sides[pl.swapSide] = pl;
  if (!sides.L || !sides.R) problems.push("arena do reflexo sem as 2 plataformas laterais da troca de lado");
  for (const side of ["L", "R"]) {
    const pl = sides[side];
    if (!pl) continue;
    if (Math.abs(pl.y - REFLEXO.SIDE_Y) > 4 || pl.w < 100) problems.push(`plataforma lateral ${side} do reflexo fora do sítio ou estreita`);
    if (REFLEXO.FLOOR_Y - pl.y > maxJumpHeight() - 30) problems.push(`plataforma lateral ${side} inalcançável do chão`);
    if (center && !canReach(pl, center)) problems.push(`do lado ${side} não se alcança o estrado central`);
  }
  // portais: par completo sobre o chão (desincronia sempre alcançável)
  const portais = level.portais || [];
  if (portais.length !== 2 || portais[0].pair !== portais[1].pair) problems.push("arena do reflexo sem o par de portais");
  for (const po of portais) {
    if (!portalStandsOn(floor, po)) problems.push(`portal em x=${po.x} não assenta no chão da arena`);
    if (!REFLEXO.PORTAL_X.some((px) => Math.abs(portalCenterX(po) - px) <= 30)) problems.push(`portal em x=${po.x} fora das posições da arena`);
  }
  // pisada: do estrado e do chão, com margem
  if (center && REFLEXO.FLOOR_Y - (center.y - REFLEXO.H) > maxJumpHeight() - 8) problems.push("reflexo atordoado inalcançável do chão");
  if (REFLEXO.STOMP_PAD < 8) problems.push("margem de pisada do reflexo pequena demais");
  if (!((REFLEXO.BOUNCE * REFLEXO.BOUNCE) / (2 * PHYS.GRAV) > 50)) problems.push("bounce da pisada no reflexo fraco demais");
  // janelas e telegrafias de justiça
  if (REFLEXO.OPEN_TIME < 3.4) problems.push(`janela do reflexo curta demais (${REFLEXO.OPEN_TIME}s)`);
  if (REFLEXO.ECHO_TELE < 0.9) problems.push(`eco do reflexo com telegrafia curta demais (${REFLEXO.ECHO_TELE}s)`);
  if (REFLEXO.ECHO_DELAY < REFLEXO.ECHO_TELE + 0.05) problems.push("eco do reflexo sem tempo de telegrafia");
  if (REFLEXO.SWAP_WARN < 1.0) problems.push(`troca de lado do reflexo com aviso curto demais (${REFLEXO.SWAP_WARN}s)`);
  if (REFLEXO.HP !== 5) problems.push(`reflexo com HP != 5 (${REFLEXO.HP})`);
  if (!(reflexoPhase(5) === 0 && reflexoPhase(3) === 0 && reflexoPhase(2) === 1 && reflexoPhase(1) === 1)) problems.push("reflexo com mais de uma aceleração");
  if (!(REFLEXO.MIRROR_SPEED_FAST < PHYS.SPEED)) problems.push("reflexo espelha mais rápido que a Faísca corre");
  // dash ecoado: saltável por cima e com refúgios (plataformas laterais/estrado)
  const airtime = jumpRange(0) / PHYS.SPEED;
  if (!(reflexoDashCrossTime() < airtime * 0.7)) problems.push("dash do reflexo rápido demais para saltar");
  if (!(maxJumpHeight() > REFLEXO.H + 30)) problems.push("dash do reflexo não saltável por cima");
  // pacote de Estrela Guia garantido por ciclo sobre o chão
  if (!(level.pacotes || []).some((pk) => pk.give === "estrelaguia")) problems.push("arena do reflexo sem pacote de Estrela Guia");
  for (const px of REFLEXO.PORTAL_X) {
    if (!plats.some((pl) => pl.y === REFLEXO.FLOOR_Y && px >= pl.x && px <= pl.x + pl.w)) problems.push(`pacote de ciclo do reflexo em x=${px} fora do chão`);
  }
  // anéis com respawn junto aos portais e ao estrado
  const respawnRings = (level.aneis || []).filter((r) => r.respawn > 0);
  if (respawnRings.length < 6) problems.push(`arena do reflexo com poucos anéis com respawn (${respawnRings.length})`);
  if (respawnRings.filter((r) => REFLEXO.PORTAL_X.some((px) => Math.abs(r.x - px) <= 120)).length < 2) problems.push("anéis com respawn junto aos portais insuficientes");
  if (respawnRings.filter((r) => Math.abs(r.x - 480) <= 120).length < 2) problems.push("anéis com respawn junto ao estrado insuficientes");
  if (!(level.checkpoints || []).some((c) => Math.abs(c.y - REFLEXO.FLOOR_Y) <= 26 && c.x >= floor.x && c.x <= floor.x + floor.w)) {
    problems.push("arena do reflexo sem checkpoint seguro no chão");
  }
  const teach = (level.placas || []).some((s) => Math.abs(s.x - 480) <= 460);
  if (!teach) problems.push("arena do reflexo sem placa de ensino");
  return problems;
}

// ---------------- Fase 10: validação de tempo ----------------
// Grafo de estados (segmento × bits das ampulhetas): os segmentos são as
// plataformas andáveis cortadas nas fronteiras das zonas; as dunas entram com
// dois nós (extremos baixo/alto ligados pela viagem). As arestas de
// movimento não dependem dos bits (o alcance é invariante ao fluxo — provado
// em validateTime), por isso um estado seguro continua seguro com qualquer
// combinação de ampulhetas, incluindo as que o clone da carta prime.
const TIME_WALKABLE = { solid: 1, movel: 1, gelo: 1, rachado: 1, vinha: 1, crosta: 1, calor: 1, nuvem: 1, cristal: 1, vinhaG: 1, estacao: 1, concha: 1, areia: 1, duna: 1 };
function timeRectsOf(pl) {
  if (pl.type === "duna") return [duneRectAt(pl, 0), duneRectAt(pl, dunePeriod() / 2), { x: pl.x, y: pl.y - (pl.rise || 120) / 2, w: pl.w }];
  return [{ x: pl.x, y: pl.y, w: pl.w }];
}
function timeFallEdge(a, b) { // queda com deriva horizontal (qualquer direção)
  const dy = b.y - a.y;
  if (dy <= 0) return false;
  const drift = PHYS.SPEED * Math.sqrt((2 * dy) / PHYS.GRAV);
  return b.x <= a.x + a.w + drift && b.x + b.w >= a.x - drift;
}
function timeReach(a, b) {
  const mirror = (r) => ({ x: -(r.x + r.w), y: r.y, w: r.w });
  return reachGravDir(a, b, 1) || reachGravDir(mirror(a), mirror(b), 1) || timeFallEdge(a, b);
}
function timeGraph(level) {
  const zones = level.zonasTempo || [];
  const edges = [];
  for (const z of zones) { edges.push(z.x, z.x + z.w); }
  const segs = [];
  for (const pl of level.plataformas || []) {
    if (!TIME_WALKABLE[pl.type]) continue;
    if (pl.type === "duna") {
      segs.push({ x: pl.x, y: pl.y, w: pl.w, plat: pl, kind: "dunaBaixo" });
      segs.push({ x: pl.x, y: pl.y - (pl.rise || 120), w: pl.w, plat: pl, kind: "dunaAlto" });
      continue;
    }
    const cuts = edges.filter((e) => e > pl.x + 1 && e < pl.x + pl.w - 1).sort((a, b) => a - b);
    let x0 = pl.x;
    for (const c of cuts.concat([pl.x + pl.w])) {
      if (c - x0 >= 8) segs.push({ x: x0, y: pl.y, w: c - x0, plat: pl, kind: pl.type });
      x0 = c;
    }
  }
  const n = segs.length;
  const adj = segs.map(() => new Set());
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const a = segs[i], b = segs[j];
      if (a.plat === b.plat && a.plat.type === "duna") { adj[i].add(j); continue; } // viagem da duna
      const rectsA = a.kind === "dunaBaixo" || a.kind === "dunaAlto" ? timeRectsOf(a.plat) : [a];
      const rectsB = b.kind === "dunaBaixo" || b.kind === "dunaAlto" ? timeRectsOf(b.plat) : [b];
      let ok = false;
      for (const ra of rectsA) for (const rb of rectsB) if (timeReach(ra, rb)) ok = true;
      if (ok) adj[i].add(j);
    }
  }
  // arestas de ampulheta: tocar a partir de um segmento junto a ela inverte o bit da zona
  const switchZones = [...new Set((level.ampulhetas || []).map((h) => h.zone))].sort((a, b) => a - b);
  const bitOf = (z) => 1 << switchZones.indexOf(z);
  const nBits = 1 << switchZones.length;
  const toggles = segs.map(() => []);
  for (const h of level.ampulhetas || []) {
    segs.forEach((s, i) => {
      const nearX = h.x >= s.x - 24 && h.x <= s.x + s.w + 24;
      const nearY = s.y <= h.y + 24 && s.y >= h.y - (maxJumpHeight() + 40);
      if (nearX && nearY) toggles[i].push(h.zone);
    });
  }
  const segAt = (x, feetY) => {
    let best = -1, bestD = 1e9;
    segs.forEach((s, i) => {
      if (x < s.x - 2 || x > s.x + s.w + 2) return;
      const d = Math.abs(s.y - feetY);
      if (d < bestD) { bestD = d; best = i; }
    });
    return bestD <= 40 ? best : -1;
  };
  const startSeg = segAt(level.inicio.x, level.inicio.y + PHYS.PLAYER_H);
  const key = (seg, bits) => seg * nBits + bits;
  const visited = new Set();
  const queue = [];
  if (startSeg >= 0) { visited.add(key(startSeg, 0)); queue.push([startSeg, 0]); }
  while (queue.length) {
    const [seg, bits] = queue.shift();
    for (const nb of adj[seg]) {
      const k = key(nb, bits);
      if (!visited.has(k)) { visited.add(k); queue.push([nb, bits]); }
    }
    for (const z of toggles[seg]) {
      const nb2 = bits ^ bitOf(z), k = key(seg, nb2);
      if (!visited.has(k)) { visited.add(k); queue.push([seg, nb2]); }
    }
  }
  const flagSeg = segAt(level.bandeira.x, level.bandeira.y);
  const flagReached = flagSeg >= 0 && [...Array(nBits).keys()].some((b) => visited.has(key(flagSeg, b)));
  // alcançabilidade reversa: bandeira ou respawn (início/checkpoints) em qualquer bits
  const safe = new Set();
  const rq = [];
  const seed = (seg) => { if (seg >= 0) for (let b = 0; b < nBits; b++) { const k = key(seg, b); if (!safe.has(k)) { safe.add(k); rq.push([seg, b]); } } };
  seed(flagSeg); seed(startSeg);
  for (const c of level.checkpoints || []) seed(segAt(c.x, c.y));
  const radj = segs.map(() => []);
  adj.forEach((set, i) => set.forEach((j) => radj[j].push(i)));
  while (rq.length) {
    const [seg, bits] = rq.shift();
    for (const pre of radj[seg]) {
      const k = key(pre, bits);
      if (!safe.has(k)) { safe.add(k); rq.push([pre, bits]); }
    }
    for (const z of toggles[seg]) {
      const pb = bits ^ bitOf(z), k = key(seg, pb);
      if (!safe.has(k)) { safe.add(k); rq.push([seg, pb]); }
    }
  }
  const traps = [];
  for (const k of visited) if (!safe.has(k)) traps.push({ seg: Math.floor(k / nBits), bits: k % nBits });
  const visitedSegs = new Set([...visited].map((k) => Math.floor(k / nBits)));
  let allBitsSafe = true;
  for (const s of visitedSegs) for (let b = 0; b < nBits; b++) if (!safe.has(key(s, b))) allBitsSafe = false;
  const checkpointsOk = (level.checkpoints || []).every((c) => {
    const s = segAt(c.x, c.y);
    return s >= 0 && [...Array(nBits).keys()].some((b) => visited.has(key(s, b)));
  });
  return { segs, visited, visitedSegs, flagReached, traps, allBitsSafe, checkpointsOk, nBits };
}
function validateTime(level) {
  const problems = [];
  const fin = (v) => typeof v === "number" && isFinite(v);
  if (!(TIME.SLOW >= 0.5 && TIME.SLOW <= 0.6)) problems.push("tempo: fluxo lento fora de [0,5; 0,6]");
  if (!(TIME.FAST >= 1.3 && TIME.FAST <= 1.4)) problems.push("tempo: fluxo rápido fora de [1,3; 1,4]");
  if (TIME.SWITCH_CD < 0.8) problems.push("tempo: cooldown da ampulheta < 0,8s");
  if (TIME.AREIA_WARN < 0.6) problems.push("tempo: aviso da areia < 0,6s");
  if (TIME.AREIA_CRUMBLE < TIME.AREIA_WARN + 0.4) problems.push("tempo: areia desmorona sem margem após o aviso");
  if (TIME.AREIA_REGEN > 3) problems.push("tempo: regeneração da areia lenta demais");
  if (TIME.SCARAB_TELE < 0.7) problems.push("tempo: telegrafia do escaravelho < 0,7s");
  if (scarabSpeedAt(TIME.FAST) >= PHYS.SPEED * 0.35) problems.push("tempo: escaravelho rápido demais no fluxo rápido");
  if (TIME.DUNE_MAX_SPEED > 75) problems.push("tempo: duna rápida demais");
  if (TIME.CLONE_CARD_TIME !== 6) problems.push("tempo: carta Reflexo tem de durar 6s");
  for (const rise of [-300, -100, 0, 50, 100, 150]) {
    if (Math.abs(jumpRangeFlow(rise, TIME.SLOW) - jumpRangeFlow(rise, TIME.FAST)) > 1e-6 || Math.abs(jumpRangeFlow(rise, TIME.SLOW) - jumpRange(rise)) > 1e-6)
      problems.push("tempo: alcance não invariante ao fluxo (rise " + rise + ")");
  }
  const zones = level.zonasTempo || [];
  const plats = level.plataformas || [];
  const placas = level.placas || [];
  const signNear = (x, word, range) => placas.some((p) => Math.abs(p.x - x) <= (range || 700) && p.texto.toLowerCase().includes(word));
  zones.forEach((z, zi) => {
    if (!fin(z.x) || !fin(z.w) || z.w <= 0) { problems.push("tempo: zona " + zi + " com geometria inválida"); return; }
    if (z.fluxo !== "lento" && z.fluxo !== "rapido") problems.push("tempo: zona " + zi + " com fluxo inválido");
    if (z.w < TIME.ZONE_MIN_W) problems.push("tempo: zona " + zi + " estreita demais");
    for (const e of [z.x, z.x + z.w]) {
      if (e <= 0 || e >= level.largura) continue;
      const safeGround = plats.some((pl) => TIME_WALKABLE[pl.type] && pl.type !== "areia" && pl.x <= e - 30 && pl.x + pl.w >= e + 30);
      if (!safeGround) problems.push("tempo: fronteira de zona sem chão seguro em x=" + e);
    }
    if (!signNear(z.x, "mpulheta") && !signNear(z.x, "tempo")) problems.push("tempo: zona " + zi + " sem placa de ensino");
    zones.forEach((z2, zj) => { if (zj > zi && z.x < z2.x + z2.w && z2.x < z.x + z.w) problems.push("tempo: zonas sobrepostas"); });
  });
  // alcances da rota provados nos dois fluxos
  const rota = level.rota || [];
  for (let i = 0; i + 1 < rota.length; i++) {
    const a = plats[rota[i]], b = plats[rota[i + 1]];
    if (!a || !b) continue;
    let ok = false;
    for (const ra of timeRectsOf(a)) for (const rb of timeRectsOf(b)) {
      if (canReachFlow(ra, rb, TIME.SLOW) && canReachFlow(ra, rb, TIME.FAST)) ok = true;
      if (timeFallEdge(ra, rb)) ok = true; // queda: deriva invariante ao fluxo (velocidade por segundo escalado)
    }
    if (!ok) problems.push("tempo: trecho da rota " + rota[i] + "→" + rota[i + 1] + " sem prova nos dois fluxos");
  }
  (level.ampulhetas || []).forEach((h, hi) => {
    if (!fin(h.x) || !fin(h.y)) { problems.push("tempo: ampulheta " + hi + " com geometria inválida"); return; }
    if (!zones[h.zone]) problems.push("tempo: ampulheta " + hi + " sem zona válida");
    const under = plats.some((pl) => Math.abs(pl.y - h.y) <= 2 && h.x >= pl.x && h.x <= pl.x + pl.w);
    if (!under) problems.push("tempo: ampulheta " + hi + " sem plataforma por baixo");
    if (!signNear(h.x, "interruptor") && !signNear(h.x, "mpulheta")) problems.push("tempo: ampulheta " + hi + " sem placa de ensino");
  });
  const areias = plats.filter((pl) => pl.type === "areia");
  areias.forEach((a, ai) => {
    if (a.w < TIME.AREIA_MIN_W || a.w > TIME.AREIA_MAX_W) problems.push("tempo: areia " + ai + " com largura injusta");
    if (areiaCrossTime(a.w) >= TIME.AREIA_CRUMBLE - 0.25) problems.push("tempo: areia " + ai + " larga demais para atravessar");
    const recovery = plats.some((pl) => pl.type !== "areia" && TIME_WALKABLE[pl.type] && pl.y > a.y && pl.y - a.y <= 280 &&
      Math.min(pl.x + pl.w, a.x + a.w) - Math.max(pl.x, a.x) >= 60);
    if (!recovery) problems.push("tempo: areia " + ai + " sem chão de espera segura por baixo");
  });
  if (areias.length && !signNear(areias[0].x, "reia")) problems.push("tempo: areias sem placa de ensino");
  const dunas = plats.filter((pl) => pl.type === "duna");
  dunas.forEach((d, di) => {
    if (d.w < TIME.DUNE_MIN_W) problems.push("tempo: duna " + di + " estreita demais");
    if (duneSpeedOf(d) > TIME.DUNE_MAX_SPEED) problems.push("tempo: duna " + di + " rápida demais");
    if (Math.abs(duneOffsetAt(d, 0) - duneOffsetAt(d, dunePeriod())) > 1e-6) problems.push("tempo: ciclo da duna " + di + " não fecha");
    for (const z of zones) {
      const inside = d.x >= z.x && d.x + d.w <= z.x + z.w;
      const outside = d.x + d.w <= z.x || d.x >= z.x + z.w;
      if (!inside && !outside) problems.push("tempo: duna " + di + " atravessa a fronteira de uma zona");
    }
    const recovery = plats.some((pl) => pl !== d && TIME_WALKABLE[pl.type] && pl.y > d.y && pl.y - d.y <= 300 &&
      Math.min(pl.x + pl.w, d.x + d.w) - Math.max(pl.x, d.x) >= 60);
    if (!recovery) problems.push("tempo: duna " + di + " sem chão de recuperação por baixo");
  });
  if (dunas.length && !signNear(dunas[0].x, "duna")) problems.push("tempo: dunas sem placa de ensino");
  const escaravelhos = (level.inimigos || []).filter((e) => e.tipo === "escaravelho");
  (level.inimigos || []).forEach((e, ei) => {
    if (e.tipo !== "escaravelho") problems.push("tempo: inimigo " + ei + " sem fluxo em nível de tempo");
  });
  escaravelhos.forEach((e, ei) => {
    const ground = plats.some((pl) => TIME_WALKABLE[pl.type] && Math.abs(pl.y - (e.y + TIME.SCARAB_H)) <= 2 &&
      e.x >= pl.x && e.x + (e.alcance || 0) <= pl.x + pl.w);
    if (!ground) problems.push("tempo: escaravelho " + ei + " sem chão de patrulha");
  });
  if (escaravelhos.length && !signNear(escaravelhos[0].x, "scaravelho")) problems.push("tempo: escaravelhos sem placa de ensino");
  // anéis 100% alcançáveis na rota principal sem cartas (prova geométrica)
  (level.aneis || []).forEach((r, ri) => {
    const ok = plats.some((pl) => TIME_WALKABLE[pl.type] && timeRectsOf(pl).some((rc) =>
      r.x >= rc.x - 120 && r.x <= rc.x + rc.w + 120 && Math.abs(r.y - (rc.y - 19)) <= 200));
    if (!ok) problems.push("tempo: anel " + ri + " inalcançável sem cartas");
  });
  const g = timeGraph(level);
  if (!g.flagReached) problems.push("tempo: bandeira inalcançável no grafo de tempo");
  if (g.traps.length) problems.push("tempo: armadilha de tempo em " + g.traps.length + " estado(s) (segmento×fluxo)");
  if (!g.allBitsSafe) problems.push("tempo: estado de fluxo inseguro (ampulhetas do clone podem prender)");
  if (!g.checkpointsOk) problems.push("tempo: checkpoint inalcançável no grafo de tempo");
  return problems;
}
// Grafo do coro: estados (segmento × fase melódica 0..7 × bits dos sinos).
// Segmentos: plataformas estáticas + notas melódicas (sólidas nas fases
// [beat, beat+beats)) + notas-ponte (sólidas com o bit do sino) + nós
// virtuais de coluna de luz. Arestas: andar/saltar (destino sólido na fase
// atual ou na seguinte — a viagem consome até 1 batida), esperar (fase+1,
// ou queda se a plataforma sumir), queda voluntária, coluna (entrada/
// saída/queda), sino (ligar o bit junto ao sino; expirar a qualquer
// momento, com queda se estiver numa nota-ponte desse sino). Segurança por
// alcançabilidade reversa desde bandeira/início/checkpoints em qualquer
// fase/bits: prova que há sempre espera segura e que nenhum estado prende.
function choirSegments(level) {
  const segs = [];
  for (const pl of level.plataformas || []) {
    if (pl.type === "solid") segs.push({ x: pl.x, y: pl.y, w: pl.w, plat: pl, kind: "solid" });
    else if (pl.type === "nota" && pl.bridge) segs.push({ x: pl.x, y: pl.y, w: pl.w, plat: pl, kind: "ponte", bell: pl.bell });
    else if (pl.type === "nota") segs.push({ x: pl.x, y: pl.y, w: pl.w, plat: pl, kind: "nota", beat: pl.beat || 0, beats: pl.beats || 2 });
  }
  for (const c of level.colunasLuz || []) segs.push({ x: c.x, y: c.y, w: c.w, col: c, kind: "luz" });
  return segs;
}
function choirSegSolidAt(seg, phase, bits) {
  if (seg.kind === "solid" || seg.kind === "luz") return true;
  if (seg.kind === "ponte") return (bits & (1 << seg.bell)) !== 0;
  const rel = (((phase - seg.beat) % CHOIR.CYCLE_BEATS) + CHOIR.CYCLE_BEATS) % CHOIR.CYCLE_BEATS;
  return rel < seg.beats;
}
function choirGraph(level) {
  const segs = choirSegments(level);
  const n = segs.length;
  const nBells = (level.sinos || []).length;
  const nBits = 1 << nBells;
  const NP = CHOIR.CYCLE_BEATS;
  const topRect = (s) => ({ x: s.x, y: s.y, w: s.w });
  const move = segs.map(() => new Set());
  const fall = segs.map(() => new Set());
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const a = segs[i], b = segs[j];
      if (a.kind !== "luz" && b.kind !== "luz") {
        if (timeReach(a, b)) move[i].add(j);
        if (timeFallEdge(a, b)) fall[i].add(j);
      } else if (a.kind !== "luz" && b.kind === "luz") {
        if (luzEntryOk(b.col, a) || timeFallEdge(a, topRect(b))) move[i].add(j);
      } else if (a.kind === "luz" && b.kind !== "luz") {
        if (luzExitOk(a.col, b) || timeFallEdge(topRect(a), b)) move[i].add(j);
        if (timeFallEdge(topRect(a), b)) fall[i].add(j);
      }
    }
  }
  const bellTouch = segs.map(() => []);
  (level.sinos || []).forEach((sino, bi) => {
    segs.forEach((s, i) => {
      if (s.kind === "luz") return;
      const nearX = sino.x >= s.x - 24 && sino.x <= s.x + s.w + 24;
      const nearY = s.y <= sino.y + 24 && s.y >= sino.y - (maxJumpHeight() + 40);
      if (nearX && nearY) bellTouch[i].push(bi);
    });
  });
  const key = (seg, phase, bits) => (seg * NP + phase) * nBits + bits;
  const adj = new Map();
  const edgesOf = (seg, phase, bits) => {
    const out = [];
    const s = segs[seg];
    const p1 = (phase + 1) % NP;
    for (const j of move[seg]) {
      if (choirSegSolidAt(segs[j], phase, bits)) out.push([j, phase, bits]);
      if (choirSegSolidAt(segs[j], p1, bits)) out.push([j, p1, bits]);
    }
    if (choirSegSolidAt(s, p1, bits)) out.push([seg, p1, bits]); // esperar
    else for (const j of fall[seg]) if (choirSegSolidAt(segs[j], p1, bits)) out.push([j, p1, bits]); // a nota sumiu: queda
    for (const j of fall[seg]) { // queda voluntária
      if (choirSegSolidAt(segs[j], phase, bits)) out.push([j, phase, bits]);
      if (choirSegSolidAt(segs[j], p1, bits)) out.push([j, p1, bits]);
    }
    for (const bi of bellTouch[seg]) if (!(bits & (1 << bi))) out.push([seg, phase, bits | (1 << bi)]); // tocar o sino
    for (let bi = 0; bi < nBells; bi++) { // a ponte expira
      if (!(bits & (1 << bi))) continue;
      const nb = bits & ~(1 << bi);
      if (s.kind === "ponte" && s.bell === bi) {
        for (const j of fall[seg]) {
          if (choirSegSolidAt(segs[j], phase, nb)) out.push([j, phase, nb]);
          if (choirSegSolidAt(segs[j], p1, nb)) out.push([j, p1, nb]);
        }
      } else out.push([seg, phase, nb]);
    }
    return out;
  };
  for (let seg = 0; seg < n; seg++) for (let phase = 0; phase < NP; phase++) for (let bits = 0; bits < nBits; bits++) {
    if (choirSegSolidAt(segs[seg], phase, bits)) adj.set(key(seg, phase, bits), edgesOf(seg, phase, bits));
  }
  const segAt = (x, feetY) => {
    let best = -1, bestD = 1e9;
    segs.forEach((s, i) => {
      if (s.kind === "luz" || x < s.x - 2 || x > s.x + s.w + 2) return;
      const d = Math.abs(s.y - feetY) + (s.kind === "solid" ? 0 : 5);
      if (d < bestD) { bestD = d; best = i; }
    });
    return bestD <= 45 ? best : -1;
  };
  const startSeg = segAt(level.inicio.x, level.inicio.y + PHYS.PLAYER_H);
  const flagSeg = segAt(level.bandeira.x, level.bandeira.y);
  const visited = new Set();
  const queue = [];
  if (startSeg >= 0 && choirSegSolidAt(segs[startSeg], 0, 0)) { visited.add(key(startSeg, 0, 0)); queue.push([startSeg, 0, 0]); }
  while (queue.length) {
    const [seg, phase, bits] = queue.shift();
    for (const [j, p, b] of adj.get(key(seg, phase, bits)) || []) {
      const k = key(j, p, b);
      if (!visited.has(k)) { visited.add(k); queue.push([j, p, b]); }
    }
  }
  const flagReached = flagSeg >= 0 && [...visited].some((k) => Math.floor(k / (NP * nBits)) === flagSeg);
  const radj = new Map();
  for (const [k, outs] of adj) for (const [j, p, b] of outs) {
    const tk = key(j, p, b);
    if (!radj.has(tk)) radj.set(tk, []);
    radj.get(tk).push(k);
  }
  const safe = new Set();
  const rq = [];
  const seed = (seg) => {
    if (seg < 0) return;
    for (let phase = 0; phase < NP; phase++) for (let bits = 0; bits < nBits; bits++) {
      if (!choirSegSolidAt(segs[seg], phase, bits)) continue;
      const k = key(seg, phase, bits);
      if (!safe.has(k)) { safe.add(k); rq.push(k); }
    }
  };
  seed(flagSeg); seed(startSeg);
  for (const c of level.checkpoints || []) seed(segAt(c.x, c.y));
  while (rq.length) {
    const k = rq.shift();
    for (const pre of radj.get(k) || []) if (!safe.has(pre)) { safe.add(pre); rq.push(pre); }
  }
  const traps = [];
  for (const k of visited) if (!safe.has(k)) traps.push(k);
  const visitedSegs = new Set([...visited].map((k) => Math.floor(k / (NP * nBits))));
  let allBitsSafe = true;
  for (const s of visitedSegs) for (let phase = 0; phase < NP; phase++) for (let bits = 0; bits < nBits; bits++) {
    if (choirSegSolidAt(segs[s], phase, bits) && !safe.has(key(s, phase, bits))) allBitsSafe = false;
  }
  const checkpointsOk = (level.checkpoints || []).every((c) => {
    const s = segAt(c.x, c.y);
    return s >= 0 && visitedSegs.has(s);
  });
  return { segs, visited, visitedSegs, flagReached, traps, allBitsSafe, checkpointsOk, nBits };
}
function validateChoir(level) {
  const problems = [];
  const fin = (v) => typeof v === "number" && isFinite(v);
  if (CHOIR.NOTE_WARN < 0.9) problems.push("coro: brilho de aviso da nota < 0,9s");
  if (CHOIR.NOTE_GHOST < 0.9) problems.push("coro: contorno fantasma da nota < 0,9s");
  if (CHOIR.BRIDGE_TELE < 0.9) problems.push("coro: telegrafia da ponte < 0,9s");
  if (CHOIR.BRIDGE_TIME < 5.5) problems.push("coro: ponte dura < 5,5s");
  if (CHOIR.BRIDGE_WARN < 1.0) problems.push("coro: aviso de fim da ponte < 1,0s");
  if (!(CHOIR.LUZ_LIFT >= 150 && CHOIR.LUZ_LIFT <= 260)) problems.push("coro: subida da coluna de luz fora de [150, 260]px/s");
  if (CHOIR.QUER_SHIFT_TELE < 0.9) problems.push("coro: telegrafia da troca de altura < 0,9s");
  if (CHOIR.QUER_VMAX > 110) problems.push("coro: querubim troca de altura rápido demais");
  if (CHOIR.QUER_SPEED > 60) problems.push("coro: patrulha do querubim rápida demais");
  if (!(CHOIR.TEMPO_FACTOR >= 0.45 && CHOIR.TEMPO_FACTOR <= 0.55)) problems.push("coro: fator da carta Tempo fora de [0,45; 0,55]");
  if (CHOIR.TEMPO_TIME < 3.5) problems.push("coro: carta Tempo dura < 3,5s");
  if (CHOIR.TEMPO_WARN < 0.9) problems.push("coro: telégrafo da carta Tempo < 0,9s");
  if (CHOIR.NOTE_FREQS.length !== 5 || !CHOIR.NOTE_FREQS.every((f) => fin(f) && f > 0)) problems.push("coro: frequências das notas inválidas");
  const plats = level.plataformas || [];
  const statics = plats.filter((pl) => pl.type === "solid");
  const notas = plats.filter((pl) => pl.type === "nota");
  const sinos = level.sinos || [];
  const colunas = level.colunasLuz || [];
  const querubins = (level.inimigos || []).filter((e) => e.tipo === "querubim");
  const hasSign = (frag) => (level.placas || []).some((p) => p.texto.includes(frag));
  if (sinos.length > 3) problems.push("coro: sinos demais para o grafo de estados");
  for (const pl of notas) {
    if (!fin(pl.x) || !fin(pl.y) || !fin(pl.w) || !fin(pl.h)) { problems.push("coro: nota com geometria não-finita"); continue; }
    if (!Number.isInteger(pl.note) || pl.note < 0 || pl.note > 4) problems.push("coro: nota sem tom válido (x=" + pl.x + ")");
    if (pl.w < CHOIR.NOTE_MIN_W || pl.w > CHOIR.NOTE_MAX_W) problems.push("coro: nota com largura fora de [90, 210] (x=" + pl.x + ")");
    if (pl.h !== CHOIR.NOTE_H) problems.push("coro: nota com altura errada (x=" + pl.x + ")");
    if (pl.bridge) {
      if (!Number.isInteger(pl.bell) || pl.bell < 0 || pl.bell >= sinos.length) problems.push("coro: nota-ponte sem sino válido (x=" + pl.x + ")");
    } else {
      if (!Number.isInteger(pl.beat) || pl.beat < 0 || pl.beat >= CHOIR.CYCLE_BEATS) problems.push("coro: nota fora do ciclo melódico (x=" + pl.x + ")");
      if (!Number.isInteger(pl.beats) || pl.beats < CHOIR.NOTE_MIN_BEATS || pl.beats > CHOIR.NOTE_MAX_BEATS) problems.push("coro: nota com duração fora de [2, 4] batidas (x=" + pl.x + ")");
      else if (notaOnTime(pl) < notaCrossTime(pl.w) + CHOIR.MIN_REACTION + 0.6) problems.push("coro: janela da nota curta demais para atravessar (x=" + pl.x + ")");
    }
    const recovery = statics.some((st) => st.y > pl.y && st.y - pl.y <= 320 && Math.min(st.x + st.w, pl.x + pl.w) - Math.max(st.x, pl.x) >= 60);
    if (!recovery) problems.push("coro: nota sem chão de recuperação por baixo (x=" + pl.x + ")");
  }
  sinos.forEach((sino, bi) => {
    if (!fin(sino.x) || !fin(sino.y)) { problems.push("coro: sino com geometria não-finita"); return; }
    const onPlat = plats.some((pl) => (pl.type === "solid" || pl.type === "nota") && sino.x >= pl.x && sino.x <= pl.x + pl.w && Math.abs(sino.y - pl.y) <= 2);
    if (!onPlat) problems.push("coro: sino sem plataforma por baixo (x=" + sino.x + ")");
    const bridge = notas.filter((pl) => pl.bridge && pl.bell === bi);
    if (!bridge.length) { problems.push("coro: sino sem notas-ponte (x=" + sino.x + ")"); return; }
    const far = Math.max(...bridge.map((pl) => pl.x + pl.w));
    const near = Math.min(...bridge.map((pl) => pl.x));
    const span = Math.max(far - sino.x, sino.x - near);
    if (span / PHYS.SPEED + 1.5 > CHOIR.BRIDGE_TIME) problems.push("coro: ponte longa demais para a duração (sino x=" + sino.x + ")");
  });
  for (const col of colunas) {
    if (!fin(col.x) || !fin(col.y) || !fin(col.w) || !fin(col.h)) { problems.push("coro: coluna de luz com geometria não-finita"); continue; }
    if (col.w < CHOIR.LUZ_MIN_W || col.w > CHOIR.LUZ_MAX_W) problems.push("coro: coluna de luz com largura fora de [56, 110] (x=" + col.x + ")");
    if (col.h < 200) problems.push("coro: coluna de luz baixa demais (x=" + col.x + ")");
    const walkable = plats.filter((pl) => pl.type === "solid" || pl.type === "nota");
    if (!walkable.some((pl) => luzEntryOk(col, pl))) problems.push("coro: coluna de luz sem entrada (x=" + col.x + ")");
    if (!walkable.some((pl) => luzExitOk(col, pl))) problems.push("coro: coluna de luz sem saída segura (x=" + col.x + ")");
  }
  const coroGroups = {};
  for (const e of querubins) if (e.coro != null) (coroGroups[e.coro] = coroGroups[e.coro] || []).push(e);
  for (const [g, members] of Object.entries(coroGroups)) {
    if (members.length < 2 || members.length > 3) problems.push("coro: coro de querubins com " + members.length + " membros (tem de ser 2–3)");
    const idxs = members.map((e) => e.coroIdx).sort().join(",");
    if (idxs !== members.map((_, i) => i).join(",")) problems.push("coro: índices do coro " + g + " inválidos");
  }
  for (const e of querubins) {
    if (!fin(e.x) || !fin(e.y) || !fin(e.min) || !fin(e.max)) { problems.push("coro: querubim com geometria não-finita"); continue; }
    if ((e.vel || CHOIR.QUER_SPEED) > 60) problems.push("coro: querubim rápido demais (x=" + e.x + ")");
    if (e.max - e.min < 60) problems.push("coro: patrulha do querubim curta demais (x=" + e.x + ")");
    const n = e.coro != null ? (coroGroups[e.coro] || []).length : 1;
    const range = querYRange(e, n);
    const ground = statics.find((st) => st.y > e.y && Math.min(st.x + st.w, e.max) - Math.max(st.x, e.min) >= (e.max - e.min) * 0.8);
    if (!ground) { problems.push("coro: querubim sem chão sob a patrulha (x=" + e.x + ")"); continue; }
    if (ground.y - (range.min + CHOIR.QUER_H) < PHYS.PLAYER_H + 24) problems.push("coro: querubim sem passagem por baixo (x=" + e.x + ")");
    if (ground.y - (range.max + CHOIR.QUER_H) < PHYS.PLAYER_H) problems.push("coro: querubim toca na cabeça de quem espera (x=" + e.x + ")");
  }
  for (const p of level.pautas || []) {
    if (!fin(p.x) || !fin(p.y) || !Number.isInteger(p.note) || p.note < 0 || p.note > 4) { problems.push("coro: pauta inválida"); continue; }
    const nearPlat = plats.some((pl) => (pl.type === "solid" || pl.type === "nota") && p.x >= pl.x - 40 && p.x <= pl.x + pl.w + 40 && p.y >= pl.y - 130 && p.y <= pl.y + 40);
    const inLuz = colunas.some((c) => p.x >= c.x - 10 && p.x <= c.x + c.w + 10 && p.y >= c.y - 20 && p.y <= c.y + c.h);
    if (!nearPlat && !inLuz) problems.push("coro: pauta inalcançável (x=" + p.x + ")");
  }
  if (!level.boss11) {
    if ((level.aneis || []).length < 30) problems.push("coro: anéis insuficientes (<30)");
    for (const r of level.aneis || []) {
      const nearPlat = plats.some((pl) => (pl.type === "solid" || pl.type === "nota") && r.x >= pl.x - 60 && r.x <= pl.x + pl.w + 60 && r.y >= pl.y - 130 && r.y <= pl.y + 40);
      const inLuz = colunas.some((c) => r.x >= c.x - 10 && r.x <= c.x + c.w + 10 && r.y >= c.y - 20 && r.y <= c.y + c.h);
      if (!nearPlat && !inLuz) problems.push("coro: anel inalcançável (x=" + r.x + ")");
    }
    if (!(level.pacotes || []).some((p) => p.give === "tempo")) problems.push("coro: pacote Tempo em falta");
    if ((level.checkpoints || []).length < 2) problems.push("coro: checkpoints insuficientes");
  }
  for (const c of level.checkpoints || []) {
    if (!statics.some((st) => c.x >= st.x && c.x <= st.x + st.w && Math.abs(c.y - st.y) <= 2)) problems.push("coro: checkpoint fora de plataforma estática (x=" + c.x + ")");
  }
  if (notas.some((pl) => !pl.bridge) && !hasSign("Notas brilham") && !hasSign("melodia")) problems.push("coro: placa de ensino das notas em falta");
  if (sinos.length && !hasSign("Sino do coro")) problems.push("coro: placa de ensino dos sinos em falta");
  if (colunas.length && !hasSign("Coluna de luz")) problems.push("coro: placa de ensino das colunas em falta");
  if (querubins.length && !hasSign("Querubim") && !hasSign("querubins")) problems.push("coro: placa de ensino dos querubins em falta");
  const g = choirGraph(level);
  if (!g.flagReached) problems.push("coro: bandeira inalcançável no grafo melódico");
  if (g.traps.length) problems.push("coro: " + g.traps.length + " estados-armadilha no grafo melódico");
  if (!g.allBitsSafe) problems.push("coro: há plataformas sem saída segura em alguma fase/bits");
  if (!g.checkpointsOk) problems.push("coro: checkpoint inalcançável no grafo melódico");
  return problems;
}
function validateSeraphim(level) {
  const problems = [];
  if (!level.boss11) { problems.push("serafim: boss11 em falta"); return problems; }
  const plats = level.plataformas || [];
  const floor = plats.find((pl) => pl.type === "solid" && pl.y === SERAPHIM.FLOOR_Y && pl.x <= 0 && pl.x + pl.w >= level.largura);
  if (!floor) problems.push("serafim: chão da arena incompleto");
  const bells = plats.filter((pl) => pl.sino !== undefined);
  if (bells.length !== 3) problems.push("serafim: têm de existir exatamente 3 plataformas-sino");
  const syms = bells.map((pl) => pl.sino).sort();
  if (syms.join(",") !== "0,1,2") problems.push("serafim: sinos têm de ser grave, médio e agudo");
  for (const st of bells) {
    if (st.w < SERAPHIM.BELL_MIN_W) problems.push("serafim: plataforma-sino estreita demais (sino " + st.sino + ")");
    if (SERAPHIM.FLOOR_Y - st.y > maxJumpHeight() - 30) problems.push("serafim: sino inalcançável do chão (sino " + st.sino + ")");
    if (st.y > SERAPHIM.FLOOR_Y - SERAPHIM.WAVE_H - 4) problems.push("serafim: sino não é refúgio da onda (sino " + st.sino + ")");
    const want = SERAPHIM.BELLS.find((b) => b.sym === st.sino);
    if (want && Math.abs(st.x + st.w / 2 - want.x) > 30) problems.push("serafim: sino fora da posição da melodia (sino " + st.sino + ")");
  }
  const center = bells.find((pl) => pl.sino === 1);
  if (center) {
    if (center.y - SERAPHIM.CORE.y > maxJumpHeight() - 30) problems.push("serafim: núcleo-halo inalcançável do estrado central");
    const coreCx = SERAPHIM.CORE.x + SERAPHIM.CORE.w / 2;
    if (coreCx < center.x - 40 || coreCx > center.x + center.w + 40) problems.push("serafim: núcleo-halo fora do alcance horizontal do estrado");
  }
  if (SERAPHIM.STOMP_PAD < 8) problems.push("serafim: margem de pisada < 8px");
  if ((SERAPHIM.BOUNCE * SERAPHIM.BOUNCE) / (2 * PHYS.GRAV) < 50) problems.push("serafim: ressalto da pisada baixo demais");
  if (SERAPHIM.OPEN_TIME < 3.2) problems.push("serafim: janela do núcleo-halo < 3,2s");
  if (SERAPHIM.SHOW_ON < 0.45) problems.push("serafim: nota da melodia rápida demais para ler");
  if (SERAPHIM.HP !== 6) problems.push("serafim: HP tem de ser 6");
  if (seraphimPhase(6) !== 0 || seraphimPhase(5) !== 0 || seraphimPhase(4) !== 1 || seraphimPhase(1) !== 1) problems.push("serafim: aceleração única mal colocada");
  if (SERAPHIM.MELODY_LEN[0] !== 3 || SERAPHIM.MELODY_LEN[1] !== 4) problems.push("serafim: melodia tem de passar de 3 para 4 notas");
  if (seraphimVolleySpeed(6) !== seraphimVolleySpeed(1)) problems.push("serafim: a rajada acelera (dupla aceleração)");
  if (seraphimWaveSpeed(6) !== seraphimWaveSpeed(1)) problems.push("serafim: a onda acelera (dupla aceleração)");
  if (SERAPHIM.VOLLEY_TELE < 0.9) problems.push("serafim: telegrafia da rajada < 0,9s");
  if (SERAPHIM.WAVE_TELE < 0.9) problems.push("serafim: telegrafia da onda < 0,9s");
  for (let i = 0; i < SERAPHIM.VOLLEY_PATTERNS.length; i++) {
    const pattern = seraphimVolleyPattern(i);
    const zones = seraphimVolleySafeZones(pattern);
    const widest = Math.max(0, ...zones.map((z) => z.x1 - z.x0));
    const wideEnough = zones.filter((z) => z.x1 - z.x0 >= 56).length;
    if (widest < 110 && wideEnough < 2) problems.push("serafim: rajada " + i + " sem vão seguro suficiente");
    if (seraphimVolleyMaxDist(pattern) > 260) problems.push("serafim: rajada " + i + " com vão seguro longe demais");
  }
  if (SERAPHIM.VOLLEY_TELE + seraphimVolleyFallTime() < 1.6) problems.push("serafim: rajada rápida demais para reagir");
  if (SERAPHIM.WAVE_H + 60 >= maxJumpHeight()) problems.push("serafim: onda alta demais para saltar");
  if (seraphimWaveCrossTime() >= airtimeToRise(SERAPHIM.WAVE_H) * 0.95) problems.push("serafim: onda larga demais para saltar");
  if (!floor || SERAPHIM.RUNE_X - 18 < floor.x || SERAPHIM.RUNE_X + 18 > floor.x + floor.w) problems.push("serafim: runa de repetição fora do chão");
  if (!(level.pacotes || []).some((p) => p.give === "tempo")) problems.push("serafim: pacote Tempo garantido em falta");
  for (const x of SERAPHIM.CYCLE_PACK_X) {
    if (!floor || x < floor.x || x > floor.x + floor.w) problems.push("serafim: pacote de ciclo fora do chão");
  }
  const respawnRings = (level.aneis || []).filter((r) => r.respawn);
  if (respawnRings.length < 6) problems.push("serafim: anéis com respawn insuficientes");
  for (const st of bells) {
    const cx = st.x + st.w / 2;
    if (!respawnRings.some((r) => Math.abs(r.x - cx) <= 120)) problems.push("serafim: sem anéis junto ao sino " + st.sino);
  }
  const coreCx = SERAPHIM.CORE.x + SERAPHIM.CORE.w / 2;
  if (respawnRings.filter((r) => Math.abs(r.x - coreCx) <= 130).length < 2) problems.push("serafim: anéis insuficientes junto ao núcleo-halo");
  if (!(level.checkpoints || []).some((c) => c.y === SERAPHIM.FLOOR_Y)) problems.push("serafim: checkpoint fora do chão da arena");
  const sign = (level.placas || []).some((p) => Math.abs(p.x - 480) <= 460 && (p.texto.includes("Serafim") || p.texto.includes("sinos") || p.texto.includes("melodia")));
  if (!sign) problems.push("serafim: placa de ensino em falta na arena");
  return problems;
}
function validateSphinx(level) {
  const problems = [];
  if (!level.boss10) { problems.push("esfinge: boss10 em falta"); return problems; }
  const plats = level.plataformas || [];
  const floor = plats.find((pl) => pl.type === "solid" && pl.y === SPHINX.FLOOR_Y && pl.x <= 0 && pl.x + pl.w >= level.largura);
  if (!floor) problems.push("esfinge: chão da arena incompleto");
  const estatuas = plats.filter((pl) => pl.estatua !== undefined);
  if (estatuas.length !== 3) problems.push("esfinge: têm de existir exatamente 3 estátuas");
  const syms = estatuas.map((pl) => pl.estatua).sort();
  if (syms.join(",") !== "0,1,2") problems.push("esfinge: símbolos das estátuas têm de ser sol, lua e estrela");
  for (const st of estatuas) {
    if (st.w < SPHINX.STATUE_MIN_W) problems.push("esfinge: estátua estreita demais (símbolo " + st.estatua + ")");
    if (SPHINX.FLOOR_Y - st.y > maxJumpHeight() - 30) problems.push("esfinge: estátua inalcançável do chão (símbolo " + st.estatua + ")");
    if (st.y > SPHINX.FLOOR_Y - SPHINX.WAVE_H - 4) problems.push("esfinge: estátua não é refúgio da onda (símbolo " + st.estatua + ")");
  }
  const center = estatuas.find((pl) => pl.estatua === 1);
  if (center) {
    if (center.y - SPHINX.CORE.y > maxJumpHeight() - 30) problems.push("esfinge: núcleo inalcançável do estrado central");
    const coreCx = SPHINX.CORE.x + SPHINX.CORE.w / 2;
    if (coreCx < center.x - 40 || coreCx > center.x + center.w + 40) problems.push("esfinge: núcleo fora do alcance horizontal do estrado");
  }
  if (SPHINX.STOMP_PAD < 8) problems.push("esfinge: margem de pisada < 8px");
  if ((SPHINX.BOUNCE * SPHINX.BOUNCE) / (2 * PHYS.GRAV) < 50) problems.push("esfinge: ressalto da pisada baixo demais");
  if (SPHINX.OPEN_TIME < 3.2) problems.push("esfinge: janela do núcleo < 3,2s");
  if (SPHINX.SHOW_ON < 0.45) problems.push("esfinge: símbolo da sequência rápido demais para ler");
  if (SPHINX.HP !== 6) problems.push("esfinge: HP tem de ser 6");
  if (esfingePhase(6) !== 0 || esfingePhase(5) !== 0 || esfingePhase(4) !== 1 || esfingePhase(1) !== 1) problems.push("esfinge: aceleração única mal colocada");
  if (SPHINX.SEQ_LEN[0] !== 3 || SPHINX.SEQ_LEN[1] !== 4) problems.push("esfinge: sequência tem de passar de 3 para 4 símbolos");
  if (esfingeWaveSpeed(6) !== esfingeWaveSpeed(1)) problems.push("esfinge: a onda acelera (dupla aceleração)");
  if (SPHINX.WAVE_TELE < 0.9) problems.push("esfinge: telegrafia da onda < 0,9s");
  if (SPHINX.WAVE_H + 60 >= maxJumpHeight()) problems.push("esfinge: onda alta demais para saltar");
  if (esfingeWaveCrossTime() >= airtimeToRise(SPHINX.WAVE_H) * 0.95) problems.push("esfinge: onda larga demais para saltar");
  if (!floor || SPHINX.RUNE_X - 18 < floor.x || SPHINX.RUNE_X + 18 > floor.x + floor.w) problems.push("esfinge: runa de repetição fora do chão");
  if (!(level.pacotes || []).some((p) => p.give === "reflexo")) problems.push("esfinge: pacote Reflexo garantido em falta");
  for (const x of SPHINX.CYCLE_PACK_X) {
    if (!floor || x < floor.x || x > floor.x + floor.w) problems.push("esfinge: pacote de ciclo fora do chão");
  }
  const respawnRings = (level.aneis || []).filter((r) => r.respawn);
  if (respawnRings.length < 6) problems.push("esfinge: anéis com respawn insuficientes");
  for (const st of estatuas) {
    const cx = st.x + st.w / 2;
    if (!respawnRings.some((r) => Math.abs(r.x - cx) <= 120)) problems.push("esfinge: sem anéis junto à estátua " + st.estatua);
  }
  const coreCx = SPHINX.CORE.x + SPHINX.CORE.w / 2;
  if (respawnRings.filter((r) => Math.abs(r.x - coreCx) <= 130).length < 2) problems.push("esfinge: anéis insuficientes junto ao núcleo");
  if (!(level.checkpoints || []).some((c) => c.y === SPHINX.FLOOR_Y)) problems.push("esfinge: checkpoint fora do chão da arena");
  const sign = (level.placas || []).some((p) => Math.abs(p.x - 480) <= 460 && (p.texto.includes("státua") || p.texto.includes("Esfinge") || p.texto.includes("símbolo")));
  if (!sign) problems.push("esfinge: placa de ensino em falta na arena");
  return problems;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { PHYS, MECH, BOSS, SONIC, SWIM, SERP, FIRE, PHX, WIND, EAG, CARDS, DECK, ALL_CARDS, CARD_UNLOCK, availableDeck, PHASES, chainLevels, chainPos, phaseOf, localNumber, keyForLevel, keysCount, auraParams, normalizeSave, LEVELS, I18N, normalizeLang, tr, levelName, cardName, cardDesc, signText, phaseName, keyName, maxJumpHeight, jumpRange, canReach, bestReach, validateLevel, validateBoss, validateSerpent, validatePhoenix, validateEagle, validateGuardian, validateSonic, emberFlightTime, emberVelocity, jetFlightTime, jetVelocity, swimBridge, swimLeapHeight, swimStrokeRise, springCanReach, iceStopDistance, springHeight, pingpong, moverRectAt, moverSpeed, hazardOutcome, rampAngle, rampSurfaceY, slopeAccel, slopeExitSpeed, launchBoost, spindashSpeed, loopMinEntry, loopSimulate, rampLink, rampLaunchReach, curtainPeriod, curtainState, curtainOffLeft, curtainRect, heatPeriod, heatYAt, heatRectAt, crustCrossTime, emberlingHop, phxPhase, phxEmberFlightTime, phxEmberVelocity, phxEmberTargetX, gustPeriod, gustStateAt, gustBlowLeft, gustPush, updraftVy, cloudCrossTime, glideRange, updraftBridge, eagPhase, featherFlightTime, featherVelocity, featherTargetX, LIGHT, GUARD, lightRadius, beamPeriod, beamStateAt, beamOffLeft, beamSegments, beamSegRect, beamHitsTarget, guardPhase, guardBeamSegments, NATURE, TREE, vinePeriod, vineStateAt, vineGrow01, vineRectAt, vineSpeed, vineHoldStart, vineCrossTime, nextSeason, seedHop, treePhase, treeSeasonAttack, validateTree, LEVI, leviPhase, leviJetFlightTime, leviJetVelocity, leviJetTargetX, leviHeadBox, validateLeviathan, VG, VO, EST, MOON, gravZoneAt, zoneSwitched, zoneSign, resolveGravSign, gravStepVy, jumpVelocity, jumpCutVy, glideClampVy, coyoteStarts, bounceVy, landingY, headBumpY, sideExempt, stompHit, surfacePlatY, resizedY, outOfWorld, tideSurfaceAt, tideStateAt, tidePeriodOf, tideRiseSpeed, tideZoneAt, tideCurrentAt, medusaTopAt, medusaVMax, medusaXAt, medusaBoxAt, zoneBaseSign, gravZoneOnlySign, gravApplyDecision, gravSwitchBox, canReachGrav, bestReachGrav, validateMoon, CON, FORGE, COLOSSUS, validateForge, validateColossus, forgeGraph, forgeSegments, railBridge, railEntryOk, railExitOk, beltSpeedOf, beltPushOf, pressPeriod, pressStateAt, pressDropAt, pressHeadRectAt, pressRestRect, pressSafeWindow, pressCrossTime, platePeriod, plateStateAt, plateHeat01, plateCrossTime, plateBucketAt, plateHotInBucket, railLen, railPointAt, railClosestS, railDistTo, railSpeedOf, lunarScale, lunarStepVy, lunarJumpHeight, colossusPhase, colossusFistTargetX, colossusSparkTargetX, colossusCoreBox, colossusBellowsBox, colossusSparkFallTime, TAP, FORJA, PRESS, P, VEIL, REFLEXO, portalPairOf, portalCenterX, portalExitFeet, portalStandsOn, portalCorrect, portalBridge, zoneAt, cloneMirrorCx, espelhoGroupActive, espelhoSolidForPlayer, espelhoSolidForClone, prismBox, sentinelDistracted, reflexoPhase, reflexoMirrorCx, reflexoStompBox, reflexoDashCrossTime, veilGraph, validateVeil, validateReflexo, veilSegments, veilCloneReach, veilGroupsAt, ESP, ESPX, POR, ZE, PRI, TIME, SPHINX, flowZoneAt, zoneFlowOf, flowFactorOf, flowFactorAt, flowApplyDecision, jumpRangeFlow, canReachFlow, areiaCrossTime, areiaStateOf, dunePeriod, duneOffsetAt, duneRectAt, duneSpeedOf, scarabSpeedAt, hourglassBox, esfingePhase, esfingeSeqLen, esfingeWaveSpeed, esfingeSequence, esfingeShowCycle, esfingeShowLit, esfingeCoreBox, esfingeWaveCrossTime, AREIA, DUNA, ZF, AMP, ESTATUA, timeGraph, validateTime, validateSphinx, timeRectsOf, timeFallEdge, airtimeToRise, CHOIR, SERAPHIM, choirCycle, notaPhaseAt, notaStateAt, notaSolidAt, notaOnTime, notaCrossTime, bridgeStateAt, bridgeSolidAt, bellBox, luzVy, luzEntryOk, luzExitOk, luzBridge, querSlots, querShiftIndex, querTeleAt, querTargetY, querYRange, tempoFactorAt, seraphimPhase, seraphimMelodyLen, seraphimVolleySpeed, seraphimWaveSpeed, seraphimMelody, seraphimShowCycle, seraphimShowLit, seraphimCoreBox, seraphimVolleyPattern, seraphimVolleySafeZones, seraphimVolleyMaxDist, seraphimVolleyFallTime, seraphimWaveCrossTime, NOTA, PONTE, SINO, SINO_PLAT, LUZ, PAUTA, choirSegments, choirSegSolidAt, choirGraph, validateChoir, validateSeraphim };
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
  let save = normalizeSave({});
  try { save = normalizeSave(JSON.parse(localStorage.getItem(SAVE_KEY) || "{}")); } catch (e) {}
  function persist() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) {} }
  persist(); // grava a migração (chaves de saves antigos, ex.: Golem já vencido)
  let LANG = save.lang;
  const T = (key, vars) => tr(LANG, key, vars);
  function hudPhaseText() {
    if (!G.level) return "";
    if (G.level.bonus) return T("hudBonus", { name: levelName(LANG, G.levelIdx) });
    const ph = phaseOf(G.levelIdx);
    const base = T("hudLevel", { n: localNumber(G.levelIdx), name: levelName(LANG, G.levelIdx) });
    if (ph < 0) return base; // nível ainda fora da cadeia (Fase 7 antes da etapa 6): sem fase no HUD
    return base + " · " + T("phaseTitle", { n: ph + 1, name: phaseName(LANG, ph) });
  }
  function renderFinishText() {
    const f = G.lastFinish; if (!f) return;
    if (f.newKey != null) { // cerimónia da chave
      $("#chave-titulo").textContent = T("keyWon", { n: f.newKey + 1, name: keyName(LANG, f.newKey) });
      $("#chave-sub").textContent = T("keySub", { n: f.newKey + 1 });
      $("#chave-detalhe").textContent = T("detail", { t: f.time.toFixed(1), r: f.rings, total: f.total }) +
        (f.newKey + 1 < 12 ? T("detailNextPhase", { n: f.newKey + 2, name: phaseName(LANG, f.newKey + 1) }) : "");
      return;
    }
    $("#fim-titulo").textContent = f.last ? T("finishBeat") : f.bonus ? T("finishBonus") : T("finishLevel");
    let det = T("detail", { t: f.time.toFixed(1), r: f.rings, total: f.total });
    if (f.last) det += T("detailTotal", { s: f.starsTotal, max: LEVELS.length * 3 });
    else if (f.key != null) {
      det += " · " + T("phaseDone", { n: f.key + 1 });
      if (f.key + 1 < 12) det += T("detailNextPhase", { n: f.key + 2, name: phaseName(LANG, f.key + 1) });
    }
    $("#fim-detalhe").textContent = det;
  }
  function applyLanguage(lang) {
    LANG = normalizeLang(lang);
    save.lang = LANG; persist();
    if (document.documentElement) document.documentElement.lang = LANG === "pt" ? "pt-BR" : "en";
    document.title = T("docTitle");
    document.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = T(el.dataset.i18n); });
    document.querySelectorAll("[data-i18n-html]").forEach((el) => { el.innerHTML = T(el.dataset.i18nHtml); });
    document.querySelectorAll("[data-i18n-aria]").forEach((el) => { if (el.setAttribute) el.setAttribute("aria-label", T(el.dataset.i18nAria)); });
    document.querySelectorAll("[data-card-name]").forEach((el) => { el.textContent = cardName(LANG, el.dataset.cardName); });
    document.querySelectorAll("[data-card-desc]").forEach((el) => { el.textContent = cardDesc(LANG, el.dataset.cardDesc); });
    const bl = $("#btn-idioma"); if (bl) bl.textContent = T("langBtn");
    const total = Object.values(save.stars).reduce((a, b) => a + b, 0);
    $("#menu-estrelas").textContent = total ? T("stars", { n: total, max: LEVELS.length * 3 }) : "";
    const mk = $("#menu-chaves");
    if (mk) mk.textContent = T("keysCount", { n: keysCount(save) });
    if (G.level) $("#hud-fase").textContent = hudPhaseText();
    renderHand(); renderFinishText();
    if (G.screen === "fases") renderFases();
    if (G.screen === "jornada") renderJornada();
  }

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
    bossHit: () => beep(130, 0.25, "sawtooth", 0.07, 55),       // grunhido grave ao pisar
    bossThud: () => beep(72, 0.3, "sine", 0.1, 40),             // estrondo do pisão
    spit: () => beep(420, 0.12, "square", 0.04, 180),
    bossDie: () => { beep(220, 0.5, "sawtooth", 0.07, 40); setTimeout(() => beep(523, 0.14, "triangle", 0.06), 300); setTimeout(() => beep(659, 0.14, "triangle", 0.06), 420); setTimeout(() => beep(784, 0.3, "triangle", 0.06), 540); },
    rain: () => { beep(700, 0.3, "sine", 0.05, 300); beep(520, 0.4, "triangle", 0.04, 240); },
    screech: () => beep(980, 0.22, "sawtooth", 0.06, 1500),
    charge: () => beep(180, 0.1, "square", 0.04, 420),
    launch: () => beep(240, 0.28, "sawtooth", 0.05, 980),
    loopStart: () => beep(320, 0.3, "sine", 0.05, 860),
    loopDone: () => beep(860, 0.18, "sine", 0.05, 1320),
    crystal: () => { beep(880, 0.14, "sine", 0.05, 1320); setTimeout(() => beep(1174, 0.16, "sine", 0.04, 1568), 70); },
    beam: () => beep(1400, 0.16, "sawtooth", 0.035, 700),
    glass: () => { beep(1568, 0.1, "triangle", 0.05, 2093); setTimeout(() => beep(2093, 0.12, "sine", 0.04, 2637), 60); },
    lume: () => { beep(659, 0.2, "sine", 0.05, 988); setTimeout(() => beep(988, 0.24, "sine", 0.04, 1318), 90); },
    florescer: () => { beep(523, 0.18, "sine", 0.05, 784); setTimeout(() => beep(784, 0.22, "sine", 0.04, 1047), 80); },
    season: () => { beep(392, 0.14, "triangle", 0.05, 587); },
    ancora: () => { beep(220, 0.2, "triangle", 0.06, 165); setTimeout(() => beep(330, 0.22, "sine", 0.05, 440), 90); },
    anchorWarn: () => beep(740, 0.1, "sine", 0.035, 660),
    gravSwitch: () => { beep(523, 0.12, "sine", 0.05, 784); setTimeout(() => beep(392, 0.16, "sine", 0.045, 262), 60); },
    root: () => { beep(98, 0.22, "sawtooth", 0.05, 65); },
    leviWarn: () => { beep(392, 0.14, "sine", 0.05, 587); setTimeout(() => beep(392, 0.14, "sine", 0.05, 587), 160); },
    leviFlip: () => { beep(784, 0.16, "sine", 0.055, 392); setTimeout(() => beep(523, 0.22, "sine", 0.05, 262), 90); },
    luar: () => { beep(880, 0.22, "sine", 0.05, 1318); setTimeout(() => beep(1174, 0.26, "sine", 0.04, 1760), 90); },
    lunarWarn: () => beep(988, 0.1, "sine", 0.035, 880),
    bellows: () => { beep(180, 0.16, "triangle", 0.06, 320); setTimeout(() => beep(260, 0.18, "triangle", 0.05, 440), 80); },
    fistWarn: () => { beep(140, 0.14, "sawtooth", 0.05, 220); setTimeout(() => beep(140, 0.14, "sawtooth", 0.05, 220), 170); },
    slam: () => { beep(80, 0.24, "sine", 0.1, 45); beep(160, 0.12, "square", 0.05, 90); },
    sparkWarn: () => { beep(1568, 0.09, "square", 0.03, 2093); setTimeout(() => beep(1568, 0.09, "square", 0.03, 2093), 130); },
    rail: () => beep(1046, 0.12, "sine", 0.04, 1568),
    portal: () => { beep(660, 0.16, "sine", 0.05, 1320); setTimeout(() => beep(990, 0.18, "sine", 0.045, 1980), 60); },
    prism: () => { beep(1174, 0.14, "triangle", 0.05, 1568); setTimeout(() => beep(1568, 0.16, "sine", 0.04, 2093), 70); },
    guia: () => { beep(784, 0.2, "sine", 0.05, 1174); setTimeout(() => beep(1174, 0.24, "sine", 0.045, 1760), 90); },
    guiaWarn: () => beep(1046, 0.1, "sine", 0.035, 932),
    desync: () => { beep(523, 0.2, "sawtooth", 0.045, 262); setTimeout(() => beep(784, 0.16, "sine", 0.05, 1174), 110); },
    echoWarn: () => beep(880, 0.09, "square", 0.03, 1174),
    swapWarn: () => { beep(659, 0.12, "sine", 0.05, 988); setTimeout(() => beep(659, 0.12, "sine", 0.05, 988), 150); },
    shield: () => beep(440, 0.1, "square", 0.04, 330),
    ampulheta: () => { beep(660, 0.12, "sine", 0.05, 990); setTimeout(() => beep(990, 0.16, "sine", 0.045, 1320), 80); },
    areiaBreak: () => beep(180, 0.2, "sawtooth", 0.05, 90),
    estatua: () => { beep(784, 0.12, "sine", 0.05, 1046); setTimeout(() => beep(1046, 0.18, "sine", 0.045, 1318), 80); },
    ondaWarn: () => { beep(220, 0.14, "triangle", 0.06, 196); setTimeout(() => beep(196, 0.2, "triangle", 0.06, 165), 120); },
    onda: () => beep(150, 0.3, "sawtooth", 0.06, 70),
    reflexoCard: () => { beep(1046, 0.12, "sine", 0.05, 1318); setTimeout(() => beep(1318, 0.2, "sine", 0.045, 1568), 90); },
    reflexoWarn: () => { beep(880, 0.09, "sine", 0.035, 880); setTimeout(() => beep(880, 0.09, "sine", 0.035, 880), 140); },
    nota: (n) => beep(CHOIR.NOTE_FREQS[n || 0], 0.28, "sine", 0.035),
    sino: (n) => { const f = CHOIR.NOTE_FREQS[n || 0]; beep(f, 0.5, "sine", 0.06); beep(f * 1.5, 0.4, "sine", 0.035); beep(f * 2, 0.3, "sine", 0.025); },
    tempoCard: () => { beep(880, 0.3, "sine", 0.05, 440); setTimeout(() => beep(659, 0.3, "sine", 0.045, 330), 100); },
    tempoWarn: () => { beep(740, 0.1, "sine", 0.035, 660); setTimeout(() => beep(740, 0.1, "sine", 0.035, 660), 150); },
    volleyWarn: () => { beep(659, 0.12, "triangle", 0.055, 587); setTimeout(() => beep(587, 0.18, "triangle", 0.055, 523), 130); },
    volley: () => { beep(1046, 0.18, "sine", 0.05, 523); beep(784, 0.2, "sine", 0.04, 392); },
    corowaveWarn: () => { beep(523, 0.14, "triangle", 0.06, 466); setTimeout(() => beep(466, 0.2, "triangle", 0.06, 392), 120); },
    corowave: () => beep(392, 0.3, "sine", 0.06, 262),
  };

  // ---------- estado ----------
  const G = {
    screen: "menu", levelIdx: 0, level: null,
    player: null, cam: { x: 0, y: 0 }, time: 0, ringsGot: 0,
    hand: [], cardCd: 0, tempPlats: [], particles: [], keys: {}, paused: false,
    boss: null, serpent: null, phoenix: null, eagle: null, guardian: null, tree: null, leviathan: null, colossus: null, reflexo: null, esfinge: null, serafim: null, rainT: 0, lumeT: 0, bloomT: 0, anchorT: 0, lunarT: 0, guiaT: 0, clone: null, portalCd: 0, reflexoCardT: 0, _cloneCardAxis: 0, _reflexoWarned: false, tempoT: 0, _tempoWarned: false, realTime: 0, finished: false, shake: 0, shakeMag: 0,
  };
  window.__cc = G; // gancho de testes (harness lê o estado do jogo)
  G.startLevel = startLevel; // gancho de testes: entrar em níveis ainda fora da cadeia (Fase 7, etapa 5)
  G.reloadSave = () => { try { save = normalizeSave(JSON.parse(localStorage.getItem(SAVE_KEY) || "{}")); } catch (e) {} }; // gancho de testes: recarregar o save do armazenamento

  function cloneLevel(idx) {
    const L = JSON.parse(JSON.stringify(LEVELS[idx]));
    L.aneis.forEach((r) => { r.got = false; r.respawnT = 0; r.counted = false; });
    L.inimigos.forEach((e) => {
      e.dir = 1; e.x0 = e.x; e.dead = false; e.w = 30; e.h = 26;
      if (e.tipo === "peixe") { e.w = 34; e.h = 22; e.t = ((e.x % 97) / 97) * SERP.FISH_CYCLE; e.py = e.y + 26; e.submerged = true; }
      if (e.tipo === "brasaviva") { e.state = "pausa"; e.t = (e.x % 53) / 53 * FIRE.EMBERLING_PAUSE; e.py = e.y; e.vx = 0; e.vy = 0; e.hopT = 0; e.hopGrav = 0; e.trailT = 0; }
      if (e.tipo === "eco") { e.w = 30; e.h = 30; e.py = e.y; e.spawnT = 0; e.t = (e.x % 61) / 61 * 6.28; }
      if (e.tipo === "semente") { e.state = "pausa"; e.t = (e.x % 47) / 47 * NATURE.SEED_PAUSE; e.py = e.y; e.vx = 0; e.vy = 0; e.hopT = 0; e.hopGrav = 0; }
      if (e.tipo === "sentinela") { e.w = VEIL.SENTINEL_W; e.h = VEIL.SENTINEL_H; e.py = e.y; e.t = (e.x % 41) / 41 * 6.28; e.vuln = false; e.teleT = 0; e.graceT = 0; e.lungeT = 0; }
      if (e.tipo === "escaravelho") { e.w = TIME.SCARAB_W; e.h = TIME.SCARAB_H; e.py = e.y; e.teleT = 0; e.rollA = 0; }
      if (e.tipo === "querubim") { e.w = CHOIR.QUER_W; e.h = CHOIR.QUER_H; e.py = e.y; e.phase = (e.x % 83) / 83 * 6.28; e.coroN = 1; }
    });
    L.pacotes.forEach((p) => (p.cd = 0));
    L.coracoes.forEach((c) => (c.got = false));
    L.checkpoints.forEach((c) => (c.ativo = false));
    L.perigos = L.perigos || []; L.molas = L.molas || []; L.correntes = L.correntes || [];
    L.rampas = L.rampas || []; L.loops = L.loops || []; L.nados = L.nados || [];
    L.cortinas = L.cortinas || [];
    L.cortinas.forEach((c) => { c.shift = 0; c.state = "off"; c.doused = false; });
    L.molas.forEach((m) => (m.cd = 0));
    L._movers = L.plataformas.filter((p) => p.type === "movel");
    L._movers.forEach((m) => { m.x0 = m.x; m.y0 = m.y; m.dxStep = 0; m.dyStep = 0; });
    L._heats = L.plataformas.filter((p) => p.type === "calor");
    L._heats.forEach((m) => { m.x0 = m.x; m.y0 = m.y; m.dxStep = 0; m.dyStep = 0; });
    L._crusts = L.plataformas.filter((p) => p.type === "crosta");
    L._crusts.forEach((c) => { c.y0 = c.y; c.standT = 0; c.sinkY = 0; c.sinking = false; c.gone = false; c.regenT = 0; c.dyStep = 0; });
    L._hasCrusts = L._crusts.length > 0;
    L.rajadas = L.rajadas || []; L.termicas = L.termicas || []; L.dicas = L.dicas || [];
    L._clouds = L.plataformas.filter((pl) => pl.type === "nuvem");
    L._clouds.forEach((c) => { c.y0 = c.y; c.standT = 0; c.sinkY = 0; c.sinking = false; c.gone = false; c.regenT = 0; c.dyStep = 0; });
    // Fase 5: grupos de cristal (interruptores/alvos), feixes e escuridão
    L.escuridoes = L.escuridoes || []; L.interruptores = L.interruptores || [];
    L.feixes = L.feixes || []; L.espelhos = L.espelhos || []; L.alvos = L.alvos || [];
    L.cristaisLuz = L.cristaisLuz || [];
    L.interruptores.forEach((sw) => (sw.cd = 0));
    L.alvos.forEach((t) => (t.lit = false));
    L._groups = {};
    for (const s of L.plataformas) if (s.type === "cristal" || s.type === "porta") L._groups[s.group] = false;
    for (const sw of L.interruptores) L._groups[sw.group] = false;
    for (const t of L.alvos) L._groups[t.group] = false;
    L._crystals = L.plataformas.filter((s) => s.type === "cristal" || s.type === "porta");
    for (const s of L._crystals) {
      s.gone = s.type === "porta" ? false : L._groups[s.group] !== s.activeWhen;
    }
    L._hasGone = L._hasCrusts || L._clouds.length > 0 || L._crystals.length > 0;
    // Fase 6: vinhas que crescem, plataformas de estação e totens
    L.totens = L.totens || [];
    L.totens.forEach((t) => { t.cd = 0; t.touching = false; });
    L._vines = L.plataformas.filter((pl) => pl.type === "vinhaG");
    for (const v of L._vines) {
      v.topY = v.y; v.fullW = v.w; v.boostT = 0; v.dyStep = 0; v.dxStep = 0;
      v.u = (v.phase || 0) * vinePeriod();
      v.s01 = vineGrow01(v, 0);
      const r = vineRectAt(v, v.s01);
      v.y = r.y; v.w = r.w;
    }
    L._seasons = {};
    L._estPlats = L.plataformas.filter((pl) => pl.type === "estacao");
    for (const s of L._estPlats) {
      if (!(s.group in L._seasons)) L._seasons[s.group] = "primavera";
      s.gone = L._seasons[s.group] !== s.season;
    }
    if (L._estPlats.length) L._hasGone = true;
    // Fase 7: zonas de gravidade, cristais, marés e medusas (plumbing;
    // comportamento nas etapas seguintes). Níveis antigos: defaults seguros.
    L.gravZones = L.gravZones || []; L.gravSwitches = L.gravSwitches || [];
    L.tides = L.tides || []; L.medusas = L.medusas || [];
    L._gravZones = L.gravZones;
    L._gravSwitches = L.gravSwitches;
    L._gravSwitches.forEach((sw) => { sw.cd = sw.cd || 0; if (sw.on == null) sw.on = false; sw.touching = false; sw.flashT = 0; });
    L._tides = L.tides;
    L._medusas = L.medusas;
    L._medusas.forEach((m) => { m.dead = false; m.dying = 0; m._box = medusaBoxAt(m, 0); });
    // Fase 8: tapetes, placas-forja, prensas e carris (defaults seguros nos
    // níveis antigos; estado das placas/prensas é função pura do tempo).
    L.railes = L.railes || [];
    L._belts = L.plataformas.filter((pl) => pl.type === "tapete");
    L._plates = L.plataformas.filter((pl) => pl.type === "forja");
    L._presses = L.plataformas.filter((pl) => pl.type === "prensa");
    L._presses.forEach((pr) => { pr.y0 = pr.y; pr.dyStep = 0; pr._state = pressStateAt(pr, 0); });
    L._railes = L.railes;
    // Fase 9: portais, zonas-espelho, prismas e plataformas-espelho (defaults
    // seguros nos níveis antigos). Os grupos dos prismas entram em _groups;
    // as plataformas-espelho saem dos sólidos do jogador até a Estrela Guia
    // (updateVeil gere `gone` por frame: grupo + carta + «pegajosa»).
    L.portais = L.portais || []; L.zonasEspelho = L.zonasEspelho || []; L.prismas = L.prismas || [];
    L._portais = L.portais; L._zonas = L.zonasEspelho; L._prismas = L.prismas;
    L._prismas.forEach((pr) => { pr.cd = 0; pr.touching = false; });
    for (const pr of L._prismas) L._groups[pr.group] = false;
    L._espelhos = L.plataformas.filter((pl) => pl.type === "espelho");
    for (const s of L._espelhos) {
      if (!(s.group in L._groups)) L._groups[s.group] = false;
      s._groupActive = espelhoGroupActive(s, L._groups);
      s._sticky = false;
      s.gone = !espelhoSolidForPlayer(s, L._groups, false, 0, false); // sem Estrela Guia, o espelho não segura a Faísca
    }
    L._swapSide = 0; // arena do Reflexo: lado «real» inicial (esquerdo)
    if (L._espelhos.length) L._hasGone = true;
    // Fase 10: zonas de fluxo, ampulhetas-interruptor, areias, dunas móveis e
    // estátuas da arena (defaults seguros nos níveis antigos)
    L.zonasTempo = L.zonasTempo || []; L.ampulhetas = L.ampulhetas || [];
    L._zonasTempo = L.zonasTempo;
    L._fluxoInv = L._zonasTempo.map(() => false); // zona invertida pela ampulheta?
    L._ampulhetas = L.ampulhetas.map((h) => ({ ...h, cd: 0, touching: false, flashT: 0 }));
    L._areias = L.plataformas.filter((p) => p.type === "areia");
    for (const a of L._areias) { a.standT = 0; a.gone = false; a.regenT = 0; }
    L._dunas = L.plataformas.filter((p) => p.type === "duna");
    for (const d of L._dunas) { d.y0 = d.y; d.u = (d.phase || 0) * TIME.DUNE_PERIOD; d.dyStep = 0; }
    L._estatuas = L.plataformas.filter((p) => p.estatua !== undefined).sort((a, b) => a.x - b.x);
    for (const st of L._estatuas) { st._on = false; st._flashT = 0; }
    if (L._areias.length) L._hasGone = true;
    // Fase 11: notas melódicas/ponte, sinos do coro, colunas de luz, pautas e
    // querubins (defaults seguros nos níveis antigos). O estado das notas é
    // função pura do relógio do mundo (G.time); as pontes vivem do bridgeT
    // de cada sino. `gone` inicial = estado em t=0.
    L.sinos = L.sinos || []; L.colunasLuz = L.colunasLuz || []; L.pautas = L.pautas || [];
    L._notas = L.plataformas.filter((p) => p.type === "nota");
    for (const nt of L._notas) { nt.gone = nt.bridge ? true : !notaSolidAt(nt, 0); nt._state = nt.bridge ? "off" : notaStateAt(nt, 0); }
    L._sinos = L.sinos.map((s) => ({ ...s, bridgeT: 0, cd: 0, touching: false, flashT: 0 }));
    L._colunasLuz = L.colunasLuz;
    L._pautas = L.pautas.map((p) => ({ ...p, got: false }));
    L._sinosArena = L.plataformas.filter((p) => p.sino !== undefined).sort((a, b) => a.x - b.x);
    for (const st of L._sinosArena) { st._on = false; st._flashT = 0; }
    const coroCount = {};
    for (const e of L.inimigos) if (e.tipo === "querubim" && e.coro != null) coroCount[e.coro] = (coroCount[e.coro] || 0) + 1;
    for (const e of L.inimigos) if (e.tipo === "querubim" && e.coro != null) e.coroN = coroCount[e.coro];
    if (L._notas.length) L._hasGone = true;
    return L;
  }

  function drawCard() {
    const deck = availableDeck(keysCount(save));
    let id;
    do { id = deck[Math.floor(Math.random() * deck.length)]; } while (G.hand.includes(id) && deck.length > G.hand.length);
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
      loop: null, charge: 0, charging: false, tilt: 0, ball: false, spinA: 0, onRamp: null, _prevFeet: null,
      surgeT: 0, swimming: false, swimZone: null, swimTide: null, splashT: 0, glideT: 0, glideDashT: 0, grav: 1, _prevZoneSign: 1, _gravPending: false, _pendingSign: null,
      rail: null, railCd: 0, _railMoved: false, flow: 1, _flowPending: false,
    };
    G.cam.x = 0;
    G.finished = false; G.shake = 0; G.rainT = 0; G.lumeT = 0; G.bloomT = 0; G.anchorT = 0; G.leviathan = null; G.colossus = null; G.reflexo = null; G.lunarT = 0;
    G.guiaT = 0; G.clone = null; G.portalCd = 0; G._portalUsed = false;
    G.esfinge = null; G.reflexoCardT = 0; G._cloneCardAxis = 0; G._reflexoWarned = false;
    G._anchorJustOn = false; G._anchorWarned = false; G._lunarGrace = false; G._lunarWarned = false; G._guiaWarned = false;
    G.player.grav = resolveGravSign(G.level, G.player, G); // sinal resolvido no ponto de spawn
    G.player._prevZoneSign = gravZoneOnlySign(G.level, G.player);
    G.player.flow = flowFactorAt(G.level, G.player.x + G.player.w / 2, G.level._fluxoInv); // fluxo resolvido no spawn
    G.player._flowPending = false;
    G.boss = null;
    G.serpent = G.level.boss2 ? makeSerpent() : null;
    G.phoenix = G.level.boss3 ? makePhoenix() : null;
    G.eagle = G.level.boss4 ? makeEagle() : null;
    G.guardian = G.level.boss5 ? makeGuardian() : null;
    if (G.guardian) guardianCyclePack();
    G.tree = G.level.boss6 ? makeTree() : null;
    if (G.tree) treeCyclePack();
    G.leviathan = G.level.boss7 ? makeLeviathan() : null;
    if (G.leviathan) leviathanCyclePack();
    G.colossus = G.level.boss8 ? makeColossus() : null;
    if (G.colossus) colossusCyclePack();
    G.reflexo = G.level.boss9 ? makeReflexo() : null;
    if (G.reflexo) reflexoCyclePack();
    G.esfinge = G.level.boss10 ? makeEsfinge() : null;
    if (G.esfinge) esfingeCyclePack();
    G.serafim = G.level.boss11 ? makeSerafim() : null;
    if (G.serafim) serafimCyclePack();
    G.tempoT = 0; G._tempoWarned = false; G.realTime = 0;
    if (G.level.boss) {
      G.boss = makeBoss(G.level.boss);
      const fl = G.level.plataformas.find((pl) => pl.x === 0 && pl.x + pl.w >= G.level.largura);
      G.boss.floorY = fl ? fl.y : 460;
      G.boss.y = G.boss.floorY - BOSS.H;
    }
    showScreen("game");
    $("#hud-fase").textContent = hudPhaseText();
    updateHud();
  }

  // ---------- entrada ----------
  window.addEventListener("keydown", (e) => {
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space"].includes(e.code)) e.preventDefault();
    G.keys[e.code] = true;
    if (e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW") G.player && (G.player.buffer = PHYS.BUFFER);
    if (e.code === "Digit1") playCard(0);
    if (e.code === "Digit2") playCard(1);
    if (e.code === "Digit3") playCard(2);
    if (e.code === "KeyP" || e.code === "Escape") togglePause();
  });
  window.addEventListener("keyup", (e) => {
    G.keys[e.code] = false;
    if ((e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW") && G.player && !G.player.swimming) {
      G.player.vy = jumpCutVy(G.player.vy, G.player.grav || 1); // pulo de altura variável (espelhado)
    }
  });
  function bindTouch(id, code) {
    const el = $(id);
    if (!el) return;
    el.addEventListener("pointerdown", (e) => { e.preventDefault(); G.keys[code] = true; if (code === "jump") G.player && (G.player.buffer = PHYS.BUFFER); });
    el.addEventListener("pointerup", (e) => { e.preventDefault(); G.keys[code] = false; if (code === "jump" && G.player && !G.player.swimming) G.player.vy = jumpCutVy(G.player.vy, G.player.grav || 1); });
    el.addEventListener("pointerleave", () => { G.keys[code] = false; });
  }
  bindTouch("#btn-esq", "left"); bindTouch("#btn-dir", "right"); bindTouch("#btn-pulo", "jump"); bindTouch("#btn-baixo", "down");

  function inputDir() {
    let d = 0;
    if (G.keys.ArrowLeft || G.keys.KeyA || G.keys.left) d -= 1;
    if (G.keys.ArrowRight || G.keys.KeyD || G.keys.right) d += 1;
    return d;
  }
  function inputDown() { return !!(G.keys.ArrowDown || G.keys.KeyS || G.keys.down); }

  // ---------- cartas em jogo ----------
  function playCard(i) {
    if (G.screen !== "game" || G.paused || !G.player) return;
    if (G.cardCd > 0 || !G.hand[i]) return;
    const id = G.hand[i];
    const p = G.player;
    G.cardCd = 0.35;
    sfx.card();
    if (id === "mola") { p.vy = bounceVy(PHYS.MOLA_JUMP, p.grav || 1); p.onGround = false; burst(p.x + p.w / 2, p.grav < 0 ? p.y : p.y + p.h, "#e2543e", 8); }
    else if (id === "giro") { p.dashT = PHYS.DASH_TIME; burst(p.x + p.w / 2, p.y + p.h / 2, "#3e9be2", 8); }
    else if (id === "anel") { p.rings += 5; sfx.ring(); burst(p.x + p.w / 2, p.y, "#f5b301", 10); }
    else if (id === "brasa") { p.form = "fogo"; p.formT = 8; }
    else if (id === "gota") { p.form = "agua"; p.formT = 8; }
    else if (id === "broto") {
      p.form = "planta"; p.formT = 8;
      G.tempPlats.push({ x: p.x + p.w / 2 - 55, y: surfacePlatY(p, 18, p.grav || 1), w: 110, h: 18, type: "vinha", ttl: 5 });
    } else if (id === "evolucao") {
      p.form = "grande"; p.formT = 10;
      p.y = resizedY(p, 52, p.grav || 1); p.w = 46; p.h = 52; // cresce ancorado na face da superfície
    } else if (id === "correnteza") {
      p.surgeT = SWIM.SURGE_TIME; p.vx = p.face * SWIM.SURGE_SPEED; p.vy = p.grav < 0 ? Math.max(p.vy, -40) : Math.min(p.vy, 40);
      burst(p.x + p.w / 2 - p.face * 12, p.y + p.h / 2, "#39c2ff", 10);
    } else if (id === "chuva") {
      G.rainT = FIRE.RAIN_TIME; // chuva breve: apaga cortinas/escudo e cria crosta na lava
      sfx.rain();
      burst(p.x + p.w / 2, p.y - 30, "#9fd4ff", 12);
    } else if (id === "vendaval") {
      p.glideT = WIND.GLIDE_TIME; p.glideDashT = WIND.GLIDE_DASH_TIME;
      p.vx = p.face * WIND.GLIDE_DASH_SPEED; p.vy = p.grav < 0 ? Math.max(p.vy, 0) : Math.min(p.vy, 0); p.onGround = false; p.standing = null;
      burst(p.x + p.w / 2 - p.face * 12, p.y + p.h / 2, "#aee3ff", 10);
    } else if (id === "lume") {
      G.lumeT = LIGHT.GLOW_TIME; // luz intensa: visão larga e cristais próximos acendem
      sfx.lume();
      lumeActivate();
      burst(p.x + p.w / 2, p.y + p.h / 2, "#c9b8ff", 14);
    } else if (id === "florescer") {
      G.bloomT = NATURE.BLOOM_TIME; // vinhas próximas crescem já + ponte de folhas
      sfx.florescer();
      G.tempPlats.push({ x: p.x + p.w / 2 - NATURE.BLOOM_BRIDGE_W / 2, y: surfacePlatY(p, 18, p.grav || 1), w: NATURE.BLOOM_BRIDGE_W, h: 18, type: "vinha", ttl: NATURE.BLOOM_BRIDGE_TTL });
      bloomActivate();
      burst(p.x + p.w / 2, p.y + p.h / 2, "#a8e063", 14, "spark");
    } else if (id === "ancora") {
      G.anchorT = MOON.ANCHOR_TIME; // gravidade normal 5s + imunidade a correntes
      G._anchorJustOn = true; G._anchorWarned = false; // ativação voluntária aplica já
      sfx.ancora();
      burst(p.x + p.w / 2, p.y + p.h / 2, "#a8c8ff", 12, "spark");
    } else if (id === "luar") {
      G.lunarT = FORGE.LUNAR_TIME; // gravidade lunar 4s: saltos gigantes, queda lenta
      G._lunarGrace = false; G._lunarWarned = false;
      sfx.luar();
      burst(p.x + p.w / 2, p.y + p.h / 2, "#dfe9ff", 12, "spark");
    } else if (id === "estrelaguia") {
      G.guiaT = VEIL.GUIA_TIME; // plataformas-espelho sólidas 6s + portal certo dourado
      G._guiaWarned = false;
      sfx.guia();
      burst(p.x + p.w / 2, p.y + p.h / 2, "#f2c94c", 14, "star");
    } else if (id === "reflexo") {
      G.reflexoCardT = TIME.CLONE_CARD_TIME; // clone espelhado 6s: prime interruptores e apanha anéis
      G._cloneCardAxis = p.x + p.w / 2; // eixo do espelho no ponto de invocação
      G._reflexoWarned = false;
      sfx.reflexoCard();
      burst(p.x + p.w / 2, p.y + p.h / 2, "#b06ae0", 14, "spark");
    } else if (id === "tempo") {
      G.tempoT = CHOIR.TEMPO_TIME; // tempo lento pessoal 4s: o mundo abranda, a Faísca não
      G._tempoWarned = false;
      sfx.tempoCard();
      burst(p.x + p.w / 2, p.y + p.h / 2, "#5db9f2", 14, "spark");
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
  function dust(x, y, n, grav) { // poeira rasteira ao aterrar/virar/pular (grav espelha a saída)
    const g = grav || 1;
    for (let i = 0; i < n; i++) {
      G.particles.push({ x: x + (Math.random() - 0.5) * 26, y: y - 2 * g, vx: (Math.random() - 0.5) * 130, vy: g * (-20 - Math.random() * 50), ttl: 0.32, cor: "#d9c8a8" });
    }
  }
  function approach(v, target, step) {
    return v < target ? Math.min(target, v + step) : Math.max(target, v - step);
  }

  function hurt(fromX) {
    const p = G.player;
    if (p.invuln > 0 || p.dashT > 0 || p.surgeT > 0 || p.glideDashT > 0) return;
    if (p.rail) { p.rail = null; p.railCd = 0.35; } // dano larga o carril
    if (p.shield) { p.shield = false; p.invuln = 1.2; sfx.card(); updateHud(); return; }
    sfx.hurt();
    if (p.rings > 0) { burst(p.x + p.w / 2, p.y, "#f5b301", 12); p.rings = 0; }
    else { p.hearts -= 1; }
    p.invuln = 1.4;
    p.vx = (p.x + p.w / 2 < fromX ? -1 : 1) * 260;
    p.vy = bounceVy(380, p.grav || 1); // knockback para longe da superfície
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
    // ponto de retorno sempre válido (nunca propagar NaN para a posição)
    if (!p.spawn || !Number.isFinite(p.spawn.x) || !Number.isFinite(p.spawn.y)) {
      p.spawn = { x: G.level.inicio.x, y: G.level.inicio.y };
    }
    p.x = p.spawn.x; p.y = p.spawn.y; p.vx = 0; p.vy = 0; p.invuln = 1.5;
    p.loop = null; p.onGround = false; p.standing = null; p.rail = null; p.railCd = 0;
    // arena do Colosso: respawn limpo (foles apagados, sem punho/faíscas)
    if (G.colossus && !G.colossus.dead) {
      G.colossus.state = "idle"; G.colossus.t = 1.6; G.colossus.fist = null; G.colossus.sparks = [];
      G.colossus.bellows.forEach((b) => (b.litT = 0));
    }
    // arena do Leviatã: o respawn repõe a gravidade normal e cancela a
    // inversão pendente (decisão §6.5 do brief da Fase 7)
    if (G.leviathan && !G.leviathan.dead) {
      G.leviathan.gravSign = 1;
      G.leviathan.state = "submerso"; G.leviathan.t = 1.2; G.leviathan.jets = [];
      G.leviathan.headY = LEVI.WATER_Y + 40;
    }
    // arena do Reflexo: respawn limpo (espelha de novo, sem ecos nem dash)
    if (G.reflexo && !G.reflexo.dead) {
      G.reflexo.state = "espelha"; G.reflexo.echoes = []; G.reflexo.dashT = 0;
      G.reflexo.x = reflexoMirrorCx(p.spawn.x + p.w / 2) - REFLEXO.W / 2;
      G.reflexo.y = REFLEXO.FLOOR_Y - REFLEXO.H; G.reflexo.vx = 0; G.reflexo.vy = 0;
      G.reflexo.surgeT = REFLEXO.SURGE_PERIOD;
    }
    // arena da Esfinge: respawn limpo (sequência nova a mostrar, sem ondas)
    if (G.esfinge && !G.esfinge.dead) {
      G.esfinge.state = "mostra"; G.esfinge.progress = 0; G.esfinge.waves = [];
      G.esfinge.seq = esfingeSequence(Math.random, esfingeSeqLen(G.esfinge.hp));
      G.esfinge.showT = 0; G.esfinge.t = 0; G.esfinge.invulnT = 0;
      for (const st of G.level._estatuas || []) st._on = false;
    }
    // arena do Serafim: respawn limpo (melodia nova a mostrar, sem rajadas)
    if (G.serafim && !G.serafim.dead) {
      G.serafim.state = "mostra"; G.serafim.progress = 0; G.serafim.notes = []; G.serafim.waves = [];
      G.serafim.melody = seraphimMelody(Math.random, seraphimMelodyLen(G.serafim.hp));
      G.serafim.showT = 0; G.serafim.t = 0; G.serafim.invulnT = 0; G.serafim.atkT = SERAPHIM.ATK_PERIOD;
      G.serafim.coreY = SERAPHIM.CORE_CLOSED_Y;
      for (const st of G.level._sinosArena || []) st._on = false;
    }
    G.clone = null; G.portalCd = 0; // o clone reforma na zona; portais livres
    p.grav = resolveGravSign(G.level, p, G); // sinal resolvido no ponto de spawn
    p._prevZoneSign = gravZoneOnlySign(G.level, p); p._gravPending = false; p._pendingSign = null;
    p.flow = flowFactorAt(G.level, p.x + p.w / 2, G.level._fluxoInv); p._flowPending = false;
    G.cam.x = Math.max(0, p.x - VW / 2);
  }

  function gameOver() {
    G.screen = "over";
    showScreen("over");
  }

  function finishLevel() {
    if (G.finished) return;
    G.finished = true;
    const L = G.level;
    const total = L.aneis.length;
    const pct = total ? G.ringsGot / total : 1;
    let stars = 1;
    if (pct >= 0.7 && G.realTime <= L.par) stars = 3;
    else if (pct >= 0.4 || G.realTime <= L.par * 1.5) stars = 2;
    save.stars[G.levelIdx] = Math.max(save.stars[G.levelIdx] || 0, stars);
    const chain = chainLevels(), pos = chainPos(G.levelIdx);
    if (pos >= 0) save.unlocked = Math.max(save.unlocked, Math.min(chain.length, pos + 2));
    const key = keyForLevel(G.levelIdx);
    let newKey = null;
    if (key !== null && !save.keys[key]) { save.keys[key] = true; newKey = key; } // chefe vencido → Chave
    persist();
    sfx.flag();
    if (newKey !== null) sfx.bossDie();
    const last = save.seal && pos === chain.length - 1; // Selo da 13ª Fita (Fase Celestial)
    G.lastFinish = { last, bonus: !!L.bonus, newKey, key, time: G.realTime, rings: G.ringsGot, total, starsTotal: Object.values(save.stars).reduce((a, b) => a + b, 0) };
    // estrelas a aparecer uma a uma (animação CSS)
    const starsHtml = [0, 1, 2].map((i) =>
      i < stars ? `<span class="estrela-pop" style="animation-delay:${(i * 0.22).toFixed(2)}s">★</span>` : '<span class="estrela-vazia">☆</span>'
    ).join("");
    $("#fim-estrelas").innerHTML = starsHtml;
    const ce = $("#chave-estrelas"); if (ce) ce.innerHTML = starsHtml;
    confetti(newKey !== null || last ? 150 : 42);
    renderFinishText();
    renderFases();
    if (newKey !== null) { // cerimónia da chave
      $("#btn-chave-continuar").style.display = nextInChain(G.levelIdx) !== null ? "" : "none";
      G.screen = "chave";
      showScreen("chave");
      return;
    }
    $("#btn-proxima").style.display = nextInChain(G.levelIdx) !== null ? "" : "none";
    G.screen = "fim";
    showScreen("fim");
  }

  function nextInChain(idx) {
    const chain = chainLevels(), pos = chainPos(idx);
    return pos >= 0 && pos + 1 < chain.length ? chain[pos + 1] : null;
  }

  // ---------- física / atualização ----------
  function solids() {
    // crostas afundadas saem dos sólidos até regenerarem
    const base = G.level._hasGone ? G.level.plataformas.filter((s) => !s.gone) : G.level.plataformas;
    if (!G.tempPlats.length) return base;
    if (G._sc && G._scLevel === G.level && G._scLen === G.tempPlats.length && G._scBase === base.length) return G._sc;
    G._sc = base.concat(G.tempPlats);
    G._scLevel = G.level; G._scLen = G.tempPlats.length; G._scBase = base.length;
    return G._sc;
  }
  function overlap(a, b) { return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y; }

  function update(dt) {
    if (G.screen !== "game" || G.paused) return;
    const p = G.player, L = G.level;
    // Fase 11: G.time é o relógio do MUNDO (inimigos, perigos, ciclos e
    // chefes); G.realTime é o relógio real (par/estrelas honestos). A carta
    // Tempo abranda o mundo para 0,5× sem tocar na Faísca (pdt). Sem Tempo
    // ativo, wdt === dt e G.time === G.realTime: trajetórias antigas intactas.
    G.realTime += dt;
    const wdt = dt * tempoFactorAt(G.tempoT);
    G.time += wdt;
    p._jumpedNow = false;
    // Fase 10: fluxo temporal — dentro de uma zona, a Faísca integra com
    // dt × fator (a trajetória do pulo é idêntica; só muda o tempo real de
    // reação). O fator novo só aplica ao pousar: nunca muda a meio de salto.
    {
      const target = flowFactorAt(L, p.x + p.w / 2, L._fluxoInv);
      const dec = flowApplyDecision(p.flow == null ? target : p.flow, target, p.onGround);
      p.flow = dec.flow; p._flowPending = dec.pending;
    }
    const pdt = dt * p.flow; // relógio da Faísca (fora de zonas: pdt === dt)
    if (G.shake > 0) G.shake -= dt;
    if (G.cardCd > 0) G.cardCd -= dt;
    if (p.invuln > 0) p.invuln -= pdt;
    if (p.buffer > 0) p.buffer -= pdt;
    if (p.coyote > 0) p.coyote -= pdt;
    if (p.boostT > 0) p.boostT -= pdt;
    if (p.surgeT > 0) p.surgeT -= pdt;
    if (G.anchorT > 0) { // Âncora (Fase 7): força gravidade normal; telégrafo no último segundo
      G.anchorT -= dt;
      if (G.anchorT <= MOON.ANCHOR_WARN && G.anchorT > 0 && !G._anchorWarned) { G._anchorWarned = true; sfx.anchorWarn(); }
      if (G.anchorT < 0) G.anchorT = 0;
    }
    // nado: dentro de uma zona de água profunda (pés abaixo da superfície);
    // as marés derivam a zona de tideSurfaceAt(G.time) a cada passo
    const wasSwimming = p.swimming;
    p.swimZone = null; p.swimTide = null;
    for (const z of L.nados) {
      if (p.x + p.w > z.x && p.x < z.x + z.w && p.y + p.h > z.y + 10 && p.y < z.y + z.h) { p.swimZone = z; break; }
    }
    if (!p.swimZone) for (const td of L._tides || []) {
      const z = tideZoneAt(td, G.time);
      if (z.h > 0 && p.x + p.w > z.x && p.x < z.x + z.w && p.y + p.h > z.y + 10 && p.y < z.y + z.h) { p.swimZone = z; p.swimTide = td; break; }
    }
    // «submerso de pé»: a vau até WADE_MAX anda-se; mais fundo, o nado engata
    // mesmo apoiado (a maré a subir sobre quem está no fundo), com flutuação.
    if (p.swimZone) {
      const submergedStanding = p.onGround && p.y + p.h > p.swimZone.y + MOON.WADE_MAX;
      p.swimming = !p.onGround || submergedStanding;
      if (p.swimming && !wasSwimming && submergedStanding) {
        p.vy = Math.min(p.vy, -MOON.SWIM_BUOY); // pequeno impulso de flutuação ao engatar
        burst(p.x + p.w / 2, p.swimZone.y + 6, "#bfe8ff", 5);
      }
    } else p.swimming = false;
    // gravidade deste passo: inversão adiada (cristal/chefe/expiração da
    // Âncora só aplicam ao pousar; fronteira de zona e ativação da Âncora já)
    {
      const zoneSignNow = gravZoneOnlySign(L, p);
      const targetSign = resolveGravSign(L, p, G);
      const dec = gravApplyDecision(p._prevZoneSign == null ? zoneSignNow : p._prevZoneSign, zoneSignNow, targetSign, p.grav || 1, p.onGround, G._anchorJustOn);
      p.grav = dec.sign; p._gravPending = dec.pending; p._pendingSign = dec.pending ? targetSign : null;
      p._prevZoneSign = zoneSignNow;
      G._anchorJustOn = false;
    }
    if (p.splashT > 0) p.splashT -= pdt;
    if (p.loopCd > 0) p.loopCd -= pdt;
    if (p.formT > 0) {
      p.formT -= pdt;
      if (p.formT <= 0) {
        if (p.form === "grande") { p.y = resizedY(p, PHYS.PLAYER_H, p.grav || 1); p.w = PHYS.PLAYER_W; p.h = PHYS.PLAYER_H; }
        p.form = null;
      }
    }
    G.tempPlats = G.tempPlats.filter((t) => (t.ttl -= dt) > 0);
    if (G.lumeT > 0) G.lumeT -= dt; // Lume (carta): luz intensa temporária
    if (G.guiaT > 0) { // Estrela Guia (Fase 9): espelhos sólidos; pisca antes de expirar
      G.guiaT -= dt;
      if (G.guiaT <= VEIL.GUIA_WARN && G.guiaT > 0 && !G._guiaWarned) { G._guiaWarned = true; sfx.guiaWarn(); }
      if (G.guiaT < 0) G.guiaT = 0;
    }
    if (G.portalCd > 0) G.portalCd -= dt;
    if (G.reflexoCardT > 0) { // Reflexo (Fase 10): clone temporário; pisca antes de expirar
      G.reflexoCardT -= dt;
      if (G.reflexoCardT <= TIME.CLONE_CARD_WARN && G.reflexoCardT > 0 && !G._reflexoWarned) { G._reflexoWarned = true; sfx.reflexoWarn(); }
      if (G.reflexoCardT < 0) G.reflexoCardT = 0;
    }
    if (G.tempoT > 0) { // Tempo (Fase 11): mundo a 0,5×; telégrafo no último 1,0s
      G.tempoT -= dt;
      if (G.tempoT <= CHOIR.TEMPO_WARN && G.tempoT > 0 && !G._tempoWarned) { G._tempoWarned = true; sfx.tempoWarn(); }
      if (G.tempoT < 0) G.tempoT = 0;
    }
    // chuva (carta): apaga cortinas/escudo da fénix e arrefece a lava em crosta
    if (G.rainT > 0) {
      G.rainT -= dt;
      const pcx = p.x + p.w / 2, zx = pcx - FIRE.RAIN_W / 2;
      for (const hz of L.perigos) {
        if (hz.tipo !== "lava") continue;
        const ox = Math.max(zx, hz.x), ox2 = Math.min(zx + FIRE.RAIN_W, hz.x + hz.w);
        if (ox2 - ox < 40) continue;
        let rc = G.tempPlats.find((t) => t.rainCrust && t.hz === hz);
        if (!rc) {
          rc = { x: ox, y: hz.y + 2, w: ox2 - ox, h: 14, type: "crosta", surface: null, rainCrust: true, hz, ttl: FIRE.RAIN_CRUST_TTL };
          G.tempPlats.push(rc);
          burst(ox + (ox2 - ox) / 2, hz.y + 6, "#d8e8f0", 10);
        }
        rc.x = ox; rc.w = ox2 - ox; rc.ttl = FIRE.RAIN_CRUST_TTL; // renova enquanto chove
      }
      if (G.phoenix) {
        G.phoenix.embers = G.phoenix.embers.filter((e) => !(e.x > zx && e.x < zx + FIRE.RAIN_W)); // chuva apaga brasas
        if (G.phoenix.state === "pousa" && G.phoenix.shield && Math.abs(G.phoenix.x - pcx) < FIRE.RAIN_W / 2 + 40) dousePhoenix();
      }
    }
    L.pacotes.forEach((pk) => { if (pk.cd > 0) pk.cd -= dt; });
    // anéis com respawn (arena do chefe): voltam passado o tempo
    for (const r of L.aneis) {
      if (r.got && r.respawnT > 0) { r.respawnT -= dt; if (r.respawnT <= 0) r.got = false; }
    }
    // plataformas móveis: posição determinística por tempo; transportam quem está em cima
    for (const m of L._movers) {
      const s = pingpong((G.time + (m.phase || 0) * m.period) / m.period);
      const nx = m.x0 + (m.dx || 0) * s, ny = m.y0 + (m.dy || 0) * s;
      m.dxStep = nx - m.x; m.dyStep = ny - m.y; m.x = nx; m.y = ny;
    }
    if (p.standing && p.standing.type === "movel") { p.x += p.standing.dxStep || 0; p.y += p.standing.dyStep || 0; }
    // plataformas de calor: ciclo determinístico (sobe com jato, desce devagar)
    for (const m of L._heats) {
      const ny = m.y0 + heatYAt(m, G.time);
      m.dyStep = ny - m.y; m.y = ny; m.dxStep = 0;
      if (m.dyStep < -0.4 && Math.random() < 0.5) { // jato térmico a subir
        G.particles.push({ x: m.x + 8 + Math.random() * (m.w - 16), y: m.y + m.h + 6, vx: (Math.random() - 0.5) * 30, vy: 90 + Math.random() * 60, ttl: 0.3, cor: "#ffb03d", kind: "spark" });
      }
    }
    if (p.standing && p.standing.type === "calor") { p.y += p.standing.dyStep || 0; }
    // Fase 8: prensas-martelo descem/subem em ciclo; quem está no topo viaja
    for (const pr of L._presses || []) {
      const ny = pr.y0 + pressDropAt(pr, G.time);
      pr.dyStep = ny - pr.y; pr.y = ny;
    }
    if (p.standing && p.standing.type === "prensa") { p.y += p.standing.dyStep || 0; }
    // Fase 10: dunas móveis sobem/descem em ciclo lento no fluxo local e
    // transportam quem está em cima (como calor/prensas)
    for (const d of L._dunas || []) {
      d.u += wdt * flowFactorAt(L, d.x + d.w / 2, L._fluxoInv);
      const ny = d.y0 + duneOffsetAt(d, d.u);
      d.dyStep = ny - d.y; d.y = ny;
      if (d.dyStep < -0.2 && Math.random() < 0.3) { // grãos de areia a escorrer na subida
        G.particles.push({ x: d.x + 10 + Math.random() * (d.w - 20), y: d.y + d.h + 4, vx: (Math.random() - 0.5) * 24, vy: 60 + Math.random() * 40, ttl: 0.3, cor: "#e8cf8f", kind: "spark" });
      }
    }
    if (p.standing && p.standing.type === "duna") { p.y += p.standing.dyStep || 0; }
    // crostas temporárias: afundam com o peso e regeneram
    for (const c of L._crusts) {
      if (c.gone) {
        c.regenT -= wdt;
        if (c.regenT <= 0) { c.gone = false; c.sinking = false; c.sinkY = 0; c.standT = 0; c.y = c.y0; c.dyStep = 0; burst(c.x + c.w / 2, c.y0 + 8, "#ff8a3d", 6); }
        continue;
      }
      if (!c.temp) continue;
      if (p.standing === c && p.onGround) c.standT += wdt; else c.standT = Math.max(0, c.standT - wdt * 2);
      if (c.sinking) {
        c.sinkY += 95 * wdt;
        if (c.sinkY > FIRE.CRUST_SINK_DEPTH) {
          c.gone = true; c.regenT = FIRE.CRUST_REGEN;
          if (p.standing === c) p.standing = null;
          burst(c.x + c.w / 2, c.y0 + 10, "#ffb03d", 10);
        }
      } else if (c.standT >= FIRE.CRUST_SINK) c.sinking = true;
      const ny = c.y0 + c.sinkY;
      c.dyStep = ny - c.y; c.y = ny;
    }
    if (p.standing && p.standing.type === "crosta") { p.y += p.standing.dyStep || 0; }
    // nuvens temporárias: dissipam devagar sob os pés e regeneram
    for (const c of L._clouds) {
      if (c.gone) {
        c.regenT -= wdt;
        if (c.regenT <= 0) { c.gone = false; c.sinking = false; c.sinkY = 0; c.standT = 0; c.y = c.y0; c.dyStep = 0; burst(c.x + c.w / 2, c.y0 + 8, "#eaf7ff", 6); }
        continue;
      }
      if (!c.temp) continue;
      if (p.standing === c && p.onGround) c.standT += wdt; else c.standT = Math.max(0, c.standT - wdt * 2);
      if (c.sinking) {
        c.sinkY += 70 * wdt;
        if (c.sinkY > WIND.CLOUD_SINK_DEPTH) {
          c.gone = true; c.regenT = WIND.CLOUD_REGEN;
          if (p.standing === c) p.standing = null;
          burst(c.x + c.w / 2, c.y0 + 8, "#eaf7ff", 8);
        }
      } else if (c.standT >= WIND.CLOUD_STAND) c.sinking = true;
      const ny = c.y0 + c.sinkY;
      c.dyStep = ny - c.y; c.y = ny;
    }
    if (p.standing && p.standing.type === "nuvem") { p.y += p.standing.dyStep || 0; }
    // Fase 10: plataformas de areia tremem sob os pés (aviso ≥0,6s),
    // desmoronam aos 1,2s em pé e regeneram em 2,5s — relógio no fluxo
    // local (em tempo lento há mais tempo real para atravessar; só o peso da
    // Faísca conta: o clone é um reflexo sem peso)
    for (const a of L._areias || []) {
      const adt = wdt * flowFactorAt(L, a.x + a.w / 2, L._fluxoInv);
      if (a.gone) {
        a.regenT -= adt;
        if (a.regenT <= 0) { a.gone = false; a.standT = 0; burst(a.x + a.w / 2, a.y + 6, "#e8cf8f", 6); }
        continue;
      }
      if (p.standing === a && p.onGround) a.standT += adt; else a.standT = Math.max(0, a.standT - adt * 2);
      if (a.standT >= TIME.AREIA_CRUMBLE) {
        a.gone = true; a.regenT = TIME.AREIA_REGEN; a.standT = 0;
        if (p.standing === a) { p.standing = null; p.onGround = false; }
        sfx.areiaBreak(); burst(a.x + a.w / 2, a.y + 8, "#e8cf8f", 10);
      }
    }
    if (p.glideDashT > 0) p.glideDashT -= pdt;
    if (p.glideT > 0 && !p.onGround) p.glideT -= pdt;
    for (const m of L.molas) { if (m.cd > 0) m.cd -= dt; }

    const dir = inputDir();
    const speed = PHYS.SPEED * (p.boostT > 0 ? 1.7 : 1) * (p.swimming ? SWIM.SPEED_MULT : 1);
    if (p.loop) {
      updateLoop(pdt); // na pista do loop: física paramétrica própria
    } else {
    // arranque carregado: parado com ↓, toque pulo para carregar, solte ↓ para lançar
    if (p.charging) {
      if (!inputDown() && p.onGround) {
        p.vx = p.face * spindashSpeed(p.charge);
        p.charging = false; p.charge = 0;
        sfx.launch(); burst(p.x + p.w / 2, p.y + p.h - 4, "#ffd54d", 12, "spark");
      } else if (!p.onGround || p.grav < 0) { p.charging = false; p.charge = 0; } // arranque desativado invertido
      else {
        p.charge = Math.min(1, p.charge + pdt / SONIC.CHARGE_TIME);
        if (p.buffer > 0) { p.charge = Math.min(1, p.charge + 0.3); p.buffer = 0; sfx.charge(); }
        if (dir !== 0) p.face = dir;
        p.vx = 0;
        if (Math.random() < 0.55) G.particles.push({ x: p.x + p.w / 2 - p.face * 16, y: p.y + p.h - 6, vx: -p.face * (60 + Math.random() * 90), vy: -20 - Math.random() * 50, ttl: 0.3, cor: "#ffd54d", kind: "spark" });
      }
    } else if (inputDown() && p.onGround && p.grav > 0 && Math.abs(p.vx) < 80 && p.dashT <= 0) {
      p.charging = true; p.charge = 0.25; p.vx = 0; p.buffer = 0;
    }
    if (p.glideDashT > 0) {
      p.charging = false;
      p.vx = p.face * WIND.GLIDE_DASH_SPEED;
      p.vy = approach(p.vy, 0, 1600 * pdt);
      G.particles.push({ x: p.x + p.w / 2, y: p.y + p.h / 2, vx: 0, vy: 0, ttl: 0.24, cor: "#aee3ff", ghost: true, r: p.w * 0.5 });
    } else if (p.surgeT > 0) {
      p.charging = false;
      p.vx = p.face * SWIM.SURGE_SPEED;
      p.vy = approach(p.vy, 0, 900 * pdt);
      G.particles.push({ x: p.x + p.w / 2, y: p.y + p.h / 2, vx: 0, vy: 0, ttl: 0.24, cor: "#39c2ff", ghost: true, r: p.w * 0.5 });
    } else if (p.dashT > 0) {
      p.charging = false;
      p.dashT -= pdt;
      p.vx = p.face * PHYS.DASH_SPEED;
      p.vy = 0;
      // rasto do dash: fantasmas que desvanecem
      G.particles.push({ x: p.x + p.w / 2, y: p.y + p.h / 2, vx: 0, vy: 0, ttl: 0.24, cor: "#3e9be2", ghost: true, r: p.w * 0.5 });
    } else {
      // aceleração com arranque/paragem rápidos e viragem instantânea
      // sobre gelo: arranque mole, travagem longa (desliza) e viragem larga
      // com momentum (acima da velocidade base): o excesso decai suavemente
      const onIce = p.onGround && p.standing && p.standing.surface === "gelo";
      const target = dir * speed;
      const reversing = dir !== 0 && Math.sign(p.vx) === -dir && Math.abs(p.vx) > 30;
      const excess = Math.abs(p.vx) > speed && (dir === 0 || Math.sign(p.vx) === dir);
      let rate;
      if (p.charging) rate = 0;
      else if (p.onGround && onIce) rate = dir !== 0 ? MECH.ICE_ACCEL * (reversing ? MECH.ICE_TURN : 1) : MECH.ICE_DECEL;
      else if (p.onGround && excess) rate = SONIC.MOMENTUM_DECAY;
      else if (p.onGround) rate = dir !== 0 ? PHYS.ACCEL_GROUND * (reversing ? PHYS.TURN_MULT : 1) : PHYS.DECEL_GROUND;
      else if (excess) rate = 140; // no ar, o momentum quase não se perde
      else rate = PHYS.ACCEL_AIR * (reversing ? 1.6 : 1);
      if (reversing && p.onGround && Math.abs(p.vx) > 160) dust(p.x + p.w / 2, p.grav < 0 ? p.y : p.y + p.h, 3, p.grav);
      p.vx = approach(p.vx, target, rate * pdt);
      if (p.onGround && p.onRamp && p.grav > 0 && !p.charging) { // gravidade tangencial da rampa (só gravidade normal)
        const a = slopeAccel(p.onRamp);
        p.vx += a * pdt;
        if (Math.abs(p.vx) > SONIC.MOMENTUM_MAX && Math.sign(p.vx) === Math.sign(a)) p.vx = Math.sign(p.vx) * SONIC.MOMENTUM_MAX;
      }
      if (dir !== 0) p.face = dir;
      p.runT += Math.abs(p.vx) * pdt * 0.06; // animação sincronizada com a velocidade real
      // rasto de faíscas ao correr depressa / forma de fogo (só visual)
      p.trailT = (p.trailT || 0) - pdt;
      if (p.trailT <= 0 && ((p.onGround && Math.abs(p.vx) > 280) || p.form === "fogo")) {
        p.trailT = 0.045;
        G.particles.push({ x: p.x + p.w / 2 - p.face * 14, y: p.y + p.h - 6, vx: -p.vx * 0.25, vy: -30 - Math.random() * 40, ttl: 0.35, cor: p.form === "fogo" ? "#ff8a3d" : "#ffd54d", kind: "spark" });
      }
      if (p.rail) {
        p.vy = 0; // o carril de íman segura a Faísca (viagem tratada no eixo X)
      } else if (p.swimming) {
        p.vy += PHYS.GRAV * SWIM.GRAV_MULT * pdt;
        if (p.vy > SWIM.MAX_SINK) p.vy = SWIM.MAX_SINK;
      } else if (G.lunarT > 0 || G._lunarGrace) {
        p.vy = lunarStepVy(p.vy, p.grav, pdt); // Luar: magnitude reduzida nos dois sentidos
      } else {
        p.vy = gravStepVy(p.vy, p.grav, pdt); // gravidade espelhada (grav=1: idêntico ao original)
      }
      // planar do Vendaval: segurar o pulo cai devagar
      const holdingJump = !!(G.keys.Space || G.keys.ArrowUp || G.keys.KeyW || G.keys.jump);
      if (p.glideT > 0 && holdingJump && !p.onGround && p.vy * p.grav > WIND.GLIDE_FALL) {
        p.vy = glideClampVy(p.vy, p.grav); // planar: teto de queda na direção da gravidade
        if (Math.random() < 0.5) G.particles.push({ x: p.x + p.w / 2 - p.face * 16, y: p.grav < 0 ? p.y + 4 : p.y + p.h - 4, vx: -p.vx * 0.2, vy: 24 * p.grav, ttl: 0.3, cor: "#aee3ff", kind: "spark" });
      }
      // térmicas: a coluna de ar quente sobe o jogador (só com gravidade normal)
      if (p.grav > 0) for (const t of L.termicas) {
        if (p.x + p.w > t.x && p.x < t.x + t.w && p.y + p.h > t.y && p.y < t.y + t.h) {
          // em pé dentro da coluna também levanta (sem exigir pulo preciso)
          p.vy = p.onGround ? Math.min(p.vy, -140) : updraftVy(p.vy, pdt);
          if (Math.random() < 0.4) G.particles.push({ x: t.x + Math.random() * t.w, y: p.y + p.h + 4, vx: 0, vy: -120, ttl: 0.35, cor: "#dff4ff", kind: "spark" });
          break;
        }
      }
      // colunas de luz (Fase 11): elevam suavemente; entrada/saída com salto,
      // nunca prendem (a deriva lateral sai sempre; no topo, cai-se de volta)
      if (p.grav > 0 && !p.swimming) for (const c of L._colunasLuz || []) {
        if (p.x + p.w > c.x && p.x < c.x + c.w && p.y + p.h > c.y && p.y < c.y + c.h) {
          p.vy = p.onGround ? Math.min(p.vy, -140) : luzVy(p.vy, pdt);
          if (Math.random() < 0.45) G.particles.push({ x: c.x + Math.random() * c.w, y: p.y + p.h + 2, vx: 0, vy: -90 - Math.random() * 60, ttl: 0.4, cor: "#ffe9a8", kind: "spark" });
          break;
        }
      }
    }
    if (p.squash) p.squash *= Math.pow(0.0001, pdt); // decai depressa para 0
    if (Math.abs(p.squash || 0) < 0.01) p.squash = 0;

    if (p.rail && p.buffer > 0) { // saltar do carril quando quiser
      p.rail = null; p.railCd = 0.35; p._railMoved = false;
      p.vy = jumpVelocity(p.grav, 0); p.buffer = 0; p.squash = -0.14; sfx.jump();
      dust(p.x + p.w / 2, p.grav < 0 ? p.y : p.y + p.h, 4, p.grav);
    } else if (p.swimming && p.buffer > 0) { // braçada: toque pulo para subir; junto à superfície, salta para fora
      const z = p.swimZone;
      p.vy = p.y + p.h < z.y + 46 ? -SWIM.LEAP : -SWIM.STROKE;
      p.buffer = 0; p.squash = -0.1; sfx.jump();
      burst(p.x + p.w / 2, Math.min(p.y + p.h, z.y + 8), "#bfe8ff", 5);
    } else if (!p.charging && p.buffer > 0 && (p.onGround || p.coyote > 0)) {
      p.vy = jumpVelocity(p.grav, p.onRamp && p.grav > 0 ? launchBoost(p.vx, p.onRamp) : 0); // rampa a subir lança (só gravidade normal)
      p.onGround = false; p.coyote = 0; p.buffer = 0; p.squash = -0.14; sfx.jump(); p._jumpedNow = true; // o clone espelha este pulo (Fase 9)
      dust(p.x + p.w / 2, p.grav < 0 ? p.y : p.y + p.h, 4, p.grav);
    }

    // Fase 8: viagem no carril de íman (posição ditada pelo segmento; segurar
    // contra abranda a 40%, nunca inverte; no fim larga com impulso)
    p._railMoved = false;
    if (p.rail) {
      const r = p.rail.r;
      const dirX = Math.sign(r.x2 - r.x1) || 1;
      const slow = dir !== 0 && dir !== dirX ? 0.4 : 1;
      p.rail.s += railSpeedOf(r) * slow * pdt;
      const len = railLen(r);
      if (p.rail.s >= len) {
        p.rail = null; p.railCd = 0.35;
        p.vx = dirX * railSpeedOf(r); p.vy = 0;
      } else {
        const pt = railPointAt(r, p.rail.s);
        p.x = pt.x - p.w / 2; p.y = pt.y - p.h;
        p.vx = dirX * railSpeedOf(r) * slow; p.vy = 0;
        p.onGround = false; p.standing = null; p._railMoved = true;
        if (Math.random() < 0.3) G.particles.push({ x: pt.x, y: pt.y, vx: -p.vx * 0.2, vy: 30, ttl: 0.25, cor: "#ffe27a", kind: "spark" });
      }
    }
    // eixo X
    if (!p._railMoved) p.x += p.vx * pdt;
    if (p.x < 0) p.x = 0;
    if (p.x > L.largura - p.w) p.x = L.largura - p.w;
    for (const s of p._railMoved ? [] : solids()) {
      if (!overlap(p, s)) continue;
      if (interactBarrier(s)) continue;
      if (sideExempt(p, s, p.grav)) continue; // apoiado na face da superfície (ou a descer uma rampa): não bloqueia de lado
      if (p.vx > 0) p.x = s.x - p.w; else if (p.vx < 0) p.x = s.x + s.w;
    }
    // rajadas de vento: empurram durante o sopro (dash atravessa)
    for (const g of L.rajadas) {
      g.state = gustStateAt(g, G.time);
      if (g.state !== "blow" || p.glideDashT > 0 || p.dashT > 0) continue;
      if (overlap(p, g)) {
        p.x += gustPush(g, p.onGround) * wdt;
        if (p.x < 0) p.x = 0;
        if (p.x > L.largura - p.w) p.x = L.largura - p.w;
      }
    }
    // Fase 8: tapete rolante empurra quem está em pé sobre ele
    if (p.onGround && p.standing && p.standing.type === "tapete") {
      p.x += beltPushOf(p.standing) * wdt;
      if (p.x < 0) p.x = 0;
      if (p.x > L.largura - p.w) p.x = L.largura - p.w;
    }
    // eixo Y
    const wasGround = p.onGround;
    const fallSpeed = p.vy;
    p._prevFeet = p.y + p.h;
    p.y += p.vy * pdt;
    p.onGround = false;
    p.standing = null;
    for (const s of solids()) {
      if (!overlap(p, s)) continue;
      if (interactBarrier(s)) continue;
      if (p.vy * p.grav > 0) { p.y = landingY(s, p, p.grav); p.vy = 0; p.onGround = true; p.standing = s; }
      else if (p.vy * p.grav < 0) { p.y = headBumpY(s, p, p.grav); p.vy = 0; }
    }
    if (p.onGround && !p.standing) { // pousou exatamente na borda: procura o apoio na face certa
      for (const s of solids()) {
        const apoiado = p.grav > 0 ? Math.abs(p.y + p.h - s.y) < 2 : Math.abs(p.y - (s.y + s.h)) < 2;
        if (p.x + p.w > s.x && p.x < s.x + s.w && apoiado) { p.standing = s; break; }
      }
    }
    // Fase 8: captura pelo carril de íman (centro dentro do raio de atração)
    if (!p.rail && !p.swimming && (p.railCd || 0) <= 0 && L._railes && L._railes.length) {
      const cx = p.x + p.w / 2, cy = p.y + p.h / 2;
      for (const r of L._railes) {
        if (railDistTo(r, cx, cy) <= FORGE.RAIL_CAPTURE) {
          p.rail = { r, s: railClosestS(r, cx, cy) };
          const pt = railPointAt(r, p.rail.s);
          p.x = pt.x - p.w / 2; p.y = pt.y - p.h; p.vy = 0;
          p.onGround = false; p.standing = null;
          sfx.rail();
          burst(pt.x, pt.y, "#ffe27a", 6, "spark");
          break;
        }
      }
    }
    // rampas: superfície inclinada de sentido único (pousa por cima, atravessa por baixo)
    // sem aterragem em rampa com gravidade invertida (proibido por validação na Fase 7)
    p.onRamp = null;
    if (p.grav > 0 && p.vy >= -40) {
      for (const r of L.rampas) {
        const cxp = p.x + p.w / 2;
        const lo = Math.min(r.x1, r.x2), hi = Math.max(r.x1, r.x2);
        if (cxp < lo - 6 || cxp > hi + 6) continue;
        const sy = rampSurfaceY(r, cxp);
        const feet = p.y + p.h;
        if (feet >= sy - 20 && feet <= sy + 26 && (p._prevFeet == null || p._prevFeet <= sy + 26)) {
          p.y = sy - p.h; p.vy = 0; p.onGround = true; p.standing = null; p.onRamp = r;
          break;
        }
      }
    }
    if (!wasGround && p.onGround) { // aterragem: poeira + squash conforme a queda
      const fallToward = fallSpeed * p.grav; // velocidade em direção à superfície
      p.squash = Math.min(0.22, fallToward / 4200);
      if (fallToward > 420) dust(p.x + p.w / 2, p.grav < 0 ? p.y : p.y + p.h, 6, p.grav);
    }
    if (coyoteStarts(wasGround, p.onGround, p.vy, p.grav)) p.coyote = PHYS.COYOTE;
    if (p.onGround) p.coyote = PHYS.COYOTE;
    tryLoopEntry();
    } // fim do movimento fora do loop
    // inclinação e forma de bolinha (visual ligado à velocidade real)
    if (p.loop) p.tilt = p.loop.ang - Math.PI / 2;
    else {
      const tiltTarget = p.onRamp ? rampAngle(p.onRamp) : 0;
      p.tilt += (tiltTarget - p.tilt) * Math.min(1, pdt * 14);
    }
    p.ball = !!(p.loop || p.charging || (p.onGround && Math.abs(p.vx) > SONIC.BALL_SPEED));
    if (p.ball) p.spinA = (p.spinA || 0) + (p.loop ? (p.loop.s * pdt) / 15 : p.vx * pdt * 0.055);

    // pads de impulso
    for (const pad of L.pads) {
      if (overlap(p, { x: pad.x, y: pad.y, w: pad.w, h: 10 })) { p.boostT = 0.8; p.vx = PHYS.SPEED * 1.7; }
    }
    // anéis (os espelhados são do clone: updateVeil trata deles)
    for (const r of L.aneis) {
      if (!r.got && !r.mirror && Math.abs(p.x + p.w / 2 - r.x) < 26 && Math.abs(p.y + p.h / 2 - r.y) < 30) {
        r.got = true; p.rings += 1;
        if (!r.counted) { r.counted = true; G.ringsGot += 1; } // respawn não infla as estrelas
        if (r.respawn) r.respawnT = r.respawn;
        sfx.ring(); updateHud();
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
    for (let i = L.pacotes.length - 1; i >= 0; i--) {
      const pk = L.pacotes[i];
      if (pk.cd <= 0 && Math.abs(p.x + p.w / 2 - pk.x) < 30 && Math.abs(p.y + p.h / 2 - pk.y) < 36) {
        pk.cd = 4; sfx.pack(); burst(pk.x, pk.y, "#ffffff", 8);
        if (pk.give) {
          if (!G.hand.includes(pk.give)) { if (G.hand.length < 3) G.hand.push(pk.give); else G.hand[0] = pk.give; }
        } else fillHand();
        renderHand();
        if (pk.cycle) { // pacote garantido da Fénix: consumido, volta no próximo pouso
          L.pacotes.splice(i, 1);
          if (G.phoenix && G.phoenix.cyclePack === pk) G.phoenix.cyclePack = null;
          if (G.eagle && G.eagle.cyclePack === pk) G.eagle.cyclePack = null;
          if (G.guardian && G.guardian.cyclePack === pk) G.guardian.cyclePack = null;
          if (G.tree && G.tree.cyclePack === pk) G.tree.cyclePack = null;
          if (G.leviathan && G.leviathan.cyclePack === pk) G.leviathan.cyclePack = null;
          if (G.colossus && G.colossus.cyclePack === pk) G.colossus.cyclePack = null;
          if (G.reflexo && G.reflexo.cyclePack === pk) G.reflexo.cyclePack = null;
          if (G.esfinge && G.esfinge.cyclePack === pk) G.esfinge.cyclePack = null;
          if (G.serafim && G.serafim.cyclePack === pk) G.serafim.cyclePack = null;
        }
      }
    }
    // checkpoints (ativam mesmo a passar a saltar por cima da bandeirinha)
    for (const c of L.checkpoints) {
      if (!c.ativo && Math.abs(p.x + p.w / 2 - c.x) < 34 && p.y + p.h > c.y - 130 && p.y + p.h < c.y + 40) {
        c.ativo = true; p.spawn = { x: c.x - 10, y: c.y - p.h - 4 }; sfx.pack();
        burst(c.x + 10, c.y - 46, "#7be495", 8, "spark"); // bandeirinha acende
      }
    }
    // inimigos
    const ecoSpawn = []; // fragmentos de eco entram depois do ciclo (sem mutar a meio)
    const rdt = dt; // tempo real (telegrafias garantidas mesmo com a carta Tempo)
    for (const e of L.inimigos) {
      const dt = wdt; // relógio do mundo: inimigos abrandam com a carta Tempo
      if (e.dying > 0) e.dying -= dt; // animação de «pisado» (só visual)
      if (e.dead) continue;
      if (e.tipo === "peixe") { // salta em arco da água; submerso é seguro
        e.t = (e.t + dt) % SERP.FISH_CYCLE;
        const airT = SERP.FISH_CYCLE - SERP.FISH_SAFE;
        if (e.t < SERP.FISH_SAFE) { e.submerged = true; e.py = e.y + 26; }
        else {
          const u = (e.t - SERP.FISH_SAFE) / airT;
          e.submerged = false;
          e.py = e.y - Math.sin(u * Math.PI) * SERP.FISH_LEAP_H;
          if ((u < 0.06 || u > 0.94) && Math.random() < 0.6) burst(e.x + e.w / 2, e.y + 6, "#bfe8ff", 3);
        }
        if (!e.submerged && overlap(p, { x: e.x, y: e.py, w: e.w, h: e.h })) {
          const stomp = stompHit(p, { y: e.py, h: e.h }, p.grav, 60, 20);
          if (stomp || p.dashT > 0 || p.surgeT > 0 || p.glideDashT > 0 || p.form === "fogo" || p.form === "grande") {
            e.dead = true; e.dying = 0.45; sfx.stomp(); burst(e.x + e.w / 2, e.py + 10, "#ffd54d", 6, "star");
            if (stomp) p.vy = bounceVy(560, p.grav);
          } else hurt(e.x + e.w / 2);
        }
        continue;
      }
      if (e.tipo === "brasaviva") { // salta em arco entre dois pontos; pisável
        e.t += dt;
        if (e.state === "pausa") {
          e.py = e.y;
          if (e.t >= FIRE.EMBERLING_PAUSE) {
            const target = e.dir > 0 ? e.x0 + e.alcance : e.x0;
            const hop = emberlingHop(target - e.x);
            e.vx = hop.vx; e.vy = hop.vy; e.hopGrav = hop.grav; e.hopT = 0; e.state = "salta"; e.t = 0;
            sfx.jump();
          }
        } else { // salta: arco balístico até ao outro ponto
          e.hopT += dt;
          e.vy += e.hopGrav * dt;
          e.x += e.vx * dt;
          e.py += e.vy * dt;
          e.trailT -= dt;
          if (e.trailT <= 0) { e.trailT = 0.05; G.particles.push({ x: e.x + e.w / 2, y: e.py + e.h, vx: 0, vy: -16, ttl: 0.3, cor: "#ff8a3d", kind: "spark" }); }
          if (e.hopT >= FIRE.EMBERLING_HOP_T || e.py >= e.y) {
            e.py = e.y; e.state = "pausa"; e.t = 0; e.dir = -e.dir;
            e.x = e.dir > 0 ? e.x0 : e.x0 + e.alcance;
            burst(e.x + e.w / 2, e.y + e.h, "#ff8a3d", 4);
          }
        }
        if (overlap(p, { x: e.x, y: e.py, w: e.w, h: e.h })) {
          const stomp = stompHit(p, { y: e.py, h: e.h }, p.grav, 60, 20);
          if (stomp || p.dashT > 0 || p.surgeT > 0 || p.glideDashT > 0 || p.form === "fogo" || p.form === "grande") {
            e.dead = true; e.dying = 0.45; sfx.stomp(); burst(e.x + e.w / 2, e.py + 10, "#ffd54d", 8, "star");
            if (stomp) p.vy = bounceVy(560, p.grav);
          } else hurt(e.x + e.w / 2);
        }
        continue;
      }
      if (e.tipo === "semente") { // semente saltadora: salta em arco entre dois pontos; pisável
        e.t += dt;
        if (e.state === "pausa") {
          e.py = e.y;
          if (e.t >= NATURE.SEED_PAUSE) {
            const target = e.dir > 0 ? e.x0 + e.alcance : e.x0;
            const hop = seedHop(target - e.x);
            e.vx = hop.vx; e.vy = hop.vy; e.hopGrav = hop.grav; e.hopT = 0; e.state = "salta"; e.t = 0;
            sfx.jump();
          }
        } else {
          e.hopT += dt;
          e.vy += e.hopGrav * dt;
          e.x += e.vx * dt;
          e.py += e.vy * dt;
          if (e.hopT >= NATURE.SEED_HOP_T || e.py >= e.y) {
            e.py = e.y; e.state = "pausa"; e.t = 0; e.dir = -e.dir;
            e.x = e.dir > 0 ? e.x0 : e.x0 + e.alcance;
            burst(e.x + e.w / 2, e.y + e.h, "#a8e063", 4);
          }
        }
        if (overlap(p, { x: e.x, y: e.py, w: e.w, h: e.h })) {
          const stomp = stompHit(p, { y: e.py, h: e.h }, p.grav, 60, 20);
          if (stomp || p.dashT > 0 || p.surgeT > 0 || p.glideDashT > 0 || p.form === "fogo" || p.form === "grande") {
            e.dead = true; e.dying = 0.45; sfx.stomp(); burst(e.x + e.w / 2, e.py + 10, "#a8e063", 8, "star");
            if (stomp) p.vy = bounceVy(560, p.grav);
          } else hurt(e.x + e.w / 2);
        }
        continue;
      }
      if (e.tipo === "eco" || e.tipo === "ecoFrag") { // eco de cristal: patrulha flutuante; pisado, parte-se em 2 fragmentos
        if (e.tipo === "eco") {
          if (e.spawnT > 0) e.spawnT -= dt; // materialização sem dano
          e.t += dt;
          e.x += e.dir * LIGHT.ECHO_SPEED * dt;
          if (e.x > e.x0 + e.alcance) { e.x = e.x0 + e.alcance; e.dir = -1; }
          if (e.x < e.x0) { e.x = e.x0; e.dir = 1; }
          e.py = e.y + Math.sin(G.time * 2.2 + e.t) * 4;
        } else {
          e.ttl -= dt;
          if (e.ttl <= 0) { e.dead = true; e.dying = 0; continue; }
          e.x += e.vx * dt;
          e.py += e.vy * dt;
          e.vy = approach(e.vy, 0, 140 * dt);
        }
        if (!(e.spawnT > 0) && overlap(p, { x: e.x, y: e.py, w: e.w, h: e.h })) {
          const stomp = stompHit(p, { y: e.py, h: e.h }, p.grav, 40, 22);
          if (stomp || p.dashT > 0 || p.surgeT > 0 || p.glideDashT > 0 || p.form === "fogo" || p.form === "grande") {
            e.dead = true; e.dying = 0.3; sfx.glass(); burst(e.x + e.w / 2, e.py + 10, "#c9b8ff", 8, "star");
            if (stomp) p.vy = bounceVy(560, p.grav);
            if (e.tipo === "eco") {
              for (const sgn of [-1, 1]) {
                ecoSpawn.push({ tipo: "ecoFrag", x: e.x + e.w / 2 + sgn * 10 - 10, y: e.py + 6, py: e.py + 6, x0: e.x, alcance: 0, dir: sgn, vx: sgn * LIGHT.ECHO_FRAG_SPEED, vy: -40, ttl: LIGHT.ECHO_FRAG_TIME, w: 20, h: 20, dead: false, dying: 0, spawnT: 0, t: 0 });
              }
            }
          } else hurt(e.x + e.w / 2);
        }
        continue;
      }
      if (e.tipo === "sentinela") { // Sentinela do Véu: flutua junto ao espelho; só pisável distraída pelo clone
        e.t += dt;
        e.py = e.y + Math.sin(G.time * 1.8 + e.t) * VEIL.SENTINEL_BOB;
        const distracted = !!(G.clone && G.clone.active && sentinelDistracted(L, e, G.clone.x + G.clone.w / 2));
        if (distracted) {
          e.teleT += dt; e.graceT = VEIL.SENTINEL_GRACE;
          if (e.teleT >= VEIL.SENTINEL_TELE && !e.vuln) { e.vuln = true; sfx.echoWarn(); burst(e.x + e.w / 2, e.py, "#e8eefc", 6, "spark"); }
        } else {
          e.graceT -= dt;
          if (e.graceT <= 0) { e.vuln = false; e.teleT = 0; }
        }
        if (overlap(p, { x: e.x, y: e.py, w: e.w, h: e.h })) {
          const stomp = stompHit(p, { y: e.py, h: e.h }, p.grav, 40, 22);
          const dashKill = p.dashT > 0 || p.surgeT > 0 || p.glideDashT > 0 || p.form === "fogo" || p.form === "grande";
          if (e.vuln && (stomp || dashKill)) {
            e.dead = true; e.dying = 0.45; sfx.stomp(); burst(e.x + e.w / 2, e.py + 10, "#e8eefc", 8, "star");
            if (stomp) p.vy = bounceVy(560, p.grav);
          } else if (stomp) { // escudo do véu: ricochete sem dano (ensina a distração)
            p.vy = bounceVy(560, p.grav); sfx.shield();
            burst(e.x + e.w / 2, e.py + 4, "#cfd8e8", 5, "spark");
          } else hurt(e.x + e.w / 2);
        }
        continue;
      }
      if (e.tipo === "querubim") { // mensageiro do coro: patrulha senoidal lenta; pisável no topo
        e.x += e.dir * (e.vel || CHOIR.QUER_SPEED) * dt;
        if (e.x >= e.max) { e.x = e.max; e.dir = -1; }
        if (e.x <= e.min) { e.x = e.min; e.dir = 1; }
        const targetY = querTargetY(e, G.time);
        const dy = targetY - e.py;
        const maxStep = CHOIR.QUER_VMAX * dt;
        e.py += Math.max(-maxStep, Math.min(maxStep, dy)); // troca de altura suave (≤90px/s)
        if (overlap(p, { x: e.x, y: e.py, w: e.w, h: e.h })) {
          const stomp = stompHit(p, { y: e.py, h: e.h }, p.grav, 40, 22);
          if (stomp || p.dashT > 0 || p.surgeT > 0 || p.glideDashT > 0 || p.form === "fogo" || p.form === "grande") {
            e.dead = true; e.dying = 0.45; sfx.stomp(); sfx.nota(3); burst(e.x + e.w / 2, e.py + 10, "#ffe9a8", 8, "star");
            if (stomp) p.vy = bounceVy(560, p.grav);
          } else hurt(e.x + e.w / 2);
        }
        continue;
      }
      if (e.tipo === "escaravelho") { // rola em patrulha no fluxo local; pausa e pisca antes de virar
        const edt = wdt * flowFactorAt(L, e.x + e.w / 2, L._fluxoInv);
        if (e.teleT > 0) {
          e.teleT -= rdt; // telegrafia em tempo real: reação garantida em qualquer fluxo e com a carta Tempo
          if (e.teleT <= 0) { e.dir = -e.dir; e.teleT = 0; }
        } else {
          e.x += e.dir * TIME.SCARAB_SPEED * edt;
          e.rollA += (e.dir * TIME.SCARAB_SPEED * edt) / 13;
          if (e.x >= e.x0 + e.alcance && e.dir > 0) { e.x = e.x0 + e.alcance; e.teleT = TIME.SCARAB_TELE; }
          else if (e.x <= e.x0 && e.dir < 0) { e.x = e.x0; e.teleT = TIME.SCARAB_TELE; }
        }
        e.py = e.y;
        if (overlap(p, { x: e.x, y: e.py, w: e.w, h: e.h })) {
          const stomp = stompHit(p, { y: e.py, h: e.h }, p.grav, 60, 20);
          if (stomp || p.dashT > 0 || p.surgeT > 0 || p.glideDashT > 0 || p.form === "fogo" || p.form === "grande") {
            e.dead = true; e.dying = 0.45; sfx.stomp(); burst(e.x + e.w / 2, e.py + 10, "#e8cf8f", 8, "star");
            if (stomp) p.vy = bounceVy(560, p.grav);
          } else hurt(e.x + e.w / 2);
        }
        continue;
      }
      e.x += e.dir * 70 * dt;
      if (e.x > e.x0 + e.alcance) e.dir = -1;
      if (e.x < e.x0 - e.alcance) e.dir = 1;
      if (overlap(p, e)) {
        const stomp = stompHit(p, e, p.grav, 60, 20);
        if (stomp || p.dashT > 0 || p.surgeT > 0 || p.glideDashT > 0 || p.form === "fogo" || p.form === "grande") {
          e.dead = true; e.dying = 0.45; sfx.stomp(); burst(e.x + 15, e.y + 10, "#ffd54d", 6, "star");
          if (stomp) p.vy = bounceVy(560, p.grav);
        } else hurt(e.x + e.w / 2);
      }
    }
    if (ecoSpawn.length) L.inimigos.push(...ecoSpawn);
    // cristais e luz (Fase 5): interruptores, feixes e alvos
    updateCrystals(wdt);
    // natureza (Fase 6): vinhas que crescem e totens de estação
    if (G.bloomT > 0) G.bloomT -= dt;
    updateNature(wdt);
    // lua (Fase 7): cristais de gravidade, medusas e correntes de maré
    updateMoon(wdt);
    updateForge(wdt);
    // véu (Fase 9): portais, clone espelhado, prismas e sentinelas
    updateVeil(wdt);
    // tempo (Fase 10): ampulhetas-interruptor invertem o fluxo das zonas
    updateTime(wdt);
    updateChoir(wdt);
    // espinhos
    for (const s of L.espinhos) {
      if (overlap(p, { x: s.x + 4, y: s.y + 6, w: s.w - 8, h: 12 })) hurt(s.x + s.w / 2);
    }
    // correntes de água: empurram de leve; forma de água, Correnteza e Âncora ignoram
    for (const c of L.correntes) {
      if (p.form !== "agua" && p.surgeT <= 0 && G.anchorT <= 0 && overlap(p, c)) {
        p.x += c.forca * wdt;
        if (p.x < 0) p.x = 0;
        if (p.x > L.largura - p.w) p.x = L.largura - p.w;
      }
    }
    // molas (springs): lançam para cima ao tocar
    for (const m of L.molas) {
      const springBox = p.grav > 0 ? { x: m.x - 16, y: m.y - 18, w: 32, h: 22 } : { x: m.x - 16, y: m.y - 4, w: 32, h: 22 };
      if (m.cd <= 0 && p.vy * p.grav >= -80 && overlap(p, springBox)) {
        m.cd = 0.35;
        p.vy = bounceVy(MECH.SPRING_V, p.grav); p.onGround = false; p.standing = null; p.squash = -0.16;
        sfx.jump(); burst(m.x, p.grav > 0 ? m.y - 6 : m.y + 6, "#e2543e", 8);
      }
    }
    // perigos: lava e água
    for (const hz of L.perigos) {
      if (overlap(p, { x: hz.x + 4, y: hz.y + 8, w: hz.w - 8, h: hz.h - 8 })) { hazardHit(hz.tipo); break; }
    }
    // cortinas de chamas: ciclo apagada → aviso → acesa (chuva apaga; Brasa atravessa)
    for (const c of L.cortinas) {
      const rect = curtainRect(c);
      const pcx = p.x + p.w / 2;
      c.doused = G.rainT > 0 && rect.x + rect.w > pcx - FIRE.RAIN_W / 2 && rect.x < pcx + FIRE.RAIN_W / 2;
      if (c.doused) { c.state = "off"; c.shift = G.time + (c.phase || 0) * curtainPeriod(); } // ciclo recomeça apagado
      else c.state = curtainState(c, G.time - (c.shift || 0));
      if (c.state === "warn" && Math.random() < 0.6) {
        const vx = c.dir === "lado" ? rect.x + rect.w - 4 : c.x, vy = c.dir === "lado" ? rect.y + rect.h / 2 : c.y - 4;
        G.particles.push({ x: vx, y: vy, vx: (Math.random() - 0.5) * 40, vy: -40 - Math.random() * 50, ttl: 0.3, cor: "#ffb03d", kind: "spark" });
      }
      if (c.state === "on" && p.form !== "fogo" && overlap(p, rect)) hurt(rect.x + rect.w / 2);
    }
    // chefe final (se a fase tiver)
    updateBoss(wdt);
    updateSerpent(wdt);
    updatePhoenix(wdt);
    updateEagle(wdt);
    updateGuardian(wdt);
    updateTree(wdt);
    updateLeviathan(wdt);
    updateColossus(wdt);
    updateReflexo(wdt);
    updateEsfinge(wdt);
    updateSerafim(wdt);
    // bandeira final (nas arenas, só depois de o chefe cair)
    if (Math.abs(p.x + p.w / 2 - L.bandeira.x) < 30 && Math.abs(p.y + p.h - L.bandeira.y) < 170) {
      if ((!L.boss || (G.boss && G.boss.dead)) && (!L.boss2 || (G.serpent && G.serpent.dead)) && (!L.boss3 || (G.phoenix && G.phoenix.dead)) && (!L.boss4 || (G.eagle && G.eagle.dead)) && (!L.boss5 || (G.guardian && G.guardian.dead)) && (!L.boss6 || (G.tree && G.tree.dead)) && (!L.boss7 || (G.leviathan && G.leviathan.dead)) && (!L.boss8 || (G.colossus && G.colossus.dead)) && (!L.boss9 || (G.reflexo && G.reflexo.dead)) && (!L.boss10 || (G.esfinge && G.esfinge.dead)) && (!L.boss11 || (G.serafim && G.serafim.dead))) { finishLevel(); return; }
    }
    // caiu
    if (outOfWorld(p)) respawn(true); // caiu para baixo ou para cima (WORLD_TOP)

    // câmara com avanço na direção do movimento (vê-se mais caminho à frente)
    const look = Math.max(-110, Math.min(110, p.face * 44 + p.vx * 0.14));
    const targetX = Math.max(0, Math.min(L.largura - VW, p.x + p.w / 2 - VW / 2 + look));
    G.cam.x += (targetX - G.cam.x) * Math.min(1, dt * 9);

    G.particles = G.particles.filter((pt) => {
      pt.ttl -= dt; pt.x += pt.vx * dt; pt.y += pt.vy * dt; if (!pt.ghost) pt.vy += 500 * dt; return pt.ttl > 0;
    });
  }

  // ---------- loops: pista circular paramétrica ----------
  function tryLoopEntry() {
    const p = G.player;
    if (!p.onGround || p.loop || (p.loopCd || 0) > 0 || p.grav < 0) return; // loops desativados invertido
    for (const lp of G.level.loops) {
      const bottom = lp.cy + lp.r;
      if (Math.abs(p.y + p.h - bottom) < 10 && Math.abs(p.x + p.w / 2 - lp.cx) < 18 && Math.abs(p.vx) >= SONIC.LOOP_MIN) {
        p.loop = { cx: lp.cx, cy: lp.cy, r: lp.r, ang: Math.PI / 2, s: Math.abs(p.vx), dir: Math.sign(p.vx), traveled: 0 };
        p.onGround = false; p.charging = false;
        sfx.loopStart();
        burst(p.x + p.w / 2, p.y + p.h, "#ffd54d", 8, "spark");
        return;
      }
    }
  }
  function updateLoop(dt) {
    const p = G.player, lp = p.loop;
    lp.s += -lp.dir * SONIC.LOOP_GRAV * Math.cos(lp.ang) * dt;
    if (lp.s < SONIC.LOOP_FAIL) { // devagar demais: cai da pista, sem dano, e continua
      p.vx = lp.dir * Math.sin(lp.ang) * lp.s;
      p.vy = -lp.dir * Math.cos(lp.ang) * lp.s;
      p.loop = null; p.onGround = false; p.tilt = 0; p.loopCd = 0.8;
      return;
    }
    lp.ang += -lp.dir * (lp.s / lp.r) * dt;
    lp.traveled += (lp.s / lp.r) * dt;
    if (lp.traveled >= Math.PI * 2) { // volta completa: sai a correr com o momentum
      p.loop = null;
      p.x = lp.cx - p.w / 2 + lp.dir * 6;
      p.y = lp.cy + lp.r - p.h;
      p.vx = lp.dir * Math.min(lp.s, SONIC.MOMENTUM_MAX);
      p.vy = 0; p.onGround = true; p.tilt = 0; p.coyote = PHYS.COYOTE; p.loopCd = 0.8; // não reentra já
      sfx.loopDone();
      burst(p.x + p.w / 2, p.y + p.h, "#ffd54d", 8, "spark");
      return;
    }
    const px = lp.cx + lp.r * Math.cos(lp.ang), py = lp.cy + lp.r * Math.sin(lp.ang);
    p.x = px - Math.cos(lp.ang) * (p.h / 2) - p.w / 2;
    p.y = py - Math.sin(lp.ang) * (p.h / 2) - p.h / 2;
    p.vx = lp.dir * lp.s * Math.sin(lp.ang);
    p.vy = -lp.dir * lp.s * Math.cos(lp.ang);
    p.face = lp.dir;
    p.onGround = false; p.standing = null; p.onRamp = null;
  }

  function hazardHit(tipo) { // lava/água: escudo > anéis > coração, e volta ao checkpoint
    const p = G.player;
    const o = hazardOutcome(p.rings, p.shield);
    p.rings = o.rings; p.shield = o.shield; p.hearts += o.heartsDelta;
    sfx.hurt();
    burst(p.x + p.w / 2, p.y + p.h / 2, tipo === "lava" ? "#ff8a3d" : "#7cc4ff", 14);
    updateHud();
    if (p.hearts <= 0) { gameOver(); return; }
    respawn(false);
  }

  // ---------- chefe final: Golem de Pedra ----------
  function makeBoss(cfg) {
    return {
      x: cfg.x, y: 460 - BOSS.H, floorY: 460, vx: 0, vy: 0, dir: -1, face: -1,
      hp: BOSS.HP, state: "anda", t: 0, atkT: 1.6, atkIdx: 0,
      invulnT: 0, flashT: 0, walkT: 0, embers: [], waves: [],
      embersLeft: 0, spitTotal: 0, emberT: 0, followSpit: false, dead: false,
      stompedOnce: false, msgKey: "", msgT: 0, barW: 1,
    };
  }
  const BOSS_CYCLES = [["cuspe", "pisao"], ["cuspe", "cuspe", "pisao"], ["pisao", "cuspe", "pisao"]];

  function bossChooseAttack(phase) {
    const b = G.boss, p = G.player;
    let next = BOSS_CYCLES[phase][b.atkIdx % BOSS_CYCLES[phase].length];
    b.atkIdx++;
    if (next === "pisao" && p.y + p.h < 360) next = "cuspe"; // jogador em plataforma: cospe
    b.vx = 0;
    if (next === "cuspe") {
      b.state = "tele-cuspe"; b.t = BOSS.TELEGRAPH_SPIT;
      b.embersLeft = BOSS.EMBERS[phase]; b.spitTotal = b.embersLeft;
    } else {
      b.state = "tele-pisao"; b.t = BOSS.TELEGRAPH_STOMP;
      b.followSpit = phase === 2; // fase 3: pisão seguido de brasa
    }
  }

  function bossSpitOne() {
    const b = G.boss, p = G.player;
    const mx = b.x + (b.face > 0 ? BOSS.W - 8 : 8), my = b.y + 36;
    const idx = b.spitTotal - b.embersLeft;
    const tx = p.x + p.w / 2 + (idx - (b.spitTotal - 1) / 2) * 52;
    const ty = p.y + p.h / 2;
    const v = emberVelocity(mx, my, tx, ty);
    b.embers.push({ x: mx, y: my, vx: v.vx, vy: v.vy });
    sfx.spit();
  }

  function bossStomp() {
    const b = G.boss, p = G.player;
    b.hp--; b.stompedOnce = true; b.flashT = 0.35;
    p.vy = bounceVy(BOSS.BOUNCE, p.grav || 1); p.onGround = false; p.standing = null;
    sfx.bossHit();
    burst(b.x + BOSS.W / 2, b.y + 4, "#ffd54d", 14, "star");
    G.shake = 0.22; G.shakeMag = 5;
    if (b.hp <= 0) {
      b.dead = true; b.state = "morto"; b.t = 1.6; b.embers = []; b.waves = [];
      b.msgKey = "bossDown"; b.msgT = 2.4;
      sfx.bossDie();
      burst(b.x + BOSS.W / 2, b.y + BOSS.H / 2, "#ff8a3d", 26);
      burst(b.x + BOSS.W / 2, b.y + BOSS.H / 2, "#9a8a8a", 20);
      G.shake = 0.5; G.shakeMag = 8;
    } else {
      b.state = "atordoado"; b.t = BOSS.STUN; b.invulnT = BOSS.STUN + BOSS.INVULN_AFTER;
      b.msgKey = b.hp === 2 ? "bossTwo" : "bossOne";
      b.msgT = 2.2;
    }
  }

  function updateBoss(dt) {
    const b = G.boss, p = G.player;
    if (!b) return;
    const phase = BOSS.HP - b.hp; // 0, 1, 2
    if (b.invulnT > 0) b.invulnT -= dt;
    if (b.flashT > 0) b.flashT -= dt;
    if (b.msgT > 0) b.msgT -= dt;
    b.barW += ((b.hp / BOSS.HP) - b.barW) * Math.min(1, dt * 6);
    const pcx = p.x + p.w / 2, bcx = b.x + BOSS.W / 2;

    if (b.state === "morto") {
      b.t -= dt;
      if (Math.random() < 0.35) burst(b.x + Math.random() * BOSS.W, b.y + Math.random() * BOSS.H, Math.random() < 0.5 ? "#9a8a8a" : "#ff8a3d", 3);
      if (b.t <= 0) finishLevel();
      return;
    }
    if (b.state === "atordoado") {
      b.vx = 0;
      if (b.y < b.floorY - BOSS.H) { // pisado a meio do pisão: pousa atordoado
        b.vy += PHYS.GRAV * BOSS.JUMP_GRAV_MULT * dt;
        b.y += b.vy * dt;
        if (b.y >= b.floorY - BOSS.H) { b.y = b.floorY - BOSS.H; b.vy = 0; }
      }
      b.t -= dt;
      if (b.t <= 0) { b.state = "anda"; b.atkT = Math.min(b.atkT, 0.8); }
    } else if (b.state === "anda") {
      b.vx = b.dir * BOSS.SPEED[phase];
      b.x += b.vx * dt;
      b.walkT += Math.abs(b.vx) * dt * 0.045;
      if (b.x < BOSS.PATROL_MIN) { b.x = BOSS.PATROL_MIN; b.dir = 1; }
      if (b.x > BOSS.PATROL_MAX) { b.x = BOSS.PATROL_MAX; b.dir = -1; }
      b.face = b.dir;
      b.atkT -= dt;
      if (b.atkT <= 0) bossChooseAttack(phase);
    } else if (b.state === "tele-cuspe") {
      b.vx = 0; b.face = pcx >= bcx ? 1 : -1;
      b.t -= dt;
      if (b.t <= 0) { b.state = "cuspe"; b.emberT = 0; }
    } else if (b.state === "cuspe") {
      b.vx = 0;
      b.emberT -= dt;
      if (b.emberT <= 0 && b.embersLeft > 0) {
        bossSpitOne();
        b.embersLeft--; b.emberT = BOSS.EMBER_GAP;
        if (b.embersLeft <= 0) { b.state = "anda"; b.atkT = BOSS.ATTACK_EVERY[phase]; }
      }
    } else if (b.state === "tele-pisao") {
      b.vx = 0; b.face = pcx >= bcx ? 1 : -1;
      b.t -= dt;
      if (b.t <= 0) { b.state = "pisao-ar"; b.vy = -BOSS.JUMP_V; sfx.jump(); }
    } else if (b.state === "pisao-ar") {
      b.vy += PHYS.GRAV * BOSS.JUMP_GRAV_MULT * dt;
      b.y += b.vy * dt;
      b.x += b.face * 40 * dt; // deriva leve na direção do jogador
      if (b.x < BOSS.PATROL_MIN) b.x = BOSS.PATROL_MIN;
      if (b.x > BOSS.PATROL_MAX) b.x = BOSS.PATROL_MAX;
      if (b.y >= b.floorY - BOSS.H) {
        b.y = b.floorY - BOSS.H; b.vy = 0;
        b.waves.push({ x: b.x - BOSS.WAVE_W, dir: -1 }, { x: b.x + BOSS.W, dir: 1 });
        sfx.bossThud(); G.shake = 0.3; G.shakeMag = 6;
        dust(b.x + BOSS.W / 2, b.floorY, 10);
        b.state = "anda"; b.atkT = BOSS.ATTACK_EVERY[phase];
        if (b.followSpit) { b.followSpit = false; b.state = "tele-cuspe"; b.t = 0.3; b.embersLeft = 1; b.spitTotal = 1; }
      }
    }
    updateBossProjectiles(dt);
    bossCollidePlayer();
  }

  function updateBossProjectiles(dt) {
    const b = G.boss, p = G.player, L = G.level;
    // brasas: arco com gravidade; apagam na forma de água
    b.embers = b.embers.filter((e) => {
      e.vy += BOSS.EMBER_GRAV * dt; e.x += e.vx * dt; e.y += e.vy * dt;
      if (Math.random() < 0.6) G.particles.push({ x: e.x, y: e.y, vx: 0, vy: -20, ttl: 0.25, cor: "#ff8a3d", kind: "spark" });
      for (const s of solids()) {
        if (e.vy > 0 && e.x > s.x - 4 && e.x < s.x + s.w + 4 && e.y + BOSS.EMBER_R >= s.y && e.y < s.y + 16) {
          burst(e.x, s.y, "#ff8a3d", 6); return false;
        }
      }
      if (e.y > PHYS.WORLD_H || e.x < -20 || e.x > L.largura + 20) return false;
      if (Math.abs(p.x + p.w / 2 - e.x) < p.w / 2 + BOSS.EMBER_R && Math.abs(p.y + p.h / 2 - e.y) < p.h / 2 + BOSS.EMBER_R) {
        if (p.form === "agua") { burst(e.x, e.y, "#7cc4ff", 10); sfx.pack(); } // Gota apaga a brasa
        else hurt(e.x);
        return false;
      }
      return true;
    });
    // ondas do pisão: viajam pelo chão, saltam-se por cima
    b.waves = b.waves.filter((w) => {
      w.x += w.dir * BOSS.WAVE_SPEED * dt;
      if (w.x + BOSS.WAVE_W < 0 || w.x > L.largura) return false;
      if (overlap(p, { x: w.x, y: b.floorY - BOSS.WAVE_H, w: BOSS.WAVE_W, h: BOSS.WAVE_H })) hurt(w.x + BOSS.WAVE_W / 2);
      return true;
    });
  }

  function bossCollidePlayer() {
    const b = G.boss, p = G.player;
    if (b.state === "morto") return;
    if (!overlap(p, { x: b.x, y: b.y, w: BOSS.W, h: BOSS.H })) return;
    const headHit = stompHit(p, { y: b.y, h: BOSS.H }, p.grav || 1, 40, 30); // a cair sobre a cabeça
    if (headHit) {
      if (b.invulnT <= 0) bossStomp();
      else { p.vy = bounceVy(380, p.grav || 1); p.onGround = false; } // ricochete suave, sem contar nem magoar
    } else if (b.state !== "atordoado") {
      hurt(b.x + BOSS.W / 2); // tocar no corpo magoa (atordoado é seguro)
    }
  }

  // ---------- chefe da Fase 2: Serpente do Rio ----------
  function makeSerpent() {
    return {
      hp: SERP.HP, state: "submersa", t: 1.4, x: SERP.POINTS[1], headY: SERP.LOW_Y + 120,
      jets: [], jetsLeft: 0, jetT: 0, invulnT: 0, flashT: 0, bob: 0,
      msgKey: "serpentHint", msgT: 3.4, barW: 1, dead: false, stompedOnce: false,
    };
  }
  function serpentHeadBox(s) { return { x: s.x - SERP.HEAD_W / 2, y: s.headY, w: SERP.HEAD_W, h: SERP.HEAD_H }; }
  function serpentNextPoint(s) {
    const pcx = G.player.x + G.player.w / 2;
    let best = SERP.POINTS[0], bd = 1e9;
    for (const px of SERP.POINTS) {
      const d = Math.abs(px - pcx) + (px === s.x ? 420 : 0) + Math.random() * 140; // varia os 3 pontos
      if (d < bd) { bd = d; best = px; }
    }
    return best;
  }
  function serpentSpit() {
    const s = G.serpent, p = G.player;
    const mx = s.x, my = s.headY + 28;
    const v = jetVelocity(mx, my, p.x + p.w / 2, p.y + p.h / 2);
    s.jets.push({ x: mx, y: my, vx: v.vx, vy: v.vy });
    sfx.spit(); burst(mx, my, "#7cc4ff", 5);
  }
  function serpentStomp() {
    const s = G.serpent, p = G.player;
    s.hp--; s.stompedOnce = true; s.flashT = 0.35;
    p.vy = bounceVy(SERP.BOUNCE, p.grav || 1); p.onGround = false; p.standing = null;
    sfx.bossHit(); burst(s.x, s.headY + 4, "#ffd54d", 14, "star");
    G.shake = 0.22; G.shakeMag = 5;
    if (s.hp <= 0) {
      s.dead = true; s.state = "morto"; s.t = 1.6; s.jets = [];
      s.msgKey = "serpentDown"; s.msgT = 2.4;
      sfx.bossDie();
      burst(s.x, s.headY + 24, "#39c2ff", 26); burst(s.x, s.headY + 24, "#2e8b57", 18);
      G.shake = 0.5; G.shakeMag = 8;
    } else {
      s.state = "submerge"; s.t = 0.3; s.invulnT = SERP.INVULN_AFTER + 0.3;
      s.msgKey = s.hp === 3 ? "serpentThree" : s.hp === 2 ? "serpentTwo" : "serpentOne";
      s.msgT = 2.2;
    }
  }
  function updateSerpent(dt) {
    const s = G.serpent, p = G.player;
    if (!s) return;
    const phase = Math.min(SERP.HP - 1, SERP.HP - s.hp); // 0..3 (HP 1 = fase mais rápida)
    if (s.invulnT > 0) s.invulnT -= dt;
    if (s.flashT > 0) s.flashT -= dt;
    if (s.msgT > 0) s.msgT -= dt;
    s.bob += dt;
    s.barW += ((s.hp / SERP.HP) - s.barW) * Math.min(1, dt * 6);
    if (s.state === "morto") {
      s.t -= dt; s.headY += 55 * dt;
      if (Math.random() < 0.3) burst(s.x + (Math.random() - 0.5) * 60, s.headY + 20, "#7cc4ff", 3);
      if (s.t <= 0) finishLevel();
      return;
    }
    if (s.state === "submersa") {
      s.headY = SERP.LOW_Y + 120;
      s.t -= dt;
      if (Math.random() < 0.3) burst(s.x + (Math.random() - 0.5) * 44, 502, "#bfe8ff", 2); // bolhas de aviso
      if (s.t <= 0) { s.state = "emerge"; s.t = SERP.RISE_TIME; s.jetsLeft = SERP.JETS[phase]; s.jetT = 0.3; sfx.spit(); }
    } else if (s.state === "emerge") {
      s.t -= dt;
      const u = 1 - Math.max(0, s.t) / SERP.RISE_TIME;
      s.headY = (SERP.LOW_Y + 120) + (SERP.HIGH_Y - (SERP.LOW_Y + 120)) * u;
      if (s.t <= 0) { s.state = "cospe"; s.t = SERP.JETS[phase] * SERP.JET_GAP[phase] + 0.35; }
    } else if (s.state === "cospe") {
      s.headY = SERP.HIGH_Y + Math.sin(s.bob * 4) * 4;
      s.jetT -= dt;
      if (s.jetsLeft > 0 && s.jetT <= 0) { serpentSpit(); s.jetsLeft--; s.jetT = SERP.JET_GAP[phase]; }
      s.t -= dt;
      if (s.t <= 0) { s.state = "baixa"; s.t = SERP.LOW_TIME; }
    } else if (s.state === "baixa") {
      s.t -= dt;
      const u = Math.min(1, (SERP.LOW_TIME - s.t) / 0.25);
      s.headY = SERP.HIGH_Y + (SERP.LOW_Y - SERP.HIGH_Y) * u + Math.sin(s.bob * 5) * 3;
      if (s.t <= 0) { s.state = "submerge"; s.t = 0.35; }
    } else if (s.state === "submerge") {
      s.t -= dt; s.headY += 280 * dt;
      if (s.t <= 0) { s.state = "submersa"; s.t = SERP.SUBMERGE[phase]; s.x = serpentNextPoint(s); }
    }
    // jatos de água (a Gota protege)
    s.jets = s.jets.filter((j) => {
      j.vy += SERP.JET_GRAV * dt; j.x += j.vx * dt; j.y += j.vy * dt;
      if (j.y > PHYS.WORLD_H || j.x < -20 || j.x > G.level.largura + 20) return false;
      if (Math.abs(p.x + p.w / 2 - j.x) < p.w / 2 + SERP.JET_R && Math.abs(p.y + p.h / 2 - j.y) < p.h / 2 + SERP.JET_R) {
        if (p.form === "agua") { burst(j.x, j.y, "#7cc4ff", 8); sfx.pack(); }
        else hurt(j.x);
        return false;
      }
      return true;
    });
    // cabeça: pisar quando emerge; tocar de lado magoa
    if (s.state === "emerge" || s.state === "cospe" || s.state === "baixa") {
      const hb = serpentHeadBox(s);
      if (overlap(p, hb)) {
        const headHit = stompHit(p, hb, p.grav || 1, 40, 30);
        if (headHit) {
          if (s.invulnT <= 0) serpentStomp();
          else { p.vy = bounceVy(380, p.grav || 1); p.onGround = false; }
        } else hurt(s.x);
      }
    }
  }

  // ---------- chefe da Fase 3: Fénix Menor ----------
  function makePhoenix() {
    return {
      hp: PHX.HP, state: "voa", t: 2.0, x: 480, y: 130, vx: 0, vy: 0, face: -1,
      shield: false, embers: [], emberT: 0, embersLeft: 0,
      invulnT: 0, flashT: 0, flap: 0, swoopDir: 1, cycle: 0, cyclePack: null,
      msgKey: "phoenixHint", msgT: 3.6, barW: 1, dead: false, stompedOnce: false,
    };
  }
  function phoenixBox(ph) { return { x: ph.x - PHX.W / 2, y: ph.y, w: PHX.W, h: PHX.H }; }
  function dousePhoenix() {
    const ph = G.phoenix;
    if (!ph || !ph.shield || ph.state !== "pousa") return;
    ph.shield = false; ph.state = "exposta"; ph.t = PHX.EXPOSED_TIME;
    ph.msgKey = "phoenixShield"; ph.msgT = 2.0;
    sfx.pack();
    burst(ph.x, ph.y + PHX.H / 2, "#7cc4ff", 18);
    burst(ph.x, ph.y + PHX.H / 2, "#d8e8f0", 10);
  }
  function phoenixStomp() {
    const ph = G.phoenix, p = G.player;
    ph.hp--; ph.stompedOnce = true; ph.flashT = 0.35;
    p.vy = bounceVy(PHX.BOUNCE, p.grav || 1); p.onGround = false; p.standing = null;
    sfx.bossHit();
    burst(ph.x, ph.y + 4, "#ffd54d", 14, "star");
    G.shake = 0.22; G.shakeMag = 5;
    if (ph.hp <= 0) {
      ph.dead = true; ph.state = "morto"; ph.t = 1.6; ph.embers = []; ph.shield = false;
      ph.msgKey = "phoenixDown"; ph.msgT = 2.4;
      sfx.bossDie();
      burst(ph.x, ph.y + PHX.H / 2, "#ff8a3d", 26);
      burst(ph.x, ph.y + PHX.H / 2, "#ffd54d", 20);
      G.shake = 0.5; G.shakeMag = 8;
    } else {
      ph.state = "voa"; ph.t = PHX.FLY_TIME; ph.invulnT = PHX.INVULN_AFTER; ph.shield = false;
      ph.embersLeft = PHX.EMBERS[phxPhase(ph.hp)]; ph.emberT = 0.7;
      ph.msgKey = ph.hp === 4 ? "phoenixFour" : ph.hp === 3 ? "phoenixThree" : ph.hp === 2 ? "phoenixTwo" : "phoenixOne";
      ph.msgT = 2.2;
    }
  }
  function phoenixSpit() {
    const ph = G.phoenix, p = G.player;
    const spread = (Math.random() - 0.5) * 80;
    // vão seguro: a brasa nunca mira o topo de uma crosta
    const zones = (G.level._crusts || []).map((c) => [c.x - 18, c.x + c.w + 18]);
    const tx = phxEmberTargetX(p.x + p.w / 2 + spread, zones);
    const v = phxEmberVelocity(ph.x, ph.y + PHX.H - 8, tx, p.y + p.h / 2);
    ph.embers.push({ x: ph.x, y: ph.y + PHX.H - 8, vx: v.vx, vy: v.vy });
    sfx.spit();
  }
  function updatePhoenix(dt) {
    const ph = G.phoenix, p = G.player;
    if (!ph) return;
    const phase = phxPhase(ph.hp);
    if (ph.invulnT > 0) ph.invulnT -= dt;
    if (ph.flashT > 0) ph.flashT -= dt;
    if (ph.msgT > 0) ph.msgT -= dt;
    ph.flap += dt;
    ph.barW += ((ph.hp / PHX.HP) - ph.barW) * Math.min(1, dt * 6);
    const pcx = p.x + p.w / 2;
    if (ph.state === "morto") {
      ph.t -= dt; ph.y += 120 * dt;
      if (Math.random() < 0.4) burst(ph.x + (Math.random() - 0.5) * 60, ph.y + 20, Math.random() < 0.5 ? "#ff8a3d" : "#ffd54d", 3);
      if (ph.t <= 0) finishLevel();
      return;
    }
    if (ph.state === "voa") { // arco de voo; nas fases rápidas cospe brasas
      ph.t -= dt;
      const u = 1 - Math.max(0, ph.t) / PHX.FLY_TIME;
      ph.x = 480 + Math.sin(u * Math.PI * 2 - Math.PI / 2) * 300;
      ph.y = 130 + Math.sin(u * Math.PI * 4) * 26;
      ph.face = Math.cos(u * Math.PI * 2 - Math.PI / 2) >= 0 ? 1 : -1;
      if (ph.embersLeft > 0) {
        ph.emberT -= dt;
        if (ph.emberT <= 0) { phoenixSpit(); ph.embersLeft--; ph.emberT = PHX.EMBER_GAP; }
      }
      if (ph.t <= 0) { // prepara o rasante a partir do lado oposto ao jogador
        ph.state = "tele-rasante"; ph.t = PHX.TELEGRAPH;
        ph.swoopDir = pcx < 480 ? -1 : 1; // vem do lado longe, atravessa a arena
        ph.x = ph.swoopDir > 0 ? 60 : 900;
        ph.y = PHX.SWOOP_TOP;
        ph.face = ph.swoopDir;
        sfx.screech();
      }
    } else if (ph.state === "tele-rasante") {
      ph.t -= dt;
      ph.y = PHX.SWOOP_TOP + Math.sin(ph.flap * 16) * 3;
      if (ph.t <= 0) { ph.state = "rasante"; }
    } else if (ph.state === "rasante") {
      ph.x += ph.swoopDir * PHX.SWOOP_SPEED[phase] * dt;
      ph.y = PHX.SWOOP_TOP;
      if (Math.random() < 0.7) G.particles.push({ x: ph.x - ph.swoopDir * PHX.W / 2, y: ph.y + 20 + Math.random() * 30, vx: -ph.swoopDir * 60, vy: -10, ttl: 0.3, cor: "#ff8a3d", kind: "spark" });
      if (ph.x < -90 || ph.x > 1050) { ph.state = "sobe"; ph.t = 0.85; }
    } else if (ph.state === "sobe") { // sobe e pousa no poleiro com o escudo
      ph.t -= dt;
      const u = 1 - Math.max(0, ph.t) / 0.85;
      ph.x += (480 - ph.x) * Math.min(1, dt * 5);
      ph.y = PHX.SWOOP_TOP + (PHX.PERCH_Y - PHX.SWOOP_TOP) * u;
      if (ph.t <= 0) {
        ph.state = "pousa"; ph.t = PHX.PERCH_TIME[phase]; ph.shield = true;
        ph.x = 480; ph.y = PHX.PERCH_Y; ph.face = pcx < 480 ? -1 : 1;
        ph.msgKey = "phoenixShieldUp"; ph.msgT = 1.8;
        // ferramenta garantida: pacote Gota/Chuva (alternar) junto ao poleiro,
        // do lado do jogador — nunca sem a carta certa por azar da mão
        ph.cycle++;
        if (ph.cyclePack) {
          const old = G.level.pacotes.indexOf(ph.cyclePack);
          if (old >= 0) G.level.pacotes.splice(old, 1);
        }
        ph.cyclePack = {
          x: pcx < 480 ? PHX.CYCLE_PACK_X[0] : PHX.CYCLE_PACK_X[1],
          y: PHX.CYCLE_PACK_Y, give: ph.cycle % 2 ? "gota" : "chuva", cd: 0, cycle: true,
        };
        G.level.pacotes.push(ph.cyclePack);
        burst(ph.cyclePack.x, ph.cyclePack.y, "#7cc4ff", 8, "spark");
        // anéis perto do poleiro voltam a cada ciclo (escudo por anéis)
        for (const r of G.level.aneis) if (r.respawn > 0 && r.y < 320) { r.got = false; r.respawnT = 0; }
        sfx.spit();
      }
    } else if (ph.state === "pousa") { // pousada com escudo de chamas
      ph.t -= dt;
      ph.face = pcx < ph.x ? -1 : 1;
      if (Math.random() < 0.5) G.particles.push({ x: ph.x + (Math.random() - 0.5) * 70, y: ph.y + PHX.H, vx: 0, vy: -50 - Math.random() * 40, ttl: 0.35, cor: "#ff8a3d", kind: "spark" });
      if (ph.t <= 0) { ph.state = "voa"; ph.t = PHX.FLY_TIME; ph.shield = false; ph.embersLeft = PHX.EMBERS[phase]; ph.emberT = 0.7; }
    } else if (ph.state === "exposta") { // escudo apagado: pisável
      ph.t -= dt;
      ph.face = pcx < ph.x ? -1 : 1;
      if (ph.t <= 0) { ph.state = "voa"; ph.t = PHX.FLY_TIME; ph.embersLeft = PHX.EMBERS[phase]; ph.emberT = 0.7; }
    }
    // brasas: arco com gravidade; Gota e Chuva apagam
    ph.embers = ph.embers.filter((e) => {
      e.vy += PHX.EMBER_GRAV * dt; e.x += e.vx * dt; e.y += e.vy * dt;
      if (Math.random() < 0.6) G.particles.push({ x: e.x, y: e.y, vx: 0, vy: -20, ttl: 0.25, cor: "#ff8a3d", kind: "spark" });
      for (const s of solids()) {
        if (e.vy > 0 && e.x > s.x - 4 && e.x < s.x + s.w + 4 && e.y + PHX.EMBER_R >= s.y && e.y < s.y + 16) {
          burst(e.x, s.y, "#ff8a3d", 6); return false;
        }
      }
      if (e.y > PHYS.WORLD_H || e.x < -20 || e.x > G.level.largura + 20) return false;
      if (Math.abs(pcx - e.x) < p.w / 2 + PHX.EMBER_R && Math.abs(p.y + p.h / 2 - e.y) < p.h / 2 + PHX.EMBER_R) {
        if (p.form === "agua") { burst(e.x, e.y, "#7cc4ff", 10); sfx.pack(); }
        else hurt(e.x);
        return false;
      }
      return true;
    });
    // contacto com o corpo/escudo (justiça v16: aterrar ao lado nunca é
    // punido de imediato — o escudo empurra para a faixa livre do poleiro)
    const box = phoenixBox(ph);
    const shieldBox = { x: box.x - 12, y: box.y - 12, w: box.w + 24, h: box.h + 24 };
    const perchTop = PHX.PERCH_Y + PHX.H;
    if (ph.shield && ph.state === "pousa" && overlap(p, shieldBox)) {
      if (p.form === "agua") { dousePhoenix(); p.vy = bounceVy(380, p.grav || 1); p.onGround = false; }
      else if (p.onGround && Math.abs(p.y + p.h - perchTop) < 8) {
        p.x = pcx < ph.x ? shieldBox.x - p.w : shieldBox.x + shieldBox.w;
        p.vx = 0;
      } else hurt(ph.x);
    } else if (ph.state === "sobe" && overlap(p, box)) {
      p.vy = bounceVy(380, p.grav || 1); p.onGround = false; // a subir para o poleiro não magoa: ricochete
    } else if (ph.state === "exposta" && overlap(p, { x: box.x - PHX.STOMP_MARGIN, y: box.y - 6, w: box.w + PHX.STOMP_MARGIN * 2, h: box.h + 6 })) {
      const headHit = stompHit(p, box, p.grav || 1, 40, 34);
      if (headHit) {
        if (ph.invulnT <= 0) phoenixStomp();
        else { p.vy = bounceVy(380, p.grav || 1); p.onGround = false; }
      } else if (p.onGround) {
        // aterrou ao lado durante a janela: sem dano, empurrado para a faixa
        p.x = pcx < ph.x ? box.x - PHX.STOMP_MARGIN - p.w : box.x + box.w + PHX.STOMP_MARGIN;
        p.vx = 0;
      } else { p.vy = bounceVy(380, p.grav || 1); p.onGround = false; } // toque lateral no ar: ricochete suave
    } else if (overlap(p, box)) {
      const headHit = stompHit(p, box, p.grav || 1, 40, 30);
      if (headHit && ph.state !== "pousa") {
        p.vy = bounceVy(380, p.grav || 1); p.onGround = false; // ricochete na cabeça em voo/rasante, sem contar
      } else hurt(ph.x);
    }
  }


  // ---------- chefe da Fase 4: Águia da Tempestade ----------
  function makeEagle() {
    return {
      hp: EAG.HP, state: "voa", t: 2.0, x: 480, y: 130, vx: 0, vy: 0, face: -1,
      shield: false, feathers: [], featherT: 0, feathersLeft: 0,
      invulnT: 0, flashT: 0, flap: 0, diveDir: 1, cycle: 0, cyclePack: null,
      msgKey: "eagleHint", msgT: 3.6, barW: 1, dead: false, stompedOnce: false,
    };
  }
  function eagleBox(eg) { return { x: eg.x - EAG.W / 2, y: eg.y, w: EAG.W, h: EAG.H }; }
  function breakEagleShield() {
    const eg = G.eagle;
    if (!eg || !eg.shield || eg.state !== "pousa") return;
    eg.shield = false; eg.state = "exposta"; eg.t = EAG.EXPOSED_TIME;
    eg.msgKey = "eagleShield"; eg.msgT = 2.0;
    sfx.pack();
    burst(eg.x, eg.y + EAG.H / 2, "#aee3ff", 18);
    burst(eg.x, eg.y + EAG.H / 2, "#ffffff", 10);
  }
  function eagleStomp() {
    const eg = G.eagle, p = G.player;
    eg.hp--; eg.stompedOnce = true; eg.flashT = 0.35;
    p.vy = bounceVy(EAG.BOUNCE, p.grav || 1); p.onGround = false; p.standing = null;
    sfx.bossHit();
    burst(eg.x, eg.y + 4, "#ffd54d", 14, "star");
    G.shake = 0.22; G.shakeMag = 5;
    if (eg.hp <= 0) {
      eg.dead = true; eg.state = "morto"; eg.t = 1.6; eg.feathers = []; eg.shield = false;
      eg.msgKey = "eagleDown"; eg.msgT = 2.4;
      sfx.bossDie();
      burst(eg.x, eg.y + EAG.H / 2, "#aee3ff", 26);
      burst(eg.x, eg.y + EAG.H / 2, "#ffd54d", 20);
      G.shake = 0.5; G.shakeMag = 8;
    } else {
      eg.state = "voa"; eg.t = EAG.FLY_TIME; eg.invulnT = EAG.INVULN_AFTER; eg.shield = false;
      eg.feathersLeft = EAG.FEATHERS[eagPhase(eg.hp)]; eg.featherT = 0.7;
      eg.msgKey = eg.hp === 4 ? "eagleFour" : eg.hp === 3 ? "eagleThree" : eg.hp === 2 ? "eagleTwo" : "eagleOne";
      eg.msgT = 2.2;
    }
  }
  function eagleSpit() {
    const eg = G.eagle, p = G.player;
    const spread = (Math.random() - 0.5) * 80;
    // vão seguro: a pena nunca mira o topo de uma nuvem lateral
    const zones = (G.level._clouds || []).map((c) => [c.x - 18, c.x + c.w + 18]);
    const tx = featherTargetX(p.x + p.w / 2 + spread, zones);
    const v = featherVelocity(eg.x, eg.y + EAG.H - 8, tx, p.y + p.h / 2);
    eg.feathers.push({ x: eg.x, y: eg.y + EAG.H - 8, vx: v.vx, vy: v.vy });
    sfx.spit();
  }
  function updateEagle(dt) {
    const eg = G.eagle, p = G.player;
    if (!eg) return;
    const phase = eagPhase(eg.hp);
    if (eg.invulnT > 0) eg.invulnT -= dt;
    if (eg.flashT > 0) eg.flashT -= dt;
    if (eg.msgT > 0) eg.msgT -= dt;
    eg.flap += dt;
    eg.barW += ((eg.hp / EAG.HP) - eg.barW) * Math.min(1, dt * 6);
    const pcx = p.x + p.w / 2;
    if (eg.state === "morto") {
      eg.t -= dt; eg.y += 120 * dt;
      if (Math.random() < 0.4) burst(eg.x + (Math.random() - 0.5) * 60, eg.y + 20, Math.random() < 0.5 ? "#aee3ff" : "#ffd54d", 3);
      if (eg.t <= 0) finishLevel();
      return;
    }
    if (eg.state === "voa") {
      eg.t -= dt;
      const u = 1 - Math.max(0, eg.t) / EAG.FLY_TIME;
      eg.x = 480 + Math.sin(u * Math.PI * 2 - Math.PI / 2) * 300;
      eg.y = 130 + Math.sin(u * Math.PI * 4) * 26;
      eg.face = Math.cos(u * Math.PI * 2 - Math.PI / 2) >= 0 ? 1 : -1;
      if (eg.feathersLeft > 0) {
        eg.featherT -= dt;
        if (eg.featherT <= 0) { eagleSpit(); eg.feathersLeft--; eg.featherT = EAG.FEATHER_GAP; }
      }
      if (eg.t <= 0) { // prepara o mergulho a partir do lado oposto ao jogador
        eg.state = "tele-mergulho"; eg.t = EAG.TELEGRAPH;
        eg.diveDir = pcx < 480 ? -1 : 1;
        eg.x = eg.diveDir > 0 ? 60 : 900;
        eg.y = EAG.DIVE_TOP;
        eg.face = eg.diveDir;
        sfx.screech();
      }
    } else if (eg.state === "tele-mergulho") {
      eg.t -= dt;
      eg.y = EAG.DIVE_TOP + Math.sin(eg.flap * 16) * 3;
      if (eg.t <= 0) { eg.state = "mergulho"; }
    } else if (eg.state === "mergulho") {
      eg.x += eg.diveDir * EAG.DIVE_SPEED[phase] * dt;
      eg.y = EAG.DIVE_TOP;
      if (Math.random() < 0.7) G.particles.push({ x: eg.x - eg.diveDir * EAG.W / 2, y: eg.y + 20 + Math.random() * 30, vx: -eg.diveDir * 70, vy: -6, ttl: 0.3, cor: "#aee3ff", kind: "spark" });
      if (eg.x < -90 || eg.x > 1050) { eg.state = "sobe"; eg.t = 0.85; }
    } else if (eg.state === "sobe") { // sobe e pousa no poleiro com o escudo de vento
      eg.t -= dt;
      const u = 1 - Math.max(0, eg.t) / 0.85;
      eg.x += (480 - eg.x) * Math.min(1, dt * 5);
      eg.y = EAG.DIVE_TOP + (EAG.PERCH_Y - EAG.DIVE_TOP) * u;
      if (eg.t <= 0) {
        eg.state = "pousa"; eg.t = EAG.PERCH_TIME[phase]; eg.shield = true;
        eg.x = 480; eg.y = EAG.PERCH_Y; eg.face = pcx < 480 ? -1 : 1;
        eg.msgKey = "eagleShieldUp"; eg.msgT = 1.8;
        // ferramenta garantida: pacote Vendaval/Giro (alternar) junto ao
        // poleiro, do lado do jogador — nunca sem a carta certa por azar
        eg.cycle++;
        if (eg.cyclePack) {
          const old = G.level.pacotes.indexOf(eg.cyclePack);
          if (old >= 0) G.level.pacotes.splice(old, 1);
        }
        eg.cyclePack = {
          x: pcx < 480 ? EAG.CYCLE_PACK_X[0] : EAG.CYCLE_PACK_X[1],
          y: EAG.CYCLE_PACK_Y, give: eg.cycle % 2 ? "vendaval" : "giro", cd: 0, cycle: true,
        };
        G.level.pacotes.push(eg.cyclePack);
        burst(eg.cyclePack.x, eg.cyclePack.y, "#aee3ff", 8, "spark");
        for (const r of G.level.aneis) if (r.respawn > 0 && r.y < 320) { r.got = false; r.respawnT = 0; }
        sfx.spit();
      }
    } else if (eg.state === "pousa") { // pousada com escudo de vento
      eg.t -= dt;
      eg.face = pcx < eg.x ? -1 : 1;
      if (Math.random() < 0.5) G.particles.push({ x: eg.x + (Math.random() - 0.5) * 76, y: eg.y + EAG.H, vx: (Math.random() - 0.5) * 60, vy: -40 - Math.random() * 30, ttl: 0.35, cor: "#aee3ff", kind: "spark" });
      if (eg.t <= 0) { eg.state = "voa"; eg.t = EAG.FLY_TIME; eg.shield = false; eg.feathersLeft = EAG.FEATHERS[phase]; eg.featherT = 0.7; }
    } else if (eg.state === "exposta") { // escudo quebrado: pisável
      eg.t -= dt;
      eg.face = pcx < eg.x ? -1 : 1;
      if (eg.t <= 0) { eg.state = "voa"; eg.t = EAG.FLY_TIME; eg.feathersLeft = EAG.FEATHERS[phase]; eg.featherT = 0.7; }
    }
    // penas: arco com gravidade; o dash do Vendaval/Giro atravessa sem dano
    eg.feathers = eg.feathers.filter((e) => {
      e.vy += EAG.FEATHER_GRAV * dt; e.x += e.vx * dt; e.y += e.vy * dt;
      if (Math.random() < 0.6) G.particles.push({ x: e.x, y: e.y, vx: 0, vy: -14, ttl: 0.25, cor: "#dff4ff", kind: "spark" });
      for (const sd of solids()) {
        if (e.vy > 0 && e.x > sd.x - 4 && e.x < sd.x + sd.w + 4 && e.y + EAG.FEATHER_R >= sd.y && e.y < sd.y + 16) {
          burst(e.x, sd.y, "#dff4ff", 6); return false;
        }
      }
      if (e.y > PHYS.WORLD_H || e.x < -20 || e.x > G.level.largura + 20) return false;
      if (Math.abs(pcx - e.x) < p.w / 2 + EAG.FEATHER_R && Math.abs(p.y + p.h / 2 - e.y) < p.h / 2 + EAG.FEATHER_R) {
        if (p.glideDashT > 0 || p.dashT > 0) { burst(e.x, e.y, "#aee3ff", 8); sfx.pack(); }
        else hurt(e.x);
        return false;
      }
      return true;
    });
    // contacto com o corpo/escudo (justiça: aterrar ao lado nunca é punido
    // de imediato — o escudo empurra para a faixa livre do poleiro)
    const box = eagleBox(eg);
    const shieldBox = { x: box.x - 12, y: box.y - 12, w: box.w + 24, h: box.h + 24 };
    const perchTop = EAG.PERCH_Y + EAG.H;
    if (eg.shield && eg.state === "pousa" && overlap(p, shieldBox)) {
      // o escudo é vento: empurra e faz ricochete, nunca magoa — só o dash o quebra
      if (p.glideDashT > 0 || p.dashT > 0) { breakEagleShield(); p.vy = bounceVy(380, p.grav || 1); p.onGround = false; }
      else if (p.onGround && Math.abs(p.y + p.h - perchTop) < 8) {
        p.x = pcx < eg.x ? shieldBox.x - p.w : shieldBox.x + shieldBox.w;
        p.vx = 0;
      } else {
        p.vy = stompHit(p, box, p.grav || 1, 40, 34) ? bounceVy(380, p.grav || 1) : 120 * (p.grav || 1); // sobre o escudo ricocheteia; de lado/baixo é empurrado para fora
        p.vx = (pcx < eg.x ? -1 : 1) * 160;
        p.onGround = false;
      }
    } else if (eg.state === "sobe" && overlap(p, box)) {
      p.vy = bounceVy(380, p.grav || 1); p.onGround = false; // a subir para o poleiro não magoa: ricochete
    } else if (eg.state === "exposta" && overlap(p, { x: box.x - EAG.STOMP_MARGIN, y: box.y - 6, w: box.w + EAG.STOMP_MARGIN * 2, h: box.h + 6 })) {
      const headHit = stompHit(p, box, p.grav || 1, 40, 34);
      if (headHit) {
        if (eg.invulnT <= 0) eagleStomp();
        else { p.vy = bounceVy(380, p.grav || 1); p.onGround = false; }
      } else if (p.onGround) {
        p.x = pcx < eg.x ? box.x - EAG.STOMP_MARGIN - p.w : box.x + box.w + EAG.STOMP_MARGIN;
        p.vx = 0;
      } else { p.vy = bounceVy(380, p.grav || 1); p.onGround = false; }
    } else if (overlap(p, box)) {
      const headHit = stompHit(p, box, p.grav || 1, 40, 30);
      if (headHit && eg.state !== "pousa") {
        p.vy = bounceVy(380, p.grav || 1); p.onGround = false; // ricochete na cabeça em voo/mergulho, sem contar
      } else hurt(eg.x);
    }
  }

  // ---------- Fase 5: interruptores, feixes e cristais-alvo ----------
  function applyGroup(group, value) {
    const L = G.level;
    if (!L._groups || L._groups[group] === value) return;
    L._groups[group] = value;
    for (const s of L._crystals || []) {
      if (s.group !== group) continue;
      s.gone = s.type === "porta" ? value : value !== s.activeWhen;
      if (s.gone && G.player && G.player.standing === s) { G.player.standing = null; G.player.onGround = false; }
      burst(s.x + s.w / 2, s.y + 6, value ? "#8be9ff" : "#b39ddb", 6, "spark");
    }
    // Fase 9: plataformas-espelho do grupo alternam de conjunto (o `gone` final
    // depende também da Estrela Guia — updateVeil recalcula-o por frame)
    for (const s of L._espelhos || []) {
      if (s.group !== group) continue;
      s._groupActive = espelhoGroupActive(s, L._groups);
      burst(s.x + s.w / 2, s.y + 6, s._groupActive ? "#e8eefc" : "#8a7bb8", 6, "spark");
    }
    G._sc = null; // sólidos mudaram
  }
  function switchBox(sw) { return { x: sw.x - 18, y: sw.y - 46, w: 36, h: 46 }; }
  function updateCrystals(dt) {
    const L = G.level, p = G.player;
    if (!L._groups) return;
    for (const sw of L.interruptores) {
      if (sw.cd > 0) sw.cd -= dt;
      const touching = overlap(p, switchBox(sw)) || !!(G.clone && G.clone.active && overlap(G.clone, switchBox(sw))); // o clone (carta Reflexo) também prime
      // só alterna ao entrar no cristal (ficar em cima não alterna em rajada)
      if (touching && !sw.touching && sw.cd <= 0) {
        sw.cd = LIGHT.SWITCH_CD;
        applyGroup(sw.group, !L._groups[sw.group]);
        sfx.crystal();
        burst(sw.x, sw.y - 30, L._groups[sw.group] ? "#8be9ff" : "#b39ddb", 10, "spark");
      }
      sw.touching = touching;
    }
    for (const b of L.feixes) {
      const st = beamStateAt(b, G.time);
      if (st === "warn" && Math.random() < 0.35) {
        G.particles.push({ x: b.x, y: b.y, vx: (Math.random() - 0.5) * 40, vy: -20 - Math.random() * 40, ttl: 0.3, cor: "#c9b8ff", kind: "spark" });
      }
      if (st !== "on") continue;
      if (b.targetGroup) {
        const t = L.alvos.find((tg) => tg.group === b.targetGroup);
        if (t && !t.lit && beamHitsTarget(L, b, t)) {
          t.lit = true;
          applyGroup(t.group, true); // alvo aceso abre caminho e fica aberto
          sfx.crystal();
          burst(t.x, t.y, "#8be9ff", 14, "star");
        }
      }
      for (const s of beamSegments(L, b)) {
        if (overlap(p, beamSegRect(s))) { hurt((s.x1 + s.x2) / 2); break; }
      }
    }
  }
  function lumeActivate() { // Lume acende interruptores e cristal do Guardião próximos
    const L = G.level, p = G.player;
    if (!p) return;
    const pcx = p.x + p.w / 2, pcy = p.y + p.h / 2;
    for (const sw of L.interruptores || []) {
      if (Math.hypot(sw.x - pcx, sw.y - 24 - pcy) <= LIGHT.GLOW_RANGE && !L._groups[sw.group]) {
        applyGroup(sw.group, true);
        burst(sw.x, sw.y - 30, "#8be9ff", 10, "spark");
      }
    }
    const gd = G.guardian;
    if (gd && !gd.dead && gd.state === "fechado") {
      let best = null, bestD = LIGHT.GLOW_RANGE;
      for (const c of gd.crystals) {
        const d = Math.hypot(c.x - pcx, c.y - pcy);
        if (d <= bestD) { best = c; bestD = d; }
      }
      if (best) lightGuardianCrystal(best);
    }
  }

  // ---------- natureza (Fase 6): vinhas, estações e Florescer ----------
  const SEASON_COLORS = { primavera: "#ff8fc7", verao: "#ffd54d", outono: "#ff9a3d", inverno: "#aee9ff" };
  function applySeason(group, season) {
    const L = G.level;
    L._seasons[group] = season;
    for (const s of L._estPlats || []) {
      if (s.group !== group) continue;
      s.gone = season !== s.season;
      if (s.gone && G.player && G.player.standing === s) { G.player.standing = null; G.player.onGround = false; }
      burst(s.x + s.w / 2, s.y + 6, SEASON_COLORS[s.season] || "#a8e063", 6, "spark");
    }
    G._sc = null; // sólidos mudaram
  }
  function totemBox(t) { return { x: t.x - 18, y: t.y - 52, w: 36, h: 52 }; }
  function updateNature(dt) {
    const L = G.level, p = G.player;
    if (!L._vines) return;
    const per = vinePeriod();
    for (const v of L._vines) {
      const prevY = v.y;
      if (v.boostT > 0) { // Florescer: cresce já e fica crescida
        v.boostT -= dt;
        v.u = vineHoldStart();
      } else {
        v.u = (v.u + dt) % per;
      }
      v.s01 = vineGrow01(v, v.u - (v.phase || 0) * per);
      v.state = vineStateAt(v, v.u - (v.phase || 0) * per);
      const r = vineRectAt({ ...v, y: v.topY, w: v.fullW }, v.s01); // destino guardado (x/y/w mutam)
      v.y = r.y; v.w = r.w;
      v.dyStep = v.y - prevY; v.dxStep = 0;
      if (p.standing === v && v.dyStep) p.y += v.dyStep; // sobe com a vinha
    }
    for (const t of L.totens || []) {
      if (t.cd > 0) t.cd -= dt;
      const touching = overlap(p, totemBox(t));
      // só cicla ao entrar no totem (ficar em cima não cicla em rajada)
      if (touching && !t.touching && t.cd <= 0) {
        t.cd = NATURE.TOTEM_CD;
        applySeason(t.group, nextSeason(L._seasons[t.group] || "primavera"));
        sfx.season();
        burst(t.x, t.y - 34, SEASON_COLORS[L._seasons[t.group]] || "#a8e063", 10, "spark");
      }
      t.touching = touching;
    }
  }
  function bloomActivate() { // Florescer acorda vinhas, totens e botões próximos
    const L = G.level, p = G.player;
    if (!p) return;
    const pcx = p.x + p.w / 2, pcy = p.y + p.h / 2;
    for (const v of L._vines || []) {
      const d = Math.hypot(v.x + v.w / 2 - pcx, v.y - pcy);
      if (d <= NATURE.BLOOM_RANGE) {
        v.boostT = NATURE.BLOOM_TIME;
        burst(v.x + v.w / 2, v.y - 6, "#a8e063", 8, "spark");
      }
    }
    for (const t of L.totens || []) {
      if (Math.hypot(t.x - pcx, t.y - 26 - pcy) <= NATURE.BLOOM_RANGE && t.cd <= 0) {
        t.cd = NATURE.TOTEM_CD;
        applySeason(t.group, nextSeason(L._seasons[t.group] || "primavera"));
        burst(t.x, t.y - 34, SEASON_COLORS[L._seasons[t.group]] || "#a8e063", 8, "spark");
      }
    }
    const tr = G.tree;
    if (tr && !tr.dead && tr.state === "fechado") {
      let best = null, bestD = NATURE.BLOOM_RANGE;
      for (const b of tr.buds) {
        const d = Math.hypot(b.x - pcx, b.y - pcy);
        if (d <= bestD) { best = b; bestD = d; }
      }
      if (best) bloomTreeBud(best);
    }
  }

  // ---------- lua (Fase 7): cristais de gravidade, medusas, marés ----------
  function updateMoon(dt) {
    const L = G.level, p = G.player;
    if (!L.moon) return;
    // cristais de gravidade: disparo por entrada (padrão F5), CD por cristal.
    // A carta Lume NÃO alterna cristais de gravidade (decisão do brief).
    for (const sw of L._gravSwitches || []) {
      if (sw.cd > 0) sw.cd -= dt;
      if (sw.flashT > 0) sw.flashT -= dt;
      const touching = overlap(p, gravSwitchBox(sw));
      if (touching && !sw.touching && sw.cd <= 0) {
        sw.cd = MOON.GRAV_SWITCH_CD;
        sw.on = !sw.on;
        sw.flashT = 0.3;
        sfx.gravSwitch();
        burst(sw.x, sw.y, sw.on ? "#8be9ff" : "#c9b8ff", 12, "spark");
      }
      sw.touching = touching;
    }
    // medusas lunares: patrulha paramétrica (não caem com inversões)
    for (const m of L._medusas || []) {
      if (m.dying > 0) m.dying -= dt;
      m._box = medusaBoxAt(m, G.time);
      if (m.dead) continue;
      const box = m._box;
      const wide = { x: box.x - MOON.MEDUSA_STOMP_MARGIN, y: box.y - 6, w: box.w + MOON.MEDUSA_STOMP_MARGIN * 2, h: box.h + 6 };
      if (overlap(p, wide)) {
        const stomp = p.grav > 0 && stompHit(p, box, 1, 40, 24); // pisada só com gravidade normal
        if (stomp || p.dashT > 0 || p.surgeT > 0 || p.glideDashT > 0 || p.form === "fogo" || p.form === "grande") {
          m.dead = true; m.dying = 0.45; sfx.stomp();
          burst(box.x + box.w / 2, box.y + 8, "#a8c8ff", 10, "star");
          if (stomp) { p.vy = bounceVy(560, 1); p.onGround = false; p.standing = null; }
        } else if (overlap(p, box)) hurt(box.x + box.w / 2); // contacto lateral/inferior
      }
    }
    // correntes de maré: empurram quem nada na subida/descida; Âncora, forma
    // de água e Correnteza imunizam (mesmo portão das correntes estáticas)
    if (p.swimming && p.swimTide && p.form !== "agua" && p.surgeT <= 0 && G.anchorT <= 0) {
      const cur = tideCurrentAt(p.swimTide, G.time);
      if (cur !== 0) {
        p.x += cur * dt;
        if (p.x < 0) p.x = 0;
        if (p.x > L.largura - p.w) p.x = L.largura - p.w;
      }
    }
  }

  // ---------- chefe da Fase 6: Árvore Anciã ----------
  function makeTree() {
    return {
      hp: TREE.HP, state: "fechado", t: 2, x: 480, y: TREE.BODY_Y,
      buds: TREE.BUDS.map((c) => ({ x: c.x, y: c.y, litT: 0 })),
      season: "primavera", seasonT: TREE.SEASON_TIME[0],
      atkState: "off", atkT: 2.2, atkKind: null, roots: [], puffs: [],
      invulnT: 0, flashT: 0, cycle: 0, cyclePack: null,
      msgKey: "treeHint", msgT: 3.6, barW: 1, dead: false, stompedOnce: false, face: 1,
    };
  }
  function treeCyclePack() { // Florescer garantido junto ao coração + anéis a cada ciclo
    const tr = G.tree, L = G.level;
    if (!tr) return;
    if (tr.cyclePack) { const i = L.pacotes.indexOf(tr.cyclePack); if (i >= 0) L.pacotes.splice(i, 1); }
    const pcx = G.player ? G.player.x + G.player.w / 2 : 480;
    const px = pcx < 480 ? TREE.CYCLE_PACK_X[0] : TREE.CYCLE_PACK_X[1];
    tr.cyclePack = { x: px, y: TREE.CYCLE_PACK_Y, give: "florescer", cd: 0, cycle: true };
    L.pacotes.push(tr.cyclePack);
    for (const r of L.aneis) if (r.respawn && r.y < 320) { r.got = false; r.respawnT = 0; }
    tr.cycle++;
  }
  function bloomTreeBud(b) {
    const tr = G.tree;
    if (!tr || tr.dead || tr.state !== "fechado") return;
    const wasLit = b.litT > 0;
    b.litT = TREE.BUD_TIME;
    sfx.florescer();
    burst(b.x, b.y, "#ff8fc7", 12, "spark");
    if (tr.buds.every((k) => k.litT > 0)) {
      tr.state = "aberto"; tr.t = TREE.OPEN_TIME;
      tr.atkState = "off"; tr.atkT = TREE.ATTACK_EVERY[treePhase(tr.hp)];
      tr.roots = []; tr.puffs = [];
      tr.msgKey = "treeOpen"; tr.msgT = 2.6;
      sfx.lume();
    } else if (!wasLit) {
      tr.msgKey = "treeBud"; tr.msgT = 2.2;
    }
  }
  function closeTreeCore() {
    const tr = G.tree;
    tr.state = "fechado"; tr.t = 0;
    for (const b of tr.buds) b.litT = 0;
    tr.atkState = "off"; tr.atkT = TREE.ATTACK_EVERY[treePhase(tr.hp)];
    tr.msgKey = "treeClosed"; tr.msgT = 2.4;
    treeCyclePack();
  }
  function stompTree() {
    const tr = G.tree, p = G.player;
    tr.hp -= 1;
    tr.flashT = 0.3; tr.invulnT = TREE.INVULN_AFTER;
    tr.stompedOnce = true;
    p.vy = bounceVy(TREE.BOUNCE, p.grav || 1); p.onGround = false;
    G.shake = 0.25; G.shakeMag = 6;
    sfx.bossHit(); sfx.bossThud();
    burst(480, TREE.CORE.y + 20, "#ff8fc7", 22, "star");
    if (tr.hp <= 0) {
      tr.state = "morto"; tr.t = 1.6; tr.dead = true;
      tr.msgKey = "treeDown"; tr.msgT = 2.2;
      sfx.bossDie();
      for (const b of tr.buds) burst(b.x, b.y, "#ff8fc7", 16, "star");
    } else {
      tr.state = "recupera"; tr.t = 1.2;
      for (const b of tr.buds) b.litT = 0;
      tr.roots = []; tr.puffs = [];
      tr.msgKey = ["treeFour", "treeThree", "treeTwo", "treeOne"][TREE.HP - tr.hp - 1] || "treeOne";
      tr.msgT = 2.2;
      treeCyclePack();
    }
  }
  function treeBodyBox() {
    const tr = G.tree;
    const lift = tr && tr.state === "recupera" ? -8 * Math.sin(Math.max(0, tr.t) / 1.2 * Math.PI) : 0;
    return { x: 480 - TREE.W / 2, y: TREE.BODY_Y + lift, w: TREE.W, h: TREE.H };
  }
  function updateTree(dt) {
    const tr = G.tree;
    if (!tr) return;
    const p = G.player;
    if (tr.msgT > 0) tr.msgT -= dt;
    if (tr.flashT > 0) tr.flashT -= dt;
    if (tr.invulnT > 0) tr.invulnT -= dt;
    tr.barW += (tr.hp / TREE.HP - tr.barW) * Math.min(1, dt * 5);
    if (tr.state === "morto") { if (tr.t > 0) tr.t -= dt; return; }
    const ph = treePhase(tr.hp);
    if (tr.state === "aberto") {
      tr.t -= dt;
      if (tr.t <= 0) closeTreeCore();
    } else if (tr.state === "recupera") {
      tr.t -= dt; // reposicionamento nunca magoa
      if (tr.t <= 0) { tr.state = "fechado"; tr.atkState = "off"; tr.atkT = TREE.ATTACK_EVERY[ph]; }
    } else { // fechado: estações, ataques e botões
      for (const b of tr.buds) if (b.litT > 0) b.litT -= dt;
      // estações ciclam na luta (primavera = respiro sem ataques)
      tr.seasonT -= dt;
      if (tr.seasonT <= 0) {
        tr.season = nextSeason(tr.season);
        tr.seasonT = TREE.SEASON_TIME[ph];
        tr.msgKey = tr.season === "primavera" ? "treeSpring" : tr.season === "verao" ? "treeSummer" : tr.season === "outono" ? "treeAutumn" : "treeWinter";
        tr.msgT = 2.4;
        sfx.season();
        burst(480, TREE.BODY_Y + 30, SEASON_COLORS[tr.season], 14, "spark");
      }
      const kind = treeSeasonAttack(tr.season);
      tr.atkT -= dt;
      if (tr.atkT <= 0) {
        if (tr.atkState === "off") {
          if (kind) {
            tr.atkState = "warn"; tr.atkKind = kind; tr.atkT = kind === "roots" ? TREE.ROOT_WARN : TREE.PUFF_WARN;
            if (kind === "roots") { // fendas telegrafam os pontos exatos durante o aviso
              const pcx = p.x + p.w / 2;
              const sorted = TREE.ROOT_SLOTS.slice().sort((a, b) => Math.abs(a - pcx) - Math.abs(b - pcx));
              tr.roots = sorted.slice(0, TREE.ROOT_MAX[ph]).map((x) => ({ x, t: 0, warn: true }));
            }
          } else tr.atkT = 0.8;
        } else if (tr.atkState === "warn") {
          tr.atkState = "on";
          if (tr.atkKind === "roots") {
            tr.atkT = TREE.ROOT_ON; sfx.root();
            for (const r of tr.roots) { r.t = TREE.ROOT_ON; r.warn = false; }
          } else {
            tr.atkT = 2.6; sfx.season();
            const dir = (p.x + p.w / 2) < 480 ? -1 : 1;
            const speed = TREE.PUFF_SPEED[ph] * (tr.season === "inverno" ? 0.8 : 1);
            tr.puffs = [{ x: 480 + dir * 60, y: 460 - TREE.PUFF_H, vx: dir * speed, t: 2.6 }];
          }
        } else { tr.atkState = "off"; tr.atkT = TREE.ATTACK_EVERY[ph]; tr.roots = []; }
      }
      // raízes erguidas magoam só no chão (prateleiras/ramos são seguros)
      for (const r of tr.roots) {
        if (r.warn) continue; // fenda de aviso: ainda não magoa
        r.t -= dt;
        if (r.t > 0 && overlap(p, { x: r.x - 16, y: 460 - TREE.ROOT_H, w: 32, h: TREE.ROOT_H })) hurt(r.x);
      }
      tr.roots = tr.roots.filter((r) => r.warn || r.t > 0);
      // ondas de pólen rasteiras: saltar por cima (prateleiras são seguras)
      for (const pf of tr.puffs) {
        pf.t -= dt; pf.x += pf.vx * dt;
        if (pf.t > 0 && overlap(p, { x: pf.x - TREE.PUFF_W / 2, y: pf.y, w: TREE.PUFF_W, h: TREE.PUFF_H })) hurt(pf.x);
      }
      tr.puffs = tr.puffs.filter((pf) => pf.t > 0 && pf.x > -60 && pf.x < 1020);
      // tocar num botão lateral faz-o florir (de pé na plataforma)
      for (const b of tr.buds) {
        if (overlap(p, { x: b.x - 24, y: b.y - 34, w: 48, h: 58 })) bloomTreeBud(b);
      }
    }
    // contacto com o tronco: empurra/ricocheteia, nunca magoa
    const box = treeBodyBox();
    if (tr.state === "aberto") {
      const core = TREE.CORE;
      const coreBox = { x: core.x - TREE.STOMP_MARGIN, y: core.y - 34, w: core.w + TREE.STOMP_MARGIN * 2, h: core.h + 34 };
      const headHit = stompHit(p, core, p.grav || 1, 40, 34);
      if (tr.invulnT <= 0 && headHit && overlap(p, coreBox)) { stompTree(); return; }
    }
    if (overlap(p, box)) {
      const headHit = stompHit(p, box, p.grav || 1, 40, 30);
      if (headHit) { p.vy = bounceVy(380, p.grav || 1); p.onGround = false; } // ricochete na copa, sem contar nem magoar
      else {
        const pcx = p.x + p.w / 2;
        p.x = pcx < 480 ? box.x - p.w : box.x + box.w;
        p.vx = 0;
      }
    }
  }

  // ---------- Fase 8: forja (Luar, placas, prensas, carris) ----------
  function updateForge(dt) {
    const L = G.level, p = G.player;
    if (!L || !p) return;
    // Luar: telégrafo no último segundo; expiração a meio do ar tem graça
    // até pousar (padrão da Âncora). Reduz a magnitude nos dois sentidos.
    if (G.lunarT > 0) {
      G.lunarT -= dt;
      if (G.lunarT <= FORGE.LUNAR_WARN && !G._lunarWarned) { G._lunarWarned = true; sfx.lunarWarn(); }
      if (G.lunarT <= 0) { G.lunarT = 0; if (!p.onGround && !p.swimming) G._lunarGrace = true; }
    } else if (G._lunarGrace && p.onGround) G._lunarGrace = false;
    if (p.railCd > 0) p.railCd -= dt;
    // placas-forja: magoam só quentes (o aviso de 1,1s é a saída)
    for (const pl of L._plates || []) {
      if (plateStateAt(pl, G.time) !== "hot") continue;
      const zone = { x: pl.x, y: pl.y - 6, w: pl.w, h: 12 };
      if (overlap(p, zone)) hurt(pl.x + pl.w / 2);
    }
    // prensas: o martelo magoa a descer/segurar, nunca quem está no topo
    for (const pr of L._presses || []) {
      const st = pressStateAt(pr, G.time);
      if (st !== pr._state) {
        if (st === "down") { sfx.slam(); G.shake = Math.max(G.shake, 0.12); G.shakeMag = Math.max(G.shakeMag, 3); }
        if (st === "hold" && pr._state === "down") burst(pr.x + pr.w / 2, pr.floorY, "#ffb066", 8, "spark");
        pr._state = st;
      }
      if ((st === "down" || st === "hold") && p.standing !== pr && overlap(p, { x: pr.x, y: pr.y, w: pr.w, h: pr.h })) {
        hurt(pr.x + pr.w / 2);
      }
    }
  }

  // ---------- véu (Fase 9): portais, clone espelhado e prismas ----------
  function cloneSolids() { // plataformas onde o clone se apoia (espelho ativo + sólidos)
    return G.level.plataformas.filter((pl) => veilCloneSolid(pl, G.level._groups) && !(pl.type === "areia" && pl.gone));
  }
  function updateVeil(dt) {
    const L = G.level, p = G.player;
    if (!L._portais) return;
    // plataformas-espelho: sólido p/ a Faísca = grupo ativo + (Estrela Guia ou
    // «pegajosa» sob os pés — expirar nunca larga o jogador a meio do passo)
    for (const s of L._espelhos || []) {
      s._sticky = p.standing === s;
      const solid = espelhoSolidForPlayer(s, L._groups, G.guiaT > 0, L._swapSide, s._sticky);
      if (s.gone === solid) { s.gone = !solid; G._sc = null; }
    }
    // portais: entrar num sai no par da mesma cor, velocidade preservada
    G._portalUsed = false;
    if (G.portalCd <= 0) {
      for (const po of L._portais) {
        const box = { x: po.x + VEIL.PORTAL_INSET, y: po.y + 8, w: VEIL.PORTAL_W - VEIL.PORTAL_INSET * 2, h: VEIL.PORTAL_H - 8 };
        if (!overlap(p, box)) continue;
        const pair = portalPairOf(L, po);
        if (!pair) break;
        burst(portalCenterX(po), po.y + VEIL.PORTAL_H / 2, VEIL.PORTAL_COLORS[po.cor], 10, "spark");
        p.x = portalCenterX(pair) - p.w / 2;
        p.y = portalExitFeet(pair) - p.h;
        p.standing = null; p.onGround = false; p.rail = null;
        G.portalCd = VEIL.PORTAL_CD;
        G._portalUsed = true; // o Reflexo desincroniza (updateReflexo)
        G.cam.x = Math.max(0, Math.min(L.largura - VW, p.x + p.w / 2 - VW / 2));
        sfx.portal();
        burst(portalCenterX(pair), pair.y + VEIL.PORTAL_H / 2, VEIL.PORTAL_COLORS[pair.cor], 10, "spark");
        break;
      }
    }
    // clone espelhado (prime prismas e apanha anéis do lado dele)
    updateClone(dt);
    // prismas: jogador ou clone prime (só ao entrar; arrefecimento curto)
    for (const pr of L._prismas) {
      if (pr.cd > 0) pr.cd -= dt;
      const box = prismBox(pr);
      const touching = overlap(p, box) || !!(G.clone && G.clone.active && overlap(G.clone, box));
      if (touching && !pr.touching && pr.cd <= 0) {
        pr.cd = VEIL.PRISM_CD;
        applyGroup(pr.group, !L._groups[pr.group]);
        sfx.prism();
        burst(pr.x, pr.y - 26, L._groups[pr.group] ? "#e8eefc" : "#b06ae0", 10, "star");
      }
      pr.touching = touching;
    }
  }
  function updateClone(dt) {
    const L = G.level, p = G.player;
    const pcx = p.x + p.w / 2;
    const zone = zoneAt(L, pcx);
    const cardMode = G.reflexoCardT > 0; // carta Reflexo (Fase 10): clone temporário, eixo no ponto de invocação
    let c = G.clone;
    if (!zone && !cardMode) { // fora da zona e sem carta: dissolve-se sem penalização
      if (c && c.active) burst(c.x + c.w / 2, c.y + c.h / 2, "#cfd8e8", 8, "spark");
      G.clone = null;
      return;
    }
    const mirrorCx = zone ? cloneMirrorCx(zone, pcx) : Math.max(20, Math.min(L.largura - 20, 2 * G._cloneCardAxis - pcx));
    if (!c) {
      c = G.clone = { x: 0, y: 0, w: PHYS.PLAYER_W, h: PHYS.PLAYER_H, vx: 0, vy: 0, active: false, reformT: 0, onGround: false, standing: null, zone: null, runT: 0, face: 1, card: false };
    }
    if (!c.active) { // reforma junto ao reflexo do jogador quando ele pousa
      c.reformT -= dt;
      if (c.reformT > 0 || !p.onGround) return;
      c.x = mirrorCx - c.w / 2; c.y = p.y; c.vx = 0; c.vy = 0;
      c.active = true; c.zone = zone; c.onGround = false; c.standing = null;
      burst(c.x + c.w / 2, c.y + c.h / 2, "#cfd8e8", 8, "spark");
    }
    c.zone = zone;
    c.card = cardMode && !zone; // clone da carta: apanha anéis normais e pisa estátuas
    // movimento espelhado: persegue o centro refletido com velocidade limitada
    const targetCx = mirrorCx;
    c.vx = Math.max(-VEIL.CLONE_SPEED, Math.min(VEIL.CLONE_SPEED, (targetCx - (c.x + c.w / 2)) * 10));
    if (p._jumpedNow && c.onGround) { c.vy = -PHYS.JUMP; c.onGround = false; c.standing = null; }
    if (!c.onGround && c.vy < 0 && p.vy > c.vy && p.vy < 0) c.vy = p.vy; // corte de pulo espelhado
    c.vy += PHYS.GRAV * (c.vy < 0 ? 1 : PHYS.FALL_MULT) * dt;
    if (c.vy > PHYS.MAX_FALL) c.vy = PHYS.MAX_FALL;
    const sols = cloneSolids();
    c.x += c.vx * dt;
    for (const s of sols) {
      if (!overlap(c, s)) continue;
      if (c.vx > 0) c.x = s.x - c.w; else if (c.vx < 0) c.x = s.x + s.w;
      c.vx = 0;
    }
    const prevFeet = c.y + c.h;
    c.y += c.vy * dt;
    c.onGround = false; c.standing = null;
    for (const s of sols) {
      if (!overlap(c, s)) continue;
      if (c.vy >= 0 && prevFeet <= s.y + 8) { c.y = s.y - c.h; c.vy = 0; c.onGround = true; c.standing = s; }
      else if (c.vy < 0 && prevFeet - c.h >= s.y + s.h - 8) { c.y = s.y + s.h; c.vy = 0; }
    }
    c.face = c.vx > 8 ? 1 : c.vx < -8 ? -1 : c.face;
    c.runT += Math.abs(c.vx) * dt * 0.04;
    if (c.y > PHYS.WORLD_H + 60) { // caiu do mundo refletido: dissolve e reforma
      c.active = false; c.reformT = VEIL.CLONE_REFORM;
      burst(c.x + c.w / 2, PHYS.WORLD_H - 20, "#cfd8e8", 6, "spark");
      return;
    }
    // anéis: o clone apanha os espelhados (zona) e, com a carta Reflexo, também os normais
    for (const r of L.aneis) {
      if ((r.mirror || c.card) && !r.got && Math.abs(c.x + c.w / 2 - r.x) < 26 && Math.abs(c.y + c.h / 2 - r.y) < 30) {
        r.got = true; p.rings += 1;
        if (!r.counted) { r.counted = true; G.ringsGot += 1; }
        if (r.respawn) r.respawnT = r.respawn;
        sfx.ring(); updateHud();
        burst(r.x, r.y, "#e8eefc", 6, "spark");
      }
    }
  }

  // ---------- chefe da Fase 8: Colosso de Ferro ----------
  // Máquina: idle -> fistWarn (sombra marcada) -> fistSlam -> idle ->
  // sparkWarn (marcas) -> sparks -> idle. Pisadas nos 2 foles sobreaquecem
  // o núcleo: kneel abre o núcleo-estrela 3,6s (▼ pulsante) para 1 de 6
  // pisadas. Contacto corporal empurra/ricochete sem magoar; só punho e
  // faíscas magoam. Uma só aceleração: idle encurta à 2ª pisada.
  function makeColossus() {
    return {
      hp: COLOSSUS.HP, state: "idle", t: 1.6, cycle: 0,
      bellows: COLOSSUS.BELLOWS.map((b) => ({ x: b.x, y: b.y, litT: 0 })),
      fist: null, sparks: [], invulnT: 0, flashT: 0, bob: 0,
      cyclePack: null, stomps: 0, msgKey: "colossusHint", msgT: 3.6,
      barW: 1, dead: false, stompedOnce: false, face: -1, kneelT: 0,
    };
  }
  function colossusCyclePack() { // Luar garantido do lado do jogador + anéis repostos
    const co = G.colossus, L = G.level;
    if (!co) return;
    if (co.cyclePack) { const i = L.pacotes.indexOf(co.cyclePack); if (i >= 0) L.pacotes.splice(i, 1); }
    const pcx = G.player ? G.player.x + G.player.w / 2 : 480;
    const px = pcx < 480 ? COLOSSUS.CYCLE_PACK_X[0] : COLOSSUS.CYCLE_PACK_X[1];
    co.cyclePack = { x: px, y: COLOSSUS.CYCLE_PACK_Y, give: "luar", cd: 0, cycle: true };
    L.pacotes.push(co.cyclePack);
    for (const r of L.aneis) if (r.respawn) { r.got = false; r.respawnT = 0; }
    co.cycle++;
  }
  function colossusFistRect(co) {
    if (!co.fist) return null;
    const C = COLOSSUS;
    const f = co.fist;
    let top;
    if (f.phase === "down") top = C.FLOOR_Y - C.FIST_H - C.FIST_DROP + C.FIST_DROP * Math.min(1, f.t / C.FIST_DOWN);
    else if (f.phase === "hold") top = C.FLOOR_Y - C.FIST_H;
    else top = C.FLOOR_Y - C.FIST_H - C.FIST_DROP * Math.min(1, f.t / C.FIST_UP);
    return { x: f.x - C.FIST_W / 2, y: top, w: C.FIST_W, h: C.FIST_H };
  }
  function colossusOpenCore(co) {
    co.state = "kneel"; co.t = COLOSSUS.OPEN_TIME; co.kneelT = COLOSSUS.OPEN_TIME;
    co.fist = null; co.sparks = [];
    co.msgKey = "colossusOpen"; co.msgT = 2.4;
    sfx.bellows();
    burst(480, COLOSSUS.CORE_Y + COLOSSUS.CORE_H / 2, "#ffe27a", 18, "star");
  }
  function stompColossus() {
    const co = G.colossus, p = G.player;
    co.hp -= 1; co.stomps += 1;
    co.flashT = 0.3; co.invulnT = COLOSSUS.INVULN_AFTER;
    co.stompedOnce = true;
    p.vy = bounceVy(COLOSSUS.BOUNCE, p.grav || 1); p.onGround = false; p.standing = null;
    G.shake = 0.25; G.shakeMag = 6;
    sfx.bossHit(); sfx.bossThud();
    burst(480, COLOSSUS.CORE_Y + COLOSSUS.CORE_H / 2, "#ffe27a", 22, "star");
    co.bellows.forEach((b) => (b.litT = 0));
    if (co.hp <= 0) {
      co.state = "morto"; co.t = 1.8; co.dead = true; co.fist = null; co.sparks = [];
      co.msgKey = "colossusDown"; co.msgT = 2.4;
      sfx.bossDie();
      burst(480, COLOSSUS.CORE_Y + 27, "#ffe27a", 26); burst(480, COLOSSUS.CORE_Y + 27, "#ff8a3d", 18);
      G.shake = 0.5; G.shakeMag = 8;
    } else {
      co.msgKey = ["colossusFive", "colossusFour", "colossusThree", "colossusTwo", "colossusOne"][COLOSSUS.HP - co.hp - 1] || "colossusOne";
      co.msgT = 2.2;
      co.state = "recover"; co.t = 0.9;
      colossusCyclePack();
    }
  }
  function updateColossus(dt) {
    const co = G.colossus;
    if (!co) return;
    const C = COLOSSUS, p = G.player;
    if (co.msgT > 0) co.msgT -= dt;
    if (co.flashT > 0) co.flashT -= dt;
    if (co.invulnT > 0) co.invulnT -= dt;
    co.bob += dt;
    co.barW += (co.hp / C.HP - co.barW) * Math.min(1, dt * 5);
    co.face = p && p.x + p.w / 2 < 480 ? -1 : 1;
    if (co.state === "morto") {
      co.t -= dt;
      if (co.t <= 0) { finishLevel(); }
      return;
    }
    // foles: pisada bombeia (6s aceso); os dois acesos abrem o núcleo já
    if (co.state !== "kneel") {
      for (const b of co.bellows) {
        if (b.litT > 0) b.litT -= dt;
        const box = colossusBellowsBox(b);
        const wide = { x: box.x - C.STOMP_MARGIN, y: box.y, w: box.w + C.STOMP_MARGIN * 2, h: box.h };
        if (overlap(p, wide) && stompHit(p, wide, p.grav || 1, 40, 30)) {
          b.litT = C.BELLOWS_TIME;
          p.vy = bounceVy(560, p.grav || 1); p.onGround = false; p.standing = null;
          sfx.bellows();
          burst(b.x, b.y, "#ffb066", 10, "spark");
          if (co.bellows.every((bb) => bb.litT > 0)) { colossusOpenCore(co); return; }
        }
      }
    }
    // núcleo: aberto pisável (hitbox generosa); fechado ricochete/empurra
    const coreOpen = co.state === "kneel";
    const core = colossusCoreBox(coreOpen);
    const coreWide = { x: core.x - C.STOMP_MARGIN, y: core.y, w: core.w + C.STOMP_MARGIN * 2, h: core.h };
    if (coreOpen && co.invulnT <= 0 && overlap(p, coreWide) && stompHit(p, coreWide, p.grav || 1, 40, 30)) { stompColossus(); return; }
    if (overlap(p, core)) {
      if (stompHit(p, coreWide, p.grav || 1, 40, 30)) { p.vy = bounceVy(560, p.grav || 1); p.onGround = false; }
      else { const pcx = p.x + p.w / 2; p.x += (pcx < 480 ? -1 : 1) * 160 * dt; } // empurra sem magoar
    }
    co.t -= dt;
    switch (co.state) {
      case "idle": {
        if (co.t <= 0) {
          co.cycle++;
          if (co.cycle % 2 === 1) {
            co.state = "fistWarn"; co.t = C.FIST_WARN;
            co.fist = { x: colossusFistTargetX(p.x + p.w / 2), phase: "warn", t: 0 };
            co.msgKey = "colossusFist"; co.msgT = 1.6;
            sfx.fistWarn();
          } else {
            co.state = "sparkWarn"; co.t = C.SPARK_WARN;
            const cx = p.x + p.w / 2;
            co.sparks = [-140, 0, 140].map((off) => ({ x: colossusSparkTargetX(cx + off), y: C.SPARK_Y, falling: false }));
            co.msgKey = "colossusSpark"; co.msgT = 1.6;
            sfx.sparkWarn();
          }
        }
        break;
      }
      case "fistWarn": {
        if (co.t <= 0) { co.state = "fistSlam"; co.fist.phase = "down"; co.fist.t = 0; }
        break;
      }
      case "fistSlam": {
        const f = co.fist;
        f.t += dt;
        if (f.phase === "down" && f.t >= C.FIST_DOWN) { f.phase = "hold"; f.t = 0; sfx.slam(); G.shake = Math.max(G.shake, 0.18); G.shakeMag = Math.max(G.shakeMag, 4); burst(f.x, C.FLOOR_Y, "#ffb066", 10, "spark"); }
        else if (f.phase === "hold" && f.t >= C.FIST_HOLD) { f.phase = "up"; f.t = 0; }
        else if (f.phase === "up" && f.t >= C.FIST_UP) { co.fist = null; co.state = "idle"; co.t = C.IDLE[colossusPhase(co.hp)]; }
        if (co.fist && (f.phase === "down" || f.phase === "hold")) {
          const rect = colossusFistRect(co);
          if (rect && overlap(p, rect)) hurt(f.x);
        }
        break;
      }
      case "sparkWarn": {
        if (co.t <= 0) { co.state = "sparks"; co.sparks.forEach((s) => (s.falling = true)); }
        break;
      }
      case "sparks": {
        let alive = false;
        for (const s of co.sparks) {
          if (!s.falling) continue;
          s.y += C.SPARK_FALL * dt;
          if (s.y >= C.FLOOR_Y) { s.falling = false; burst(s.x, C.FLOOR_Y, "#ffe27a", 5, "spark"); continue; }
          alive = true;
          if (overlap(p, { x: s.x - C.SPARK_R, y: s.y - C.SPARK_R, w: C.SPARK_R * 2, h: C.SPARK_R * 2 })) hurt(s.x);
        }
        if (!alive) { co.sparks = []; co.state = "idle"; co.t = C.IDLE[colossusPhase(co.hp)]; }
        break;
      }
      case "kneel": {
        co.kneelT = co.t;
        if (co.t <= 0) {
          co.state = "idle"; co.t = C.IDLE[colossusPhase(co.hp)];
          co.bellows.forEach((b) => (b.litT = 0));
          co.msgKey = "colossusClosed"; co.msgT = 1.8;
          colossusCyclePack();
        }
        break;
      }
      case "recover": {
        if (co.t <= 0) { co.state = "idle"; co.t = C.IDLE[colossusPhase(co.hp)]; }
        break;
      }
    }
  }

  // ---------- chefe da Fase 9: O Reflexo ----------
  // Máquina: espelha (copia a posição invertida; repete pulos/dashes com
  // atraso telegrafado por fantasma; dash-surto periódico) -> desync (portal
  // atravessado: desliza ao estrado) -> atordoado (janela 3,6s, ▼) ->
  // recompoe -> espelha. A cada 2 pisadas: swapWarn (1,0s) troca o lado
  // «real» do espelho. Contacto: pisada em «espelha» ricocheteia no escudo;
  // lateral magoa só em «espelha»; atordoado empurra sem magoar;
  // reposicionamento nunca magoa. Uma só aceleração (hp <= 2).
  function makeReflexo() {
    return {
      hp: REFLEXO.HP, state: "espelha", t: 0,
      x: 885, y: REFLEXO.FLOOR_Y - REFLEXO.H, vx: 0, vy: 0, onGround: true,
      face: -1, runT: 0, echoes: [], surgeT: REFLEXO.SURGE_PERIOD, dashT: 0, dashDir: 1,
      stomps: 0, lastSwapStomps: 0, invulnT: 0, flashT: 0,
      cycle: 0, cyclePack: null, lastPortalX: REFLEXO.PORTAL_X[0],
      msgKey: "reflexoHint", msgT: 3.6, barW: 1, dead: false, stompedOnce: false, _prevDash: false,
    };
  }
  function reflexoCyclePack() { // Estrela Guia garantida junto ao portal de saída + anéis repostos
    const rf = G.reflexo, L = G.level;
    if (!rf) return;
    if (rf.cyclePack) { const i = L.pacotes.indexOf(rf.cyclePack); if (i >= 0) L.pacotes.splice(i, 1); }
    const px = rf.lastPortalX < 480 ? rf.lastPortalX + 70 : rf.lastPortalX - 70;
    rf.cyclePack = { x: px, y: REFLEXO.CYCLE_PACK_Y, give: "estrelaguia", cd: 0, cycle: true };
    L.pacotes.push(rf.cyclePack);
    for (const r of L.aneis) if (r.respawn) { r.got = false; r.respawnT = 0; }
    rf.cycle++;
  }
  function stompReflexo() {
    const rf = G.reflexo, p = G.player;
    rf.hp -= 1; rf.stomps += 1;
    rf.flashT = 0.3; rf.invulnT = 0.8; rf.stompedOnce = true;
    p.vy = bounceVy(REFLEXO.BOUNCE, p.grav || 1); p.onGround = false; p.standing = null;
    G.shake = 0.25; G.shakeMag = 6;
    sfx.bossHit(); sfx.glass();
    burst(480, REFLEXO.CENTER_Y - 20, "#e8eefc", 20, "star");
    if (rf.hp <= 0) {
      rf.state = "morto"; rf.t = 1.8; rf.dead = true; rf.echoes = [];
      rf.msgKey = "reflexoDown"; rf.msgT = 2.4;
      sfx.bossDie();
      burst(480, REFLEXO.CENTER_Y - 20, "#e8eefc", 26); burst(480, REFLEXO.CENTER_Y - 20, "#b06ae0", 18);
      G.shake = 0.5; G.shakeMag = 8;
    } else {
      rf.msgKey = ["reflexoFour", "reflexoThree", "reflexoTwo", "reflexoOne"][REFLEXO.HP - rf.hp - 1] || "reflexoOne";
      rf.msgT = 2.2;
      rf.state = "recompoe"; rf.t = REFLEXO.RECOMPOE;
      reflexoCyclePack();
    }
  }
  function reflexoMove(dt) {
    const rf = G.reflexo, R = REFLEXO;
    const box = () => ({ x: rf.x, y: rf.y, w: R.W, h: R.H });
    rf.x += rf.vx * dt;
    rf.x = Math.max(4, Math.min(960 - R.W - 4, rf.x));
    for (const s of solids()) {
      if (!overlap(box(), s)) continue;
      if (rf.vx > 0) rf.x = s.x - R.W; else if (rf.vx < 0) rf.x = s.x + s.w;
    }
    const prevFeet = rf.y + R.H;
    rf.y += rf.vy * dt;
    rf.onGround = false;
    for (const s of solids()) {
      if (!overlap(box(), s)) continue;
      if (rf.vy >= 0 && prevFeet <= s.y + 8) { rf.y = s.y - R.H; rf.vy = 0; rf.onGround = true; }
      else if (rf.vy < 0 && prevFeet - R.H >= s.y + s.h - 8) { rf.y = s.y + s.h; rf.vy = 0; }
    }
    if (rf.y > R.FLOOR_Y - R.H + 40) { rf.y = R.FLOOR_Y - R.H; rf.vy = 0; rf.onGround = true; } // nunca cai do mundo
  }
  function updateReflexo(dt) {
    const rf = G.reflexo;
    if (!rf) return;
    const R = REFLEXO, p = G.player, L = G.level;
    if (rf.msgT > 0) rf.msgT -= dt;
    if (rf.flashT > 0) rf.flashT -= dt;
    if (rf.invulnT > 0) rf.invulnT -= dt;
    rf.barW += (rf.hp / R.HP - rf.barW) * Math.min(1, dt * 5);
    if (rf.state === "morto") { rf.t -= dt; return; }
    const pcx = p.x + p.w / 2, rcx = rf.x + R.W / 2;
    // ecos: regista o pulo/dash da Faísca (o fantasma telegrafa ECHO_TELE antes)
    const dashing = p.dashT > 0 || p.glideDashT > 0;
    if (rf.state === "espelha") {
      if (p._jumpedNow) rf.echoes.push({ kind: "jump", at: G.time + R.ECHO_DELAY });
      if (dashing && !rf._prevDash) rf.echoes.push({ kind: "dash", at: G.time + R.ECHO_DELAY });
      rf.surgeT -= dt;
      if (rf.surgeT <= 0) {
        rf.echoes.push({ kind: "dash", at: G.time + R.ECHO_TELE, surge: true });
        rf.surgeT = reflexoPhase(rf.hp) ? R.SURGE_PERIOD_FAST : R.SURGE_PERIOD;
        rf.msgKey = "reflexoEcho"; rf.msgT = 1.2; sfx.echoWarn();
      }
    }
    rf._prevDash = dashing;
    for (let i = rf.echoes.length - 1; i >= 0; i--) {
      const e = rf.echoes[i];
      if (G.time < e.at) continue;
      rf.echoes.splice(i, 1);
      if (rf.state !== "espelha") continue;
      if (e.kind === "jump" && rf.onGround) { rf.vy = -PHYS.JUMP; rf.onGround = false; }
      if (e.kind === "dash") { rf.dashDir = pcx >= rcx ? 1 : -1; rf.dashT = R.DASH_TIME; sfx.launch(); }
    }
    // atravessar um portal desincroniza o Reflexo
    if (G._portalUsed && rf.state === "espelha") {
      rf.state = "desync"; rf.t = R.DESYNC_GLIDE; rf.echoes = []; rf.dashT = 0;
      rf.lastPortalX = pcx < 480 ? R.PORTAL_X[0] : R.PORTAL_X[1];
      sfx.desync();
    }
    switch (rf.state) {
      case "espelha": {
        const target = reflexoMirrorCx(pcx);
        const sp = reflexoPhase(rf.hp) ? R.MIRROR_SPEED_FAST : R.MIRROR_SPEED;
        if (rf.dashT > 0) { rf.dashT -= dt; rf.vx = rf.dashDir * R.DASH_SPEED; }
        else rf.vx = Math.max(-sp, Math.min(sp, (target - rcx) * 6));
        rf.vy += PHYS.GRAV * (rf.vy < 0 ? 1 : PHYS.FALL_MULT) * dt;
        if (rf.vy > PHYS.MAX_FALL) rf.vy = PHYS.MAX_FALL;
        reflexoMove(dt);
        if (overlap(p, { x: rf.x, y: rf.y, w: R.W, h: R.H })) {
          const stomp = stompHit(p, { y: rf.y, h: R.H }, p.grav, R.STOMP_MIN_VY, 22);
          if (stomp) { p.vy = bounceVy(R.BOUNCE, p.grav); p.onGround = false; sfx.shield(); burst(rf.x + R.W / 2, rf.y, "#cfd8e8", 6, "spark"); }
          else hurt(rf.x + R.W / 2);
        }
        break;
      }
      case "desync": { // desliza ao estrado central (nunca magoa)
        rf.t -= dt;
        const tx = 480 - R.W / 2, ty = R.CENTER_Y - R.H;
        rf.x += (tx - rf.x) * Math.min(1, dt * 8);
        rf.y += (ty - rf.y) * Math.min(1, dt * 8);
        rf.vx = 0; rf.vy = 0;
        if (rf.t <= 0) { rf.state = "atordoado"; rf.t = R.OPEN_TIME; rf.x = tx; rf.y = ty; rf.msgKey = "reflexoOpen"; rf.msgT = 2.2; }
        break;
      }
      case "atordoado": {
        rf.t -= dt;
        if (overlap(p, reflexoStompBox(rf.x, rf.y))) {
          const stomp = stompHit(p, { y: rf.y, h: R.H }, p.grav, R.STOMP_MIN_VY, 24);
          if (stomp && rf.invulnT <= 0) stompReflexo();
          else if (!stomp) p.vx = (pcx < 480 ? -1 : 1) * 240; // empurra sem magoar
        }
        if (rf.state === "atordoado" && rf.t <= 0) {
          rf.state = "recompoe"; rf.t = R.RECOMPOE; rf.msgKey = "reflexoClosed"; rf.msgT = 1.8;
          reflexoCyclePack();
        }
        break;
      }
      case "recompoe": { // volta à posição espelhada (nunca magoa)
        rf.t -= dt;
        const tx = reflexoMirrorCx(pcx) - R.W / 2, ty = R.FLOOR_Y - R.H;
        rf.x += (tx - rf.x) * Math.min(1, dt * 6);
        rf.y += (ty - rf.y) * Math.min(1, dt * 6);
        if (rf.t <= 0) {
          rf.x = tx; rf.y = ty; rf.vx = 0; rf.vy = 0; rf.onGround = true;
          if (rf.stomps > 0 && rf.stomps % 2 === 0 && rf.stomps !== rf.lastSwapStomps) {
            rf.state = "swapWarn"; rf.t = R.SWAP_WARN; rf.msgKey = "reflexoSwap"; rf.msgT = 2.0; sfx.swapWarn();
          } else { rf.state = "espelha"; rf.surgeT = Math.min(rf.surgeT, 2.5); }
        }
        break;
      }
      case "swapWarn": {
        rf.t -= dt;
        if (rf.t <= 0) {
          L._swapSide = L._swapSide ^ 1;
          rf.lastSwapStomps = rf.stomps;
          rf.state = "espelha"; rf.surgeT = Math.min(rf.surgeT, 2.5);
          burst(480, R.CENTER_Y - 60, "#e8eefc", 16, "star");
          sfx.prism();
        }
        break;
      }
    }
    rf.face = rf.vx > 8 ? 1 : rf.vx < -8 ? -1 : rf.face;
    rf.runT += Math.abs(rf.vx) * dt * 0.04;
  }

  // ---------- tempo (Fase 10): ampulhetas-interruptor ----------
  // Tocar (jogador ou clone) inverte o fluxo da zona; o estado lê-se na cor
  // da ampulheta (dourada = lento, azul = rápido) e da faixa. Cooldown 0,8s;
  // a inversão a meio de salto só aplica ao pousar (flowApplyDecision).
  function updateTime(dt) {
    const L = G.level, p = G.player;
    if (!L._ampulhetas || !L._ampulhetas.length) return;
    for (const h of L._ampulhetas) {
      if (h.cd > 0) h.cd -= dt;
      if (h.flashT > 0) h.flashT -= dt;
      const box = hourglassBox(h);
      const touching = overlap(p, box) || !!(G.clone && G.clone.active && overlap(G.clone, box));
      if (touching && !h.touching && h.cd <= 0) {
        L._fluxoInv[h.zone] = !L._fluxoInv[h.zone];
        h.cd = TIME.SWITCH_CD; h.flashT = 0.35;
        sfx.ampulheta();
        burst(h.x, h.y - 26, zoneFlowOf(L._zonasTempo[h.zone], L._fluxoInv[h.zone]) === "lento" ? "#f2c94c" : "#5db9f2", 10, "spark");
      }
      h.touching = touching;
    }
  }

  // ---------- chefe da Fase 10: Esfinge do Tempo ----------
  // Mostra uma sequência de símbolos (sol/lua/estrela) em loop sobre a
  // cabeça; pisar as estátuas na ordem abre o núcleo-cristal 3,6s (▼) para
  // 1 de 6 pisadas. Estátua errada: onda de areia telegrafada (0,95s) e
  // esquivável (saltável ou refúgio nas estátuas), sequência recomeça com
  // aviso — nunca dano instantâneo. A runa no chão repete a sequência sem
  // castigo (o progresso mantém-se). Uma só aceleração: à 2ª pisada a
  // sequência passa a 4 símbolos (a onda não acelera). Contacto corporal
  // empurra/ricochete sem magoar; pacote Reflexo garantido por ciclo.
  function makeEsfinge() {
    return {
      hp: SPHINX.HP, state: "mostra", t: 0, showT: 0,
      seq: esfingeSequence(Math.random, esfingeSeqLen(SPHINX.HP)), progress: 0,
      waves: [], invulnT: 0, flashT: 0, cycle: 0, cyclePack: null, stomps: 0,
      msgKey: "esfingeHint", msgT: 3.6, barW: 1, dead: false, stompedOnce: false, face: -1,
    };
  }
  function esfingeCyclePack() { // Reflexo garantido do lado do jogador + anéis repostos
    const es = G.esfinge, L = G.level;
    if (!es) return;
    if (es.cyclePack) { const i = L.pacotes.indexOf(es.cyclePack); if (i >= 0) L.pacotes.splice(i, 1); }
    const pcx = G.player ? G.player.x + G.player.w / 2 : 480;
    const px = pcx < 480 ? SPHINX.CYCLE_PACK_X[0] : SPHINX.CYCLE_PACK_X[1];
    es.cyclePack = { x: px, y: SPHINX.CYCLE_PACK_Y, give: "reflexo", cd: 0, cycle: true };
    L.pacotes.push(es.cyclePack);
    for (const r of L.aneis) if (r.respawn) { r.got = false; r.respawnT = 0; }
    es.cycle++;
  }
  function esfingeNewSequence() {
    const es = G.esfinge;
    es.seq = esfingeSequence(Math.random, esfingeSeqLen(es.hp));
    es.progress = 0; es.showT = 0; es.state = "mostra";
  }
  function stompEsfinge() {
    const es = G.esfinge, p = G.player;
    es.hp -= 1; es.stomps += 1;
    es.flashT = 0.3; es.invulnT = SPHINX.INVULN_AFTER;
    es.stompedOnce = true;
    p.vy = bounceVy(SPHINX.BOUNCE, p.grav || 1); p.onGround = false; p.standing = null;
    G.shake = 0.25; G.shakeMag = 6;
    sfx.bossHit(); sfx.bossThud();
    burst(480, SPHINX.CORE.y + SPHINX.CORE.h / 2, "#ffe27a", 22, "star");
    if (es.hp <= 0) {
      es.state = "morto"; es.t = 1.8; es.dead = true; es.waves = [];
      es.msgKey = "esfingeDown"; es.msgT = 2.4;
      sfx.bossDie();
      burst(480, 380, "#ffe27a", 26); burst(480, 380, "#e8cf8f", 18);
      G.shake = 0.5; G.shakeMag = 8;
    } else {
      es.msgKey = ["esfingeFive", "esfingeFour", "esfingeThree", "esfingeTwo", "esfingeOne"][SPHINX.HP - es.hp - 1] || "esfingeOne";
      es.msgT = 2.2;
      es.state = "recupera"; es.t = SPHINX.RECOVER;
      esfingeCyclePack();
    }
  }
  function updateEsfinge(dt) {
    const es = G.esfinge, p = G.player, L = G.level;
    if (!es) return;
    const S = SPHINX;
    if (es.invulnT > 0) es.invulnT -= dt;
    if (es.flashT > 0) es.flashT -= dt;
    if (es.msgT > 0) es.msgT -= dt;
    es.barW += ((es.hp / S.HP) - es.barW) * Math.min(1, dt * 6);
    for (const st of L._estatuas || []) if (st._flashT > 0) st._flashT -= dt;
    if (es.state === "morto") {
      es.t -= dt;
      if (Math.random() < 0.3) burst(480 + (Math.random() - 0.5) * 160, 380 + (Math.random() - 0.5) * 80, "#e8cf8f", 3);
      return; // bandeira ativa: o jogador caminha até ela
    }
    // runa de repetição: reinicia o ciclo de mostra sem tocar no progresso
    const runeBox = { x: S.RUNE_X - 18, y: S.FLOOR_Y - 44, w: 36, h: 44 };
    const runeTouch = overlap(p, runeBox) || !!(G.clone && G.clone.active && overlap(G.clone, runeBox));
    if (runeTouch && !es._runeOn && (es.state === "mostra" || es.state === "entrada")) {
      es.showT = 0; es.msgKey = "esfingeRepeat"; es.msgT = 1.6;
      sfx.ampulheta();
      burst(S.RUNE_X, S.FLOOR_Y - 30, "#ffe27a", 8, "spark");
    }
    es._runeOn = runeTouch;
    // passos nas estátuas (jogador ou clone da carta; só ao entrar na estátua)
    if (es.state === "mostra" || es.state === "entrada") {
      for (const st of L._estatuas || []) {
        const on = p.standing === st || !!(G.clone && G.clone.active && G.clone.standing === st);
        if (on && !st._on) {
          st._flashT = 0.4;
          if (st.estatua === es.seq[es.progress]) {
            es.progress += 1;
            sfx.estatua();
            burst(st.x + st.w / 2, st.y - 30, "#ffe27a", 10, "star");
            if (es.progress >= es.seq.length) {
              es.state = "aberto"; es.t = S.OPEN_TIME;
              es.msgKey = "esfingeOpen"; es.msgT = 2.4;
              sfx.bellows();
              burst(480, S.CORE.y + S.CORE.h / 2, "#ffe27a", 18, "star");
            } else {
              es.state = "entrada";
              es.msgKey = "esfingeGood"; es.msgT = 1.4;
            }
          } else {
            es.state = "ondaAviso"; es.t = S.WAVE_TELE;
            es.msgKey = "esfingeWrong"; es.msgT = 2.2;
            sfx.ondaWarn();
            burst(480, S.FLOOR_Y - 10, "#e8cf8f", 12);
          }
        }
        st._on = on;
      }
    }
    switch (es.state) {
      case "mostra":
      case "entrada":
        es.showT += dt; // a sequência repete-se em loop: nunca punir por não decorar
        break;
      case "aberto": {
        es.t -= dt;
        const core = esfingeCoreBox(true);
        const wide = { x: core.x - S.STOMP_PAD, y: core.y, w: core.w + S.STOMP_PAD * 2, h: core.h };
        if (es.invulnT <= 0 && overlap(p, wide)) {
          if (stompHit(p, core, p.grav, S.STOMP_MIN_VY, 30) || p.dashT > 0 || p.form === "fogo" || p.form === "grande") { stompEsfinge(); break; }
          if (p.x + p.w / 2 < 480) p.x -= 160 * dt; else p.x += 160 * dt; // encostar empurra, nunca magoa
        }
        if (es.t <= 0) {
          es.msgKey = "esfingeClosed"; es.msgT = 1.8;
          esfingeNewSequence(); // o núcleo fecha e a sequência recomeça (mesma luta, sem castigo)
        }
        break;
      }
      case "ondaAviso":
        es.t -= dt;
        if (es.t <= 0) {
          es.state = "onda";
          es.waves = [
            { x: 480 - S.WAVE_W, dir: -1 }, { x: 480, dir: 1 },
          ];
          es.msgKey = "esfingeWave"; es.msgT = 1.8;
          sfx.onda();
        }
        break;
      case "onda": {
        let alive = false;
        for (const w of es.waves) {
          w.x += w.dir * S.WAVE_SPEED * dt;
          if (w.x + S.WAVE_W > -40 && w.x < L.largura + 40) alive = true;
          const box = { x: w.x + 6, y: S.FLOOR_Y - S.WAVE_H, w: S.WAVE_W - 12, h: S.WAVE_H };
          if (overlap(p, box)) hurt(w.x + S.WAVE_W / 2);
        }
        if (!alive) {
          es.waves = [];
          es.progress = 0; es.showT = 0; es.state = "mostra"; // mesma sequência, do princípio (avisado)
          es.msgKey = "esfingeShow"; es.msgT = 1.8;
        }
        break;
      }
      case "recupera":
        es.t -= dt;
        if (es.t <= 0) {
          const wasPhase = esfingePhase(es.hp + 1);
          esfingeNewSequence();
          if (esfingePhase(es.hp) > wasPhase) { es.msgKey = "esfingeFourSymbols"; es.msgT = 2.4; } // a única aceleração
        }
        break;
    }
    // núcleo fechado: pisada ricocheteia (escudo), lateral empurra — nunca magoa
    if (es.state !== "aberto" && es.state !== "morto") {
      const core = esfingeCoreBox(false);
      if (overlap(p, core)) {
        if (stompHit(p, core, p.grav, S.STOMP_MIN_VY, 30)) {
          // ricochete curto + deslize lateral: nunca vira trampolim infinito
          // (o jogador escorrega para o estrado da estátua central)
          p.vy = bounceVy(280, p.grav || 1); p.onGround = false; p.standing = null;
          p.x += (p.x + p.w / 2 < 480 ? -1 : 1) * 90 * dt;
          sfx.shield();
          burst(480, core.y + 4, "#cfd8e8", 5, "spark");
        } else if (p.x + p.w / 2 < 480) p.x -= 160 * dt; else p.x += 160 * dt;
      }
    }
    es.face = p.x + p.w / 2 >= 480 ? 1 : -1;
  }

  // ---------- chefe da Fase 7: Leviatã Lunar ----------
  // Máquina: submerso -> emergeWarn (bolhas/sombra) -> emerge -> spitWarn
  // (recua + mira) -> cospe (jatos espelhados) -> baixa (janela de pisada)
  // -> submerge -> submerso. A cada 2 pisadas: flipwarn (1s) inverte
  // gravSign; a inversão adiada aplica-se ao pousar (gravApplyDecision) e
  // a Âncora ignora-a (resolveGravSign). Contacto corporal empurra sem
  // magoar; só os jatos magoam (a forma de água é imune).
  function leviSubmergedY(grav) { return grav < 0 ? LEVI.CEIL_FACE - LEVI.HEAD_H - 16 : LEVI.WATER_Y + 40; }
  function leviHighY(grav) { return grav < 0 ? LEVI.HIGH_Y_INV : LEVI.HIGH_Y; }
  function leviLowY(grav) { return grav < 0 ? LEVI.LOW_Y_INV : LEVI.LOW_Y; }
  function makeLeviathan() {
    return {
      hp: LEVI.HP, state: "submerso", t: 1.4, x: LEVI.POINTS[1], headY: leviSubmergedY(1),
      gravSign: 1, jets: [], jetsLeft: 0, jetT: 0, invulnT: 0, flashT: 0, bob: 0,
      cycle: 0, cyclePack: null, stomps: 0,
      msgKey: "leviHint", msgT: 3.6, barW: 1, dead: false, stompedOnce: false, face: -1,
    };
  }
  function leviathanCyclePack() { // Âncora garantida do lado do jogador + anéis desse lado
    const lv = G.leviathan, L = G.level;
    if (!lv) return;
    if (lv.cyclePack) { const i = L.pacotes.indexOf(lv.cyclePack); if (i >= 0) L.pacotes.splice(i, 1); }
    const pcx = G.player ? G.player.x + G.player.w / 2 : 480;
    const px = pcx < 480 ? LEVI.CYCLE_PACK_X[0] : LEVI.CYCLE_PACK_X[1];
    const py = lv.gravSign < 0 ? LEVI.CYCLE_PACK_Y_INV : LEVI.CYCLE_PACK_Y;
    lv.cyclePack = { x: px, y: py, give: "ancora", cd: 0, cycle: true };
    L.pacotes.push(lv.cyclePack);
    for (const r of L.aneis) if (r.respawn && (lv.gravSign < 0 ? r.y < 240 : r.y > 300)) { r.got = false; r.respawnT = 0; }
    lv.cycle++;
  }
  function leviathanHeadBox(lv) { return { x: lv.x - LEVI.HEAD_W / 2, y: lv.headY, w: LEVI.HEAD_W, h: LEVI.HEAD_H }; }
  function leviathanSpit() {
    const lv = G.leviathan, p = G.player;
    const mx = lv.x + lv.face * 30, my = lv.headY + LEVI.HEAD_H / 2;
    const tx = leviJetTargetX(p.x + p.w / 2), ty = p.y + p.h / 2;
    const v = leviJetVelocity(mx, my, tx, ty, lv.gravSign);
    lv.jets.push({ x: mx, y: my, vx: v.vx, vy: v.vy });
    sfx.spit(); burst(mx, my, "#7cc4ff", 5);
  }
  function stompLeviathan() {
    const lv = G.leviathan, p = G.player;
    lv.hp -= 1; lv.stomps += 1;
    lv.flashT = 0.3; lv.invulnT = LEVI.INVULN_AFTER;
    lv.stompedOnce = true;
    p.vy = bounceVy(LEVI.BOUNCE, p.grav || 1); p.onGround = false; p.standing = null;
    G.shake = 0.25; G.shakeMag = 6;
    sfx.bossHit(); sfx.bossThud();
    burst(lv.x, lv.headY + LEVI.HEAD_H / 2, "#aee3ff", 22, "star");
    if (lv.hp <= 0) {
      lv.state = "morto"; lv.t = 1.8; lv.dead = true; lv.jets = [];
      lv.gravSign = 1; // a arena normaliza: o jogador volta ao chão e à bandeira
      lv.msgKey = "leviDown"; lv.msgT = 2.4;
      sfx.bossDie();
      burst(lv.x, lv.headY + 24, "#aee3ff", 26); burst(lv.x, lv.headY + 24, "#5a7fd4", 18);
      G.shake = 0.5; G.shakeMag = 8;
    } else {
      lv.msgKey = ["leviFour", "leviThree", "leviTwo", "leviOne"][LEVI.HP - lv.hp - 1] || "leviOne";
      lv.msgT = 2.2;
      lv.state = lv.stomps % 2 === 0 ? "flipwarn" : "recupera";
      lv.t = lv.state === "flipwarn" ? LEVI.FLIP_WARN : 0.6;
      if (lv.state === "flipwarn") { lv.msgKey = "leviFlip"; lv.msgT = LEVI.FLIP_WARN + 0.6; sfx.leviWarn(); }
      leviathanCyclePack();
    }
  }
  function updateLeviathan(dt) {
    const lv = G.leviathan;
    if (!lv) return;
    const p = G.player;
    const ph = leviPhase(lv.hp);
    if (lv.msgT > 0) lv.msgT -= dt;
    if (lv.flashT > 0) lv.flashT -= dt;
    if (lv.invulnT > 0) lv.invulnT -= dt;
    lv.bob += dt;
    lv.barW += (lv.hp / LEVI.HP - lv.barW) * Math.min(1, dt * 5);
    lv.face = p && p.x + p.w / 2 < lv.x ? -1 : 1;
    if (lv.state === "morto") {
      lv.t -= dt; lv.headY += 55 * dt; // afunda-se no adeus
      if (Math.random() < 0.3) burst(lv.x + (Math.random() - 0.5) * 60, Math.max(LEVI.WATER_Y, lv.headY + 20), "#aee3ff", 3);
      if (lv.t <= 0) finishLevel();
      return;
    }
    const grav = lv.gravSign;
    if (lv.state === "submerso") {
      lv.headY = leviSubmergedY(grav);
      lv.t -= dt;
      if (lv.t <= 0) { lv.state = "emergeWarn"; lv.t = LEVI.EMERGE_WARN; sfx.leviWarn(); }
    } else if (lv.state === "emergeWarn") { // bolhas/sombra na coluna de emergência
      lv.headY = leviSubmergedY(grav);
      lv.t -= dt;
      const by = grav < 0 ? LEVI.CEIL_FACE + 6 : LEVI.WATER_Y - 4;
      if (Math.random() < 0.5) burst(lv.x + (Math.random() - 0.5) * 44, by, "#bfe8ff", 2);
      if (lv.t <= 0) { lv.state = "emerge"; lv.t = LEVI.RISE_TIME; sfx.spit(); }
    } else if (lv.state === "emerge") {
      lv.t -= dt;
      const u = 1 - Math.max(0, lv.t) / LEVI.RISE_TIME;
      lv.headY = leviSubmergedY(grav) + (leviHighY(grav) - leviSubmergedY(grav)) * u;
      if (lv.t <= 0) { lv.state = "spitWarn"; lv.t = LEVI.SPIT_WARN; lv.msgKey = "leviSpit"; lv.msgT = 1.4; sfx.leviWarn(); }
    } else if (lv.state === "spitWarn") { // cabeça recua e mira (telegrafia dos jatos)
      lv.t -= dt;
      const back = Math.min(1, (LEVI.SPIT_WARN - lv.t) / 0.3) * 10;
      lv.headY = leviHighY(grav) + (grav < 0 ? -back : back) + Math.sin(lv.bob * 4) * 2;
      if (lv.t <= 0) { lv.state = "cospe"; lv.jetsLeft = LEVI.JETS[ph]; lv.jetT = 0.1; lv.t = LEVI.JETS[ph] * LEVI.JET_GAP[ph] + 0.4; }
    } else if (lv.state === "cospe") {
      lv.headY = leviHighY(grav) + Math.sin(lv.bob * 4) * 4;
      lv.jetT -= dt;
      if (lv.jetsLeft > 0 && lv.jetT <= 0) { leviathanSpit(); lv.jetsLeft--; lv.jetT = LEVI.JET_GAP[ph]; }
      lv.t -= dt;
      if (lv.t <= 0) { lv.state = "baixa"; lv.t = LEVI.LOW_TIME + 0.3; lv.msgKey = "leviLow"; lv.msgT = 1.6; }
    } else if (lv.state === "baixa") { // janela de pisada (▼ + anel de tempo)
      lv.t -= dt;
      const u = Math.min(1, (LEVI.LOW_TIME + 0.3 - lv.t) / 0.3);
      lv.headY = leviHighY(grav) + (leviLowY(grav) - leviHighY(grav)) * u + Math.sin(lv.bob * 5) * 3;
      if (lv.t <= 0) { lv.state = "submerge"; lv.t = 0.35; }
    } else if (lv.state === "submerge" || lv.state === "recupera") {
      lv.t -= dt;
      lv.headY += (leviSubmergedY(grav) - lv.headY) * Math.min(1, dt * 8);
      if (lv.t <= 0) {
        lv.state = "submerso"; lv.t = LEVI.SUBMERGE[ph];
        lv.x = lv.x === LEVI.POINTS[0] ? LEVI.POINTS[1] : LEVI.POINTS[0]; // alterna a bacia
      }
    } else if (lv.state === "flipwarn") { // aviso de inversão: arena pisca, setas e som
      lv.t -= dt;
      lv.headY += (leviSubmergedY(grav) - lv.headY) * Math.min(1, dt * 8);
      if (Math.random() < 0.4) burst(lv.x + (Math.random() - 0.5) * 60, grav < 0 ? LEVI.CEIL_FACE + 8 : LEVI.WATER_Y - 6, "#c9b8ff", 2);
      if (lv.t <= 0) {
        lv.gravSign = -grav;
        lv.state = "submerso"; lv.t = LEVI.SUBMERGE[ph];
        lv.x = lv.x === LEVI.POINTS[0] ? LEVI.POINTS[1] : LEVI.POINTS[0];
        lv.msgKey = "leviFlipped"; lv.msgT = 2.2;
        sfx.leviFlip(); G.shake = 0.3; G.shakeMag = 5;
        leviathanCyclePack(); // Âncora do novo lado do jogador
      }
    }
    // jatos de maré (balística espelhada; a forma de água é imune)
    lv.jets = lv.jets.filter((j) => {
      j.vy += LEVI.JET_GRAV * lv.gravSign * dt; j.x += j.vx * dt; j.y += j.vy * dt;
      if (j.y > PHYS.WORLD_H || j.y + LEVI.JET_R < PHYS.WORLD_TOP || j.x < -20 || j.x > G.level.largura + 20) return false;
      if (Math.abs(p.x + p.w / 2 - j.x) < p.w / 2 + LEVI.JET_R && Math.abs(p.y + p.h / 2 - j.y) < p.h / 2 + LEVI.JET_R) {
        if (p.form === "agua") { burst(j.x, j.y, "#7cc4ff", 8); sfx.pack(); }
        else hurt(j.x);
        return false;
      }
      return true;
    });
    // cabeça: pisada só na janela baixa; contacto corporal empurra sem magoar
    if (lv.state === "emerge" || lv.state === "spitWarn" || lv.state === "cospe" || lv.state === "baixa") {
      const hb = leviathanHeadBox(lv);
      const wide = { x: hb.x - LEVI.STOMP_MARGIN, y: hb.y - 34, w: hb.w + LEVI.STOMP_MARGIN * 2, h: hb.h + 68 };
      const headHit = stompHit(p, hb, p.grav || 1, 40, 30);
      if (lv.state === "baixa" && lv.invulnT <= 0 && headHit && overlap(p, wide)) { stompLeviathan(); return; }
      if (overlap(p, hb)) {
        if (headHit) { p.vy = bounceVy(380, p.grav || 1); p.onGround = false; p.standing = null; } // ricochete, sem contar nem magoar
        else {
          const pcx = p.x + p.w / 2;
          p.x = pcx < lv.x ? hb.x - p.w : hb.x + hb.w;
          p.vx = 0;
        }
      }
    }
  }

  // ---------- chefe da Fase 5: Guardião de Cristal ----------
  function makeGuardian() {
    return {
      hp: GUARD.HP, state: "fechado", t: 2, x: 480, y: GUARD.BODY_Y,
      crystals: GUARD.CRYSTALS.map((c) => ({ x: c.x, y: c.y, litT: 0 })),
      beamKind: "h", beamState: "off", beamT: 1.4, echoT: 3.2,
      invulnT: 0, flashT: 0, cycle: 0, cyclePack: null,
      msgKey: "guardianHint", msgT: 3.6, barW: 1, dead: false, stompedOnce: false, face: 1,
    };
  }
  function guardianCyclePack() { // Lume garantido junto ao núcleo + anéis a cada ciclo
    const gd = G.guardian, L = G.level;
    if (!gd) return;
    if (gd.cyclePack) { const i = L.pacotes.indexOf(gd.cyclePack); if (i >= 0) L.pacotes.splice(i, 1); }
    const pcx = G.player ? G.player.x + G.player.w / 2 : 480;
    const px = pcx < 480 ? GUARD.CYCLE_PACK_X[0] : GUARD.CYCLE_PACK_X[1];
    gd.cyclePack = { x: px, y: GUARD.CYCLE_PACK_Y, give: "lume", cd: 0, cycle: true };
    L.pacotes.push(gd.cyclePack);
    for (const r of L.aneis) if (r.respawn && r.y < 320) { r.got = false; r.respawnT = 0; }
    gd.cycle++;
  }
  function lightGuardianCrystal(c) {
    const gd = G.guardian;
    if (!gd || gd.dead || gd.state !== "fechado") return;
    const wasLit = c.litT > 0;
    c.litT = GUARD.CRYSTAL_TIME;
    sfx.crystal();
    burst(c.x, c.y, "#8be9ff", 12, "spark");
    if (gd.crystals.every((k) => k.litT > 0)) {
      gd.state = "aberto"; gd.t = GUARD.OPEN_TIME;
      gd.beamState = "off"; gd.beamT = GUARD.BEAM_OFF[guardPhase(gd.hp)];
      gd.msgKey = "guardianOpen"; gd.msgT = 2.6;
      sfx.lume();
    } else if (!wasLit) {
      gd.msgKey = "guardianCrystal"; gd.msgT = 2.2;
    }
  }
  function closeGuardianCore() {
    const gd = G.guardian;
    gd.state = "fechado"; gd.t = 0;
    for (const c of gd.crystals) c.litT = 0;
    gd.beamState = "off"; gd.beamT = GUARD.BEAM_OFF[guardPhase(gd.hp)];
    gd.msgKey = "guardianClosed"; gd.msgT = 2.4;
    guardianCyclePack();
  }
  function stompGuardian() {
    const gd = G.guardian, p = G.player;
    gd.hp -= 1;
    gd.flashT = 0.3; gd.invulnT = GUARD.INVULN_AFTER;
    gd.stompedOnce = true;
    p.vy = bounceVy(GUARD.BOUNCE, p.grav || 1); p.onGround = false;
    G.shake = 0.25; G.shakeMag = 6;
    sfx.bossHit(); sfx.bossThud();
    burst(480, GUARD.CORE.y + 20, "#c9b8ff", 22, "star");
    if (gd.hp <= 0) {
      gd.state = "morto"; gd.t = 1.6; gd.dead = true;
      gd.msgKey = "guardianDown"; gd.msgT = 2.2;
      sfx.bossDie();
      for (const c of gd.crystals) burst(c.x, c.y, "#8be9ff", 16, "star");
    } else {
      gd.state = "recupera"; gd.t = 1.2;
      for (const c of gd.crystals) c.litT = 0;
      gd.msgKey = ["guardianFour", "guardianThree", "guardianTwo", "guardianOne"][GUARD.HP - gd.hp - 1] || "guardianOne";
      gd.msgT = 2.2;
      guardianCyclePack();
    }
  }
  function guardianBodyBox() {
    const gd = G.guardian;
    const lift = gd && gd.state === "recupera" ? -8 * Math.sin(Math.max(0, gd.t) / 1.2 * Math.PI) : 0;
    return { x: 480 - GUARD.W / 2, y: GUARD.BODY_Y + lift, w: GUARD.W, h: GUARD.H };
  }
  function updateGuardian(dt) {
    const gd = G.guardian;
    if (!gd) return;
    const p = G.player, L = G.level;
    if (gd.msgT > 0) gd.msgT -= dt;
    if (gd.flashT > 0) gd.flashT -= dt;
    if (gd.invulnT > 0) gd.invulnT -= dt;
    gd.barW += (gd.hp / GUARD.HP - gd.barW) * Math.min(1, dt * 5);
    if (gd.state === "morto") { if (gd.t > 0) gd.t -= dt; return; }
    const ph = guardPhase(gd.hp);
    if (gd.state === "aberto") {
      gd.t -= dt;
      if (gd.t <= 0) closeGuardianCore();
    } else if (gd.state === "recupera") {
      gd.t -= dt; // reposicionamento nunca magoa
      if (gd.t <= 0) { gd.state = "fechado"; gd.beamState = "off"; gd.beamT = GUARD.BEAM_OFF[ph]; }
    } else { // fechado: cristais, feixes e ecos
      for (const c of gd.crystals) if (c.litT > 0) c.litT -= dt;
      gd.beamT -= dt;
      if (gd.beamT <= 0) {
        if (gd.beamState === "off") { gd.beamState = "warn"; gd.beamT = GUARD.BEAM_WARN; }
        else if (gd.beamState === "warn") { gd.beamState = "on"; gd.beamT = GUARD.BEAM_ON; sfx.beam(); }
        else { gd.beamState = "off"; gd.beamT = GUARD.BEAM_OFF[ph]; gd.beamKind = gd.beamKind === "h" ? "v" : "h"; }
      }
      if (gd.beamState === "on") {
        for (const s of guardBeamSegments(gd.beamKind)) {
          if (overlap(p, beamSegRect(s))) { hurt((s.x1 + s.x2) / 2); break; }
        }
      }
      gd.echoT -= dt;
      if (gd.echoT <= 0) {
        const active = L.inimigos.filter((e) => e.tipo === "eco" && !e.dead).length;
        if (active < GUARD.MAX_ECHOES[ph]) {
          const pcx = p.x + p.w / 2;
          const sx = pcx < 480 ? 780 : 180; // invoca longe do jogador
          L.inimigos.push({ tipo: "eco", x: sx - 60, y: 360, py: 360, x0: sx - 60, alcance: 120, dir: pcx < 480 ? -1 : 1, w: 30, h: 30, dead: false, dying: 0, spawnT: LIGHT.ECHO_SPAWN_TELEGRAPH, t: 0 });
          burst(sx, 360, "#c9b8ff", 10, "spark");
          gd.echoT = GUARD.SUMMON_EVERY[ph];
        } else gd.echoT = 1;
      }
      // tocar num cristal lateral acende-o (de pé na plataforma)
      for (const c of gd.crystals) {
        if (overlap(p, { x: c.x - 24, y: c.y - 34, w: 48, h: 58 })) lightGuardianCrystal(c);
      }
    }
    // contacto com o corpo: a casca empurra/ricocheteia, nunca magoa
    const box = guardianBodyBox();
    if (gd.state === "aberto") {
      const core = GUARD.CORE;
      // caixa de pisada estende-se acima do núcleo: cair sobre o Guardião
      // aberto conta a pisada antes de o topo da casca ricochetear
      const coreBox = { x: core.x - GUARD.STOMP_MARGIN, y: core.y - 34, w: core.w + GUARD.STOMP_MARGIN * 2, h: core.h + 34 };
      const headHit = stompHit(p, core, p.grav || 1, 40, 34);
      if (gd.invulnT <= 0 && headHit && overlap(p, coreBox)) { stompGuardian(); return; }
    }
    if (overlap(p, box)) {
      const headHit = stompHit(p, box, p.grav || 1, 40, 30);
      if (headHit) { p.vy = bounceVy(380, p.grav || 1); p.onGround = false; } // ricochete na casca, sem contar nem magoar
      else { // aterrar ao lado da casca: empurrão lateral sem dano
        const pcx = p.x + p.w / 2;
        p.x = pcx < 480 ? box.x - p.w : box.x + box.w;
        p.vx = 0;
      }
    }
  }

  // ---------- Fase 11: coro (notas melódicas, sinos, pautas) ----------
  function updateChoir(dt) {
    const L = G.level, p = G.player;
    if (!L.coro) return;
    // notas: estado puro do relógio do mundo (ou do bridgeT do sino); o tom
    // toca quando a nota surge, o brilho avisa 1,0s antes de sumir
    for (const nt of L._notas || []) {
      if (nt.bridge) {
        const sino = L._sinos[nt.bell];
        const st = bridgeStateAt(sino ? sino.bridgeT : 0);
        nt._state = st;
        nt.gone = !(st === "on" || st === "warn");
        if (nt.gone && p.standing === nt) { p.standing = null; p.onGround = false; }
        continue;
      }
      const st = notaStateAt(nt, G.time);
      if (st !== nt._state) {
        if (st === "on" && (nt._state === "ghost" || nt._state === "off")) {
          if (Math.abs(nt.x + nt.w / 2 - (p.x + p.w / 2)) < 640) sfx.nota(nt.note);
          burst(nt.x + nt.w / 2, nt.y + 4, "#ffe9a8", 4, "spark");
        }
        nt._state = st;
      }
      nt.gone = !(st === "on" || st === "warn");
      if (nt.gone && p.standing === nt) { p.standing = null; p.onGround = false; }
    }
    // sinos: toque (jogador ou clone) faz surgir a ponte; re-toque renova
    for (const sino of L._sinos || []) {
      if (sino.cd > 0) sino.cd -= dt;
      if (sino.bridgeT > 0) sino.bridgeT = Math.max(0, sino.bridgeT - dt);
      if (sino.flashT > 0) sino.flashT -= dt;
      const box = bellBox(sino);
      const touched = overlap(p, box) || !!(G.clone && G.clone.active && overlap(G.clone, box));
      if (touched && !sino.touching && sino.cd <= 0) {
        sino.bridgeT = CHOIR.BRIDGE_TELE + CHOIR.BRIDGE_TIME;
        sino.cd = CHOIR.BELL_CD; sino.flashT = 0.4;
        sfx.sino(sino.note);
        burst(sino.x, sino.y - 30, "#ffe9a8", 10, "star");
      }
      sino.touching = touched;
    }
    // pautas do céu: atravessar toca a nota (opcional, nunca bloqueia)
    for (const pt of L._pautas || []) {
      if (pt.got) continue;
      const box = { x: pt.x - CHOIR.PAUTA_R, y: pt.y - CHOIR.PAUTA_R, w: CHOIR.PAUTA_R * 2, h: CHOIR.PAUTA_R * 2 };
      if (overlap(p, box)) {
        pt.got = true; sfx.nota(pt.note);
        burst(pt.x, pt.y, "#ffe9a8", 6, "star");
      }
    }
  }

  // ---------- Serafim do Coro (chefe da Fase 11) ----------
  function makeSerafim() {
    return {
      hp: SERAPHIM.HP, stomps: 0, dead: false, state: "mostra", t: 0, showT: 0,
      melody: seraphimMelody(Math.random, seraphimMelodyLen(SERAPHIM.HP)), progress: 0,
      notes: [], waves: [], volleyCycle: 0, volleyPattern: [], atkT: SERAPHIM.ATK_PERIOD, atkKind: 0,
      coreY: SERAPHIM.CORE_CLOSED_Y, flashT: 0, invulnT: 0, msgKey: "serafimShow", msgT: 2.4,
      barW: 0, cyclePack: null, runeCd: 0,
    };
  }
  function serafimCyclePack() {
    const sf = G.serafim, p = G.player, L = G.level;
    if (sf.cyclePack) { const i = L.pacotes.indexOf(sf.cyclePack); if (i >= 0) L.pacotes.splice(i, 1); sf.cyclePack = null; }
    const x = p && p.x + p.w / 2 > 480 ? SERAPHIM.CYCLE_PACK_X[1] : SERAPHIM.CYCLE_PACK_X[0];
    const pk = { x, y: SERAPHIM.CYCLE_PACK_Y, give: "tempo", cd: 0, cycle: true };
    L.pacotes.push(pk); sf.cyclePack = pk;
    for (const r of L.aneis) if (r.respawn) { r.got = false; r.respawnT = 0; }
  }
  function stompSerafim() {
    const sf = G.serafim, p = G.player;
    const wasPhase = seraphimPhase(sf.hp);
    sf.hp -= 1; sf.stomps += 1;
    sf.flashT = 0.3; sf.invulnT = SERAPHIM.INVULN_AFTER;
    p.vy = bounceVy(SERAPHIM.BOUNCE, p.grav || 1); p.onGround = false; p.standing = null;
    G.shake = 0.25; G.shakeMag = 6;
    sfx.bossHit(); sfx.bossThud(); sfx.sino(2);
    burst(SERAPHIM.CORE.x + SERAPHIM.CORE.w / 2, SERAPHIM.CORE.y + SERAPHIM.CORE.h / 2, "#ffe9a8", 22, "star");
    if (sf.hp <= 0) {
      sf.state = "morto"; sf.t = 1.8; sf.dead = true; sf.notes = []; sf.waves = [];
      sf.msgKey = "serafimDown"; sf.msgT = 2.4;
      sfx.bossDie();
      burst(480, 260, "#ffe9a8", 26); burst(480, 260, "#ffd9ec", 18);
      G.shake = 0.5; G.shakeMag = 8;
    } else {
      sf.msgKey = ["serafimFive", "serafimFour", "serafimThree", "serafimTwo", "serafimOne"][SERAPHIM.HP - sf.hp - 1] || "serafimOne";
      sf.msgT = 2.2;
      if (seraphimPhase(sf.hp) > wasPhase) { sf.msgKey = "serafimFourNotes"; sf.msgT = 2.4; } // a única aceleração
      sf.state = "recupera"; sf.t = SERAPHIM.RECOVER;
    }
  }
  function updateSerafim(dt) {
    const sf = G.serafim;
    if (!sf) return;
    const p = G.player, L = G.level;
    if (sf.flashT > 0) sf.flashT -= dt;
    if (sf.invulnT > 0) sf.invulnT -= dt;
    if (sf.msgT > 0) sf.msgT -= dt;
    if (sf.runeCd > 0) sf.runeCd -= dt;
    const targetBar = sf.dead ? 0 : sf.hp / SERAPHIM.HP;
    sf.barW += (targetBar - sf.barW) * Math.min(1, dt * 6);
    if (sf.state === "morto") { if (sf.t > 0) sf.t -= dt; return; }
    // projéteis em voo: notas da rajada (colunas) e ondas do coro (chão)
    for (const n of sf.notes) n.y += SERAPHIM.VOLLEY_SPEED * dt;
    sf.notes = sf.notes.filter((n) => n.y < SERAPHIM.FLOOR_Y);
    for (const w of sf.waves) w.x += w.dir * SERAPHIM.WAVE_SPEED * dt;
    sf.waves = sf.waves.filter((w) => w.x > -120 && w.x < 1080);
    for (const n of sf.notes) {
      const box = { x: n.x - SERAPHIM.NOTE_W / 2, y: n.y, w: SERAPHIM.NOTE_W, h: SERAPHIM.NOTE_H };
      if (overlap(p, box)) { hurt(n.x); n.y = SERAPHIM.FLOOR_Y + 10; }
    }
    for (const w of sf.waves) {
      const box = { x: w.x, y: SERAPHIM.FLOOR_Y - SERAPHIM.WAVE_H, w: SERAPHIM.WAVE_W, h: SERAPHIM.WAVE_H };
      if (overlap(p, box)) hurt(w.x + SERAPHIM.WAVE_W / 2);
    }
    const startVolley = () => {
      sf.volleyPattern = seraphimVolleyPattern(sf.volleyCycle);
      sf.volleyCycle += 1;
      sf.state = "rajadaAviso"; sf.t = SERAPHIM.VOLLEY_TELE;
      sf.msgKey = "serafimVolley"; sf.msgT = SERAPHIM.VOLLEY_TELE + 0.6;
      sfx.volleyWarn();
    };
    const startWave = () => {
      sf.state = "ondaAviso"; sf.t = SERAPHIM.WAVE_TELE;
      sf.msgKey = "serafimWave"; sf.msgT = SERAPHIM.WAVE_TELE + 0.6;
      sfx.corowaveWarn();
    };
    if (sf.state === "mostra") {
      sf.showT += dt;
      // runa: repete a melodia sem apagar o progresso (sem castigo)
      const runeBox = { x: SERAPHIM.RUNE_X - 18, y: SERAPHIM.FLOOR_Y - 20, w: 36, h: 20 };
      if (sf.runeCd <= 0 && (overlap(p, runeBox) || !!(G.clone && G.clone.active && overlap(G.clone, runeBox)))) {
        sf.showT = 0; sf.runeCd = 1.2;
        sf.msgKey = "serafimRepeat"; sf.msgT = 1.8; sfx.sino(1);
        burst(SERAPHIM.RUNE_X, SERAPHIM.FLOOR_Y - 24, "#ffe9a8", 6, "spark");
      }
      // sinos: pisar a plataforma-sino conta (jogador ou clone; só ao entrar)
      for (const st of L._sinosArena || []) {
        if (st._flashT > 0) st._flashT -= dt;
        const on = p.standing === st || !!(G.clone && G.clone.active && G.clone.standing === st);
        if (on && !st._on) {
          st._on = true; st._flashT = 0.4;
          const bell = SERAPHIM.BELLS.find((b) => b.sym === st.sino);
          sfx.sino(st.sino);
          burst(bell.x, st.y - 30, "#ffe9a8", 8, "star");
          if (st.sino === sf.melody[sf.progress]) {
            sf.progress += 1;
            if (sf.progress >= sf.melody.length) {
              sf.state = "desce"; sf.t = SERAPHIM.DESCEND_TIME;
              sf.msgKey = "serafimOpen"; sf.msgT = SERAPHIM.DESCEND_TIME + 1.2;
            } else { sf.msgKey = "serafimGood"; sf.msgT = 1.6; }
          } else {
            sf.progress = 0; // ordem errada: rajada esquivável, nunca dano instantâneo
            sf.msgKey = "serafimWrong"; sf.msgT = 2.0;
            startVolley();
          }
        } else if (!on) st._on = false;
      }
      // ataques periódicos alternam rajada/onda sem apagar o progresso
      if (sf.state === "mostra") {
        sf.atkT -= dt;
        if (sf.atkT <= 0) {
          sf.atkT = SERAPHIM.ATK_PERIOD;
          if (sf.atkKind % 2 === 0) startVolley(); else startWave();
          sf.atkKind += 1;
        }
      }
    } else if (sf.state === "rajadaAviso") {
      sf.t -= dt;
      if (sf.t <= 0) {
        for (const i of sf.volleyPattern) sf.notes.push({ x: SERAPHIM.VOLLEY_SLOTS[i], y: SERAPHIM.VOLLEY_TOP });
        sfx.volley();
        sf.state = "rajada";
      }
    } else if (sf.state === "rajada") { // notas a cair: sinos não contam até pousarem
      if (sf.notes.length === 0) { sf.state = "mostra"; sf.showT = 0; }
    } else if (sf.state === "ondaAviso") {
      sf.t -= dt;
      if (sf.t <= 0) {
        sf.waves.push({ x: -SERAPHIM.WAVE_W, dir: 1 }, { x: 960, dir: -1 });
        sfx.corowave();
        sf.state = "onda";
      }
    } else if (sf.state === "onda") { // ondas a cruzar a arena: sinos não contam
      if (sf.waves.length === 0) { sf.state = "mostra"; sf.showT = 0; }
    } else if (sf.state === "desce") { // desce sem magoar; o núcleo abre no fim
      sf.t -= dt;
      const u = 1 - Math.max(0, sf.t) / SERAPHIM.DESCEND_TIME;
      sf.coreY = SERAPHIM.CORE_CLOSED_Y + (SERAPHIM.CORE.y - SERAPHIM.CORE_CLOSED_Y) * u;
      if (sf.t <= 0) { sf.state = "aberto"; sf.t = SERAPHIM.OPEN_TIME; sf.coreY = SERAPHIM.CORE.y; }
    } else if (sf.state === "aberto") {
      sf.t -= dt;
      if (sf.t <= 0) {
        sf.state = "recupera"; sf.t = SERAPHIM.RECOVER;
        sf.msgKey = "serafimClosed"; sf.msgT = 2.0;
      }
    } else if (sf.state === "recupera") {
      sf.t -= dt;
      const u = Math.max(0, sf.t) / SERAPHIM.RECOVER;
      sf.coreY = SERAPHIM.CORE_CLOSED_Y + (SERAPHIM.CORE.y - SERAPHIM.CORE_CLOSED_Y) * u;
      if (sf.t <= 0) {
        sf.state = "mostra"; sf.progress = 0; sf.showT = 0; sf.atkT = SERAPHIM.ATK_PERIOD;
        sf.melody = seraphimMelody(Math.random, seraphimMelodyLen(sf.hp));
        sf.coreY = SERAPHIM.CORE_CLOSED_Y;
        sf.msgKey = "serafimShow"; sf.msgT = 2.0;
        serafimCyclePack(); // pacote Tempo garantido + anéis repostos a cada ciclo
        for (const st of L._sinosArena || []) st._on = false;
      }
    }
    // contacto com o núcleo-halo: aberto = pisada conta; fechado = ricochete
    const open = sf.state === "aberto";
    const core = open ? SERAPHIM.CORE : { x: SERAPHIM.CORE.x, y: sf.coreY, w: SERAPHIM.CORE.w, h: SERAPHIM.CORE_CLOSED_H };
    if (overlap(p, core)) {
      const stomp = stompHit(p, core, p.grav || 1, SERAPHIM.STOMP_MIN_VY, 30);
      if (open && stomp && sf.invulnT <= 0) { stompSerafim(); return; }
      if (stomp) { p.vy = bounceVy(380, p.grav || 1); p.onGround = false; } // ricochete sem dano
      else { // aterrar ao lado: empurrão lateral sem dano
        const pcx = p.x + p.w / 2, ccx = core.x + core.w / 2;
        p.x = pcx < ccx ? core.x - p.w : core.x + core.w;
        p.vx = 0;
      }
    }
  }

  function interactBarrier(s) {
    const p = G.player;
    if (s.type === "cortina") return p.form === "fogo"; // forma de fogo atravessa as chamas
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
    neve:      { sky: ["#a8d8f0", "#eef9ff"], far: "#cfe6f5", mid: "#9fc6e0", plat: "#7a5a3b", platDark: "#5d4128", platTop: "#ffffff", platTopDark: "#d6ecfa", sun: "#fff7d6", glow: "rgba(255,250,220,.5)" },
    rio:       { sky: ["#6ec6e8", "#dff6e8"], far: "#7fc98a", mid: "#4c9e5f", plat: "#7a5a3b", platDark: "#5d4128", platTop: "#57b34c", platTopDark: "#3f8f38", sun: "#fff3b0", glow: "rgba(255,240,170,.5)" },
    vulcao:    { sky: ["#2b1a2e", "#7a2e2e"], far: "#4a2436", mid: "#33182a", plat: "#4a3a3a", platDark: "#332626", platTop: "#9a8a8a", platTopDark: "#6e5f5f", sun: "#ff9a5c", glow: "rgba(255,120,60,.5)" },
    noite:     { sky: ["#0b1430", "#27407a"], far: "#22355e", mid: "#16264a", plat: "#4a5a70", platDark: "#35455a", platTop: "#a9c4e4", platTopDark: "#7d9cc4", sun: "#f4f7ff", glow: "rgba(190,215,255,.45)" },
    golem:     { sky: ["#241a33", "#7a2e3a"], far: "#46304e", mid: "#2e1f38", plat: "#5a4a52", platDark: "#40353d", platTop: "#9a8a7a", platTopDark: "#77675a", sun: "#ff9a5c", glow: "rgba(255,130,70,.5)" },
    colinas:   { sky: ["#4db2f0", "#dff7ff"], far: "#9ad98f", mid: "#5cb85c", plat: "#a06a3b", platDark: "#7d4f27", platTop: "#4ecb4e", platTopDark: "#37a53b", sun: "#fff3b0", glow: "rgba(255,240,170,.55)" },
    riofundo:  { sky: ["#2e7fb8", "#bfe8d8"], far: "#3f8f6a", mid: "#2c6e4e", plat: "#6e4a2b", platDark: "#4e341e", platTop: "#3f9e5f", platTopDark: "#2e7d47", sun: "#e8fff0", glow: "rgba(170,240,210,.5)" },
    cascata:   { sky: ["#7ec8f0", "#eafcff"], far: "#8fd0e8", mid: "#5aa8c4", plat: "#5a6a72", platDark: "#3f4c54", platTop: "#7fd8c8", platTopDark: "#57b8a4", sun: "#ffffff", glow: "rgba(200,245,255,.55)" },
    lagoa:     { sky: ["#9db8c8", "#e8f0e8"], far: "#a8c0b0", mid: "#7a9e8a", plat: "#6e5a3b", platDark: "#4e3f28", platTop: "#6a9e7a", platTopDark: "#4f7d5c", sun: "#f0f4e8", glow: "rgba(220,240,225,.45)" },
    foz:       { sky: ["#ffd9a0", "#fff6d8"], far: "#a8d89a", mid: "#6cb86a", plat: "#8a6a3b", platDark: "#63491f", platTop: "#57b34c", platTopDark: "#3f8f38", sun: "#fff3b0", glow: "rgba(255,230,160,.6)" },
    serpente:  { sky: ["#1a3a4a", "#3a7a8a"], far: "#2c5a5e", mid: "#1f4448", plat: "#4a5a52", platDark: "#33423a", platTop: "#5aa87a", platTopDark: "#3f8a5c", sun: "#c8f0e8", glow: "rgba(140,230,210,.45)" },
    cinza:     { sky: ["#8a7a72", "#d8c8b8"], far: "#6e5a52", mid: "#4e3f38", plat: "#5a4a42", platDark: "#3e322c", platTop: "#9a8a7a", platTopDark: "#77675a", sun: "#ffb03d", glow: "rgba(255,150,70,.5)" },
    fornalha:  { sky: ["#1e1214", "#4a1e1e"], far: "#38202a", mid: "#26141c", plat: "#4a3230", platDark: "#322020", platTop: "#8a5a4a", platTopDark: "#63402f", sun: "#ff7a3d", glow: "rgba(255,110,50,.55)" },
    magma:     { sky: ["#3a1620", "#8a3324"], far: "#5c2626", mid: "#3d1a20", plat: "#503832", platDark: "#362420", platTop: "#a06a52", platTopDark: "#7a4c38", sun: "#ffb03d", glow: "rgba(255,140,60,.55)" },
    cume:      { sky: ["#5a2e3e", "#c46a3a"], far: "#7a3a34", mid: "#54262c", plat: "#5c4038", platDark: "#3e2a24", platTop: "#c48a5a", platTopDark: "#9a683e", sun: "#ffd54d", glow: "rgba(255,180,80,.6)" },
    fenix:     { sky: ["#241018", "#6e2430"], far: "#46202c", mid: "#2e141e", plat: "#54404a", platDark: "#3a2c34", platTop: "#a8887a", platTopDark: "#7d6055", sun: "#ff9a5c", glow: "rgba(255,130,70,.55)" },
    pico:      { sky: ["#5db9f5", "#eafaff"], far: "#a8c8e8", mid: "#7aa8cc", plat: "#8a7a6a", platDark: "#65584a", platTop: "#d8e8f0", platTopDark: "#b0c8d8", sun: "#fff3b0", glow: "rgba(255,240,170,.55)" },
    alto:      { sky: ["#4db2f0", "#dff7ff"], far: "#9ad0f0", mid: "#6ab0dc", plat: "#7a8a9a", platDark: "#57687a", platTop: "#eaf7ff", platTopDark: "#c4e2f4", sun: "#ffffff", glow: "rgba(220,245,255,.6)" },
    nuvens:    { sky: ["#7ec8f7", "#f2fbff"], far: "#c4e6fa", mid: "#a0d2f0", plat: "#8a9ab0", platDark: "#64748e", platTop: "#ffffff", platTopDark: "#dceefb", sun: "#fff7d6", glow: "rgba(255,250,220,.55)" },
    tempestade:{ sky: ["#3a4a6e", "#8aa8c8"], far: "#54688a", mid: "#3d4e68", plat: "#5c6a7a", platDark: "#404c5c", platTop: "#c8d8e8", platTopDark: "#9ab2c8", sun: "#eaf2ff", glow: "rgba(190,215,255,.5)" },
    aguia:     { sky: ["#2c3e5e", "#7aa8d4"], far: "#42587a", mid: "#2e405e", plat: "#5c6a7a", platDark: "#404c5c", platTop: "#d8e8f4", platTopDark: "#a8c2d8", sun: "#fff3b0", glow: "rgba(200,230,255,.55)" },
    quartzo:   { sky: ["#12082b", "#2c1660"], far: "#241447", mid: "#170b33", plat: "#3a2a63", platDark: "#241743", platTop: "#8be9ff", platTopDark: "#5b7fd4", sun: "#c9b8ff", glow: "rgba(160,130,255,.5)" },
    espelhos:  { sky: ["#0d1b33", "#23406e"], far: "#1a2f52", mid: "#101f3a", plat: "#2e4a73", platDark: "#1b2f4d", platTop: "#aee9ff", platTopDark: "#6fb7e8", sun: "#dff6ff", glow: "rgba(140,220,255,.5)" },
    abismo:    { sky: ["#05030f", "#150a33"], far: "#120826", mid: "#0a0518", plat: "#2c1e52", platDark: "#1a1136", platTop: "#7fd8ff", platTopDark: "#4d6fc4", sun: "#b39ddb", glow: "rgba(130,100,230,.45)" },
    catedral:  { sky: ["#160a33", "#3a1c74"], far: "#2a1454", mid: "#1c0d3d", plat: "#452e7d", platDark: "#2c1a56", platTop: "#b8f1ff", platTopDark: "#7d9fe8", sun: "#e6d9ff", glow: "rgba(180,150,255,.55)" },
    guardiao:  { sky: ["#0b0620", "#2c1660"], far: "#1e0f45", mid: "#130a2e", plat: "#382463", platDark: "#221243", platTop: "#8be9ff", platTopDark: "#5b7fd4", sun: "#c9b8ff", glow: "rgba(160,130,255,.55)" },
    sementes:  { sky: ["#7ec8f7", "#e8f9e0"], far: "#9fd48a", mid: "#6fb96a", plat: "#8a5a3b", platDark: "#6b4026", platTop: "#57b34c", platTopDark: "#3f8f38", sun: "#fff3b0", glow: "rgba(255,240,170,.5)" },
    estacoes:  { sky: ["#6ec3e8", "#fdeec9"], far: "#c9a86a", mid: "#8fae5a", plat: "#7d5a36", platDark: "#5d4023", platTop: "#7ec850", platTopDark: "#57a03c", sun: "#ffe9b0", glow: "rgba(255,220,150,.55)" },
    raizes:    { sky: ["#3d7d8c", "#cfe8d8"], far: "#4a8a72", mid: "#2f6b52", plat: "#5d4a33", platDark: "#42331f", platTop: "#4da35a", platTopDark: "#357a41", sun: "#e8f7d8", glow: "rgba(190,240,200,.45)" },
    coracao:   { sky: ["#5a4a8c", "#f7c98a"], far: "#7a5a7d", mid: "#4c5a45", plat: "#6b4a33", platDark: "#4c3018", platTop: "#66b84f", platTopDark: "#478f38", sun: "#ffd9a0", glow: "rgba(255,200,150,.5)" },
    arvore:    { sky: ["#2c4a3d", "#a8d8a8"], far: "#3d6b52", mid: "#24443a", plat: "#5d4a33", platDark: "#42331f", platTop: "#57b34c", platTopDark: "#3f8f38", sun: "#e8f7d8", glow: "rgba(200,240,190,.5)" },
    praiaLua:  { sky: ["#0d1b3d", "#2c4a7d"], far: "#1e3a5f", mid: "#16304f", plat: "#8a6a4a", platDark: "#63492e", platTop: "#e8d8a8", platTopDark: "#c4ad72", sun: "#f4f7ff", glow: "rgba(190,215,255,.5)" },
    grutaLua:  { sky: ["#0a0620", "#241447"], far: "#1c0f3d", mid: "#120826", plat: "#3d2c63", platDark: "#281a45", platTop: "#a8c8ff", platTopDark: "#6f8fd4", sun: "#d9ccff", glow: "rgba(160,140,255,.5)" },
    marPrata:  { sky: ["#10243d", "#3a6a8c"], far: "#2c5570", mid: "#1e3f56", plat: "#5a6a72", platDark: "#3f4c54", platTop: "#d8e8ee", platTopDark: "#a8c2cc", sun: "#ffffff", glow: "rgba(210,235,255,.55)" },
    temploMare:{ sky: ["#0d2b33", "#2c5f5a"], far: "#1e4a44", mid: "#143630", plat: "#6a5a3b", platDark: "#4c3f28", platTop: "#e8cf8a", platTopDark: "#b89a4e", sun: "#fff3b0", glow: "rgba(255,230,160,.5)" },
    arenaLeviata:{ sky: ["#081226", "#1e3a6e"], far: "#16294d", mid: "#0e1c38", plat: "#2c4468", platDark: "#1b2c47", platTop: "#8fd8e8", platTopDark: "#5a9ec4", sun: "#eaf6ff", glow: "rgba(150,210,255,.55)" },
    portasForja:{ sky: ["#1a1210", "#4a2a1a"], far: "#33201a", mid: "#241612", plat: "#5c4638", platDark: "#3f2f24", platTop: "#c49a6a", platTopDark: "#96754c", sun: "#ffb03d", glow: "rgba(255,150,70,.55)" },
    rioMetal:   { sky: ["#241014", "#6e2a1a"], far: "#45202a", mid: "#2e141c", plat: "#5c3a34", platDark: "#3e2620", platTop: "#d88a5a", platTopDark: "#a8633c", sun: "#ffd54d", glow: "rgba(255,160,70,.6)" },
    bigorna:    { sky: ["#141c2e", "#3a4a6e"], far: "#26334d", mid: "#1a2438", plat: "#4a5468", platDark: "#333d4f", platTop: "#c8d8ea", platTopDark: "#93a9c4", sun: "#ffe9b0", glow: "rgba(255,220,150,.5)" },
    coracaoEstrela:{ sky: ["#1c1030", "#5a2a4a"], far: "#3a1e3d", mid: "#28142c", plat: "#5c3a4a", platDark: "#3e2633", platTop: "#ffb066", platTopDark: "#c4743c", sun: "#ffe27a", glow: "rgba(255,210,110,.6)" },
    arenaColosso:{ sky: ["#120d0a", "#3d2416"], far: "#2c1a12", mid: "#1e120c", plat: "#5c4638", platDark: "#3f2f24", platTop: "#ffb066", platTopDark: "#c4743c", sun: "#ffd54d", glow: "rgba(255,170,80,.6)" },
    galeriaVeus:{ sky: ["#141033", "#3a2a6e"], far: "#2a1e52", mid: "#1c143c", plat: "#4a3a75", platDark: "#31245a", platTop: "#e8eefc", platTopDark: "#a8b8e0", sun: "#eef3ff", glow: "rgba(200,215,255,.55)" },
    outroLado:  { sky: ["#0d1b33", "#2c4a7d"], far: "#1e3358", mid: "#142441", plat: "#3a5480", platDark: "#273a5c", platTop: "#d8ecff", platTopDark: "#93b8dc", sun: "#eaf6ff", glow: "rgba(170,220,255,.5)" },
    prismas:    { sky: ["#1a0b33", "#4a1e6e"], far: "#32145c", mid: "#210d40", plat: "#52307d", platDark: "#381f5c", platTop: "#f0d8ff", platTopDark: "#b88ae0", sun: "#f4eaff", glow: "rgba(210,160,255,.55)" },
    salaoReflexos:{ sky: ["#0b1226", "#2c3a6e"], far: "#1c2850", mid: "#121b38", plat: "#3d4a75", platDark: "#293457", platTop: "#e8f2ff", platTopDark: "#a8c0e0", sun: "#ffffff", glow: "rgba(210,230,255,.55)" },
    arenaReflexo:{ sky: ["#0d0b26", "#33255e"], far: "#221a48", mid: "#171030", plat: "#443568", platDark: "#2e2449", platTop: "#eef3ff", platTopDark: "#b0c0e8", sun: "#f4f7ff", glow: "rgba(210,225,255,.6)" },
    dunasAmanhecer:{ sky: ["#f7a85c", "#ffe3b0"], far: "#d98a4a", mid: "#b8703a", plat: "#c49a5a", platDark: "#9a743e", platTop: "#f2d89a", platTopDark: "#d4b06a", sun: "#fff0c0", glow: "rgba(255,205,120,.65)" },
    temploAmpulhetas:{ sky: ["#7a4a8c", "#f7c98a"], far: "#8a5a6a", mid: "#6b423f", plat: "#b08a54", platDark: "#85633a", platTop: "#eed9a0", platTopDark: "#c9a75e", sun: "#ffe9b0", glow: "rgba(255,210,140,.6)" },
    rioAreia:   { sky: ["#e88a5c", "#ffd9a8"], far: "#c4703e", mid: "#9e5630", plat: "#bd9052", platDark: "#8f6a38", platTop: "#f0d294", platTopDark: "#cda65c", sun: "#fff0c0", glow: "rgba(255,200,120,.6)" },
    camaraEsfinge:{ sky: ["#3a2a5e", "#b8703a"], far: "#5c3a4a", mid: "#42283a", plat: "#a87f4e", platDark: "#7a5a33", platTop: "#e8cf8f", platTopDark: "#b8934e", sun: "#ffd98a", glow: "rgba(255,195,110,.6)" },
    arenaEsfinge:{ sky: ["#2c1e4a", "#a85c33"], far: "#4a2c3d", mid: "#331e2c", plat: "#9a7444", platDark: "#6e5028", platTop: "#e8cf8f", platTopDark: "#b8934e", sun: "#ffe27a", glow: "rgba(255,205,110,.65)" },
    escadariaCeleste:{ sky: ["#7ec8f7", "#ffeef8"], far: "#a8d8f0", mid: "#7fb8e8", plat: "#c9a86a", platDark: "#9a7a44", platTop: "#fff3d6", platTopDark: "#e8cf9a", sun: "#fff7d6", glow: "rgba(255,240,190,.6)" },
    sinosAmanhecer:{ sky: ["#f7a8c8", "#fff0d6"], far: "#e8a8c0", mid: "#c98aa8", plat: "#c49a6a", platDark: "#96703e", platTop: "#ffeecf", platTopDark: "#e8cfa0", sun: "#fff0c0", glow: "rgba(255,220,170,.6)" },
    rioLuz:     { sky: ["#5db9f2", "#d8f7ff"], far: "#8fd0f0", mid: "#5aa8dd", plat: "#b89a6a", platDark: "#8a6f3e", platTop: "#fff6da", platTopDark: "#e8d8a8", sun: "#fffbe0", glow: "rgba(255,245,200,.65)" },
    catedralCoro:{ sky: ["#8a7ae0", "#ffd9ec"], far: "#a898e8", mid: "#7a68c8", plat: "#b08a5e", platDark: "#82643a", platTop: "#ffeecf", platTopDark: "#dfc290", sun: "#fff3d6", glow: "rgba(255,230,180,.6)" },
    arenaSerafim:{ sky: ["#4a3a8c", "#f7c8e8"], far: "#6a55b8", mid: "#4c3d8f", plat: "#a88a5e", platDark: "#7a6038", platTop: "#fff0cf", platTopDark: "#dfc290", sun: "#fff7d6", glow: "rgba(255,240,190,.65)" },
  };
  const CRYSTAL_THEMES = { quartzo: 1, espelhos: 1, abismo: 1, catedral: 1, guardiao: 1 };
  const NATURE_THEMES = { sementes: 1, estacoes: 1, raizes: 1, coracao: 1, arvore: 1 };
  const MOON_THEMES = { praiaLua: 1, grutaLua: 1, marPrata: 1, temploMare: 1, arenaLeviata: 1 };
  const FORGE_THEMES = { portasForja: 1, rioMetal: 1, bigorna: 1, coracaoEstrela: 1, arenaColosso: 1 };
  const VEIL_THEMES = { galeriaVeus: 1, outroLado: 1, prismas: 1, salaoReflexos: 1, arenaReflexo: 1 };
  const TIME_THEMES = { dunasAmanhecer: 1, temploAmpulhetas: 1, rioAreia: 1, camaraEsfinge: 1, arenaEsfinge: 1 };
  const CHOIR_THEMES = { escadariaCeleste: 1, sinosAmanhecer: 1, rioLuz: 1, catedralCoro: 1, arenaSerafim: 1 };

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
      } else if (tema === "arena" || CRYSTAL_THEMES[tema]) { // cristais (arena elemental e Fase 5)
        for (let i = 0; i < 7; i++) {
          const x = 30 + i * 72 + rnd(i * 3) * 20, h = 90 + rnd(i * 7) * 150, w = 20 + rnd(i) * 14;
          g.beginPath(); g.moveTo(x - w, VH); g.lineTo(x, VH - h); g.lineTo(x + w, VH); g.closePath(); g.fill();
          g.fillStyle = "rgba(255,255,255,.18)";
          g.beginPath(); g.moveTo(x, VH - h); g.lineTo(x + w, VH); g.lineTo(x + w * 0.3, VH); g.closePath(); g.fill();
          g.fillStyle = th.far;
        }
        if (CRYSTAL_THEMES[tema]) { // cristais pendentes do teto da gruta + pontinhos de luz
          for (let i = 0; i < 6; i++) {
            const x = 40 + i * 88 + rnd(i * 11) * 24, h = 60 + rnd(i * 5) * 90, w = 12 + rnd(i * 3) * 10;
            g.beginPath(); g.moveTo(x - w, 0); g.lineTo(x, h); g.lineTo(x + w, 0); g.closePath(); g.fill();
          }
          g.fillStyle = "rgba(139,233,255,.75)";
          for (let i = 0; i < 22; i++) { g.beginPath(); g.arc(rnd(i * 17) * 512, 60 + rnd(i * 23) * 380, 1.8, 0, 7); g.fill(); }
          g.fillStyle = th.far;
        }
      } else if (MOON_THEMES[tema]) { // Marés da Lua: gruta, templo/arena ou mar prateado ao longe
        if (tema === "grutaLua") { // gruta lunar: estalactites e estalagmites
          for (let i = 0; i < 7; i++) {
            const x = 30 + i * 74 + rnd(i * 11) * 22, h = 70 + rnd(i * 5) * 110, w = 13 + rnd(i * 3) * 11;
            g.beginPath(); g.moveTo(x - w, 0); g.lineTo(x, h); g.lineTo(x + w, 0); g.closePath(); g.fill();
            const h2 = 50 + rnd(i * 7) * 80;
            g.beginPath(); g.moveTo(x - w, VH); g.lineTo(x + 8, VH - h2); g.lineTo(x + w + 6, VH); g.closePath(); g.fill();
          }
          g.fillStyle = "rgba(190,170,255,.7)"; // poeira violeta da gruta
          for (let i = 0; i < 18; i++) { g.beginPath(); g.arc(rnd(i * 17) * 512, 70 + rnd(i * 23) * 360, 1.7, 0, 7); g.fill(); }
          g.fillStyle = th.far;
        } else if (tema === "temploMare" || tema === "arenaLeviata") { // pilares do templo / da arena
          for (let i = 0; i < 5; i++) {
            const x = 24 + i * 104 + rnd(i * 7) * 16, w = 30 + rnd(i * 3) * 12, h = 210 + rnd(i * 11) * 130;
            g.fillRect(x, VH - h, w, h);
            g.fillRect(x - 6, VH - h - 14, w + 12, 14); // capitel
            g.fillRect(x - 4, VH - 18, w + 8, 18); // base
            g.fillStyle = "rgba(255,230,160,.5)"; // fenda de luz lunar na coluna
            g.fillRect(x + w / 2 - 2, VH - h + 18, 4, h - 40);
            g.fillStyle = th.far;
          }
          g.beginPath(); g.moveTo(10, VH - 300); g.lineTo(256, VH - 348); g.lineTo(502, VH - 300); g.lineTo(502, VH - 282); g.lineTo(10, VH - 282); g.closePath(); g.fill(); // frontão
        } else { // praia/mar: dunas e o reflexo da lua no mar
          g.beginPath(); g.moveTo(0, VH);
          for (let x = 0; x <= 512; x += 64) g.lineTo(x, 360 - rnd(x + 13) * 70);
          g.lineTo(512, VH); g.closePath(); g.fill();
          g.fillStyle = "rgba(216,236,255,.4)"; // trilho prateado do reflexo
          for (let i = 0; i < 12; i++) { const y = 392 + i * 12; g.fillRect(236 + Math.sin(i * 2.1) * 14 - i * 2, y, 44 + i * 3, 3); }
          g.fillStyle = "rgba(255,255,255,.5)"; // brilhos na água
          for (let i = 0; i < 20; i++) { g.beginPath(); g.arc(rnd(i * 19) * 512, 400 + rnd(i * 7) * 120, 1.8, 0, 7); g.fill(); }
          g.fillStyle = th.far;
        }
      } else if (TIME_THEMES[tema]) { // Areias do Tempo: dunas, pirâmides, obeliscos e ampulhetas gigantes
        for (const [cx, r, by] of [[70, 160, 505], [270, 200, 525], [470, 150, 500], [-80, 150, 500], [590, 160, 505]]) { // dunas ao longe
          g.beginPath(); g.arc(cx, by, r, Math.PI, 0); g.fill();
        }
        for (let i = 0; i < 2; i++) { // pirâmides em silhueta
          const x = 120 + i * 270 + rnd(i * 7) * 30, h = 120 + rnd(i * 5) * 70, w = h * 1.5;
          g.beginPath(); g.moveTo(x - w / 2, VH - 40); g.lineTo(x, VH - 40 - h); g.lineTo(x + w / 2, VH - 40); g.closePath(); g.fill();
          g.fillStyle = "rgba(255,220,150,.4)"; // face iluminada
          g.beginPath(); g.moveTo(x, VH - 40 - h); g.lineTo(x + w / 2, VH - 40); g.lineTo(x, VH - 40); g.closePath(); g.fill();
          g.fillStyle = th.far;
        }
        for (let i = 0; i < 3; i++) { // obeliscos
          const x = 60 + i * 170 + rnd(i * 11) * 24, h = 150 + rnd(i * 3) * 90;
          g.fillRect(x, VH - 40 - h, 14, h);
          g.beginPath(); g.moveTo(x - 2, VH - 40 - h); g.lineTo(x + 7, VH - 58 - h); g.lineTo(x + 16, VH - 40 - h); g.closePath(); g.fill();
          g.fillStyle = "rgba(255,220,150,.55)";
          g.fillRect(x + 4, VH - 40 - h + 16, 6, 4); g.fillRect(x + 4, VH - 40 - h + 30, 6, 4);
          g.fillStyle = th.far;
        }
        for (let i = 0; i < 2; i++) { // ampulhetas gigantes em silhueta
          const x = 200 + i * 240, y = VH - 210 - rnd(i * 5) * 40;
          g.fillRect(x - 26, y - 8, 52, 8); g.fillRect(x - 26, y + 76, 52, 8);
          g.beginPath(); g.moveTo(x - 20, y); g.lineTo(x + 20, y); g.lineTo(x + 4, y + 38); g.lineTo(x - 4, y + 38); g.closePath(); g.fill();
          g.beginPath(); g.moveTo(x - 4, y + 38); g.lineTo(x + 4, y + 38); g.lineTo(x + 20, y + 76); g.lineTo(x - 20, y + 76); g.closePath(); g.fill();
          g.fillStyle = "rgba(255,226,122,.65)"; // areia dourada dentro
          g.beginPath(); g.moveTo(x - 12, y + 8); g.lineTo(x + 12, y + 8); g.lineTo(x, y + 34); g.closePath(); g.fill();
          g.beginPath(); g.ellipse(x, y + 70, 12, 4, 0, 0, 7); g.fill();
          g.fillStyle = th.far;
        }
        g.fillStyle = "rgba(255,226,150,.5)"; // grãos de areia a brilhar
        for (let i = 0; i < 16; i++) { g.beginPath(); g.arc(rnd(i * 17) * 512, 80 + rnd(i * 23) * 340, 1.7, 0, 7); g.fill(); }
        g.fillStyle = th.far;
      } else if (CHOIR_THEMES[tema]) { // Coro dos Anjos: torres com sinos, aurora e notas ao longe
        for (let i = 0; i < 3; i++) { // torres celestes com sino no topo
          const x = 60 + i * 170 + rnd(i * 7) * 26, h = 250 + rnd(i * 5) * 130, w = 44;
          g.fillRect(x, VH - h, w, h);
          g.beginPath(); g.moveTo(x - 8, VH - h); g.lineTo(x + w / 2, VH - h - 44); g.lineTo(x + w + 8, VH - h); g.closePath(); g.fill(); // telhado
          g.fillStyle = "rgba(255,240,190,.8)"; // sino dourado
          g.beginPath(); g.arc(x + w / 2, VH - h + 30, 11, Math.PI, 0); g.fill();
          g.fillRect(x + w / 2 - 13, VH - h + 30, 26, 5);
          g.beginPath(); g.arc(x + w / 2, VH - h + 40, 3.4, 0, 7); g.fill();
          g.fillStyle = "rgba(255,255,255,.55)"; // janelas acesas
          g.fillRect(x + 10, VH - h + 64, 7, 12); g.fillRect(x + w - 17, VH - h + 96, 7, 12); g.fillRect(x + 10, VH - h + 132, 7, 12);
          g.fillStyle = th.far;
        }
        for (const [y0, cor] of [[70, "rgba(140,255,200,.35)"], [104, "rgba(255,180,230,.3)"], [140, "rgba(160,210,255,.3)"]]) { // faixas de aurora
          g.fillStyle = cor;
          g.beginPath(); g.moveTo(0, y0 + 26);
          for (let x = 0; x <= 512; x += 32) g.lineTo(x, y0 + Math.sin(x * 0.02 + y0) * 14);
          g.lineTo(512, y0 + 40); g.lineTo(0, y0 + 52); g.closePath(); g.fill();
        }
        g.fillStyle = "rgba(255,240,200,.75)"; // notas musicais ao longe
        for (let i = 0; i < 6; i++) {
          const x = 30 + rnd(i * 13) * 452, y = 180 + rnd(i * 7) * 200;
          g.beginPath(); g.ellipse(x, y, 6, 4.4, -0.4, 0, 7); g.fill();
          g.fillRect(x + 5, y - 20, 2.4, 20);
          g.beginPath(); g.moveTo(x + 7.4, y - 20); g.quadraticCurveTo(x + 15, y - 16, x + 13, y - 8); g.quadraticCurveTo(x + 10, y - 13, x + 7.4, y - 12); g.closePath(); g.fill();
        }
        g.fillStyle = "rgba(255,255,255,.5)"; // bancos de nuvem
        for (const [cx, cy, r] of [[90, 470, 70], [300, 495, 90], [470, 465, 64]]) {
          g.beginPath(); g.arc(cx, cy, r, Math.PI, 0); g.fill();
        }
        g.fillStyle = th.far;
      } else if (VEIL_THEMES[tema]) { // Espelhos do Véu: pilares de espelho e estilhaços ao longe
        for (let i = 0; i < 4; i++) { // pilares altos de espelho
          const x = 40 + i * 128 + rnd(i * 7) * 22, w = 34 + rnd(i * 3) * 12, h = 240 + rnd(i * 11) * 150;
          g.fillRect(x, VH - h, w, h);
          g.fillStyle = "rgba(232,238,252,.5)"; // face espelhada
          g.fillRect(x + 4, VH - h + 10, w - 8, h - 24);
          g.fillStyle = "rgba(255,255,255,.65)"; // reflexo diagonal
          g.beginPath(); g.moveTo(x + 8, VH - 16); g.lineTo(x + w - 10, VH - h + 26); g.lineTo(x + w - 18, VH - h + 26); g.lineTo(x + 2, VH - 16); g.closePath(); g.fill();
          g.fillStyle = th.far;
        }
        for (let i = 0; i < 7; i++) { // estilhaços pendurados
          const x = 24 + i * 74 + rnd(i * 11) * 22, h = 46 + rnd(i * 5) * 80, w = 10 + rnd(i * 3) * 9;
          g.beginPath(); g.moveTo(x - w, 0); g.lineTo(x, h); g.lineTo(x + w, 0); g.closePath(); g.fill();
        }
        g.fillStyle = "rgba(216,232,255,.75)"; // poeira de prata
        for (let i = 0; i < 18; i++) { g.beginPath(); g.arc(rnd(i * 17) * 512, 60 + rnd(i * 23) * 380, 1.7, 0, 7); g.fill(); }
        g.fillStyle = th.far;
      } else if (FORGE_THEMES[tema]) { // Forja das Estrelas: fábricas, chaminés e engrenagens ao longe
        for (let i = 0; i < 4; i++) { // chaminés com fumo
          const x = 36 + i * 128 + rnd(i * 7) * 26, h = 200 + rnd(i * 11) * 150, w = 24 + rnd(i * 3) * 10;
          g.fillRect(x, VH - h, w, h);
          g.fillRect(x - 5, VH - h - 12, w + 10, 12);
          g.fillStyle = "rgba(255,170,90,.5)"; // janelas acesas da fábrica
          for (let k = 0; k < 3; k++) g.fillRect(x + 4 + rnd(i * 13 + k) * (w - 10), VH - h + 30 + k * 46, 5, 7);
          g.fillStyle = th.far;
          g.fillStyle = "rgba(200,190,180,.28)"; // fumo
          for (let k = 0; k < 3; k++) { g.beginPath(); g.arc(x + w / 2 + k * 9, VH - h - 24 - k * 20, 10 + k * 6, 0, 7); g.fill(); }
          g.fillStyle = th.far;
        }
        for (let i = 0; i < 3; i++) { // engrenagens gigantes
          const x = 90 + i * 170 + rnd(i * 17) * 30, y = 150 + rnd(i * 5) * 110, r = 34 + rnd(i * 3) * 20;
          g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
          for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; g.fillRect(x + Math.cos(a) * r - 5, y + Math.sin(a) * r - 5, 10, 10); }
          g.fillStyle = "rgba(255,210,120,.35)"; g.beginPath(); g.arc(x, y, r * 0.34, 0, 7); g.fill();
          g.fillStyle = th.far;
        }
        g.beginPath(); g.moveTo(0, VH); // telhados da fábrica
        for (let x = 0; x <= 512; x += 64) g.lineTo(x, 430 - rnd(x + 21) * 40);
        g.lineTo(512, VH); g.closePath(); g.fill();
      } else if (NATURE_THEMES[tema]) { // floresta: troncos altos e copas sobrepostas
        for (let i = 0; i < 5; i++) {
          const x = 40 + i * 104 + rnd(i * 7) * 30, h = 240 + rnd(i * 3) * 120;
          g.fillRect(x - 7, VH - h, 14, h);
          g.beginPath(); g.arc(x, VH - h - 24, 52 + rnd(i * 5) * 22, 0, 7); g.fill();
          g.beginPath(); g.arc(x - 34, VH - h + 6, 34, 0, 7); g.fill();
          g.beginPath(); g.arc(x + 34, VH - h + 2, 36, 0, 7); g.fill();
        }
        g.fillStyle = "rgba(255,255,255,.22)"; // luz entre as folhas
        for (let i = 0; i < 16; i++) { g.beginPath(); g.arc(rnd(i * 19) * 512, 80 + rnd(i * 29) * 300, 3.2, 0, 7); g.fill(); }
        g.fillStyle = th.far;
      } else if (tema === "neve") { // montanhas nevadas
        g.beginPath(); g.moveTo(0, VH);
        for (let x = 0; x <= 512; x += 64) g.lineTo(x, 300 - rnd(x + 9) * 150);
        g.lineTo(512, VH); g.closePath(); g.fill();
        g.fillStyle = "#ffffff"; // neve nos picos
        for (let x = 64; x < 512; x += 128) { const y = 300 - rnd(x + 9) * 150; g.beginPath(); g.moveTo(x - 16, y + 22); g.lineTo(x, y); g.lineTo(x + 16, y + 22); g.lineTo(x + 6, y + 16); g.lineTo(x, y + 22); g.lineTo(x - 7, y + 15); g.closePath(); g.fill(); }
      } else if (tema === "rio") { // copa de floresta
        for (let i = 0; i < 6; i++) {
          const x = 40 + i * 86, r = 52 + rnd(i * 7) * 26;
          g.beginPath(); g.arc(x, VH - 60 - rnd(i * 3) * 30, r, Math.PI, 0); g.fill();
          g.fillRect(x - 5, VH - 70, 10, 70);
        }
        g.fillRect(0, VH - 40, 512, 40);
      } else if (tema === "vulcao") { // vulcão com cratera brilhante
        g.beginPath(); g.moveTo(60, VH); g.lineTo(216, VH - 250); g.lineTo(256, VH - 236); g.lineTo(300, VH - 250); g.lineTo(452, VH); g.closePath(); g.fill();
        g.fillStyle = "#ff7a3d"; g.beginPath(); g.ellipse(258, VH - 243, 22, 6, 0, 0, 7); g.fill();
        g.fillStyle = "rgba(255,150,70,.55)";
        g.beginPath(); g.moveTo(250, VH - 240); g.lineTo(262, VH - 240); g.lineTo(272, VH - 160); g.lineTo(258, VH - 150); g.closePath(); g.fill();
        g.fillStyle = th.far;
        for (let i = 0; i < 5; i++) { const x = 20 + i * 110 + rnd(i * 9) * 30; g.beginPath(); g.moveTo(x, VH); g.lineTo(x + 26, VH - 60 - rnd(i * 4) * 50); g.lineTo(x + 52, VH); g.closePath(); g.fill(); }
      } else if (tema === "noite") { // montanhas sob as estrelas
        g.beginPath(); g.moveTo(0, VH);
        for (let x = 0; x <= 512; x += 64) g.lineTo(x, 340 - rnd(x + 21) * 120);
        g.lineTo(512, VH); g.closePath(); g.fill();
        g.fillStyle = "rgba(255,255,255,.25)";
        for (let x = 64; x < 512; x += 128) { const y = 340 - rnd(x + 21) * 120; g.beginPath(); g.moveTo(x - 10, y + 14); g.lineTo(x, y); g.lineTo(x + 10, y + 14); g.fill(); }
      } else if (tema === "fortaleza") { // torres
        for (let i = 0; i < 4; i++) {
          const x = 20 + i * 130, w = 54 + rnd(i * 9) * 26, h = 150 + rnd(i * 4) * 120;
          g.fillRect(x, VH - h, w, h);
          for (let bx = x; bx < x + w; bx += 14) g.fillRect(bx, VH - h - 12, 8, 12); // ameias
          g.fillStyle = "rgba(255,214,120,.85)"; // janelinhas acesas
          for (let wy = VH - h + 26; wy < VH - 30; wy += 34) if (rnd(wy + x) > 0.45) g.fillRect(x + 10 + rnd(wy) * (w - 24), wy, 7, 10);
          g.fillStyle = th.far;
        }
      } else if (tema === "colinas") { // colinas onduladas com cachoeiras
        for (const [cx, r, by] of [[60, 170, 510], [260, 210, 530], [470, 160, 505], [-90, 160, 505], [600, 170, 510]]) {
          g.beginPath(); g.arc(cx, by, r, Math.PI, 0); g.fill();
        }
        for (const wx of [150, 392]) { // cachoeiras a descer das colinas
          const grd = g.createLinearGradient(0, 330, 0, VH);
          grd.addColorStop(0, "rgba(200,240,255,.95)"); grd.addColorStop(1, "rgba(120,200,250,.75)");
          g.fillStyle = grd;
          g.beginPath(); g.moveTo(wx, 340); g.lineTo(wx + 16, 340); g.lineTo(wx + 20, VH); g.lineTo(wx - 4, VH); g.closePath(); g.fill();
          g.fillStyle = "rgba(255,255,255,.85)";
          g.beginPath(); g.ellipse(wx + 8, VH - 6, 22, 6, 0, 0, 7); g.fill();
          g.fillStyle = th.far;
        }
        g.fillStyle = "rgba(255,255,255,.6)"; // flores nas colinas
        for (let i = 0; i < 30; i++) { g.beginPath(); g.arc(rnd(i * 17) * 512, 420 + rnd(i * 11) * 90, 2.4, 0, 7); g.fill(); }
      } else if (tema === "golem") { // pilares de pedra com fendas de lava
        for (let i = 0; i < 5; i++) {
          const x = 26 + i * 104 + rnd(i * 7) * 18, w = 34 + rnd(i * 3) * 16, h = 150 + rnd(i * 11) * 140;
          g.fillRect(x, VH - h, w, h);
          g.fillRect(x - 5, VH - h - 12, w + 10, 12);
          g.strokeStyle = "rgba(255,122,61,.85)"; g.lineWidth = 2.2;
          g.beginPath(); g.moveTo(x + w * 0.4, VH - h + 14); g.lineTo(x + w * 0.6, VH - h + 60); g.lineTo(x + w * 0.35, VH - h + 110); g.stroke();
          g.fillStyle = th.far;
        }
        g.fillRect(0, VH - 26, 512, 26);
      } else if (tema === "riofundo") { // margens fundas com salgueiros
        for (const [cx, r, by] of [[70, 150, 500], [270, 190, 520], [470, 140, 495], [-80, 140, 495], [590, 150, 500]]) {
          g.beginPath(); g.arc(cx, by, r, Math.PI, 0); g.fill();
        }
        g.strokeStyle = "rgba(30,90,60,.8)"; g.lineWidth = 3; g.lineCap = "round";
        for (let i = 0; i < 6; i++) {
          const x = 40 + i * 84 + rnd(i * 7) * 20, y = 360 + rnd(i * 3) * 40;
          g.beginPath(); g.moveTo(x, y + 70); g.quadraticCurveTo(x + 4, y + 30, x, y); g.stroke();
          for (let k = -2; k <= 2; k++) { g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + k * 14, y + 26, x + k * 18, y + 52); g.stroke(); }
        }
      } else if (tema === "cascata") { // penhasco com cascatas largas
        g.beginPath(); g.moveTo(0, VH);
        for (let x = 0; x <= 512; x += 64) g.lineTo(x, 300 - rnd(x + 9) * 90);
        g.lineTo(512, VH); g.closePath(); g.fill();
        for (const wx of [90, 250, 410]) {
          const grd = g.createLinearGradient(0, 280, 0, VH);
          grd.addColorStop(0, "rgba(230,250,255,.95)"); grd.addColorStop(1, "rgba(140,215,250,.8)");
          g.fillStyle = grd;
          g.beginPath(); g.moveTo(wx, 292); g.lineTo(wx + 30, 292); g.lineTo(wx + 38, VH); g.lineTo(wx - 8, VH); g.closePath(); g.fill();
          g.fillStyle = "rgba(255,255,255,.9)";
          g.beginPath(); g.ellipse(wx + 15, VH - 8, 34, 8, 0, 0, 7); g.fill();
          g.fillStyle = th.far;
        }
      } else if (tema === "lagoa") { // colinas com véus de névoa
        for (const [cx, r, by] of [[70, 150, 500], [270, 190, 520], [470, 140, 495], [-80, 140, 495], [590, 150, 500]]) {
          g.beginPath(); g.arc(cx, by, r, Math.PI, 0); g.fill();
        }
        g.fillStyle = "rgba(240,248,245,.55)";
        for (let i = 0; i < 5; i++) { g.beginPath(); g.ellipse(60 + i * 110, 380 + rnd(i * 5) * 70, 90, 13, 0, 0, 7); g.fill(); }
      } else if (tema === "foz") { // colinas com raios de luz
        for (const [cx, r, by] of [[70, 150, 500], [270, 190, 520], [470, 140, 495], [-80, 140, 495], [590, 150, 500]]) {
          g.beginPath(); g.arc(cx, by, r, Math.PI, 0); g.fill();
        }
        g.fillStyle = "rgba(255,240,180,.28)";
        for (let i = 0; i < 4; i++) {
          const x = 60 + i * 130;
          g.beginPath(); g.moveTo(x, 60); g.lineTo(x + 26, 60); g.lineTo(x + 70, VH); g.lineTo(x + 6, VH); g.closePath(); g.fill();
        }
      } else if (tema === "serpente") { // margens rochosas escuras
        for (let i = 0; i < 6; i++) {
          const x = 10 + i * 86 + rnd(i * 7) * 16, h = 90 + rnd(i * 4) * 110, w = 26 + rnd(i) * 18;
          g.beginPath(); g.moveTo(x - w, VH); g.lineTo(x, VH - h); g.lineTo(x + w, VH); g.closePath(); g.fill();
        }
        g.fillRect(0, VH - 30, 512, 30);
        g.fillStyle = "rgba(140,230,210,.35)";
        for (let i = 0; i < 14; i++) { g.beginPath(); g.arc(rnd(i * 19) * 512, VH - 50 - rnd(i * 7) * 60, 2, 0, 7); g.fill(); }
      } else if (tema === "cinza") { // dunas de cinza com árvores mortas
        for (const [cx, r, by] of [[70, 150, 505], [270, 190, 525], [470, 140, 500], [-80, 140, 500], [590, 150, 505]]) {
          g.beginPath(); g.arc(cx, by, r, Math.PI, 0); g.fill();
        }
        g.strokeStyle = "rgba(30,22,20,.85)"; g.lineWidth = 4; g.lineCap = "round";
        for (let i = 0; i < 4; i++) {
          const x = 60 + i * 130 + rnd(i * 7) * 24, y = VH - 60 - rnd(i * 3) * 24;
          g.beginPath(); g.moveTo(x, y + 50); g.quadraticCurveTo(x + 3, y + 20, x, y); g.stroke();
          g.lineWidth = 2.6;
          g.beginPath(); g.moveTo(x, y + 14); g.lineTo(x - 16, y - 2); g.moveTo(x, y + 8); g.lineTo(x + 15, y - 6); g.stroke();
          g.lineWidth = 4;
        }
        g.fillStyle = "rgba(255,140,60,.5)";
        for (let i = 0; i < 10; i++) { g.beginPath(); g.arc(rnd(i * 17) * 512, VH - 30 - rnd(i * 7) * 40, 2, 0, 7); g.fill(); }
      } else if (tema === "fornalha") { // pilares da caverna com fendas brilhantes
        for (let i = 0; i < 5; i++) {
          const x = 24 + i * 104 + rnd(i * 7) * 16, w = 40 + rnd(i * 3) * 18, h = 220 + rnd(i * 11) * 150;
          g.fillRect(x, VH - h, w, h);
          g.fillRect(x - 6, VH - h - 14, w + 12, 14);
          g.strokeStyle = "rgba(255,122,61,.9)"; g.lineWidth = 2.4;
          g.beginPath(); g.moveTo(x + w * 0.4, VH - h + 20); g.lineTo(x + w * 0.62, VH - h + 80); g.lineTo(x + w * 0.36, VH - h + 140); g.stroke();
          g.fillStyle = th.far;
        }
        g.fillRect(0, VH - 30, 512, 30);
        g.fillStyle = "rgba(255,150,70,.35)";
        g.fillRect(0, VH - 30, 512, 4);
      } else if (tema === "magma") { // cones vulcânicos com quedas de lava
        for (let i = 0; i < 3; i++) {
          const x = 40 + i * 180, peak = VH - 230 - rnd(i * 5) * 60;
          g.beginPath(); g.moveTo(x - 90, VH); g.lineTo(x - 14, peak); g.lineTo(x + 14, peak); g.lineTo(x + 90, VH); g.closePath(); g.fill();
          g.fillStyle = "#ff7a3d"; g.beginPath(); g.ellipse(x, peak + 4, 15, 4.6, 0, 0, 7); g.fill();
          const grd = g.createLinearGradient(0, peak, 0, VH);
          grd.addColorStop(0, "rgba(255,150,60,.85)"); grd.addColorStop(1, "rgba(200,60,20,.6)");
          g.fillStyle = grd;
          g.beginPath(); g.moveTo(x - 5, peak + 6); g.lineTo(x + 5, peak + 6); g.lineTo(x + 10, VH); g.lineTo(x - 10, VH); g.closePath(); g.fill();
          g.fillStyle = th.far;
        }
      } else if (tema === "cume") { // picos afiados ao entardecer
        g.beginPath(); g.moveTo(0, VH);
        for (let x = 0; x <= 512; x += 42) g.lineTo(x, 300 - rnd(x + 31) * 190);
        g.lineTo(512, VH); g.closePath(); g.fill();
        g.fillStyle = "rgba(255,200,120,.5)";
        for (let x = 42; x < 512; x += 84) { const y = 300 - rnd(x + 31) * 190; g.beginPath(); g.moveTo(x - 9, y + 18); g.lineTo(x, y); g.lineTo(x + 9, y + 18); g.fill(); }
      } else if (tema === "pico" || tema === "alto") { // picos altos entre nuvens
        g.fillStyle = th.far;
        for (let i = 0; i < 5; i++) { const x = i * 118 - 20, h = 150 + rnd(i * 7 + 3) * 120; g.beginPath(); g.moveTo(x, VH); g.lineTo(x + 55, VH - h); g.lineTo(x + 115, VH); g.fill(); }
        g.fillStyle = "rgba(255,255,255,.85)";
        for (let i = 0; i < 5; i++) { const x = i * 118 - 20, h = 150 + rnd(i * 7 + 3) * 120; g.beginPath(); g.moveTo(x + 42, VH - h + 26); g.lineTo(x + 55, VH - h); g.lineTo(x + 68, VH - h + 26); g.lineTo(x + 60, VH - h + 18); g.lineTo(x + 55, VH - h + 24); g.lineTo(x + 50, VH - h + 18); g.fill(); }
        g.fillStyle = "rgba(255,255,255,.5)";
        for (let i = 0; i < 4; i++) { g.beginPath(); g.ellipse(80 + i * 140, 120 + (i % 2) * 46, 62, 13, 0, 0, 7); g.fill(); }
      } else if (tema === "nuvens") { // mar de nuvens ao longe
        g.fillStyle = "rgba(255,255,255,.75)";
        for (let i = 0; i < 6; i++) { g.beginPath(); g.ellipse(i * 95 + 20, VH - 70 - (i % 3) * 26, 72, 20, 0, 0, 7); g.fill(); }
        g.fillStyle = "rgba(255,255,255,.45)";
        for (let i = 0; i < 4; i++) { g.beginPath(); g.ellipse(60 + i * 135, 110 + (i % 2) * 40, 56, 12, 0, 0, 7); g.fill(); }
      } else if (tema === "tempestade" || tema === "aguia") { // crista sob nuvens de tempestade
        g.fillStyle = th.far;
        for (let i = 0; i < 5; i++) { const x = i * 118 - 16, h = 130 + rnd(i * 11 + 5) * 110; g.beginPath(); g.moveTo(x, VH); g.lineTo(x + 52, VH - h); g.lineTo(x + 110, VH); g.fill(); }
        g.fillStyle = "rgba(46,60,84,.55)";
        for (let i = 0; i < 4; i++) { g.beginPath(); g.ellipse(70 + i * 140, 66 + (i % 2) * 26, 86, 18, 0, 0, 7); g.fill(); }
      } else if (tema === "fenix") { // pilares da arena com braseiros
        for (let i = 0; i < 5; i++) {
          const x = 26 + i * 104 + rnd(i * 7) * 14, w = 32 + rnd(i * 3) * 14, h = 170 + rnd(i * 11) * 130;
          g.fillRect(x, VH - h, w, h);
          g.fillRect(x - 5, VH - h - 12, w + 10, 12);
          g.fillStyle = "rgba(255,150,70,.9)";
          g.beginPath(); g.ellipse(x + w / 2, VH - h - 18, 9, 5, 0, 0, 7); g.fill();
          g.fillStyle = th.far;
        }
        g.fillRect(0, VH - 26, 512, 26);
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
      } else if (tema === "neve") { // colinas de neve com pinheiros
        for (const [cx, r, by] of [[60, 96, 528], [210, 120, 540], [350, 92, 524], [-40, 92, 524], [460, 96, 528]]) {
          g.beginPath(); g.arc(cx, by, r, Math.PI, 0); g.fill();
        }
        g.fillStyle = "#3f7d5a";
        for (let i = 0; i < 4; i++) {
          const x = 46 + i * 96 + rnd(i * 13) * 24, y = VH - 58 - rnd(i * 3) * 20;
          g.beginPath(); g.moveTo(x, y - 34); g.lineTo(x + 13, y - 8); g.lineTo(x + 7, y - 8); g.lineTo(x + 15, y + 8); g.lineTo(x - 15, y + 8); g.lineTo(x - 7, y - 8); g.lineTo(x - 13, y - 8); g.closePath(); g.fill();
          g.fillStyle = "rgba(255,255,255,.8)"; g.beginPath(); g.moveTo(x, y - 34); g.lineTo(x + 6, y - 22); g.lineTo(x - 6, y - 22); g.closePath(); g.fill();
          g.fillStyle = "#3f7d5a";
        }
      } else if (tema === "rio") { // arbustos e juncos da margem
        g.fillRect(0, VH - 30, 384, 30);
        for (let i = 0; i < 7; i++) {
          const x = 24 + i * 54 + rnd(i * 7) * 16;
          g.beginPath(); g.arc(x, VH - 34, 20 + rnd(i * 3) * 10, Math.PI, 0); g.fill();
          g.strokeStyle = th.mid; g.lineWidth = 3; g.lineCap = "round";
          for (let k = -1; k <= 1; k++) { g.beginPath(); g.moveTo(x + k * 8, VH - 26); g.quadraticCurveTo(x + k * 12, VH - 52, x + k * 15, VH - 66); g.stroke(); }
        }
      } else if (tema === "vulcao") { // rochas pontudas
        for (let i = 0; i < 6; i++) {
          const x = 14 + i * 64 + rnd(i * 11) * 14, h = 40 + rnd(i * 5) * 60, w = 16 + rnd(i) * 12;
          g.beginPath(); g.moveTo(x - w, VH); g.lineTo(x, VH - h); g.lineTo(x + w, VH); g.closePath(); g.fill();
        }
        g.fillRect(0, VH - 22, 384, 22);
      } else if (CRYSTAL_THEMES[tema]) { // aglomerados de cristais próximos
        g.fillRect(0, VH - 20, 384, 20);
        for (let i = 0; i < 7; i++) {
          const x = 20 + i * 56 + rnd(i * 13) * 16, h = 34 + rnd(i * 5) * 58, w = 10 + rnd(i) * 8;
          g.beginPath(); g.moveTo(x - w, VH); g.lineTo(x, VH - h); g.lineTo(x + w, VH); g.closePath(); g.fill();
          g.fillStyle = "rgba(139,233,255,.5)";
          g.beginPath(); g.moveTo(x, VH - h); g.lineTo(x + w * 0.5, VH - h * 0.35); g.lineTo(x, VH - h * 0.5); g.closePath(); g.fill();
          g.fillStyle = th.mid;
        }
      } else if (MOON_THEMES[tema]) { // margem lunar próxima: cristais, colunas partidas ou espuma e conchas
        g.fillRect(0, VH - 24, 384, 24);
        if (tema === "grutaLua") { // cristais violeta próximos
          for (let i = 0; i < 7; i++) {
            const x = 20 + i * 56 + rnd(i * 13) * 16, h = 30 + rnd(i * 5) * 52, w = 9 + rnd(i) * 8;
            g.beginPath(); g.moveTo(x - w, VH); g.lineTo(x, VH - h); g.lineTo(x + w, VH); g.closePath(); g.fill();
            g.fillStyle = "rgba(200,180,255,.55)";
            g.beginPath(); g.moveTo(x, VH - h); g.lineTo(x + w * 0.5, VH - h * 0.35); g.lineTo(x, VH - h * 0.5); g.closePath(); g.fill();
            g.fillStyle = th.mid;
          }
        } else if (tema === "temploMare" || tema === "arenaLeviata") { // colunas partidas do templo
          for (let i = 0; i < 5; i++) {
            const x = 18 + i * 78 + rnd(i * 9) * 14, h = 34 + rnd(i * 5) * 54;
            g.fillRect(x, VH - h, 22, h);
            g.fillRect(x - 3, VH - h - 7, 28, 7);
            g.beginPath(); g.moveTo(x + 22, VH - h + 6); g.lineTo(x + 34, VH - h + 22); g.lineTo(x + 22, VH - h + 30); g.fill();
          }
        } else { // praia/mar: cristas de espuma e conchas na areia
          g.strokeStyle = "rgba(230,245,255,.75)"; g.lineWidth = 3; g.lineCap = "round";
          for (let i = 0; i < 5; i++) {
            const x = 26 + i * 80 + rnd(i * 7) * 18, y = VH - 34 - rnd(i * 3) * 14;
            g.beginPath(); g.arc(x, y, 17, Math.PI * 1.08, Math.PI * 1.92); g.stroke();
            g.beginPath(); g.arc(x + 22, y + 7, 11, Math.PI * 1.08, Math.PI * 1.92); g.stroke();
          }
          g.fillStyle = "#ffe9d6"; // conchinhas
          for (let i = 0; i < 6; i++) { g.beginPath(); g.ellipse(30 + rnd(i * 29) * 330, VH - 12 - rnd(i * 7) * 10, 5.5, 3.4, 0.4, 0, 7); g.fill(); }
          g.fillStyle = th.mid;
        }
      } else if (TIME_THEMES[tema]) { // cristas de duna e marcos do tempo próximos
        for (const [cx, r, by] of [[60, 100, 530], [210, 124, 542], [350, 96, 526], [-40, 96, 526], [460, 100, 530]]) {
          g.beginPath(); g.arc(cx, by, r, Math.PI, 0); g.fill();
        }
        g.strokeStyle = "rgba(255,226,150,.5)"; g.lineWidth = 2.4; g.lineCap = "round"; // linhas de ondulação
        for (let i = 0; i < 5; i++) {
          const x = 24 + i * 78 + rnd(i * 7) * 14, y = VH - 46 - rnd(i * 3) * 16;
          g.beginPath(); g.arc(x, y, 16, Math.PI * 1.1, Math.PI * 1.9); g.stroke();
          g.beginPath(); g.arc(x + 24, y + 6, 10, Math.PI * 1.1, Math.PI * 1.9); g.stroke();
        }
        for (let i = 0; i < 3; i++) { // obeliscos pequenos
          const x = 50 + i * 130 + rnd(i * 11) * 18, h = 40 + rnd(i * 5) * 30;
          g.fillRect(x, VH - 24 - h, 10, h);
          g.beginPath(); g.moveTo(x - 1, VH - 24 - h); g.lineTo(x + 5, VH - 36 - h); g.lineTo(x + 11, VH - 24 - h); g.closePath(); g.fill();
        }
        g.fillStyle = "rgba(255,226,150,.85)"; // grãos brilhantes
        for (let i = 0; i < 9; i++) { g.beginPath(); g.arc(16 + rnd(i * 31) * 350, VH - 10 - rnd(i * 7) * 12, 2, 0, 7); g.fill(); }
        g.fillStyle = th.mid;
      } else if (CHOIR_THEMES[tema]) { // nuvens próximas, sinos pequenos e pauta no céu
        for (const [cx, cy, r] of [[50, 528, 74], [190, 542, 92], [330, 524, 70], [-30, 524, 70], [420, 528, 74]]) {
          g.beginPath(); g.arc(cx, cy, r, Math.PI, 0); g.fill();
        }
        g.strokeStyle = "rgba(255,255,255,.55)"; g.lineWidth = 2.2; // linhas da pauta
        for (let i = 0; i < 5; i++) { g.beginPath(); g.moveTo(0, 150 + i * 11); g.lineTo(384, 150 + i * 11); g.stroke(); }
        g.fillStyle = "rgba(255,240,200,.85)"; // notas na pauta
        for (let i = 0; i < 5; i++) {
          const x = 40 + i * 76 + rnd(i * 7) * 18, y = 150 + (i % 5) * 11;
          g.beginPath(); g.ellipse(x, y, 6, 4.4, -0.4, 0, 7); g.fill();
          g.fillRect(x + 5, y - 22, 2.4, 22);
        }
        g.fillStyle = th.mid;
        for (let i = 0; i < 3; i++) { // sininhos sobre postes
          const x = 56 + i * 130 + rnd(i * 11) * 16, h = 44 + rnd(i * 5) * 26;
          g.fillRect(x + 6, VH - 24 - h, 4, h);
          g.fillStyle = "rgba(255,240,190,.9)";
          g.beginPath(); g.arc(x + 8, VH - 30 - h, 9, Math.PI, 0); g.fill();
          g.fillRect(x - 3, VH - 30 - h, 22, 4);
          g.fillStyle = th.mid;
        }
        g.fillStyle = "rgba(255,255,255,.85)"; // plumas brilhantes
        for (let i = 0; i < 8; i++) { g.beginPath(); g.ellipse(16 + rnd(i * 31) * 350, VH - 12 - rnd(i * 7) * 12, 4.6, 2.4, 0.5, 0, 7); g.fill(); }
        g.fillStyle = th.mid;
      } else if (VEIL_THEMES[tema]) { // estilhaços de espelho cravados no chão
        g.fillRect(0, VH - 22, 384, 22);
        for (let i = 0; i < 6; i++) {
          const x = 24 + i * 64 + rnd(i * 7) * 18, h = 26 + rnd(i * 5) * 42, w = 9 + rnd(i * 3) * 8;
          g.beginPath(); g.moveTo(x - w, VH - 20); g.lineTo(x, VH - 20 - h); g.lineTo(x + w, VH - 20); g.closePath(); g.fill();
          g.fillStyle = "rgba(232,238,252,.55)";
          g.beginPath(); g.moveTo(x, VH - 20 - h); g.lineTo(x + w, VH - 20); g.lineTo(x + 2, VH - 20); g.closePath(); g.fill();
          g.fillStyle = th.mid;
        }
        g.fillStyle = "rgba(232,238,252,.8)"; // cacos brilhantes
        for (let i = 0; i < 9; i++) { g.beginPath(); g.arc(16 + rnd(i * 31) * 350, VH - 8 - rnd(i * 7) * 10, 2, 0, 7); g.fill(); }
        g.fillStyle = th.mid;
      } else if (FORGE_THEMES[tema]) { // bigornas, engrenagens e brasas próximas
        g.fillRect(0, VH - 24, 384, 24);
        for (let i = 0; i < 4; i++) { // bigornas
          const x = 30 + i * 96 + rnd(i * 7) * 20, y = VH - 24;
          g.fillRect(x - 20, y - 8, 40, 8);
          g.beginPath(); g.moveTo(x - 14, y - 8); g.lineTo(x - 7, y - 20); g.lineTo(x + 18, y - 20); g.lineTo(x + 24, y - 15); g.lineTo(x + 7, y - 8); g.closePath(); g.fill();
        }
        for (let i = 0; i < 3; i++) { // engrenagens no chão
          const x = 66 + i * 128 + rnd(i * 11) * 18, r = 13 + rnd(i * 3) * 7;
          g.beginPath(); g.arc(x, VH - 20, r, 0, 7); g.fill();
          for (let k = 0; k < 7; k++) { const a = (k / 7) * Math.PI * 2; g.fillRect(x + Math.cos(a) * r - 3.4, VH - 20 + Math.sin(a) * r - 3.4, 6.8, 6.8); }
        }
        g.fillStyle = "rgba(255,170,80,.8)"; // brasas no chão
        for (let i = 0; i < 9; i++) { g.beginPath(); g.arc(16 + rnd(i * 31) * 350, VH - 8 - rnd(i * 7) * 12, 2.2, 0, 7); g.fill(); }
        g.fillStyle = th.mid;
      } else if (NATURE_THEMES[tema]) { // arbustos, flores e raízes próximas
        g.fillRect(0, VH - 26, 384, 26);
        for (let i = 0; i < 8; i++) {
          const x = 22 + i * 48 + rnd(i * 7) * 18;
          g.beginPath(); g.arc(x, VH - 30, 18 + rnd(i * 3) * 12, Math.PI, 0); g.fill();
          g.strokeStyle = th.mid; g.lineWidth = 3.4; g.lineCap = "round"; // raiz a sair do chão
          g.beginPath(); g.moveTo(x - 14, VH - 6); g.quadraticCurveTo(x, VH - 26, x + 16, VH - 8); g.stroke();
        }
        const fc = ["#ff8fc7", "#ffd54d", "#ffffff", "#ff9a3d"];
        for (let i = 0; i < 10; i++) { g.fillStyle = fc[i % 4]; g.beginPath(); g.arc(18 + rnd(i * 31) * 350, VH - 34 - rnd(i * 7) * 16, 3, 0, 7); g.fill(); }
        g.fillStyle = th.mid;
      } else if (tema === "noite") { // colinas escuras
        for (const [cx, r, by] of [[60, 96, 528], [210, 120, 540], [350, 92, 524], [-40, 92, 524], [460, 96, 528]]) {
          g.beginPath(); g.arc(cx, by, r, Math.PI, 0); g.fill();
        }
      } else if (tema === "colinas") { // colinas próximas com palmeiras e flores
        for (const [cx, r, by] of [[60, 96, 528], [210, 120, 540], [350, 92, 524], [-40, 92, 524], [460, 96, 528]]) {
          g.beginPath(); g.arc(cx, by, r, Math.PI, 0); g.fill();
        }
        for (let i = 0; i < 3; i++) { // palmeiras genéricas
          const x = 60 + i * 130 + rnd(i * 23) * 26, y = VH - 44 - rnd(i * 5) * 16;
          g.strokeStyle = "#8a5a2b"; g.lineWidth = 6; g.lineCap = "round";
          g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 8, y - 34, x + 18, y - 52); g.stroke();
          g.strokeStyle = "#2f9e44"; g.lineWidth = 4.4;
          for (let k = 0; k < 5; k++) {
            const a = -2.6 + k * 0.62;
            g.beginPath(); g.moveTo(x + 18, y - 52);
            g.quadraticCurveTo(x + 18 + Math.cos(a) * 22, y - 52 + Math.sin(a) * 16 - 6, x + 18 + Math.cos(a) * 36, y - 52 + Math.sin(a) * 24 + 8);
            g.stroke();
          }
          g.fillStyle = "#6b4a26";
          g.beginPath(); g.arc(x + 15, y - 48, 3.4, 0, 7); g.arc(x + 21, y - 48, 3.4, 0, 7); g.fill();
          g.fillStyle = th.mid;
        }
        const coresFlor = ["#ff8fb2", "#ffd54d", "#ffffff", "#c39bd3"];
        for (let i = 0; i < 22; i++) {
          g.fillStyle = coresFlor[i % 4];
          const fx = rnd(i * 29) * 384, fy = VH - 14 - rnd(i * 7) * 34;
          g.beginPath(); g.arc(fx, fy, 2.6, 0, 7); g.fill();
        }
      } else if (tema === "golem") { // colunas partidas da arena
        g.fillRect(0, VH - 24, 384, 24);
        for (let i = 0; i < 5; i++) {
          const x = 18 + i * 78 + rnd(i * 9) * 14, h = 34 + rnd(i * 5) * 52;
          g.fillRect(x, VH - h, 22, h);
          g.fillRect(x - 3, VH - h - 7, 28, 7);
          g.beginPath(); g.moveTo(x + 22, VH - h + 6); g.lineTo(x + 34, VH - h + 22); g.lineTo(x + 22, VH - h + 30); g.fill();
        }
      } else if (tema === "arena") { // rochas/cristais baixos
        for (let i = 0; i < 6; i++) {
          const x = 16 + i * 64 + rnd(i * 11) * 16, h = 44 + rnd(i * 5) * 56, w = 13 + rnd(i) * 10;
          g.beginPath(); g.moveTo(x - w, VH); g.lineTo(x, VH - h); g.lineTo(x + w, VH); g.closePath(); g.fill();
        }
        g.fillRect(0, VH - 26, 384, 26);
      } else if (tema === "riofundo" || tema === "lagoa") { // juncos e nenúfares da margem
        g.fillRect(0, VH - 26, 384, 26);
        g.strokeStyle = th.mid; g.lineWidth = 3.4; g.lineCap = "round";
        for (let i = 0; i < 9; i++) {
          const x = 20 + i * 44 + rnd(i * 7) * 14, h = 44 + rnd(i * 3) * 30;
          for (let k = -1; k <= 1; k++) { g.beginPath(); g.moveTo(x + k * 6, VH - 20); g.quadraticCurveTo(x + k * 10, VH - 20 - h * 0.6, x + k * 14, VH - 20 - h); g.stroke(); }
          g.fillStyle = "#8a5a2b"; g.fillRect(x - 2.4, VH - 24 - h, 4.8, 12); g.fillStyle = th.mid;
        }
        g.fillStyle = "rgba(90,180,120,.85)";
        for (let i = 0; i < 5; i++) { g.beginPath(); g.ellipse(40 + i * 78 + rnd(i * 11) * 20, VH - 12, 15, 4.4, 0, 0, 7); g.fill(); }
        if (tema === "lagoa") { g.fillStyle = "rgba(240,248,245,.4)"; for (let i = 0; i < 3; i++) { g.beginPath(); g.ellipse(70 + i * 130, VH - 90 - i * 24, 100, 11, 0, 0, 7); g.fill(); } }
      } else if (tema === "cascata") { // rochas com espuma
        for (let i = 0; i < 6; i++) {
          const x = 16 + i * 64 + rnd(i * 11) * 14, h = 36 + rnd(i * 5) * 52, w = 15 + rnd(i) * 11;
          g.beginPath(); g.moveTo(x - w, VH); g.lineTo(x, VH - h); g.lineTo(x + w, VH); g.closePath(); g.fill();
          g.fillStyle = "rgba(255,255,255,.85)";
          g.beginPath(); g.ellipse(x, VH - 6, w * 0.9, 5, 0, 0, 7); g.fill();
          g.fillStyle = th.mid;
        }
        g.fillRect(0, VH - 16, 384, 16);
      } else if (tema === "foz") { // margem luminosa com flores
        for (const [cx, r, by] of [[60, 96, 528], [210, 120, 540], [350, 92, 524], [-40, 92, 524], [460, 96, 528]]) {
          g.beginPath(); g.arc(cx, by, r, Math.PI, 0); g.fill();
        }
        const cores = ["#ff8fb2", "#ffd54d", "#ffffff", "#7cc4ff"];
        for (let i = 0; i < 24; i++) { g.fillStyle = cores[i % 4]; g.beginPath(); g.arc(rnd(i * 29) * 384, VH - 16 - rnd(i * 7) * 30, 2.8, 0, 7); g.fill(); }
        g.fillStyle = "rgba(255,240,180,.35)";
        for (let i = 0; i < 10; i++) { g.beginPath(); g.arc(rnd(i * 13) * 384, VH - 60 - rnd(i * 5) * 70, 2.4, 0, 7); g.fill(); }
      } else if (tema === "serpente") { // rochas da arena
        for (let i = 0; i < 5; i++) {
          const x = 22 + i * 80 + rnd(i * 9) * 14, h = 40 + rnd(i * 5) * 60, w = 17 + rnd(i) * 10;
          g.beginPath(); g.moveTo(x - w, VH); g.lineTo(x, VH - h); g.lineTo(x + w, VH); g.closePath(); g.fill();
        }
        g.fillRect(0, VH - 20, 384, 20);
      } else if (tema === "cinza") { // montes de cinza e rochas queimadas
        for (const [cx, r, by] of [[60, 96, 528], [210, 120, 540], [350, 92, 524], [-40, 92, 524], [460, 96, 528]]) {
          g.beginPath(); g.arc(cx, by, r, Math.PI, 0); g.fill();
        }
        for (let i = 0; i < 5; i++) {
          const x = 26 + i * 78 + rnd(i * 9) * 14, h = 24 + rnd(i * 5) * 30, w = 14 + rnd(i) * 9;
          g.beginPath(); g.moveTo(x - w, VH); g.lineTo(x, VH - h); g.lineTo(x + w, VH); g.closePath(); g.fill();
        }
      } else if (tema === "fornalha") { // estalagmites com fendas de lava
        for (let i = 0; i < 6; i++) {
          const x = 16 + i * 64 + rnd(i * 11) * 14, h = 46 + rnd(i * 5) * 66, w = 15 + rnd(i) * 11;
          g.beginPath(); g.moveTo(x - w, VH); g.lineTo(x, VH - h); g.lineTo(x + w, VH); g.closePath(); g.fill();
          g.strokeStyle = "rgba(255,122,61,.8)"; g.lineWidth = 2;
          g.beginPath(); g.moveTo(x - 2, VH - h + 10); g.lineTo(x + 3, VH - h * 0.5); g.stroke();
          g.fillStyle = th.mid;
        }
        g.fillRect(0, VH - 18, 384, 18);
      } else if (tema === "magma") { // colunas de basalto
        for (let i = 0; i < 6; i++) {
          const x = 14 + i * 66 + rnd(i * 9) * 12, h = 40 + rnd(i * 5) * 64, w = 18 + rnd(i) * 10;
          g.fillRect(x, VH - h, w, h);
          g.fillStyle = "rgba(255,140,60,.55)"; g.fillRect(x, VH - h, w, 4);
          g.fillStyle = th.mid;
        }
        g.fillRect(0, VH - 20, 384, 20);
      } else if (tema === "cume") { // esporões rochosos
        for (let i = 0; i < 6; i++) {
          const x = 18 + i * 66 + rnd(i * 11) * 14, h = 52 + rnd(i * 5) * 72, w = 16 + rnd(i) * 11;
          g.beginPath(); g.moveTo(x - w, VH); g.lineTo(x, VH - h); g.lineTo(x + w, VH); g.closePath(); g.fill();
          g.fillStyle = "rgba(255,200,120,.5)";
          g.beginPath(); g.moveTo(x - 6, VH - h + 12); g.lineTo(x, VH - h); g.lineTo(x + 6, VH - h + 12); g.fill();
          g.fillStyle = th.mid;
        }
        g.fillRect(0, VH - 18, 384, 18);
      } else if (tema === "pico" || tema === "alto" || tema === "nuvens" || tema === "tempestade" || tema === "aguia") { // bancos de nuvens próximas
        g.fillStyle = tema === "tempestade" || tema === "aguia" ? "rgba(120,140,170,.5)" : "rgba(255,255,255,.8)";
        for (let i = 0; i < 4; i++) {
          const x = 40 + i * 105, y = VH - 56 - (i % 2) * 30;
          g.beginPath(); g.ellipse(x, y, 58, 15, 0, 0, 7); g.fill();
          g.beginPath(); g.ellipse(x + 26, y - 9, 36, 11, 0, 0, 7); g.fill();
        }
      } else if (tema === "fenix") { // colunas partidas da arena
        g.fillRect(0, VH - 24, 384, 24);
        for (let i = 0; i < 5; i++) {
          const x = 18 + i * 78 + rnd(i * 9) * 14, h = 36 + rnd(i * 5) * 54;
          g.fillRect(x, VH - h, 22, h);
          g.fillRect(x - 3, VH - h - 7, 28, 7);
          g.fillStyle = "rgba(255,150,70,.85)";
          g.beginPath(); g.ellipse(x + 11, VH - h - 11, 7, 4, 0, 0, 7); g.fill();
          g.fillStyle = th.mid;
        }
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
    if (CRYSTAL_THEMES[tema]) { // gruta de cristais: estrela-cristal a brilhar
      drawLayer(starTile(), 0.12, 0);
      const mx = 800 - mod(G.cam.x * 0.03, 80), my = 92;
      drawGlow(mx, my, 120, th.glow, 0.9);
      ctx.fillStyle = th.sun;
      ctx.beginPath(); ctx.moveTo(mx, my - 34); ctx.lineTo(mx + 20, my); ctx.lineTo(mx, my + 34); ctx.lineTo(mx - 20, my); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.75)";
      ctx.beginPath(); ctx.moveTo(mx, my - 34); ctx.lineTo(mx + 20, my); ctx.lineTo(mx, my); ctx.closePath(); ctx.fill();
    } else if (MOON_THEMES[tema]) { // lua cheia grande sobre as marés
      drawLayer(starTile(), 0.12, 0);
      const mx = 792 - mod(G.cam.x * 0.03, 80), my = 88;
      drawGlow(mx, my, 150, th.glow, 0.95);
      ctx.fillStyle = th.sun; ctx.beginPath(); ctx.arc(mx, my, 36, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(180,195,220,.65)"; // crateras
      ctx.beginPath(); ctx.arc(mx - 11, my - 7, 7, 0, 7); ctx.arc(mx + 9, my + 11, 5.4, 0, 7); ctx.arc(mx + 14, my - 13, 4, 0, 7); ctx.fill();
      ctx.strokeStyle = "rgba(230,242,255,.4)"; ctx.lineWidth = 2.4; // halo a respirar
      ctx.beginPath(); ctx.arc(mx, my, 46 + Math.sin(t * 0.8) * 2, 0, 7); ctx.stroke();
    } else if (VEIL_THEMES[tema]) { // lua-espelho rachada sobre o véu
      drawLayer(starTile(), 0.12, 0);
      const mx = 792 - mod(G.cam.x * 0.03, 80), my = 88;
      drawGlow(mx, my, 150, th.glow, 0.95);
      ctx.fillStyle = th.sun; ctx.beginPath(); ctx.arc(mx, my, 36, 0, 7); ctx.fill();
      ctx.strokeStyle = "rgba(90,110,160,.75)"; ctx.lineWidth = 2; // rachas do espelho
      ctx.beginPath();
      ctx.moveTo(mx - 28, my - 18); ctx.lineTo(mx - 6, my - 2); ctx.lineTo(mx - 16, my + 16);
      ctx.moveTo(mx - 6, my - 2); ctx.lineTo(mx + 16, my + 8); ctx.lineTo(mx + 28, my + 22);
      ctx.moveTo(mx - 6, my - 2); ctx.lineTo(mx + 4, my - 24);
      ctx.stroke();
      ctx.strokeStyle = "rgba(232,238,252,.45)"; ctx.lineWidth = 2.4; // halo a respirar
      ctx.beginPath(); ctx.arc(mx, my, 46 + Math.sin(t * 0.8) * 2, 0, 7); ctx.stroke();
    } else if (TIME_THEMES[tema]) { // sol baixo do crepúsculo com anel de ampulheta
      drawLayer(starTile(), 0.12, 0);
      const mx = 740 - mod(G.cam.x * 0.03, 80), my = 240;
      drawGlow(mx, my, 200, th.glow, 0.95);
      ctx.fillStyle = th.sun; ctx.beginPath(); ctx.arc(mx, my, 48, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.5)";
      ctx.beginPath(); ctx.arc(mx - 14, my - 16, 12, 0, 7); ctx.fill();
      ctx.strokeStyle = "rgba(255,226,122,.6)"; ctx.lineWidth = 3; // anel da ampulheta a respirar
      ctx.beginPath(); ctx.ellipse(mx, my, 68 + Math.sin(t * 0.8) * 3, 20, -0.25, 0, 7); ctx.stroke();
      ctx.fillStyle = "rgba(255,226,122,.8)"; // grãos a cair do anel
      for (let i = 0; i < 5; i++) {
        const gx = mx - 30 + i * 15, gy = my + 26 + mod(t * 22 + i * 17, 46);
        ctx.beginPath(); ctx.arc(gx, gy, 1.8, 0, 7); ctx.fill();
      }
    } else if (CHOIR_THEMES[tema]) { // sol do coro com halo de notas a orbitar
      const mx = 780 - mod(G.cam.x * 0.03, 80), my = 100;
      drawGlow(mx, my, 160, th.glow, 0.95);
      ctx.fillStyle = th.sun; ctx.beginPath(); ctx.arc(mx, my, 36, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.6)";
      ctx.beginPath(); ctx.arc(mx - 11, my - 12, 9, 0, 7); ctx.fill();
      ctx.strokeStyle = "rgba(255,240,190,.55)"; ctx.lineWidth = 2.6; // halo a respirar
      ctx.beginPath(); ctx.arc(mx, my, 50 + Math.sin(t * 0.8) * 2.4, 0, 7); ctx.stroke();
      ctx.fillStyle = "rgba(255,240,200,.9)"; // notas em órbita lenta
      for (let i = 0; i < 5; i++) {
        const a = t * 0.35 + (i * Math.PI * 2) / 5;
        const nx = mx + Math.cos(a) * 66, ny = my + Math.sin(a) * 26;
        ctx.beginPath(); ctx.ellipse(nx, ny, 5.4, 4, -0.4, 0, 7); ctx.fill();
        ctx.fillRect(nx + 4.6, ny - 17, 2.2, 17);
      }
    } else if (FORGE_THEMES[tema]) { // estrela-mãe da forja a pulsar sobre as chaminés
      drawLayer(starTile(), 0.12, 0);
      const mx = 792 - mod(G.cam.x * 0.03, 80), my = 88;
      drawGlow(mx, my, 150, th.glow, 0.95);
      ctx.fillStyle = th.sun;
      starGlyph(mx, my, 34 + Math.sin(t * 1.6) * 2.4, t * 0.25); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.8)";
      starGlyph(mx, my, 18, t * 0.25 + 0.3); ctx.fill();
      ctx.strokeStyle = "rgba(255,220,150,.45)"; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.arc(mx, my, 48 + Math.sin(t * 0.9) * 2.4, 0, 7); ctx.stroke();
    } else if (tema === "fortaleza" || tema === "noite") {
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
    const nClouds = CRYSTAL_THEMES[tema] ? 0 : (tema === "fortaleza" || MOON_THEMES[tema] || FORGE_THEMES[tema] || VEIL_THEMES[tema] || TIME_THEMES[tema]) ? 2 : 6;
    const span = VW + 360, spacing = span / nClouds;
    for (let i = 0; i < nClouds; i++) {
      const sp = cloudSprite(i % 3);
      const drift = t * (3 + (i % 3) * 1.6);
      const x = mod(i * spacing + 60 - G.cam.x * 0.3 - drift, span) - 180;
      const y = 20 + ((i * 47) % 96);
      const sc = 0.85 + (i % 3) * 0.16;
      ctx.globalAlpha = tema === "fortaleza" ? 0.22 : (MOON_THEMES[tema] || FORGE_THEMES[tema] || VEIL_THEMES[tema] || TIME_THEMES[tema]) ? 0.32 : tema === "arena" ? 0.55 : 0.97;
      ctx.drawImage(sp, x, y, sp.width * sc, sp.height * sc);
    }
    ctx.globalAlpha = 1;
    drawLayer(midTile(tema, th), 0.5, 0);
    // partículas ambientes determinísticas (sem estado, custo baixo)
    if (CRYSTAL_THEMES[tema]) { // poeira luminosa a flutuar na gruta
      for (let i = 0; i < 24; i++) {
        const seed = i * 41.3;
        const x = mod(rnd(seed) * VW + Math.sin(t * 0.7 + seed) * 22, VW);
        const y = mod(rnd(seed + 1) * VH - t * (8 + rnd(seed + 2) * 10), VH);
        ctx.globalAlpha = 0.3 + 0.5 * Math.abs(Math.sin(t * 1.4 + seed));
        ctx.fillStyle = i % 3 ? "#8be9ff" : "#c9b8ff";
        ctx.beginPath(); ctx.arc(x, y, 1.8, 0, 7); ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else if (MOON_THEMES[tema]) { // motas prateadas a flutuar sobre a maré
      const cols = ["#d8ecff", "#a8c8ff", "#ffffff", "#ffe9c9"];
      for (let i = 0; i < 22; i++) {
        const seed = i * 47.3;
        const x = mod(rnd(seed) * VW + Math.sin(t * 0.9 + seed) * 24, VW);
        const y = mod(rnd(seed + 1) * VH - t * (7 + rnd(seed + 2) * 9), VH);
        ctx.globalAlpha = 0.3 + 0.5 * Math.abs(Math.sin(t * 1.5 + seed));
        ctx.fillStyle = cols[i % 4];
        ctx.beginPath(); ctx.arc(x, y, 1.9, 0, 7); ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else if (VEIL_THEMES[tema]) { // poeira de prata a flutuar no véu
      const cols = ["#e8eefc", "#cfd8e8", "#ffffff", "#d8c8ff"];
      for (let i = 0; i < 24; i++) {
        const seed = i * 41.3;
        const x = mod(rnd(seed) * VW + Math.sin(t * 0.7 + seed) * 26, VW);
        const y = mod(rnd(seed + 1) * VH - t * (5 + rnd(seed + 2) * 7), VH);
        ctx.globalAlpha = 0.3 + 0.5 * Math.abs(Math.sin(t * 1.4 + seed));
        ctx.fillStyle = cols[i % 4];
        if (i % 6 === 0) { starGlyph(x, y, 2.8, t * 2 + seed); ctx.fill(); }
        else { ctx.beginPath(); ctx.arc(x, y, 1.8, 0, 7); ctx.fill(); }
      }
      ctx.globalAlpha = 1;
    } else if (TIME_THEMES[tema]) { // motas de areia douradas a derivar no vento do deserto
      const cols = ["#ffe27a", "#f2d89a", "#ffd54d", "#fff3c8"];
      for (let i = 0; i < 24; i++) {
        const seed = i * 43.7;
        const x = mod(rnd(seed) * VW + t * (10 + rnd(seed + 2) * 14) + Math.sin(t * 0.9 + seed) * 18, VW);
        const y = mod(rnd(seed + 1) * VH + Math.sin(t * 0.6 + seed) * 14, VH);
        ctx.globalAlpha = 0.3 + 0.5 * Math.abs(Math.sin(t * 1.3 + seed));
        ctx.fillStyle = cols[i % 4];
        ctx.beginPath(); ctx.arc(x, y, 1.8, 0, 7); ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else if (CHOIR_THEMES[tema]) { // plumas e motas douradas a subir no céu do coro
      const cols = ["#fff6da", "#ffe9a8", "#ffd9ec", "#ffffff"];
      for (let i = 0; i < 24; i++) {
        const seed = i * 43.7;
        const x = mod(rnd(seed) * VW + Math.sin(t * 0.8 + seed) * 24, VW);
        const y = mod(rnd(seed + 1) * VH - t * (9 + rnd(seed + 2) * 11), VH);
        ctx.globalAlpha = 0.3 + 0.5 * Math.abs(Math.sin(t * 1.2 + seed));
        ctx.fillStyle = cols[i % 4];
        if (i % 6 === 0) { ctx.beginPath(); ctx.ellipse(x, y, 4.6, 2.4, 0.5 + Math.sin(t + seed) * 0.3, 0, 7); ctx.fill(); }
        else { ctx.beginPath(); ctx.arc(x, y, 1.8, 0, 7); ctx.fill(); }
      }
      ctx.globalAlpha = 1;
    } else if (FORGE_THEMES[tema]) { // faíscas e brasas a subir da forja
      const cols = ["#ffe27a", "#ffb066", "#ff8a3d", "#fff3c8"];
      for (let i = 0; i < 24; i++) {
        const seed = i * 43.7;
        const x = mod(rnd(seed) * VW + Math.sin(t * 1.1 + seed) * 20, VW);
        const y = mod(rnd(seed + 1) * VH - t * (14 + rnd(seed + 2) * 16), VH);
        ctx.globalAlpha = 0.35 + 0.55 * Math.abs(Math.sin(t * 2 + seed));
        ctx.fillStyle = cols[i % 4];
        if (i % 5 === 0) { starGlyph(x, y, 3, t * 3 + seed); ctx.fill(); }
        else { ctx.beginPath(); ctx.arc(x, y, 1.9, 0, 7); ctx.fill(); }
      }
      ctx.globalAlpha = 1;
    } else if (NATURE_THEMES[tema]) { // pétalas e folhas a cair na floresta
      const cols = ["#ff8fc7", "#a8e063", "#ffd54d", "#ff9a3d"];
      for (let i = 0; i < 22; i++) {
        const seed = i * 43.7;
        const x = mod(rnd(seed) * VW + Math.sin(t * 1.1 + seed) * 26 + t * 9, VW);
        const y = mod(rnd(seed + 1) * VH + t * (16 + rnd(seed + 2) * 14), VH);
        ctx.globalAlpha = 0.55 + 0.35 * Math.abs(Math.sin(t * 1.6 + seed));
        ctx.fillStyle = cols[i % 4];
        ctx.beginPath(); ctx.ellipse(x, y, 4.2, 2.4, t * 1.8 + seed, 0, 7); ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else if (tema === "arena") {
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
    } else if (tema === "neve") { // neve a cair
      for (let i = 0; i < 40; i++) {
        const seed = i * 29.7;
        const x = mod(rnd(seed) * VW - t * 12 + Math.sin(t * 1.4 + seed) * 18, VW);
        const y = mod(rnd(seed + 1) * VH + t * (26 + rnd(seed + 2) * 30), VH);
        ctx.globalAlpha = 0.5 + rnd(seed + 3) * 0.5;
        ctx.fillStyle = "#fff";
        ctx.beginPath(); ctx.arc(x, y, 1.6 + rnd(seed + 4) * 2, 0, 7); ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else if (tema === "rio") { // folhas a flutuar
      for (let i = 0; i < 12; i++) {
        const seed = i * 43.1;
        const x = mod(rnd(seed) * VW - t * 16 + Math.sin(t * 1.8 + seed) * 16, VW);
        const y = 140 + mod(rnd(seed + 1) * 300 + t * 14, 300);
        ctx.fillStyle = "rgba(120,220,130,.8)";
        ctx.beginPath(); ctx.ellipse(x, y, 4.6, 2.4, t + seed, 0, 7); ctx.fill();
      }
    } else if (tema === "vulcao" || tema === "golem" || tema === "cinza" || tema === "fornalha" || tema === "magma" || tema === "cume" || tema === "fenix") { // brasas a subir e fumo
      for (let i = 0; i < 26; i++) {
        const seed = i * 31.3;
        const x = mod(rnd(seed) * VW + Math.sin(t * 1.2 + seed) * 20, VW);
        const y = VH - mod(rnd(seed + 1) * VH + t * (30 + rnd(seed + 2) * 34), VH);
        ctx.fillStyle = "rgba(255,140,60,.9)";
        ctx.beginPath(); ctx.arc(x, y, 2 + rnd(seed + 3) * 1.6, 0, 7); ctx.fill();
      }
      for (let i = 0; i < 5; i++) { // nuvens de fumo escuras
        const seed = i * 67.7;
        const x = mod(rnd(seed) * VW - t * 8, VW + 200) - 100;
        const y = 40 + rnd(seed + 1) * 70;
        ctx.fillStyle = "rgba(40,26,34,.35)";
        ctx.beginPath(); ctx.ellipse(x, y, 60 + rnd(seed + 2) * 40, 16, 0, 0, 7); ctx.fill();
      }
    } else if (tema === "noite") { // pirilampos rápidos
      for (let i = 0; i < 12; i++) {
        const seed = i * 47.9;
        const x = mod(rnd(seed) * VW + Math.sin(t * 1.1 + seed) * 30, VW);
        const y = 280 + rnd(seed + 1) * 220 + Math.cos(t * 1.5 + seed) * 14;
        ctx.globalAlpha = 0.3 + 0.45 * Math.abs(Math.sin(t * 2 + seed));
        ctx.fillStyle = "#ffe98a"; ctx.beginPath(); ctx.arc(x, y, 2, 0, 7); ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else if (tema === "pico" || tema === "alto" || tema === "nuvens" || tema === "tempestade" || tema === "aguia") { // riscos de vento a atravessar o céu
      ctx.strokeStyle = "rgba(255,255,255,.5)"; ctx.lineWidth = 2; ctx.lineCap = "round";
      ctx.beginPath();
      for (let i = 0; i < 12; i++) {
        const seed = i * 41.3;
        const x = mod(rnd(seed) * 1100 + t * (180 + rnd(seed + 1) * 160), 1100) - 70;
        const y = 40 + rnd(seed + 2) * 380;
        ctx.moveTo(x, y); ctx.lineTo(x + 26 + rnd(seed + 3) * 22, y - 3);
      }
      ctx.stroke();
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
    else if (id === "correnteza") { ctx.beginPath(); ctx.moveTo(-10, -4); ctx.quadraticCurveTo(-5, -8, 0, -4); ctx.quadraticCurveTo(5, 0, 10, -4); ctx.moveTo(-10, 3); ctx.quadraticCurveTo(-5, -1, 0, 3); ctx.quadraticCurveTo(5, 7, 10, 3); ctx.stroke(); }
    else if (id === "chuva") { ctx.beginPath(); ctx.arc(-3, -5, 5.4, 0, 7); ctx.arc(3.4, -6.4, 6.4, 0, 7); ctx.fill(); ctx.beginPath(); ctx.moveTo(-6, 2); ctx.lineTo(-7.4, 7); ctx.moveTo(0, 2); ctx.lineTo(-1.4, 7); ctx.moveTo(6, 2); ctx.lineTo(4.6, 7); ctx.stroke(); }
    else if (id === "vendaval") { ctx.beginPath(); ctx.moveTo(-11, -4); ctx.lineTo(3, -4); ctx.arc(5.4, -4, 2.8, Math.PI, 0); ctx.moveTo(-11, 1); ctx.lineTo(7, 1); ctx.arc(8.6, 1, 2.2, Math.PI, 0); ctx.moveTo(-11, 6); ctx.lineTo(-1, 6); ctx.stroke(); }
    else if (id === "lume") { ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(6, -2); ctx.lineTo(0, 11); ctx.lineTo(-6, -2); ctx.closePath(); ctx.fill(); ctx.beginPath(); ctx.moveTo(-11, -9); ctx.lineTo(-8, -6); ctx.moveTo(11, -9); ctx.lineTo(8, -6); ctx.moveTo(-12, 1); ctx.lineTo(-8, 1); ctx.moveTo(12, 1); ctx.lineTo(8, 1); ctx.stroke(); }
    else if (id === "ancora") { ctx.beginPath(); ctx.arc(0, -8, 3, 0, 7); ctx.stroke(); ctx.beginPath(); ctx.moveTo(0, -5); ctx.lineTo(0, 10); ctx.moveTo(-6, -2); ctx.lineTo(6, -2); ctx.moveTo(-8, 3); ctx.quadraticCurveTo(-8, 10, 0, 10); ctx.quadraticCurveTo(8, 10, 8, 3); ctx.moveTo(-8, 3); ctx.lineTo(-10.5, 6); ctx.moveTo(8, 3); ctx.lineTo(10.5, 6); ctx.stroke(); }
    else if (id === "florescer") { for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + i * (Math.PI * 2 / 5); ctx.beginPath(); ctx.ellipse(Math.cos(a) * 5.4, Math.sin(a) * 5.4, 4.6, 3, a, 0, 7); ctx.fill(); } ctx.beginPath(); ctx.arc(0, 0, 3, 0, 7); ctx.fill(); ctx.beginPath(); ctx.moveTo(0, 8); ctx.lineTo(0, 12); ctx.stroke(); }
    else if (id === "luar") { ctx.beginPath(); ctx.arc(0, 0, 9, Math.PI * 0.35, Math.PI * 1.65); ctx.arc(4.4, -1, 7.2, Math.PI * 1.55, Math.PI * 0.45, true); ctx.closePath(); ctx.fill(); starGlyph(7.6, -7.4, 3.6, 0.4); ctx.fill(); }
    else if (id === "estrelaguia") { starGlyph(3, -4, 8.4, 0.3); ctx.fill(); ctx.beginPath(); ctx.moveTo(-3, 1); ctx.lineTo(-10, 8); ctx.moveTo(-1, 4); ctx.lineTo(-6, 10); ctx.moveTo(-6, -1); ctx.lineTo(-11, 3); ctx.stroke(); }
    else if (id === "reflexo") { ctx.beginPath(); ctx.moveTo(-4, -10); ctx.quadraticCurveTo(1, -3, 0, 2); ctx.quadraticCurveTo(-1, 8, -4, 9); ctx.quadraticCurveTo(-9, 7, -8, 1); ctx.quadraticCurveTo(-8, -4, -6, -6); ctx.quadraticCurveTo(-5, -3, -4, -10); ctx.fill(); ctx.beginPath(); ctx.moveTo(4, -10); ctx.quadraticCurveTo(-1, -3, 0, 2); ctx.quadraticCurveTo(1, 8, 4, 9); ctx.quadraticCurveTo(9, 7, 8, 1); ctx.quadraticCurveTo(8, -4, 6, -6); ctx.quadraticCurveTo(5, -3, 4, -10); ctx.fill(); ctx.setLineDash([2.6, 2.2]); ctx.beginPath(); ctx.moveTo(0, -12); ctx.lineTo(0, 12); ctx.stroke(); ctx.setLineDash([]); }
    else if (id === "tempo") { ctx.lineWidth = 2.2; ctx.beginPath(); ctx.arc(0, 0, 8.6, 0, 7); ctx.stroke(); ctx.beginPath(); ctx.moveTo(0, -5); ctx.lineTo(0, 0.4); ctx.lineTo(3.6, 2.4); ctx.stroke(); ctx.beginPath(); ctx.moveTo(0, -11.4); ctx.lineTo(0, -9.6); ctx.moveTo(0, 9.6); ctx.lineTo(0, 11.4); ctx.moveTo(-11.4, 0); ctx.lineTo(-9.6, 0); ctx.moveTo(9.6, 0); ctx.lineTo(11.4, 0); ctx.stroke(); }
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
    const shX = G.shake > 0 ? (Math.random() - 0.5) * 2 * G.shakeMag : 0;
    const shY = G.shake > 0 ? (Math.random() - 0.5) * 2 * G.shakeMag : 0;
    ctx.translate(-Math.round(G.cam.x) + shX, shY);
    // isolamento por secção: um erro a desenhar uma entidade nunca apaga o
    // resto do frame (nem a Faísca) — recupera a transformação e continua
    const seg = (fn) => {
      try { fn(); } catch (e) {
        try { ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.globalAlpha = 1; ctx.translate(-Math.round(G.cam.x) + shX, shY); } catch (_) {}
      }
    };
    // tochas decorativas da fortaleza (atrás das plataformas)
    if (L.tema === "fortaleza") {
      drawTorch(L.inicio.x + 90, 460, t);
      for (const c of L.checkpoints) if (vis(c.x - 60, 40)) drawTorch(c.x - 34, c.y, t);
      if (vis(L.bandeira.x - 70, 40)) drawTorch(L.bandeira.x - 44, L.bandeira.y, t);
    }
    // placas de madeira com texto (fonte encolhe para caber, sem depender de glifos)
    ctx.textAlign = "center";
    seg(() => { for (const s of L.placas) {
      if (!vis(s.x - 96, 192)) continue;
      const stxt = signText(LANG, s.texto);
      let fs = 15;
      ctx.font = "bold " + fs + "px system-ui, sans-serif";
      while (fs > 12 && ctx.measureText(stxt).width > 168) { fs -= 1; ctx.font = "bold " + fs + "px system-ui, sans-serif"; }
      let lines = [stxt];
      if (ctx.measureText(stxt).width > 168) { // placa longa: duas linhas equilibradas
        fs = 12; ctx.font = "bold " + fs + "px system-ui, sans-serif";
        const words = stxt.split(" ");
        let best = 1, bestDiff = Infinity;
        for (let i = 1; i < words.length; i++) {
          const d = Math.abs(ctx.measureText(words.slice(0, i).join(" ")).width - ctx.measureText(words.slice(i).join(" ")).width);
          if (d < bestDiff) { bestDiff = d; best = i; }
        }
        lines = [words.slice(0, best).join(" "), words.slice(best).join(" ")];
      }
      const bh = lines.length > 1 ? 58 : 42;
      ctx.fillStyle = "rgba(0,0,0,.18)"; roundRect(s.x - 90, s.y - 38 - bh, 184, bh, 9); ctx.fill();
      ctx.fillStyle = "#8a5a2b"; ctx.fillRect(s.x - 3, s.y - 42, 6, 42);
      ctx.fillStyle = "#fff3d6"; roundRect(s.x - 92, s.y - 42 - bh, 184, bh, 9); ctx.fill();
      ctx.strokeStyle = "#c9a35f"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "#8a5a2b";
      ctx.beginPath(); ctx.arc(s.x - 82, s.y - 42 - bh / 2, 2.4, 0, 7); ctx.arc(s.x + 82, s.y - 42 - bh / 2, 2.4, 0, 7); ctx.fill();
      ctx.fillStyle = "#5a3a12";
      lines.forEach((ln, i) => ctx.fillText(ln, s.x, s.y - 42 - bh / 2 + (lines.length > 1 ? (i === 0 ? -3 : 13) : 6)));
    } });
    // perigos: lava e água animadas (atrás das plataformas)
    seg(() => { for (const hz of L.perigos) {
      if (!vis(hz.x, hz.w)) continue;
      if (hz.tipo === "lava") {
        const forgeMetal = FORGE_THEMES[L.tema]; // Fase 8: metal fundido (pele de forja)
        const grd = ctx.createLinearGradient(0, hz.y, 0, hz.y + hz.h);
        if (forgeMetal) { grd.addColorStop(0, "#fff3c8"); grd.addColorStop(0.2, "#ffd54d"); grd.addColorStop(0.55, "#ff8a3d"); grd.addColorStop(1, "#c94f1e"); }
        else { grd.addColorStop(0, "#ffb03d"); grd.addColorStop(0.25, "#f06423"); grd.addColorStop(1, "#a82e12"); }
        ctx.fillStyle = grd;
        ctx.beginPath(); ctx.moveTo(hz.x, hz.y + 8);
        for (let x = hz.x; x <= hz.x + hz.w; x += 24) ctx.lineTo(x, hz.y + 8 + Math.sin(t * 3 + x * 0.06) * 4);
        ctx.lineTo(hz.x + hz.w, hz.y + hz.h); ctx.lineTo(hz.x, hz.y + hz.h); ctx.closePath(); ctx.fill();
        drawGlow(hz.x + hz.w / 2, hz.y + 6, hz.w * 0.55, "rgba(255,120,50,.4)", 0.5);
        for (let i = 0; i < Math.floor(hz.w / 70); i++) { // bolhas
          const bx = hz.x + 30 + i * 70 + Math.sin(t * 2 + i * 9) * 8;
          const by = hz.y + 16 + mod(rnd(i * 7 + hz.x) * 60 + t * 12, 60);
          ctx.fillStyle = "rgba(255,220,150,.75)";
          ctx.beginPath(); ctx.arc(bx, by, 3 + Math.sin(t * 4 + i) * 1.2, 0, 7); ctx.fill();
        }
        if (forgeMetal) { // faíscas a saltar do metal fundido
          ctx.fillStyle = "#ffe27a";
          for (let i = 0; i < Math.floor(hz.w / 90); i++) {
            const sx = hz.x + 40 + i * 90 + Math.sin(t * 3 + i * 13) * 12;
            const sy = hz.y + 4 - mod(rnd(i * 11 + hz.x) * 40 + t * 46, 44);
            starGlyph(sx, sy, 3.2, t * 3 + i); ctx.fill();
          }
        }
      } else { // água
        const grd = ctx.createLinearGradient(0, hz.y, 0, hz.y + hz.h);
        grd.addColorStop(0, "rgba(90,180,240,.85)"); grd.addColorStop(1, "rgba(30,110,190,.92)");
        ctx.fillStyle = grd;
        ctx.beginPath(); ctx.moveTo(hz.x, hz.y + 8);
        for (let x = hz.x; x <= hz.x + hz.w; x += 20) ctx.lineTo(x, hz.y + 8 + Math.sin(t * 2.6 + x * 0.07) * 4);
        ctx.lineTo(hz.x + hz.w, hz.y + hz.h); ctx.lineTo(hz.x, hz.y + hz.h); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,.7)"; ctx.lineWidth = 2.4; ctx.lineCap = "round";
        ctx.beginPath();
        for (let x = hz.x; x <= hz.x + hz.w; x += 20) { const y = hz.y + 8 + Math.sin(t * 2.6 + x * 0.07) * 4; x === hz.x ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
        ctx.stroke();
      }
    } });
    // rajadas de vento: zona translúcida, setas no aviso e riscos no sopro
    seg(() => { for (const g of L.rajadas) {
      if (!vis(g.x, g.w)) continue;
      const st = g.state || gustStateAt(g, G.time);
      if (st === "calm") {
        ctx.fillStyle = "rgba(174,227,255,.07)"; roundRect(g.x, g.y, g.w, g.h, 12); ctx.fill();
        continue;
      }
      ctx.fillStyle = st === "warn" ? "rgba(255,213,77,.13)" : "rgba(174,227,255,.16)";
      roundRect(g.x, g.y, g.w, g.h, 12); ctx.fill();
      ctx.strokeStyle = st === "warn" ? "rgba(255,180,60,.8)" : "rgba(126,200,247,.85)";
      ctx.lineWidth = 2; ctx.setLineDash([8, 6]); roundRect(g.x, g.y, g.w, g.h, 12); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = st === "warn" ? "#ffb03d" : "#dff4ff";
      ctx.font = "bold 20px system-ui"; ctx.textAlign = "center";
      const arrow = g.dir > 0 ? "»»" : "««";
      const pulse = st === "warn" ? 0.6 + Math.abs(Math.sin(t * 7)) * 0.4 : 1;
      ctx.globalAlpha = pulse;
      for (let yy = g.y + 34; yy < g.y + g.h - 10; yy += 44) ctx.fillText(arrow, g.x + g.w / 2, yy);
      ctx.globalAlpha = 1;
      if (st === "blow") {
        ctx.strokeStyle = "rgba(255,255,255,.75)"; ctx.lineWidth = 2.4; ctx.lineCap = "round";
        ctx.beginPath();
        for (let i = 0; i < 9; i++) {
          const seed = i * 29.7 + g.x;
          const span = g.w + 60;
          const xx = g.x - 30 + mod(rnd(seed) * span + t * 340 * (g.dir > 0 ? 1 : -1) + span, span);
          const yy = g.y + 14 + rnd(seed + 1) * (g.h - 28);
          ctx.moveTo(xx, yy); ctx.lineTo(xx + g.dir * 30, yy - 2);
        }
        ctx.stroke();
      }
    } });
    // térmicas: coluna de ar quente com chevrons a subir
    seg(() => { for (const tm of L.termicas) {
      if (!vis(tm.x, tm.w)) continue;
      const grad = ctx.createLinearGradient(0, tm.y, 0, tm.y + tm.h);
      grad.addColorStop(0, "rgba(255,240,200,.20)"); grad.addColorStop(1, "rgba(174,227,255,.10)");
      ctx.fillStyle = grad; roundRect(tm.x, tm.y, tm.w, tm.h, 14); ctx.fill();
      ctx.strokeStyle = "rgba(255,240,200,.55)"; ctx.lineWidth = 2; ctx.setLineDash([7, 7]);
      roundRect(tm.x, tm.y, tm.w, tm.h, 14); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = "rgba(255,250,220,.9)"; ctx.font = "bold 17px system-ui"; ctx.textAlign = "center";
      for (let i = 0; i < 4; i++) {
        const yy = tm.y + tm.h - 16 - mod(t * 90 + i * 64, Math.max(40, tm.h - 30));
        ctx.fillText("⌃", tm.x + tm.w / 2, yy);
      }
    } });
    // dicas visuais: ▼ pulsante na primeira utilização de cada mecânica
    seg(() => { for (const d of L.dicas) {
      if (!vis(d.x - 30, 60)) continue;
      const bob = Math.abs(Math.sin(t * 4 + d.x)) * 7;
      drawGlow(d.x, d.y - 8, 30, "rgba(126,200,247,.45)", 0.7);
      ctx.fillStyle = "#7ec8f7"; ctx.font = "bold 26px system-ui"; ctx.textAlign = "center";
      ctx.fillText("▼", d.x, d.y + bob);
      ctx.strokeStyle = "rgba(126,200,247,.7)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(d.x, d.y - 8, 17 + Math.sin(t * 4 + d.x) * 2.4, 0, 7); ctx.stroke();
    } });
    // cortinas de chamas: boca de pedra + jato (aviso = brilho a pulsar)
    seg(() => { for (const c of L.cortinas) {
      const rect = curtainRect(c);
      if (!vis(rect.x - 20, rect.w + 40)) continue;
      const state = c.state || "off";
      // boca do jato
      ctx.fillStyle = "#4a3230";
      if (c.dir === "lado") { roundRect(rect.x + rect.w - 4, rect.y - 4, 14, rect.h + 8, 4); ctx.fill(); }
      else { roundRect(c.x - 20, c.y - 8, 40, 12, 4); ctx.fill(); }
      ctx.fillStyle = "#2e1e1c";
      if (c.dir === "lado") { roundRect(rect.x + rect.w - 1, rect.y + 4, 8, rect.h - 8, 3); ctx.fill(); }
      else { roundRect(c.x - 14, c.y - 5, 28, 6, 3); ctx.fill(); }
      if (state === "off") continue;
      const warn = state === "warn";
      const cxj = rect.x + rect.w / 2, cyj = rect.y + rect.h / 2;
      drawGlow(cxj, cyj, Math.max(rect.w, rect.h) * 0.55, "rgba(255,120,50,.45)", warn ? 0.35 + Math.sin(t * 14) * 0.18 : 0.8);
      ctx.globalAlpha = warn ? 0.4 : 0.9;
      const len = c.dir === "lado" ? rect.w : rect.h;
      const steps = Math.max(2, Math.floor(len / 22));
      for (let i = 0; i < steps; i++) {
        const u = (i + 0.5) / steps;
        const flick = Math.sin(t * 13 + i * 1.7 + c.x) * 3;
        let fx, fy;
        if (c.dir === "lado") { fx = rect.x + rect.w - u * rect.w + flick * 0.4; fy = rect.y + rect.h / 2 + flick; }
        else { fx = c.x + flick; fy = c.y - u * rect.h; }
        const fr = (warn ? 5 : 11) * (1 - u * 0.35);
        ctx.fillStyle = "#d63c2a";
        ctx.beginPath(); ctx.arc(fx, fy, fr, 0, 7); ctx.fill();
        ctx.fillStyle = "#ff8a3d";
        ctx.beginPath(); ctx.arc(fx, fy, fr * 0.66, 0, 7); ctx.fill();
        ctx.fillStyle = "#ffd54d";
        ctx.beginPath(); ctx.arc(fx, fy, fr * 0.36, 0, 7); ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (warn) { // «!» de aviso por cima da boca
        ctx.fillStyle = "#ffd54d"; ctx.font = "bold 17px system-ui"; ctx.textAlign = "center";
        const wy = c.dir === "lado" ? rect.y - 10 : c.y - rect.h - 10;
        ctx.fillText("!", c.dir === "lado" ? rect.x + rect.w / 2 : c.x, wy + Math.sin(t * 10) * 2);
      }
    } });
    // correntes: zona translúcida com setas a correr na direção do empurrão
    seg(() => { for (const c of L.correntes) {
      if (!vis(c.x, c.w)) continue;
      ctx.fillStyle = "rgba(90,180,255,.16)";
      roundRect(c.x, c.y, c.w, c.h, 12); ctx.fill();
      ctx.strokeStyle = "rgba(140,210,255,.5)"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "rgba(220,245,255,.85)"; ctx.font = "bold 20px system-ui"; ctx.textAlign = "center";
      const dirS = c.forca >= 0 ? 1 : -1;
      const off = mod(t * 60 * dirS, 44);
      for (let x = c.x + 16 + (dirS > 0 ? off : 44 - off); x < c.x + c.w - 8; x += 44) {
        ctx.fillText(dirS > 0 ? "»" : "«", x, c.y + c.h / 2 + 7);
      }
    } });
    // zonas de nado: água profunda translúcida com superfície ondulante
    seg(() => { for (const z of L.nados) {
      if (!vis(z.x, z.w)) continue;
      const grd = ctx.createLinearGradient(0, z.y, 0, z.y + z.h);
      grd.addColorStop(0, "rgba(90,190,245,.55)"); grd.addColorStop(1, "rgba(25,100,180,.72)");
      ctx.fillStyle = grd;
      ctx.beginPath(); ctx.moveTo(z.x, z.y + 6);
      for (let x = z.x; x <= z.x + z.w; x += 20) ctx.lineTo(x, z.y + 6 + Math.sin(t * 2.4 + x * 0.07) * 3.4);
      ctx.lineTo(z.x + z.w, z.y + z.h); ctx.lineTo(z.x, z.y + z.h); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,.75)"; ctx.lineWidth = 2.4; ctx.lineCap = "round";
      ctx.beginPath();
      for (let x = z.x; x <= z.x + z.w; x += 20) { const y = z.y + 6 + Math.sin(t * 2.4 + x * 0.07) * 3.4; x === z.x ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
      ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,.5)"; // bolhas a subir
      for (let i = 0; i < Math.floor(z.w / 90); i++) {
        const bx = z.x + 30 + i * 90 + Math.sin(t * 1.8 + i * 7) * 8;
        const by = z.y + 20 + mod(rnd(i * 7 + z.x) * 90 + t * 16, Math.max(30, z.h - 30));
        ctx.beginPath(); ctx.arc(bx, by, 2.6, 0, 7); ctx.fill();
      }
    } });
    // cristais da Fase 5: contornos fantasma, interruptores, espelhos, alvos e luz
    seg(() => drawCrystalWorld(t, vis));
    seg(() => drawNatureWorld(t, vis)); // fantasmas das vinhas/estações e totens (Fase 6)
    seg(() => drawMoonWorld(t, vis)); // zonas de gravidade, marés e cristais lunares (Fase 7)
    seg(() => drawForgeWorld(t, vis)); // carris de íman (Fase 8)
    seg(() => drawVeilWorld(t, vis)); // portais, zonas-espelho, prismas e clone (Fase 9)
    seg(() => drawTimeWorld(t, vis)); // zonas de fluxo, ampulhetas e areias a regenerar (Fase 10)
    seg(() => drawChoirWorld(t, vis)); // fantasmas das notas, sinos, colunas de luz e pautas (Fase 11)
    // plataformas
    for (const s of solids()) { if (vis(s.x, s.w)) seg(() => drawPlat(s, th, t, L.tema)); }
    // rampas e loops (peças de pista do pacote velocidade)
    seg(() => { for (const r of L.rampas) { if (vis(Math.min(r.x1, r.x2) - 12, Math.abs(r.x2 - r.x1) + 24)) drawRamp(r, th); } });
    seg(() => { for (const lp of L.loops) { if (vis(lp.cx - lp.r - 24, lp.r * 2 + 48)) drawLoopTrack(lp, th, t); } });
    // molas (springs): base com espiral que comprime ao lançar
    seg(() => { for (const m of L.molas) {
      if (!vis(m.x - 20, 40)) continue;
      const comp = m.cd > 0.22 ? 0.45 : 1; // comprimida logo após o lançamento
      const topY = m.y - 16 * comp;
      ctx.fillStyle = "#37474f"; roundRect(m.x - 17, m.y - 4, 34, 5, 2); ctx.fill();
      ctx.strokeStyle = "#90a4ae"; ctx.lineWidth = 3; ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(m.x - 9, m.y - 4);
      ctx.lineTo(m.x + 9, m.y - 8 * comp); ctx.lineTo(m.x - 9, m.y - 12 * comp); ctx.lineTo(m.x + 9, topY + 3);
      ctx.stroke();
      ctx.fillStyle = "#e2543e"; roundRect(m.x - 16, topY - 4, 32, 7, 3); ctx.fill();
      ctx.fillStyle = "#ffd54d"; roundRect(m.x - 16, topY - 4, 32, 3, 2); ctx.fill();
    } });
    // pads de impulso com brilho e setas a correr
    seg(() => { for (const pad of L.pads) {
      if (!vis(pad.x, pad.w)) continue;
      drawGlow(pad.x + pad.w / 2, pad.y + 4, 46, "rgba(90,180,255,.45)", 0.7 + Math.sin(t * 6) * 0.2);
      ctx.fillStyle = "#2b7fd4"; roundRect(pad.x, pad.y, pad.w, 11, 5); ctx.fill();
      ctx.fillStyle = "#7cc4ff"; roundRect(pad.x + 3, pad.y + 2, pad.w - 6, 4, 3); ctx.fill();
      ctx.fillStyle = "#fff"; ctx.font = "bold 12px system-ui";
      const off = mod(t * 46, 22);
      for (let x = pad.x + 6 + off; x < pad.x + pad.w - 8; x += 22) ctx.fillText("»", x, pad.y + 10);
    } });
    // espinhos metálicos
    for (const s of L.espinhos) {
      if (!vis(s.x, s.w)) continue;
      seg(() => {
        ctx.fillStyle = "#90a4ae"; ctx.fillRect(s.x, s.y + 12, s.w, 4);
        for (let x = s.x; x < s.x + s.w; x += 14) {
          const grd = ctx.createLinearGradient(x, s.y, x + 14, s.y + 14);
          grd.addColorStop(0, "#eceff1"); grd.addColorStop(1, "#90a4ae");
          ctx.fillStyle = grd;
          ctx.beginPath(); ctx.moveTo(x, s.y + 14); ctx.lineTo(x + 7, s.y); ctx.lineTo(x + 14, s.y + 14); ctx.fill();
        }
      });
    }
    // checkpoints: bandeirinha que acende com brilho
    for (const c of L.checkpoints) {
      if (!vis(c.x - 6, 44)) continue;
      seg(() => {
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
      });
    }
    // bandeira final a ondular (na arena, só aparece quando o golem cai)
    seg(() => {
    const b = L.bandeira;
    if ((!L.boss || (G.boss && G.boss.dead)) && (!L.boss2 || (G.serpent && G.serpent.dead)) && (!L.boss3 || (G.phoenix && G.phoenix.dead)) && (!L.boss4 || (G.eagle && G.eagle.dead)) && (!L.boss5 || (G.guardian && G.guardian.dead)) && (!L.boss6 || (G.tree && G.tree.dead)) && (!L.boss7 || (G.leviathan && G.leviathan.dead)) && (!L.boss8 || (G.colossus && G.colossus.dead)) && (!L.boss9 || (G.reflexo && G.reflexo.dead)) && (!L.boss10 || (G.esfinge && G.esfinge.dead)) && (!L.boss11 || (G.serafim && G.serafim.dead))) {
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
    }
    });
    // anéis com giro, halo dourado, clarão especular a viajar e faísca ocasional
    seg(() => { for (const r of L.aneis) {
      if (r.got || !vis(r.x - 20, 40)) continue;
      const bob = Math.sin(t * 3 + r.x * 0.05) * 3;
      const spin = Math.abs(Math.cos(t * 3.4 + r.x * 0.09));
      const rx = 3.4 + spin * 6.4;
      const cy = r.y + bob;
      drawGlow(r.x, cy, 24 + spin * 9, r.mirror ? "rgba(216,232,255,.55)" : "rgba(255,205,60,.55)", 0.45 + spin * 0.3); // halo (sprite em cache, sem shadowBlur)
      ctx.strokeStyle = r.mirror ? "#8fa3c4" : "#c98a00"; ctx.lineWidth = 5.4;
      ctx.beginPath(); ctx.ellipse(r.x, cy, rx, 12, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = r.mirror ? "#e8eefc" : "#ffd54d"; ctx.lineWidth = 3.4;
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
    } });
    // corações a pulsar
    seg(() => { for (const c of L.coracoes) {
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
    } });
    // pacotes de cartas a flutuar com brilho e ícone da carta
    seg(() => { for (const pk of L.pacotes) {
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
    } });
    seg(() => drawMedusas(t, vis)); // medusas lunares (Fase 7)
    // inimigos com cara, pés e animação de pisado
    seg(() => { for (const e of L.inimigos) {
      if (!vis(e.x - 6, e.w + 12)) continue;
      if (e.dead && !(e.dying > 0)) continue;
      if (e.tipo === "peixe") { // peixe saltador (submerso: só a barbatana)
        const dyingF = e.dying > 0;
        if (e.submerged && !dyingF) {
          ctx.fillStyle = "rgba(46,139,87,.9)";
          ctx.beginPath(); ctx.moveTo(e.x + 12, e.y + 8); ctx.lineTo(e.x + 18, e.y - 3 + Math.sin(t * 5 + e.x) * 1.6); ctx.lineTo(e.x + 24, e.y + 8); ctx.closePath(); ctx.fill();
          ctx.strokeStyle = "rgba(255,255,255,.55)"; ctx.lineWidth = 1.6;
          ctx.beginPath(); ctx.ellipse(e.x + 18, e.y + 9, 13 + Math.sin(t * 3 + e.x) * 2.4, 3.4, 0, 0, 7); ctx.stroke();
          continue;
        }
        const fy = dyingF ? e.y - SERP.FISH_LEAP_H * 0.4 : e.py;
        const fx = e.x + e.w / 2, fcy = fy + e.h / 2;
        const airU = dyingF ? 0.5 : Math.min(1, Math.max(0, (e.t - SERP.FISH_SAFE) / (SERP.FISH_CYCLE - SERP.FISH_SAFE)));
        const tilt = (airU - 0.5) * 1.5;
        ctx.save();
        if (dyingF) ctx.globalAlpha = Math.min(1, e.dying * 2.4);
        ctx.translate(fx, fcy); ctx.rotate(tilt);
        ctx.fillStyle = "#ff9a3d";
        ctx.beginPath(); ctx.moveTo(-14, 0); ctx.lineTo(-22, -8); ctx.lineTo(-22, 8); ctx.closePath(); ctx.fill(); // cauda
        const fg = ctx.createRadialGradient(-4, -5, 3, 0, 0, 20);
        fg.addColorStop(0, "#ffc46b"); fg.addColorStop(1, "#f06423");
        ctx.fillStyle = fg;
        ctx.beginPath(); ctx.ellipse(0, 0, 17, 10.5, 0, 0, 7); ctx.fill(); // corpo
        ctx.fillStyle = "#2e8b57";
        ctx.beginPath(); ctx.moveTo(-4, -9); ctx.lineTo(2, -16); ctx.lineTo(8, -9); ctx.closePath(); ctx.fill(); // barbatana
        ctx.fillStyle = "rgba(255,255,255,.5)";
        ctx.beginPath(); ctx.ellipse(3, 4, 10, 4.6, 0, 0, 7); ctx.fill(); // barriga
        if (dyingF) {
          ctx.strokeStyle = "#4a2408"; ctx.lineWidth = 2; ctx.lineCap = "round";
          ctx.beginPath(); ctx.moveTo(8, -4); ctx.lineTo(14, 2); ctx.moveTo(14, -4); ctx.lineTo(8, 2); ctx.stroke();
        } else {
          ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(11, -2, 4, 0, 7); ctx.fill();
          ctx.fillStyle = "#2b1b4d"; ctx.beginPath(); ctx.arc(12, -2, 2, 0, 7); ctx.fill();
          ctx.strokeStyle = "#4a2408"; ctx.lineWidth = 1.8; ctx.lineCap = "round";
          ctx.beginPath(); ctx.arc(15, 3, 3, 0.2 * Math.PI, 0.8 * Math.PI); ctx.stroke(); // boquinha
        }
        ctx.restore();
        continue;
      }
      if (e.tipo === "semente") { // semente saltadora: bolinha verde com rebento
        const dyingS = e.dying > 0;
        const sx2 = e.x + e.w / 2, sy2 = (dyingS ? e.y : e.py) + e.h / 2;
        ctx.save();
        if (dyingS) ctx.globalAlpha = Math.min(1, e.dying * 2.4);
        const sq = e.state === "pausa" && !dyingS ? 1 + Math.sin(t * 9 + e.x) * 0.08 : 1;
        ctx.translate(sx2, sy2); ctx.scale(2 - sq, sq);
        const sg = ctx.createRadialGradient(-4, -5, 3, 0, 0, 17);
        sg.addColorStop(0, dyingS ? "#d8f7b8" : "#a8e063"); sg.addColorStop(1, "#3f8f38");
        ctx.fillStyle = sg;
        ctx.beginPath(); ctx.ellipse(0, 1, 13.5, 12.5, 0, 0, 7); ctx.fill();
        ctx.strokeStyle = "#2f7d3c"; ctx.lineWidth = 2.2; ctx.lineCap = "round"; // rebento
        ctx.beginPath(); ctx.moveTo(0, -11); ctx.quadraticCurveTo(2, -16, 5, -18); ctx.stroke();
        ctx.fillStyle = "#57b34c";
        ctx.beginPath(); ctx.ellipse(7, -18, 5.4, 3, 0.5, 0, 7); ctx.fill();
        ctx.beginPath(); ctx.ellipse(-4, -16, 4.6, 2.6, -0.5, 0, 7); ctx.fill();
        if (dyingS) {
          ctx.strokeStyle = "#1d4023"; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(-8, -4); ctx.lineTo(-3, 1); ctx.moveTo(-3, -4); ctx.lineTo(-8, 1); ctx.moveTo(3, -4); ctx.lineTo(8, 1); ctx.moveTo(8, -4); ctx.lineTo(3, 1); ctx.stroke();
        } else {
          ctx.fillStyle = "#fff";
          ctx.beginPath(); ctx.arc(-5, -2, 3.6, 0, 7); ctx.arc(5, -2, 3.6, 0, 7); ctx.fill();
          ctx.fillStyle = "#1d4023";
          ctx.beginPath(); ctx.arc(-5 + e.dir, -2, 1.8, 0, 7); ctx.arc(5 + e.dir, -2, 1.8, 0, 7); ctx.fill();
          ctx.strokeStyle = "#1d4023"; ctx.lineWidth = 1.8;
          ctx.beginPath(); ctx.arc(0, 3, 3.4, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
        }
        ctx.restore();
        continue;
      }
      if (e.tipo === "sentinela") { // Sentinela do Véu: olho-máscara flutuante com estilhaço
        const dyingV = e.dying > 0;
        const cxv = e.x + e.w / 2 + Math.sin(t * 1.3 + e.x) * 4, cyv = (dyingV ? e.y : e.py) + e.h / 2;
        ctx.save();
        if (dyingV) ctx.globalAlpha = Math.min(1, e.dying * 2.4);
        drawGlow(cxv, cyv, 40, e.vuln ? "rgba(232,238,252,.6)" : "rgba(150,130,220,.4)", 0.8);
        // estilhaço de espelho por trás
        ctx.fillStyle = "#8fa3c4";
        ctx.beginPath(); ctx.moveTo(cxv, cyv - 26); ctx.lineTo(cxv + 15, cyv + 8); ctx.lineTo(cxv - 15, cyv + 8); ctx.closePath(); ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,.5)";
        ctx.beginPath(); ctx.moveTo(cxv, cyv - 26); ctx.lineTo(cxv + 15, cyv + 8); ctx.lineTo(cxv + 2, cyv + 8); ctx.closePath(); ctx.fill();
        // corpo-olho
        const vg = ctx.createRadialGradient(cxv - 4, cyv - 5, 3, cxv, cyv, 19);
        vg.addColorStop(0, dyingV ? "#ffffff" : "#d8e4f7"); vg.addColorStop(1, "#5a6f9e");
        ctx.fillStyle = vg;
        ctx.beginPath(); ctx.ellipse(cxv, cyv, 16.5, 14, 0, 0, 7); ctx.fill();
        if (dyingV) {
          ctx.strokeStyle = "#26345c"; ctx.lineWidth = 2.2; ctx.lineCap = "round";
          ctx.beginPath(); ctx.moveTo(cxv - 5, cyv - 4); ctx.lineTo(cxv + 5, cyv + 4); ctx.moveTo(cxv + 5, cyv - 4); ctx.lineTo(cxv - 5, cyv + 4); ctx.stroke();
        } else {
          // íris: olha para o clone quando distraída, para a Faísca quando não
          const look = e.vuln || e.teleT > 0 ? -1 : 1;
          ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(cxv, cyv - 1, 8.6, 0, 7); ctx.fill();
          ctx.fillStyle = e.vuln ? "#f2c94c" : "#7a4fd0";
          ctx.beginPath(); ctx.arc(cxv + look * 3.4, cyv - 1, 4.8, 0, 7); ctx.fill();
          ctx.fillStyle = "#141033"; ctx.beginPath(); ctx.arc(cxv + look * 3.4, cyv - 1, 2.2, 0, 7); ctx.fill();
          ctx.strokeStyle = "#26345c"; ctx.lineWidth = 2.2; ctx.lineCap = "round"; // sobrancelha
          ctx.beginPath(); ctx.moveTo(cxv - 9, cyv - 12); ctx.lineTo(cxv - 2, cyv - 9.4); ctx.moveTo(cxv + 2, cyv - 9.4); ctx.lineTo(cxv + 9, cyv - 12); ctx.stroke();
        }
        if (!dyingV && !e.vuln) { // escudo do véu (anel) — pisada ricocheteia
          ctx.strokeStyle = "rgba(207,216,232,.85)"; ctx.lineWidth = 2.6;
          ctx.beginPath(); ctx.arc(cxv, cyv, 22 + Math.sin(t * 4 + e.x) * 1.6, 0, 7); ctx.stroke();
        }
        if (!dyingV && e.teleT > 0 && !e.vuln) { // telegrafia da distração: anel a encher
          ctx.strokeStyle = "#f2c94c"; ctx.lineWidth = 3; ctx.lineCap = "round";
          ctx.beginPath(); ctx.arc(cxv, cyv, 26, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, e.teleT / VEIL.SENTINEL_TELE)); ctx.stroke();
        }
        if (!dyingV && e.vuln) { // distraída: «pisa agora»
          ctx.fillStyle = "#f2c94c"; ctx.font = "bold 20px system-ui"; ctx.textAlign = "center";
          ctx.fillText("▼", cxv, cyv - 34 + Math.abs(Math.sin(t * 5)) * 5);
        }
        ctx.restore();
        continue;
      }
      if (e.tipo === "querubim") { // querubim mensageiro: anjinho com asas e halo; brilha antes de trocar de altura
        const dyingQ = e.dying > 0;
        const cxQ = e.x + e.w / 2, cyQ = (dyingQ ? e.y : e.py) + e.h / 2;
        const teleQ = (e.coroN || 1) > 1 ? querTeleAt(G.time) : 0;
        ctx.save();
        if (dyingQ) ctx.globalAlpha = Math.min(1, e.dying * 2.4);
        if (teleQ > 0 && !dyingQ) drawGlow(cxQ, cyQ, 30 + teleQ * 10, "rgba(255,240,190,.55)", 0.5 + teleQ * 0.4);
        ctx.translate(cxQ, cyQ);
        const flap = Math.sin(t * 9 + (e.phase || 0)) * 0.35;
        ctx.fillStyle = "rgba(255,255,255,.92)"; // asas
        for (const sgn of [-1, 1]) {
          ctx.save(); ctx.rotate(sgn * (0.5 + flap * 0.4));
          ctx.beginPath();
          ctx.moveTo(sgn * 6, -2);
          ctx.quadraticCurveTo(sgn * 20, -12, sgn * 24, -3);
          ctx.quadraticCurveTo(sgn * 16, 3, sgn * 6, 3);
          ctx.closePath(); ctx.fill();
          ctx.restore();
        }
        const qg = ctx.createRadialGradient(-3, -6, 2, 0, 0, 16);
        qg.addColorStop(0, "#fffbe8"); qg.addColorStop(1, "#f2d8a8");
        ctx.fillStyle = qg; // corpinho
        ctx.beginPath(); ctx.ellipse(0, 3, 9.5, 8.5, 0, 0, 7); ctx.fill();
        ctx.fillStyle = "#ffe9d6"; // cabeça
        ctx.beginPath(); ctx.arc(e.dir * 2, -6, 7, 0, 7); ctx.fill();
        ctx.strokeStyle = "#f2c94c"; ctx.lineWidth = 2; // halo
        ctx.beginPath(); ctx.ellipse(e.dir * 2, -14.5, 5.4, 2, 0, 0, 7); ctx.stroke();
        if (dyingQ) {
          ctx.strokeStyle = "#5a3a12"; ctx.lineWidth = 1.6;
          ctx.beginPath(); ctx.moveTo(e.dir * 2 - 4, -8); ctx.lineTo(e.dir * 2 - 1, -5); ctx.moveTo(e.dir * 2 - 1, -8); ctx.lineTo(e.dir * 2 - 4, -5); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(e.dir * 2 + 3, -8); ctx.lineTo(e.dir * 2 + 6, -5); ctx.moveTo(e.dir * 2 + 6, -8); ctx.lineTo(e.dir * 2 + 3, -5); ctx.stroke();
        } else {
          ctx.fillStyle = "#2b1b08";
          ctx.beginPath(); ctx.arc(e.dir * 2 - 2.6, -6.4, 1.25, 0, 7); ctx.arc(e.dir * 2 + 3.4, -6.4, 1.25, 0, 7); ctx.fill();
          ctx.fillStyle = "rgba(255,170,170,.75)"; // bochechas
          ctx.beginPath(); ctx.arc(e.dir * 2 - 4.6, -3.6, 1.9, 0, 7); ctx.arc(e.dir * 2 + 5.4, -3.6, 1.9, 0, 7); ctx.fill();
        }
        ctx.restore();
        if (teleQ > 0 && !dyingQ) { // seta da troca de altura (telegrafia)
          const slots = querSlots(e.coroN || 1);
          const cur = slots[((e.coroIdx || 0) + querShiftIndex(G.time)) % slots.length];
          const nxt = slots[((e.coroIdx || 0) + querShiftIndex(G.time) + 1) % slots.length];
          if (nxt !== cur) {
            ctx.fillStyle = "#fff3c8"; ctx.font = "bold 15px system-ui"; ctx.textAlign = "center";
            ctx.fillText(nxt < cur ? "▲" : "▼", cxQ, cyQ - 24 + Math.sin(t * 10) * 2);
          }
        }
        continue;
      }
      if (e.tipo === "escaravelho") { // escaravelho do tempo: carapaça-domo dourada que rola; pisca antes de virar
        const dyingSc = e.dying > 0;
        const cxSc = e.x + e.w / 2, cySc = (dyingSc ? e.y : e.py) + e.h / 2;
        ctx.save();
        if (dyingSc) ctx.globalAlpha = Math.min(1, e.dying * 2.4);
        const tele = e.teleT > 0 && !dyingSc;
        if (tele) drawGlow(cxSc, cySc, 34, "rgba(255,220,120,.55)", 0.8);
        ctx.translate(cxSc, cySc + 4);
        ctx.rotate(tele ? Math.sin(t * 30 + e.x) * 0.06 : 0);
        ctx.strokeStyle = "#4a2c10"; ctx.lineWidth = 2.4; ctx.lineCap = "round"; // patas animadas
        for (let i = -1; i <= 1; i++) {
          const lx = i * 9;
          const lift = tele ? 0 : Math.sin(e.rollA * 3 + i * 2.1) * 2.4;
          ctx.beginPath(); ctx.moveTo(lx, 6); ctx.lineTo(lx - 3, 11 - lift); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(lx, 6); ctx.lineTo(lx + 4, 11 + lift); ctx.stroke();
        }
        const sg = ctx.createRadialGradient(-4, -8, 3, 0, 0, 20);
        sg.addColorStop(0, tele && Math.sin(t * 16) > 0 ? "#fff3c8" : "#f2d89a"); sg.addColorStop(1, "#b8862e");
        ctx.fillStyle = sg;
        ctx.beginPath(); ctx.ellipse(0, 0, 16, 11.5, 0, Math.PI, 0); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.ellipse(0, 0, 16, 4, 0, 0, Math.PI); ctx.fill();
        ctx.strokeStyle = "rgba(90,60,20,.7)"; ctx.lineWidth = 1.8; // linha dos élitros
        ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(0, 3); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-9, -8); ctx.quadraticCurveTo(-11, -2, -9, 3); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(9, -8); ctx.quadraticCurveTo(11, -2, 9, 3); ctx.stroke();
        ctx.fillStyle = "#6e4a1e"; // cabeça + chifre na direção do movimento
        ctx.beginPath(); ctx.arc(e.dir * 15, 2, 5.4, 0, 7); ctx.fill();
        ctx.strokeStyle = "#4a2c10"; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(e.dir * 18, -1); ctx.quadraticCurveTo(e.dir * 23, -5, e.dir * 21, -9); ctx.stroke();
        if (dyingSc) {
          ctx.strokeStyle = "#3a2408"; ctx.lineWidth = 1.8;
          ctx.beginPath(); ctx.moveTo(e.dir * 13, 0); ctx.lineTo(e.dir * 17, 4); ctx.moveTo(e.dir * 17, 0); ctx.lineTo(e.dir * 13, 4); ctx.stroke();
        } else {
          ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(e.dir * 16, 1, 2.8, 0, 7); ctx.fill();
          ctx.fillStyle = "#2b1b08"; ctx.beginPath(); ctx.arc(e.dir * 17, 1, 1.4, 0, 7); ctx.fill();
        }
        ctx.restore();
        if (tele) { // «!» da viragem
          ctx.fillStyle = "#ffd54d"; ctx.font = "bold 17px system-ui"; ctx.textAlign = "center";
          ctx.fillText("!", cxSc, cySc - 24 + Math.sin(t * 10) * 2);
        }
        continue;
      }
      if (e.tipo === "brasaviva") { // brasa viva: bolinha de fogo que salta em arco
        const dyingB = e.dying > 0;
        const bx = e.x + e.w / 2, by = (dyingB ? e.y : e.py) + e.h / 2;
        ctx.save();
        if (dyingB) ctx.globalAlpha = Math.min(1, e.dying * 2.4);
        drawGlow(bx, by, 30, "rgba(255,140,60,.5)", 0.75);
        const squash = e.state === "pausa" && !dyingB ? 1 + Math.sin(t * 10 + e.x) * 0.07 : 1;
        ctx.translate(bx, by); ctx.scale(2 - squash, squash);
        const bg2 = ctx.createRadialGradient(-4, -5, 3, 0, 0, 18);
        bg2.addColorStop(0, dyingB ? "#ffe9a8" : "#ffc46b"); bg2.addColorStop(1, "#e2543e");
        ctx.fillStyle = bg2;
        ctx.beginPath(); ctx.arc(0, 0, 14.5, 0, 7); ctx.fill();
        // chama no topo
        ctx.fillStyle = "#ff8a3d";
        ctx.beginPath(); ctx.moveTo(-6, -11); ctx.quadraticCurveTo(Math.sin(t * 12 + e.x) * 2.4, -22, 6, -11); ctx.quadraticCurveTo(0, -6, -6, -11); ctx.fill();
        ctx.fillStyle = "#ffd54d";
        ctx.beginPath(); ctx.moveTo(-3, -11); ctx.quadraticCurveTo(0, -17, 3, -11); ctx.fill();
        if (dyingB) {
          ctx.strokeStyle = "#4a2408"; ctx.lineWidth = 2; ctx.lineCap = "round";
          for (const ex of [-5.5, 5.5]) { ctx.beginPath(); ctx.moveTo(ex - 2.6, -2); ctx.lineTo(ex + 2.6, 3.4); ctx.moveTo(ex + 2.6, -2); ctx.lineTo(ex - 2.6, 3.4); ctx.stroke(); }
        } else {
          ctx.fillStyle = "#fff";
          ctx.beginPath(); ctx.arc(-5.5, 0, 3.8, 0, 7); ctx.arc(5.5, 0, 3.8, 0, 7); ctx.fill();
          ctx.fillStyle = "#4a2408";
          ctx.beginPath(); ctx.arc(-5.5 + e.dir * 1.4, 0.4, 1.9, 0, 7); ctx.arc(5.5 + e.dir * 1.4, 0.4, 1.9, 0, 7); ctx.fill();
          ctx.strokeStyle = "#4a2408"; ctx.lineWidth = 1.8; ctx.lineCap = "round";
          ctx.beginPath(); ctx.arc(0, 5.6, 3, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
        }
        ctx.restore();
        continue;
      }
      if (e.tipo === "eco" || e.tipo === "ecoFrag") { // eco de cristal: estilhaço flutuante
        const dyingE = e.dying > 0;
        const ex2 = e.x + e.w / 2, ey2 = (dyingE ? e.y : e.py) + e.h / 2;
        ctx.save();
        if (dyingE) ctx.globalAlpha = Math.min(1, e.dying * 3);
        else if (e.spawnT > 0) ctx.globalAlpha = 1 - e.spawnT / LIGHT.ECHO_SPAWN_TELEGRAPH * 0.7;
        else if (e.tipo === "ecoFrag") ctx.globalAlpha = Math.min(1, e.ttl);
        drawGlow(ex2, ey2, e.tipo === "eco" ? 34 : 22, "rgba(160,130,255,.45)", 0.7);
        ctx.translate(ex2, ey2); ctx.rotate(Math.sin(t * 1.8 + e.x * 0.05) * 0.22);
        const R = e.tipo === "eco" ? 15 : 10;
        const eg2 = ctx.createLinearGradient(0, -R, 0, R);
        eg2.addColorStop(0, "#e6d9ff"); eg2.addColorStop(1, "#7e57c2");
        ctx.fillStyle = eg2;
        ctx.beginPath(); ctx.moveTo(0, -R); ctx.lineTo(R * 0.72, 0); ctx.lineTo(0, R); ctx.lineTo(-R * 0.72, 0); ctx.closePath(); ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,.65)";
        ctx.beginPath(); ctx.moveTo(0, -R); ctx.lineTo(R * 0.72, 0); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill();
        if (e.tipo === "eco" && !dyingE) { // olhinho no núcleo
          ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(e.dir * 2, -1, 3.6, 0, 7); ctx.fill();
          ctx.fillStyle = "#2b1b4d"; ctx.beginPath(); ctx.arc(e.dir * 2.8, -0.6, 1.8, 0, 7); ctx.fill();
        }
        ctx.restore();
        continue;
      }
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
    } });
    // chefe final (atrás do jogador, para se ver a pisada)
    seg(() => drawBoss(t));
    seg(() => drawSerpent(t));
    seg(() => drawPhoenix(t));
    seg(() => drawEagle(t));
    seg(() => drawGuardian(t));
    seg(() => drawTree(t));
    seg(() => drawLeviathan(t));
    seg(() => drawColossus(t));
    seg(() => drawReflexo(t));
    seg(() => drawEsfinge(t));
    seg(() => drawSerafim(t));
    seg(() => drawBeams(t)); // feixes por cima do chefe, atrás do jogador
    // fantasmas do dash (atrás do jogador)
    seg(() => {
      for (const pt of G.particles) {
        if (!pt.ghost) continue;
        ctx.globalAlpha = Math.max(0, pt.ttl * 1.8);
        ctx.fillStyle = pt.cor;
        ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
    });
    seg(() => { // Lume ativo: halo de luz intensa à volta da Faísca
      if (G.lumeT > 0 && G.player) {
        const p = G.player;
        drawGlow(p.x + p.w / 2, p.y + p.h / 2, 130, "rgba(201,184,255,.5)", 0.85);
        ctx.strokeStyle = "rgba(230,217,255,.7)"; ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.arc(p.x + p.w / 2, p.y + p.h / 2, 44 + Math.sin(t * 5) * 4, 0, 7); ctx.stroke();
      }
    });
    // o jogador desenha-se sempre: se o desenho detalhado falhar, cai para
    // uma Faísca simples mas visível (nunca desaparece do ecrã)
    try { drawPlayer(t); } catch (e) {
      try {
        ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.globalAlpha = 1;
        ctx.translate(-Math.round(G.cam.x) + shX, shY);
        const p = G.player;
        if (p) {
          ctx.fillStyle = "#f57c00";
          ctx.beginPath(); ctx.arc(p.x + p.w / 2, p.y + p.h / 2, p.w * 0.52, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = "#fff";
          ctx.beginPath(); ctx.arc(p.x + p.w / 2 - 5, p.y + p.h / 2 - 3, 3.4, 0, 7); ctx.arc(p.x + p.w / 2 + 5, p.y + p.h / 2 - 3, 3.4, 0, 7); ctx.fill();
        }
      } catch (_) {}
    }
    seg(() => drawBossProjectiles(t)); // brasas e ondas por cima, bem visíveis
    seg(() => drawSerpentJets(t));
    seg(() => drawLeviathanJets(t));
    seg(() => drawColossusSparks(t));
    seg(() => drawPhoenixEmbers(t));
    seg(() => drawEagleFeathers(t));
    seg(() => drawEsfingeWave(t)); // cristas da onda de areia por cima, bem visíveis
    seg(() => drawSerafimNotes(t)); // notas da rajada e ondas do coro por cima, bem visíveis
    // chuva da carta Chuva: riscos a cair na zona à volta do jogador
    seg(() => {
      if (!(G.rainT > 0) || !G.player) return;
      const pcx = G.player.x + G.player.w / 2, zx = pcx - FIRE.RAIN_W / 2;
      ctx.strokeStyle = "rgba(160,210,255,.75)"; ctx.lineWidth = 2; ctx.lineCap = "round";
      ctx.beginPath();
      for (let i = 0; i < 42; i++) {
        const seed = i * 37.7;
        const x = zx + rnd(seed) * FIRE.RAIN_W;
        const y = mod(rnd(seed + 1) * 560 + t * 520, 560) - 20;
        ctx.moveTo(x, y); ctx.lineTo(x - 3, y + 13);
      }
      ctx.stroke();
      ctx.fillStyle = "rgba(190,230,255,.6)"; // salpicos
      for (let i = 0; i < 10; i++) {
        const seed = i * 53.3;
        const x = zx + rnd(seed) * FIRE.RAIN_W;
        const y = 470 + rnd(seed + 2) * 40;
        ctx.beginPath(); ctx.ellipse(x, y, 4 + Math.sin(t * 9 + seed) * 1.6, 1.6, 0, 0, 7); ctx.fill();
      }
    });
    // partículas (pontos, faíscas e estrelas)
    seg(() => {
      for (const pt of G.particles) {
        if (pt.ghost) continue;
        ctx.fillStyle = pt.cor;
        ctx.globalAlpha = Math.max(0, Math.min(1, pt.ttl * 2.2));
        if (pt.kind === "spark") { ctx.beginPath(); ctx.arc(pt.x, pt.y, 2.4, 0, 7); ctx.fill(); }
        else if (pt.kind === "star") { starGlyph(pt.x, pt.y, 5, pt.ttl * 9); ctx.fill(); }
        else { ctx.beginPath(); ctx.arc(pt.x, pt.y, 3.2, 0, 7); ctx.fill(); }
      }
      ctx.globalAlpha = 1;
    });
    try { ctx.restore(); } catch (_) {}
    seg(() => drawDarkness(t)); // escuridão por cima do mundo, por baixo da barra/vinheta
    drawBossBar(); // barra de vida do chefe (espaço de ecrã)
    ctx.drawImage(vignette(), 0, 0); // vinheta + luz suave por cima de tudo
  }

  // ---------- desenho da Fase 5: cristais, feixes, escuridão e Guardião ----------
  function crystalShard(x, yBase, h, w, corTop, corBot) {
    const grd = ctx.createLinearGradient(x, yBase - h, x, yBase);
    grd.addColorStop(0, corTop); grd.addColorStop(1, corBot);
    ctx.fillStyle = grd;
    ctx.beginPath(); ctx.moveTo(x - w, yBase); ctx.lineTo(x, yBase - h); ctx.lineTo(x + w, yBase); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,.55)";
    ctx.beginPath(); ctx.moveTo(x, yBase - h); ctx.lineTo(x + w * 0.45, yBase - h * 0.3); ctx.lineTo(x, yBase - h * 0.45); ctx.closePath(); ctx.fill();
  }
  function drawMoonWorld(t, vis) { // Fase 7: zonas de gravidade, marés e cristais
    const L = G.level, p = G.player;
    if (!L || !L.moon) return;
    // zonas de gravidade: faixa com brilho lunar e setas da direção da queda
    for (const z of L._gravZones || []) {
      if (!vis(z.x, z.w)) continue;
      const sign = zoneSign(L, z);
      const pendingHere = p && p._gravPending && gravZoneAt(L, p) === z;
      const flash = pendingHere && Math.floor(G.time / MOON.GRAV_TELEGRAPH) % 2 === 0;
      ctx.fillStyle = sign < 0 ? "rgba(96,110,230,.13)" : "rgba(120,200,255,.08)";
      roundRect(z.x, z.y, z.w, z.h, 10); ctx.fill();
      ctx.strokeStyle = flash ? "rgba(255,210,90,.95)" : sign < 0 ? "rgba(150,160,255,.55)" : "rgba(140,210,255,.45)";
      ctx.lineWidth = flash ? 3 : 2; ctx.stroke();
      // setas a indicar para onde se cai (para cima dentro da zona invertida)
      ctx.fillStyle = sign < 0 ? "rgba(190,200,255,.75)" : "rgba(170,225,255,.6)";
      ctx.font = "bold 17px system-ui"; ctx.textAlign = "center";
      const drift = mod(G.time * 26, 54);
      for (let ax = z.x + 26; ax < z.x + z.w - 10; ax += 54) {
        for (let ay = z.y + 30; ay < z.y + z.h - 12; ay += 54) {
          const yy = sign < 0 ? ay + 54 - drift : ay + drift;
          ctx.fillText(sign < 0 ? "▲" : "▼", ax, yy);
        }
      }
    }
    // marés: corpo de água translúcido, superfície animada e brilho lunar
    for (const td of L._tides || []) {
      if (!vis(td.x, td.w)) continue;
      const surf = tideSurfaceAt(td, G.time);
      if (!Number.isFinite(surf) || td.baseY - surf <= 0) continue;
      const st = tideStateAt(td, G.time);
      const grd = ctx.createLinearGradient(0, surf, 0, td.baseY);
      grd.addColorStop(0, "rgba(110,180,245,.5)"); grd.addColorStop(1, "rgba(30,90,190,.68)");
      ctx.fillStyle = grd;
      ctx.beginPath(); ctx.moveTo(td.x, surf + 5);
      for (let x = td.x; x <= td.x + td.w; x += 20) ctx.lineTo(x, surf + 5 + Math.sin(t * 2.4 + x * 0.07) * 3);
      ctx.lineTo(td.x + td.w, td.baseY); ctx.lineTo(td.x, td.baseY); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "rgba(230,245,255,.85)"; ctx.lineWidth = 2.4; ctx.lineCap = "round";
      ctx.beginPath();
      for (let x = td.x; x <= td.x + td.w; x += 20) { const y = surf + 5 + Math.sin(t * 2.4 + x * 0.07) * 3; x === td.x ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
      ctx.stroke();
      drawGlow(td.x + td.w / 2, surf + 4, td.w * 0.4, "rgba(190,215,255,.4)", 0.55 + Math.sin(t * 1.8 + td.x) * 0.12); // brilho lunar
      ctx.fillStyle = "rgba(255,255,255,.45)"; // bolhas a subir
      for (let i = 0; i < Math.floor(td.w / 90); i++) {
        const bx = td.x + 30 + i * 90 + Math.sin(t * 1.8 + i * 7) * 8;
        const by = surf + 18 + mod(rnd(i * 7 + td.x) * 90 + t * 16, Math.max(24, td.baseY - surf - 24));
        ctx.beginPath(); ctx.arc(bx, by, 2.6, 0, 7); ctx.fill();
      }
      // corrente da subida/descida: setas a correr na direção do empurrão
      const cur = tideCurrentAt(td, G.time);
      if (cur !== 0) {
        ctx.fillStyle = "rgba(220,245,255,.85)"; ctx.font = "bold 19px system-ui"; ctx.textAlign = "center";
        const dirS = cur > 0 ? 1 : -1, off = mod(t * 60 * dirS, 44);
        for (let x = td.x + 16 + (dirS > 0 ? off : 44 - off); x < td.x + td.w - 8; x += 44) ctx.fillText(dirS > 0 ? "»" : "«", x, surf + 34);
      }
      // telegrafia da fase: ▲ a subir · ▼ a descer junto às bordas
      ctx.fillStyle = "rgba(230,245,255,.8)"; ctx.font = "bold 15px system-ui"; ctx.textAlign = "center";
      if (st === "rise") ctx.fillText("▲", td.x + 16, surf - 10 + Math.sin(t * 4) * 2);
      else if (st === "fall") ctx.fillText("▼", td.x + 16, surf - 10 + Math.sin(t * 4) * 2);
    }
    // cristais de gravidade: azul = gravidade normal, violeta = invertida
    for (const sw of L._gravSwitches || []) {
      if (!vis(sw.x - 34, 68)) continue;
      const zone = (L._gravZones || []).find((z) => (sw.zoneId != null && z.id === sw.zoneId) || (sw.group != null && z.group === sw.group));
      const sign = zone ? zoneSign(L, zone) : sw.on ? 1 : -1;
      const pendingHere = p && p._gravPending && zone && gravZoneAt(L, p) === zone;
      const flashing = (sw.flashT > 0) || (pendingHere && Math.floor(G.time / MOON.GRAV_TELEGRAPH) % 2 === 0);
      const bob = Math.sin(t * 2.6 + sw.x) * 2;
      drawGlow(sw.x, sw.y + bob, flashing ? 58 : 42, sign > 0 ? "rgba(120,210,255,.5)" : "rgba(160,130,255,.5)", flashing ? 0.95 : 0.7);
      ctx.save(); ctx.translate(sw.x, sw.y + bob); ctx.rotate(Math.sin(t * 1.4 + sw.x) * 0.12);
      ctx.fillStyle = sign > 0 ? "#7cc4ff" : "#a78bfa";
      ctx.beginPath(); ctx.moveTo(0, -20); ctx.lineTo(12, 0); ctx.lineTo(0, 20); ctx.lineTo(-12, 0); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.85)";
      ctx.beginPath(); ctx.moveTo(0, -20); ctx.lineTo(12, 0); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill();
      ctx.restore();
      ctx.fillStyle = "#fff"; ctx.font = "bold 14px system-ui"; ctx.textAlign = "center";
      ctx.fillText(sign > 0 ? "▼" : "▲", sw.x, sw.y + 36 + bob); // direção da queda atual
    }
  }
  function drawMedusas(t, vis) { // medusa lunar: sino translúcido e tentáculos
    const L = G.level;
    if (!L || !L.moon) return;
    for (const m of L._medusas || []) {
      if (m.dead && !(m.dying > 0)) continue;
      const box = medusaBoxAt(m, G.time);
      if (!vis(box.x - 20, box.w + 40)) continue;
      const cx = box.x + box.w / 2, top = box.y;
      ctx.save();
      if (m.dying > 0) ctx.globalAlpha = Math.min(1, m.dying * 2.4);
      drawGlow(cx, top + 12, 42, "rgba(168,200,255,.45)", 0.7);
      // tentáculos ondulantes
      ctx.strokeStyle = "rgba(150,190,255,.8)"; ctx.lineWidth = 2.6; ctx.lineCap = "round";
      for (let i = 0; i < 5; i++) {
        const tx = box.x + 5 + i * (box.w - 10) / 4;
        ctx.beginPath(); ctx.moveTo(tx, top + 16);
        ctx.quadraticCurveTo(tx + Math.sin(t * 5 + i * 1.7 + m.x) * 4, top + 26, tx + Math.sin(t * 4 + i * 2.3 + m.x) * 5, top + 36);
        ctx.stroke();
      }
      // sino lunar translúcido
      const grd = ctx.createRadialGradient(cx - 6, top + 4, 3, cx, top + 10, 26);
      grd.addColorStop(0, "rgba(240,248,255,.95)"); grd.addColorStop(0.55, "rgba(168,200,255,.75)"); grd.addColorStop(1, "rgba(110,140,230,.55)");
      ctx.fillStyle = grd;
      ctx.beginPath();
      ctx.moveTo(box.x - 3, top + 17);
      ctx.quadraticCurveTo(box.x - 3, top - 4, cx, top - 5);
      ctx.quadraticCurveTo(box.x + box.w + 3, top - 4, box.x + box.w + 3, top + 17);
      ctx.quadraticCurveTo(cx, top + 11, box.x - 3, top + 17);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.55)";
      ctx.beginPath(); ctx.ellipse(cx - 7, top + 4, 6, 3.4, -0.4, 0, 7); ctx.fill();
      // olhinhos
      ctx.fillStyle = "#2b3a6b";
      ctx.beginPath(); ctx.arc(cx - 5, top + 10, 2, 0, 7); ctx.arc(cx + 5, top + 10, 2, 0, 7); ctx.fill();
      ctx.restore();
    }
  }
  function drawCrystalWorld(t, vis) {
    const L = G.level;
    if (!L._groups) return;
    // contornos fantasma das plataformas/portas inativas (sempre legíveis)
    for (const s of L._crystals || []) {
      if (!s.gone || !vis(s.x, s.w)) continue;
      ctx.save();
      ctx.globalAlpha = 0.4 + Math.sin(t * 2.2 + s.x) * 0.1;
      ctx.strokeStyle = "#b39ddb"; ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      roundRect(s.x, s.y, s.w, s.h, 4); ctx.stroke();
      ctx.restore();
    }
    // cristais de luz fixos (guias luminosos nas zonas escuras)
    for (const c of L.cristaisLuz || []) {
      if (!vis(c.x - 30, 60)) continue;
      drawGlow(c.x, c.y, 64, "rgba(139,233,255,.5)", 0.8 + Math.sin(t * 2 + c.x) * 0.15);
      crystalShard(c.x, c.y + 16, 34, 11, "#e6fbff", "#4db8e8");
      crystalShard(c.x - 12, c.y + 16, 20, 7, "#c9b8ff", "#7e57c2");
    }
    // interruptores de cristal (aceso ciano / apagado violeta)
    for (const sw of L.interruptores || []) {
      if (!vis(sw.x - 30, 60)) continue;
      const on = L._groups[sw.group];
      drawGlow(sw.x, sw.y - 24, on ? 54 : 30, on ? "rgba(139,233,255,.55)" : "rgba(150,120,220,.3)", 0.75 + Math.sin(t * 2.6 + sw.x) * 0.15);
      crystalShard(sw.x, sw.y, 46, 13, on ? "#e6fbff" : "#b39ddb", on ? "#3a9bd4" : "#5e35b1");
      ctx.fillStyle = on ? "#8be9ff" : "rgba(230,217,255,.5)";
      ctx.beginPath(); ctx.arc(sw.x, sw.y - 26, 4.5 + Math.sin(t * 3 + sw.x) * 0.8, 0, 7); ctx.fill();
    }
    // espelhos de cristal
    for (const m of L.espelhos || []) {
      if (!vis(m.x - 30, 60)) continue;
      drawGlow(m.x, m.y, 40, "rgba(174,233,255,.4)", 0.7);
      ctx.save(); ctx.translate(m.x, m.y); ctx.rotate(m.ori === "/" ? -Math.PI / 4 : Math.PI / 4);
      ctx.fillStyle = "#aee9ff"; roundRect(-22, -5, 44, 10, 4); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.85)"; roundRect(-22, -5, 44, 3.4, 2); ctx.fill();
      ctx.fillStyle = "#5e35b1"; roundRect(-26, -8, 5, 16, 2); ctx.fill(); roundRect(21, -8, 5, 16, 2); ctx.fill();
      ctx.restore();
    }
    // cristais-alvo dos feixes
    for (const tg of L.alvos || []) {
      if (!vis(tg.x - 30, 60)) continue;
      drawGlow(tg.x, tg.y, tg.lit ? 66 : 34, tg.lit ? "rgba(139,233,255,.6)" : "rgba(150,120,220,.3)", 0.8);
      ctx.save(); ctx.translate(tg.x, tg.y); ctx.rotate(Math.sin(t * 1.6 + tg.x) * 0.15);
      ctx.fillStyle = tg.lit ? "#aee9ff" : "#8a6fc9";
      ctx.beginPath(); ctx.moveTo(0, -16); ctx.lineTo(11, 0); ctx.lineTo(0, 16); ctx.lineTo(-11, 0); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.8)";
      ctx.beginPath(); ctx.moveTo(0, -16); ctx.lineTo(11, 0); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    // emissores de feixes
    for (const b of L.feixes || []) {
      if (!vis(b.x - 30, 60)) continue;
      const st = beamStateAt(b, G.time);
      drawGlow(b.x, b.y, st === "on" ? 52 : st === "warn" ? 40 : 24, "rgba(201,184,255,.5)", st === "off" ? 0.4 : 0.85);
      ctx.fillStyle = "#452e7d"; roundRect(b.x - 11, b.y - 11, 22, 22, 5); ctx.fill();
      ctx.fillStyle = st === "on" ? "#ffffff" : st === "warn" ? "#c9b8ff" : "#7e6bb5";
      ctx.beginPath(); ctx.arc(b.x, b.y, 6 + (st === "warn" ? Math.sin(t * 14) * 1.6 : 0), 0, 7); ctx.fill();
    }
  }
  function drawBeamSegs(segs, state, t) {
    for (const s of segs) {
      if (state === "warn") { // aviso: linha tracejada a piscar
        ctx.save();
        ctx.globalAlpha = 0.45 + Math.sin(t * 16) * 0.25;
        ctx.strokeStyle = "#c9b8ff"; ctx.lineWidth = 3; ctx.setLineDash([10, 8]);
        ctx.beginPath(); ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); ctx.stroke();
        ctx.restore();
      } else if (state === "on") { // feixe aceso: halo + núcleo branco
        ctx.save();
        ctx.strokeStyle = "rgba(160,130,255,.45)"; ctx.lineWidth = LIGHT.BEAM_W + 10; ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); ctx.stroke();
        ctx.strokeStyle = "#aee9ff"; ctx.lineWidth = LIGHT.BEAM_W * 0.62;
        ctx.beginPath(); ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); ctx.stroke();
        ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 4.5;
        ctx.beginPath(); ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); ctx.stroke();
        ctx.restore();
      }
    }
  }
  function drawBeams(t) {
    const L = G.level;
    for (const b of L.feixes || []) {
      const st = beamStateAt(b, G.time);
      if (st !== "off") drawBeamSegs(beamSegments(L, b), st, t);
    }
    const gd = G.guardian;
    if (gd && !gd.dead && gd.state === "fechado" && gd.beamState !== "off") {
      drawBeamSegs(guardBeamSegments(gd.beamKind), gd.beamState, t);
    }
  }
  function drawDarkness(t) {
    const L = G.level, p = G.player;
    if (!L || !p || !(L.escuridoes || []).length) return;
    const camX = Math.round(G.cam.x);
    const zones = L.escuridoes.filter((z) => z.x + z.w > camX && z.x < camX + VW);
    if (!zones.length) return;
    const dc = cached("darkness", () => makeCanvas(VW, VH, () => {}));
    const g = dc.getContext("2d");
    g.clearRect(0, 0, VW, VH);
    g.globalCompositeOperation = "source-over";
    g.fillStyle = "rgba(4,3,16,.90)";
    for (const z of zones) g.fillRect(z.x - camX, z.y, z.w, z.h);
    g.globalCompositeOperation = "destination-out";
    const hole = (wx, wy, r) => {
      if (!(r > 0)) return;
      const sx = wx - camX;
      if (sx < -r || sx > VW + r) return;
      const grd = g.createRadialGradient(sx, wy, r * 0.35, sx, wy, r);
      grd.addColorStop(0, "rgba(0,0,0,1)"); grd.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = grd;
      g.beginPath(); g.arc(sx, wy, r, 0, 7); g.fill();
    };
    hole(p.x + p.w / 2, p.y + p.h / 2, lightRadius(G.lumeT) + Math.sin(t * 3) * 4);
    for (const c of L.cristaisLuz || []) hole(c.x, c.y, LIGHT.CRYSTAL_RADIUS);
    for (const r of L.aneis || []) if (!r.got) hole(r.x, r.y, 36);
    for (const sw of L.interruptores || []) hole(sw.x, sw.y - 24, L._groups && L._groups[sw.group] ? 95 : 42);
    for (const tg of L.alvos || []) if (tg.lit) hole(tg.x, tg.y, 110);
    const gd = G.guardian;
    if (gd) {
      for (const c of gd.crystals) if (c.litT > 0) hole(c.x, c.y, 150);
      if (gd.state === "aberto") hole(480, GUARD.CORE.y + 24, 180);
    }
    g.globalCompositeOperation = "source-over";
    ctx.drawImage(dc, 0, 0, VW, VH);
  }
  function drawNatureWorld(t, vis) { // fantasmas das vinhas/estações e totens (Fase 6)
    const L = G.level;
    if (!L || !L._vines) return;
    for (const v of L._vines) {
      if (!vis(v.x - 40, (v.fullW || v.w) + 80)) continue;
      if ((v.s01 || 0) < 0.98) { // contorno do destino crescido (ensina onde vai chegar)
        const gr = vineRectAt({ ...v, y: v.topY, w: v.fullW }, 1);
        ctx.strokeStyle = "rgba(126,217,87,.75)"; ctx.lineWidth = 2.4; ctx.setLineDash([7, 6]);
        roundRect(gr.x, gr.y, gr.w, 20, 8); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = "rgba(126,217,87,.85)"; ctx.font = "bold 13px system-ui"; ctx.textAlign = "center";
        ctx.fillText(v.mode === "out" ? "»" : "▲", gr.x + gr.w / 2, gr.y - 8 + Math.sin(t * 3 + v.x) * 2);
      }
      if (v.mode === "out" && (v.s01 || 0) < 0.98) { // toco da âncora sempre visível
        ctx.fillStyle = "#2f7d3c"; roundRect(v.x, v.y + 14, 10, 50, 4); ctx.fill();
      }
    }
    for (const s of L._estPlats || []) {
      if (!s.gone || !vis(s.x, s.w)) continue; // inativa: fantasma com o ícone da estação
      ctx.strokeStyle = SEASON_COLORS[s.season] || "#a8e063"; ctx.lineWidth = 2.4; ctx.setLineDash([7, 6]);
      roundRect(s.x, s.y, s.w, s.h, 8); ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 0.55 + 0.3 * Math.abs(Math.sin(t * 2.4 + s.x));
      drawSeasonIcon(s.season, s.x + s.w / 2, s.y - 16 + Math.sin(t * 2 + s.x) * 2, 1);
      ctx.globalAlpha = 1;
    }
    for (const tt of L.totens || []) {
      if (!vis(tt.x - 30, 60)) continue;
      const season = (L._seasons || {})[tt.group] || "primavera";
      const bob = Math.sin(t * 2.4 + tt.x) * 2;
      drawGlow(tt.x, tt.y - 30, 44, "rgba(200,240,190,.35)", 0.7 + Math.sin(t * 2.6 + tt.x) * 0.15);
      ctx.fillStyle = "#6b4a2b"; roundRect(tt.x - 7, tt.y - 46, 14, 46, 4); ctx.fill(); // poste talhado
      ctx.fillStyle = "#8a5a3b"; roundRect(tt.x - 13, tt.y - 8, 26, 8, 3); ctx.fill();
      ctx.fillStyle = "#57b34c"; // coroa de folhas
      for (let i = -1; i <= 1; i++) { ctx.beginPath(); ctx.ellipse(tt.x + i * 9, tt.y - 50 + bob * 0.4, 7.4, 4.4, i * 0.4, 0, 7); ctx.fill(); }
      drawSeasonIcon(season, tt.x, tt.y - 30 + bob * 0.5, 1.15); // estação atual bem legível
      ctx.fillStyle = "#fff"; ctx.font = "bold 13px system-ui"; ctx.textAlign = "center";
      ctx.fillText("↻", tt.x, tt.y - 64 + bob); // tocar cicla a estação
    }
  }
  function drawTree(t) {
    const tr = G.tree;
    if (!tr) return;
    const box = treeBodyBox();
    const cx = 480, core = TREE.CORE;
    const aberto = tr.state === "aberto", morto = tr.state === "morto";
    const seasonCol = SEASON_COLORS[tr.season] || "#a8e063";
    // fendas de aviso das raízes (telegrafia no chão)
    if (tr.atkState === "warn" && tr.atkKind === "roots") {
      for (const r of tr.roots) {
        ctx.strokeStyle = "#ff5a3d"; ctx.lineWidth = 3; ctx.lineCap = "round";
        const wob = Math.sin(t * 30 + r.x) * 2;
        ctx.beginPath();
        ctx.moveTo(r.x - 16 + wob, 460); ctx.lineTo(r.x - 5, 452); ctx.lineTo(r.x + 4 + wob, 460); ctx.lineTo(r.x + 15, 453);
        ctx.stroke();
        ctx.fillStyle = "#ff5a3d"; ctx.font = "bold 14px system-ui"; ctx.textAlign = "center";
        ctx.fillText("▲", r.x, 438 + Math.sin(t * 6) * 2);
      }
    }
    // aviso do pólen: copa a tremer do lado do jogador
    if (tr.atkState === "warn" && tr.atkKind === "pollen") {
      ctx.fillStyle = "#ffd54d"; ctx.font = "bold 16px system-ui"; ctx.textAlign = "center";
      ctx.fillText("!", cx + ((G.player && G.player.x + G.player.w / 2 < 480) ? -70 : 70), 300 + Math.sin(t * 8) * 3);
    }
    // botões laterais (floridos = acesos)
    for (const b of tr.buds) {
      const lit = b.litT > 0;
      drawGlow(b.x, b.y, lit ? 62 : 34, lit ? "rgba(255,143,199,.55)" : "rgba(140,200,140,.3)", lit ? 0.95 : 0.6);
      ctx.strokeStyle = "#2f7d3c"; ctx.lineWidth = 4; ctx.lineCap = "round"; // ramo até ao botão
      ctx.beginPath(); ctx.moveTo(b.x < 480 ? b.x + 40 : b.x - 40, b.y + 26); ctx.quadraticCurveTo(b.x, b.y + 14, b.x, b.y + 4); ctx.stroke();
      ctx.fillStyle = lit ? "#ff8fc7" : "#7a9a5a";
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI / 2 + i * (Math.PI * 2 / 5) + (lit ? Math.sin(t * 2 + i) * 0.08 : 0);
        ctx.beginPath(); ctx.ellipse(b.x + Math.cos(a) * 9, b.y + Math.sin(a) * 9, lit ? 8.4 : 6.4, 4.6, a, 0, 7); ctx.fill();
      }
      ctx.fillStyle = lit ? "#ffd54d" : "#5d7a45"; ctx.beginPath(); ctx.arc(b.x, b.y, 5.4, 0, 7); ctx.fill();
      if (lit) { // anel de tempo restante
        ctx.strokeStyle = "#ff8fc7"; ctx.lineWidth = 4; ctx.lineCap = "round";
        ctx.beginPath(); ctx.arc(b.x, b.y, 30, -Math.PI / 2, -Math.PI / 2 + (b.litT / TREE.BUD_TIME) * Math.PI * 2); ctx.stroke();
      } else if (!morto && tr.state === "fechado") { // ensino: tocar aqui (▼ / Florescer a alternar)
        const bob = Math.sin(t * 4 + b.x) * 3;
        ctx.fillStyle = "#fff"; ctx.font = "bold 20px system-ui"; ctx.textAlign = "center";
        if (Math.floor(t / 1.2) % 2 === 0) ctx.fillText("▼", b.x, b.y - 52 + bob);
        else drawCardGlyph("florescer", b.x, b.y - 58 + bob, 1.1, "#ff8fc7");
      }
    }
    // tronco e copa
    const flash = tr.flashT > 0;
    const shake = tr.atkState === "warn" ? Math.sin(t * 26) * 2 : Math.sin(t * 1.4) * 1.2;
    ctx.strokeStyle = flash ? "#c9a86a" : "#5d4128"; ctx.lineWidth = 7; ctx.lineCap = "round"; // raízes do tronco
    for (const sgn of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(cx + sgn * 18, 460); ctx.quadraticCurveTo(cx + sgn * 52, 448, cx + sgn * 84, 460); ctx.stroke();
    }
    const trunkGrd = ctx.createLinearGradient(cx - 50, 0, cx + 50, 0);
    trunkGrd.addColorStop(0, flash ? "#e8d8b8" : "#6b4a2b"); trunkGrd.addColorStop(0.5, flash ? "#fff7e0" : "#8a5a3b"); trunkGrd.addColorStop(1, flash ? "#e8d8b8" : "#5d4128");
    ctx.fillStyle = trunkGrd;
    ctx.beginPath();
    ctx.moveTo(cx - 46, 460); ctx.quadraticCurveTo(cx - 30 + shake, 340, box.x + 8, box.y + box.h);
    ctx.lineTo(box.x + box.w - 8, box.y + box.h); ctx.quadraticCurveTo(cx + 30 + shake, 340, cx + 46, 460);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "rgba(60,38,18,.5)"; ctx.lineWidth = 2.4; // anéis do tronco
    for (const yy of [380, 408, 436]) { ctx.beginPath(); ctx.moveTo(cx - 30, yy); ctx.quadraticCurveTo(cx, yy + 8, cx + 30, yy); ctx.stroke(); }
    // copa com a cor da estação
    drawGlow(cx, box.y + 30, aberto ? 150 : 96, aberto ? "rgba(255,180,220,.5)" : "rgba(160,220,160,.3)", aberto ? 0.95 : 0.6);
    const canopy = tr.season === "outono" ? "#e08a3d" : tr.season === "inverno" ? "#b8d8c8" : tr.season === "verao" ? "#57a03c" : "#66b84f";
    ctx.fillStyle = flash ? "#ffffff" : canopy;
    for (const [ox, oy, r] of [[-58, 26, 44], [58, 26, 44], [-30, 2, 48], [30, 2, 48], [0, -18, 52], [0, 30, 56]]) {
      ctx.beginPath(); ctx.arc(cx + ox + shake, box.y + oy, r, 0, 7); ctx.fill();
    }
    ctx.fillStyle = seasonCol; // frutos/flores da estação
    for (let i = 0; i < 9; i++) {
      const fx = cx - 66 + rnd(i * 13 + tr.cycle) * 132, fy = box.y - 8 + rnd(i * 7 + tr.cycle) * 56;
      ctx.beginPath(); ctx.arc(fx + shake, fy, 3.6, 0, 7); ctx.fill();
    }
    // coração florido (pisável quando aberto)
    if (aberto) {
      const pulse = 1 + Math.sin(t * 9) * 0.08;
      ctx.save(); ctx.translate(core.x + core.w / 2, core.y + core.h / 2); ctx.scale(pulse, pulse);
      ctx.fillStyle = "#ff8fc7";
      for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; ctx.beginPath(); ctx.ellipse(Math.cos(a) * 15, Math.sin(a) * 13, 12, 7, a, 0, 7); ctx.fill(); }
      ctx.fillStyle = "#ffd54d"; ctx.beginPath(); ctx.arc(0, 0, 10, 0, 7); ctx.fill();
      ctx.fillStyle = "#fff"; ctx.font = "bold 15px system-ui"; ctx.textAlign = "center";
      ctx.fillText("▼", 0, -30 + Math.sin(t * 6) * 2);
      ctx.restore();
      ctx.strokeStyle = "rgba(255,143,199,.9)"; ctx.lineWidth = 4; ctx.lineCap = "round"; // anel da janela
      ctx.beginPath(); ctx.arc(core.x + core.w / 2, core.y + core.h / 2, 34, -Math.PI / 2, -Math.PI / 2 + (tr.t / TREE.OPEN_TIME) * Math.PI * 2); ctx.stroke();
    } else if (!morto) { // botão fechado no centro da copa
      ctx.fillStyle = "#7a9a5a"; ctx.beginPath(); ctx.ellipse(cx + shake, core.y + 22, 13, 16, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = "#2f7d3c"; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(cx + shake, core.y + 8); ctx.quadraticCurveTo(cx + 6 + shake, core.y + 22, cx + shake, core.y + 36); ctx.stroke();
    }
    // raízes erguidas
    for (const r of tr.roots) {
      if (r.warn) continue;
      const up = Math.min(1, (TREE.ROOT_ON - r.t) * 6 + 0.4);
      ctx.fillStyle = "#5d4128";
      ctx.beginPath();
      ctx.moveTo(r.x - 15, 460); ctx.lineTo(r.x - 5, 460 - TREE.ROOT_H * up); ctx.lineTo(r.x + 2, 460 - TREE.ROOT_H * up * 0.7); ctx.lineTo(r.x + 8, 460 - TREE.ROOT_H * up); ctx.lineTo(r.x + 15, 460);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#57b34c"; ctx.beginPath(); ctx.ellipse(r.x - 5, 460 - TREE.ROOT_H * up, 5, 3, -0.4, 0, 7); ctx.fill();
    }
    // ondas de pólen
    for (const pf of tr.puffs) {
      drawGlow(pf.x, pf.y + TREE.PUFF_H / 2, 30, "rgba(255,213,77,.45)", 0.85);
      ctx.fillStyle = "#ffd54d";
      for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.arc(pf.x + (i - 2) * 7, pf.y + 8 + Math.sin(t * 7 + i * 2) * 4, 6.4, 0, 7); ctx.fill(); }
      ctx.fillStyle = "#ffb03d"; ctx.beginPath(); ctx.arc(pf.x, pf.y + TREE.PUFF_H - 4, 5, 0, 7); ctx.fill();
    }
    if (morto) { // folhas a cair no adeus
      ctx.fillStyle = "#ff8fc7";
      for (let i = 0; i < 10; i++) { ctx.beginPath(); ctx.ellipse(cx - 70 + rnd(i * 17) * 140, box.y + 30 + mod(t * 40 + i * 23, 180), 5, 3, t + i, 0, 7); ctx.fill(); }
    }
  }
  function drawTreeBar() {
    const tr = G.tree;
    if (!tr) { drawLeviathanBar(); return; }
    if (G.screen !== "game") return;
    const w = 430, x = (VW - w) / 2, y = 12;
    ctx.fillStyle = "rgba(18,38,24,.55)"; roundRect(x - 10, y - 4, w + 20, 44, 12); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.font = "bold 14px system-ui"; ctx.textAlign = "center";
    ctx.fillText(T("treeName"), VW / 2, y + 13);
    drawSeasonIcon(tr.season, x + w + 26, y + 14, 1);
    ctx.fillStyle = "rgba(255,255,255,.2)"; roundRect(x, y + 19, w, 13, 6); ctx.fill();
    const grad = ctx.createLinearGradient(x, 0, x + w, 0);
    grad.addColorStop(0, "#a8e063"); grad.addColorStop(1, "#ff8fc7");
    ctx.fillStyle = grad;
    if (tr.barW > 0.01) { roundRect(x, y + 19, Math.max(12, w * tr.barW), 13, 6); ctx.fill(); }
    ctx.strokeStyle = "rgba(18,38,24,.6)"; ctx.lineWidth = 1.6;
    for (let i = 1; i < 5; i++) { ctx.beginPath(); ctx.moveTo(x + (w / 5) * i, y + 19); ctx.lineTo(x + (w / 5) * i, y + 32); ctx.stroke(); }
    const msg = tr.msgT > 0 ? T(tr.msgKey) : (!tr.stompedOnce && !tr.dead ? T("treeHint") : "");
    if (msg) {
      ctx.font = "bold 15px system-ui";
      const mw = ctx.measureText(msg).width + 28;
      ctx.fillStyle = "rgba(255,243,214,.94)"; roundRect((VW - mw) / 2, y + 48, mw, 30, 9); ctx.fill();
      ctx.strokeStyle = "#c9a35f"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "#5a3d08"; ctx.fillText(msg, VW / 2, y + 69);
    }
  }
  function drawLeviathan(t) {
    const lv = G.leviathan;
    if (!lv) return;
    const grav = lv.gravSign;
    const headCx = lv.x, headCy = lv.headY + LEVI.HEAD_H / 2;
    const anchorY = grav < 0 ? LEVI.CEIL_FACE : LEVI.WATER_Y; // de onde o pescoço nasce
    // aviso de inversão: a arena pisca e setas mostram o novo «baixo»
    if (lv.state === "flipwarn") {
      const flash = Math.floor(t * 8) % 2 === 0;
      ctx.fillStyle = flash ? "rgba(150,120,255,.16)" : "rgba(150,120,255,.05)";
      ctx.fillRect(0, 0, VW, VH);
      ctx.fillStyle = "#e6d9ff"; ctx.font = "bold 26px system-ui"; ctx.textAlign = "center";
      const arrow = grav > 0 ? "▲" : "▼"; // aponta para o lado onde se vai cair
      for (const ax of [120, 320, 480, 640, 840]) ctx.fillText(arrow, ax, 270 + Math.sin(t * 8 + ax) * 6);
      ctx.font = "bold 20px system-ui";
      ctx.fillText("!", headCx, (grav < 0 ? LEVI.CEIL_FACE + 40 : LEVI.WATER_Y - 30) + Math.sin(t * 10) * 3);
    }
    // telegrafia de emergência: sombra + ondulação na coluna (água ou teto)
    if (lv.state === "submerso" || lv.state === "emergeWarn") {
      const warn = lv.state === "emergeWarn";
      ctx.fillStyle = warn ? "rgba(20,60,110,.55)" : "rgba(20,60,110,.35)";
      ctx.beginPath(); ctx.ellipse(headCx, anchorY + (grav < 0 ? 14 : 16), 34 + Math.sin(t * 4) * 4, 8, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = warn ? "rgba(255,255,255,.9)" : "rgba(255,255,255,.5)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(headCx, anchorY + (grav < 0 ? 6 : 4), 18 + Math.sin(t * 5) * 5, 4.4, 0, 0, 7); ctx.stroke();
      if (warn) {
        ctx.fillStyle = "#fff"; ctx.font = "bold 22px system-ui"; ctx.textAlign = "center";
        ctx.fillText("!", headCx, anchorY + (grav < 0 ? 44 : -16) + Math.sin(t * 10) * 3);
      }
      if (lv.state === "submerso") return;
    }
    // pescoço ondulante da água/teto até à cabeça
    ctx.lineCap = "round";
    for (let i = 0; i < 6; i++) {
      const u = i / 5;
      const ny = anchorY + (headCy - anchorY) * u;
      const nx = headCx + Math.sin(t * 3 + u * 4.4) * 12 * (1 - u);
      ctx.fillStyle = i % 2 ? "#2c5f9e" : "#3a7bd4";
      ctx.beginPath(); ctx.arc(nx, ny, 16 - u * 2.4, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.35)";
      ctx.beginPath(); ctx.arc(nx - 4, ny - 4, 4.6, 0, 7); ctx.fill();
    }
    ctx.fillStyle = "rgba(255,255,255,.75)"; // espuma na base
    ctx.beginPath(); ctx.ellipse(headCx, anchorY + (grav < 0 ? -2 : 2), 28 + Math.sin(t * 6) * 4, 5.4, 0, 0, 7); ctx.fill();
    // mira dos jatos durante a telegrafia
    if (lv.state === "spitWarn" && G.player) {
      const mx = headCx + lv.face * 30, my = headCy;
      const tx = leviJetTargetX(G.player.x + G.player.w / 2), ty = G.player.y + G.player.h / 2;
      ctx.strokeStyle = "rgba(174,227,255,.65)"; ctx.lineWidth = 2; ctx.setLineDash([6, 6]);
      ctx.beginPath(); ctx.moveTo(mx, my); ctx.lineTo(tx, ty); ctx.stroke(); ctx.setLineDash([]);
      drawGlow(mx, my, 22 + Math.sin(t * 10) * 4, "rgba(124,196,255,.55)", 0.85);
    }
    // cabeça com crista de lua crescente (espelhada com a gravidade)
    ctx.save();
    ctx.translate(headCx, headCy);
    ctx.scale(lv.face, grav < 0 ? -1 : 1);
    const hg = ctx.createRadialGradient(-8, -12, 6, 0, 0, 40);
    hg.addColorStop(0, lv.flashT > 0 ? "#ffe9a8" : "#7fb8e8"); hg.addColorStop(1, lv.flashT > 0 ? "#ffb03d" : "#2c5f9e");
    ctx.fillStyle = hg;
    ctx.beginPath(); ctx.ellipse(0, 0, LEVI.HEAD_W / 2, LEVI.HEAD_H / 2, 0, 0, 7); ctx.fill();
    ctx.strokeStyle = "rgba(10,30,70,.45)"; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = "#eaf6ff"; // lua crescente
    ctx.beginPath(); ctx.arc(-6, -LEVI.HEAD_H / 2 - 4, 10, 0, 7); ctx.fill();
    ctx.fillStyle = lv.flashT > 0 ? "#ffb03d" : "#2c5f9e";
    ctx.beginPath(); ctx.arc(-1, -LEVI.HEAD_H / 2 - 7, 8.4, 0, 7); ctx.fill();
    ctx.fillStyle = "#8fd8e8"; // barbatanas
    for (let i = 0; i < 3; i++) {
      ctx.beginPath(); ctx.moveTo(-20 + i * 11, -LEVI.HEAD_H / 2 + 5); ctx.lineTo(-14 + i * 11, -LEVI.HEAD_H / 2 - 7); ctx.lineTo(-8 + i * 11, -LEVI.HEAD_H / 2 + 5); ctx.fill();
    }
    const open = lv.state === "cospe" ? 8 + Math.sin(t * 14) * 2.4 : lv.state === "spitWarn" ? 4.5 : 2.4;
    ctx.fillStyle = "#0e2a4d";
    ctx.beginPath(); ctx.ellipse(27, 7, 11, open, 0, 0, 7); ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.beginPath(); ctx.moveTo(21, 3); ctx.lineTo(24, 3 + open * 0.7); ctx.lineTo(27, 3); ctx.fill();
    ctx.beginPath(); ctx.moveTo(29, 3); ctx.lineTo(32, 3 + open * 0.7); ctx.lineTo(35, 3); ctx.fill();
    if (lv.flashT > 0 || lv.state === "morto") {
      ctx.strokeStyle = "#0b2038"; ctx.lineWidth = 2.4; ctx.lineCap = "round";
      for (const ex of [7, 21]) { ctx.beginPath(); ctx.moveTo(ex - 3.4, -11); ctx.lineTo(ex + 3.4, -4.4); ctx.moveTo(ex + 3.4, -11); ctx.lineTo(ex - 3.4, -4.4); ctx.stroke(); }
    } else {
      ctx.fillStyle = "#fff";
      ctx.beginPath(); ctx.arc(9, -8, 5.6, 0, 7); ctx.arc(22, -8, 5.6, 0, 7); ctx.fill();
      ctx.fillStyle = "#0b2038";
      ctx.beginPath(); ctx.arc(11, -8, 2.6, 0, 7); ctx.arc(24, -8, 2.6, 0, 7); ctx.fill();
      ctx.strokeStyle = "#0b2038"; ctx.lineWidth = 2.2; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(4, -15); ctx.lineTo(13, -12.4); ctx.moveTo(18, -12.4); ctx.lineTo(27, -15); ctx.stroke();
    }
    ctx.restore();
    // janela de pisada: seta pulsante + anel de tempo
    if (lv.state === "baixa") {
      const frac = Math.max(0, Math.min(1, (lv.t - 0.3) / LEVI.LOW_TIME));
      ctx.strokeStyle = "rgba(174,227,255,.95)"; ctx.lineWidth = 4; ctx.lineCap = "round";
      ctx.beginPath(); ctx.arc(headCx, headCy, 52, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac); ctx.stroke();
      ctx.fillStyle = "#aee3ff"; ctx.font = "bold 30px system-ui"; ctx.textAlign = "center";
      if (grav > 0) ctx.fillText("▼", headCx, lv.headY - 18 + Math.abs(Math.sin(t * 5)) * 8);
      else ctx.fillText("▲", headCx, lv.headY + LEVI.HEAD_H + 34 - Math.abs(Math.sin(t * 5)) * 8);
    }
  }
  function drawLeviathanJets(t) {
    const lv = G.leviathan;
    if (!lv) return;
    for (const j of lv.jets) {
      drawGlow(j.x, j.y, 20, "rgba(90,180,255,.5)", 0.8);
      ctx.fillStyle = "#39c2ff";
      ctx.beginPath(); ctx.arc(j.x, j.y, LEVI.JET_R, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.85)";
      ctx.beginPath(); ctx.arc(j.x - 3, j.y - 3, 3.4, 0, 7); ctx.fill();
      ctx.strokeStyle = "rgba(124,196,255,.7)"; ctx.lineWidth = 3; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(j.x, j.y); ctx.lineTo(j.x - j.vx * 0.045, j.y - j.vy * 0.045); ctx.stroke();
    }
  }
  function drawLeviathanBar() {
    const lv = G.leviathan;
    if (!lv) { drawColossusBar(); return; }
    if (G.screen !== "game") return;
    const w = 430, x = (VW - w) / 2, y = 12;
    ctx.fillStyle = "rgba(8,18,38,.55)"; roundRect(x - 10, y - 4, w + 20, 44, 12); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.font = "bold 14px system-ui"; ctx.textAlign = "center";
    ctx.fillText(T("leviName"), VW / 2, y + 13);
    ctx.fillStyle = "rgba(255,255,255,.2)"; roundRect(x, y + 19, w, 13, 6); ctx.fill();
    const grad = ctx.createLinearGradient(x, 0, x + w, 0);
    grad.addColorStop(0, "#aee3ff"); grad.addColorStop(1, "#5a7fd4");
    ctx.fillStyle = grad;
    if (lv.barW > 0.01) { roundRect(x, y + 19, Math.max(12, w * lv.barW), 13, 6); ctx.fill(); }
    ctx.strokeStyle = "rgba(8,18,38,.6)"; ctx.lineWidth = 1.6;
    for (let i = 1; i < 5; i++) { ctx.beginPath(); ctx.moveTo(x + (w / 5) * i, y + 19); ctx.lineTo(x + (w / 5) * i, y + 32); ctx.stroke(); }
    const msg = lv.msgT > 0 ? T(lv.msgKey) : (!lv.stompedOnce && !lv.dead ? T("leviHint") : "");
    if (msg) {
      ctx.font = "bold 15px system-ui";
      const mw = ctx.measureText(msg).width + 28;
      ctx.fillStyle = "rgba(255,243,214,.94)"; roundRect((VW - mw) / 2, y + 48, mw, 30, 9); ctx.fill();
      ctx.strokeStyle = "#c9a35f"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "#5a3d08"; ctx.fillText(msg, VW / 2, y + 69);
    }
  }
  function drawGuardian(t) {
    const gd = G.guardian;
    if (!gd) return;
    const box = guardianBodyBox();
    const cx = 480, core = GUARD.CORE, coreCy = core.y + core.h / 2;
    const aberto = gd.state === "aberto";
    const morto = gd.state === "morto";
    ctx.save();
    if (morto) ctx.globalAlpha = Math.max(0, Math.min(1, gd.t / 1.2));
    // cristais laterais com anel de tempo e ensino pulsante
    for (const c of gd.crystals) {
      const lit = c.litT > 0;
      drawGlow(c.x, c.y, lit ? 84 : 38, lit ? "rgba(139,233,255,.6)" : "rgba(150,120,220,.3)", lit ? 0.9 : 0.55);
      crystalShard(c.x, c.y + 44, 78, 17, lit ? "#e6fbff" : "#b39ddb", lit ? "#3a9bd4" : "#5e35b1");
      crystalShard(c.x - 16, c.y + 44, 46, 10, lit ? "#c9f4ff" : "#8a6fc9", lit ? "#5bb8e8" : "#452e7d");
      if (lit) { // anel de tempo restante
        ctx.strokeStyle = "#8be9ff"; ctx.lineWidth = 4; ctx.lineCap = "round";
        ctx.beginPath(); ctx.arc(c.x, c.y, 30, -Math.PI / 2, -Math.PI / 2 + (c.litT / GUARD.CRYSTAL_TIME) * Math.PI * 2); ctx.stroke();
      } else if (!morto && gd.state === "fechado") { // ensino: tocar aqui (▼ / Lume a alternar)
        const bob = Math.sin(t * 4 + c.x) * 3;
        ctx.fillStyle = "#fff"; ctx.font = "bold 20px system-ui"; ctx.textAlign = "center";
        if (Math.floor(t / 1.2) % 2 === 0) ctx.fillText("▼", c.x, c.y - 52 + bob);
        else drawCardGlyph("lume", c.x, c.y - 58 + bob, 1.1, "#c9b8ff");
      }
    }
    // corpo de cristal com casca
    drawGlow(cx, coreCy, aberto ? 150 : 90, aberto ? "rgba(139,233,255,.55)" : "rgba(150,120,220,.3)", aberto ? 0.95 : 0.6);
    const flash = gd.flashT > 0;
    const bodyGrd = ctx.createLinearGradient(cx, box.y, cx, box.y + box.h);
    bodyGrd.addColorStop(0, flash ? "#ffffff" : "#8a6fc9"); bodyGrd.addColorStop(1, flash ? "#e6d9ff" : "#452e7d");
    ctx.fillStyle = bodyGrd;
    ctx.beginPath(); // tronco facetado
    ctx.moveTo(box.x + 12, box.y + box.h); ctx.lineTo(box.x + 4, box.y + 34); ctx.lineTo(cx - 16, box.y + 6);
    ctx.lineTo(cx + 16, box.y + 6); ctx.lineTo(box.x + box.w - 4, box.y + 34); ctx.lineTo(box.x + box.w - 12, box.y + box.h);
    ctx.closePath(); ctx.fill();
    // ombros/braços de cristal
    crystalShard(box.x + 8, box.y + box.h - 8, 66, 13, flash ? "#fff" : "#b39ddb", "#5e35b1");
    crystalShard(box.x + box.w - 8, box.y + box.h - 8, 66, 13, flash ? "#fff" : "#b39ddb", "#5e35b1");
    // cabeça-cristal com olhos
    crystalShard(cx, box.y + 16, 44, 15, flash ? "#fff" : "#c9b8ff", "#7e57c2");
    if (!morto) {
      ctx.fillStyle = aberto ? "#ffffff" : "#8be9ff";
      const eyeY = box.y - 12;
      ctx.beginPath(); ctx.arc(cx - 6, eyeY, 2.6, 0, 7); ctx.arc(cx + 6, eyeY, 2.6, 0, 7); ctx.fill();
    }
    // casca: duas placas que abrem para os lados
    const open = aberto ? 30 : 0;
    ctx.fillStyle = flash ? "#ffffff" : "#5e35b1";
    ctx.beginPath(); ctx.moveTo(cx - open, core.y - 8); ctx.lineTo(cx - 34 - open, core.y + 14); ctx.lineTo(cx - 30 - open, core.y + core.h + 12); ctx.lineTo(cx - open, core.y + core.h + 4); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(cx + open, core.y - 8); ctx.lineTo(cx + 34 + open, core.y + 14); ctx.lineTo(cx + 30 + open, core.y + core.h + 12); ctx.lineTo(cx + open, core.y + core.h + 4); ctx.closePath(); ctx.fill();
    // núcleo
    if (aberto) {
      const pulse = 1 + Math.sin(t * 9) * 0.1;
      ctx.save(); ctx.translate(cx, coreCy); ctx.scale(pulse, pulse);
      const cg = ctx.createRadialGradient(0, -6, 3, 0, 0, 30);
      cg.addColorStop(0, "#ffffff"); cg.addColorStop(0.55, "#aee9ff"); cg.addColorStop(1, "#3a7bd4");
      ctx.fillStyle = cg;
      ctx.beginPath(); ctx.moveTo(0, -26); ctx.lineTo(20, 0); ctx.lineTo(0, 26); ctx.lineTo(-20, 0); ctx.closePath(); ctx.fill();
      ctx.restore();
      ctx.strokeStyle = "#8be9ff"; ctx.lineWidth = 4; ctx.lineCap = "round"; // anel do tempo do núcleo
      ctx.beginPath(); ctx.arc(cx, coreCy, 40, -Math.PI / 2, -Math.PI / 2 + Math.max(0, gd.t / GUARD.OPEN_TIME) * Math.PI * 2); ctx.stroke();
      ctx.fillStyle = "#fff"; ctx.font = "bold 22px system-ui"; ctx.textAlign = "center";
      ctx.fillText("▼", cx, core.y - 22 + Math.sin(t * 5) * 3);
    } else if (!morto) {
      ctx.fillStyle = "rgba(230,217,255,.5)";
      ctx.beginPath(); ctx.moveTo(cx, coreCy - 15); ctx.lineTo(cx + 11, coreCy); ctx.lineTo(cx, coreCy + 15); ctx.lineTo(cx - 11, coreCy); ctx.closePath(); ctx.fill();
    }
    if (morto) { // estilhaços a cair
      ctx.fillStyle = "#b39ddb";
      for (let i = 0; i < 7; i++) {
        const sx = cx + Math.sin(i * 2.4) * (26 + i * 6), sy = box.y + 30 + (1.6 - gd.t) * 60 + i * 9;
        ctx.beginPath(); ctx.moveTo(sx, sy - 8); ctx.lineTo(sx + 6, sy + 6); ctx.lineTo(sx - 6, sy + 6); ctx.closePath(); ctx.fill();
      }
    }
    ctx.restore();
  }
  function drawGuardianBar() {
    const gd = G.guardian;
    if (!gd) { drawTreeBar(); return; }
    if (G.screen !== "game") return;
    const w = 430, x = (VW - w) / 2, y = 12;
    ctx.fillStyle = "rgba(16,8,38,.55)"; roundRect(x - 10, y - 4, w + 20, 44, 12); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.font = "bold 14px system-ui"; ctx.textAlign = "center";
    ctx.fillText(T("guardianName"), VW / 2, y + 13);
    ctx.fillStyle = "rgba(255,255,255,.2)"; roundRect(x, y + 19, w, 13, 6); ctx.fill();
    const grad = ctx.createLinearGradient(x, 0, x + w, 0);
    grad.addColorStop(0, "#c9b8ff"); grad.addColorStop(1, "#3a7bd4");
    ctx.fillStyle = grad;
    if (gd.barW > 0.01) { roundRect(x, y + 19, Math.max(12, w * gd.barW), 13, 6); ctx.fill(); }
    ctx.strokeStyle = "rgba(16,8,38,.6)"; ctx.lineWidth = 1.6;
    for (let i = 1; i < 5; i++) { ctx.beginPath(); ctx.moveTo(x + (w / 5) * i, y + 19); ctx.lineTo(x + (w / 5) * i, y + 32); ctx.stroke(); }
    const msg = gd.msgT > 0 ? T(gd.msgKey) : (!gd.stompedOnce && !gd.dead ? T("guardianHint") : "");
    if (msg) {
      ctx.font = "bold 15px system-ui";
      const mw = ctx.measureText(msg).width + 28;
      ctx.fillStyle = "rgba(255,243,214,.94)"; roundRect((VW - mw) / 2, y + 48, mw, 30, 9); ctx.fill();
      ctx.strokeStyle = "#c9a35f"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "#5a3d08"; ctx.fillText(msg, VW / 2, y + 69);
    }
  }

  // ---------- Fase 8: desenho da forja e do Colosso ----------
  function drawForgeWorld(t, vis) { // carris de íman estelar
    const L = G.level;
    if (!L || !L._railes) return;
    const p = G.player;
    for (const r of L._railes) {
      if (![r.x1, r.y1, r.x2, r.y2].every(Number.isFinite)) continue;
      if (!vis(Math.min(r.x1, r.x2) - 40, Math.abs(r.x2 - r.x1) + 80)) continue;
      const len = railLen(r);
      const near = p && railDistTo(r, p.x + p.w / 2, p.y + p.h / 2) <= 70;
      const riding = p && p.rail && p.rail.r === r;
      // linha dupla: base escura + núcleo luminoso
      ctx.lineCap = "round";
      ctx.strokeStyle = "rgba(40,30,24,.85)"; ctx.lineWidth = 7;
      ctx.beginPath(); ctx.moveTo(r.x1, r.y1); ctx.lineTo(r.x2, r.y2); ctx.stroke();
      ctx.strokeStyle = riding ? "#ffe27a" : near ? "#ffd54d" : "#c8a86a"; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(r.x1, r.y1); ctx.lineTo(r.x2, r.y2); ctx.stroke();
      // chevrons a correr na direção da viagem
      const off = mod(t * railSpeedOf(r) * 0.55, 46);
      ctx.fillStyle = riding || near ? "#fff3c8" : "rgba(255,213,77,.75)";
      for (let s = off + 10; s < len - 6; s += 46) {
        const pt = railPointAt(r, s);
        const pt2 = railPointAt(r, Math.min(len, s + 12));
        const ang = Math.atan2(pt2.y - pt.y, pt2.x - pt.x);
        ctx.save(); ctx.translate(pt.x, pt.y); ctx.rotate(ang);
        ctx.beginPath(); ctx.moveTo(-4, -5); ctx.lineTo(5, 0); ctx.lineTo(-4, 5); ctx.closePath(); ctx.fill();
        ctx.restore();
      }
      // postes-íman nas pontas
      for (const [ex, ey] of [[r.x1, r.y1], [r.x2, r.y2]]) {
        drawGlow(ex, ey, 26, "rgba(255,220,120,.5)", near || riding ? 0.95 : 0.6);
        ctx.fillStyle = "#8a6a3a"; ctx.beginPath(); ctx.arc(ex, ey, 6.4, 0, 7); ctx.fill();
        ctx.fillStyle = "#ffe27a"; starGlyph(ex, ey, 4.4, t * 2); ctx.fill();
      }
    }
  }
  // ---------- Fase 9: desenho do véu e do Reflexo ----------
  function drawVeilFlame(cx, cy, face, runT, alpha, stunned, t) { // Faísca prateada (clone / Reflexo)
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy);
    ctx.scale(face, 1);
    const flick = Math.sin(t * 9 + cx * 0.05) * 1.6;
    drawGlow(0, 2, 34, "rgba(216,232,255,.5)", 0.75);
    // pés alternados
    const step = Math.sin(runT * 6) * 5;
    ctx.fillStyle = "#8fa3c4";
    ctx.beginPath(); ctx.ellipse(-6 + step, 19, 6.4, 3.4, 0, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.ellipse(6 - step, 19, 6.4, 3.4, 0, 0, 7); ctx.fill();
    // corpo-chama prateado
    const fg = ctx.createRadialGradient(-4, -6, 3, 0, 0, 22);
    fg.addColorStop(0, "#ffffff"); fg.addColorStop(0.55, "#d8e4f7"); fg.addColorStop(1, "#8fa3c4");
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.moveTo(flick, -21);
    ctx.quadraticCurveTo(13, -8, 12, 4);
    ctx.quadraticCurveTo(11, 16, 0, 17);
    ctx.quadraticCurveTo(-12, 16, -12, 3);
    ctx.quadraticCurveTo(-12, -8, flick - 4, -13);
    ctx.quadraticCurveTo(flick - 1, -9, flick, -21);
    ctx.fill();
    ctx.fillStyle = "rgba(176,106,224,.5)"; // núcleo violeta do véu
    ctx.beginPath(); ctx.ellipse(0, 5, 6.4, 8.4, 0, 0, 7); ctx.fill();
    if (stunned) {
      ctx.strokeStyle = "#26345c"; ctx.lineWidth = 2.2; ctx.lineCap = "round";
      for (const ex of [-5, 5]) { ctx.beginPath(); ctx.moveTo(ex - 3, -6); ctx.lineTo(ex + 3, 0); ctx.moveTo(ex + 3, -6); ctx.lineTo(ex - 3, 0); ctx.stroke(); }
    } else {
      ctx.fillStyle = "#fff";
      ctx.beginPath(); ctx.arc(-5, -3, 3.8, 0, 7); ctx.arc(5.4, -3, 3.8, 0, 7); ctx.fill();
      ctx.fillStyle = "#26345c";
      ctx.beginPath(); ctx.arc(-3.6, -3, 1.9, 0, 7); ctx.arc(6.8, -3, 1.9, 0, 7); ctx.fill();
      ctx.strokeStyle = "#26345c"; ctx.lineWidth = 1.8; ctx.lineCap = "round";
      ctx.beginPath(); ctx.arc(1, 3.4, 3.2, 0.2 * Math.PI, 0.8 * Math.PI); ctx.stroke();
    }
    ctx.restore();
  }
  function drawVeilWorld(t, vis) { // zonas-espelho, portais, prismas, clone e contornos
    const L = G.level;
    if (!L || !L._portais) return;
    const p = G.player;
    // zonas-espelho: chão de vidro com brilho + eixo do espelho
    for (const z of L._zonas || []) {
      if (!vis(z.x, z.w)) continue;
      const active = p && p.x + p.w / 2 >= z.x && p.x + p.w / 2 <= z.x + z.w;
      ctx.fillStyle = active ? "rgba(216,232,255,.13)" : "rgba(216,232,255,.06)";
      roundRect(z.x, 120, z.w, 400, 14); ctx.fill();
      ctx.strokeStyle = active ? "rgba(232,238,252,.55)" : "rgba(216,232,255,.3)";
      ctx.lineWidth = 2; ctx.setLineDash([9, 7]);
      ctx.beginPath(); ctx.moveTo(z.axis, 120); ctx.lineTo(z.axis, 520); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = "rgba(232,238,252,.85)"; ctx.font = "bold 15px system-ui"; ctx.textAlign = "center";
      ctx.fillText("⇋", z.axis, 112);
      // reflexo fantasma do jogador no eixo (prévia do clone)
      if (active && p) {
        const mcx = cloneMirrorCx(z, p.x + p.w / 2);
        ctx.save(); ctx.globalAlpha = 0.28;
        drawVeilFlame(mcx, p.y + p.h / 2, -(p.face || 1), p.runT || 0, 0.5, false, t);
        ctx.restore();
      }
    }
    // contornos fantasma das plataformas-espelho não sólidas (sempre legíveis)
    for (const s of L._espelhos || []) {
      if (!s.gone || !vis(s.x, s.w)) continue;
      ctx.save();
      ctx.globalAlpha = 0.55 + Math.sin(t * 2.6 + s.x) * 0.15;
      ctx.strokeStyle = "#e8eefc"; ctx.lineWidth = 2.2;
      ctx.setLineDash([7, 5]);
      roundRect(s.x, s.y, s.w, s.h, 5); ctx.stroke();
      ctx.fillStyle = "rgba(232,238,252,.10)";
      roundRect(s.x, s.y, s.w, s.h, 5); ctx.fill();
      ctx.restore();
    }
    // prismas: cristal que troca conjuntos (estado legível por cor)
    for (const pr of L._prismas || []) {
      if (!vis(pr.x - 30, 60)) continue;
      const on = !!L._groups[pr.group];
      drawGlow(pr.x, pr.y - 24, on ? 52 : 32, on ? "rgba(232,238,252,.55)" : "rgba(176,106,224,.4)", 0.8 + Math.sin(t * 2.6 + pr.x) * 0.15);
      ctx.save(); ctx.translate(pr.x, pr.y - 24); ctx.rotate(Math.sin(t * 1.8 + pr.x) * 0.14);
      const pg = ctx.createLinearGradient(0, -20, 0, 20);
      pg.addColorStop(0, on ? "#ffffff" : "#d8b8ff"); pg.addColorStop(1, on ? "#8fa3c4" : "#7a4fd0");
      ctx.fillStyle = pg;
      ctx.beginPath(); ctx.moveTo(0, -20); ctx.lineTo(13, 0); ctx.lineTo(0, 20); ctx.lineTo(-13, 0); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.8)";
      ctx.beginPath(); ctx.moveTo(0, -20); ctx.lineTo(13, 0); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill();
      ctx.restore();
      ctx.fillStyle = on ? "#e8eefc" : "#b06ae0"; ctx.font = "bold 13px system-ui"; ctx.textAlign = "center";
      ctx.fillText(on ? "✦" : "✧", pr.x, pr.y - 52 + Math.sin(t * 3 + pr.x) * 2);
    }
    // portais: anel oval da cor do par + seta de saída + prévia fantasma
    for (const po of L._portais) {
      if (!vis(po.x - 40, VEIL.PORTAL_W + 80)) continue;
      const cxp = portalCenterX(po), cyp = po.y + VEIL.PORTAL_H / 2;
      const cor = VEIL.PORTAL_COLORS[po.cor];
      const correct = G.guiaT > 0 && portalCorrect(L, po);
      drawGlow(cxp, cyp, correct ? 62 : 44, correct ? "rgba(242,201,76,.6)" : "rgba(216,232,255,.4)", 0.8 + Math.sin(t * 3 + po.x) * 0.15);
      ctx.strokeStyle = correct ? "#f2c94c" : cor; ctx.lineWidth = correct ? 5 : 4;
      ctx.beginPath(); ctx.ellipse(cxp, cyp, 20, 34, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = "rgba(255,255,255,.75)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(cxp, cyp, 15, 29, 0, t * 2.4 + po.x, t * 2.4 + po.x + 2.2); ctx.stroke();
      ctx.fillStyle = "rgba(20,16,51,.35)";
      ctx.beginPath(); ctx.ellipse(cxp, cyp, 14, 28, 0, 0, Math.PI * 2); ctx.fill();
      const pair = portalPairOf(L, po);
      if (pair) { // seta de saída: aponta para o lado do par
        const dir = portalCenterX(pair) >= cxp ? 1 : -1;
        ctx.fillStyle = correct ? "#f2c94c" : "#ffffff"; ctx.font = "bold 17px system-ui"; ctx.textAlign = "center";
        ctx.fillText(dir > 0 ? "»" : "«", cxp, po.y - 8 + Math.sin(t * 4 + po.x) * 2);
      }
    }
    // clone espelhado
    if (G.clone && G.clone.active) {
      const c = G.clone;
      drawVeilFlame(c.x + c.w / 2, c.y + c.h / 2, c.face, c.runT, 0.88, false, t);
    }
    // Estrela Guia ativa: estrela sobre a Faísca (pisca no aviso de expiração)
    if (G.guiaT > 0 && p) {
      const warn = G.guiaT <= VEIL.GUIA_WARN;
      const blink = warn && Math.sin(t * 14) < 0 ? 0.3 : 1;
      ctx.save(); ctx.globalAlpha = blink;
      drawGlow(p.x + p.w / 2, p.y - 16, 30, "rgba(242,201,76,.55)", 0.85);
      ctx.fillStyle = "#f2c94c";
      starGlyph(p.x + p.w / 2, p.y - 16 + Math.sin(t * 4) * 2, 8.4, t * 2.4); ctx.fill();
      ctx.restore();
    }
  }
  function drawHourglassGlyph(x, y, r, cor) {
    ctx.save(); ctx.translate(x, y);
    ctx.fillStyle = cor;
    ctx.beginPath(); ctx.moveTo(-r * 0.7, -r); ctx.lineTo(r * 0.7, -r); ctx.lineTo(r * 0.2, 0); ctx.lineTo(-r * 0.2, 0); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(-r * 0.2, 0); ctx.lineTo(r * 0.2, 0); ctx.lineTo(r * 0.7, r); ctx.lineTo(-r * 0.7, r); ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  function drawTimeWorld(t, vis) { // Fase 10: zonas de fluxo, ampulhetas e areias a regenerar
    const L = G.level;
    if (!L || !L._zonasTempo) return;
    const p = G.player;
    (L._zonasTempo || []).forEach((z, zi) => {
      if (!vis(z.x, z.w)) return;
      const flowName = zoneFlowOf(z, L._fluxoInv[zi]);
      const slow = flowName === "lento";
      const cor = slow ? "242,201,76" : "93,185,242";
      ctx.fillStyle = `rgba(${cor},.08)`;
      roundRect(z.x, 90, z.w, 440, 14); ctx.fill();
      // glifos de ampulheta a derivar à velocidade do fluxo (lento: devagar; rápido: depressa)
      const speed = slow ? 14 : 44;
      for (let i = 0; i < Math.max(2, Math.floor(z.w / 180)); i++) {
        const seed = i * 37.7 + z.x;
        const gx = z.x + 40 + rnd(seed) * Math.max(10, z.w - 80);
        const gy = 120 + mod(rnd(seed + 1) * 380 + t * speed, 380);
        drawHourglassGlyph(gx, gy, 9, `rgba(${cor},.55)`);
      }
      // bordas: brilham mais quando a mudança de fluxo está pendente (aplica ao pousar)
      const pending = !!(p && p._flowPending && p.x + p.w / 2 >= z.x - 60 && p.x + p.w / 2 <= z.x + z.w + 60);
      ctx.strokeStyle = `rgba(${cor},${pending ? 0.95 : 0.45})`;
      ctx.lineWidth = pending ? 3.4 : 2;
      ctx.setLineDash([10, 8]);
      ctx.beginPath(); ctx.moveTo(z.x, 90); ctx.lineTo(z.x, 530); ctx.moveTo(z.x + z.w, 90); ctx.lineTo(z.x + z.w, 530); ctx.stroke();
      ctx.setLineDash([]);
      drawHourglassGlyph(z.x + z.w / 2, 76, 13, slow ? "#f2c94c" : "#5db9f2"); // ícone no topo da zona
    });
    // ampulhetas-interruptor: o estado lê-se na cor (dourada = lento, azul = rápido)
    for (const h of L._ampulhetas || []) {
      if (!vis(h.x - 30, 60)) continue;
      const flowName = zoneFlowOf(L._zonasTempo[h.zone], L._fluxoInv[h.zone]);
      const cor = flowName === "lento" ? "#f2c94c" : "#5db9f2";
      const dim = h.cd > 0;
      drawGlow(h.x, h.y - 28, h.flashT > 0 ? 56 : 34, flowName === "lento" ? "rgba(242,201,76,.5)" : "rgba(93,185,242,.5)", dim ? 0.45 : 0.8);
      ctx.fillStyle = "#6e5028"; roundRect(h.x - 14, h.y - 6, 28, 6, 2); ctx.fill(); // pedestal
      ctx.fillStyle = "#8a6a3b"; roundRect(h.x - 10, h.y - 10, 20, 5, 2); ctx.fill();
      ctx.save(); ctx.translate(h.x, h.y - 28);
      ctx.globalAlpha = dim ? 0.55 : 1;
      ctx.fillStyle = "rgba(255,255,255,.25)"; // vidro
      ctx.beginPath(); ctx.moveTo(-11, -16); ctx.lineTo(11, -16); ctx.lineTo(3, 0); ctx.lineTo(-3, 0); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(-3, 0); ctx.lineTo(3, 0); ctx.lineTo(11, 16); ctx.lineTo(-11, 16); ctx.closePath(); ctx.fill();
      ctx.fillStyle = cor; // areia: acumulada em baixo no lento, em cima no rápido
      if (flowName === "lento") { ctx.beginPath(); ctx.moveTo(-8, 12); ctx.lineTo(8, 12); ctx.lineTo(2, 3); ctx.lineTo(-2, 3); ctx.closePath(); ctx.fill(); }
      else { ctx.beginPath(); ctx.moveTo(-8, -13); ctx.lineTo(8, -13); ctx.lineTo(1, -2); ctx.lineTo(-1, -2); ctx.closePath(); ctx.fill(); }
      ctx.strokeStyle = "#5a3a12"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-12, -17); ctx.lineTo(12, -17); ctx.moveTo(-12, 17); ctx.lineTo(12, 17); ctx.stroke();
      ctx.restore();
      if (!dim) { // anel pulsante de ensino
        ctx.strokeStyle = cor; ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.arc(h.x, h.y - 28, 22 + Math.sin(t * 4 + h.x) * 2.4, 0, 7); ctx.stroke();
      }
    }
    // areias desmoronadas: contorno a regenerar (a espera segura vê-se)
    for (const a of L._areias || []) {
      if (!a.gone || !vis(a.x, a.w)) continue;
      const u = 1 - Math.max(0, a.regenT) / TIME.AREIA_REGEN;
      ctx.save();
      ctx.globalAlpha = 0.35 + u * 0.4;
      ctx.strokeStyle = "#f2d89a"; ctx.lineWidth = 2.2; ctx.setLineDash([7, 5]);
      roundRect(a.x, a.y, a.w, a.h, 5); ctx.stroke();
      ctx.fillStyle = "rgba(242,216,154,.25)";
      roundRect(a.x, a.y + a.h * (1 - u), a.w, a.h * u, 5); ctx.fill();
      ctx.restore();
    }
    // carta Reflexo ativa: ampulheta prateada sobre a Faísca (pisca no aviso)
    if (G.reflexoCardT > 0 && p) {
      const warn = G.reflexoCardT <= TIME.CLONE_CARD_WARN;
      const blink = warn && Math.sin(t * 14) < 0 ? 0.3 : 1;
      ctx.save(); ctx.globalAlpha = blink;
      drawGlow(p.x + p.w / 2, p.y - 16, 30, "rgba(176,106,224,.55)", 0.85);
      drawHourglassGlyph(p.x + p.w / 2, p.y - 16 + Math.sin(t * 4) * 2, 9, "#d8b8ff");
      ctx.restore();
    }
    // fluxo pendente: ampulheta branca sobre a Faísca (muda ao pousar)
    if (p && p._flowPending) {
      drawHourglassGlyph(p.x + p.w / 2, p.y - 14 + Math.sin(t * 6) * 2, 8, "#ffffff");
    }
  }
  function drawNoteGlyph(x, y, s, cor) { // nota musical (cabeça + haste + bandeira)
    ctx.fillStyle = cor;
    ctx.beginPath(); ctx.ellipse(x, y, s * 0.62, s * 0.46, -0.4, 0, 7); ctx.fill();
    ctx.fillRect(x + s * 0.5, y - s * 1.9, s * 0.24, s * 1.9);
    ctx.beginPath(); ctx.moveTo(x + s * 0.74, y - s * 1.9);
    ctx.quadraticCurveTo(x + s * 1.5, y - s * 1.5, x + s * 1.3, y - s * 0.8);
    ctx.quadraticCurveTo(x + s * 1.05, y - s * 1.25, x + s * 0.74, y - s * 1.25);
    ctx.closePath(); ctx.fill();
  }
  function drawChoirWorld(t, vis) { // Fase 11: fantasmas das notas, sinos, colunas de luz e pautas
    const L = G.level;
    if (!L || !L.coro) return;
    const cols = ["#f2c94c", "#f2994a", "#eb5757", "#bb6bd9", "#56ccf2"];
    // notas ausentes: contorno fantasma (a espera segura vê-se); na batida
    // anterior a surgir, o contorno acende-se (telegrafia da melodia)
    for (const nt of L._notas || []) {
      if (!nt.gone || !vis(nt.x, nt.w)) continue;
      const st = nt._state;
      let alpha = 0.22;
      if (st === "ghost") alpha = 0.45 + 0.3 * Math.sin(t * 6);
      if (st === "tele") { const sino = L._sinos[nt.bell]; alpha = 0.3 + 0.45 * (1 - Math.max(0, (sino ? sino.bridgeT : 0) - CHOIR.BRIDGE_TIME) / CHOIR.BRIDGE_TELE); }
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = cols[nt.note || 0]; ctx.lineWidth = 2.2; ctx.setLineDash([7, 5]);
      roundRect(nt.x, nt.y, nt.w, nt.h, 8); ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = alpha * 0.5;
      ctx.fillStyle = cols[nt.note || 0];
      roundRect(nt.x, nt.y, nt.w, nt.h, 8); ctx.fill();
      ctx.restore();
      drawNoteGlyph(nt.x + nt.w - 18, nt.y + nt.h / 2 + 1, 9, cols[nt.note || 0]);
    }
    // colunas de luz: feixe dourado com setas a subir (velocidade legível)
    for (const c of L._colunasLuz || []) {
      if (!vis(c.x, c.w)) continue;
      const grd = ctx.createLinearGradient(c.x, c.y, c.x, c.y + c.h);
      grd.addColorStop(0, "rgba(255,240,190,.34)"); grd.addColorStop(1, "rgba(255,240,190,.1)");
      ctx.fillStyle = grd; roundRect(c.x, c.y, c.w, c.h, 10); ctx.fill();
      ctx.strokeStyle = "rgba(255,240,190,.5)"; ctx.lineWidth = 2; ctx.setLineDash([8, 7]);
      ctx.beginPath(); ctx.moveTo(c.x, c.y + c.h); ctx.lineTo(c.x, c.y); ctx.moveTo(c.x + c.w, c.y + c.h); ctx.lineTo(c.x + c.w, c.y); ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = "rgba(255,248,220,.85)"; ctx.lineWidth = 2.6; ctx.lineCap = "round"; // setas ascendentes
      for (let i = 0; i < 3; i++) {
        const ay = c.y + c.h - 24 - mod(t * CHOIR.LUZ_LIFT * 0.55 + i * (c.h / 3), c.h - 30);
        const ax = c.x + c.w / 2;
        ctx.beginPath(); ctx.moveTo(ax - 9, ay + 7); ctx.lineTo(ax, ay - 5); ctx.lineTo(ax + 9, ay + 7); ctx.stroke();
      }
      drawGlow(c.x + c.w / 2, c.y + 6, 34, "rgba(255,240,190,.5)", 0.7);
    }
    // sinos do coro: pedestal + sino dourado; anel pulsante quando prontos
    for (const sino of L._sinos || []) {
      if (!vis(sino.x - 30, 60)) continue;
      const cor = cols[sino.note || 0];
      const active = sino.bridgeT > 0;
      drawGlow(sino.x, sino.y - 28, sino.flashT > 0 ? 58 : 36, "rgba(255,240,190,.5)", active ? 0.85 : 0.6);
      ctx.fillStyle = "#6e5028"; roundRect(sino.x - 15, sino.y - 7, 30, 7, 2); ctx.fill();
      ctx.fillStyle = "#8a6a3b"; roundRect(sino.x - 11, sino.y - 11, 22, 5, 2); ctx.fill();
      ctx.save(); ctx.translate(sino.x, sino.y - 30);
      if (sino.flashT > 0) ctx.rotate(Math.sin(t * 30) * 0.14 * sino.flashT);
      ctx.fillStyle = cor;
      ctx.beginPath(); ctx.arc(0, 0, 13, Math.PI, 0); ctx.fill();
      ctx.fillRect(-15, 0, 30, 5);
      ctx.beginPath(); ctx.arc(0, 8, 3.6, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.5)";
      ctx.beginPath(); ctx.arc(-4.5, -6, 3.4, 0, 7); ctx.fill();
      ctx.restore();
      if (sino.cd <= 0) {
        ctx.strokeStyle = cor; ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.arc(sino.x, sino.y - 28, 23 + Math.sin(t * 4 + sino.x) * 2.4, 0, 7); ctx.stroke();
      }
      if (active) { // arco do tempo da ponte
        const u = Math.min(1, sino.bridgeT / (CHOIR.BRIDGE_TELE + CHOIR.BRIDGE_TIME));
        ctx.strokeStyle = "#fff3d6"; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(sino.x, sino.y - 28, 29, -Math.PI / 2, -Math.PI / 2 + u * Math.PI * 2); ctx.stroke();
      }
    }
    // pautas do céu: notas flutuantes sobre 5 linhas (colecionável opcional)
    for (const pt of L._pautas || []) {
      if (pt.got || !vis(pt.x - 40, 80)) continue;
      ctx.strokeStyle = "rgba(255,255,255,.4)"; ctx.lineWidth = 1.6;
      for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(pt.x - 26, pt.y + i * 6); ctx.lineTo(pt.x + 26, pt.y + i * 6); ctx.stroke(); }
      const bob = Math.sin(t * 2.2 + pt.x) * 2.4;
      drawGlow(pt.x, pt.y + bob, 26, "rgba(255,240,190,.45)", 0.7);
      drawNoteGlyph(pt.x - 4, pt.y + bob, 11, cols[pt.note || 0]);
    }
  }
  function drawReflexo(t) {
    const rf = G.reflexo;
    if (!rf) return;
    const R = REFLEXO, p = G.player;
    const cx = rf.x + R.W / 2, cy = rf.y + R.H / 2;
    const morto = rf.state === "morto";
    const stunned = rf.state === "atordoado";
    // espelho central da arena (o eixo da simetria)
    ctx.save();
    ctx.globalAlpha = rf.state === "swapWarn" ? 0.5 + Math.sin(t * 14) * 0.3 : 0.34;
    ctx.strokeStyle = "#e8eefc"; ctx.lineWidth = 2.4; ctx.setLineDash([10, 8]);
    ctx.beginPath(); ctx.moveTo(480, 120); ctx.lineTo(480, R.FLOOR_Y); ctx.stroke();
    ctx.restore();
    // sombra no chão
    ctx.fillStyle = "rgba(12,10,30,.35)";
    ctx.beginPath(); ctx.ellipse(cx, R.FLOOR_Y + 4, 26, 6, 0, 0, 7); ctx.fill();
    // fantasmas dos ecos pendentes (telegrafia ≥0,9s antes de executar)
    if (rf.state === "espelha") {
      for (const e of rf.echoes) {
        const lead = e.at - G.time;
        if (lead > R.ECHO_TELE || lead <= 0) continue;
        const u = 1 - lead / R.ECHO_TELE;
        ctx.save(); ctx.globalAlpha = 0.25 + u * 0.45;
        if (e.kind === "jump") {
          ctx.strokeStyle = "#e8eefc"; ctx.lineWidth = 2.4; ctx.lineCap = "round";
          ctx.beginPath(); ctx.moveTo(cx, rf.y - 14 - u * 10); ctx.lineTo(cx, rf.y - 4 - u * 10); ctx.stroke();
          ctx.fillStyle = "#e8eefc"; ctx.font = "bold 16px system-ui"; ctx.textAlign = "center";
          ctx.fillText("▲", cx, rf.y - 16 - u * 10);
        } else {
          const dir = p && p.x + p.w / 2 >= cx ? 1 : -1;
          ctx.fillStyle = "#e8eefc"; ctx.font = "bold 19px system-ui"; ctx.textAlign = "center";
          ctx.fillText(dir > 0 ? "»»" : "««", cx + dir * (22 + u * 14), cy + 6);
        }
        ctx.restore();
      }
    }
    // corpo
    ctx.save();
    if (morto) ctx.globalAlpha = Math.max(0.15, rf.t / 1.8);
    if (rf.state === "desync" || rf.state === "recompoe") ctx.globalAlpha = 0.55 + Math.sin(t * 10) * 0.15;
    if (rf.flashT > 0) { ctx.fillStyle = "rgba(255,255,255,.5)"; ctx.beginPath(); ctx.arc(cx, cy, 26, 0, 7); ctx.fill(); }
    drawVeilFlame(cx, cy, rf.face, rf.runT, 1, stunned || morto, t);
    ctx.restore();
    if (rf.state === "espelha" && rf.dashT <= 0) { // escudo do véu: pisada ricocheteia
      ctx.strokeStyle = "rgba(207,216,232,.8)"; ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.arc(cx, cy, 27 + Math.sin(t * 4) * 1.8, 0, 7); ctx.stroke();
    }
    if (stunned) { // janela de pisada: ▼ pulsante + anel com o tempo da janela
      ctx.strokeStyle = "rgba(242,201,76,.9)"; ctx.lineWidth = 4; ctx.lineCap = "round";
      ctx.beginPath(); ctx.arc(cx, cy, 34, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, rf.t / R.OPEN_TIME)); ctx.stroke();
      ctx.fillStyle = "#f2c94c"; ctx.font = "bold 30px system-ui"; ctx.textAlign = "center";
      ctx.fillText("▼", cx, rf.y - 30 + Math.abs(Math.sin(t * 5)) * 8);
      ctx.fillStyle = "#ffd54d";
      for (let i = 0; i < 3; i++) {
        const a = t * 6 + (i * Math.PI * 2) / 3;
        starGlyph(cx + Math.cos(a) * 22, rf.y - 10 + Math.sin(a) * 4, 5, a); ctx.fill();
      }
    }
    if (rf.state === "swapWarn") { // aviso da troca de lado
      ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(480, R.CENTER_Y - 96, 13, 0, 7); ctx.fill();
      ctx.strokeStyle = "#b06ae0"; ctx.lineWidth = 2.4; ctx.stroke();
      ctx.fillStyle = "#b06ae0"; ctx.font = "bold 17px system-ui"; ctx.textAlign = "center";
      ctx.fillText("⇋", 480, R.CENTER_Y - 90 + Math.sin(t * 10) * 1.6);
    }
  }
  function drawSymbolGlyph(sym, x, y, r, cor) { // 0=sol, 1=lua, 2=estrela (Esfinge)
    ctx.save(); ctx.translate(x, y);
    ctx.fillStyle = cor; ctx.strokeStyle = cor;
    if (sym === 0) { // sol: disco com raios
      ctx.beginPath(); ctx.arc(0, 0, r * 0.55, 0, 7); ctx.fill();
      ctx.lineWidth = r * 0.16; ctx.lineCap = "round";
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        ctx.beginPath(); ctx.moveTo(Math.cos(a) * r * 0.72, Math.sin(a) * r * 0.72); ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); ctx.stroke();
      }
    } else if (sym === 1) { // lua: crescente
      ctx.beginPath(); ctx.arc(0, 0, r * 0.8, Math.PI * 0.3, Math.PI * 1.7); ctx.arc(r * 0.38, -r * 0.08, r * 0.62, Math.PI * 1.6, Math.PI * 0.4, true); ctx.closePath(); ctx.fill();
    } else { // estrela
      starGlyph(0, 0, r, 0.3); ctx.fill();
    }
    ctx.restore();
  }
  function drawEsfinge(t) {
    const es = G.esfinge;
    if (!es) return;
    const S = SPHINX, L = G.level, p = G.player;
    const morto = es.state === "morto";
    const aberto = es.state === "aberto";
    const core = esfingeCoreBox(aberto);
    const coreCx = 480, coreCy = core.y + core.h / 2;
    const sink = morto ? (1.8 - Math.max(0, es.t)) * 8 : 0;
    const flash = es.flashT > 0;
    // sombra no chão
    ctx.fillStyle = "rgba(20,12,8,.35)";
    ctx.beginPath(); ctx.ellipse(480, S.FLOOR_Y + 4, 150, 8, 0, 0, 7); ctx.fill();
    // estátuas-símbolo: disco de pedra na plataforma + símbolo a flutuar (acende com a sequência)
    const litIdx = (es.state === "mostra" || es.state === "entrada") ? esfingeShowLit(es.seq.length, es.showT) : -1;
    const litSym = litIdx >= 0 ? es.seq[litIdx] : -1;
    for (const st of L._estatuas || []) {
      const cx = st.x + st.w / 2;
      const lit = st.estatua === litSym;
      const fl = st._flashT > 0;
      ctx.fillStyle = "#6e5028"; // disco de pedra
      ctx.beginPath(); ctx.ellipse(cx, st.y + 3, 32, 7, 0, 0, 7); ctx.fill();
      ctx.fillStyle = lit || fl ? "#e8cf8f" : "#a87f4e";
      ctx.beginPath(); ctx.ellipse(cx, st.y + 1, 28, 5.6, 0, 0, 7); ctx.fill();
      if (lit || fl) drawGlow(cx, st.y - 26, 46, "rgba(255,220,120,.55)", 0.9);
      drawSymbolGlyph(st.estatua, cx, st.y - 26 + Math.sin(t * 3 + st.x) * 2.4, 14, lit || fl ? "#fff3c8" : "#3a2a14");
      if (fl) {
        ctx.strokeStyle = "rgba(255,240,180,.9)"; ctx.lineWidth = 2.6;
        ctx.beginPath(); ctx.arc(cx, st.y - 26, 24 + (0.4 - st._flashT) * 34, 0, 7); ctx.stroke();
      }
    }
    // runa de repetição no chão (↻ pulsante: repete os símbolos sem castigo)
    const runePulse = 0.6 + Math.abs(Math.sin(t * 3.4)) * 0.4;
    drawGlow(S.RUNE_X, S.FLOOR_Y - 16, 36, "rgba(255,226,122,.45)", runePulse);
    ctx.strokeStyle = `rgba(255,226,122,${runePulse})`; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.ellipse(S.RUNE_X, S.FLOOR_Y - 3, 26, 6, 0, 0, 7); ctx.stroke();
    ctx.fillStyle = "#ffe27a"; ctx.font = "bold 19px system-ui"; ctx.textAlign = "center";
    ctx.fillText("↻", S.RUNE_X, S.FLOOR_Y - 18 + Math.sin(t * 3.4) * 2);
    // telegrafia da onda: monte de areia a crescer no centro + ⚠
    if (es.state === "ondaAviso") {
      const u = 1 - Math.max(0, es.t) / S.WAVE_TELE;
      ctx.fillStyle = "#d9b96a";
      ctx.beginPath(); ctx.ellipse(480, S.FLOOR_Y - 2, 30 + u * 70, 6 + u * 16, 0, Math.PI, 0); ctx.fill();
      ctx.strokeStyle = `rgba(255,120,60,${0.5 + Math.sin(t * 12) * 0.3})`; ctx.lineWidth = 2.2;
      ctx.setLineDash([7, 6]);
      ctx.beginPath(); ctx.moveTo(20, S.FLOOR_Y - 2); ctx.lineTo(940, S.FLOOR_Y - 2); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = "#ffd54d"; ctx.font = "bold 22px system-ui"; ctx.textAlign = "center";
      ctx.fillText("⚠", 480, S.FLOOR_Y - 44 + Math.sin(t * 10) * 2);
    }
    ctx.save();
    if (morto) ctx.globalAlpha = Math.max(0.2, es.t / 1.8);
    // pedestal
    ctx.fillStyle = flash ? "#e8dcc8" : "#8a6a3b";
    ctx.beginPath(); ctx.moveTo(378, S.FLOOR_Y + sink); ctx.lineTo(396, 428 + sink); ctx.lineTo(564, 428 + sink); ctx.lineTo(582, S.FLOOR_Y + sink); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#6e5028"; roundRect(392, 436 + sink, 176, 8, 3); ctx.fill();
    // corpo de leão sentado
    const bg = ctx.createLinearGradient(400, 260 + sink, 400, 450 + sink);
    bg.addColorStop(0, flash ? "#f7ecd2" : "#d9b96a"); bg.addColorStop(0.6, flash ? "#e8d9b0" : "#b8934e"); bg.addColorStop(1, flash ? "#d9c89a" : "#8a6a3b");
    ctx.fillStyle = bg;
    ctx.beginPath(); // ancas e peito
    ctx.moveTo(398, 446 + sink);
    ctx.quadraticCurveTo(384, 386 + sink, 420, 344 + sink);
    ctx.quadraticCurveTo(438, 300 + sink, 442, 272 + sink);
    ctx.lineTo(518, 272 + sink);
    ctx.quadraticCurveTo(522, 300 + sink, 540, 344 + sink);
    ctx.quadraticCurveTo(576, 386 + sink, 562, 446 + sink);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "rgba(40,26,10,.45)"; ctx.lineWidth = 2.4; ctx.stroke();
    // patas dianteiras com garras
    ctx.fillStyle = flash ? "#e8d9b0" : "#c49a4e";
    roundRect(436, 366 + sink, 22, 76, 8); ctx.fill();
    roundRect(502, 366 + sink, 22, 76, 8); ctx.fill();
    ctx.fillStyle = "#8a6a3b";
    roundRect(432, 436 + sink, 30, 10, 4); ctx.fill();
    roundRect(498, 436 + sink, 30, 10, 4); ctx.fill();
    // núcleo-cristal no peito
    drawGlow(coreCx, coreCy + sink, aberto ? 110 : 46, aberto ? "rgba(255,220,110,.7)" : "rgba(255,170,80,.3)", aberto ? 0.95 : 0.5);
    ctx.fillStyle = aberto ? "#fff3c8" : "#8a6a4a";
    ctx.beginPath();
    ctx.moveTo(coreCx, core.y + sink); ctx.lineTo(coreCx + core.w / 2, coreCy + sink); ctx.lineTo(coreCx, core.y + core.h + sink); ctx.lineTo(coreCx - core.w / 2, coreCy + sink);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = aberto ? "#ffd54d" : "#6e5638";
    ctx.beginPath();
    ctx.moveTo(coreCx, core.y + 8 + sink); ctx.lineTo(coreCx + core.w / 2 - 8, coreCy + sink); ctx.lineTo(coreCx, core.y + core.h - 8 + sink); ctx.lineTo(coreCx - core.w / 2 + 8, coreCy + sink);
    ctx.closePath(); ctx.fill();
    if (aberto) { // anel de tempo da janela + ▼ pulsante de ensino
      const frac = Math.max(0, Math.min(1, es.t / S.OPEN_TIME));
      ctx.strokeStyle = "rgba(255,255,255,.9)"; ctx.lineWidth = 3.4; ctx.lineCap = "round";
      ctx.beginPath(); ctx.arc(coreCx, coreCy + sink, 44, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac); ctx.stroke();
      ctx.fillStyle = "#ffffff"; ctx.font = "bold 26px system-ui"; ctx.textAlign = "center";
      ctx.fillText("▼", coreCx, core.y - 14 + sink + Math.sin(t * 8) * 3.4);
    }
    // nemes (toucado listrado) + cabeça
    const headY = 240 + sink;
    ctx.fillStyle = flash ? "#e8dcc8" : "#c49a4e";
    ctx.beginPath(); // leque do nemes
    ctx.moveTo(480, headY - 44);
    ctx.quadraticCurveTo(524, headY - 40, 534, headY + 6);
    ctx.lineTo(544, headY + 62);
    ctx.lineTo(516, headY + 62);
    ctx.quadraticCurveTo(512, headY + 20, 506, headY - 6);
    ctx.lineTo(454, headY - 6);
    ctx.quadraticCurveTo(448, headY + 20, 444, headY + 62);
    ctx.lineTo(416, headY + 62);
    ctx.lineTo(426, headY + 6);
    ctx.quadraticCurveTo(436, headY - 40, 480, headY - 44);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "rgba(58,42,20,.5)"; ctx.lineWidth = 2; ctx.stroke();
    ctx.strokeStyle = "rgba(58,90,140,.65)"; ctx.lineWidth = 3; // riscas azuis do nemes
    for (let i = 0; i < 4; i++) {
      const yy = headY - 30 + i * 18;
      ctx.beginPath(); ctx.moveTo(438 + i * 2, yy); ctx.quadraticCurveTo(480, yy - 8, 522 - i * 2, yy); ctx.stroke();
    }
    // rosto sereno
    const fg = ctx.createRadialGradient(472, headY - 8, 4, 480, headY, 34);
    fg.addColorStop(0, flash ? "#fff7e0" : "#f2d89a"); fg.addColorStop(1, flash ? "#e8d9b0" : "#c49a4e");
    ctx.fillStyle = fg;
    ctx.beginPath(); ctx.ellipse(480, headY, 27, 34, 0, 0, 7); ctx.fill();
    ctx.fillStyle = "#f2c94c"; // uraeus (sol na testa)
    ctx.beginPath(); ctx.arc(480, headY - 38, 6, 0, 7); ctx.fill();
    ctx.strokeStyle = "#3a2a14"; ctx.lineWidth = 2.2; ctx.lineCap = "round";
    if (morto) { // olhos fechados para sempre
      ctx.beginPath(); ctx.moveTo(466, headY - 4); ctx.quadraticCurveTo(470, headY - 1, 474, headY - 4); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(486, headY - 4); ctx.quadraticCurveTo(490, headY - 1, 494, headY - 4); ctx.stroke();
    } else if (es.state === "ondaAviso" || es.state === "onda") { // sobrancelhas zangadas
      ctx.beginPath(); ctx.moveTo(464, headY - 12); ctx.lineTo(474, headY - 7); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(496, headY - 12); ctx.lineTo(486, headY - 7); ctx.stroke();
      ctx.fillStyle = "#3a2a14";
      ctx.beginPath(); ctx.arc(470, headY - 3, 2.6, 0, 7); ctx.arc(490, headY - 3, 2.6, 0, 7); ctx.fill();
    } else { // olhos serenos a olhar para a Faísca
      const look = es.face * 1.6;
      ctx.fillStyle = "#fff";
      ctx.beginPath(); ctx.ellipse(470, headY - 4, 4.6, 3.4, 0, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.ellipse(490, headY - 4, 4.6, 3.4, 0, 0, 7); ctx.fill();
      ctx.fillStyle = "#3a2a14";
      ctx.beginPath(); ctx.arc(470 + look, headY - 4, 2, 0, 7); ctx.arc(490 + look, headY - 4, 2, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.moveTo(464, headY - 11); ctx.quadraticCurveTo(470, headY - 13, 476, headY - 11); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(484, headY - 11); ctx.quadraticCurveTo(490, headY - 13, 496, headY - 11); ctx.stroke();
    }
    ctx.strokeStyle = "#3a2a14"; ctx.lineWidth = 2; // nariz e sorriso calmo
    ctx.beginPath(); ctx.moveTo(480, headY + 2); ctx.lineTo(478, headY + 10); ctx.stroke();
    ctx.beginPath(); ctx.arc(480, headY + 14, 7, 0.2 * Math.PI, 0.8 * Math.PI); ctx.stroke();
    ctx.restore();
    // display da sequência sobre a cabeça (repete em loop; acertados ficam dourados)
    if (!morto) {
      const len = es.seq.length;
      const dy = 148 + sink + Math.sin(t * 2.2) * 2;
      for (let i = 0; i < len; i++) {
        const sx = 480 + (i - (len - 1) / 2) * 46;
        const done = i < es.progress || aberto;
        const lit = i === litIdx;
        const shake = (es.state === "ondaAviso" || es.state === "onda") ? Math.sin(t * 22 + i * 2) * 2 : 0;
        ctx.fillStyle = done ? "rgba(242,201,76,.95)" : lit ? "rgba(255,243,200,.95)" : "rgba(40,26,10,.55)";
        ctx.beginPath(); ctx.arc(sx + shake, dy, lit ? 19 : 17, 0, 7); ctx.fill();
        ctx.strokeStyle = done || lit ? "#fff3c8" : "rgba(232,207,143,.7)"; ctx.lineWidth = 2.2; ctx.stroke();
        if (lit) drawGlow(sx, dy, 30, "rgba(255,220,120,.6)", 0.9);
        drawSymbolGlyph(es.seq[i], sx + shake, dy, 11, done ? "#5a3a12" : lit ? "#8a5a2b" : "#e8cf8f");
      }
      if (es.state === "mostra" || es.state === "entrada") { // seta de leitura por baixo do display
        ctx.fillStyle = "rgba(255,243,200,.85)"; ctx.font = "bold 13px system-ui"; ctx.textAlign = "center";
        ctx.fillText("▼", 480, dy + 30 + Math.abs(Math.sin(t * 4)) * 3);
      }
    }
  }
  function drawEsfingeWave(t) { // cristas da onda de areia (por cima do jogador, bem visíveis)
    const es = G.esfinge;
    if (!es || es.state !== "onda") return;
    const S = SPHINX;
    for (const w of es.waves) {
      const x = w.x, y = S.FLOOR_Y;
      drawGlow(x + S.WAVE_W / 2, y - S.WAVE_H / 2, 60, "rgba(232,207,143,.4)", 0.7);
      const grd = ctx.createLinearGradient(x, y - S.WAVE_H, x, y);
      grd.addColorStop(0, "#f7e3ac"); grd.addColorStop(0.55, "#e0bd72"); grd.addColorStop(1, "#c49a4e");
      ctx.fillStyle = grd;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + S.WAVE_W * 0.3, y - S.WAVE_H - 8, x + S.WAVE_W * 0.55, y - S.WAVE_H * 0.7);
      ctx.quadraticCurveTo(x + S.WAVE_W * 0.8, y - S.WAVE_H * 0.4, x + S.WAVE_W, y);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "rgba(255,248,220,.9)"; ctx.lineWidth = 2.6; ctx.lineCap = "round"; // crista clara
      ctx.beginPath();
      ctx.moveTo(x + 6, y - S.WAVE_H * 0.55);
      ctx.quadraticCurveTo(x + S.WAVE_W * 0.35, y - S.WAVE_H - 4, x + S.WAVE_W * 0.6, y - S.WAVE_H * 0.62);
      ctx.stroke();
      ctx.fillStyle = "rgba(255,240,200,.85)"; // spray de areia
      for (let i = 0; i < 4; i++) {
        const sx = x + 10 + i * (S.WAVE_W - 20) / 3 + Math.sin(t * 9 + i * 7 + w.dir) * 3;
        const sy = y - S.WAVE_H - 6 - mod(t * 60 + i * 23, 18);
        ctx.beginPath(); ctx.arc(sx, sy, 2, 0, 7); ctx.fill();
      }
    }
  }
  function drawSerafim(t) {
    const sf = G.serafim;
    if (!sf) return;
    const S = SERAPHIM, L = G.level;
    const morto = sf.state === "morto";
    const aberto = sf.state === "aberto";
    const core = aberto ? S.CORE : { x: S.CORE.x, y: sf.coreY, w: S.CORE.w, h: S.CORE_CLOSED_H };
    const coreCx = 480, coreCy = core.y + core.h / 2;
    const fade = morto ? Math.max(0.2, sf.t / 1.8) : 1;
    const flash = sf.flashT > 0;
    const cols = ["#f2c94c", "#eb5757", "#56ccf2"]; // grave, médio, agudo
    // sombra no chão
    ctx.fillStyle = "rgba(20,12,30,.35)";
    ctx.beginPath(); ctx.ellipse(480, S.FLOOR_Y + 4, 130, 8, 0, 0, 7); ctx.fill();
    // plataformas-sino: sino dourado a flutuar (acende com a melodia)
    const litIdx = sf.state === "mostra" ? seraphimShowLit(sf.melody.length, sf.showT) : -1;
    const litSym = litIdx >= 0 ? sf.melody[litIdx] : -1;
    for (const st of L._sinosArena || []) {
      const bell = S.BELLS.find((b) => b.sym === st.sino);
      const cx = bell.x;
      const lit = st.sino === litSym;
      const fl = st._flashT > 0;
      ctx.fillStyle = "#6e5028";
      ctx.beginPath(); ctx.ellipse(cx, st.y + 3, 30, 6.6, 0, 0, 7); ctx.fill();
      ctx.fillStyle = lit || fl ? "#ffe9a8" : "#a87f4e";
      ctx.beginPath(); ctx.ellipse(cx, st.y + 1, 26, 5.2, 0, 0, 7); ctx.fill();
      if (lit || fl) drawGlow(cx, st.y - 26, 46, "rgba(255,240,190,.55)", 0.9);
      ctx.save(); ctx.translate(cx, st.y - 26 + Math.sin(t * 3 + st.x) * 2.2);
      if (fl) ctx.rotate(Math.sin(t * 26) * 0.16);
      ctx.fillStyle = lit || fl ? "#fff3c8" : cols[st.sino];
      ctx.beginPath(); ctx.arc(0, 0, 12, Math.PI, 0); ctx.fill();
      ctx.fillRect(-14, 0, 28, 5);
      ctx.beginPath(); ctx.arc(0, 8, 3.4, 0, 7); ctx.fill();
      ctx.restore();
      if (fl) {
        ctx.strokeStyle = "rgba(255,240,180,.9)"; ctx.lineWidth = 2.6;
        ctx.beginPath(); ctx.arc(cx, st.y - 26, 22 + (0.4 - st._flashT) * 34, 0, 7); ctx.stroke();
      }
      // progresso: sinos já tocados ganham uma nota acesa por cima
      const done = sf.state === "mostra" && sf.melody.slice(0, sf.progress).includes(st.sino);
      if (done) drawNoteGlyph(cx - 4, st.y - 52, 9, "#fff3c8");
    }
    // runa de repetição no chão (↻ pulsante: repete a melodia sem castigo)
    const runePulse = 0.6 + Math.abs(Math.sin(t * 3.4)) * 0.4;
    drawGlow(S.RUNE_X, S.FLOOR_Y - 16, 36, "rgba(255,240,190,.45)", runePulse);
    ctx.strokeStyle = `rgba(255,240,190,${runePulse})`; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.ellipse(S.RUNE_X, S.FLOOR_Y - 3, 26, 6, 0, 0, 7); ctx.stroke();
    ctx.fillStyle = "#ffe9a8"; ctx.font = "bold 19px system-ui"; ctx.textAlign = "center";
    ctx.fillText("↻", S.RUNE_X, S.FLOOR_Y - 18 + Math.sin(t * 3.4) * 2);
    // telegrafia da rajada: colunas marcadas no chão + ⚠ (o vão seguro vê-se)
    if (sf.state === "rajadaAviso") {
      const u = 1 - Math.max(0, sf.t) / S.VOLLEY_TELE;
      ctx.fillStyle = `rgba(235,87,87,${0.16 + u * 0.22})`;
      for (const i of sf.volleyPattern) ctx.fillRect(S.VOLLEY_SLOTS[i] - S.VOLLEY_W / 2, S.VOLLEY_TOP, S.VOLLEY_W, S.FLOOR_Y - S.VOLLEY_TOP);
      ctx.strokeStyle = `rgba(255,120,60,${0.5 + Math.sin(t * 12) * 0.3})`; ctx.lineWidth = 2.2; ctx.setLineDash([7, 6]);
      for (const i of sf.volleyPattern) {
        ctx.beginPath(); ctx.moveTo(S.VOLLEY_SLOTS[i] - S.VOLLEY_W / 2, S.FLOOR_Y - 2); ctx.lineTo(S.VOLLEY_SLOTS[i] + S.VOLLEY_W / 2, S.FLOOR_Y - 2); ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.fillStyle = "#ffd54d"; ctx.font = "bold 22px system-ui"; ctx.textAlign = "center";
      ctx.fillText("⚠", 480, S.VOLLEY_TOP - 16 + Math.sin(t * 10) * 2);
    }
    // telegrafia da onda: luz a crescer nas bordas + ⚠
    if (sf.state === "ondaAviso") {
      const u = 1 - Math.max(0, sf.t) / S.WAVE_TELE;
      ctx.fillStyle = `rgba(255,240,190,${0.2 + u * 0.35})`;
      ctx.beginPath(); ctx.ellipse(6, S.FLOOR_Y - 4, 16 + u * 44, 8 + u * 22, 0, Math.PI * 1.5, Math.PI * 0.5); ctx.fill();
      ctx.beginPath(); ctx.ellipse(954, S.FLOOR_Y - 4, 16 + u * 44, 8 + u * 22, 0, Math.PI * 0.5, Math.PI * 1.5); ctx.fill();
      ctx.strokeStyle = `rgba(255,180,80,${0.5 + Math.sin(t * 12) * 0.3})`; ctx.lineWidth = 2.2; ctx.setLineDash([7, 6]);
      ctx.beginPath(); ctx.moveTo(20, S.FLOOR_Y - 2); ctx.lineTo(940, S.FLOOR_Y - 2); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = "#ffd54d"; ctx.font = "bold 22px system-ui"; ctx.textAlign = "center";
      ctx.fillText("⚠", 480, S.FLOOR_Y - 44 + Math.sin(t * 10) * 2);
    }
    ctx.save();
    ctx.globalAlpha = fade;
    // corpo do serafim: túnica luminosa a flutuar sobre o estrado
    const bobY = Math.sin(t * 1.8) * 5;
    const bodyY = sf.coreY + 30 + bobY;
    // seis asas (três pares) a bater devagar
    for (const sgn of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const flap = Math.sin(t * 3.2 + i * 0.7) * 0.12;
        ctx.save();
        ctx.translate(480 + sgn * 26, bodyY - 30 + i * 16);
        ctx.rotate(sgn * (0.5 + i * 0.3 + flap));
        const wg = ctx.createLinearGradient(0, 0, sgn * 110, 0);
        wg.addColorStop(0, flash ? "#ffffff" : "#fff6da"); wg.addColorStop(1, "rgba(255,220,180,.25)");
        ctx.fillStyle = wg;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(sgn * 70, -26 - i * 6, sgn * (118 - i * 14), -6 + i * 10);
        ctx.quadraticCurveTo(sgn * 70, 12 + i * 4, 0, 14);
        ctx.closePath(); ctx.fill();
        ctx.restore();
      }
    }
    // túnica
    const bg = ctx.createLinearGradient(440, bodyY - 60, 440, bodyY + 110);
    bg.addColorStop(0, flash ? "#ffffff" : "#fff3d6"); bg.addColorStop(0.55, flash ? "#ffe9f4" : "#ffd9ec"); bg.addColorStop(1, flash ? "#f7e3f0" : "#e8a8d0");
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.moveTo(480, bodyY - 64);
    ctx.quadraticCurveTo(430, bodyY - 30, 434, bodyY + 30);
    ctx.quadraticCurveTo(436, bodyY + 84, 452, bodyY + 108);
    ctx.quadraticCurveTo(466, bodyY + 92, 480, bodyY + 110);
    ctx.quadraticCurveTo(494, bodyY + 92, 508, bodyY + 108);
    ctx.quadraticCurveTo(524, bodyY + 84, 526, bodyY + 30);
    ctx.quadraticCurveTo(530, bodyY - 30, 480, bodyY - 64);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "rgba(120,70,110,.4)"; ctx.lineWidth = 2.2; ctx.stroke();
    // rosto sereno
    ctx.fillStyle = "#fff6da";
    ctx.beginPath(); ctx.arc(480, bodyY - 62, 17, 0, 7); ctx.fill();
    ctx.fillStyle = "#5a3a6e";
    ctx.beginPath(); ctx.arc(474, bodyY - 64, 1.9, 0, 7); ctx.arc(486, bodyY - 64, 1.9, 0, 7); ctx.fill();
    ctx.strokeStyle = "#5a3a6e"; ctx.lineWidth = 1.8; ctx.lineCap = "round";
    ctx.beginPath(); ctx.arc(480, bodyY - 56, 5, 0.3, Math.PI - 0.3); ctx.stroke();
    // núcleo-halo: anel dourado; aberto brilha com ▼ pulsante e anel de tempo
    drawGlow(coreCx, coreCy, aberto ? 120 : 48, aberto ? "rgba(255,240,160,.75)" : "rgba(255,220,150,.3)", aberto ? 0.95 : 0.5);
    ctx.strokeStyle = aberto ? "#ffe27a" : "#a88a5e"; ctx.lineWidth = aberto ? 6 : 4.4;
    ctx.beginPath(); ctx.ellipse(coreCx, coreCy, core.w / 2, core.h / 2, 0, 0, 7); ctx.stroke();
    ctx.strokeStyle = aberto ? "#fff3c8" : "#8a6a4a"; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.ellipse(coreCx, coreCy, core.w / 2 - 7, core.h / 2 - 7, 0, 0, 7); ctx.stroke();
    ctx.fillStyle = aberto ? "#fffbe8" : "#6e5638";
    ctx.beginPath(); ctx.arc(coreCx, coreCy, 8, 0, 7); ctx.fill();
    if (aberto) {
      const u = Math.max(0, sf.t) / S.OPEN_TIME;
      ctx.strokeStyle = "#fff3c8"; ctx.lineWidth = 3.4;
      ctx.beginPath(); ctx.arc(coreCx, coreCy, 40, -Math.PI / 2, -Math.PI / 2 + u * Math.PI * 2); ctx.stroke();
      ctx.fillStyle = "#fff3c8"; ctx.font = "bold 24px system-ui"; ctx.textAlign = "center";
      ctx.fillText("▼", coreCx, core.y - 14 + Math.sin(t * 6) * 3);
    }
    // melodia acima da cabeça: notas acendem em ordem (repetível sem castigo)
    if (sf.state === "mostra") {
      const n = sf.melody.length;
      const x0 = 480 - ((n - 1) * 34) / 2;
      for (let i = 0; i < n; i++) {
        const nx = x0 + i * 34, ny = bodyY - 104 + Math.sin(t * 2.4 + i) * 2;
        const lit = i === litIdx;
        const done = i < sf.progress;
        if (lit) drawGlow(nx, ny, 26, "rgba(255,240,190,.6)", 0.9);
        drawNoteGlyph(nx - 4, ny, lit ? 13 : 10.5, done ? "#a8e063" : lit ? "#fff3c8" : cols[sf.melody[i]]);
      }
    }
    ctx.restore();
  }
  function drawSerafimNotes(t) { // notas da rajada e ondas do coro (por cima, bem visíveis)
    const sf = G.serafim;
    if (!sf) return;
    const S = SERAPHIM;
    for (const n of sf.notes) {
      drawGlow(n.x, n.y + S.NOTE_H / 2, 30, "rgba(255,200,160,.5)", 0.8);
      drawNoteGlyph(n.x - 5, n.y + S.NOTE_H - 4, 12, "#eb5757");
    }
    for (const w of sf.waves) {
      const x0 = w.x, x1 = w.x + S.WAVE_W;
      ctx.fillStyle = "rgba(255,240,190,.85)";
      ctx.beginPath();
      ctx.moveTo(x0, S.FLOOR_Y);
      ctx.quadraticCurveTo(x0 + S.WAVE_W * 0.25, S.FLOOR_Y - S.WAVE_H - Math.sin(t * 9 + w.x * 0.05) * 3, x0 + S.WAVE_W / 2, S.FLOOR_Y - S.WAVE_H * 0.72);
      ctx.quadraticCurveTo(x0 + S.WAVE_W * 0.75, S.FLOOR_Y - S.WAVE_H - Math.cos(t * 9 + w.x * 0.05) * 3, x1, S.FLOOR_Y);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "#fff3c8"; ctx.lineWidth = 2.4; ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x0 + 8, S.FLOOR_Y - 8);
      ctx.quadraticCurveTo(x0 + S.WAVE_W / 2, S.FLOOR_Y - S.WAVE_H + 4, x1 - 8, S.FLOOR_Y - 8);
      ctx.stroke();
      drawNoteGlyph(x0 + S.WAVE_W / 2 - 4, S.FLOOR_Y - S.WAVE_H * 0.55, 8, "#b8862e");
    }
  }
  function drawSerafimBar() {
    const sf = G.serafim;
    if (!sf || G.screen !== "game") return;
    const w = 430, x = (VW - w) / 2, y = 12;
    ctx.fillStyle = "rgba(38,24,52,.6)"; roundRect(x - 10, y - 4, w + 20, 44, 12); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.font = "bold 14px system-ui"; ctx.textAlign = "center";
    ctx.fillText(T("serafimName"), VW / 2, y + 13);
    ctx.fillStyle = "rgba(255,255,255,.2)"; roundRect(x, y + 19, w, 13, 6); ctx.fill();
    const grad = ctx.createLinearGradient(x, 0, x + w, 0);
    grad.addColorStop(0, "#ffe9a8"); grad.addColorStop(1, "#e8a8d0");
    ctx.fillStyle = grad;
    if (sf.barW > 0.01) { roundRect(x, y + 19, Math.max(12, w * sf.barW), 13, 6); ctx.fill(); }
    ctx.strokeStyle = "rgba(38,24,52,.6)"; ctx.lineWidth = 1.6;
    for (let i = 1; i < 6; i++) { ctx.beginPath(); ctx.moveTo(x + (w / 6) * i, y + 19); ctx.lineTo(x + (w / 6) * i, y + 32); ctx.stroke(); }
    const msg = sf.msgT > 0 ? T(sf.msgKey) : (sf.stomps === 0 && !sf.dead ? T("serafimHint") : "");
    if (msg) {
      ctx.font = "bold 15px system-ui";
      const mw = ctx.measureText(msg).width + 28;
      ctx.fillStyle = "rgba(255,246,222,.94)"; roundRect((VW - mw) / 2, y + 48, mw, 30, 9); ctx.fill();
      ctx.strokeStyle = "#c9a35f"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "#5a3a12"; ctx.fillText(msg, VW / 2, y + 68);
    }
  }
  function drawEsfingeBar() {
    const es = G.esfinge;
    if (!es) { drawSerafimBar(); return; }
    if (G.screen !== "game") return;
    const w = 430, x = (VW - w) / 2, y = 12;
    ctx.fillStyle = "rgba(32,20,10,.6)"; roundRect(x - 10, y - 4, w + 20, 44, 12); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.font = "bold 14px system-ui"; ctx.textAlign = "center";
    ctx.fillText(T("esfingeName"), VW / 2, y + 13);
    ctx.fillStyle = "rgba(255,255,255,.2)"; roundRect(x, y + 19, w, 13, 6); ctx.fill();
    const grad = ctx.createLinearGradient(x, 0, x + w, 0);
    grad.addColorStop(0, "#ffe27a"); grad.addColorStop(1, "#e08a3d");
    ctx.fillStyle = grad;
    if (es.barW > 0.01) { roundRect(x, y + 19, Math.max(12, w * es.barW), 13, 6); ctx.fill(); }
    ctx.strokeStyle = "rgba(32,20,10,.6)"; ctx.lineWidth = 1.6;
    for (let i = 1; i < 6; i++) { ctx.beginPath(); ctx.moveTo(x + (w / 6) * i, y + 19); ctx.lineTo(x + (w / 6) * i, y + 32); ctx.stroke(); }
    const msg = es.msgT > 0 ? T(es.msgKey) : (!es.stompedOnce && !es.dead ? T("esfingeHint") : "");
    if (msg) {
      ctx.font = "bold 15px system-ui";
      const mw = ctx.measureText(msg).width + 28;
      ctx.fillStyle = "rgba(255,243,214,.94)"; roundRect((VW - mw) / 2, y + 48, mw, 30, 9); ctx.fill();
      ctx.strokeStyle = "#c9a35f"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "#5a3a12"; ctx.fillText(msg, VW / 2, y + 68);
    }
  }
  function drawReflexoBar() {
    const rf = G.reflexo;
    if (!rf) { drawEsfingeBar(); return; }
    if (G.screen !== "game") return;
    const w = 430, x = (VW - w) / 2, y = 12;
    ctx.fillStyle = "rgba(16,12,38,.6)"; roundRect(x - 10, y - 4, w + 20, 44, 12); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.font = "bold 14px system-ui"; ctx.textAlign = "center";
    ctx.fillText(T("reflexoName"), VW / 2, y + 13);
    ctx.fillStyle = "rgba(255,255,255,.2)"; roundRect(x, y + 19, w, 13, 6); ctx.fill();
    const grad = ctx.createLinearGradient(x, 0, x + w, 0);
    grad.addColorStop(0, "#e8eefc"); grad.addColorStop(1, "#b06ae0");
    ctx.fillStyle = grad;
    if (rf.barW > 0.01) { roundRect(x, y + 19, Math.max(12, w * rf.barW), 13, 6); ctx.fill(); }
    ctx.strokeStyle = "rgba(16,12,38,.6)"; ctx.lineWidth = 1.6;
    for (let i = 1; i < 5; i++) { ctx.beginPath(); ctx.moveTo(x + (w / 5) * i, y + 19); ctx.lineTo(x + (w / 5) * i, y + 32); ctx.stroke(); }
    const msg = rf.msgT > 0 ? T(rf.msgKey) : (!rf.stompedOnce && !rf.dead ? T("reflexoHint") : "");
    if (msg) {
      ctx.font = "bold 15px system-ui";
      const mw = ctx.measureText(msg).width + 28;
      ctx.fillStyle = "rgba(255,243,214,.94)"; roundRect((VW - mw) / 2, y + 48, mw, 30, 9); ctx.fill();
      ctx.strokeStyle = "#c9a35f"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "#5a3a12"; ctx.fillText(msg, VW / 2, y + 68);
    }
  }

  function drawColossusSparks(t) { // marcas de telegrafia + faíscas a cair (por cima do jogador)
    const co = G.colossus;
    if (!co) return;
    const C = COLOSSUS;
    if (co.state === "sparkWarn") {
      for (const s of co.sparks) {
        ctx.strokeStyle = `rgba(255,120,60,${0.55 + Math.sin(t * 12) * 0.3})`; ctx.lineWidth = 2;
        ctx.setLineDash([5, 6]);
        ctx.beginPath(); ctx.moveTo(s.x, C.SPARK_Y); ctx.lineTo(s.x, C.FLOOR_Y); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = "#ff8a3d"; ctx.font = "bold 16px system-ui"; ctx.textAlign = "center";
        ctx.fillText("✕", s.x, C.FLOOR_Y - 8);
        drawGlow(s.x, C.SPARK_Y, 20, "rgba(255,210,110,.6)", 0.8);
      }
    }
    if (co.state === "sparks") {
      for (const s of co.sparks) {
        if (!s.falling) continue;
        drawGlow(s.x, s.y, 30, "rgba(255,200,90,.65)", 0.9);
        ctx.strokeStyle = "rgba(255,180,80,.7)"; ctx.lineWidth = 3; ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(s.x, s.y - 26); ctx.lineTo(s.x, s.y); ctx.stroke();
        ctx.fillStyle = "#fff3c8"; starGlyph(s.x, s.y, C.SPARK_R, t * 6); ctx.fill();
        ctx.fillStyle = "#ffd54d"; starGlyph(s.x, s.y, C.SPARK_R * 0.6, t * 6 + 0.4); ctx.fill();
      }
    }
  }
  function drawColossus(t) {
    const co = G.colossus;
    if (!co) return;
    const C = COLOSSUS, p = G.player;
    const morto = co.state === "morto";
    const kneel = co.state === "kneel";
    const sink = morto ? (1.8 - Math.max(0, co.t)) * 10 : 0;
    const drop = (kneel ? 26 : 0) + sink + Math.sin(co.bob * 1.6) * 2;
    const flash = co.flashT > 0;
    const core = colossusCoreBox(kneel);
    const coreCx = 480, coreCy = core.y + core.h / 2;
    // sombra no chão
    ctx.fillStyle = "rgba(12,8,6,.35)";
    ctx.beginPath(); ctx.ellipse(480, C.FLOOR_Y + 4, 130, 8, 0, 0, 7); ctx.fill();
    ctx.save();
    if (morto) ctx.globalAlpha = Math.max(0.2, co.t / 1.8);
    // pernas de ferro (atrás da bigorna, espreitam dos lados)
    ctx.fillStyle = flash ? "#d8dee8" : "#4c545f";
    roundRect(392, 372 + drop * 0.4, 30, 88, 8); ctx.fill();
    roundRect(538, 372 + drop * 0.4, 30, 88, 8); ctx.fill();
    ctx.fillStyle = "#39414c";
    roundRect(386, 446, 42, 14, 5); ctx.fill(); roundRect(532, 446, 42, 14, 5); ctx.fill();
    // torso maciço
    const tg = ctx.createLinearGradient(400, 180 + drop, 400, 400 + drop);
    tg.addColorStop(0, flash ? "#eef2f8" : "#8a95a5"); tg.addColorStop(0.55, flash ? "#d8dee8" : "#626e7d"); tg.addColorStop(1, flash ? "#c2cad6" : "#48545f");
    ctx.fillStyle = tg;
    ctx.beginPath();
    ctx.moveTo(412, 398 + drop); ctx.lineTo(402, 250 + drop); ctx.quadraticCurveTo(404, 196 + drop, 448, 186 + drop);
    ctx.lineTo(512, 186 + drop); ctx.quadraticCurveTo(556, 196 + drop, 558, 250 + drop);
    ctx.lineTo(548, 398 + drop); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "rgba(16,12,10,.5)"; ctx.lineWidth = 2.6; ctx.stroke();
    // placas do peito + rebites
    ctx.strokeStyle = "rgba(20,16,12,.4)"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(404, 268 + drop); ctx.lineTo(556, 268 + drop); ctx.moveTo(480, 190 + drop); ctx.lineTo(480, 262 + drop); ctx.stroke();
    ctx.fillStyle = "#39414c";
    for (const [rx, ry] of [[420, 210], [540, 210], [420, 250], [540, 250], [430, 380], [530, 380]]) { ctx.beginPath(); ctx.arc(rx, ry + drop, 3.4, 0, 7); ctx.fill(); }
    // núcleo-estrela no peito
    drawGlow(coreCx, coreCy, kneel ? 120 : 56, kneel ? "rgba(255,220,110,.7)" : "rgba(255,150,70,.35)", kneel ? 0.95 : 0.55);
    ctx.fillStyle = kneel ? "#fff3c8" : "#8a6a4a";
    starGlyph(coreCx, coreCy, kneel ? 30 : 20, kneel ? t * 2.2 : 0.3); ctx.fill();
    ctx.fillStyle = kneel ? "#ffd54d" : "#6e5638";
    starGlyph(coreCx, coreCy, kneel ? 20 : 13, kneel ? t * 2.2 + 0.4 : 0.3); ctx.fill();
    if (kneel) { // anel de tempo da janela + ▼ pulsante de ensino
      const frac = Math.max(0, Math.min(1, co.kneelT / C.OPEN_TIME));
      ctx.strokeStyle = "rgba(255,255,255,.9)"; ctx.lineWidth = 3.4; ctx.lineCap = "round";
      ctx.beginPath(); ctx.arc(coreCx, coreCy, 42, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac); ctx.stroke();
      ctx.fillStyle = "#ffffff"; ctx.font = "bold 24px system-ui"; ctx.textAlign = "center";
      ctx.fillText("▼", coreCx, core.y - 14 + Math.sin(t * 8) * 3.4);
    }
    // cabeça com olhos de brasa
    ctx.fillStyle = flash ? "#eef2f8" : "#77828f";
    roundRect(446, 138 + drop, 68, 50, 12); ctx.fill();
    ctx.strokeStyle = "rgba(16,12,10,.5)"; ctx.lineWidth = 2.4; ctx.stroke();
    ctx.fillStyle = "#5a4636"; // coroa de chaminés
    for (const dx of [-20, 0, 20]) { ctx.beginPath(); ctx.moveTo(480 + dx - 7, 140 + drop); ctx.lineTo(480 + dx, 124 + drop); ctx.lineTo(480 + dx + 7, 140 + drop); ctx.fill(); }
    if (morto) {
      ctx.strokeStyle = "#241522"; ctx.lineWidth = 2.6; ctx.lineCap = "round";
      for (const ex of [466, 494]) { ctx.beginPath(); ctx.moveTo(ex - 4, 156 + drop); ctx.lineTo(ex + 4, 164 + drop); ctx.moveTo(ex + 4, 156 + drop); ctx.lineTo(ex - 4, 164 + drop); ctx.stroke(); }
    } else {
      drawGlow(480, 160 + drop, 34, "rgba(255,150,70,.5)", 0.7);
      ctx.fillStyle = kneel ? "#ffffff" : "#ffb03d";
      ctx.beginPath(); ctx.arc(466 + co.face * 2, 160 + drop, 4.6, 0, 7); ctx.arc(494 + co.face * 2, 160 + drop, 4.6, 0, 7); ctx.fill();
      ctx.strokeStyle = "#241522"; ctx.lineWidth = 2.8; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(458, 150 + drop); ctx.lineTo(472, 154 + drop); ctx.moveTo(502, 150 + drop); ctx.lineTo(488, 154 + drop); ctx.stroke();
    }
    ctx.fillStyle = "#241522"; roundRect(468, 174 + drop, 24, 7, 3); ctx.fill();
    // braço do punho (telegrafia + martelada) ou braços em repouso
    const fistRect = colossusFistRect(co);
    const fistSide = co.fist ? (co.fist.x < 480 ? -1 : 1) : 0;
    for (const side of [-1, 1]) {
      const sx = 480 + side * 72, sy = 220 + drop;
      if (co.fist && side === fistSide) {
        const fx = co.fist.x;
        const fy = co.state === "fistWarn" ? 210 + drop : fistRect.y + 20;
        ctx.strokeStyle = flash ? "#d8dee8" : "#626e7d"; ctx.lineWidth = 22; ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(sx, sy); ctx.quadraticCurveTo(sx + side * 46, 240 + drop, fx, fy); ctx.stroke();
      } else {
        ctx.strokeStyle = flash ? "#d8dee8" : "#626e7d"; ctx.lineWidth = 22; ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(sx, sy); ctx.quadraticCurveTo(sx + side * 30, 300 + drop, sx + side * 18, 356 + drop); ctx.stroke();
        ctx.fillStyle = "#48545f"; ctx.beginPath(); ctx.arc(sx + side * 18, 362 + drop, 15, 0, 7); ctx.fill();
      }
    }
    if (co.state === "fistWarn" && co.fist) { // sombra marcada + aviso
      const fx = co.fist.x;
      ctx.fillStyle = `rgba(255,70,40,${0.3 + Math.sin(t * 12) * 0.12})`;
      roundRect(fx - C.FIST_W / 2, C.FLOOR_Y - 6, C.FIST_W, 10, 5); ctx.fill();
      ctx.strokeStyle = "rgba(255,120,60,.9)"; ctx.lineWidth = 2;
      ctx.strokeRect(fx - C.FIST_W / 2, C.FLOOR_Y - 6, C.FIST_W, 10);
      ctx.fillStyle = "#ffffff"; ctx.font = "bold 20px system-ui"; ctx.textAlign = "center";
      ctx.fillText("⚠", fx, C.FLOOR_Y - 16 + Math.sin(t * 10) * 2.4);
      ctx.fillStyle = "#48545f"; // punho erguido a tremer
      const sh = Math.sin(t * 30) * 2;
      roundRect(fx - C.FIST_W / 2 + sh, 170 + drop, C.FIST_W, 56, 12); ctx.fill();
      ctx.fillStyle = "#ffb066"; roundRect(fx - C.FIST_W / 2 + 8 + sh, 214 + drop, C.FIST_W - 16, 8, 3); ctx.fill();
    }
    if (co.state === "fistSlam" && fistRect) {
      ctx.fillStyle = "rgba(12,8,6,.35)";
      roundRect(fistRect.x - 4, C.FLOOR_Y - 4, fistRect.w + 8, 8, 4); ctx.fill();
      const fg = ctx.createLinearGradient(fistRect.x, fistRect.y, fistRect.x, fistRect.y + fistRect.h);
      fg.addColorStop(0, flash ? "#eef2f8" : "#8a95a5"); fg.addColorStop(1, flash ? "#c2cad6" : "#48545f");
      ctx.fillStyle = fg; roundRect(fistRect.x, fistRect.y, fistRect.w, fistRect.h, 14); ctx.fill();
      ctx.strokeStyle = "rgba(16,12,10,.5)"; ctx.lineWidth = 2.4; ctx.stroke();
      ctx.fillStyle = "#ffb066"; roundRect(fistRect.x + 8, fistRect.y + fistRect.h - 16, fistRect.w - 16, 9, 3); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.4)"; roundRect(fistRect.x + 6, fistRect.y + 5, fistRect.w - 12, 5, 2); ctx.fill();
    }
    ctx.restore();
    // foles nas prateleiras (estado bombeado + ▼ de ensino)
    for (const b of co.bellows) {
      const lit = b.litT > 0;
      const squeeze = lit ? 0.82 + Math.sin(t * 10) * 0.05 : 1;
      ctx.save(); ctx.translate(b.x, b.y); ctx.scale(1, squeeze);
      if (lit) drawGlow(0, -14, 52, "rgba(255,170,80,.65)", 0.9);
      ctx.fillStyle = "#8a5a3b"; // fole de madeira/couro
      ctx.beginPath(); ctx.moveTo(-30, 0); ctx.lineTo(-20, -24); ctx.lineTo(20, -24); ctx.lineTo(30, 0); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "#5d3a22"; ctx.lineWidth = 2;
      for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(-24 + i * 3, -6 - i * 6); ctx.lineTo(24 - i * 3, -6 - i * 6); ctx.stroke(); }
      ctx.fillStyle = lit ? "#ffd54d" : "#c8b8a8"; roundRect(-22, -30, 44, 8, 3); ctx.fill(); // tábua superior
      ctx.fillStyle = "#39414c"; ctx.beginPath(); ctx.moveTo(26, -4); ctx.lineTo(40, -2); ctx.lineTo(26, 2); ctx.fill(); // bocal
      ctx.restore();
      if (lit) { // anel do tempo aceso
        const frac = Math.max(0, Math.min(1, b.litT / C.BELLOWS_TIME));
        ctx.strokeStyle = "rgba(255,213,77,.95)"; ctx.lineWidth = 3; ctx.lineCap = "round";
        ctx.beginPath(); ctx.arc(b.x, b.y - 16, 24, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac); ctx.stroke();
      } else if (!morto && co.state !== "kneel") {
        ctx.fillStyle = "#ffffff"; ctx.font = "bold 17px system-ui"; ctx.textAlign = "center";
        ctx.fillText("▼", b.x, b.y - 42 + Math.sin(t * 7 + b.x) * 3);
      }
    }
  }
  function drawColossusBar() {
    const co = G.colossus;
    if (!co) { drawReflexoBar(); return; }
    if (G.screen !== "game") return;
    const w = 430, x = (VW - w) / 2, y = 12;
    ctx.fillStyle = "rgba(20,12,8,.6)"; roundRect(x - 10, y - 4, w + 20, 44, 12); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.font = "bold 14px system-ui"; ctx.textAlign = "center";
    ctx.fillText(T("colossusName"), VW / 2, y + 13);
    ctx.fillStyle = "rgba(255,255,255,.2)"; roundRect(x, y + 19, w, 13, 6); ctx.fill();
    const grad = ctx.createLinearGradient(x, 0, x + w, 0);
    grad.addColorStop(0, "#ffe27a"); grad.addColorStop(1, "#ff8a3d");
    ctx.fillStyle = grad;
    if (co.barW > 0.01) { roundRect(x, y + 19, Math.max(12, w * co.barW), 13, 6); ctx.fill(); }
    ctx.strokeStyle = "rgba(20,12,8,.6)"; ctx.lineWidth = 1.6;
    for (let i = 1; i < 6; i++) { ctx.beginPath(); ctx.moveTo(x + (w / 6) * i, y + 19); ctx.lineTo(x + (w / 6) * i, y + 32); ctx.stroke(); }
    const msg = co.msgT > 0 ? T(co.msgKey) : (!co.stompedOnce && !co.dead ? T("colossusHint") : "");
    if (msg) {
      ctx.font = "bold 15px system-ui";
      const tw = ctx.measureText(msg).width;
      ctx.fillStyle = "rgba(20,12,8,.6)"; roundRect(VW / 2 - tw / 2 - 10, y + 44, tw + 20, 24, 8); ctx.fill();
      ctx.fillStyle = "#ffe9c8"; ctx.fillText(msg, VW / 2, y + 61);
    }
  }

  function drawBoss(t) {
    const b = G.boss;
    if (!b) return;
    const cx = b.x + BOSS.W / 2, baseY = b.y + BOSS.H;
    const morto = b.state === "morto";
    const stunned = b.state === "atordoado";
    // sombra no chão
    ctx.fillStyle = "rgba(15,10,25,.3)";
    ctx.beginPath(); ctx.ellipse(cx, b.floorY + 4, BOSS.W * 0.52, 7, 0, 0, 7); ctx.fill();
    const crouch = b.state === "tele-pisao" ? 0.84 : 1;
    const sink = morto ? (1.6 - Math.max(0, b.t)) * 9 : 0;
    ctx.save();
    ctx.translate(cx, baseY + sink); ctx.scale(1, crouch); ctx.translate(-cx, -baseY);
    if (morto) ctx.globalAlpha = Math.max(0.25, b.t / 1.6);
    // pernas de pedra a andar
    const step = b.state === "anda" ? Math.sin(b.walkT) * 6 : 0;
    ctx.fillStyle = "#4c404e";
    roundRect(b.x + 10 + step, baseY - 16, 24, 16, 5); ctx.fill();
    roundRect(b.x + BOSS.W - 34 - step, baseY - 16, 24, 16, 5); ctx.fill();
    // corpo de pedra (pisca ao ser pisado)
    const bg = ctx.createLinearGradient(b.x, b.y, b.x, baseY);
    bg.addColorStop(0, b.flashT > 0 ? "#e8e0e8" : "#8a7f8e");
    bg.addColorStop(1, b.flashT > 0 ? "#cbbfd0" : "#5a4f5e");
    ctx.fillStyle = bg; roundRect(b.x + 6, b.y + 26, BOSS.W - 12, BOSS.H - 38, 14); ctx.fill();
    ctx.strokeStyle = "rgba(20,12,24,.45)"; ctx.lineWidth = 2.4; ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,.14)"; // barriga de pedra clara
    ctx.beginPath(); ctx.ellipse(cx, b.y + BOSS.H - 34, 20, 15, 0, 0, 7); ctx.fill();
    // fendas de lava: mais (e mais brilhantes) conforme perde vida
    const cracks = 3 - b.hp + (morto ? 2 : 0);
    const crackPaths = [
      [[-14, 44], [-6, 62], [-16, 80]], [[16, 40], [10, 58], [20, 76]], [[-4, 88], [4, 98], [-2, 106]],
      [[-24, 58], [-16, 70], [-24, 84]], [[24, 62], [16, 74], [24, 88]],
    ];
    ctx.strokeStyle = "#ff7a3d"; ctx.lineWidth = 2.2; ctx.lineCap = "round";
    for (let i = 0; i < Math.min(cracks, crackPaths.length); i++) {
      ctx.beginPath();
      crackPaths[i].forEach(([dx, dy], j) => { const px = cx + dx, py = b.y + dy; j ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
      ctx.stroke();
    }
    if (cracks > 0) drawGlow(cx, b.y + 70, 40, "rgba(255,110,50,.35)", 0.3 + cracks * 0.14);
    // braços de pedra
    const armSwing = b.state === "anda" ? Math.sin(b.walkT) * 5 : b.state === "tele-pisao" ? -12 : 0;
    ctx.fillStyle = "#6a5f6e";
    roundRect(b.x - 8, b.y + 34 + armSwing, 16, 42, 7); ctx.fill();
    roundRect(b.x + BOSS.W - 8, b.y + 34 - armSwing, 16, 42, 7); ctx.fill();
    ctx.fillStyle = "#4c404e";
    ctx.beginPath(); ctx.arc(b.x, b.y + 78 + armSwing, 9, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(b.x + BOSS.W, b.y + 78 - armSwing, 9, 0, 7); ctx.fill();
    // cabeça
    const hy = b.y;
    ctx.fillStyle = b.flashT > 0 ? "#e8e0e8" : "#7d7183";
    roundRect(b.x + 12, hy, BOSS.W - 24, 34, 10); ctx.fill();
    ctx.strokeStyle = "rgba(20,12,24,.45)"; ctx.stroke();
    ctx.fillStyle = "#5a4f5e"; // espinhos de pedra
    for (const dx of [-16, 0, 16]) { ctx.beginPath(); ctx.moveTo(cx + dx - 6, hy + 3); ctx.lineTo(cx + dx, hy - 9); ctx.lineTo(cx + dx + 6, hy + 3); ctx.fill(); }
    if (stunned || morto) { // olhos X X
      ctx.strokeStyle = "#2b1b2e"; ctx.lineWidth = 2.4; ctx.lineCap = "round";
      for (const ex of [cx - 11, cx + 11]) {
        ctx.beginPath(); ctx.moveTo(ex - 4, hy + 10); ctx.lineTo(ex + 4, hy + 18); ctx.moveTo(ex + 4, hy + 10); ctx.lineTo(ex - 4, hy + 18); ctx.stroke();
      }
    } else { // olhos de lava a olhar para o jogador
      drawGlow(cx, hy + 14, 30, "rgba(255,140,60,.5)", 0.7);
      ctx.fillStyle = "#ffb03d";
      ctx.beginPath(); ctx.arc(cx - 11 + b.face * 2, hy + 14, 4.6, 0, 7); ctx.arc(cx + 11 + b.face * 2, hy + 14, 4.6, 0, 7); ctx.fill();
      ctx.fillStyle = "#fff3d6";
      ctx.beginPath(); ctx.arc(cx - 11 + b.face * 2, hy + 14, 1.8, 0, 7); ctx.arc(cx + 11 + b.face * 2, hy + 14, 1.8, 0, 7); ctx.fill();
      ctx.strokeStyle = "#2b1b2e"; ctx.lineWidth = 2.6; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(cx - 17, hy + 7); ctx.lineTo(cx - 5, hy + 10); ctx.moveTo(cx + 17, hy + 7); ctx.lineTo(cx + 5, hy + 10); ctx.stroke();
    }
    // boca: brilha ao preparar o cuspe (telégrafo)
    const mouthGlow = b.state === "tele-cuspe" ? 1 - b.t / BOSS.TELEGRAPH_SPIT : b.state === "cuspe" ? 1 : 0;
    ctx.fillStyle = "#241522"; roundRect(cx - 10, hy + 23, 20, 8, 4); ctx.fill();
    if (mouthGlow > 0) {
      drawGlow(cx, hy + 27, 16 + mouthGlow * 12, "rgba(255,140,60,.7)", 0.9);
      ctx.fillStyle = "#ffb03d";
      ctx.beginPath(); ctx.arc(cx, hy + 27, 3 + mouthGlow * 3.4, 0, 7); ctx.fill();
    }
    ctx.restore();
    if (stunned) { // estrelinhas a girar
      ctx.fillStyle = "#ffd54d";
      for (let i = 0; i < 3; i++) {
        const a = t * 6 + (i * Math.PI * 2) / 3;
        starGlyph(cx + Math.cos(a) * 22, b.y - 12 + Math.sin(a) * 4, 5, a); ctx.fill();
      }
    }
    if (b.state === "tele-cuspe" || b.state === "tele-pisao") { // aviso «!»
      const bob = Math.sin(t * 10) * 2;
      ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(cx, b.y - 26 + bob, 11, 0, 7); ctx.fill();
      ctx.strokeStyle = "#e2543e"; ctx.lineWidth = 2.4; ctx.stroke();
      ctx.fillStyle = "#e2543e"; ctx.font = "bold 16px system-ui"; ctx.textAlign = "center";
      ctx.fillText("!", cx, b.y - 20 + bob);
    }
  }

  function drawBossProjectiles(t) {
    const b = G.boss;
    if (!b) return;
    for (const w of b.waves) { // onda de pedras e poeira
      const y = b.floorY;
      ctx.fillStyle = "rgba(90,74,82,.92)";
      ctx.beginPath();
      ctx.moveTo(w.x, y);
      ctx.quadraticCurveTo(w.x + BOSS.WAVE_W * 0.3, y - BOSS.WAVE_H - Math.sin(t * 18 + w.x * 0.1) * 3, w.x + BOSS.WAVE_W * 0.55, y - BOSS.WAVE_H * 0.7);
      ctx.quadraticCurveTo(w.x + BOSS.WAVE_W * 0.8, y - BOSS.WAVE_H * 0.4, w.x + BOSS.WAVE_W, y);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#b8a89a";
      ctx.beginPath(); ctx.arc(w.x + BOSS.WAVE_W * 0.4, y - BOSS.WAVE_H * 0.75, 4.4, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(217,200,168,.7)";
      ctx.beginPath(); ctx.arc(w.x + (w.dir > 0 ? 4 : BOSS.WAVE_W - 4), y - 6, 5, 0, 7); ctx.fill();
    }
    for (const e of b.embers) { // brasa
      drawGlow(e.x, e.y, 26, "rgba(255,130,50,.6)", 0.85);
      ctx.fillStyle = "#f06423"; ctx.beginPath(); ctx.arc(e.x, e.y, BOSS.EMBER_R, 0, 7); ctx.fill();
      ctx.fillStyle = "#ffd54d"; ctx.beginPath(); ctx.arc(e.x - 2, e.y - 2, 4.4, 0, 7); ctx.fill();
    }
  }

  function drawSerpent(t) {
    const s = G.serpent;
    if (!s) return;
    const waterY = 505;
    const headCx = s.x, headCy = s.headY + SERP.HEAD_H / 2;
    // pescoço ondulante da água até à cabeça
    if (s.headY < waterY) {
      ctx.lineCap = "round";
      for (let i = 0; i < 6; i++) {
        const u = i / 5;
        const ny = waterY + (headCy - waterY) * u;
        const nx = headCx + Math.sin(t * 3 + u * 4.4) * 12 * (1 - u);
        ctx.fillStyle = i % 2 ? "#2e8b57" : "#35a065";
        ctx.beginPath(); ctx.arc(nx, ny, 15 - u * 2.4, 0, 7); ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,.35)";
        ctx.beginPath(); ctx.arc(nx - 4, ny - 4, 4.6, 0, 7); ctx.fill();
      }
      // espuma na base
      ctx.fillStyle = "rgba(255,255,255,.75)";
      ctx.beginPath(); ctx.ellipse(headCx, waterY + 2, 26 + Math.sin(t * 6) * 4, 5.4, 0, 0, 7); ctx.fill();
    } else if (s.state === "submersa") {
      // sombra sob a água + ondulação de aviso
      ctx.fillStyle = "rgba(20,80,110,.4)";
      ctx.beginPath(); ctx.ellipse(headCx, waterY + 22, 30, 8, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,.6)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(headCx, waterY + 4, 16 + Math.sin(t * 4) * 4, 4, 0, 0, 7); ctx.stroke();
      return;
    }
    // cabeça
    const p = G.player;
    const face = p && p.x + p.w / 2 < headCx ? -1 : 1;
    ctx.save();
    ctx.translate(headCx, headCy);
    ctx.scale(face, 1);
    const hg = ctx.createRadialGradient(-8, -12, 6, 0, 0, 38);
    hg.addColorStop(0, s.flashT > 0 ? "#ffe9a8" : "#57c47e"); hg.addColorStop(1, s.flashT > 0 ? "#ffb03d" : "#1f7a46");
    ctx.fillStyle = hg;
    ctx.beginPath(); ctx.ellipse(0, 0, SERP.HEAD_W / 2, SERP.HEAD_H / 2, 0, 0, 7); ctx.fill();
    ctx.strokeStyle = "rgba(10,60,35,.45)"; ctx.lineWidth = 2; ctx.stroke();
    // crista
    ctx.fillStyle = "#39c2ff";
    for (let i = 0; i < 3; i++) {
      ctx.beginPath(); ctx.moveTo(-14 + i * 11, -SERP.HEAD_H / 2 + 4); ctx.lineTo(-8 + i * 11, -SERP.HEAD_H / 2 - 9); ctx.lineTo(-2 + i * 11, -SERP.HEAD_H / 2 + 4); ctx.fill();
    }
    // focinho e boca (abre ao cuspir)
    const open = s.state === "cospe" ? 7 + Math.sin(t * 14) * 2.4 : 2.4;
    ctx.fillStyle = "#14532d";
    ctx.beginPath(); ctx.ellipse(24, 6, 10, open, 0, 0, 7); ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.beginPath(); ctx.moveTo(19, 2); ctx.lineTo(22, 2 + open * 0.7); ctx.lineTo(25, 2); ctx.fill();
    ctx.beginPath(); ctx.moveTo(27, 2); ctx.lineTo(30, 2 + open * 0.7); ctx.lineTo(33, 2); ctx.fill();
    // olhos
    if (s.flashT > 0 || s.state === "morto") {
      ctx.strokeStyle = "#0b2e1a"; ctx.lineWidth = 2.4; ctx.lineCap = "round";
      for (const ex of [6, 20]) { ctx.beginPath(); ctx.moveTo(ex - 3.4, -10); ctx.lineTo(ex + 3.4, -3.4); ctx.moveTo(ex + 3.4, -10); ctx.lineTo(ex - 3.4, -3.4); ctx.stroke(); }
    } else {
      ctx.fillStyle = "#fff";
      ctx.beginPath(); ctx.arc(8, -7, 5.6, 0, 7); ctx.arc(21, -7, 5.6, 0, 7); ctx.fill();
      ctx.fillStyle = "#0b2e1a";
      ctx.beginPath(); ctx.arc(10, -7, 2.6, 0, 7); ctx.arc(23, -7, 2.6, 0, 7); ctx.fill();
      ctx.strokeStyle = "#0b2e1a"; ctx.lineWidth = 2.2; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(3, -14); ctx.lineTo(12, -11.4); ctx.moveTo(17, -11.4); ctx.lineTo(26, -14); ctx.stroke();
    }
    ctx.restore();
  }
  function drawSerpentJets(t) {
    const s = G.serpent;
    if (!s) return;
    for (const j of s.jets) {
      drawGlow(j.x, j.y, 20, "rgba(90,180,255,.5)", 0.8);
      ctx.fillStyle = "#39c2ff";
      ctx.beginPath(); ctx.arc(j.x, j.y, SERP.JET_R, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.85)";
      ctx.beginPath(); ctx.arc(j.x - 3, j.y - 3, 3.4, 0, 7); ctx.fill();
      ctx.strokeStyle = "rgba(124,196,255,.7)"; ctx.lineWidth = 3; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(j.x, j.y); ctx.lineTo(j.x - j.vx * 0.045, j.y - j.vy * 0.045); ctx.stroke();
    }
  }

  function drawBossBar() {
    const b = G.boss;
    if (!b) { drawSerpentBar(); return; }
    if (G.screen !== "game") return;
    const w = 430, x = (VW - w) / 2, y = 12;
    ctx.fillStyle = "rgba(20,12,24,.55)"; roundRect(x - 10, y - 4, w + 20, 44, 12); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.font = "bold 14px system-ui"; ctx.textAlign = "center";
    ctx.fillText(T("bossName"), VW / 2, y + 13);
    ctx.fillStyle = "rgba(255,255,255,.2)"; roundRect(x, y + 19, w, 13, 6); ctx.fill();
    const grad = ctx.createLinearGradient(x, 0, x + w, 0);
    grad.addColorStop(0, "#ff8a3d"); grad.addColorStop(1, "#e2543e");
    ctx.fillStyle = grad;
    if (b.barW > 0.01) { roundRect(x, y + 19, Math.max(12, w * b.barW), 13, 6); ctx.fill(); }
    ctx.strokeStyle = "rgba(20,12,24,.6)"; ctx.lineWidth = 1.6;
    for (let i = 1; i < 3; i++) { ctx.beginPath(); ctx.moveTo(x + (w / 3) * i, y + 19); ctx.lineTo(x + (w / 3) * i, y + 32); ctx.stroke(); }
    // dica inicial / mensagens da luta
    const msg = b.msgT > 0 ? T(b.msgKey) : (!b.stompedOnce && !b.dead ? T("bossHint") : "");
    if (msg) {
      ctx.font = "bold 15px system-ui";
      const mw = ctx.measureText(msg).width + 28;
      ctx.fillStyle = "rgba(255,243,214,.94)"; roundRect((VW - mw) / 2, y + 48, mw, 30, 9); ctx.fill();
      ctx.strokeStyle = "#c9a35f"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "#5a3a12"; ctx.fillText(msg, VW / 2, y + 68);
    }
  }

  function drawPhoenix(t) {
    const ph = G.phoenix;
    if (!ph) return;
    const cx = ph.x, cy = ph.y + PHX.H / 2;
    // sombra do rasante no chão (telegrafia)
    if (ph.state === "tele-rasante" || ph.state === "rasante") {
      ctx.fillStyle = "rgba(20,8,10,.4)";
      ctx.beginPath(); ctx.ellipse(cx, 458, 44, 8, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = "rgba(255,120,60,.65)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(cx, 458, 52 + Math.sin(t * 10) * 4, 10, 0, 0, 7); ctx.stroke();
    }
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(ph.face, 1);
    const dead = ph.state === "morto";
    const flash = ph.flashT > 0;
    // cauda de penas
    const tailWag = Math.sin(ph.flap * 6) * 3;
    for (let i = -1; i <= 1; i++) {
      ctx.fillStyle = i === 0 ? "#e2703a" : "#d63c2a";
      ctx.beginPath();
      ctx.moveTo(-26, 8 + i * 4);
      ctx.quadraticCurveTo(-52, 14 + i * 7 + tailWag, -64, 26 + i * 9 + tailWag);
      ctx.quadraticCurveTo(-44, 18 + i * 5, -26, 16 + i * 4);
      ctx.fill();
    }
    // asas (batem em voo, abertas no rasante, recolhidas no poleiro)
    const perched = ph.state === "pousa" || ph.state === "exposta";
    const flapA = perched ? 0.25 : Math.sin(ph.flap * 14) * 0.55;
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(-4, -8);
      ctx.rotate(side * (0.5 + flapA));
      const wg = ctx.createLinearGradient(0, 0, 0, -46);
      wg.addColorStop(0, flash ? "#ffe9a8" : "#e2703a"); wg.addColorStop(1, flash ? "#ffb03d" : "#b8321f");
      ctx.fillStyle = wg;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(16, -26, 34, -44);
      ctx.quadraticCurveTo(22, -18, 26, -6);
      ctx.quadraticCurveTo(12, 2, 0, 0);
      ctx.fill();
      ctx.restore();
    }
    // corpo
    const bg = ctx.createRadialGradient(-8, -12, 6, 0, 0, 42);
    bg.addColorStop(0, flash ? "#ffe9a8" : "#ffb03d"); bg.addColorStop(0.6, flash ? "#ffb03d" : "#e2703a"); bg.addColorStop(1, "#b8321f");
    ctx.fillStyle = bg;
    ctx.beginPath(); ctx.ellipse(0, 0, PHX.W / 2, PHX.H / 2, 0, 0, 7); ctx.fill();
    ctx.strokeStyle = "rgba(90,30,10,.4)"; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = "rgba(255,230,170,.75)"; // peito claro
    ctx.beginPath(); ctx.ellipse(10, 8, 20, 13, 0, 0, 7); ctx.fill();
    // crista de chamas
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = i === 1 ? "#ffd54d" : "#ff8a3d";
      const fx = 16 + i * 7, fh = 16 + Math.sin(t * 11 + i * 2) * 3;
      ctx.beginPath(); ctx.moveTo(fx - 4, -PHX.H / 2 + 6); ctx.quadraticCurveTo(fx, -PHX.H / 2 - fh, fx + 4, -PHX.H / 2 + 6); ctx.fill();
    }
    // bico
    ctx.fillStyle = "#f5b301";
    ctx.beginPath(); ctx.moveTo(30, -4); ctx.lineTo(44, 0); ctx.lineTo(30, 5); ctx.closePath(); ctx.fill();
    // olhos
    if (flash || dead) {
      ctx.strokeStyle = "#4a2408"; ctx.lineWidth = 2.4; ctx.lineCap = "round";
      for (const ex of [16, 27]) { ctx.beginPath(); ctx.moveTo(ex - 3, -13); ctx.lineTo(ex + 3, -7); ctx.moveTo(ex + 3, -13); ctx.lineTo(ex - 3, -7); ctx.stroke(); }
    } else {
      ctx.fillStyle = "#fff";
      ctx.beginPath(); ctx.arc(17, -10, 5.4, 0, 7); ctx.arc(28, -10, 5.4, 0, 7); ctx.fill();
      ctx.fillStyle = "#4a2408";
      ctx.beginPath(); ctx.arc(18.4, -10, 2.5, 0, 7); ctx.arc(29.4, -10, 2.5, 0, 7); ctx.fill();
      ctx.strokeStyle = "#4a2408"; ctx.lineWidth = 2.2; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(12, -16); ctx.lineTo(21, -13.6); ctx.moveTo(24, -13.6); ctx.lineTo(33, -16); ctx.stroke();
    }
    ctx.restore();
    // escudo de chamas (anel pulsante à volta do corpo)
    if (ph.shield && ph.state === "pousa") {
      drawGlow(cx, cy, 66, "rgba(255,120,50,.5)", 0.8);
      ctx.strokeStyle = "rgba(255,138,61,.9)"; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(cx, cy, 52 + Math.sin(t * 7) * 2.4, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = "rgba(255,213,77,.85)"; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.arc(cx, cy, 58, t * 2.6, t * 2.6 + 4.2); ctx.stroke();
      for (let i = 0; i < 6; i++) {
        const a = t * 2.2 + (i * Math.PI) / 3;
        ctx.fillStyle = "#ffb03d";
        ctx.beginPath(); ctx.arc(cx + Math.cos(a) * 52, cy + Math.sin(a) * 52, 4.4, 0, 7); ctx.fill();
      }
      // ensino visual: ícone pulsante da ferramenta (Gota/Chuva alternam)
      const iconY = cy - 86 + Math.sin(t * 3) * 3;
      ctx.fillStyle = "rgba(20,40,70,.55)";
      ctx.beginPath(); ctx.arc(cx, iconY, 20, 0, 7); ctx.fill();
      ctx.strokeStyle = "rgba(124,196,255,.9)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(cx, iconY, 20, 0, 7); ctx.stroke();
      drawCardGlyph(Math.floor(t / 1.2) % 2 ? "chuva" : "gota", cx, iconY, 1.5 + Math.sin(t * 5) * 0.18, "#7cc4ff");
    }
    // exposta: pisca azul/branco, seta «pisa agora» e anel com o tempo da janela
    if (ph.state === "exposta") {
      ctx.fillStyle = Math.floor(t * 6) % 2 === 0 ? "rgba(255,255,255,.45)" : "rgba(124,196,255,.4)";
      ctx.beginPath(); ctx.ellipse(cx, cy, PHX.W / 2 + 4, PHX.H / 2 + 4, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = "rgba(124,196,255,.9)"; ctx.lineWidth = 4; ctx.lineCap = "round";
      ctx.beginPath(); ctx.arc(cx, cy, 56, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, ph.t / PHX.EXPOSED_TIME)); ctx.stroke();
      ctx.fillStyle = "#7cc4ff"; ctx.font = "bold 30px system-ui"; ctx.textAlign = "center";
      ctx.fillText("▼", cx, cy - 72 + Math.abs(Math.sin(t * 5)) * 8);
    }
  }
  function drawPhoenixEmbers(t) {
    const ph = G.phoenix;
    if (!ph) return;
    for (const e of ph.embers) {
      drawGlow(e.x, e.y, 20, "rgba(255,140,60,.5)", 0.8);
      ctx.fillStyle = "#ff8a3d";
      ctx.beginPath(); ctx.arc(e.x, e.y, PHX.EMBER_R, 0, 7); ctx.fill();
      ctx.fillStyle = "#ffd54d";
      ctx.beginPath(); ctx.arc(e.x - 2, e.y - 2, 4, 0, 7); ctx.fill();
      ctx.strokeStyle = "rgba(255,138,61,.7)"; ctx.lineWidth = 3; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(e.x, e.y); ctx.lineTo(e.x - e.vx * 0.045, e.y - e.vy * 0.045); ctx.stroke();
    }
  }

  function drawEagle(t) {
    const eg = G.eagle;
    if (!eg) return;
    const cx = eg.x, cy = eg.y + EAG.H / 2;
    if (eg.state === "tele-mergulho" || eg.state === "mergulho") {
      ctx.fillStyle = "rgba(16,26,44,.4)";
      ctx.beginPath(); ctx.ellipse(cx, 458, 46, 8, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = "rgba(126,200,247,.7)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(cx, 458, 54 + Math.sin(t * 10) * 4, 10, 0, 0, 7); ctx.stroke();
    }
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(eg.face, 1);
    const dead = eg.state === "morto";
    const flash = eg.flashT > 0;
    const diving = eg.state === "mergulho" || eg.state === "tele-mergulho";
    // cauda em leque
    ctx.fillStyle = flash ? "#e8eef4" : "#5c6a7a";
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.moveTo(-28, 8 + i * 4);
      ctx.quadraticCurveTo(-54, 12 + i * 7, -64, 22 + i * 8);
      ctx.quadraticCurveTo(-46, 18 + i * 5, -28, 16 + i * 4);
      ctx.fill();
    }
    // asas largas (recolhidas no mergulho, abertas no poleiro)
    const perched = eg.state === "pousa" || eg.state === "exposta";
    const flapA = perched ? 0.3 : diving ? -0.5 : Math.sin(eg.flap * 13) * 0.5;
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(-4, -8);
      ctx.rotate(side * (0.55 + flapA));
      const wg = ctx.createLinearGradient(0, 0, 0, -52);
      wg.addColorStop(0, flash ? "#ffffff" : "#7a8aa0"); wg.addColorStop(1, flash ? "#d8e8f4" : "#42506a");
      ctx.fillStyle = wg;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(20, -30, 42, -50);
      ctx.quadraticCurveTo(28, -20, 30, -6);
      ctx.quadraticCurveTo(14, 3, 0, 0);
      ctx.fill();
      ctx.restore();
    }
    // corpo
    const bg = ctx.createRadialGradient(-8, -12, 6, 0, 0, 46);
    bg.addColorStop(0, flash ? "#ffffff" : "#a8b8cc"); bg.addColorStop(0.6, flash ? "#d8e8f4" : "#7a8aa0"); bg.addColorStop(1, "#42506a");
    ctx.fillStyle = bg;
    ctx.beginPath(); ctx.ellipse(0, 0, EAG.W / 2, EAG.H / 2, 0, 0, 7); ctx.fill();
    ctx.strokeStyle = "rgba(30,42,60,.4)"; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = "rgba(240,248,255,.85)"; // peito branco
    ctx.beginPath(); ctx.ellipse(12, 8, 21, 13, 0, 0, 7); ctx.fill();
    // cabeça branca + bico curvo dourado
    ctx.fillStyle = flash ? "#ffffff" : "#f4f9ff";
    ctx.beginPath(); ctx.arc(26, -14, 13, 0, 7); ctx.fill();
    ctx.fillStyle = "#f5b301";
    ctx.beginPath(); ctx.moveTo(36, -16); ctx.quadraticCurveTo(48, -12, 44, -4); ctx.quadraticCurveTo(40, -8, 34, -8); ctx.closePath(); ctx.fill();
    if (flash || dead) {
      ctx.strokeStyle = "#24304a"; ctx.lineWidth = 2.4; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(24, -17); ctx.lineTo(30, -11); ctx.moveTo(30, -17); ctx.lineTo(24, -11); ctx.stroke();
    } else {
      ctx.fillStyle = "#24304a";
      ctx.beginPath(); ctx.arc(28, -14, 2.8, 0, 7); ctx.fill();
      ctx.strokeStyle = "#24304a"; ctx.lineWidth = 2.2; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(21, -20); ctx.lineTo(31, -17); ctx.stroke();
    }
    ctx.restore();
    // escudo de vento (redemoinho à volta do corpo)
    if (eg.shield && eg.state === "pousa") {
      drawGlow(cx, cy, 70, "rgba(126,200,247,.45)", 0.8);
      ctx.strokeStyle = "rgba(174,227,255,.9)"; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(cx, cy, 56, t * 3.2, t * 3.2 + 4.6); ctx.stroke();
      ctx.strokeStyle = "rgba(255,255,255,.85)"; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.arc(cx, cy, 63, -t * 2.4, -t * 2.4 + 3.8); ctx.stroke();
      for (let i = 0; i < 6; i++) {
        const a = t * 2.6 + (i * Math.PI) / 3;
        ctx.fillStyle = "#dff4ff";
        ctx.beginPath(); ctx.arc(cx + Math.cos(a) * 56, cy + Math.sin(a) * 56, 4, 0, 7); ctx.fill();
      }
      // ensino visual: ícone pulsante da ferramenta (Vendaval/Giro alternam)
      const iconY = cy - 90 + Math.sin(t * 3) * 3;
      ctx.fillStyle = "rgba(16,36,60,.55)";
      ctx.beginPath(); ctx.arc(cx, iconY, 20, 0, 7); ctx.fill();
      ctx.strokeStyle = "rgba(174,227,255,.9)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(cx, iconY, 20, 0, 7); ctx.stroke();
      drawCardGlyph(Math.floor(t / 1.2) % 2 ? "giro" : "vendaval", cx, iconY, 1.5 + Math.sin(t * 5) * 0.18, "#aee3ff");
    }
    // exposta: anel com o tempo da janela + ▼ «pisa agora»
    if (eg.state === "exposta") {
      ctx.fillStyle = Math.floor(t * 6) % 2 === 0 ? "rgba(255,255,255,.45)" : "rgba(174,227,255,.4)";
      ctx.beginPath(); ctx.ellipse(cx, cy, EAG.W / 2 + 4, EAG.H / 2 + 4, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = "rgba(174,227,255,.95)"; ctx.lineWidth = 4; ctx.lineCap = "round";
      ctx.beginPath(); ctx.arc(cx, cy, 60, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, eg.t / EAG.EXPOSED_TIME)); ctx.stroke();
      ctx.fillStyle = "#aee3ff"; ctx.font = "bold 30px system-ui"; ctx.textAlign = "center";
      ctx.fillText("▼", cx, cy - 76 + Math.abs(Math.sin(t * 5)) * 8);
    }
  }
  function drawEagleFeathers(t) {
    const eg = G.eagle;
    if (!eg) return;
    for (const e of eg.feathers) {
      drawGlow(e.x, e.y, 18, "rgba(174,227,255,.5)", 0.8);
      ctx.save();
      ctx.translate(e.x, e.y);
      ctx.rotate(Math.atan2(e.vy, e.vx));
      ctx.fillStyle = "#f4f9ff";
      ctx.beginPath(); ctx.ellipse(0, 0, 13, 4.6, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = "#9ab2c8"; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(-12, 0); ctx.lineTo(12, 0); ctx.stroke();
      ctx.restore();
    }
  }
  function drawEagleBar() {
    const eg = G.eagle;
    if (!eg) { drawGuardianBar(); return; }
    if (G.screen !== "game") return;
    const w = 430, x = (VW - w) / 2, y = 12;
    ctx.fillStyle = "rgba(14,26,44,.55)"; roundRect(x - 10, y - 4, w + 20, 44, 12); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.font = "bold 14px system-ui"; ctx.textAlign = "center";
    ctx.fillText(T("eagleName"), VW / 2, y + 13);
    ctx.fillStyle = "rgba(255,255,255,.2)"; roundRect(x, y + 19, w, 13, 6); ctx.fill();
    const grad = ctx.createLinearGradient(x, 0, x + w, 0);
    grad.addColorStop(0, "#aee3ff"); grad.addColorStop(1, "#3a7bd4");
    ctx.fillStyle = grad;
    if (eg.barW > 0.01) { roundRect(x, y + 19, Math.max(12, w * eg.barW), 13, 6); ctx.fill(); }
    ctx.strokeStyle = "rgba(14,26,44,.6)"; ctx.lineWidth = 1.6;
    for (let i = 1; i < 5; i++) { ctx.beginPath(); ctx.moveTo(x + (w / 5) * i, y + 19); ctx.lineTo(x + (w / 5) * i, y + 32); ctx.stroke(); }
    const msg = eg.msgT > 0 ? T(eg.msgKey) : (!eg.stompedOnce && !eg.dead ? T("eagleHint") : "");
    if (msg) {
      ctx.font = "bold 15px system-ui";
      const mw = ctx.measureText(msg).width + 28;
      ctx.fillStyle = "rgba(255,243,214,.94)"; roundRect((VW - mw) / 2, y + 48, mw, 30, 9); ctx.fill();
      ctx.strokeStyle = "#c9a35f"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "#5a3a12"; ctx.fillText(msg, VW / 2, y + 68);
    }
  }

  function drawSerpentBar() {
    const s = G.serpent;
    if (!s) { drawPhoenixBar(); return; }
    if (G.screen !== "game") return;
    const w = 430, x = (VW - w) / 2, y = 12;
    ctx.fillStyle = "rgba(10,30,40,.55)"; roundRect(x - 10, y - 4, w + 20, 44, 12); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.font = "bold 14px system-ui"; ctx.textAlign = "center";
    ctx.fillText(T("serpentName"), VW / 2, y + 13);
    ctx.fillStyle = "rgba(255,255,255,.2)"; roundRect(x, y + 19, w, 13, 6); ctx.fill();
    const grad = ctx.createLinearGradient(x, 0, x + w, 0);
    grad.addColorStop(0, "#57c47e"); grad.addColorStop(1, "#39c2ff");
    ctx.fillStyle = grad;
    if (s.barW > 0.01) { roundRect(x, y + 19, Math.max(12, w * s.barW), 13, 6); ctx.fill(); }
    ctx.strokeStyle = "rgba(10,30,40,.6)"; ctx.lineWidth = 1.6;
    for (let i = 1; i < 4; i++) { ctx.beginPath(); ctx.moveTo(x + (w / 4) * i, y + 19); ctx.lineTo(x + (w / 4) * i, y + 32); ctx.stroke(); }
    const msg = s.msgT > 0 ? T(s.msgKey) : (!s.stompedOnce && !s.dead ? T("serpentHint") : "");
    if (msg) {
      ctx.font = "bold 15px system-ui";
      const mw = ctx.measureText(msg).width + 28;
      ctx.fillStyle = "rgba(255,243,214,.94)"; roundRect((VW - mw) / 2, y + 48, mw, 30, 9); ctx.fill();
      ctx.strokeStyle = "#c9a35f"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "#5a3a12"; ctx.fillText(msg, VW / 2, y + 68);
    }
  }

  function drawPhoenixBar() {
    const ph = G.phoenix;
    if (!ph) { drawEagleBar(); return; }
    if (G.screen !== "game") return;
    const w = 430, x = (VW - w) / 2, y = 12;
    ctx.fillStyle = "rgba(30,12,16,.55)"; roundRect(x - 10, y - 4, w + 20, 44, 12); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.font = "bold 14px system-ui"; ctx.textAlign = "center";
    ctx.fillText(T("phoenixName"), VW / 2, y + 13);
    ctx.fillStyle = "rgba(255,255,255,.2)"; roundRect(x, y + 19, w, 13, 6); ctx.fill();
    const grad = ctx.createLinearGradient(x, 0, x + w, 0);
    grad.addColorStop(0, "#ffd54d"); grad.addColorStop(1, "#e2543e");
    ctx.fillStyle = grad;
    if (ph.barW > 0.01) { roundRect(x, y + 19, Math.max(12, w * ph.barW), 13, 6); ctx.fill(); }
    ctx.strokeStyle = "rgba(30,12,16,.6)"; ctx.lineWidth = 1.6;
    for (let i = 1; i < 5; i++) { ctx.beginPath(); ctx.moveTo(x + (w / 5) * i, y + 19); ctx.lineTo(x + (w / 5) * i, y + 32); ctx.stroke(); }
    const msg = ph.msgT > 0 ? T(ph.msgKey) : (!ph.stompedOnce && !ph.dead ? T("phoenixHint") : "");
    if (msg) {
      ctx.font = "bold 15px system-ui";
      const mw = ctx.measureText(msg).width + 28;
      ctx.fillStyle = "rgba(255,243,214,.94)"; roundRect((VW - mw) / 2, y + 48, mw, 30, 9); ctx.fill();
      ctx.strokeStyle = "#c9a35f"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "#5a3a12"; ctx.fillText(msg, VW / 2, y + 68);
    }
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  function drawRamp(r, th) {
    const base = Math.max(r.y1, r.y2) + 56;
    ctx.fillStyle = th.plat;
    ctx.beginPath();
    ctx.moveTo(r.x1, r.y1); ctx.lineTo(r.x2, r.y2); ctx.lineTo(r.x2, base); ctx.lineTo(r.x1, base);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = "rgba(0,0,0,.16)"; // sombra da face lateral
    ctx.beginPath();
    ctx.moveTo(r.x1, r.y1 + 14); ctx.lineTo(r.x2, r.y2 + 14); ctx.lineTo(r.x2, base); ctx.lineTo(r.x1, base);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = th.platTop; ctx.lineWidth = 10; ctx.lineCap = "round"; // relva na superfície
    ctx.beginPath(); ctx.moveTo(r.x1, r.y1 - 2); ctx.lineTo(r.x2, r.y2 - 2); ctx.stroke();
    ctx.strokeStyle = th.platTopDark; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(r.x1, r.y1 + 3); ctx.lineTo(r.x2, r.y2 + 3); ctx.stroke();
    ctx.strokeStyle = "rgba(255,255,255,.75)"; ctx.lineWidth = 3.4; // setas de velocidade na rampa
    const dirS = r.y2 > r.y1 ? 1 : -1;
    for (let i = 1; i <= 3; i++) {
      const t = i / 4, x = r.x1 + (r.x2 - r.x1) * t, y = rampSurfaceY(r, x);
      ctx.beginPath();
      ctx.moveTo(x - 7 * dirS, y - 12); ctx.lineTo(x + 5 * dirS, y - 8); ctx.lineTo(x - 7 * dirS, y - 4);
      ctx.stroke();
    }
  }
  function drawLoopTrack(lp, th, t) {
    const bottom = lp.cy + lp.r;
    ctx.fillStyle = th.platDark; // apoios laterais
    ctx.fillRect(lp.cx - lp.r * 0.78 - 5, lp.cy + lp.r * 0.55, 11, bottom - (lp.cy + lp.r * 0.55) + 4);
    ctx.fillRect(lp.cx + lp.r * 0.78 - 6, lp.cy + lp.r * 0.55, 11, bottom - (lp.cy + lp.r * 0.55) + 4);
    // pista circular com abertura em baixo (devagar, passa-se por baixo)
    ctx.lineCap = "round";
    ctx.strokeStyle = th.platDark; ctx.lineWidth = 17;
    ctx.beginPath(); ctx.arc(lp.cx, lp.cy, lp.r, Math.PI * 0.37, Math.PI * 0.63, true); ctx.stroke();
    ctx.strokeStyle = th.plat; ctx.lineWidth = 11;
    ctx.beginPath(); ctx.arc(lp.cx, lp.cy, lp.r, Math.PI * 0.37, Math.PI * 0.63, true); ctx.stroke();
    ctx.strokeStyle = th.platTop; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(lp.cx, lp.cy, lp.r - 6, Math.PI * 0.37, Math.PI * 0.63, true); ctx.stroke();
    ctx.fillStyle = "#ffd54d"; // estrela no topo do loop
    starGlyph(lp.cx, lp.cy - lp.r - 12 + Math.sin(t * 3) * 2, 7, Math.sin(t * 2) * 0.2); ctx.fill();
  }

  function drawSeasonIcon(season, x, y, s) { // ícone legível de cada estação
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
    if (season === "primavera") { // flor
      ctx.fillStyle = "#ff8fc7";
      for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + i * (Math.PI * 2 / 5); ctx.beginPath(); ctx.ellipse(Math.cos(a) * 5, Math.sin(a) * 5, 4.4, 2.8, a, 0, 7); ctx.fill(); }
      ctx.fillStyle = "#ffd54d"; ctx.beginPath(); ctx.arc(0, 0, 2.8, 0, 7); ctx.fill();
    } else if (season === "verao") { // sol
      ctx.fillStyle = "#ffd54d"; ctx.beginPath(); ctx.arc(0, 0, 4.6, 0, 7); ctx.fill();
      ctx.strokeStyle = "#ffb03d"; ctx.lineWidth = 2; ctx.lineCap = "round";
      for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; ctx.beginPath(); ctx.moveTo(Math.cos(a) * 6.4, Math.sin(a) * 6.4); ctx.lineTo(Math.cos(a) * 9.4, Math.sin(a) * 9.4); ctx.stroke(); }
    } else if (season === "outono") { // folha
      ctx.fillStyle = "#ff9a3d";
      ctx.beginPath(); ctx.ellipse(0, 0, 8, 4.6, -0.6, 0, 7); ctx.fill();
      ctx.strokeStyle = "#b85a1e"; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(-7, 3); ctx.lineTo(7, -3); ctx.stroke();
    } else { // inverno: floco de neve
      ctx.strokeStyle = "#aee9ff"; ctx.lineWidth = 2; ctx.lineCap = "round";
      for (let i = 0; i < 3; i++) { const a = i * Math.PI / 3; ctx.beginPath(); ctx.moveTo(Math.cos(a) * -8, Math.sin(a) * -8); ctx.lineTo(Math.cos(a) * 8, Math.sin(a) * 8); ctx.stroke(); }
    }
    ctx.restore();
  }
  function drawPlat(s, th, t, tema) {
    if (s.type === "espelho") { // plataforma-espelho sólida: vidro prateado com contorno pulsante
      if (![s.x, s.y, s.w, s.h].every(Number.isFinite)) return;
      const guiaWarn = G.guiaT > 0 && G.guiaT <= VEIL.GUIA_WARN;
      const swapWarn = !!(G.reflexo && G.reflexo.state === "swapWarn" && s.swapSide);
      const blink = (guiaWarn || swapWarn) ? (Math.sin(t * 16) > 0 ? 1 : 0.35) : 1;
      ctx.save();
      ctx.globalAlpha = blink;
      drawGlow(s.x + s.w / 2, s.y + 6, s.w * 0.55, "rgba(216,232,255,.35)", 0.7 + Math.sin(t * 2.6 + s.x) * 0.15);
      const grd = ctx.createLinearGradient(s.x, s.y, s.x, s.y + s.h);
      grd.addColorStop(0, "#e8eefc"); grd.addColorStop(0.5, "#a8b8d8"); grd.addColorStop(1, "#6f83ab");
      ctx.fillStyle = grd; roundRect(s.x, s.y, s.w, s.h, 6); ctx.fill();
      ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 2.2; // contorno luminoso sempre legível
      roundRect(s.x + 1, s.y + 1, s.w - 2, s.h - 2, 5); ctx.stroke();
      ctx.strokeStyle = "rgba(255,255,255,.55)"; ctx.lineWidth = 1.6; // reflexo diagonal
      ctx.beginPath(); ctx.moveTo(s.x + 14, s.y + s.h - 3); ctx.lineTo(s.x + 30, s.y + 3); ctx.stroke();
      ctx.fillStyle = "#ffffff"; ctx.font = "bold 12px system-ui"; ctx.textAlign = "center";
      ctx.fillText(guiaWarn || swapWarn ? "⚠" : "✦", s.x + s.w / 2, s.y + s.h / 2 + 4.5);
      ctx.restore();
      return;
    }
    if (s.type === "tapete") { // tapete rolante: rolos + setas animadas na direção
      if (![s.x, s.y, s.w, s.h].every(Number.isFinite)) return;
      ctx.fillStyle = "rgba(15,10,8,.3)"; roundRect(s.x + 3, s.y + 9, s.w, s.h, 8); ctx.fill();
      const grd = ctx.createLinearGradient(s.x, s.y, s.x, s.y + s.h);
      grd.addColorStop(0, "#8a6a52"); grd.addColorStop(0.4, "#6b4f3a"); grd.addColorStop(1, "#4a3527");
      ctx.fillStyle = grd; roundRect(s.x, s.y, s.w, s.h, 8); ctx.fill();
      ctx.fillStyle = "#3a2a20"; roundRect(s.x + 3, s.y + 3, s.w - 6, 9, 4); ctx.fill(); // faixa
      const dir = s.dir === -1 ? -1 : 1;
      const off = mod(t * beltSpeedOf(s) * dir, 34);
      ctx.fillStyle = "#ffd54d";
      for (let ax = s.x + 8 + off; ax < s.x + s.w - 6; ax += 34) { // setas a correr
        ctx.beginPath();
        ctx.moveTo(ax, s.y + 5); ctx.lineTo(ax + dir * 9, s.y + 7.5); ctx.lineTo(ax, s.y + 10); ctx.closePath(); ctx.fill();
      }
      ctx.fillStyle = "#c8b8a8"; // rolos nas pontas
      for (const rx of [s.x + 9, s.x + s.w - 9]) { ctx.beginPath(); ctx.arc(rx, s.y + s.h - 5, 4.4, 0, 7); ctx.fill(); }
      ctx.fillStyle = "rgba(255,255,255,.35)"; roundRect(s.x + 4, s.y + 1.5, s.w - 8, 2.4, 1.2); ctx.fill();
      return;
    }
    if (s.type === "forja") { // placa de metal: brilho cresce com o calor (aviso visível)
      if (![s.x, s.y, s.w, s.h].every(Number.isFinite)) return;
      const st = plateStateAt(s, G.time);
      const heat = plateHeat01(s, G.time);
      const shake = st === "warn" ? Math.sin(t * 30 + s.x) * 1.6 : 0;
      const x = s.x + shake;
      if (heat > 0.05) drawGlow(x + s.w / 2, s.y + 6, s.w * 0.55, `rgba(255,${Math.round(120 + heat * 60)},40,${0.25 + heat * 0.3})`, 0.8);
      ctx.fillStyle = "rgba(15,10,8,.3)"; roundRect(x + 3, s.y + 9, s.w, s.h, 8); ctx.fill();
      const grd = ctx.createLinearGradient(x, s.y, x, s.y + s.h);
      const hot = (c0, c1) => (heat > 0.5 ? c1 : c0);
      grd.addColorStop(0, hot("#9aa8b8", "#ffd54d")); grd.addColorStop(0.5, hot("#6e7d8f", "#ff8a3d")); grd.addColorStop(1, hot("#48545f", "#d94f1e"));
      ctx.fillStyle = grd; roundRect(x, s.y, s.w, s.h, 8); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.5)"; roundRect(x + 4, s.y + 2, s.w - 8, 3.4, 1.6); ctx.fill();
      ctx.fillStyle = st === "hot" ? "#ffffff" : "rgba(255,255,255,.75)";
      ctx.font = "bold 12px system-ui"; ctx.textAlign = "center";
      ctx.fillText(st === "hot" ? "🔥" : st === "warn" ? "⚠" : "◆", x + s.w / 2, s.y + s.h / 2 + 4.5);
      return;
    }
    if (s.type === "prensa") { // martelo de forja: cabeça + haste; sombra telegrafa a queda
      if (![s.x, s.y, s.w, s.h, s.floorY].every(Number.isFinite)) return;
      const st = pressStateAt(s, G.time);
      const shake = st === "warn" ? Math.sin(t * 34 + s.x) * 1.8 : 0;
      const x = s.x + shake;
      // sombra de telegrafia no chão (aviso + queda)
      if (st === "warn" || st === "down" || st === "hold") {
        ctx.fillStyle = st === "warn" ? `rgba(255,80,40,${0.3 + Math.sin(t * 10) * 0.12})` : "rgba(20,10,8,.4)";
        roundRect(s.x - 4, s.floorY - 4, s.w + 8, 8, 4); ctx.fill();
        ctx.strokeStyle = "rgba(255,120,60,.8)"; ctx.lineWidth = 1.6;
        ctx.strokeRect(s.x - 4, s.floorY - 4, s.w + 8, 8);
      }
      // haste até à viga superior
      const beamY = (s.y0 != null ? s.y0 : s.y) - 46;
      ctx.fillStyle = "#5a4636"; roundRect(x + s.w / 2 - 9, beamY, 18, Math.max(4, s.y - beamY), 4); ctx.fill();
      ctx.fillStyle = "#3e2f24"; roundRect(x - 14, beamY - 12, s.w + 28, 14, 5); ctx.fill(); // viga
      // cabeça do martelo
      ctx.fillStyle = "rgba(15,10,8,.3)"; roundRect(x + 3, s.y + 9, s.w, s.h, 9); ctx.fill();
      const grd = ctx.createLinearGradient(x, s.y, x, s.y + s.h);
      grd.addColorStop(0, "#a8b4c2"); grd.addColorStop(0.55, "#71808f"); grd.addColorStop(1, "#48545f");
      ctx.fillStyle = grd; roundRect(x, s.y, s.w, s.h, 9); ctx.fill();
      ctx.fillStyle = "#ffb066"; roundRect(x + 6, s.y + s.h - 12, s.w - 12, 7, 3); ctx.fill(); // face quente
      ctx.fillStyle = "rgba(255,255,255,.5)"; roundRect(x + 5, s.y + 3, s.w - 10, 4, 2); ctx.fill();
      ctx.fillStyle = "#ffffff"; ctx.font = "bold 15px system-ui"; ctx.textAlign = "center";
      if (st === "warn") ctx.fillText("⚠", x + s.w / 2, s.y + 26);
      else if (st === "rest" || st === "up") ctx.fillText("▲", x + s.w / 2, s.y + 26); // topo pisável
      return;
    }
    if (s.type === "concha") { // concha aberta de maré: sólida sempre, visível submersa
      const cx = s.x + s.w / 2;
      ctx.fillStyle = "rgba(20,30,60,.22)"; roundRect(s.x + 3, s.y + 8, s.w, s.h, 8); ctx.fill();
      const grd = ctx.createLinearGradient(s.x, s.y, s.x, s.y + s.h);
      grd.addColorStop(0, "#ffe9d6"); grd.addColorStop(0.5, "#f7c8a8"); grd.addColorStop(1, "#d98f6a");
      ctx.fillStyle = grd; roundRect(s.x, s.y + 6, s.w, s.h - 4, 8); ctx.fill();
      // leque da concha aberta com nervuras
      ctx.fillStyle = "#fff3e2";
      ctx.beginPath(); ctx.moveTo(s.x + 4, s.y + 10);
      ctx.quadraticCurveTo(cx, s.y - 12, s.x + s.w - 4, s.y + 10);
      ctx.quadraticCurveTo(cx, s.y + 4, s.x + 4, s.y + 10); ctx.fill();
      ctx.strokeStyle = "rgba(190,120,80,.65)"; ctx.lineWidth = 1.8; ctx.lineCap = "round";
      for (let i = 1; i <= 4; i++) {
        const fx = s.x + (s.w * i) / 5;
        ctx.beginPath(); ctx.moveTo(cx, s.y + 9); ctx.lineTo(fx, s.y + 2 - Math.sin((i / 5) * Math.PI) * 6); ctx.stroke();
      }
      drawGlow(cx, s.y + 6, 22, "rgba(255,240,220,.5)", 0.7); // pérola
      ctx.fillStyle = "#ffffff"; ctx.beginPath(); ctx.arc(cx, s.y + 7, 4.2, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.8)"; roundRect(s.x + 5, s.y + 9, s.w - 10, 3, 2); ctx.fill();
      return;
    }
    if (s.type === "vinhaG") { // vinha que cresce: caule, folhas e setas de aviso
      const st = s.state || "dormant";
      const shake = (st === "warn" || st === "retractWarn") ? Math.sin(t * 26 + s.x) * 1.8 : 0;
      const x = s.x + shake;
      // caule até à base (raiz no chão de recuperação ou na âncora)
      ctx.strokeStyle = "#2f7d3c"; ctx.lineWidth = 5; ctx.lineCap = "round";
      if (s.mode === "out") {
        ctx.beginPath(); ctx.moveTo(x + 4, s.y + s.h); ctx.lineTo(x + 4, s.y + 64); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x + s.w - 6, s.y + s.h / 2); ctx.quadraticCurveTo(x + s.w + 6, s.y + 4, x + s.w + 2, s.y - 8); ctx.stroke(); // ponta a crescer
      } else {
        const base = (s.baseY != null ? s.baseY : s.y) + 46;
        ctx.beginPath(); ctx.moveTo(x + s.w / 2, s.y + s.h); ctx.quadraticCurveTo(x + s.w / 2 + Math.sin(t * 2 + s.x) * 4, (s.y + base) / 2, x + s.w / 2, base); ctx.stroke();
      }
      ctx.fillStyle = "rgba(20,40,20,.25)"; roundRect(x + 3, s.y + 9, s.w, s.h, 8); ctx.fill();
      const grd = ctx.createLinearGradient(x, s.y, x, s.y + s.h);
      grd.addColorStop(0, "#57b34c"); grd.addColorStop(1, "#2f7d3c");
      ctx.fillStyle = grd; roundRect(x, s.y, s.w, s.h, 8); ctx.fill();
      for (let lx = x + 9; lx < x + s.w - 4; lx += 16) { // folhas no topo
        ctx.fillStyle = (Math.floor(lx / 16) % 2) ? "#7ed957" : "#4da35a";
        ctx.beginPath(); ctx.ellipse(lx, s.y + 3 + Math.sin(t * 3 + lx * 0.2) * 1.2, 7.6, 4.4, 0.2, 0, 7); ctx.fill();
      }
      // setas de telegrafia: ▲ vai crescer · ▼ vai recolher
      ctx.fillStyle = "#ffffff"; ctx.font = "bold 13px system-ui"; ctx.textAlign = "center";
      if (st === "warn" || st === "grow") ctx.fillText(s.mode === "out" ? "»" : "▲", x + s.w / 2, s.y + s.h / 2 + 5);
      else if (st === "retractWarn" || st === "retract") ctx.fillText(s.mode === "out" ? "«" : "▼", x + s.w / 2, s.y + s.h / 2 + 5);
      else if (st === "hold") { ctx.fillStyle = "#ffd54d"; ctx.fillText("✿", x + s.w / 2, s.y + s.h / 2 + 5); }
      if (s.boostT > 0) { ctx.fillStyle = "#ff8fc7"; ctx.beginPath(); ctx.arc(x + s.w / 2, s.y - 8, 4.6, 0, 7); ctx.fill(); }
      return;
    }
    if (s.type === "estacao") { // plataforma de estação ativa (inativa = fantasma)
      const col = SEASON_COLORS[s.season] || "#a8e063";
      drawGlow(s.x + s.w / 2, s.y + 8, s.w * 0.5, "rgba(200,240,190,.3)", 0.7 + Math.sin(t * 2.4 + s.x) * 0.12);
      const grd = ctx.createLinearGradient(s.x, s.y, s.x, s.y + s.h);
      if (s.season === "inverno") { grd.addColorStop(0, "#e6f7ff"); grd.addColorStop(1, "#7fc4e8"); }
      else if (s.season === "outono") { grd.addColorStop(0, "#ffb03d"); grd.addColorStop(1, "#b85a1e"); }
      else if (s.season === "verao") { grd.addColorStop(0, "#ffe066"); grd.addColorStop(1, "#57a03c"); }
      else { grd.addColorStop(0, "#ffb3d9"); grd.addColorStop(1, "#57b34c"); }
      ctx.fillStyle = grd; roundRect(s.x, s.y, s.w, s.h, 8); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.55)"; roundRect(s.x + 4, s.y + 2, s.w - 8, 4, 2); ctx.fill();
      drawSeasonIcon(s.season, s.x + s.w / 2, s.y + s.h / 2 + 1, 0.85);
      return;
    }
    if (s.type === "cristal") { // plataforma de cristal ativa (a inativa é contorno fantasma)
      const on = G.level && G.level._groups && G.level._groups[s.group];
      drawGlow(s.x + s.w / 2, s.y + 8, s.w * 0.55, on ? "rgba(139,233,255,.35)" : "rgba(179,157,219,.3)", 0.75 + Math.sin(t * 2.4 + s.x) * 0.15);
      const grd = ctx.createLinearGradient(s.x, s.y, s.x, s.y + s.h);
      grd.addColorStop(0, on ? "#aee9ff" : "#c9b8ff"); grd.addColorStop(1, on ? "#3a7bd4" : "#5e35b1");
      ctx.fillStyle = grd;
      ctx.beginPath();
      ctx.moveTo(s.x + 6, s.y + s.h); ctx.lineTo(s.x + 14, s.y); ctx.lineTo(s.x + s.w - 14, s.y); ctx.lineTo(s.x + s.w - 6, s.y + s.h); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.8)"; roundRect(s.x + 10, s.y + 2, s.w - 20, 4, 2); ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,.45)"; ctx.lineWidth = 1.6;
      for (let x = s.x + 26; x < s.x + s.w - 14; x += 26) { ctx.beginPath(); ctx.moveTo(x, s.y + 3); ctx.lineTo(x - 5, s.y + s.h - 3); ctx.stroke(); }
      return;
    }
    if (s.type === "porta") { // porta de cristal fechada (aberta vira contorno fantasma)
      drawGlow(s.x + s.w / 2, s.y + s.h / 2, 60, "rgba(179,157,219,.35)", 0.7);
      const grd = ctx.createLinearGradient(s.x, s.y, s.x + s.w, s.y);
      grd.addColorStop(0, "#7e57c2"); grd.addColorStop(0.5, "#b39ddb"); grd.addColorStop(1, "#5e35b1");
      ctx.fillStyle = grd; roundRect(s.x, s.y, s.w, s.h, 5); ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,.5)"; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(s.x + s.w / 2, s.y + 6); ctx.lineTo(s.x + s.w / 2, s.y + s.h - 6); ctx.stroke();
      ctx.fillStyle = "#e6d9ff";
      ctx.beginPath(); ctx.moveTo(s.x + s.w / 2, s.y + s.h / 2 - 16); ctx.lineTo(s.x + s.w / 2 + 9, s.y + s.h / 2); ctx.lineTo(s.x + s.w / 2, s.y + s.h / 2 + 16); ctx.lineTo(s.x + s.w / 2 - 9, s.y + s.h / 2); ctx.closePath(); ctx.fill();
      return;
    }
    if (s.type === "nuvem") { // plataforma de nuvem fofa (temporária desvanece)
      const stress = s.temp ? Math.min(1, (s.standT || 0) / WIND.CLOUD_STAND) : 0;
      ctx.globalAlpha = 1 - stress * 0.35;
      ctx.fillStyle = "rgba(70,110,160,.18)";
      ctx.beginPath(); ctx.ellipse(s.x + s.w / 2, s.y + s.h + 4, s.w / 2, 7, 0, 0, 7); ctx.fill();
      ctx.fillStyle = "#ffffff";
      const puffs = Math.max(3, Math.round(s.w / 30));
      for (let i = 0; i < puffs; i++) {
        const px = s.x + (s.w / puffs) * (i + 0.5);
        const pr = 13 + rnd(s.x + i * 17) * 6;
        ctx.beginPath(); ctx.arc(px, s.y + 8 + Math.sin(t * 1.6 + i) * 1.2, pr, 0, 7); ctx.fill();
      }
      ctx.fillStyle = "#eaf7ff"; roundRect(s.x + 2, s.y + 4, s.w - 4, 9, 5); ctx.fill();
      ctx.fillStyle = "rgba(160,205,240,.5)"; roundRect(s.x + 4, s.y + s.h - 4, s.w - 8, 3, 2); ctx.fill();
      ctx.globalAlpha = 1;
      if (s.temp && stress > 0.05) { // barra de aviso discreta por cima
        ctx.fillStyle = "rgba(20,40,70,.35)"; roundRect(s.x + s.w / 2 - 16, s.y - 12, 32, 5, 2); ctx.fill();
        ctx.fillStyle = stress > 0.7 ? "#ff8a3d" : "#7ec8f7";
        roundRect(s.x + s.w / 2 - 15, s.y - 11, 30 * (1 - stress), 3, 2); ctx.fill();
      }
      return;
    }
    if (s.type === "areia") { // plataforma de areia: grão, fissuras com o stress e tremor de aviso
      if (![s.x, s.y, s.w, s.h].every(Number.isFinite)) return;
      const stress = Math.min(1, (s.standT || 0) / TIME.AREIA_CRUMBLE);
      const trembling = areiaStateOf(s.standT || 0) === "treme";
      const x = s.x + (trembling ? Math.sin(t * 34 + s.x) * 1.8 : 0);
      ctx.fillStyle = "rgba(60,40,15,.25)"; roundRect(x + 3, s.y + 7, s.w, s.h, 6); ctx.fill();
      const grd = ctx.createLinearGradient(x, s.y, x, s.y + s.h);
      grd.addColorStop(0, "#f2d89a"); grd.addColorStop(0.5, "#e0bd72"); grd.addColorStop(1, "#c49a4e");
      ctx.fillStyle = grd; roundRect(x, s.y, s.w, s.h, 6); ctx.fill();
      ctx.fillStyle = "rgba(255,243,200,.8)"; roundRect(x + 3, s.y + 2, s.w - 6, 3.4, 2); ctx.fill();
      ctx.fillStyle = "rgba(160,120,50,.5)"; // grãos
      for (let gx = x + 10; gx < x + s.w - 6; gx += 22) { ctx.beginPath(); ctx.arc(gx + rnd(gx * 3) * 6, s.y + 9 + rnd(gx * 7) * 5, 1.6, 0, 7); ctx.fill(); }
      if (stress > 0.12) { // fissuras crescem com o stress
        ctx.strokeStyle = "rgba(90,60,20,.75)"; ctx.lineWidth = 1.8; ctx.lineCap = "round";
        const n = 2 + Math.floor(stress * 3);
        for (let i = 0; i < n; i++) {
          const fx = x + (s.w * (i + 1)) / (n + 1);
          ctx.beginPath(); ctx.moveTo(fx, s.y + 3); ctx.lineTo(fx - 4, s.y + s.h - 3); ctx.stroke();
        }
      }
      if (stress > 0.05) { // barra de aviso (como a nuvem)
        ctx.fillStyle = "rgba(60,40,15,.35)"; roundRect(x + s.w / 2 - 16, s.y - 12, 32, 5, 2); ctx.fill();
        ctx.fillStyle = trembling ? "#ff8a3d" : "#f2c94c";
        roundRect(x + s.w / 2 - 15, s.y - 11, 30 * (1 - stress), 3, 2); ctx.fill();
      }
      return;
    }
    if (s.type === "nota") { // plataforma-nota: barra com cabeça de nota; brilha no aviso
      if (![s.x, s.y, s.w, s.h].every(Number.isFinite)) return;
      const cols = ["#f2c94c", "#f2994a", "#eb5757", "#bb6bd9", "#56ccf2"];
      const cor = cols[s.note || 0];
      const warn = s._state === "warn";
      const pulse = warn ? 0.5 + 0.5 * Math.sin(t * 10) : 0;
      drawGlow(s.x + s.w / 2, s.y + s.h / 2, s.w * 0.42, warn ? "rgba(255,240,190,.55)" : "rgba(255,240,190,.3)", warn ? 0.9 : 0.6);
      ctx.fillStyle = "rgba(60,40,80,.22)"; roundRect(s.x + 3, s.y + 6, s.w, s.h, 8); ctx.fill();
      const grd = ctx.createLinearGradient(s.x, s.y, s.x, s.y + s.h);
      grd.addColorStop(0, warn ? "#fffbe8" : "#fff3d6"); grd.addColorStop(0.45, cor); grd.addColorStop(1, cor);
      ctx.fillStyle = grd; roundRect(s.x, s.y, s.w, s.h, 8); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.85)"; roundRect(s.x + 4, s.y + 2, s.w - 8, 3, 2); ctx.fill();
      // cabeça de nota + haste no extremo direito (a altura lê-se na cor)
      ctx.fillStyle = "#5a3a6e";
      ctx.beginPath(); ctx.ellipse(s.x + s.w - 18, s.y + s.h / 2 + 1, 7, 5, -0.4, 0, 7); ctx.fill();
      ctx.fillRect(s.x + s.w - 12.4, s.y - 9, 2.6, 16);
      ctx.beginPath(); ctx.moveTo(s.x + s.w - 9.8, s.y - 9); ctx.quadraticCurveTo(s.x + s.w - 1, s.y - 5, s.x + s.w - 3, s.y + 2); ctx.quadraticCurveTo(s.x + s.w - 6, s.y - 3, s.x + s.w - 9.8, s.y - 3); ctx.closePath(); ctx.fill();
      if (warn) { // barra do tempo que resta (a espera segura vê-se)
        const cyc = choirCycle();
        const rel = (((G.time % cyc) / CHOIR.BEAT - (s.beat || 0)) % CHOIR.CYCLE_BEATS + CHOIR.CYCLE_BEATS) % CHOIR.CYCLE_BEATS;
        const left = s.bridge ? Math.max(0, (G.level._sinos[s.bell] || {}).bridgeT || 0) / CHOIR.BRIDGE_WARN : Math.max(0, ((s.beats || 2) - rel)) / CHOIR.NOTE_WARN;
        ctx.fillStyle = "rgba(60,40,80,.35)"; roundRect(s.x + s.w / 2 - 16, s.y - 13, 32, 5, 2); ctx.fill();
        ctx.fillStyle = pulse > 0.5 ? "#ff8a3d" : "#f2c94c";
        roundRect(s.x + s.w / 2 - 15, s.y - 12, 30 * Math.min(1, left), 3, 2); ctx.fill();
      }
      return;
    }
    if (s.type === "duna") { // duna móvel: monte de areia com seta da fase do ciclo
      if (![s.x, s.y, s.w, s.h].every(Number.isFinite)) return;
      const u = s.u || 0;
      const off = duneOffsetAt(s, u), off2 = duneOffsetAt(s, u + 0.05);
      const rising = off2 < off - 0.01, falling = off2 > off + 0.01;
      ctx.fillStyle = "rgba(60,40,15,.22)";
      ctx.beginPath(); ctx.ellipse(s.x + s.w / 2, s.y + s.h + 5, s.w / 2, 6, 0, 0, 7); ctx.fill();
      const grd = ctx.createLinearGradient(s.x, s.y - 8, s.x, s.y + s.h);
      grd.addColorStop(0, "#f7e3ac"); grd.addColorStop(0.55, "#e8cf8f"); grd.addColorStop(1, "#cfa959");
      ctx.fillStyle = grd;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y + s.h);
      ctx.quadraticCurveTo(s.x + s.w / 2, s.y - 8, s.x + s.w, s.y + s.h);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "rgba(255,248,220,.85)"; roundRect(s.x + 4, s.y + 1.5, s.w - 8, 3, 2); ctx.fill();
      ctx.strokeStyle = "rgba(170,130,60,.55)"; ctx.lineWidth = 2; ctx.lineCap = "round"; // ondulações
      for (let i = 0; i < 3; i++) {
        const ox = s.x + 18 + (i * (s.w - 36)) / 2;
        ctx.beginPath(); ctx.arc(ox, s.y + 10 + (i % 2) * 4, 11, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
      }
      ctx.fillStyle = "#8a5a2b"; ctx.font = "bold 13px system-ui"; ctx.textAlign = "center";
      ctx.fillText(rising ? "▲" : falling ? "▼" : "◆", s.x + s.w / 2, s.y + s.h - 4);
      return;
    }
    if (s.type === "movel") { // plataforma móvel de madeira com setas de direção
      ctx.fillStyle = "rgba(20,20,40,.22)";
      roundRect(s.x + 3, s.y + 10, s.w, s.h, 8); ctx.fill();
      ctx.fillStyle = "#8a5a2b"; roundRect(s.x, s.y, s.w, s.h, 8); ctx.fill();
      ctx.fillStyle = "#a9743a"; roundRect(s.x + 2, s.y + 2, s.w - 4, 7, 5); ctx.fill();
      ctx.strokeStyle = "rgba(0,0,0,.25)"; ctx.lineWidth = 2;
      for (let x = s.x + 22; x < s.x + s.w - 8; x += 22) { ctx.beginPath(); ctx.moveTo(x, s.y + 3); ctx.lineTo(x, s.y + s.h - 3); ctx.stroke(); }
      ctx.fillStyle = "#5d4128";
      for (const bx of [s.x + 8, s.x + s.w - 8]) { ctx.beginPath(); ctx.arc(bx, s.y + s.h / 2, 2.6, 0, 7); ctx.fill(); }
      // setas a indicar o vaivém
      ctx.fillStyle = "rgba(255,255,255,.9)"; ctx.font = "bold 13px system-ui"; ctx.textAlign = "center";
      const horiz = Math.abs(s.dx || 0) >= Math.abs(s.dy || 0);
      const moving = horiz ? (s.dxStep || 0) : (s.dyStep || 0);
      const arrow = horiz ? (moving >= 0 ? "»" : "«") : (moving >= 0 ? "▾" : "▴");
      ctx.fillText(arrow, s.x + s.w / 2, s.y + s.h / 2 + 5);
      // cordas para cima (só visual)
      ctx.strokeStyle = "rgba(90,60,30,.55)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(s.x + 10, s.y); ctx.lineTo(s.x + 10, s.y - 26); ctx.moveTo(s.x + s.w - 10, s.y); ctx.lineTo(s.x + s.w - 10, s.y - 26); ctx.stroke();
      return;
    }
    if (s.type === "crosta") { // crosta de pedra arrefecida sobre a lava
      const stress = s.temp && !s.rainCrust ? Math.min(1, (s.standT || 0) / FIRE.CRUST_SINK) : 0;
      const shakeX = stress > 0.55 ? (Math.random() - 0.5) * 3 * stress : 0; // treme antes de afundar
      const x = s.x + shakeX;
      ctx.fillStyle = "rgba(20,10,8,.3)";
      roundRect(x + 3, s.y + 8, s.w, s.h, 7); ctx.fill();
      const grd = ctx.createLinearGradient(x, s.y, x, s.y + s.h);
      if (s.rainCrust) { grd.addColorStop(0, "#8a9aa8"); grd.addColorStop(1, "#5a6a78"); }
      else { grd.addColorStop(0, "#6e5a52"); grd.addColorStop(1, "#3e2f2a"); }
      ctx.fillStyle = grd; roundRect(x, s.y, s.w, s.h, 7); ctx.fill();
      ctx.fillStyle = s.rainCrust ? "rgba(200,225,240,.75)" : "rgba(255,190,140,.35)";
      roundRect(x + 3, s.y + 2, s.w - 6, 4, 2); ctx.fill();
      // fendas brilhantes (mais quentes sob stress)
      ctx.strokeStyle = s.rainCrust ? "rgba(160,200,225,.8)" : `rgba(255,${Math.round(140 - stress * 40)},60,${0.55 + stress * 0.4})`;
      ctx.lineWidth = 2; ctx.lineCap = "round";
      const nCracks = s.temp ? 3 : 2;
      for (let i = 0; i < nCracks; i++) {
        const cxp = x + s.w * (0.25 + i * 0.25) + rnd(s.x + i * 31) * 8;
        ctx.beginPath(); ctx.moveTo(cxp - 8, s.y + 4); ctx.lineTo(cxp, s.y + 9); ctx.lineTo(cxp + 8, s.y + 5); ctx.stroke();
      }
      if (s.temp && stress > 0.05) { // barra de aviso discreta por cima
        ctx.fillStyle = "rgba(0,0,0,.35)"; roundRect(x + s.w / 2 - 16, s.y - 12, 32, 5, 2); ctx.fill();
        ctx.fillStyle = stress > 0.7 ? "#ff5a3d" : "#ffb03d";
        roundRect(x + s.w / 2 - 15, s.y - 11, 30 * (1 - stress), 3, 2); ctx.fill();
      }
      if (s.rainCrust && Math.random() < 0.4) { // vapor da crosta molhada
        G.particles.push({ x: x + Math.random() * s.w, y: s.y, vx: 0, vy: -34, ttl: 0.4, cor: "#d8e8f0" });
      }
      return;
    }
    if (s.type === "calor") { // plataforma de calor: laje de pedra com jato térmico
      const rising = (s.dyStep || 0) < -0.4;
      ctx.fillStyle = "rgba(20,10,8,.3)";
      roundRect(s.x + 3, s.y + 9, s.w, s.h, 8); ctx.fill();
      const grd = ctx.createLinearGradient(s.x, s.y, s.x, s.y + s.h);
      grd.addColorStop(0, "#7a5a4a"); grd.addColorStop(1, "#46322a");
      ctx.fillStyle = grd; roundRect(s.x, s.y, s.w, s.h, 8); ctx.fill();
      ctx.fillStyle = "#a87a5a"; roundRect(s.x + 2, s.y + 2, s.w - 4, 6, 4); ctx.fill();
      // boca do jato por baixo
      ctx.fillStyle = "#33241e"; roundRect(s.x + s.w / 2 - 14, s.y + s.h - 4, 28, 7, 3); ctx.fill();
      if (rising) {
        drawGlow(s.x + s.w / 2, s.y + s.h + 10, 42, "rgba(255,140,60,.5)", 0.8);
        ctx.fillStyle = "#ffb03d";
        ctx.beginPath(); ctx.moveTo(s.x + s.w / 2 - 9, s.y + s.h + 2); ctx.quadraticCurveTo(s.x + s.w / 2, s.y + s.h + 20 + Math.sin(t * 16 + s.x) * 3, s.x + s.w / 2 + 9, s.y + s.h + 2); ctx.fill();
        ctx.fillStyle = "#ffd54d";
        ctx.beginPath(); ctx.moveTo(s.x + s.w / 2 - 4.5, s.y + s.h + 2); ctx.quadraticCurveTo(s.x + s.w / 2, s.y + s.h + 12, s.x + s.w / 2 + 4.5, s.y + s.h + 2); ctx.fill();
      }
      ctx.fillStyle = "rgba(255,255,255,.9)"; ctx.font = "bold 13px system-ui"; ctx.textAlign = "center";
      ctx.fillText(rising ? "▴" : "▾", s.x + s.w / 2, s.y + s.h / 2 + 5);
      return;
    }
    if (s.type === "cortina") { // cortina de chamas: a forma de fogo atravessa
      drawGlow(s.x + s.w / 2, s.y + s.h / 2, s.h * 0.7, "rgba(255,120,50,.4)", 0.75);
      ctx.fillStyle = "rgba(74,38,32,.85)"; roundRect(s.x - 3, s.y + s.h - 12, s.w + 6, 14, 5); ctx.fill();
      ctx.globalAlpha = 0.82;
      for (let y = s.y + s.h - 6; y > s.y - 8; y -= 18) {
        const fx = s.x + s.w / 2 + Math.sin(t * 10 + y * 0.3) * 4;
        const fh = 22 + Math.sin(t * 13 + y * 0.5) * 5;
        ctx.fillStyle = "#d63c2a";
        ctx.beginPath(); ctx.moveTo(fx - 13, y); ctx.quadraticCurveTo(fx, y - fh, fx + 13, y); ctx.quadraticCurveTo(fx, y + 5, fx - 13, y); ctx.fill();
        ctx.fillStyle = "#ffd54d";
        ctx.beginPath(); ctx.moveTo(fx - 6, y); ctx.quadraticCurveTo(fx, y - fh * 0.6, fx + 6, y); ctx.fill();
      }
      ctx.globalAlpha = 1;
      return;
    }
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
    // teto andável lunar: a face de apoio é a inferior — desenha espelhado
    const moonCeil = G.level && G.level.moon && s.y + s.h <= 160;
    if (moonCeil) { ctx.save(); ctx.translate(0, 2 * s.y + s.h); ctx.scale(1, -1); }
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
    if (s.surface === "gelo") { // topo de gelo brilhante por cima da relva/neve
      const grd = ctx.createLinearGradient(s.x, s.y, s.x + s.w, s.y + 16);
      grd.addColorStop(0, "rgba(230,250,255,.95)"); grd.addColorStop(0.5, "rgba(168,220,247,.9)"); grd.addColorStop(1, "rgba(210,242,255,.95)");
      ctx.fillStyle = grd; roundRect(s.x, s.y - 2, s.w, 13, 6); ctx.fill();
      ctx.strokeStyle = "rgba(90,167,212,.8)"; ctx.lineWidth = 1.6; ctx.stroke();
      ctx.strokeStyle = "rgba(255,255,255,.85)"; ctx.lineWidth = 2; ctx.lineCap = "round";
      for (let x = s.x + 14; x < s.x + s.w - 20; x += 46) { // riscos de brilho
        ctx.beginPath(); ctx.moveTo(x, s.y + 7); ctx.lineTo(x + 18, s.y + 3); ctx.stroke();
      }
      const tw = Math.abs(Math.sin(t * 2 + s.x));
      if (tw > 0.8) { ctx.fillStyle = "rgba(255,255,255,.95)"; starGlyph(s.x + 30 + (Math.floor(t) % 3) * 60, s.y + 4, 4.4, t); ctx.fill(); }
    }
    ctx.strokeStyle = "rgba(0,0,0,.22)"; ctx.lineWidth = 2;
    roundRect(s.x, s.y, s.w, s.h, floating ? 9 : 7); ctx.stroke();
    if (floating) { // parafusos nos cantos dos blocos flutuantes
      ctx.fillStyle = "rgba(0,0,0,.3)";
      for (const [bx, by] of [[s.x + 8, s.y + s.h - 8], [s.x + s.w - 8, s.y + s.h - 8]]) {
        ctx.beginPath(); ctx.arc(bx, by, 2.6, 0, 7); ctx.fill();
      }
    }
    if (moonCeil) ctx.restore();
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
    // sombra do lado da superfície (ajuda a pousar; invertida, fica acima da cabeça)
    if (!p.loop) {
      ctx.fillStyle = "rgba(20,20,40,.22)";
      ctx.beginPath(); ctx.ellipse(cx, p.grav < 0 ? p.y - 3 : p.y + p.h + 3, R * 0.85, 4.6, 0, 0, 7); ctx.fill();
    }
    // aura das Chaves: anel dourado + fragmentos em órbita (evolui com cada chave)
    const aura = auraParams(keysCount(save));
    if (aura.ring) {
      const pulse = 1 + Math.sin(t * 3.2) * 0.06;
      drawGlow(cx, cy, (R + aura.radius * 2.2) * pulse, "rgba(255,213,77,.35)", aura.alpha * 0.8);
      ctx.strokeStyle = `rgba(255,213,77,${aura.alpha})`; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.arc(cx, cy, (R + aura.radius) * pulse, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = `rgba(255,240,180,${aura.alpha * 0.55})`; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(cx, cy, (R + aura.radius * 0.55) * pulse, t * 1.7, t * 1.7 + 4.4); ctx.stroke();
      ctx.fillStyle = "#ffd54d";
      for (let i = 0; i < aura.fragments; i++) {
        const a = t * 2.3 + (i * Math.PI * 2) / Math.max(1, aura.fragments);
        const fr = R + aura.radius + 6;
        starGlyph(cx + Math.cos(a) * fr, cy + Math.sin(a) * fr * 0.82, 3.6, a); ctx.fill();
      }
      if (save.seal) { // halo completo do Selo da 13ª Fita
        ctx.strokeStyle = "rgba(255,250,210,.95)"; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.ellipse(cx, p.grav < 0 ? p.y + p.h + 8 : p.y - 8, R * 0.72, 5, 0, 0, 7); ctx.stroke();
      }
    }
    ctx.save();
    if (p.loop) { // no loop roda à volta do centro, cabeça para o centro da pista
      ctx.translate(cx, cy);
      ctx.rotate(p.tilt || 0);
      ctx.translate(-cx, -cy);
    } else {
      // pivô de squash na face da superfície; invertida, flip vertical em torno do centro
      const surfY = p.grav < 0 ? p.y : p.y + p.h;
      ctx.translate(cx, surfY);
      ctx.rotate(lean + (p.tilt || 0));
      ctx.scale(1 + sq * 0.7, 1 - sq);
      ctx.translate(-cx, -surfY);
      if (p.grav < 0) { ctx.translate(cx, cy); ctx.scale(1, -1); ctx.translate(-cx, -cy); }
    }
    if (p.ball) { // bolinha de chama a girar (alta velocidade / loop / arranque)
      const ballGrad = cached("ball_" + (p.form || "base") + "_" + p.w, () => {
        const g = ctx.createRadialGradient(-6, -9, 4, 0, 0, p.w * 0.8);
        g.addColorStop(0, "#fff7d6"); g.addColorStop(0.35, c1); g.addColorStop(1, c2);
        return g;
      });
      ctx.save();
      ctx.translate(cx, cy);
      ctx.fillStyle = ballGrad;
      ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(120,50,10,.35)"; ctx.lineWidth = 2; ctx.stroke();
      ctx.rotate(p.spinA || 0);
      ctx.strokeStyle = c2; ctx.lineWidth = 4.4; ctx.lineCap = "round";
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI * 2) / 3;
        ctx.beginPath(); ctx.arc(0, 0, R * 0.62, a, a + 1.5); ctx.stroke();
      }
      ctx.fillStyle = "#ffd54d";
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI * 2) / 3 + 0.85;
        ctx.beginPath(); ctx.arc(Math.cos(a) * R * 0.82, Math.sin(a) * R * 0.82, 3.2, 0, 7); ctx.fill();
      }
      ctx.restore();
      if (p.shield) {
        ctx.strokeStyle = "rgba(245,179,1,.95)"; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(cx, cy, R * 1.22, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
      if (p.charging) { // medidor do arranque
        ctx.fillStyle = "rgba(0,0,0,.35)"; roundRect(cx - 27, p.y - 20, 54, 9, 4); ctx.fill();
        ctx.fillStyle = p.charge < 0.6 ? "#ffd54d" : "#e2543e";
        roundRect(cx - 25, p.y - 18, 50 * p.charge, 5, 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      return;
    }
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
    if (!p.onGround && p.vy * (p.grav || 1) > 520) { // «o» a cair depressa (nos dois sentidos)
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
    // Âncora ativa: anel lunar + glifo; pisca no último segundo (telégrafo)
    if (G.anchorT > 0) {
      const warn = G.anchorT <= MOON.ANCHOR_WARN;
      const blink = !warn || Math.floor(t * 6) % 2 === 0;
      if (blink) {
        ctx.strokeStyle = warn ? "rgba(255,210,90,.95)" : "rgba(140,190,255,.9)"; ctx.lineWidth = 2.6;
        ctx.beginPath(); ctx.arc(cx, cy, R * 1.34, 0, Math.PI * 2); ctx.stroke();
        drawCardGlyph("ancora", cx, p.grav < 0 ? p.y + p.h + 16 : p.y - 16, 0.95, warn ? "#ffd54d" : "#a8c8ff");
        ctx.fillStyle = "rgba(10,20,50,.4)"; roundRect(cx - 18, p.grav < 0 ? p.y + p.h + 26 : p.y - 32, 36, 5, 2); ctx.fill();
        ctx.fillStyle = warn ? "#ffd54d" : "#a8c8ff";
        roundRect(cx - 17, p.grav < 0 ? p.y + p.h + 27 : p.y - 31, 34 * Math.max(0, Math.min(1, G.anchorT / MOON.ANCHOR_TIME)), 3, 2); ctx.fill();
      }
    }
    // Luar ativo: anel prateado + glifo; pisca no último segundo (telégrafo)
    if (G.lunarT > 0 || G._lunarGrace) {
      const warn = G.lunarT <= FORGE.LUNAR_WARN;
      const blink = !warn || Math.floor(t * 6) % 2 === 0;
      if (blink) {
        ctx.strokeStyle = warn ? "rgba(255,210,90,.95)" : "rgba(215,228,255,.9)"; ctx.lineWidth = 2.6;
        ctx.beginPath(); ctx.arc(cx, cy, R * 1.34, 0, Math.PI * 2); ctx.stroke();
        drawCardGlyph("luar", cx, p.grav < 0 ? p.y + p.h + 16 : p.y - 16, 0.95, warn ? "#ffd54d" : "#dfe9ff");
        ctx.fillStyle = "rgba(10,20,50,.4)"; roundRect(cx - 18, p.grav < 0 ? p.y + p.h + 26 : p.y - 32, 36, 5, 2); ctx.fill();
        ctx.fillStyle = warn ? "#ffd54d" : "#dfe9ff";
        roundRect(cx - 17, p.grav < 0 ? p.y + p.h + 27 : p.y - 31, 34 * Math.max(0, Math.min(1, G.lunarT / FORGE.LUNAR_TIME)), 3, 2); ctx.fill();
      }
    }
    // Tempo ativo: anel azul + glifo do relógio; pisca no último segundo
    if (G.tempoT > 0) {
      const warn = G.tempoT <= CHOIR.TEMPO_WARN;
      const blink = !warn || Math.floor(t * 6) % 2 === 0;
      if (blink) {
        ctx.strokeStyle = warn ? "rgba(255,210,90,.95)" : "rgba(93,185,242,.9)"; ctx.lineWidth = 2.6;
        ctx.beginPath(); ctx.arc(cx, cy, R * 1.34, 0, Math.PI * 2); ctx.stroke();
        drawCardGlyph("tempo", cx, p.grav < 0 ? p.y + p.h + 16 : p.y - 16, 0.95, warn ? "#ffd54d" : "#5db9f2");
        ctx.fillStyle = "rgba(10,20,50,.4)"; roundRect(cx - 18, p.grav < 0 ? p.y + p.h + 26 : p.y - 32, 36, 5, 2); ctx.fill();
        ctx.fillStyle = warn ? "#ffd54d" : "#5db9f2";
        roundRect(cx - 17, p.grav < 0 ? p.y + p.h + 27 : p.y - 31, 34 * Math.max(0, Math.min(1, G.tempoT / CHOIR.TEMPO_TIME)), 3, 2); ctx.fill();
      }
    }
    // inversão pendente: anel de aviso âmbar a pulsar até pousar
    if (p._gravPending) {
      const pul = 1 + Math.sin(t * 10) * 0.08;
      ctx.strokeStyle = "rgba(255,190,60,.95)"; ctx.lineWidth = 3;
      ctx.setLineDash([7, 5]);
      ctx.beginPath(); ctx.arc(cx, cy, R * 1.5 * pul, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "#ffbe3c"; ctx.font = "bold 14px system-ui"; ctx.textAlign = "center";
      ctx.fillText(p._pendingSign < 0 ? "▲" : "▼", cx, p.grav < 0 ? p.y + p.h + 22 : p.y - 12);
    }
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
    correnteza: '<svg viewBox="0 0 24 24"><path d="M2 9c2.5-2 5-2 7.5 0s5 2 7.5 0 3.5-1.6 5-.8M2 15c2.5-2 5-2 7.5 0s5 2 7.5 0 3.5-1.6 5-.8" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round"/></svg>',
    chuva: '<svg viewBox="0 0 24 24"><path d="M7 15a4.5 4.5 0 1 1 .8-8.9A5.5 5.5 0 0 1 18.5 8 3.8 3.8 0 0 1 17.5 15z" fill="currentColor"/><path d="M8 18l-1 2.4M12.5 18l-1 2.4M17 18l-1 2.4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    vendaval: '<svg viewBox="0 0 24 24"><path d="M3 8h12a2.8 2.8 0 1 0-2.8-2.8M3 12.5h16a2.6 2.6 0 1 1-2.6 2.6M3 17h8" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round"/></svg>',
    lume: '<svg viewBox="0 0 24 24"><path d="M12 2l6 9-6 11L6 11z" fill="currentColor"/><path d="M3 5l2.4 2.4M21 5l-2.4 2.4M2 12h3.4M18.6 12H22" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    florescer: '<svg viewBox="0 0 24 24"><path d="M12 11c1.8-3.6 1.8-6.4 0-9-1.8 2.6-1.8 5.4 0 9zm0 0c3.9-1 6.3-2.8 7.4-5.6-3.1-.4-5.7 1.3-7.4 5.6zm0 0c2.6 3.1 5 4.5 8 4.4-.9-3-3.4-4.7-8-4.4zm0 0c-2.6 3.1-5 4.5-8 4.4.9-3 3.4-4.7 8-4.4zm0 0C8.1 10 5.7 8.2 4.6 5.4c3.1-.4 5.7 1.3 7.4 5.6z" fill="currentColor"/><path d="M12 15v7" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
    ancora: '<svg viewBox="0 0 24 24"><circle cx="12" cy="4" r="2.2" stroke="currentColor" stroke-width="2.2" fill="none"/><path d="M12 6.5V21M5.5 10.5h13M4 14c0 4.4 3.6 7 8 7s8-2.6 8-7M4 14L2.2 17M20 14l1.8 3" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    luar: '<svg viewBox="0 0 24 24"><path d="M20 13.5A8.5 8.5 0 1 1 10.5 4a7 7 0 0 0 9.5 9.5z" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linejoin="round"/><path d="M17.5 3.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" fill="currentColor"/></svg>',
    estrelaguia: '<svg viewBox="0 0 24 24"><path d="M15 3l1.9 4.4L21.5 8l-3.6 3 1 4.6L15 13.2l-3.9 2.4 1-4.6-3.6-3 4.6-.6z" fill="currentColor"/><path d="M9 14L3 20M12 15.5L7.5 21M6.5 11.5L2.5 16" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
    reflexo: '<svg viewBox="0 0 24 24"><path d="M8.2 3.2c1.6 2.6 2.2 4.6 1.7 6.8-.4 1.9-1.7 3-3 2.7-1.4-.3-2-2-1.2-3.9.5-1.1.3-2.2-.2-3.4.7 1.2 1.1.2 1.6-1.1.3-.7.7-1 1.1-1.1z" fill="currentColor"/><path d="M15.8 3.2c-1.6 2.6-2.2 4.6-1.7 6.8.4 1.9 1.7 3 3 2.7 1.4-.3 2-2 1.2-3.9-.5-1.1-.3-2.2.2-3.4-.7 1.2-1.1.2-1.6-1.1-.3-.7-.7-1-1.1-1.1z" fill="currentColor"/><path d="M12 2.5v19" stroke="currentColor" stroke-width="1.6" stroke-dasharray="3 2.4" stroke-linecap="round"/></svg>',
    tempo: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.6" stroke="currentColor" stroke-width="2.3" fill="none"/><path d="M12 7v5.2l3.4 2" stroke="currentColor" stroke-width="2.3" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 2.2v2.4M12 19.4v2.4M2.2 12h2.4M19.4 12h2.4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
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
      btn.innerHTML = `<span class="carta-tecla">${i + 1}</span><span class="carta-icone">${CARD_ICONS[id]}</span><span class="carta-nome">${cardName(LANG, id)}</span><span class="carta-desc">${cardDesc(LANG, id)}</span>`;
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

  function confetti(n) { // confete DOM no ecrã visível (fim de fase ou cerimónia)
    const box = G.screen === "chave" ? $("#confete-chave") : $("#confete");
    if (!box) return;
    box.innerHTML = "";
    const cores = ["#e2543e", "#f5b301", "#3e9be2", "#4caf50", "#9b59d0", "#ff8a3d"];
    for (let i = 0; i < (n || 42); i++) {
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
    for (const s of ["menu", "fases", "ajuda", "game", "fim", "over", "jornada", "chave"]) {
      const el = $("#tela-" + s);
      if (el) el.style.display = s === name ? "" : "none";
    }
    if (name === "fases") renderFases();
    if (name === "jornada") renderJornada();
    if (name === "menu") {
      const total = Object.values(save.stars).reduce((a, b) => a + b, 0);
      $("#menu-estrelas").textContent = total ? T("stars", { n: total, max: LEVELS.length * 3 }) : "";
      const mk = $("#menu-chaves");
      if (mk) mk.textContent = T("keysCount", { n: keysCount(save) });
    }
  }

  function levelUnlocked(i) {
    const L = LEVELS[i];
    if (L.bonus) return save.unlocked > (L.unlockAfter || 1) + 1 || !!save.stars[L.unlockAfter || 1];
    const pos = chainPos(i);
    return pos >= 0 && pos + 1 <= save.unlocked;
  }

  function renderFases() {
    const el = $("#lista-fases");
    if (!el) return;
    el.innerHTML = "";
    PHASES.forEach((ph, pi) => {
      if (!ph.levels.length && !ph.bonus.length) return; // fases futuras vivem no mapa da Jornada
      const h = document.createElement("div");
      h.className = "mundo-titulo";
      h.textContent = T("phaseTitle", { n: pi + 1, name: phaseName(LANG, pi) }) +
        (pi < 12 ? " · " + T("keyLabel", { n: pi + 1, name: keyName(LANG, pi) }) + (save.keys[pi] ? " ✓" : "") : "");
      el.appendChild(h);
      const order = ph.levels.slice();
      if (ph.bonus.length) order.splice(2, 0, ...ph.bonus); // bónus após o 2.º nível da fase
      for (const i of order) {
        const L = LEVELS[i];
        if (L.boss || L.boss2 || L.boss3 || L.boss4 || L.boss5 || L.boss6 || L.boss7 || L.boss8 || L.boss9) {
          const hb = document.createElement("div");
          hb.className = "mundo-titulo mundo-chefe";
          hb.textContent = T("finalBoss");
          el.appendChild(hb);
        }
        const locked = !levelUnlocked(i);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.dataset.level = i;
        btn.className = "fase-btn" + (locked ? " trancada" : "") + ((L.boss || L.boss2 || L.boss3 || L.boss4 || L.boss5 || L.boss6 || L.boss7 || L.boss8 || L.boss9) ? " chefe" : "") + (L.bonus ? " bonus" : "");
        btn.disabled = locked;
        const st = save.stars[i] || 0;
        btn.classList.add("tema-" + L.tema);
        const titulo = L.bonus ? T("bonusTitle", { name: levelName(LANG, i) }) : T("levelTitle", { n: localNumber(i), name: levelName(LANG, i) });
        const selo = (L.boss || L.boss2 || L.boss3 || L.boss4 || L.boss5 || L.boss6 || L.boss7 || L.boss8 || L.boss9) ? `<span class="fase-selo">${T("bossSeal")}</span>` : L.bonus ? `<span class="fase-selo selo-bonus">${T("bonusSeal")}</span>` : "";
        const direita = locked ? (L.bonus ? T("lockedBonus") : T("lockedPrev")) : "★".repeat(st) + "☆".repeat(3 - st);
        btn.innerHTML = `<span class="fase-info"><span class="fase-mini" aria-hidden="true"></span><strong>${titulo}</strong>${selo}</span><span class="fase-estrelas">${direita}</span>`;
        btn.addEventListener("click", () => startLevel(i));
        el.appendChild(btn);
      }
    });
  }

  // ---------- mapa da Jornada ao Pleroma (13 nós + hélice de DNA) ----------
  function renderJornada() {
    const box = $("#jornada-nodes");
    if (!box) return;
    const kc = keysCount(save);
    const intro = $("#jornada-intro");
    if (intro) intro.textContent = T("journeyIntro");
    const kcEl = $("#jornada-chaves");
    if (kcEl) kcEl.textContent = T("keysCount", { n: kc });
    const hel = $("#jornada-helix");
    if (hel) {
      let svg = '<svg viewBox="0 0 120 320" width="120" height="320" aria-hidden="true">';
      for (let i = 0; i < 12; i++) {
        const y = 302 - i * 24;
        const lit = save.keys[i];
        const wob = Math.sin(i * 1.15) * 10;
        svg += `<line x1="${34 + wob}" y1="${y}" x2="${86 - wob}" y2="${y}" stroke="${lit ? "#ffd54d" : "#39434e"}" stroke-width="${lit ? 4 : 2}" opacity="${lit ? 0.95 : 0.55}"/>`;
        svg += `<circle cx="${34 + wob}" cy="${y}" r="${lit ? 6 : 4}" fill="${lit ? "#ffd54d" : "#4a5a6a"}"/>`;
        svg += `<circle cx="${86 - wob}" cy="${y}" r="${lit ? 6 : 4}" fill="${lit ? "#39c2ff" : "#3a4a5a"}"/>`;
      }
      svg += `<circle cx="60" cy="12" r="${save.seal ? 8 : 5}" fill="${save.seal ? "#fff7cc" : "#39434e"}"/>`;
      svg += "</svg>";
      hel.innerHTML = svg;
    }
    box.innerHTML = "";
    PHASES.forEach((ph, pi) => {
      const done = pi < 12 && save.keys[pi];
      const hasLevels = ph.levels.length > 0;
      const unlockedPhase = pi === 0 || (pi <= 12 && save.keys[pi - 1]);
      const current = hasLevels && unlockedPhase && !done;
      const stars = ph.levels.concat(ph.bonus).reduce((a, li) => a + (save.stars[li] || 0), 0);
      const starsMax = (ph.levels.length + ph.bonus.length) * 3;
      let state;
      if (ph.celestial) state = save.seal ? T("sealWon") : kc >= 12 ? T("comingSoon") : T("celestialLocked");
      else if (done) state = T("keyLabel", { n: pi + 1, name: keyName(LANG, pi) }) + " ✓";
      else if (current) state = T("keyLabel", { n: pi + 1, name: keyName(LANG, pi) });
      else if (!hasLevels) state = T("comingSoon");
      else state = T("phaseLocked");
      const node = document.createElement("button");
      node.type = "button";
      node.className = "jornada-node" + (done ? " done" : "") + (current ? " current" : "") + (ph.celestial ? " celestial" : "");
      node.disabled = !(hasLevels && unlockedPhase);
      node.innerHTML = `<span class="jn-num">${pi + 1}</span>` +
        `<span class="jn-main"><strong>${T("phaseTitle", { n: pi + 1, name: phaseName(LANG, pi) })}</strong>` +
        `<span class="jn-state${done ? " lit" : ""}">${state}</span></span>` +
        (starsMax ? `<span class="jn-stars">★ ${stars}/${starsMax}</span>` : "");
      node.addEventListener("click", () => showScreen("fases"));
      box.appendChild(node);
    });
  }

  function togglePause() {
    if (G.screen !== "game") return;
    G.paused = !G.paused;
    $("#pausa").style.display = G.paused ? "" : "none";
  }

  // botões
  $("#btn-jogar").addEventListener("click", () => {
    const chain = chainLevels();
    startLevel(chain[Math.min(save.unlocked - 1, chain.length - 1)]);
  });
  $("#btn-fases").addEventListener("click", () => showScreen("fases"));
  $("#btn-jornada").addEventListener("click", () => showScreen("jornada"));
  $("#btn-chave-jornada").addEventListener("click", () => showScreen("jornada"));
  $("#btn-chave-continuar").addEventListener("click", () => {
    const next = nextInChain(G.levelIdx);
    if (next !== null) startLevel(next); else showScreen("menu");
  });
  $("#btn-ajuda").addEventListener("click", () => showScreen("ajuda"));
  $("#btn-som").addEventListener("click", () => { save.mute = !save.mute; persist(); $("#btn-som").textContent = save.mute ? "🔇" : "🔊"; });
  $("#btn-som").textContent = save.mute ? "🔇" : "🔊";
  const btnIdioma = $("#btn-idioma");
  if (btnIdioma) btnIdioma.addEventListener("click", () => applyLanguage(LANG === "en" ? "pt" : "en"));
  document.querySelectorAll("[data-voltar]").forEach((b) => b.addEventListener("click", () => showScreen("menu")));
  $("#btn-proxima").addEventListener("click", () => {
    const next = nextInChain(G.levelIdx);
    if (next !== null) startLevel(next);
  });
  $("#btn-repetir").addEventListener("click", () => startLevel(G.levelIdx));
  $("#btn-denovo").addEventListener("click", () => startLevel(G.levelIdx));
  $("#btn-pausa").addEventListener("click", togglePause);
  $("#btn-continuar").addEventListener("click", togglePause);
  $("#btn-sair").addEventListener("click", () => { G.paused = false; $("#pausa").style.display = "none"; showScreen("menu"); });

  // versão da build: comparada com version.json (sem cache) no arranque —
  // se o servidor tiver uma versão mais nova, recarrega uma única vez
  // (guarda em sessionStorage contra ciclos), para nunca ficar preso numa
  // build antiga em cache no telemóvel
  const BUILD_VERSION = "24";
  function checkVersion() {
    try {
      if (typeof fetch !== "function") return;
      fetch("version.json", { cache: "no-store" })
        .then((r) => (r && r.ok ? r.json() : null))
        .then((v) => {
          if (!v || String(v.version) === BUILD_VERSION) return;
          try {
            if (sessionStorage.getItem("cc_reloaded_for") === String(v.version)) return;
            sessionStorage.setItem("cc_reloaded_for", String(v.version));
          } catch (_) {}
          try { location.reload(); } catch (_) {}
        })
        .catch(() => {});
    } catch (_) {}
  }

  // laço principal: física em passos fixos (estável a 60/120Hz e em frames lentos)
  const STEP = 1 / 120;
  let last = performance.now(), acc = 0, lastHudTenth = -1;
  // watchdog: se o desenho falhar repetidamente ou o tempo parar de avançar
  // com o jogo a correr, força um respawn seguro em vez de congelar
  let drawFailStreak = 0, lastTimeAdvance = performance.now(), lastGTime = -1;
  function loop(now) {
    let drawFailed = false;
    try {
      let frameDt = (now - last) / 1000;
      last = now;
      if (!(frameDt >= 0)) frameDt = 0;
      if (frameDt > 0.1) frameDt = 0.1; // evita saltos após pausa/aba lenta
      acc += frameDt;
      let steps = 0;
      while (acc >= STEP && steps < 14) { update(STEP); acc -= STEP; steps++; }
      if (steps === 14) acc = 0;
      // vigilância: jogador/câmara em estado inválido volta ao ponto de retorno
      if (G.player && (!isFinite(G.player.x) || !isFinite(G.player.y) || !isFinite(G.player.vx) || !isFinite(G.player.vy))) respawn(false);
      if (!isFinite(G.cam.x)) G.cam.x = G.player ? Math.max(0, G.player.x - VW / 2) : 0;
      try { draw(); } catch (e) {
        drawFailed = true;
        try { ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.globalAlpha = 1; } catch (_) {}
      }
    } catch (e) {
      // um erro num frame nunca mata o jogo: recupera no frame seguinte
      drawFailed = true;
      try { ctx.globalAlpha = 1; ctx.restore(); } catch (_) {}
      try { if (G.player && (!isFinite(G.player.x) || !isFinite(G.player.y))) respawn(false); } catch (_) {}
      acc = 0;
    }
    // o relógio do HUD atualiza sempre, mesmo se o desenho falhar
    try {
      if (G.screen === "game") {
        const tenth = Math.floor(G.time * 10);
        if (tenth !== lastHudTenth) { lastHudTenth = tenth; $("#hud-tempo").textContent = G.time.toFixed(1) + "s"; }
      }
    } catch (_) {}
    // watchdog de congelamento
    try {
      if (G.screen === "game" && !G.paused && G.player) {
        if (G.time !== lastGTime) { lastGTime = G.time; lastTimeAdvance = now; }
        drawFailStreak = drawFailed ? drawFailStreak + 1 : 0;
        if (drawFailStreak > 20 || now - lastTimeAdvance > 1500) {
          respawn(false);
          acc = 0; drawFailStreak = 0; lastTimeAdvance = now; lastGTime = G.time;
          G.particles.length = 0;
        }
      } else { drawFailStreak = 0; lastTimeAdvance = now; lastGTime = G.time; }
    } catch (_) {}
    requestAnimationFrame(loop);
  }
  applyLanguage(LANG);
  showScreen("menu");
  requestAnimationFrame(loop);
  checkVersion();
}
