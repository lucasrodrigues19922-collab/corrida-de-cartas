// Corrida de Cartas — motor puro do jogo (fonte única de regras).
// Usado pelo solo local (site/app.js) e, em cópia idêntica gerada por
// scripts/sync-engine.mjs, pela Edge Function do Supabase
// (supabase/functions/_shared/engine.ts). Sem dependências, sem DOM.

export const CARDS = [
  // --- 18 cartas originais ---
  { id: "salto_mola", nome: "Salto de Mola", custo: 1, poder: 2, tipo: "neutro", estilo: "salto", estagio: 0, efeito: "removeBloqueio", texto: "Remove o seu bloqueio." },
  { id: "pisao_duplo", nome: "Pisão Duplo", custo: 2, poder: 3, tipo: "neutro", estilo: "salto", estagio: 0, efeito: "dano2", texto: "Causa 2 de dano." },
  { id: "bloco_tijolo", nome: "Muro de Tijolo", custo: 2, poder: 1, tipo: "neutro", estilo: "salto", estagio: 0, efeito: "bloqueioRival", texto: "Cria 1 bloqueio no rival." },
  { id: "casco_ricochete", nome: "Casco Ricochete", custo: 3, poder: 4, tipo: "neutro", estilo: "salto", estagio: 0, efeito: "removeBloqueioDano2", texto: "Remove o seu bloqueio e causa 2 de dano." },
  { id: "estrela_curta", nome: "Pulso Estelar", custo: 4, poder: 5, tipo: "neutro", estilo: "salto", estagio: 0, efeito: "ignoraBloqueio", texto: "Ignora bloqueio neste turno." },
  { id: "bandeira_alta", nome: "Bandeira Alta", custo: 3, poder: 4, tipo: "neutro", estilo: "salto", estagio: 0, efeito: "atras2", texto: "+2 de avanço se estiver atrás." },
  { id: "arranque_anel", nome: "Arranque de Anel", custo: 1, poder: 1, tipo: "neutro", estilo: "turbo", estagio: 0, efeito: "aneis2", texto: "Ganha 2 anéis." },
  { id: "giro_rapido", nome: "Giro Rápido", custo: 1, poder: 2, tipo: "neutro", estilo: "turbo", estagio: 0, efeito: "combo1", texto: "+1 de avanço se já jogou uma carta neste turno." },
  { id: "rastro_azul", nome: "Rastro Veloz", custo: 2, poder: 3, tipo: "neutro", estilo: "turbo", estagio: 0, efeito: "compra1", texto: "Compra 1 carta." },
  { id: "descarregar_aneis", nome: "Queima de Anéis", custo: 2, poder: 2, tipo: "neutro", estilo: "turbo", estagio: 0, efeito: "queimaAneis", texto: "Consome até 2 anéis: +2 de avanço por anel." },
  { id: "curva_fechada", nome: "Curva Fechada", custo: 1, poder: 1, tipo: "neutro", estilo: "turbo", estagio: 0, efeito: "tiraAnelDano1", texto: "Remove 1 anel do rival e causa 1 de dano." },
  { id: "sprint_final", nome: "Sprint Final", custo: 3, poder: 4, tipo: "neutro", estilo: "turbo", estagio: 0, efeito: "impulso2", texto: "+2 de avanço se o impulso ativar neste turno." },
  { id: "brasa_filhote", nome: "Brasa Inicial", custo: 1, poder: 2, tipo: "fogo", estilo: "evolucao", estagio: 1, efeito: "tipo", texto: "Criatura de fogo (estágio 1)." },
  { id: "brasa_alfa", nome: "Brasa Alfa", custo: 3, poder: 4, tipo: "fogo", estilo: "evolucao", estagio: 2, efeito: "dano2", texto: "Causa 2 de dano. Evolui sobre uma criatura de estágio 1 do mesmo tipo." },
  { id: "gota_filhote", nome: "Gota Inicial", custo: 1, poder: 2, tipo: "agua", estilo: "evolucao", estagio: 1, efeito: "tipo", texto: "Criatura de água (estágio 1)." },
  { id: "gota_alfa", nome: "Gota Alfa", custo: 3, poder: 4, tipo: "agua", estilo: "evolucao", estagio: 2, efeito: "anelCompra", texto: "Ganha 1 anel e compra 1 carta. Evolui sobre uma criatura de estágio 1 do mesmo tipo." },
  { id: "broto_filhote", nome: "Broto Inicial", custo: 1, poder: 2, tipo: "planta", estilo: "evolucao", estagio: 1, efeito: "tipo", texto: "Criatura de planta (estágio 1)." },
  { id: "broto_alfa", nome: "Broto Alfa", custo: 3, poder: 4, tipo: "planta", estilo: "evolucao", estagio: 2, efeito: "removeBloqueioCura2", texto: "Remove o seu bloqueio e cura 2 de vida. Evolui sobre uma criatura de estágio 1 do mesmo tipo." },
  // --- 12 cartas da expansão (poderes recalibrados) ---
  { id: "mola_dupla", nome: "Mola Dupla", custo: 2, poder: 2, tipo: "neutro", estilo: "salto", estagio: 0, efeito: "removeBloqueioCompra", texto: "Remove o seu bloqueio e compra 1 carta." },
  { id: "bloco_ouro", nome: "Bloco Dourado", custo: 3, poder: 2, tipo: "neutro", estilo: "salto", estagio: 0, efeito: "bloqueioRivalAnel", texto: "Cria 1 bloqueio no rival e ganha 1 anel." },
  { id: "bandeira_final", nome: "Bandeira Final", custo: 4, poder: 4, tipo: "neutro", estilo: "salto", estagio: 0, efeito: "atras2", texto: "+2 de avanço se estiver atrás." },
  { id: "turbo_anel", nome: "Turbo de Anel", custo: 2, poder: 2, tipo: "neutro", estilo: "turbo", estagio: 0, efeito: "turboAnel", texto: "Ganha 1 anel. Se já tinha anel, +1 de avanço (compensa a penalidade de carregar anéis)." },
  { id: "desvio_rapido", nome: "Desvio Rápido", custo: 1, poder: 1, tipo: "neutro", estilo: "turbo", estagio: 0, efeito: "desvio", texto: "Se tiver bloqueio, remove-o; senão, remove 1 anel do rival." },
  { id: "sprint_aneis", nome: "Sprint de Anéis", custo: 3, poder: 2, tipo: "neutro", estilo: "turbo", estagio: 0, efeito: "sprintAneis", texto: "+1 de avanço por anel que tiver (máx. +3), sem consumir anéis." },
  { id: "brasa_veloz", nome: "Brasa Veloz", custo: 2, poder: 2, tipo: "fogo", estilo: "evolucao", estagio: 1, efeito: "velozImpulso", texto: "Criatura de fogo (estágio 1). +1 de avanço se o impulso ativar neste turno." },
  { id: "brasa_vulcao", nome: "Brasa Vulcão", custo: 4, poder: 5, tipo: "fogo", estilo: "evolucao", estagio: 2, efeito: "dano3", texto: "Causa 3 de dano. Evolui sobre uma criatura de estágio 1 do mesmo tipo." },
  { id: "gota_serena", nome: "Gota Serena", custo: 2, poder: 2, tipo: "agua", estilo: "evolucao", estagio: 1, efeito: "cura1", texto: "Criatura de água (estágio 1). Cura 1 de vida." },
  { id: "gota_tsunami", nome: "Gota Tsunami", custo: 4, poder: 4, tipo: "agua", estilo: "evolucao", estagio: 2, efeito: "tsunami", texto: "O rival perde 2 de avanço na fase atual (sem descer de fase) e você compra 1 carta. Evolui sobre uma criatura de estágio 1 do mesmo tipo." },
  { id: "broto_espinho", nome: "Broto Espinho", custo: 2, poder: 2, tipo: "planta", estilo: "evolucao", estagio: 1, efeito: "espinho", texto: "Criatura de planta (estágio 1). Com vantagem de tipo, cria 1 bloqueio no rival." },
  { id: "broto_floresta", nome: "Broto Floresta", custo: 4, poder: 5, tipo: "planta", estilo: "evolucao", estagio: 2, efeito: "floresta", texto: "Cura 3 de vida e ganha 2 anéis. Evolui sobre uma criatura de estágio 1 do mesmo tipo." },
];

export const CARD_MAP = Object.fromEntries(CARDS.map((c) => [c.id, c]));
export const ORIGINAL_IDS = CARDS.slice(0, 18).map((c) => c.id);
export const INITIAL_DECK = [...ORIGINAL_IDS]; // 1 cópia de cada original
export const UNLOCKS = {
  1: ["mola_dupla", "bloco_ouro", "desvio_rapido", "broto_espinho"],
  2: ["turbo_anel", "sprint_aneis", "bandeira_final", "brasa_veloz"],
  3: ["gota_serena", "brasa_vulcao", "gota_tsunami", "broto_floresta"],
};
export const BASES = [
  { id: 1, nome: "Ponte de Blocos", regra: "Cada rodada nasce 1 bloqueio para os dois lados.", bot: "Bot Tijolinho", recompensa: "2 trocas de baralho + 4 cartas novas" },
  { id: 2, nome: "Pista de Anéis", regra: "O impulso dá +2 de avanço em vez de +1.", bot: "Bot Turbina", recompensa: "4 trocas de baralho + 4 cartas novas" },
  { id: 3, nome: "Arena Elemental", regra: "Vantagem de tipo dobra o avanço da carta.", bot: "Bot Prisma", recompensa: "6 trocas de baralho + 4 cartas novas" },
  { id: 4, nome: "Fortaleza Mista", regra: "Alterna a regra das Bases 1, 2 e 3 conforme a fase do líder.", bot: "Bot Guardião", recompensa: "Título de Campeão + trocas ilimitadas" },
];

export function unlockedIds(beatenBase) {
  const ids = [...ORIGINAL_IDS];
  for (let b = 1; b <= 3; b++) if (beatenBase >= b) ids.push(...UNLOCKS[b]);
  return ids;
}
export function swapsAllowed(beatenBase) {
  if (beatenBase >= 4) return Infinity;
  return [0, 2, 4, 6][beatenBase] ?? 0;
}
export function countSwaps(deckIds) {
  const count = {};
  for (const id of deckIds) count[id] = (count[id] || 0) + 1;
  let swaps = 0;
  for (const [id, n] of Object.entries(count)) {
    const initial = ORIGINAL_IDS.includes(id) ? 1 : 0;
    swaps += Math.max(0, n - initial);
  }
  return swaps;
}
export function validateDeck(deckIds, allowedIds = null) {
  const errors = [];
  if (!Array.isArray(deckIds) || deckIds.length !== 18) errors.push("O baralho precisa de exatamente 18 cartas.");
  const count = {};
  for (const id of deckIds || []) {
    if (!CARD_MAP[id]) errors.push(`Carta desconhecida: ${id}`);
    else if (allowedIds && !allowedIds.includes(id)) errors.push(`Carta ainda bloqueada: ${CARD_MAP[id].nome}`);
    count[id] = (count[id] || 0) + 1;
    if (count[id] > 2) errors.push(`Máximo de 2 cópias: ${CARD_MAP[id]?.nome || id}`);
  }
  return { ok: errors.length === 0, errors: [...new Set(errors)] };
}

// ---------- RNG determinístico (mulberry32) ----------
function nextRand(state) {
  state.rngState = (state.rngState + 0x6d2b79f5) >>> 0;
  let t = state.rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function shuffle(state, arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand(state) * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const BEATS = { fogo: "planta", planta: "agua", agua: "fogo" };
export const hasAdvantage = (tipo, rivalTipo) => !!tipo && tipo !== "neutro" && BEATS[tipo] === rivalTipo;
export const phaseOf = (advance) => Math.min(2, Math.floor(advance / 6));
export const advanceInPhase = (advance) => (advance >= 18 ? 6 : advance % 6);

export function getActiveRule(state) {
  if (state.baseRule !== 4) return state.baseRule;
  const leader = Math.max(state.players[0].advance, state.players[1].advance);
  return phaseOf(leader) + 1; // fase 0->regra1, 1->regra2, 2->regra3
}

function newPlayer(deckIds, idx) {
  return {
    life: 15, advance: 0, rings: 0, block: 0, tipo: null, estagio: 0,
    hand: [], deck: deckIds.map((id, i) => ({ uid: `p${idx}i${i}`, id })), discard: [],
    resource: 0, resourceMax: 0, turnsTaken: 0, recycles: 0,
    cardsPlayed: 0, firstAdvanceDone: false, ignoreBlock: false,
    pendingImpulseBonus: 0, surprisePending: false,
  };
}

export function createMatch({ seed = 1, baseRule = 4, decks, firstPlayer = 0, bonusCards = [0, 0] } = {}) {
  const state = {
    seed: seed >>> 0, rngState: seed >>> 0, baseRule, firstPlayer,
    turn: firstPlayer, round: 1, turnCount: 0,
    players: [newPlayer(decks[0], 0), newPlayer(decks[1], 1)],
    log: [], winner: null, winReason: null, finished: false,
  };
  shuffle(state, state.players[0].deck);
  shuffle(state, state.players[1].deck);
  drawCards(state, 0, 4 + (bonusCards[0] || 0));
  drawCards(state, 1, 4 + (bonusCards[1] || 0));
  beginTurn(state, firstPlayer, true);
  return state;
}

function log(state, player, text) {
  state.log.push({ player, text });
  if (state.log.length > 200) state.log.splice(0, state.log.length - 200);
}

function checkWin(state) {
  if (state.finished) return;
  for (let i = 0; i < 2; i++) {
    if (state.players[i].advance >= 18) { state.winner = i; state.winReason = "fases"; state.finished = true; return; }
    if (state.players[1 - i].life <= 0) { state.winner = i; state.winReason = "vida"; state.finished = true; return; }
  }
}

function applyAdvance(state, pIdx, amount, { ignoreBlock = false } = {}) {
  const p = state.players[pIdx];
  if (amount <= 0 || state.finished) return 0;
  let adv = amount;
  if (p.block > 0 && !ignoreBlock && !p.ignoreBlock) { adv = Math.max(0, adv - 2); p.block -= 1; }
  if (p.rings > 0 && !p.firstAdvanceDone) adv = Math.max(0, adv - 1);
  p.firstAdvanceDone = true;
  p.advance = Math.min(18, p.advance + adv);
  checkWin(state);
  return adv;
}

function damage(state, pIdx, amount) {
  const p = state.players[pIdx];
  if (amount <= 0 || state.finished) return 0;
  const absorbed = Math.min(p.rings, amount);
  p.rings -= absorbed;
  const dealt = amount - absorbed;
  p.life = Math.max(0, p.life - dealt);
  checkWin(state);
  return dealt;
}

function heal(state, pIdx, amount) {
  const p = state.players[pIdx];
  p.life = Math.min(15, p.life + amount);
}

function drawCards(state, pIdx, n) {
  const p = state.players[pIdx];
  for (let k = 0; k < n; k++) {
    if (p.deck.length === 0) {
      if (p.discard.length === 0) return;
      p.deck = shuffle(state, p.discard);
      p.discard = [];
      p.recycles += 1;
      if (p.recycles > 1) { log(state, pIdx, "Reciclou o descarte outra vez e sofreu 2 de dano."); damage(state, pIdx, 2); if (state.finished) return; }
    }
    const card = p.deck.pop();
    if (p.hand.length >= 6) p.discard.push(card); else p.hand.push(card);
  }
}

function beginTurn(state, pIdx, first = false) {
  const p = state.players[pIdx];
  const rival = state.players[1 - pIdx];
  p.turnsTaken += 1;
  p.resourceMax = Math.min(5, p.turnsTaken);
  p.resource = p.resourceMax;
  p.cardsPlayed = 0; p.firstAdvanceDone = false; p.ignoreBlock = false; p.pendingImpulseBonus = 0;
  state.turn = pIdx;
  if (pIdx === state.firstPlayer) {
    if (!first) state.round += 1;
    if (getActiveRule(state) === 1) { p.block += 1; rival.block += 1; log(state, pIdx, "A Ponte de Blocos fez nascer 1 bloqueio para cada lado."); }
  }
  if (p.turnsTaken > 1) drawCards(state, pIdx, 1);
  p.surprisePending = !state.finished && phaseOf(p.advance) < phaseOf(rival.advance);
  if (p.surprisePending) log(state, pIdx, "Bloco surpresa: escolha um efeito de recuperação.");
}

export function effectiveCost(state, pIdx, card) {
  const p = state.players[pIdx];
  const evolves = card.estagio === 2 && p.estagio === 1 && p.tipo === card.tipo;
  return { cost: evolves ? Math.max(1, card.custo - 1) : card.custo, evolves };
}

export function getLegalActions(state, pIdx) {
  if (state.finished || state.turn !== pIdx) return [];
  const p = state.players[pIdx];
  if (p.surprisePending) {
    const acts = [{ type: "surprise", player: pIdx, choice: "resource" }, { type: "surprise", player: pIdx, choice: "damage" }];
    if (p.block > 0) acts.push({ type: "surprise", player: pIdx, choice: "unblock" });
    return acts;
  }
  const acts = [];
  for (const inst of p.hand) {
    const card = CARD_MAP[inst.id];
    if (effectiveCost(state, pIdx, card).cost <= p.resource) acts.push({ type: "play", player: pIdx, uid: inst.uid, cardId: inst.id });
  }
  acts.push({ type: "endTurn", player: pIdx });
  return acts;
}

function clone(state) { return JSON.parse(JSON.stringify(state)); }

export function applyAction(inputState, action) {
  const state = clone(inputState);
  if (state.finished) throw new Error("A partida já terminou.");
  if (!action || action.player !== state.turn) throw new Error("Não é o turno deste jogador.");
  const pIdx = action.player;
  const p = state.players[pIdx];
  const rival = state.players[1 - pIdx];

  if (p.surprisePending) {
    if (action.type !== "surprise") throw new Error("Escolha primeiro o efeito do bloco surpresa.");
    if (action.choice === "resource") { p.resource += 2; log(state, pIdx, "Bloco surpresa: +2 de recurso."); }
    else if (action.choice === "damage") { damage(state, 1 - pIdx, 2); log(state, pIdx, "Bloco surpresa: 2 de dano ao rival."); }
    else if (action.choice === "unblock") { if (p.block <= 0) throw new Error("Sem bloqueio para remover."); p.block = 0; log(state, pIdx, "Bloco surpresa: bloqueio removido."); }
    else throw new Error("Escolha de bloco surpresa inválida.");
    p.surprisePending = false;
    return state;
  }
  if (action.type === "surprise") throw new Error("Sem bloco surpresa neste turno.");

  if (action.type === "endTurn") {
    state.turnCount += 1;
    if (p.cardsPlayed >= 2 && !state.finished) {
      const impulso = getActiveRule(state) === 2 ? 2 : 1;
      const total = impulso + p.pendingImpulseBonus;
      const applied = applyAdvance(state, pIdx, total);
      log(state, pIdx, `Impulso ativado: +${applied} de avanço.`);
    }
    if (!state.finished) beginTurn(state, 1 - pIdx);
    return state;
  }

  if (action.type !== "play") throw new Error("Ação desconhecida.");
  const handIdx = p.hand.findIndex((c) => c.uid === action.uid);
  if (handIdx < 0) throw new Error("Carta fora da mão.");
  const inst = p.hand[handIdx];
  const card = CARD_MAP[inst.id];
  const { cost, evolves } = effectiveCost(state, pIdx, card);
  if (cost > p.resource) throw new Error("Recurso insuficiente.");

  p.resource -= cost;
  p.hand.splice(handIdx, 1);
  p.discard.push(inst);
  const playedBefore = p.cardsPlayed;
  p.cardsPlayed += 1;

  const advantage = hasAdvantage(card.tipo, rival.tipo);
  const behind = p.advance < rival.advance;
  const hadRing = p.rings > 0;

  // Pré-efeitos que libertam o avanço desta carta
  if (["removeBloqueio", "removeBloqueioDano2", "removeBloqueioCura2", "removeBloqueioCompra"].includes(card.efeito)) p.block = 0;
  if (card.efeito === "desvio") { if (p.block > 0) p.block = 0; else rival.rings = Math.max(0, rival.rings - 1); }
  if (card.efeito === "ignoraBloqueio") p.ignoreBlock = true;
  if (card.efeito === "queimaAneis") { const used = Math.min(2, p.rings); p.rings -= used; p._queimaBonus = used * 2; }
  if (card.efeito === "turboAnel") p.rings = Math.min(4, p.rings + 1);

  // Avanço da carta
  let bonus = 0;
  if (advantage) bonus += 2;
  if (card.efeito === "atras2" && behind) bonus += 2;
  if (card.efeito === "combo1" && playedBefore >= 1) bonus += 1;
  if (card.efeito === "impulso2" && p.cardsPlayed >= 2) bonus += 2;
  if (card.efeito === "queimaAneis") bonus += p._queimaBonus || 0;
  if (card.efeito === "turboAnel" && hadRing) bonus += 1;
  if (card.efeito === "sprintAneis") bonus += Math.min(3, p.rings);
  let cardAdvance = card.poder + bonus;
  if (getActiveRule(state) === 3 && advantage) cardAdvance *= 2;
  const applied = applyAdvance(state, pIdx, cardAdvance);
  log(state, pIdx, `Jogou ${card.nome} e avançou ${applied}.`);

  // Evolução / tipo ativo
  if (card.estagio === 1) { p.tipo = card.tipo; p.estagio = 1; }
  if (card.estagio === 2) {
    if (evolves) { p.estagio = 2; const evo = applyAdvance(state, pIdx, 2); log(state, pIdx, `Evoluiu para ${card.nome}: +${evo} de avanço.`); }
    else { p.tipo = card.tipo; p.estagio = 2; }
  }
  if (card.efeito === "velozImpulso") p.pendingImpulseBonus += 1;

  if (!state.finished) {
    switch (card.efeito) {
      case "dano2": damage(state, 1 - pIdx, 2); break;
      case "dano3": damage(state, 1 - pIdx, 3); break;
      case "removeBloqueioDano2": damage(state, 1 - pIdx, 2); break;
      case "bloqueioRival": rival.block += 1; break;
      case "bloqueioRivalAnel": rival.block += 1; p.rings = Math.min(4, p.rings + 1); break;
      case "aneis2": p.rings = Math.min(4, p.rings + 2); break;
      case "compra1": drawCards(state, pIdx, 1); break;
      case "removeBloqueioCompra": drawCards(state, pIdx, 1); break;
      case "tiraAnelDano1": rival.rings = Math.max(0, rival.rings - 1); damage(state, 1 - pIdx, 1); break;
      case "anelCompra": p.rings = Math.min(4, p.rings + 1); drawCards(state, pIdx, 1); break;
      case "removeBloqueioCura2": heal(state, pIdx, 2); break;
      case "cura1": heal(state, pIdx, 1); break;
      case "tsunami": { const floor = phaseOf(rival.advance) * 6; rival.advance = Math.max(floor, rival.advance - 2); drawCards(state, pIdx, 1); break; }
      case "espinho": if (advantage) rival.block += 1; break;
      case "floresta": heal(state, pIdx, 3); p.rings = Math.min(4, p.rings + 2); break;
      default: break;
    }
  }
  delete p._queimaBonus;
  checkWin(state);
  return state;
}

// ---------- Vista mascarada (PvP) ----------
export function maskState(state, viewer) {
  const view = clone(state);
  view.seed = null;
  view.rngState = null;
  view.seedRevealed = state.finished ? state.seed : null;
  view.players = view.players.map((p, i) => {
    const base = { ...p, deck: [], deckCount: p.deck.length, handCount: p.hand.length };
    if (i !== viewer) base.hand = p.hand.map(() => ({ uid: "oculta", id: "carta_oculta" }));
    return base;
  });
  return view;
}

// ---------- Bot ----------
function evalState(state, me) {
  const a = state.players[me];
  const b = state.players[1 - me];
  if (state.winner === me) return 10000;
  if (state.winner === 1 - me) return -10000;
  let s = (a.advance - b.advance) * 4 + ((15 - b.life) - (15 - a.life)) * 3;
  s += (phaseOf(a.advance) - phaseOf(b.advance)) * 5; // cruzar fase vale muito
  // Ritmo da corrida: turnos estimados até à meta (só informação pública)
  const myRate = 2 + a.resourceMax * 0.8;
  const oppRate = 2 + b.resourceMax * 0.8;
  s += ((18 - b.advance) / oppRate - (18 - a.advance) / myRate) * 10;
  s += a.rings * 0.8 - b.rings * 0.8;
  s += b.block * 1.6 - a.block * 1.6;
  s += a.hand.length * 0.3 - b.hand.length * 0.3;
  if (a.tipo && hasAdvantage(a.tipo, b.tipo)) s += 1.2;
  if (b.tipo && hasAdvantage(b.tipo, a.tipo)) s -= 1.2;
  // Par de evolução na própria mão vale guardar
  if (a.estagio === 1 && a.hand.some((c) => { const cd = CARD_MAP[c.id]; return cd.estagio === 2 && cd.tipo === a.tipo; })) s += 2.5;
  if (a.block > 0 && a.hand.some((c) => ["removeBloqueio", "removeBloqueioDano2", "removeBloqueioCura2", "removeBloqueioCompra", "desvio"].includes(CARD_MAP[c.id].efeito))) s += 1.2;
  if (b.advance >= 14) s += (15 - b.life) * 1.5 + b.block * 2; // rival perto da meta: dano/bloqueio valem mais
  if (a.advance >= 14) s += a.rings * 1.2;
  return s;
}

function conditionPenalty(state, pIdx, card) {
  const p = state.players[pIdx];
  const rival = state.players[1 - pIdx];
  let pen = 0;
  if (card.efeito === "queimaAneis" && p.rings === 0) pen += 3;
  if (card.efeito === "atras2" && p.advance >= rival.advance) pen += 1.5;
  if (card.efeito === "impulso2" && p.cardsPlayed === 0) pen += 1.5;
  if (card.efeito === "sprintAneis" && p.rings === 0) pen += 2;
  if (card.efeito === "turboAnel" && p.rings === 0) pen += 1;
  if (["removeBloqueio", "removeBloqueioCompra"].includes(card.efeito) && p.block === 0) pen += 0.8;
  if (card.estagio === 2 && !(p.estagio === 1 && p.tipo === card.tipo)) pen += 0.8;
  return pen;
}

function bestSurprise(state, pIdx) {
  let best = null; let bestScore = -Infinity;
  for (const act of getLegalActions(state, pIdx)) {
    const s = evalState(applyAction(state, act), pIdx);
    if (s > bestScore) { bestScore = s; best = act; }
  }
  return best;
}

function greedyStep(state, pIdx) {
  const plays = getLegalActions(state, pIdx).filter((a) => a.type === "play");
  if (!plays.length) return null;
  const current = evalState(state, pIdx);
  let best = null; let bestScore = current + 0.05;
  for (const act of plays) {
    const card = CARD_MAP[act.cardId];
    const next = applyAction(state, act);
    let s = evalState(next, pIdx) - effectiveCost(state, pIdx, card).cost * 0.35 - conditionPenalty(state, pIdx, card);
    if (next.players[pIdx].cardsPlayed >= 2) s += 1.5; // valoriza ativar o impulso
    if (s > bestScore) { bestScore = s; best = act; }
  }
  return best;
}

function sampleRivalResponseScore(state, pIdx) {
  // Expectimax justo: simula a resposta do rival amostrando a mão dele a
  // partir das cartas não vistas (baralho+mão combinados, sem saber quais
  // estão na mão). Nunca lê a mão real nem a ordem do baralho rival.
  const rivalIdx = 1 - pIdx;
  let total = 0;
  const SAMPLES = 5;
  for (let k = 0; k < SAMPLES; k++) {
    const s = clone(state);
    const rival = s.players[rivalIdx];
    const pool = [...rival.deck, ...rival.hand];
    // RNG local semeado só com informação pública (determinístico e justo)
    let seed = (s.turnCount * 2654435761 + s.players[0].advance * 97 + s.players[1].advance * 131 + k * 7919) >>> 0;
    const rnd = () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    rival.hand = pool.slice(0, rival.hand.length);
    rival.deck = pool.slice(rival.hand.length);
    let after = botPlayTurn(s, rivalIdx, { level: 1 }).state;
    if (!after.finished) {
      // Simula também o meu próximo turno; a ordem do meu baralho é
      // amostrada (não espreito o topo do meu próprio baralho).
      const mine = after.players[pIdx];
      for (let i = mine.deck.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [mine.deck[i], mine.deck[j]] = [mine.deck[j], mine.deck[i]]; }
      after = botPlayTurn(after, pIdx, { level: 1 }).state;
    }
    total += evalState(after, pIdx);
  }
  return total / SAMPLES;
}

function searchBestSequence(state, pIdx, depth = 4, opponentResponse = false) {
  // Busca de sequências de jogadas. Nunca lê a mão do rival: só simula as
  // próprias ações legais sobre o estado público + a própria mão. Com
  // opponentResponse (nível 3), cada sequência é avaliada depois de encerrar
  // o turno e simular a resposta amostrada do rival.
  let bestSeq = [];
  let bestScore = -Infinity;
  const endScore = (s) => {
    let v = evalState(s, pIdx);
    if (s.players[pIdx].cardsPlayed >= 2 && !s.finished) v += (getActiveRule(s) === 2 ? 2 : 1) * 4;
    if (opponentResponse && !s.finished) {
      const ended = applyAction(s, { type: "endTurn", player: pIdx });
      if (ended.finished) return evalState(ended, pIdx);
      v = sampleRivalResponseScore(ended, pIdx);
    }
    return v;
  };
  const walk = (s, seq, d) => {
    const v = endScore(s);
    if (v > bestScore) { bestScore = v; bestSeq = seq; }
    if (d === 0 || s.finished) return;
    for (const act of getLegalActions(s, pIdx).filter((a) => a.type === "play")) {
      walk(applyAction(s, act), [...seq, act], d - 1);
    }
  };
  walk(state, [], depth);
  return bestSeq;
}

// Níveis do bot: 0 ganancioso (Base 1), 1 busca de sequências (Base 2),
// 2 busca profunda (Base 3), 3 busca com resposta amostrada do rival (Base 4).
export const BOT_LEVEL_BY_BASE = { 1: 0, 2: 1, 3: 2, 4: 3 };

export function botPlayTurn(inputState, pIdx, { strong = false, level = null } = {}) {
  const lvl = level ?? (strong ? 2 : 0);
  let state = inputState;
  const actions = [];
  if (state.finished || state.turn !== pIdx) return { state, actions };
  if (state.players[pIdx].surprisePending) {
    const act = bestSurprise(state, pIdx);
    if (act) { state = applyAction(state, act); actions.push(act); }
  }
  if (lvl >= 1) {
    for (const act of searchBestSequence(state, pIdx, lvl >= 3 ? 6 : lvl >= 2 ? 5 : 3, lvl >= 3)) {
      state = applyAction(state, act); actions.push(act); if (state.finished) break;
    }
  } else {
    for (let guard = 0; guard < 10 && !state.finished; guard++) {
      const act = greedyStep(state, pIdx);
      if (!act) break;
      state = applyAction(state, act); actions.push(act);
    }
  }
  if (!state.finished && state.turn === pIdx) {
    const end = { type: "endTurn", player: pIdx };
    state = applyAction(state, end); actions.push(end);
  }
  return { state, actions };
}

export function botIntention(state, pIdx) {
  const p = state.players[pIdx];
  const rival = state.players[1 - pIdx];
  const rule = getActiveRule(state);
  if (state.finished) return "A partida terminou.";
  if (p.advance >= 14 || rival.life <= 4) return "O bot pode fechar a corrida neste turno.";
  if (p.block > 0) return "O bot tende a remover o próprio bloqueio antes de avançar.";
  if (rule === 1) return "O bot tende a travar a pista com bloqueios.";
  if (rule === 2) return "O bot tende a jogar 2 ou mais cartas para ativar o impulso turbinado.";
  if (rule === 3) return "O bot tende a trocar de tipo ativo e evoluir.";
  if (p.rings >= 2) return "O bot tende a guardar anéis como escudo.";
  return "O bot tende a avançar com cartas baratas.";
}

// Baralhos medianos usados nas simulações e pelos bots
function swap(deck, removeIds, addIds) {
  const d = [...deck];
  for (const id of removeIds) { const i = d.indexOf(id); if (i >= 0) d.splice(i, 1); }
  return [...d, ...addIds];
}
export function medianDeckForBase(base) {
  let d = [...INITIAL_DECK];
  if (base >= 2) d = swap(d, ["curva_fechada", "giro_rapido"], ["mola_dupla", "broto_espinho"]);
  if (base >= 3) d = swap(d, ["rastro_azul", "pisao_duplo"], ["turbo_anel", "sprint_aneis"]);
  if (base >= 4) d = swap(d, ["estrela_curta", "bloco_tijolo"], ["gota_serena", "brasa_vulcao"]);
  return d;
}
export function botDeckForBase(base) {
  if (base === 3) {
    // Bot Prisma: baralho mediano com inclinação elemental (desbloqueios até à Base 2)
    return swap(medianDeckForBase(3), ["estrela_curta", "bloco_tijolo"], ["brasa_veloz", "desvio_rapido"]);
  }
  if (base === 4) {
    // Bot Guardião: baralho mediano com finalizadores extra, mantendo sinergias
    return swap(medianDeckForBase(4), ["arranque_anel", "descarregar_aneis", "bandeira_alta"], ["casco_ricochete", "sprint_final", "broto_floresta"]);
  }
  return medianDeckForBase(base);
}
export function fairPvpDeck() { return medianDeckForBase(4); }
