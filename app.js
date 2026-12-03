import { makeDb } from "./db.js";
import { ROLES, ROLE_ORDER, newCode, newKey, buildSeats, roundKey, aliveSlugs, nameOf, resolveNight, tallyDay } from "./logic.js";

const app = document.getElementById("app");
let db, unsub = null, current = null, actions = {};

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const base = () => location.origin + location.pathname;
const sortedLog = (log) => Object.entries(log || {}).sort((a, b) => a[0].localeCompare(b[0])).map(([, v]) => v);
const hostKeyStore = (code) => localStorage.getItem(`mafia-host-${code}`);

function banner() {
  return db.mode === "local"
    ? `<div class="notice">Local test mode: data stays in this browser. Add your Firebase config in <code>firebase-config.js</code> to play across phones.</div>`
    : "";
}

// ---------------- Routing ----------------
async function init() {
  db = await makeDb();
  window.addEventListener("hashchange", route);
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
  if (kind === "play" && code && slug) return watch(code, (g) => renderPlayer(code, slug, g));
  renderHome();
}

function watch(code, render) {
  unsub = db.subscribe(`games/${code.toUpperCase()}`, (g) => {
    current = g;
    const a = document.activeElement;
    if (a && a.tagName === "INPUT" && a.type === "text") return; // don't steal focus while typing
    render(g);
  });
}

// ---------------- Home / create ----------------
const defaults = { mafia: 2, maniac: 0, doctor: 1, detective: 1, policeman: 0, mistress: 0, citizen: 3 };
let counts = { ...defaults };

function renderHome() {
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  app.innerHTML = `
    ${banner()}
    <h1>🎭 Mafia</h1>
    <p class="muted">Create a game. Every character gets their own private link. When the night ends, the host syncs everything and the results appear.</p>
    <div class="card">
      <h2>Characters</h2>
      ${ROLE_ORDER.map((r) => `
        <div class="row">
          <span>${ROLES[r].emoji} ${ROLES[r].label}</span>
          <span class="stepper">
            <button data-act="dec" data-role="${r}">−</button>
            <b>${counts[r]}</b>
            <button data-act="inc" data-role="${r}">+</button>
          </span>
        </div>`).join("")}
      <div class="row total"><span>Total players</span><b>${total}</b></div>
      <button class="primary" data-act="create" ${total < 3 ? "disabled" : ""}>Create game</button>
    </div>
    <div class="card">
      <h2>Host rejoin</h2>
      <input id="rejoin" type="text" placeholder="Game code, e.g. ABCD" maxlength="4" />
      <button data-act="rejoin">Open host page</button>
    </div>`;
}

actions.inc = (el) => { counts[el.dataset.role]++; renderHome(); };
actions.dec = (el) => { counts[el.dataset.role] = Math.max(0, counts[el.dataset.role] - 1); renderHome(); };
actions.rejoin = () => {
  const c = document.getElementById("rejoin").value.trim().toUpperCase();
  if (c) location.hash = `#/host/${c}`;
};
actions.create = async () => {
  const code = newCode();
  const hostKey = newKey();
  await db.set(`games/${code}`, {
    code, hostKey, phase: "lobby", round: 0, seats: buildSeats(counts), createdAt: Date.now()
  });
  localStorage.setItem(`mafia-host-${code}`, hostKey);
  location.hash = `#/host/${code}`;
};

// ---------------- Host ----------------
function logHtml(g) {
  const items = sortedLog(g.log);
  if (!items.length) return "";
  return `<div class="card"><h2>Game log</h2>${items.map((l) => `<p class="log">${esc(l.text)}</p>`).join("")}</div>`;
}

function renderHost(code, g) {
  code = code.toUpperCase();
  if (!g) { app.innerHTML = `${banner()}<h1>Game not found</h1><p class="muted">No game with code ${esc(code)}.</p><a href="#/">Home</a>`; return; }
  if (hostKeyStore(code) !== g.hostKey) {
    app.innerHTML = `${banner()}<h1>Host only</h1><p class="muted">This browser isn't the host of game ${esc(code)}.</p><a href="#/">Home</a>`;
    return;
  }
  const seats = g.seats;
  const rk = roundKey(g.round);
  const acts = (g.actions && g.actions[rk]) || {};
  const votes = (g.votes && g.votes[rk]) || {};
  const alive = aliveSlugs(seats);
  const actors = alive.filter((s) => ROLES[seats[s].role].action);
  const submitted = actors.filter((s) => acts[s]).length;
  const voted = alive.filter((s) => votes[s]).length;

  let controls = "";
  if (g.phase === "lobby") {
    controls = `<button class="primary" data-act="startNight">Start Night 1</button>`;
  } else if (g.phase === "night") {
    controls = `<p class="muted">Night ${g.round}: ${submitted}/${actors.length} actions submitted</p>
      <button class="primary" data-act="resolve">🔄 Sync all &amp; show results</button>`;
  } else if (g.phase === "day") {
    controls = `<p class="muted">Day ${g.round}: ${voted}/${alive.length} votes cast</p>
      <button class="primary" data-act="tally">Tally votes &amp; start next night</button>`;
  } else {
    controls = `<h2>🏆 ${g.winner === "town" ? "Town wins!" : g.winner === "mafia" ? "Mafia wins!" : "Maniac wins!"}</h2>
      <button data-act="restart">Play again (same links)</button>`;
  }

  const hostLog = Object.entries(g.hostLog || {}).sort((a, b) => a[0].localeCompare(b[0]));

  app.innerHTML = `
    ${banner()}
    <h1>Host · <span class="code">${esc(code)}</span></h1>
    <div class="card">${controls}</div>
    <div class="card">
      <h2>Characters &amp; links</h2>
      ${Object.keys(seats).map((s) => {
        const st = seats[s];
        const link = `${base()}#/play/${code}/${s}`;
        const done = g.phase === "night" && ROLES[st.role].action && acts[s];
        return `<div class="seat ${st.alive ? "" : "dead"}">
          <div><b>${ROLES[st.role].emoji} ${esc(nameOf(seats, s))}</b> <span class="muted">${ROLES[st.role].label}${st.alive ? "" : " · dead"}${done ? " · ✅ done" : ""}</span></div>
          <div class="muted small">${esc(link)}</div>
          <div class="btns"><button data-act="copy" data-link="${esc(link)}">Copy link</button>
          <button data-act="share" data-link="${esc(link)}" data-title="${esc(ROLES[st.role].label)}">Share</button></div>
        </div>`;
      }).join("")}
    </div>
    ${hostLog.length ? `<div class="card"><h2>Host eyes only</h2>${hostLog.map(([, l]) => `<p class="log"><b>${esc(l.title)}</b><br>${l.lines.map(esc).join("<br>")}</p>`).join("")}</div>` : ""}
    ${logHtml(g)}`;
}

actions.copy = async (el) => {
  try { await navigator.clipboard.writeText(el.dataset.link); el.textContent = "Copied ✓"; } catch { prompt("Copy this link:", el.dataset.link); }
};
actions.share = async (el) => {
  if (navigator.share) { try { await navigator.share({ title: `Mafia: ${el.dataset.title}`, url: el.dataset.link }); } catch {} }
  else actions.copy(el);
};
actions.startNight = async () => {
  await db.update(`games/${current.code}`, { phase: "night", round: 1 });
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
  const seats = {};
  Object.entries(g.seats).forEach(([s, v]) => (seats[s] = { role: v.role, name: v.name || "", alive: true }));
  await db.set(`games/${g.code}`, { code: g.code, hostKey: g.hostKey, phase: "lobby", round: 0, seats, createdAt: Date.now() });
};

// ---------------- Player ----------------
function renderPlayer(code, slug, g) {
  code = code.toUpperCase();
  if (!g || !g.seats || !g.seats[slug]) {
    app.innerHTML = `${banner()}<h1>Link not valid</h1><p class="muted">This character doesn't exist in game ${esc(code)}.</p>`;
    return;
  }
  const me = g.seats[slug];
  const role = ROLES[me.role];
  const rk = roundKey(g.round);
  const myAct = g.actions?.[rk]?.[slug];
  const myVote = g.votes?.[rk]?.[slug];
  const others = aliveSlugs(g.seats);
  const teammates = me.role === "mafia" ? Object.keys(g.seats).filter((s) => s !== slug && g.seats[s].role === "mafia") : [];
  // private results from the latest finished night
  const lastPriv = Object.keys(g.private || {}).sort().map((k) => g.private[k][slug]).filter(Boolean);

  const choose = (act, prompt, current, list) => `
    <div class="card"><h2>${esc(prompt)}</h2>
      <div class="targets">${list.map((s) => `
        <button class="target ${current === s ? "picked" : ""}" data-act="${act}" data-target="${s}">${esc(nameOf(g.seats, s))}</button>`).join("")}
      </div>
      ${current ? `<p class="muted">✅ Locked in: ${esc(nameOf(g.seats, current))} (tap another to change)</p>` : ""}
    </div>`;

  let body = "";
  if (!me.alive) {
    body = `<div class="card"><h2>💀 You are out</h2><p class="muted">Watch the game and stay quiet!</p></div>`;
  } else if (g.phase === "lobby") {
    body = `<div class="card"><p>Waiting for the host to start the game…</p></div>`;
  } else if (g.phase === "night") {
    if (role.action) {
      const list = role.action === "save" ? others : others.filter((s) => s !== slug);
      body = choose("pickAction", `🌙 ${role.prompt}`, myAct, list);
    } else body = `<div class="card"><h2>🌙 Night ${g.round}</h2><p class="muted">Close your eyes and sleep. 😴</p></div>`;
  } else if (g.phase === "day") {
    body = choose("pickVote", `☀️ Day ${g.round}: vote someone out`, myVote, others.filter((s) => s !== slug));
  }
  if (g.phase === "ended") {
    body += `<div class="card"><h2>🏆 ${g.winner === "town" ? "Town wins!" : g.winner === "mafia" ? "Mafia wins!" : "Maniac wins!"}</h2>
      <div>${Object.keys(g.seats).map((s) => `<p class="log">${ROLES[g.seats[s].role].emoji} ${esc(nameOf(g.seats, s))}: ${ROLES[g.seats[s].role].label}${g.seats[s].alive ? "" : " 💀"}</p>`).join("")}</div></div>`;
  }

  app.innerHTML = `
    ${banner()}
    <div class="role">${role.emoji}<h1>${role.label}</h1><p class="muted">Game ${esc(code)}</p></div>
    <div class="card">
      <input id="nm" type="text" placeholder="Your name (optional)" value="${esc(me.name)}" maxlength="20" />
      <button data-act="saveName">Save name</button>
    </div>
    ${teammates.length ? `<div class="card"><h2>Your Mafia team</h2>${teammates.map((s) => `<p>${esc(nameOf(g.seats, s))}</p>`).join("")}</div>` : ""}
    ${body}
    ${lastPriv.length ? `<div class="card"><h2>Your private results</h2>${lastPriv.map((t) => `<p class="log">${esc(t)}</p>`).join("")}</div>` : ""}
    ${logHtml(g)}`;
  app.dataset.slug = slug;
}

const slugNow = () => location.hash.split("/")[3];
actions.saveName = async () => {
  const v = document.getElementById("nm").value.trim();
  document.activeElement.blur();
  await db.set(`games/${current.code}/seats/${slugNow()}/name`, v);
};
actions.pickAction = async (el) => {
  await db.set(`games/${current.code}/actions/${roundKey(current.round)}/${slugNow()}`, el.dataset.target);
};
actions.pickVote = async (el) => {
  await db.set(`games/${current.code}/votes/${roundKey(current.round)}/${slugNow()}`, el.dataset.target);
};

init();
