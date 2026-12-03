export const ROLES = {
  mafia:     { label: "Mafia",     emoji: "🔪", action: "kill",  prompt: "Choose who the Mafia eliminate tonight" },
  maniac:    { label: "Maniac",    emoji: "🪓", action: "kill",  prompt: "Choose who to kill tonight" },
  doctor:    { label: "Doctor",    emoji: "💉", action: "save",  prompt: "Choose who to save tonight" },
  detective: { label: "Detective", emoji: "🕵️", action: "check", prompt: "Choose who to investigate: are they Mafia?" },
  policeman: { label: "Policeman", emoji: "👮", action: "check", prompt: "Choose who to investigate: are they the Maniac?" },
  mistress:  { label: "Mistress",  emoji: "💃", action: "block", prompt: "Choose who to distract tonight (their action is cancelled)" },
  citizen:   { label: "Citizen",   emoji: "🙂", action: null,    prompt: "" }
};
export const ROLE_ORDER = ["mafia", "maniac", "doctor", "detective", "policeman", "mistress", "citizen"];

const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ";
export function newCode() {
  return Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join("");
}
export function newKey() {
  return Math.random().toString(36).slice(2, 10);
}

// counts: { mafia: 2, doctor: 1, ... }, players: [{pid, name}] -> seats keyed by pid with shuffled roles
export function totalRoles(counts) {
  return ROLE_ORDER.reduce((a, r) => a + (counts[r] || 0), 0);
}
export function assignRoles(counts, players) {
  const roles = [];
  ROLE_ORDER.forEach((r) => { for (let i = 0; i < (counts[r] || 0); i++) roles.push(r); });
  for (let i = roles.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [roles[i], roles[j]] = [roles[j], roles[i]];
  }
  const seats = {};
  players.forEach((p, i) => { seats[p.pid] = { role: roles[i], name: p.name, alive: true }; });
  return seats;
}

export const roundKey = (r) => `r${r}`;
export const aliveSlugs = (seats) => Object.keys(seats).filter((s) => seats[s].alive);

function plurality(targets) {
  const count = {};
  targets.forEach((t) => (count[t] = (count[t] || 0) + 1));
  const entries = Object.entries(count).sort((a, b) => b[1] - a[1]);
  if (!entries.length) return null;
  if (entries[1] && entries[1][1] === entries[0][1]) return { tie: true, target: entries[0][0] };
  return { tie: false, target: entries[0][0] };
}

export function checkWinner(seats) {
  const alive = Object.values(seats).filter((s) => s.alive);
  const m = alive.filter((s) => s.role === "mafia").length;
  const n = alive.filter((s) => s.role === "maniac").length;
  if (m === 0 && n === 0) return "town";
  if (n > 0 && m === 0 && alive.length <= 2) return "maniac";
  if (m > 0 && n === 0 && m >= alive.length - m) return "mafia";
  return null;
}

const nameOf = (seats, slug) => seats[slug].name || ROLES[seats[slug].role].label;
export { nameOf };

// Resolves the night. Returns a patch for the game object.
export function resolveNight(game) {
  const seats = JSON.parse(JSON.stringify(game.seats));
  const rk = roundKey(game.round);
  const acts = (game.actions && game.actions[rk]) || {};
  const alive = aliveSlugs(seats);
  const byRole = (role) => alive.filter((s) => seats[s].role === role);

  const hostLines = [];
  const priv = {};

  // Mistress blocks
  const blocked = new Set();
  byRole("mistress").forEach((m) => {
    const t = acts[m];
    if (t && seats[t]) {
      blocked.add(t);
      hostLines.push(`💃 ${nameOf(seats, m)} distracted ${nameOf(seats, t)}.`);
    }
  });
  blocked.forEach((b) => { priv[b] = "💃 Someone kept you busy tonight. Your action did nothing."; });
  const ok = (s) => !blocked.has(s);

  // Mafia kill (plurality of effective votes)
  const mafiaVotes = byRole("mafia").filter(ok).map((s) => acts[s]).filter(Boolean);
  const mp = plurality(mafiaVotes);
  const kills = [];
  if (mp) {
    kills.push(mp.target);
    hostLines.push(`🔪 Mafia targeted ${nameOf(seats, mp.target)}${mp.tie ? " (tie: first choice used)" : ""}.`);
  } else hostLines.push("🔪 Mafia did not choose a target.");

  // Maniac
  byRole("maniac").filter(ok).forEach((s) => {
    if (acts[s]) { kills.push(acts[s]); hostLines.push(`🪓 Maniac targeted ${nameOf(seats, acts[s])}.`); }
  });

  // Doctor
  const saved = new Set();
  byRole("doctor").filter(ok).forEach((s) => {
    if (acts[s]) { saved.add(acts[s]); hostLines.push(`💉 Doctor saved ${nameOf(seats, acts[s])}.`); }
  });

  const died = [...new Set(kills)].filter((t) => !saved.has(t));
  kills.forEach((t) => { if (saved.has(t)) hostLines.push(`✅ ${nameOf(seats, t)} was attacked but saved.`); });
  died.forEach((t) => { seats[t].alive = false; seats[t].diedRound = game.round; });

  // Investigations (on the state before deaths is fine: roles never change)
  byRole("detective").filter(ok).forEach((s) => {
    const t = acts[s];
    if (t) {
      const yes = game.seats[t].role === "mafia";
      priv[s] = `🕵️ ${nameOf(seats, t)} is ${yes ? "MAFIA" : "NOT Mafia"}.`;
      hostLines.push(`🕵️ Detective checked ${nameOf(seats, t)} → ${yes ? "Mafia" : "not Mafia"}.`);
    }
  });
  byRole("policeman").filter(ok).forEach((s) => {
    const t = acts[s];
    if (t) {
      const yes = game.seats[t].role === "maniac";
      priv[s] = `👮 ${nameOf(seats, t)} is ${yes ? "the MANIAC" : "NOT the Maniac"}.`;
      hostLines.push(`👮 Policeman checked ${nameOf(seats, t)} → ${yes ? "Maniac" : "not Maniac"}.`);
    }
  });

  const publicText = died.length
    ? `Night ${game.round}: ${died.map((t) => nameOf(seats, t)).join(" and ")} ${died.length > 1 ? "were" : "was"} killed.`
    : `Night ${game.round}: nobody died.`;
  const winner = checkWinner(seats);

  return {
    seats,
    private: { [rk]: priv },
    publicText,
    hostLines,
    winner,
    phase: winner ? "ended" : "day"
  };
}

export function tallyDay(game) {
  const seats = JSON.parse(JSON.stringify(game.seats));
  const rk = roundKey(game.round);
  const votes = (game.votes && game.votes[rk]) || {};
  const valid = Object.entries(votes).filter(([v, t]) => seats[v]?.alive && seats[t]?.alive).map(([, t]) => t);
  const p = plurality(valid);
  let text;
  if (!p || p.tie) {
    text = `Day ${game.round}: ${!p ? "no votes" : "tie"}, nobody was eliminated.`;
  } else {
    seats[p.target].alive = false;
    seats[p.target].diedRound = game.round;
    text = `Day ${game.round}: ${nameOf(seats, p.target)} was voted out and was a ${ROLES[seats[p.target].role].label} ${ROLES[seats[p.target].role].emoji}.`;
  }
  const winner = checkWinner(seats);
  return { seats, text, winner, phase: winner ? "ended" : "night", round: winner ? game.round : game.round + 1 };
}
