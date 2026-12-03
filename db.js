import { firebaseConfig } from "./firebase-config.js";

const LS = "mafia-local-db";
const splitPath = (p) => p.split("/").filter(Boolean);

export function isConfigured() {
  return firebaseConfig.apiKey && firebaseConfig.apiKey !== "YOUR_API_KEY";
}

// ---------- Local fallback (same browser only) ----------
function makeLocal() {
  const subs = new Set();
  const read = () => {
    try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch { return {}; }
  };
  const write = (o) => localStorage.setItem(LS, JSON.stringify(o));
  const at = (o, parts) => parts.reduce((x, k) => (x == null ? null : x[k]), o) ?? null;
  const notify = () => subs.forEach((s) => s());
  window.addEventListener("storage", (e) => { if (e.key === LS) notify(); });

  const set = (path, val) => {
    const root = read();
    const parts = splitPath(path);
    let cur = root;
    parts.slice(0, -1).forEach((k) => { cur = cur[k] = cur[k] && typeof cur[k] === "object" ? cur[k] : {}; });
    const last = parts[parts.length - 1];
    if (val === null) delete cur[last]; else cur[last] = val;
    write(root);
    notify();
  };
  return {
    mode: "local",
    async get(path) { return at(read(), splitPath(path)); },
    async set(path, val) { set(path, val); },
    async update(path, obj) { Object.entries(obj).forEach(([k, v]) => set(`${path}/${k}`, v)); },
    subscribe(path, cb) {
      const fn = () => cb(at(read(), splitPath(path)));
      subs.add(fn); fn();
      return () => subs.delete(fn);
    }
  };
}

// ---------- Firebase Realtime Database ----------
async function makeFirebase() {
  const V = "10.12.2";
  const { initializeApp } = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
  const { getDatabase, ref, get, set, update, onValue } =
    await import(`https://www.gstatic.com/firebasejs/${V}/firebase-database.js`);
  const app = initializeApp(firebaseConfig);
  const d = getDatabase(app);
  return {
    mode: "firebase",
    async get(path) { return (await get(ref(d, path))).val(); },
    async set(path, val) { await set(ref(d, path), val); },
    async update(path, obj) { await update(ref(d, path), obj); },
    subscribe(path, cb) {
      return onValue(ref(d, path), (snap) => cb(snap.val()));
    }
  };
}

export async function makeDb() {
  if (isConfigured()) {
    try { return await makeFirebase(); } catch (e) { console.error("Firebase failed, using local mode", e); }
  }
  return makeLocal();
}
