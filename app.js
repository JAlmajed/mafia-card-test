import { makeDb } from "./db.js";
import { ROLES, ROLE_ORDER, newCode, newKey, totalRoles, assignRoles, roundKey, aliveSlugs, nameOf, resolveNight, tallyDay } from "./logic.js";

const app = document.getElementById("app");
let db, unsub = null, current = null, actions = {}, showSpoilers = false;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const base = () => location.origin + location.pathname;
const sortedLog = (log) => Object.entries(log || {}).sort((a, b) => a[0].localeCompare(b[0])).map(([, v]) => v);
const hostKeyStore = (code) => localStorage.getItem(`mafia-host-${code}`);
// In local test mode every tab shares localStorage, so keep the player id per tab instead.
const pidStore = () => (db.mode === "local" ? sessionStorage : localStorage);
const getPid = (code) => pidStore().getItem(`mafia-pid-${code}`);
const defaultCounts = { mafia: 2, maniac: 0, doctor: 1, detective: 1, policeman: 0, mistress: 0, citizen: 3 };

function banner() {
  return db.mode === "local"
    ? `<div class="notice">Local test mode: data stays in this browser. Add your Firebase config in <code>firebase-config.js</code> to play across phones.</div>`
    : "";
}
const winText = (w) => (w === "town" ? "Town wins!" : w === "mafia" ? "Mafia wins!" : "Maniac wins!");

// ---------------- Routing ----------------
async function init() {
  db = await makeDb();
  window.addEventListener("hashchange", route);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.id === "chatin") actions.sendChat();
  });
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-act]");
    if (el && actions[el.dataset.act]) actions[el.dataset.act](el);
  });
  route();
}

function route() {
  if (unsub) { unsub(); unsub = null; }
  const [, kind, code, slug] = location.hash.slice(1).split("/");
  if (kind === "host" && code) return watch(code, (g) => renderHost(code, g));
  if (kind === "join" && code) return watch(code, (g) => renderJoin(code, g));
  if (kind === "play" && code && slug) return watch(code, (g) => renderPlayer(code, slug, g));
  renderHome();
}

function watch(code, render) {
  unsub = db.subscribe(`games/${code.toUpperCase()}`, (g) => {
    current = g;
    const a = document.activeElement;
    if (a && a.tagName === "INPUT" && a.type === "text") {
      // don't steal focus while typing, but keep the Mafia chat live
      if (a.id === "chatin" && g) {
        const el = document.getElementById("chatlog"); if (el) el.innerHTML = chatLogHtml(g);
        const pk = document.getElementById("teampicks"); if (pk && g.seats) pk.innerHTML = teamPicksHtml(g, slugNow());
      }
      return;
    }
    render(g);
  });
}

// ---------------- Home ----------------
function renderHome() {
  app.innerHTML = `
    ${banner()}
    <h1>🎭 Mafia</h1>
    <p class="muted">Create a game and share ONE join link. Everyone enters their name in the lobby. When you start the night, each player is randomly given a character and is sent to their own private page.</p>
    <div class="card"><button class="primary" data-act="create">Create game</button></div>
    <div class="card">
      <h2>Host rejoin</h2>
      <input id="rejoin" type="text" placeholder="Game code, e.g. ABCD" maxlength="4" />
      <button data-act="rejoin">Open host page</button>
    </div>`;
}
actions.rejoin = () => {
  const c = document.getElementById("rejoin").value.trim().toUpperCase();
  if (c) location.hash = `#/host/${c}`;
};
actions.create = async () => {
  const code = newCode();
  const hostKey = newKey();
  await db.set(`games/${code}`, { code, hostKey, phase: "lobby", round: 0, counts: { ...defaultCounts }, createdAt: Date.now() });
  localStorage.setItem(`mafia-host-${code}`, hostKey);
  location.hash = `#/host/${code}`;
};

// ---------------- Shared ----------------
function logHtml(g) {
  const items = sortedLog(g.log);
  if (!items.length) return "";
  return `<div class="card"><h2>Game log</h2>${items.map((l) => `<p class="log">${esc(l.text)}</p>`).join("")}</div>`;
}
const lobbyPlayers = (g) => Object.entries(g.lobby || {}).sort((a, b) => a[1].t - b[1].t).map(([pid, v]) => ({ pid, name: v.name }));

// ---------------- Host ----------------
function renderHost(code, g) {
  code = code.toUpperCase();
  if (!g) { app.innerHTML = `${banner()}<h1>Game not found</h1><p class="muted">No game with code ${esc(code)}.</p><a href="#/">Home</a>`; return; }
  if (hostKeyStore(code) !== g.hostKey) {
    app.innerHTML = `${banner()}<h1>Host only</h1><p class="muted">This browser isn't the host of game ${esc(code)}.</p><a href="#/">Home</a>`;
    return;
  }
  if (g.phase === "lobby") return renderHostLobby(code, g);

  const seats = g.seats || {};
  const rk = roundKey(g.round);
  const acts = (g.actions && g.actions[rk]) || {};
  const votes = (g.votes && g.votes[rk]) || {};
  const alive = aliveSlugs(seats);
  const actors = alive.filter((s) => ROLES[seats[s].role].action);
  const submitted = actors.filter((s) => acts[s]).length;
  const voted = alive.filter((s) => votes[s]).length;

  let controls = "";
  if (g.phase === "night") {
    controls = `<p class="muted">Night ${g.round}: ${submitted}/${actors.length} actions submitted</p>
      <button class="primary" data-act="resolve">🔄 Sync all &amp; show results</button>`;
  } else if (g.phase === "day") {
    controls = `<p class="muted">Day ${g.round}: ${voted}/${alive.length} votes cast</p>
      <button class="primary" data-act="tally">Tally votes &amp; start next night</button>`;
  } else {
    controls = `<h2>🏆 ${winText(g.winner)}</h2><button data-act="restart">Play again (back to lobby)</button>`;
  }
  const hostLog = Object.entries(g.hostLog || {}).sort((a, b) => a[0].localeCompare(b[0]));
  const hostPid = getPid(code);
  const playing = !!(hostPid && seats[hostPid]);
  const reveal = !playing || showSpoilers; // a playing host doesn't see other roles unless they ask
  const mafiaTargets = [...new Set(alive.filter((s) => seats[s].role === "mafia").map((s) => acts[s]).filter(Boolean))];
  const warn = reveal && g.phase === "night" && mafiaTargets.length > 1
    ? `<p class="muted">⚠️ The Mafia picked different targets (a tie uses the first pick).</p>` : "";

  app.innerHTML = `
    ${banner()}
    <h1>Host · <span class="code">${esc(code)}</span></h1>
    ${playing ? playerCards(code, hostPid, g) : ""}
    <div class="card">${controls}${warn}</div>
    ${playing ? `<div class="card"><button data-act="spoilers">${showSpoilers ? "Hide" : "Show"} host details (spoilers!)</button></div>` : ""}
    <div class="card">
      <h2>Players</h2>
      ${Object.keys(seats).map((s) => {
        const st = seats[s];
        const link = `${base()}#/play/${code}/${s}`;
        const done = g.phase === "night" && ROLES[st.role].action && acts[s];
        return `<div class="seat ${st.alive ? "" : "dead"}">
          <div><b>${reveal ? ROLES[st.role].emoji + " " : ""}${esc(nameOf(seats, s))}</b> <span class="muted">${reveal ? ROLES[st.role].label : ""}${st.alive ? "" : " · dead"}${reveal && done ? " · ✅ done" : ""}</span></div>
          <div class="btns"><button data-act="copy" data-link="${esc(link)}">Copy their link</button></div>
        </div>`;
      }).join("")}
    </div>
    ${hostLog.length && reveal ? `<div class="card"><h2>Host eyes only</h2>${hostLog.map(([, l]) => `<p class="log"><b>${esc(l.title)}</b><br>${l.lines.map(esc).join("<br>")}</p>`).join("")}</div>` : ""}
    ${logHtml(g)}`;
}

function renderHostLobby(code, g) {
  const counts = g.counts || defaultCounts;
  const total = totalRoles(counts);
  const players = lobbyPlayers(g);
  const joinLink = `${base()}#/join/${code}`;
  const match = players.length === total && total >= 3;
  const hostPid = getPid(code);
  const hostJoined = !!(hostPid && g.lobby && g.lobby[hostPid]);
  app.innerHTML = `
    ${banner()}
    <h1>Lobby · <span class="code">${esc(code)}</span></h1>
    <div class="card">
      <h2>Share this one link with everyone</h2>
      <div class="muted small">${esc(joinLink)}</div>
      <div class="btns">
        <button data-act="copy" data-link="${esc(joinLink)}">Copy link</button>
        <button data-act="share" data-link="${esc(joinLink)}" data-title="Join the Mafia game">Share</button>
      </div>
    </div>
    <div class="card">
      <h2>Joined (${players.length})</h2>
      ${players.length ? players.map((p) => `<div class="row"><span>${esc(p.name)}</span><button data-act="kick" data-pid="${p.pid}">Remove</button></div>`).join("") : `<p class="muted">Waiting for players…</p>`}
    </div>
    <div class="card">
      <h2>Do you want to play too?</h2>
      ${hostJoined
        ? `<p class="muted">You are in the lobby as <b>${esc(g.lobby[hostPid].name)}</b> and will get a character like everyone else.</p>
           <button data-act="hostLeave">Don't play, just host</button>`
        : `<input id="hnm" type="text" placeholder="Your player name" maxlength="20" />
           <p id="herr" class="muted"></p>
           <button data-act="hostJoin">Join as a player</button>`}
    </div>
    <div class="card">
      <h2>Characters (${total})</h2>
      ${ROLE_ORDER.map((r) => `
        <div class="row"><span>${ROLES[r].emoji} ${ROLES[r].label}</span>
        <span class="stepper"><button data-act="dec" data-role="${r}">−</button><b>${counts[r] || 0}</b><button data-act="inc" data-role="${r}">+</button></span></div>`).join("")}
      <p class="muted">${match ? "Players and characters match. Ready!" : `Need exactly ${total} players (have ${players.length}). Change the characters or wait for more players.`}</p>
      <button class="primary" data-act="start" ${match ? "" : "disabled"}>🌙 Start Night 1 (random characters)</button>
    </div>`;
}

actions.inc = async (el) => {
  const r = el.dataset.role;
  await db.set(`games/${current.code}/counts/${r}`, ((current.counts || {})[r] || 0) + 1);
};
actions.dec = async (el) => {
  const r = el.dataset.role;
  await db.set(`games/${current.code}/counts/${r}`, Math.max(0, ((current.counts || {})[r] || 0) - 1));
};
actions.spoilers = () => { showSpoilers = !showSpoilers; renderHost(current.code, current); };
actions.kick = async (el) => { await db.set(`games/${current.code}/lobby/${el.dataset.pid}`, null); };
actions.copy = async (el) => {
  try { await navigator.clipboard.writeText(el.dataset.link); el.textContent = "Copied ✓"; } catch { prompt("Copy this link:", el.dataset.link); }
};
actions.share = async (el) => {
  if (navigator.share) { try { await navigator.share({ title: el.dataset.title, url: el.dataset.link }); } catch {} }
  else actions.copy(el);
};
actions.start = async () => {
  const g = current;
  const players = lobbyPlayers(g);
  if (players.length !== totalRoles(g.counts) || players.length < 3) return;
  await db.update(`games/${g.code}`, { seats: assignRoles(g.counts, players), phase: "night", round: 1, chat: null, actions: null, votes: null, private: null, log: null, hostLog: null, winner: null });
};
actions.resolve = async () => {
  const g = current;
  const r = resolveNight(g);
  const stamp = String(Date.now());
  const up = {
    seats: r.seats, phase: r.phase,
    [`private/${roundKey(g.round)}`]: r.private[roundKey(g.round)] || null,
    [`log/${stamp}a`]: { text: r.publicText },
    [`hostLog/${stamp}a`]: { title: `Night ${g.round}`, lines: r.hostLines }
  };
  if (r.winner) { up.winner = r.winner; up[`log/${stamp}b`] = { text: `Game over: ${r.winner} wins.` }; }
  await db.update(`games/${g.code}`, up);
};
actions.tally = async () => {
  const g = current;
  const r = tallyDay(g);
  const stamp = String(Date.now());
  const up = { seats: r.seats, phase: r.phase, round: r.round, [`log/${stamp}a`]: { text: r.text } };
  if (r.winner) { up.winner = r.winner; up[`log/${stamp}b`] = { text: `Game over: ${r.winner} wins.` }; }
  await db.update(`games/${g.code}`, up);
};
actions.restart = async () => {
  const g = current;
  await db.set(`games/${g.code}`, { code: g.code, hostKey: g.hostKey, phase: "lobby", round: 0, counts: g.counts, lobby: g.lobby || null, createdAt: Date.now() });
};

// ---------------- Join (lobby for players) ----------------
function renderJoin(code, g) {
  code = code.toUpperCase();
  if (!g) { app.innerHTML = `${banner()}<h1>Game not found</h1><p class="muted">No game with code ${esc(code)}.</p>`; return; }
  const pid = getPid(code);
  // game started and I have a seat -> go to my page
  if (pid && g.seats && g.seats[pid] && g.phase !== "lobby") { location.hash = `#/play/${code}/${pid}`; return; }
  const inLobby = pid && g.lobby && g.lobby[pid];

  if (g.phase !== "lobby" && !inLobby) {
    app.innerHTML = `${banner()}<h1>Game already started</h1><p class="muted">Ask the host to start a new game.</p>`;
    return;
  }
  if (!inLobby) {
    app.innerHTML = `${banner()}
      <h1>🎭 Join game <span class="code">${esc(code)}</span></h1>
      <div class="card">
        <input id="nm" type="text" placeholder="Your name" maxlength="20" />
        <p id="err" class="muted"></p>
        <button class="primary" data-act="join">Join</button>
      </div>`;
    return;
  }
  const players = lobbyPlayers(g);
  app.innerHTML = `${banner()}
    <h1>🎭 You're in, ${esc(g.lobby[pid].name)}!</h1>
    <p class="muted">Wait for the host to start. Your character will appear automatically on this page.</p>
    <div class="card"><h2>Players (${players.length})</h2>${players.map((p) => `<p class="log">${esc(p.name)}</p>`).join("")}</div>`;
}
actions.join = () => doJoin("nm", "err");
actions.hostJoin = () => doJoin("hnm", "herr");
actions.hostLeave = async () => {
  const code = current.code, pid = getPid(code);
  if (pid) await db.set(`games/${code}/lobby/${pid}`, null);
};
async function doJoin(nmId, errId) {
  const code = current.code;
  const name = document.getElementById(nmId).value.trim();
  const err = document.getElementById(errId);
  if (!name) { err.textContent = "Enter your name."; return; }
  const taken = Object.values(current.lobby || {}).some((p) => p.name.toLowerCase() === name.toLowerCase());
  if (taken) { err.textContent = "That name is taken, pick another."; return; }
  const pid = "p" + newKey();
  pidStore().setItem(`mafia-pid-${code}`, pid);
  await db.set(`games/${code}/lobby/${pid}`, { name, t: Date.now() });
}

// ---------------- Player ----------------
function renderPlayer(code, slug, g) {
  code = code.toUpperCase();
  if (g && g.phase === "lobby") { location.hash = `#/join/${code}`; return; }
  if (!g || !g.seats || !g.seats[slug]) {
    app.innerHTML = `${banner()}<h1>Link not valid</h1><p class="muted">This player doesn't exist in game ${esc(code)}.</p><a href="#/join/${esc(code)}">Join page</a>`;
    return;
  }
  app.innerHTML = `${banner()}${playerCards(code, slug, g)}${logHtml(g)}`;
}

// Role header, night/day controls and private results for one player (used by the player page and a playing host)
function playerCards(code, slug, g) {
  const me = g.seats[slug];
  const role = ROLES[me.role];
  const rk = roundKey(g.round);
  const myAct = g.actions?.[rk]?.[slug];
  const myVote = g.votes?.[rk]?.[slug];
  const others = aliveSlugs(g.seats);
  const teammates = me.role === "mafia" ? Object.keys(g.seats).filter((s) => s !== slug && g.seats[s].role === "mafia") : [];
  const lastPriv = Object.keys(g.private || {}).sort().map((k) => g.private[k][slug]).filter(Boolean);

  const choose = (act, prompt, cur, list) => `
    <div class="card"><h2>${esc(prompt)}</h2>
      <div class="targets">${list.map((s) => `
        <button class="target ${cur === s ? "picked" : ""}" data-act="${act}" data-target="${s}">${esc(nameOf(g.seats, s))}</button>`).join("")}
      </div>
      ${cur ? `<p class="muted">✅ Locked in: ${esc(nameOf(g.seats, cur))} (tap another to change)</p>` : ""}
    </div>`;

  let body = "";
  if (g.phase === "ended") {
    body = `<div class="card"><h2>🏆 ${winText(g.winner)}</h2>
      ${Object.keys(g.seats).map((s) => `<p class="log">${ROLES[g.seats[s].role].emoji} ${esc(nameOf(g.seats, s))}: ${ROLES[g.seats[s].role].label}${g.seats[s].alive ? "" : " 💀"}</p>`).join("")}</div>`;
  } else if (!me.alive) {
    body = `<div class="card"><h2>💀 You are out</h2><p class="muted">Watch the game and stay quiet!</p></div>`;
  } else if (g.phase === "night") {
    if (role.action) {
      const list = role.action === "save" ? others : others.filter((s) => s !== slug);
      body = choose("pickAction", `🌙 ${role.prompt}`, myAct, list);
    } else body = `<div class="card"><h2>🌙 Night ${g.round}</h2><p class="muted">Close your eyes and sleep. 😴</p></div>`;
  } else if (g.phase === "day") {
    body = choose("pickVote", `☀️ Day ${g.round}: vote someone out`, myVote, others.filter((s) => s !== slug));
  }

  const chatCard = me.role === "mafia" && me.alive && g.phase === "night"
    ? `<div class="card"><h2>🔪 Secret Mafia chat</h2>
        <div id="teampicks">${teamPicksHtml(g, slug)}</div>
        <div id="chatlog" class="chat">${chatLogHtml(g)}</div>
        <input id="chatin" type="text" placeholder="Message your Mafia team…" maxlength="140" />
        <button data-act="sendChat">Send</button></div>`
    : "";
  return `
    <div class="role">${role.emoji}<h1>${role.label}</h1><p class="muted">${esc(me.name)} · Game ${esc(code)}</p></div>
    ${teammates.length ? `<div class="card"><h2>Your Mafia team</h2>${teammates.map((s) => `<p>${esc(nameOf(g.seats, s))}</p>`).join("")}</div>` : ""}
    ${chatCard}
    ${body}
    ${lastPriv.length ? `<div class="card"><h2>Your private results</h2>${lastPriv.map((t) => `<p class="log">${esc(t)}</p>`).join("")}</div>` : ""}`;
}

function teamPicksHtml(g, slug) {
  const acts = (g.actions && g.actions[roundKey(g.round)]) || {};
  const team = Object.keys(g.seats).filter((s) => g.seats[s].role === "mafia" && g.seats[s].alive);
  return `<p class="muted">Tonight's picks:</p>` + team.map((s) => {
    const t = acts[s];
    return `<p class="log">${esc(nameOf(g.seats, s))}${s === slug ? " (you)" : ""} → ${t && g.seats[t] ? `<b>${esc(nameOf(g.seats, t))}</b>` : "not chosen yet"}</p>`;
  }).join("");
}
function chatLogHtml(g) {
  const msgs = Object.entries((g.chat && g.chat[roundKey(g.round)]) || {}).sort((a, b) => a[0].localeCompare(b[0]));
  if (!msgs.length) return `<p class="muted">No messages yet. Only your Mafia team can see this.</p>`;
  return msgs.map(([, m]) => `<p class="log"><b>${esc(g.seats[m.from] ? g.seats[m.from].name : "?")}:</b> ${esc(m.text)}</p>`).join("");
}
actions.sendChat = async () => {
  const input = document.getElementById("chatin");
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  const g = current, pid = slugNow();
  await db.set(`games/${g.code}/chat/${roundKey(g.round)}/${String(Date.now()).padStart(14, "0")}${pid}`, { from: pid, text });
};
const slugNow = () => {
  const [, kind, , slug] = location.hash.slice(1).split("/");
  return kind === "play" ? slug : getPid(current.code);
};
actions.pickAction = async (el) => {
  await db.set(`games/${current.code}/actions/${roundKey(current.round)}/${slugNow()}`, el.dataset.target);
};
actions.pickVote = async (el) => {
  await db.set(`games/${current.code}/votes/${roundKey(current.round)}/${slugNow()}`, el.dataset.target);
};

init();
