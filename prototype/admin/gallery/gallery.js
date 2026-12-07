// Admin gallery grid (G-03). Reads GET /api/admin/gallery and draws every
// item filed in sections: design -> Logos / Printables / Digital ads (by the
// piece's SUBCATS `sub`; unfiled and posters are digital ads); photo ->
// Films / Photos. Each tile carries its `sub` as a chip ("unfiled" when none).
// The three design sections are ONE library run (/library files every design
// piece under Digital Ads, and POST /api/admin/gallery/order takes the whole
// run as sub "ads"): `api` names that run, and orderItems() puts a section's
// new order back into the places its pieces hold in it. Read-only here; the add / drawer / ring tasks build on the
// state and render() exported here (also on window.gallery).
//
// "deleted" means two things (leader's note):
//   upload            -> removed from the site        -> struck + "deleted"
//   default/override  -> "revert to default" staged   -> badge "revert staged", NOT struck

const RUNS = {
  design: [
    { id: "logos", api: "ads", en: "Logos", desc: "Logo design work.", of: (it) => it.sub === "logos" },
    { id: "print", api: "ads", en: "Printables", desc: "Menus, cards, flyers and other printed work.", of: (it) => it.sub === "print" },
    { id: "ads", api: "ads", en: "Digital ads", desc: "Ads and posts, and any design without a sub-category.", of: () => true },
  ],
  photo: [
    { id: "videos", en: "Films", desc: "Reels and films. The first frame is the cover.", of: (it) => it.video },
    { id: "photos", en: "Photos", desc: "Product, event and place photography.", of: (it) => !it.video },
  ],
};
const CAT_LABEL = { design: "Design", photo: "Photo", tech: "Tech" };
const CAT_ORDER = ["design", "photo"];
// Tech solutions have their own panel (tech.js); their gallery pieces are not drawn as a run here.
const SKIP = new Set(["tech"]);

// order = the library sub being reordered (order.js): {cat, run, ids, base} or null
export const state = { items: [], subcats: {}, rings: {}, publishRev: 0, q: "", order: null };

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

/** The file name an item is searched and labelled by: last path segment of its id. */
export const fileName = (it) => it.id.split("/").pop();

const subLabel = (it) => {
  if (!it.sub) return "unfiled";
  const s = (state.subcats[it.cat] || []).find((x) => x.id === it.sub);
  return s ? s.en : it.sub;
};

/** Library order inside a sub, as /library files it (editor E-10): a piece
 *  with a saved `sort` first, ascending; the rest after, newest date first,
 *  undated last, ties by id. */
export function byOrder(a, b) {
  const sa = a.own && Number.isFinite(a.own.sort) ? a.own.sort : null;
  const sb = b.own && Number.isFinite(b.own.sort) ? b.own.sort : null;
  if (sa !== null && sb !== null && sa !== sb) return sa - sb;
  if ((sa === null) !== (sb === null)) return sa === null ? 1 : -1;
  return (b.date || "").localeCompare(a.date || "") || a.id.localeCompare(b.id);
}

const gone = (it) => it.kind === "upload" && it.deleted;

/** The pieces a library run claims, first section wins (the grid's own filing). */
function claimedBy(cat, api) {
  const out = [], claimed = new Set();
  for (const run of RUNS[cat] || []) {
    for (const it of state.items) {
      if (it.cat !== cat || claimed.has(it.id) || !run.of(it)) continue;
      claimed.add(it.id);
      if ((run.api || run.id) === api && !gone(it)) out.push(it);
    }
  }
  return out;
}

/** {sub, ids} for POST /api/admin/gallery/order when section `run` of `cat` is saved in the order `ids`.
 *  A section that is part of a bigger run (design) sends the whole run: the pieces of the other sections
 *  keep their places, this section's pieces fill the places they held, in the new order. */
export function orderItems(cat, run, ids) {
  const def = (RUNS[cat] || []).find((r) => r.id === run);
  if (!def || !def.api) return { sub: run, ids };
  const mine = new Set(ids);
  const next = ids[Symbol.iterator]();
  return { sub: def.api, ids: claimedBy(cat, def.api).sort(byOrder).map((it) => (mine.has(it.id) ? next.next().value : it.id)) };
}

/** Every category drawn as sections, one after another: design, photo, then any other (not tech) that has items. */
function categories() {
  const seen = new Set(["design", "photo"]);
  for (const it of state.items) if (it.cat && !SKIP.has(it.cat)) seen.add(it.cat);
  return [...seen].sort((a, b) => {
    const ia = CAT_ORDER.indexOf(a), ib = CAT_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });
}

function tile(it) {
  const b = el("button", "adm-tile");
  b.type = "button";
  b.dataset.id = it.id;
  const removed = it.deleted && it.kind === "upload";
  b.dataset.hidden = it.hidden ? "1" : "0";
  b.dataset.removed = removed ? "1" : "0";
  b.dataset.changed = it.changed ? "1" : "0";
  b.dataset.kind = it.kind;
  const img = el("img", "adm-pic");
  img.loading = "lazy";
  img.alt = "";
  img.src = it.thumb;
  // Local dev: media.aliphcreative.com has no copy of an upload, the admin route does.
  img.addEventListener("error", () => {
    const m = /\/(admin\/.+)$/.exec(it.thumb);
    if (m && !img.dataset.fell) { img.dataset.fell = "1"; img.src = "/api/admin/media/" + m[1]; }
  });
  b.append(img);
  if (it.hidden) b.append(el("span", "adm-badge", "hidden"));
  if (removed) b.append(el("span", "adm-badge", "deleted"));
  else if (it.deleted) b.append(el("span", "adm-badge", "revert staged"));
  if (it.changed) { const d = el("span", "adm-dot"); d.title = "Changed, not published"; b.append(d); }
  if (it.video) b.append(el("span", "adm-vid", "video"));
  const meta = el("span", "adm-meta");
  meta.append(el("span", "adm-name", fileName(it)), el("span", "adm-chip", subLabel(it)), el("span", "", it.date || "undated"));
  b.append(meta);
  const flags = [it.hidden && "hidden", removed ? "deleted" : it.deleted && "revert staged", it.changed && "changed"].filter(Boolean);
  b.setAttribute("aria-label", [fileName(it), subLabel(it), ...flags].join(", "));
  return b;
}

export function render() {
  const q = state.q.trim().toLowerCase();
  const match = (it) => !q || fileName(it).toLowerCase().includes(q);

  const grid = $("grid");
  grid.textContent = "";
  const chips = [];
  let any = false;
  for (const cat of categories()) {
    const inCat = state.items.filter((it) => it.cat === cat && match(it));
    const ord = state.order && state.order.cat === cat ? state.order : null;
    const runs = RUNS[cat] || [{ id: "all", en: CAT_LABEL[cat] || cat, desc: "", of: () => true }];
    const claimed = new Set();
    for (const run of runs) {
      const rows = inCat.filter((it) => !claimed.has(it.id) && run.of(it));
      rows.forEach((it) => claimed.add(it.id));
      if (!rows.length) continue;
      any = true;
      // saved order first, then newest (as /library does); the sub being
      // reordered follows its working list (a removed upload stays last)
      if (ord && ord.run === run.id) {
        const at = new Map(ord.ids.map((id, i) => [id, i]));
        rows.sort((a, b) => (at.has(a.id) ? at.get(a.id) : 1e9) - (at.has(b.id) ? at.get(b.id) : 1e9) || byOrder(a, b));
      } else rows.sort(byOrder);
      const sec = el("section", "adm-run adm-panel");
      sec.dataset.run = run.id;
      if (run.api) sec.dataset.api = run.api;
      sec.dataset.cat = cat;
      sec.id = "run-" + run.id;
      const head = el("div", "adm-phead");
      const h = el("h2", "", run.en);
      h.id = "run-" + run.id + "-h";
      h.append(el("span", "", `${rows.length}`));
      head.append(h, el("span", "adm-sp"));
      if (run.desc) head.append(el("p", "adm-desc", run.desc));
      sec.setAttribute("aria-labelledby", h.id);
      const ul = el("ul", "adm-grid");
      for (const it of rows) { const li = el("li"); li.append(tile(it)); ul.append(li); }
      sec.append(head, ul);
      grid.append(sec);
      chips.push({ href: "#run-" + run.id, text: run.en, n: rows.length });
    }
  }
  if (!any) grid.append(el("p", "adm-empty", q ? "No file matches that search." : "Nothing here yet."));

  drawChips(chips);
  const changed = state.items.filter((it) => it.changed).length;
  $("summary").textContent = `${state.items.length} items, ${changed} changed and not published`;
  document.dispatchEvent(new Event("gallery:render"));
}

/** The jump bar: logos first, then the rendered sections, the Tech panel, the home ring. */
function drawChips(runs) {
  const nav = $("chips");
  nav.textContent = "";
  const logos = document.querySelectorAll("#logos-list > li").length;
  const all = [{ href: "#logos", text: "Client logos", n: logos }, ...runs, { href: "#tech", text: "Tech solutions" }, { href: "#m-ring", text: "Home ring" }];
  for (const c of all) {
    const a = el("a", "", c.text);
    a.href = c.href;
    if (c.n != null) a.append(" ", el("span", "", String(c.n)));
    nav.append(a);
  }
}

// the Logos chip follows the logos list (logos.js draws it on its own schedule)
document.addEventListener("logos:drawn", (e) => {
  const n = document.querySelector('#chips a[href="#logos"] span');
  if (n) n.textContent = String(e.detail);
});

/** The folded panels (Home ring, Unused files) open when a jump chip or the address points at them. */
function openFold(hash) {
  const t = hash && hash.length > 1 ? document.getElementById(decodeURIComponent(hash.slice(1))) : null;
  const d = t && t.querySelector("details.adm-fold");
  if (d) d.open = true;
}
window.addEventListener("hashchange", () => openFold(location.hash));
$("chips").addEventListener("click", (e) => { const a = e.target.closest("a"); if (a) openFold(a.getAttribute("href")); });
let landed = false;
function land() {
  if (landed) return;
  landed = true;
  openFold(location.hash);
  const t = location.hash.length > 1 && document.getElementById(decodeURIComponent(location.hash.slice(1)));
  if (t) t.scrollIntoView({ block: "start" });
}

export async function load() {
  const r = await fetch("/api/admin/gallery", { headers: { accept: "application/json" } });
  if (!r.ok) { $("summary").textContent = `Could not load the gallery (${r.status}).`; return; }
  Object.assign(state, await r.json());
  render();
  land();
}

$("search").addEventListener("input", (e) => { state.q = e.target.value; render(); });
window.gallery = { state, render, load, byOrder };
load();
