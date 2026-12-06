// Admin gallery: the Client logos panel. A logo is a picture and nothing else; the row order is the
// order of the strip on /library. Draft until the gallery bar's Publish.
//   List    GET    /api/admin/logos                -> {logos: [{id, key, preview, w, h, position, rev, published, changed}]}
//   Upload  POST   /api/admin/logos/upload         raw file, header x-file-name (URI-encoded: a browser refuses a non-ASCII header) -> 201 {key}; 415 type; 413 > 5 MB
//   Add     POST   /api/admin/logos                {key, w, h} -> 201 {logo}   (w, h = the picture's own pixels)
//   Remove  DELETE /api/admin/logos/:id?rev=n      -> 200
//   Order   PUT    /api/admin/logos/order          {items: [{id, rev}]} every logo, new order -> 200 {logos}; 409 stale
// Before upload trim.js cuts the empty border (transparent or one solid colour) and sends a PNG; with nothing to cut
// the picture is sent as it is. No resize, never upscaled.

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

import { trimLogo } from "./trim.js";

const MAX = 5 * 1024 * 1024;
const TYPES = { png: "image/png", webp: "image/webp", jpg: "image/jpeg", jpeg: "image/jpeg", avif: "image/avif" };
const ACCEPTED = "PNG, WebP, JPEG or AVIF";
const SVG_MSG = "SVG logos are not accepted: export the logo as PNG.";
const NETWORK = "The upload stopped: the connection dropped. Check the Wi-Fi or network and try again.";

let logos = [];
let busy = false;

const extOf = (name) => (/\.([a-z0-9]+)$/i.exec(name) || ["", ""])[1].toLowerCase();

/** What a chosen file is, by MIME type else extension: "svg", "ok" or null (anything else). */
function kind(file) {
  const t = (file.type || "").toLowerCase();
  const e = extOf(file.name);
  if (t === "image/svg+xml" || e === "svg" || e === "svgz") return "svg";
  if (Object.values(TYPES).includes(t) || (!t && TYPES[e])) return "ok";
  return null;
}

function say(lines, kindName) {
  const n = $("logos-note");
  n.replaceChildren();
  for (const l of [].concat(lines || [])) n.append(el("span", "adm-lmsg", l));
  n.dataset.kind = kindName || "";
}

async function call(method, url, payload) {
  let r;
  try {
    r = await fetch(url, { method, headers: payload ? { "content-type": "application/json" } : {}, body: payload && JSON.stringify(payload) });
  } catch {
    return { ok: false, status: 0, body: { error: NETWORK } };
  }
  const body = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, body };
}

export async function loadLogos() {
  const r = await call("GET", "/api/admin/logos");
  if (!r.ok) { say(r.body.error || `Could not load the logos (${r.status}).`, "error"); return logos; }
  logos = r.body.logos;
  draw();
  return logos;
}

const changed = () => document.dispatchEvent(new Event("logos:changed"));

function confirmBox(text, yes) {
  return new Promise((resolve) => {
    const d = $("confirm");
    $("confirm-text").textContent = text;
    $("confirm-yes").textContent = yes;
    const done = (v) => { d.close(); resolve(v); };
    $("confirm-yes").onclick = () => done(true);
    $("confirm-no").onclick = () => done(false);
    d.oncancel = () => resolve(false);
    d.showModal();
  });
}

/** The picture's own pixel size, measured here. null = the browser cannot read it. */
async function measure(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img.naturalWidth && img.naturalHeight ? { w: img.naturalWidth, h: img.naturalHeight } : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** One file: checks, upload, then the row. Returns "" on success or the refusal text. */
async function addOne(file) {
  const label = file.name || "logo";
  const k = kind(file);
  if (k === "svg") return `${label}: ${SVG_MSG}`;
  if (!k) return `${label}: that file type is not accepted. Use ${ACCEPTED}.`;
  if (file.size > MAX) return `${label}: that logo is over 5 MB. Save it smaller and try again.`;
  const size = await measure(file);
  if (!size) return `${label}: this logo could not be read. Save it again as a PNG.`;
  const t = await trimLogo(file); // cuts empty borders; the original when there is nothing to cut or it fails
  const body = t.trimmed ? t.blob : file;
  if (t.trimmed) { size.w = t.w; size.h = t.h; }
  let up;
  try {
    up = await fetch("/api/admin/logos/upload", { method: "POST", headers: { "x-file-name": encodeURIComponent(t.trimmed ? t.name : label) }, body });
  } catch {
    return `${label}: ${NETWORK}`;
  }
  const uj = await up.json().catch(() => ({}));
  if (up.status === 415) return `${label}: ${extOf(label) === "svg" ? SVG_MSG : `that file type is not accepted. Use ${ACCEPTED}.`}`;
  if (up.status === 413) return `${label}: that logo is over 5 MB. Save it smaller and try again.`;
  if (!up.ok) return `${label}: the upload did not finish (${uj.error || up.status}). Try again.`;
  const r = await call("POST", "/api/admin/logos", { key: uj.key, w: size.w, h: size.h });
  if (!r.ok) return `${label}: ${r.body.error || `the server refused it (${r.status})`}.`;
  return "";
}

async function stage(files) {
  if (busy || !files.length) return;
  busy = true; draw();
  const problems = [];
  let added = 0;
  for (let i = 0; i < files.length; i++) {
    say(`Adding ${i + 1} of ${files.length}…`);
    const bad = await addOne(files[i]);
    if (bad) problems.push(bad); else added++;
  }
  busy = false;
  await loadLogos();
  changed();
  const lines = [];
  if (added) lines.push(`Added ${added} ${added === 1 ? "logo" : "logos"} (not published yet).`);
  say(lines.concat(problems), problems.length ? "error" : "ok");
}

async function remove(l, n) {
  if (busy) return;
  if (!(await confirmBox(`Remove logo ${n} from the strip? It leaves the site when you publish.`, "Remove"))) return;
  busy = true; draw();
  const r = await call("DELETE", `/api/admin/logos/${encodeURIComponent(l.id)}?rev=${l.rev}`);
  busy = false;
  await loadLogos();
  changed();
  if (r.ok) say(`Removed logo ${n} (not published yet).`, "ok");
  else if (r.status === 409) say("That logo changed elsewhere. The row now shows the current logos; try again.", "error");
  else say(r.body.error || `The server refused it (${r.status}).`, "error");
}

async function move(i, d) {
  const j = i + d;
  if (busy || j < 0 || j >= logos.length) return;
  const next = logos.slice();
  [next[i], next[j]] = [next[j], next[i]];
  busy = true; draw();
  const r = await call("PUT", "/api/admin/logos/order", { items: next.map((l) => ({ id: l.id, rev: l.rev })) });
  busy = false;
  await loadLogos();
  if (r.ok) { changed(); say(`Moved to place ${j + 1} (not published yet).`, "ok"); return; }
  if (r.status === 409) say("The logos changed elsewhere. The row now shows the current order; try again.", "error");
  else say(r.body.error || `The server refused it (${r.status}).`, "error");
}

function tile(l, i) {
  const n = i + 1;
  const li = el("li", "adm-logo");
  li.dataset.id = l.id;
  li.dataset.changed = l.changed ? "1" : "0";
  const pic = el("div", "adm-logo-pic");
  const img = el("img");
  img.alt = `Logo ${n}`;
  img.width = l.w; img.height = l.h;
  img.src = l.preview;
  pic.append(img);
  if (l.changed) { const d = el("span", "adm-dot"); d.title = "Changed, not published"; pic.append(d); }
  const act = el("div", "adm-logo-act");
  const mk = (text, label, fn, off) => {
    const b = el("button", "adm-x", text);
    b.type = "button";
    b.setAttribute("aria-label", `${label} logo ${n}`);
    b.disabled = busy || off;
    b.addEventListener("click", fn);
    return b;
  };
  act.append(
    mk("Earlier", "Move earlier:", () => move(i, -1), i === 0),
    mk("Later", "Move later:", () => move(i, +1), i === logos.length - 1),
    mk("Remove", "Remove", () => remove(l, n), false),
  );
  li.append(pic, act);
  return li;
}

function draw() {
  const list = $("logos-list");
  list.replaceChildren(...logos.map(tile));
  $("logos-empty").hidden = logos.length > 0;
  $("logos-count").textContent = logos.length ? `(${logos.length})` : "";
  document.dispatchEvent(new CustomEvent("logos:drawn", { detail: logos.length }));
  $("logos-add").disabled = busy;
  $("logos-zone").setAttribute("aria-disabled", busy ? "true" : "false");
}

function init() {
  document.addEventListener("gallery:published", () => { if (!busy) loadLogos(); });
  const input = $("logos-file");
  const zone = $("logos-zone");
  const pick = () => { if (!busy) input.click(); };
  input.addEventListener("change", () => { const f = [...input.files]; input.value = ""; stage(f); });
  zone.addEventListener("click", pick);
  $("logos-add").addEventListener("click", pick);
  zone.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } });
  for (const ev of ["dragenter", "dragover"]) zone.addEventListener(ev, (e) => { e.preventDefault(); zone.dataset.over = "1"; });
  for (const ev of ["dragleave", "drop"]) zone.addEventListener(ev, (e) => { e.preventDefault(); zone.dataset.over = "0"; });
  zone.addEventListener("drop", (e) => { e.preventDefault(); stage([...e.dataTransfer.files]); });
  loadLogos();
}
init();
