// Corrida de Cartas — cliente web (solo local + PvP online via Supabase)
import {
  CARDS, CARD_MAP, BASES, INITIAL_DECK, UNLOCKS, createMatch, applyAction,
  getLegalActions, effectiveCost, maskState, botPlayTurn, botIntention,
  validateDeck, countSwaps, swapsAllowed, unlockedIds, medianDeckForBase,
  botDeckForBase, fairPvpDeck, BOT_LEVEL_BY_BASE, getActiveRule,
  phaseOf, advanceInPhase,
} from "./engine.js";

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const CFG = window.GAME_CONFIG || { SUPABASE_URL: "", SUPABASE_ANON_KEY: "" };
const ONLINE = !!(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY);

// ---------------- Som (WebAudio sintetizado) ----------------
let audioCtx = null;
function ensureAudio() {
  if (!audioCtx) { try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch { audioCtx = null; } }
  if (audioCtx?.state === "suspended") audioCtx.resume();
}
function tone(freq, dur = 0.12, type = "sine", gain = 0.08, delay = 0) {
  if (!progress.sound || !audioCtx) return;
  const t = audioCtx.currentTime + delay;
  const osc = audioCtx.createOscillator(); const g = audioCtx.createGain();
  osc.type = type; osc.frequency.value = freq;
  g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  osc.connect(g).connect(audioCtx.destination); osc.start(t); osc.stop(t + dur);
}
const sfx = {
  click: () => tone(440, 0.06, "triangle", 0.05),
  play: () => { tone(660, 0.09, "triangle", 0.07); tone(880, 0.08, "sine", 0.05, 0.05); },
  advance: () => tone(920, 0.07, "sine", 0.05),
  damage: () => tone(150, 0.16, "sawtooth", 0.09),
  ring: () => tone(1320, 0.1, "sine", 0.06),
  block: () => tone(220, 0.12, "square", 0.05),
  evolve: () => [523, 659, 784].forEach((f, i) => tone(f, 0.12, "triangle", 0.07, i * 0.07)),
  phase: () => [784, 988].forEach((f, i) => tone(f, 0.12, "triangle", 0.07, i * 0.08)),
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.16, "triangle", 0.08, i * 0.09)),
  lose: () => [392, 330, 262].forEach((f, i) => tone(f, 0.18, "triangle", 0.07, i * 0.1)),
};

// ---------------- Estado persistente ----------------
const LS = {
  get(k, fallback) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch { return fallback; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
let progress = LS.get("cc_progress_v1", null) || {
  beatenBase: 0, wins: 0, losses: 0, attempts: {}, bestTurns: null,
  deck: [...INITIAL_DECK], sound: true,
};
let pvpDeck = LS.get("cc_pvp_deck", null) || fairPvpDeck();
let p2Deck = LS.get("cc_p2_deck", null) || fairPvpDeck();
let playerId = LS.get("cc_player_id", null);
if (!playerId) { playerId = crypto.randomUUID ? crypto.randomUUID() : `p-${Date.now()}-${Math.random()}`; LS.set("cc_player_id", playerId); }
let playerName = LS.get("cc_player_name", "");
let localStats = LS.get("cc_local_stats", { trainingWins: 0, trainingLosses: 0 });
const saveProgress = () => LS.set("cc_progress_v1", progress);

function toast(msg, ms = 3200) {
  const t = $("#toast"); t.textContent = msg; t.classList.remove("hidden");
  setTimeout(() => t.classList.add("hidden"), ms);
}

// ---------------- Navegação ----------------
function show(screen) {
  $$(".screen").forEach((s) => s.classList.add("hidden"));
  $(`#screen-${screen}`).classList.remove("hidden");
  window.scrollTo(0, 0);
}
document.addEventListener("click", (e) => {
  const nav = e.target.closest("[data-nav]");
  if (!nav) return;
  ensureAudio(); sfx.click();
  const dest = nav.dataset.nav;
  if (dest === "career") renderCareer();
  if (dest === "deck") openDeckEditor("career");
  if (dest === "training") startTraining();
  if (dest === "local2p") startLocal2p();
  if (dest === "pvp") renderPvpLobby();
  if (dest === "home") renderHome();
  show(dest === "training" || dest === "local2p" ? "match" : dest);
});

$("#btn-som").addEventListener("click", () => {
  ensureAudio();
  progress.sound = !progress.sound; saveProgress();
  $("#btn-som").textContent = progress.sound ? "🔊" : "🔇";
  if (progress.sound) sfx.click();
});
$("#btn-som").textContent = progress.sound ? "🔊" : "🔇";

// ---------------- Home / Carreira ----------------
function renderHome() {
  const champ = progress.beatenBase >= 4 ? " 👑 Campeão da Fortaleza Mista!" : "";
  $("#home-resumo").textContent = progress.wins + progress.losses > 0
    ? `Carreira: ${progress.wins} vitórias · ${progress.losses} derrotas · ${unlockedIds(progress.beatenBase).length}/30 cartas desbloqueadas.${champ}`
    : "Comece pela Carreira Solo: vença a Ponte de Blocos para desbloquear suas primeiras cartas novas.";
}
function renderCareer() {
  const map = $("#career-map"); map.innerHTML = "";
  for (const base of BASES) {
    const unlocked = progress.beatenBase >= base.id - 1;
    const beaten = progress.beatenBase >= base.id;
    const attempts = progress.attempts[base.id] || 0;
    const div = document.createElement("div");
    div.className = "base-card" + (unlocked ? "" : " bloqueada");
    div.innerHTML = `
      <h3>${beaten ? "✅" : unlocked ? "🏁" : "🔒"} Base ${base.id} — ${base.nome}</h3>
      <span class="meta">${base.regra}</span>
      <span class="meta">Rival: ${base.bot} · Recompensa: ${base.recompensa}</span>
      <span class="meta">Tentativas: ${attempts}${beaten ? " · Vencida" : ""}</span>`;
    const btn = document.createElement("button");
    btn.className = "btn btn-primario"; btn.type = "button";
    btn.textContent = unlocked ? (beaten ? "Jogar de novo" : "Jogar") : "Bloqueada";
    btn.disabled = !unlocked;
    btn.addEventListener("click", () => { ensureAudio(); startSolo(base.id); });
    div.appendChild(btn);
    map.appendChild(div);
  }
  $("#career-stats").innerHTML = `
    <strong>Suas estatísticas</strong><br>
    Vitórias: ${progress.wins} · Derrotas: ${progress.losses}
    ${progress.bestTurns ? `· Vitória mais rápida: ${progress.bestTurns} turnos` : ""}
    <br>Cartas desbloqueadas: ${unlockedIds(progress.beatenBase).length}/30 · Trocas liberadas: ${progress.beatenBase >= 4 ? "ilimitadas" : swapsAllowed(progress.beatenBase)}`;
}
$("#btn-reset-career").addEventListener("click", () => {
  $("#confirm-title").textContent = "Reiniciar a carreira do zero?";
  $("#confirm-text").textContent = `Isso apaga bases vencidas, cartas desbloqueadas, baralho editado e estatísticas (${progress.wins} vitórias, ${progress.losses} derrotas). O reinício de partida continua em 1 clique.`;
  $("#modal-confirm").classList.remove("hidden");
});
$("#btn-confirm-no").addEventListener("click", () => $("#modal-confirm").classList.add("hidden"));
$("#btn-confirm-yes").addEventListener("click", () => {
  const sound = progress.sound;
  progress = { beatenBase: 0, wins: 0, losses: 0, attempts: {}, bestTurns: null, deck: [...INITIAL_DECK], sound };
  saveProgress();
  $("#modal-confirm").classList.add("hidden");
  renderCareer(); toast("Carreira reiniciada. Boa corrida!");
});

// ---------------- Editor de baralho ----------------
let deckTarget = "career"; // career | pvp | p2
let deckDraft = [];
function deckForTarget() {
  if (deckTarget === "career") return progress.deck;
  if (deckTarget === "pvp") return pvpDeck;
  return p2Deck;
}
function openDeckEditor(target) {
  deckTarget = target;
  deckDraft = [...deckForTarget()];
  renderDeckEditor();
}
function renderDeckEditor() {
  const titles = { career: "Meu Baralho (Carreira)", pvp: "Baralho PvP (todas as 30 cartas)", p2: "Baralho do Jogador 2 (todas as 30 cartas)" };
  $("#deck-title").textContent = titles[deckTarget];
  const allowed = deckTarget === "career" ? unlockedIds(progress.beatenBase) : CARDS.map((c) => c.id);
  const count = {};
  for (const id of deckDraft) count[id] = (count[id] || 0) + 1;
  const swaps = countSwaps(deckDraft);
  const limit = deckTarget === "career" ? swapsAllowed(progress.beatenBase) : Infinity;
  const v = validateDeck(deckDraft, allowed);
  const swapsOk = swaps <= limit;
  $("#deck-info").innerHTML =
    `Cartas: <b>${deckDraft.length}/18</b>` +
    (deckTarget === "career" ? ` · Trocas usadas: <b>${swaps}/${limit === Infinity ? "∞" : limit}</b>` : " · Sem limite de trocas") +
    `<br><button class="btn" type="button" id="deck-tab-career">Carreira</button> <button class="btn" type="button" id="deck-tab-pvp">PvP (Jogador 1)</button> <button class="btn" type="button" id="deck-tab-p2">Jogador 2</button>` +
    (!v.ok ? `<br>⚠️ ${v.errors.join(" ")}` : "") + (!swapsOk ? `<br>⚠️ Trocas acima do limite liberado.` : "");
  $("#deck-tab-career").onclick = () => openDeckEditor("career");
  $("#deck-tab-pvp").onclick = () => openDeckEditor("pvp");
  $("#deck-tab-p2").onclick = () => openDeckEditor("p2");
  $("#btn-deck-save").disabled = !(v.ok && swapsOk);

  const grid = $("#deck-grid"); grid.innerHTML = "";
  for (const card of CARDS) {
    const locked = !allowed.includes(card.id);
    const n = count[card.id] || 0;
    const el = document.createElement("div");
    el.className = "carta" + (locked ? " bloqueada" : "");
    const unlockBase = Object.entries(UNLOCKS).find(([, ids]) => ids.includes(card.id))?.[0];
    el.innerHTML = `
      <div class="cabeca"><span class="nome">${card.nome}</span><span class="custo">${card.custo}</span></div>
      <div class="tags"><span class="tag ${card.tipo}">${{ fogo: "🔥 Fogo", agua: "💧 Água", planta: "🌿 Planta", neutro: "Neutro" }[card.tipo]}</span>
      <span class="tag estilo">${{ salto: "Salto", turbo: "Turbo", evolucao: `Evolução ${card.estagio}` }[card.estilo]}</span></div>
      <span class="poder">Poder ${card.poder}</span>
      <span class="texto-carta">${card.texto}</span>
      ${locked ? `<span class="cadeado">🔒 Bloqueada — vença a Base ${unlockBase}</span>` : ""}
      <div class="copias">
        <button type="button" data-dec="${card.id}" ${locked || n === 0 ? "disabled" : ""}>−</button>
        <b>${n}/2</b>
        <button type="button" data-inc="${card.id}" ${locked || n >= 2 || deckDraft.length >= 18 ? "disabled" : ""}>+</button>
      </div>`;
    grid.appendChild(el);
  }
  grid.querySelectorAll("[data-inc]").forEach((b) => b.onclick = () => { deckDraft.push(b.dataset.inc); renderDeckEditor(); });
  grid.querySelectorAll("[data-dec]").forEach((b) => b.onclick = () => { deckDraft.splice(deckDraft.indexOf(b.dataset.dec), 1); renderDeckEditor(); });
}
$("#btn-deck-save").addEventListener("click", () => {
  if (deckTarget === "career") { progress.deck = [...deckDraft]; saveProgress(); }
  if (deckTarget === "pvp") { pvpDeck = [...deckDraft]; LS.set("cc_pvp_deck", pvpDeck); syncProfile(); }
  if (deckTarget === "p2") { p2Deck = [...deckDraft]; LS.set("cc_p2_deck", p2Deck); }
  sfx.play(); toast("Baralho salvo!");
});
$("#btn-deck-reset").addEventListener("click", () => {
  deckDraft = deckTarget === "career" ? [...INITIAL_DECK] : fairPvpDeck();
  renderDeckEditor();
});

// ---------------- Partidas locais ----------------
let match = null; // {mode, state, base, viewer, names, clock:{deadline,timeouts:[0,0],timerId}, busy, prevView, online?}
const RULE_NAMES = { 1: "Ponte de Blocos", 2: "Pista de Anéis", 3: "Arena Elemental", 4: "Fortaleza Mista" };

function startSolo(baseId) {
  progress.attempts[baseId] = (progress.attempts[baseId] || 0) + 1;
  saveProgress();
  const state = createMatch({
    seed: (Date.now() % 2147483647) >>> 0, baseRule: baseId,
    decks: [progress.deck, botDeckForBase(baseId)], firstPlayer: 0,
    bonusCards: baseId === 4 ? [0, 1] : [0, 0],
  });
  match = { mode: "solo", state, base: baseId, viewer: 0, names: ["Você", BASES[baseId - 1].bot], busy: false, prevView: null, clock: null };
  show("match"); renderMatch();
}
function startTraining() {
  const state = createMatch({
    seed: (Date.now() % 2147483647) >>> 0, baseRule: 4,
    decks: [pvpDeck, fairPvpDeck()], firstPlayer: 0,
  });
  match = { mode: "training", state, base: 4, viewer: 0, names: [playerName || "Você", "Bot de Treino"], busy: false, prevView: null, clock: newClock() };
  show("match"); renderMatch(); startClock();
}
function startLocal2p() {
  const state = createMatch({
    seed: (Date.now() % 2147483647) >>> 0, baseRule: 4,
    decks: [pvpDeck, p2Deck], firstPlayer: 0,
  });
  match = { mode: "local2p", state, base: 4, viewer: 0, names: ["Jogador 1", "Jogador 2"], busy: false, prevView: null, clock: newClock() };
  show("match"); renderMatch(); showGate(0);
}
function newClock() { return { deadline: null, timeouts: [0, 0], timerId: null }; }
function startClock() {
  if (!match?.clock) return;
  stopClock();
  match.clock.deadline = Date.now() + 60000;
  $("#match-timer").classList.remove("hidden");
  match.clock.timerId = setInterval(tickClock, 250);
  tickClock();
}
function stopClock() { if (match?.clock?.timerId) clearInterval(match.clock.timerId); if (match?.clock) match.clock.timerId = null; }
function tickClock() {
  if (!match?.clock?.deadline || match.state.finished) return;
  if (match.busy) { match.clock.deadline += 250; return; } // pausa durante a animação do bot
  const left = Math.max(0, Math.ceil((match.clock.deadline - Date.now()) / 1000));
  const el = $("#match-timer");
  el.textContent = `${left}s`;
  el.classList.toggle("urgente", left <= 10);
  if (left <= 0) handleTimeout();
}
function handleTimeout() {
  const p = match.state.turn;
  match.clock.timeouts[p] += 1;
  toast(`Tempo esgotado para ${match.names[p]}.`);
  if (match.clock.timeouts[p] >= 2) {
    match.state = { ...match.state, finished: true, winner: 1 - p, winReason: "tempo" };
    stopClock(); renderMatch(); finishLocalMatch();
    return;
  }
  doLocalAction({ type: "endTurn", player: p }, { fromTimeout: true });
}
function showGate(seat) {
  stopClock();
  $("#gate-title").textContent = `Vez de ${match.names[seat]}`;
  $("#gate-text").textContent = "Passe o aparelho. A mão do próximo jogador está escondida e o relógio só começa depois da confirmação.";
  $("#gate").classList.remove("hidden");
}
$("#btn-gate-ok").addEventListener("click", () => {
  $("#gate").classList.add("hidden");
  match.viewer = match.state.turn;
  renderMatch(); startClock();
});

function doLocalAction(action, { fromTimeout = false } = {}) {
  if (!match || match.busy) return;
  if (action.type === "play" || action.type === "endTurn") {
    if (!fromTimeout) match.clock && (match.clock.timeouts[action.player] = 0);
  }
  try {
    match.state = applyAction(match.state, action);
  } catch (err) { toast(err.message); return; }
  if (action.type === "play") sfx.play();
  renderMatch();
  if (match.state.finished) { stopClock(); finishLocalMatch(); return; }
  if (match.mode === "local2p" && match.state.turn !== match.viewer) { showGate(match.state.turn); return; }
  if (match.clock) {
    const humanTurn = match.mode === "local2p" || match.state.turn === 0;
    if (humanTurn) startClock(); else stopClock();
  }
  maybeBotTurn();
}
function maybeBotTurn() {
  if (!match || match.state.finished) return;
  const botSeat = match.mode === "solo" || match.mode === "training" ? 1 : null;
  if (botSeat === null || match.state.turn !== botSeat) return;
  match.busy = true;
  const level = match.mode === "solo" ? BOT_LEVEL_BY_BASE[match.base] : 2;
  const { actions } = botPlayTurn(match.state, botSeat, { level });
  let i = 0;
  const step = () => {
    if (!match || i >= actions.length) { match && (match.busy = false); renderMatch(); if (match?.clock && !match.state.finished) startClock(); return; }
    try { match.state = applyAction(match.state, actions[i]); } catch { /* ação já aplicada na simulação */ }
    i++;
    renderMatch();
    if (match.state.finished) { match.busy = false; stopClock(); finishLocalMatch(); return; }
    setTimeout(step, 620);
  };
  setTimeout(step, 500);
}
function finishLocalMatch() {
  const s = match.state;
  const winner = s.winner;
  let reward = "";
  const actions = [];
  if (match.mode === "solo") {
    if (winner === 0) {
      progress.wins += 1;
      const turns = s.players[0].turnsTaken;
      if (!progress.bestTurns || turns < progress.bestTurns) progress.bestTurns = turns;
      if (progress.beatenBase < match.base) {
        progress.beatenBase = match.base;
        const news = UNLOCKS[match.base]?.map((id) => CARD_MAP[id].nome).join(", ");
        reward = match.base === 4
          ? "👑 Você é o Campeão da Fortaleza Mista! Trocas de baralho ilimitadas liberadas."
          : `Cartas desbloqueadas: ${news}. Trocas liberadas: ${swapsAllowed(progress.beatenBase)}.`;
      } else {
        reward = "Base já vencida antes — cartas e trocas já estavam desbloqueadas.";
      }
      sfx.win();
      if (match.base < 4) actions.push({ label: `Próxima base: ${BASES[match.base].nome}`, fn: () => { hideResult(); startSolo(match.base + 1); } });
    } else {
      progress.losses += 1; sfx.lose();
      actions.push({ label: "Editar baralho", fn: () => { hideResult(); show("deck"); openDeckEditor("career"); } });
    }
    saveProgress();
    actions.push({ label: winner === 0 ? "Jogar de novo" : "Tentar de novo", fn: () => { hideResult(); startSolo(match.base); } });
  } else if (match.mode === "training") {
    if (winner === 0) { localStats.trainingWins += 1; sfx.win(); } else { localStats.trainingLosses += 1; sfx.lose(); }
    LS.set("cc_local_stats", localStats);
    reward = `Treino PvP — vitórias: ${localStats.trainingWins} · derrotas: ${localStats.trainingLosses}`;
    actions.push({ label: "Revanche", fn: () => { hideResult(); startTraining(); } });
  } else {
    actions.push({ label: "Revanche", fn: () => { hideResult(); startLocal2p(); } });
    if (winner === match.viewer) sfx.win(); else sfx.lose();
  }
  actions.push({ label: "Voltar ao menu", fn: () => { hideResult(); renderHome(); show("home"); } });
  showResult({
    title: match.mode === "local2p" ? `${match.names[winner]} venceu!` : winner === 0 ? "🏆 Vitória!" : "Derrota",
    text: s.winReason === "fases" ? "Vitória por cruzar as 3 fases." : s.winReason === "vida" ? "Vitória por zerar a vida do rival." : "Vitória por desistência (tempo esgotado 2x).",
    reward, actions,
  });
}
function showResult({ title, text, reward = "", actions = [] }) {
  $("#result-title").textContent = title;
  $("#result-text").textContent = text;
  $("#result-reward").textContent = reward;
  const box = $("#result-actions"); box.innerHTML = "";
  actions.forEach((a, i) => {
    const b = document.createElement("button");
    b.className = "btn" + (i === 0 ? " btn-primario" : ""); b.type = "button"; b.textContent = a.label;
    b.onclick = () => { ensureAudio(); a.fn(); };
    box.appendChild(b);
  });
  $("#modal-result").classList.remove("hidden");
}
function hideResult() { $("#modal-result").classList.add("hidden"); }

$("#btn-end-turn").addEventListener("click", () => {
  ensureAudio(); sfx.click();
  if (match?.online) return onlineAction({ type: "endTurn" });
  doLocalAction({ type: "endTurn", player: match.state.turn });
});
$("#btn-restart-match").addEventListener("click", () => {
  if (!match || match.online) return;
  if (match.mode === "solo") startSolo(match.base);
  if (match.mode === "training") startTraining();
  if (match.mode === "local2p") startLocal2p();
});
$("#btn-match-quit").addEventListener("click", () => {
  stopClock(); stopOnlinePolling(); match = null; hideResult();
  renderHome(); show("home");
});
$$("[data-surprise]").forEach((b) => b.addEventListener("click", () => {
  $("#modal-surprise").classList.add("hidden");
  if (match?.online) return onlineAction({ type: "surprise", choice: b.dataset.surprise });
  doLocalAction({ type: "surprise", player: match.state.turn, choice: b.dataset.surprise });
}));

// ---------------- Renderização da partida ----------------
const TIPO_LABEL = { fogo: "🔥 Fogo", agua: "💧 Água", planta: "🌿 Planta", neutro: "Neutro" };
function hudHTML(p, view, isMe) {
  const inPhase = advanceInPhase(p.advance);
  const phaseText = p.advance >= 18 ? "6/6 (meta cruzada)" : `${inPhase}/6 (faltam ${6 - inPhase})`;
  const segs = Array.from({ length: 18 }, (_, i) =>
    `<span class="seg fase${Math.floor(i / 6) + 1} ${i < p.advance ? "cheio" : ""}"></span>`).join("");
  return `
    <div class="linha1">
      <span class="nome-jogador">${isMe ? "🟢" : "🔴"} ${p._name}</span>
      <span>Fase ${Math.min(3, phaseOf(p.advance) + 1)}/3 · Avanço <b>${p.advance}/18</b></span>
    </div>
    <div class="hud">
      <span>Nesta fase: <b>${phaseText}</b></span>
      <span>❤️ Vida <b>${p.life}/15</b></span>
      <span>⭕ Anéis <b>${p.rings}/4</b></span>
      <span>⚡ Recurso <b>${p.resource}/${p.resourceMax}</b></span>
      <span>🧱 Bloqueio <b>${p.block}</b></span>
      <span>🧬 Tipo <b>${p.tipo ? TIPO_LABEL[p.tipo] + (p.estagio ? ` E${p.estagio}` : "") : "—"}</b></span>
      <span>🃏 Mão <b>${p.handCount ?? p.hand.length}</b> · Baralho <b>${p.deckCount ?? p.deck.length}</b> · Descarte <b>${p.discard.length}</b></span>
    </div>
    <div class="barra">${segs}</div>`;
}
function trackHTML(view) {
  const mk = (p, cls) => `<div class="token ${cls}" style="left:${(p.advance / 18) * 100}%">${p.advance}</div><span class="meta">🏁</span>`;
  $("#track-me").innerHTML = mk(view.players[view._viewer], "eu");
  $("#track-rival").innerHTML = mk(view.players[1 - view._viewer], "rival");
}
function floater(text, cls, panelId) {
  const box = $("#floaters");
  const el = document.createElement("div");
  el.className = `flutuante ${cls}`; el.textContent = text;
  const panel = document.getElementById(panelId);
  const rect = panel ? panel.getBoundingClientRect() : { left: innerWidth / 2, top: 200, width: 100 };
  el.style.left = `${rect.left + rect.width / 2 - 20}px`;
  el.style.top = `${rect.top + 6}px`;
  box.appendChild(el);
  setTimeout(() => el.remove(), 1050); // limpa sempre, mesmo com reduced-motion
}
function diffEffects(prev, view) {
  if (!prev) return;
  for (const i of [0, 1]) {
    const a = prev.players[i]; const b = view.players[i];
    const panelId = i === view._viewer ? "panel-me" : "panel-rival";
    if (b.life < a.life) { floater(`-${a.life - b.life} ❤️`, "dano", panelId); document.getElementById(panelId)?.classList.add("tremor"); sfx.damage(); setTimeout(() => document.getElementById(panelId)?.classList.remove("tremor"), 400); }
    if (b.life > a.life) { floater(`+${b.life - a.life} ❤️`, "cura", panelId); }
    if (b.advance > a.advance) { floater(`+${b.advance - a.advance} avanço`, "avanco", panelId); sfx.advance(); }
    if (b.rings > a.rings) { document.getElementById(panelId)?.classList.add("pulso-anel"); sfx.ring(); setTimeout(() => document.getElementById(panelId)?.classList.remove("pulso-anel"), 550); }
    if (b.block > a.block) { document.getElementById(panelId)?.classList.add("bloqueio-caindo"); sfx.block(); setTimeout(() => document.getElementById(panelId)?.classList.remove("bloqueio-caindo"), 400); }
    if (i === view._viewer && phaseOf(b.advance) > phaseOf(a.advance) && b.advance < 18) {
      const banner = $("#phase-banner");
      banner.textContent = `Fase ${phaseOf(b.advance) + 1} cruzada!`;
      banner.classList.remove("hidden"); sfx.phase();
      setTimeout(() => banner.classList.add("hidden"), 1400);
    }
  }
}
function currentView() {
  if (match.online) return match.onlineView;
  const view = maskState(match.state, match.viewer);
  view._viewer = match.viewer;
  return view;
}
function renderMatch() {
  if (!match) return;
  const view = currentView();
  view.players.forEach((p, i) => { p._name = match.names[i] + (i === view._viewer ? " (você)" : ""); });
  const me = view.players[view._viewer];
  const rival = view.players[1 - view._viewer];
  $("#match-title").textContent = match.online ? `PvP Online · Sala ${match.online.code}` :
    match.mode === "solo" ? `Base ${match.base} — ${BASES[match.base - 1].nome}` :
    match.mode === "training" ? "Treinar PvP" : "Dois Jogadores";
  $("#match-rule").textContent = `Regra ativa: ${RULE_NAMES[getActiveRule(view)]}`;
  $("#panel-me").innerHTML = hudHTML(me, view, true);
  $("#panel-rival").innerHTML = hudHTML(rival, view, false);
  trackHTML(view);
  diffEffects(match.prevView, view);
  match.prevView = JSON.parse(JSON.stringify(view));

  const myTurn = !view.finished && view.turn === view._viewer && !match.busy;
  $("#bot-intention").textContent = (match.mode === "solo" || match.mode === "training") && !view.finished
    ? `Intenção do bot: ${botIntention(view, 1)}` : "";
  $("#match-status").textContent = view.finished
    ? "Partida encerrada."
    : myTurn ? "Sua vez: jogue cartas ou encerre o turno." : `Vez de ${match.names[view.turn]}…`;
  $("#btn-end-turn").disabled = !myTurn || me.surprisePending;
  $("#btn-restart-match").classList.toggle("hidden", !!match.online);
  $("#btn-forfeit").classList.toggle("hidden", !match.online || view.finished);
  $("#btn-claim").classList.toggle("hidden", !(match.online && match.onlineMeta?.canClaim && !view.finished));

  // Mão
  const hand = $("#hand"); hand.innerHTML = "";
  const legal = myTurn ? getLegalActions(view, view._viewer).filter((a) => a.type === "play") : [];
  const legalUids = new Set(legal.map((a) => a.uid));
  for (const inst of me.hand) {
    const card = CARD_MAP[inst.id];
    if (!card) continue;
    const { cost, evolves } = effectiveCost(view, view._viewer, card);
    const el = document.createElement("div");
    el.className = "carta" + (legalUids.has(inst.uid) ? " jogavel" : " nao-jogavel") + (evolves ? " evoluindo" : "");
    el.innerHTML = `
      <div class="cabeca"><span class="nome">${card.nome}</span><span class="custo">${cost}</span></div>
      <div class="tags"><span class="tag ${card.tipo}">${TIPO_LABEL[card.tipo]}</span>
      <span class="tag estilo">${{ salto: "Salto", turbo: "Turbo", evolucao: `Evolução ${card.estagio}` }[card.estilo]}</span>
      ${evolves ? '<span class="tag estilo">✨ Evolui!</span>' : ""}</div>
      <span class="poder">Poder ${card.poder}</span>
      <span class="texto-carta">${card.texto}</span>`;
    if (legalUids.has(inst.uid)) {
      el.tabIndex = 0; el.setAttribute("role", "button");
      el.addEventListener("click", () => playFromHand(el, inst.uid));
      el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") playFromHand(el, inst.uid); });
    }
    hand.appendChild(el);
  }
  if (me.surprisePending && myTurn) $("#modal-surprise").classList.remove("hidden");

  // Log
  $("#match-log").innerHTML = view.log.slice(-30).map((l) =>
    `<li><b>${match.names[l.player] || ""}:</b> ${l.text}</li>`).join("");
  const logBox = $("#match-log"); logBox.scrollTop = logBox.scrollHeight;
}
function playFromHand(el, uid) {
  ensureAudio();
  // Animação: carta voa para a pista
  const rect = el.getBoundingClientRect();
  const clone = el.cloneNode(true);
  clone.classList.add("carta-voando");
  clone.style.left = `${rect.left}px`; clone.style.top = `${rect.top}px`;
  clone.style.width = `${rect.width}px`;
  document.body.appendChild(clone);
  requestAnimationFrame(() => {
    clone.style.transform = "translateY(-90px) scale(.7) rotate(-4deg)";
    clone.style.opacity = "0";
  });
  setTimeout(() => clone.remove(), 480);
  if (match.online) return onlineAction({ type: "play", uid });
  doLocalAction({ type: "play", player: match.state.turn, uid });
}

// ---------------- PvP Online (Supabase) ----------------
let supabase = null;
async function getSupabase() {
  if (supabase) return supabase;
  const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2");
  supabase = createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
  return supabase;
}
async function pvpCall(body) {
  const sb = await getSupabase();
  const { data, error } = await sb.functions.invoke("pvp", { body });
  if (error) {
    let msg = "Erro de ligação ao servidor PvP.";
    try { const ctx = await error.context?.json(); if (ctx?.error) msg = ctx.error; } catch {}
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}
async function syncProfile() {
  if (!ONLINE || !playerName) return;
  try { await pvpCall({ action: "profile", playerId, name: playerName, deck: pvpDeck }); } catch {}
}
function renderPvpLobby() {
  $("#pvp-offline").classList.toggle("hidden", ONLINE);
  $("#pvp-online").classList.toggle("hidden", !ONLINE);
  $("#pvp-name").value = playerName;
  $("#pvp-stats").innerHTML = ONLINE
    ? "Suas estatísticas PvP aparecem aqui depois da primeira partida online."
    : "";
  if (ONLINE) {
    pvpCall({ action: "profile", playerId, name: playerName || "Jogador", deck: pvpDeck })
      .then(({ profile }) => {
        if (profile) $("#pvp-stats").innerHTML =
          `<strong>${profile.name}</strong> — PvP: ${profile.wins} vitórias · ${profile.losses} derrotas · revanches: ${profile.rematches}<br>Treino: ${profile.training_wins} vitórias · ${profile.training_losses} derrotas`;
      }).catch(() => {});
  }
}
$("#pvp-name")?.addEventListener("change", (e) => { playerName = e.target.value.trim(); LS.set("cc_player_name", playerName); syncProfile(); });
$("#btn-pvp-deck")?.addEventListener("click", () => { show("deck"); openDeckEditor("pvp"); });

let onlinePollId = null; let realtimeChannel = null; let serverOffset = 0;
function stopOnlinePolling() {
  if (onlinePollId) clearInterval(onlinePollId); onlinePollId = null;
  if (realtimeChannel) { realtimeChannel.unsubscribe().catch(() => {}); realtimeChannel = null; }
}
function applyOnlineData(data, { keepSession = true } = {}) {
  const { view, meta } = data;
  serverOffset = new Date(meta.serverNow).getTime() - Date.now();
  if (!view) {
    // Sala ainda em espera: mantém o ecrã de espera até o rival entrar
    if (match?.online) match.onlineMeta = meta;
    if (meta.status === "cancelled" || meta.status === "expired") {
      stopOnlinePolling(); LS.set("cc_pvp_session", null);
      $("#pvp-waiting").classList.add("hidden");
      toast("A sala foi encerrada.");
    }
    return;
  }
  $("#pvp-waiting").classList.add("hidden");
  if (!match?.online) {
    match = { online: { code: meta.code, token: match?.online?.token }, mode: "online", names: meta.names, busy: false, prevView: null, clock: null };
  }
  match.online.code = meta.code;
  match.names = meta.names;
  match.onlineView = view;
  match.onlineView._viewer = meta.seat;
  match.onlineMeta = meta;
  match.viewer = meta.seat;
  match.state = view; // apenas para leitura de finished/turn na UI
  if (keepSession && match.online.token) LS.set("cc_pvp_session", { code: meta.code, token: match.online.token });
  show("match");
  renderMatch();
  updateOnlineClock();
  if (meta.status === "finished" && !match._resultShown) {
    match._resultShown = true;
    const iWon = view.winner === meta.seat;
    if (iWon) sfx.win(); else sfx.lose();
    showResult({
      title: iWon ? "🏆 Você venceu o PvP!" : "Derrota no PvP",
      text: (view.winReason === "fases" ? "Vitória por cruzar as 3 fases." : view.winReason === "vida" ? "Vitória por zerar a vida do rival." : "Vitória por desistência.") +
        (view.seedRevealed != null ? ` Seed de auditoria: ${view.seedRevealed}.` : ""),
      reward: meta.rematch?.theirs ? "O rival pediu revanche!" : "",
      actions: [
        { label: "Pedir revanche", fn: () => { hideResult(); onlineRematch(); } },
        { label: "Voltar ao lobby PvP", fn: () => { hideResult(); stopOnlinePolling(); LS.set("cc_pvp_session", null); match = null; renderPvpLobby(); show("pvp"); } },
      ],
    });
  }
  if (meta.status === "playing") match._resultShown = false;
  if (meta.status === "finished" && meta.rematch?.theirs && !meta.rematch?.mine) {
    $("#result-reward").textContent = "O rival pediu revanche! Toque em «Pedir revanche» para aceitar.";
  }
}
function updateOnlineClock() {
  const meta = match?.onlineMeta;
  const el = $("#match-timer");
  if (!meta?.turnDeadline || match.onlineView.finished) { el.classList.add("hidden"); return; }
  el.classList.remove("hidden");
  const tick = () => {
    if (!match?.online) return;
    const left = Math.max(0, Math.ceil((new Date(meta.turnDeadline).getTime() - (Date.now() + serverOffset)) / 1000));
    el.textContent = `${left}s`;
    el.classList.toggle("urgente", left <= 10);
  };
  tick();
  if (match._clockId) clearInterval(match._clockId);
  match._clockId = setInterval(tick, 500);
}
async function refreshOnline() {
  if (!match?.online?.token) return;
  try {
    const data = await pvpCall({ action: "get", code: match.online.code, token: match.online.token });
    applyOnlineData(data);
  } catch (err) { /* mantém polling; erro transitório */ }
}
async function startOnlinePolling() {
  stopOnlinePolling();
  onlinePollId = setInterval(refreshOnline, 2000);
  try {
    const sb = await getSupabase();
    realtimeChannel = sb.channel(`room-${match.online.code}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "pvp_room_signals", filter: `code=eq.${match.online.code}` }, () => refreshOnline())
      .subscribe();
  } catch { /* polling continua como fallback */ }
}
async function onlineAction(move) {
  if (!match?.online || match.busy) return;
  match.busy = true;
  try {
    const data = await pvpCall({
      action: "action", code: match.online.code, token: match.online.token,
      version: match.onlineMeta.version, move,
    });
    sfx.play();
    applyOnlineData(data);
  } catch (err) {
    toast(err.message);
    await refreshOnline(); // ressincroniza (ex.: versão obsoleta)
  } finally { match.busy = false; renderMatch(); }
}
async function onlineRematch() {
  try {
    const data = await pvpCall({ action: "rematch", code: match.online.code, token: match.online.token });
    toast(data.meta.status === "playing" ? "Revanche aceita — nova partida!" : "Revanche pedida. Aguardando o rival aceitar…");
    applyOnlineData(data);
  } catch (err) { toast(err.message); }
}
$("#btn-forfeit").addEventListener("click", async () => {
  if (!match?.online) return;
  try { applyOnlineData(await pvpCall({ action: "forfeit", code: match.online.code, token: match.online.token })); }
  catch (err) { toast(err.message); }
});
$("#btn-claim").addEventListener("click", async () => {
  if (!match?.online) return;
  try { applyOnlineData(await pvpCall({ action: "claim", code: match.online.code, token: match.online.token })); }
  catch (err) { toast(err.message); }
});
$("#btn-pvp-create")?.addEventListener("click", async () => {
  ensureAudio();
  playerName = $("#pvp-name").value.trim() || "Jogador 1";
  LS.set("cc_player_name", playerName);
  try {
    const data = await pvpCall({
      action: "create", playerId, name: playerName, deck: pvpDeck,
      baseRule: Number($("#pvp-base").value), vsBot: false,
    });
    match = { online: { code: data.meta.code, token: data.token }, mode: "online", names: data.meta.names, busy: false, prevView: null, clock: null };
    $("#pvp-room-code").textContent = data.meta.code;
    $("#pvp-waiting").classList.remove("hidden");
    LS.set("cc_pvp_session", { code: data.meta.code, token: data.token });
    await startOnlinePolling();
    toast("Sala criada! Compartilhe o código.");
  } catch (err) { toast(err.message); }
});
$("#btn-pvp-join")?.addEventListener("click", async () => {
  ensureAudio();
  playerName = $("#pvp-name").value.trim() || "Jogador 2";
  LS.set("cc_player_name", playerName);
  const code = $("#pvp-code").value.trim().toUpperCase();
  if (code.length !== 6) return toast("Digite o código de 6 caracteres da sala.");
  try {
    const data = await pvpCall({ action: "join", code, playerId, name: playerName, deck: pvpDeck });
    match = { online: { code, token: data.token }, mode: "online", names: data.meta.names, busy: false, prevView: null, clock: null };
    applyOnlineData(data);
    await startOnlinePolling();
    toast("Você entrou na sala. Boa corrida!");
  } catch (err) { toast(err.message); }
});
$("#btn-pvp-copy")?.addEventListener("click", async () => {
  const code = $("#pvp-room-code").textContent;
  try { await navigator.clipboard.writeText(code); toast("Código copiado!"); } catch { toast(`Código: ${code}`); }
});
$("#btn-pvp-cancel")?.addEventListener("click", async () => {
  try { await pvpCall({ action: "cancel", code: match.online.code, token: match.online.token }); } catch {}
  stopOnlinePolling(); LS.set("cc_pvp_session", null); match = null;
  $("#pvp-waiting").classList.add("hidden");
  toast("Sala cancelada.");
});

// Reconexão automática a uma sala PvP em curso
async function tryReconnect() {
  if (!ONLINE) return;
  const session = LS.get("cc_pvp_session", null);
  if (!session?.code || !session?.token) return;
  try {
    const data = await pvpCall({ action: "get", code: session.code, token: session.token });
    if (data.meta.status === "playing" || data.meta.status === "waiting") {
      match = { online: { code: session.code, token: session.token }, mode: "online", names: data.meta.names, busy: false, prevView: null, clock: null };
      if (data.meta.status === "waiting") {
        $("#pvp-room-code").textContent = session.code;
        $("#pvp-waiting").classList.remove("hidden");
        renderPvpLobby(); show("pvp");
      } else {
        applyOnlineData(data);
        toast("Reconectado à sua partida PvP.");
      }
      await startOnlinePolling();
    } else {
      LS.set("cc_pvp_session", null);
    }
  } catch { LS.set("cc_pvp_session", null); }
}

// ---------------- Arranque ----------------
$("#pvp-mode-status").textContent = ONLINE
  ? "Estado atual: PvP online ATIVADO (Supabase configurado)."
  : "Estado atual: modo local (Supabase ainda não configurado em config.js).";
renderHome();
show("home");
tryReconnect();
