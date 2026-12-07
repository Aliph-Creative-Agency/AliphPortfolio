/* Admin Media page: the Tech solutions panel (direction B). A classic script, no imports: it fills the mount
     <section id="tech" class="adm-panel" data-mount="tech" aria-label="Tech solutions"></section>
   and owns everything inside it. Profiles are cards in Library order (Earlier / Later); "Add profile" or "Edit"
   opens the editor in place under the cards: English | Arabic side by side on a wide screen, stacked on a phone;
   type, link, month, cover and ordered screenshots. Save writes the DRAFT; the page's Publish puts it live.
     List    GET    /api/admin/tech                  -> {tech: [profile + {position, rev, published, changed, previews}], types, limits}
     Create  POST   /api/admin/tech                  {name, tagline, desc, body, type, url, date, cover, shots} -> 201 {profile}
     Save    PUT    /api/admin/tech/:id              {rev, ...fields} -> 200 {profile}; 409 {current} stale; 400 {error, field}
     Delete  DELETE /api/admin/tech/:id?rev=n        -> 200 (staged until publish)
     Order   PUT    /api/admin/tech/order            {items: [{id, rev}]} every profile -> 200 {tech}; 409 stale
     Upload  POST   /api/admin/tech/upload           raw file, header x-file-name (URI-encoded: a browser refuses a
                                                     non-ASCII header, e.g. an Arabic file name) -> 201 {key, preview}; 415; 413 > 25 MB
   Events: dispatches "tech:changed" on document after every write (the publish bar recounts); reloads on
   "gallery:published" (the bar's Publish). */
(function () {
  "use strict";
  const root = document.querySelector('[data-mount="tech"]') || document.getElementById("tech");
  if (!root || root.dataset.techReady) return;
  root.dataset.techReady = "1";

  const MAX_BYTES = 25 * 1024 * 1024;
  const IMG_TYPES = ["image/png", "image/webp", "image/jpeg", "image/avif"];
  const IMG_EXT = /\.(png|webp|jpe?g|avif)$/i;
  const NETWORK = "The connection dropped. Check the Wi-Fi or network and try again.";
  const FALLBACK_TYPES = [
    { id: "site", en: "Website", ar: "موقع" }, { id: "app", en: "App", ar: "تطبيق" },
    { id: "portfolio", en: "Portfolio", ar: "معرض أعمال" }, { id: "system", en: "System", ar: "نظام" },
    { id: "other", en: "Other", ar: "أخرى" },
  ];
  const LIMITS = { name: 120, tagline: 200, desc: 300, body: 4000, url: 500, shots: 12 };

  let profiles = [];
  let types = FALLBACK_TYPES;
  let busy = false;
  /* the editor: null = closed; {id|null, rev, form} */
  let editing = null;
  let uploading = 0;

  /* ── tiny DOM helpers ── */
  const el = (tag, attrs, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat()) if (c != null) n.append(c);
    return n;
  };
  const ICONS = {
    plus: "M12 5v14M5 12h14", edit: "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4", x: "M6 6l12 12M18 6L6 18",
    left: "M19 12H5M11 6l-6 6 6 6", right: "M5 12h14M13 6l6 6-6 6", up: "M12 16V4M7 9l5-5 5 5M4 15v5h16v-5",
    ext: "M14 5h5v5M19 5l-8 8M17 14v5H5V7h5", trash: "M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  };
  const icon = (name) => {
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("class", "tk-i");
    s.setAttribute("aria-hidden", "true");
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", ICONS[name]);
    s.append(p);
    return s;
  };
  const typeName = (id) => (types.find((t) => t.id === id) || { en: id }).en;
  const preview = (ref) => (!ref ? "" : ref.charAt(0) === "/" ? ref : "/api/admin/media/" + ref);
  const shortUrl = (u) => u.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const changed = () => document.dispatchEvent(new Event("tech:changed"));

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

  /* ── the frame ── */
  const count = el("span", { class: "tk-count" });
  const addBtn = el("button", { class: "tk-btn", type: "button", id: "tech-add", onclick: () => openEditor(null) }, icon("plus"), "Add profile");
  const note = el("p", { class: "tk-note", id: "tech-note", role: "status", "aria-live": "polite" });
  const cards = el("ul", { class: "tk-cards", id: "tech-list", "aria-label": "Tech solutions profiles, in Library order" });
  const empty = el("p", { class: "tk-empty", id: "tech-empty", hidden: true, text: "No profiles yet. The Tech section of the Library is hidden until you add one." });
  const editorBox = el("section", { class: "tk-editor", id: "tech-editor", hidden: true, "aria-labelledby": "tech-ed-h" });
  const dlg = el("dialog", { class: "tk-confirm", id: "tech-confirm", "aria-labelledby": "tech-confirm-text" });
  root.classList.add("tk");
  root.replaceChildren(
    el("div", { class: "tk-head" },
      el("h2", { id: "tech-h" }, "Tech solutions ", count),
      el("span", { class: "tk-sp" }),
      addBtn),
    el("p", { class: "tk-sub" }, "Websites and apps we built. Each one shows in the Library under Tech, in this order. Changes are drafts until you publish."),
    note, cards, empty, editorBox, dlg,
  );
  if (!root.hasAttribute("aria-label") && !root.hasAttribute("aria-labelledby")) root.setAttribute("aria-labelledby", "tech-h");

  function say(text, kind) {
    note.textContent = text || "";
    note.dataset.kind = kind || "";
  }

  function confirmBox(text, yes) {
    return new Promise((resolve) => {
      const yesBtn = el("button", { class: "tk-btn tk-danger-btn", type: "button", text: yes });
      const noBtn = el("button", { class: "tk-btn tk-btn-2", type: "button", text: "Cancel" });
      dlg.replaceChildren(el("p", { id: "tech-confirm-text", text }), el("div", { class: "tk-dact" }, noBtn, yesBtn));
      const done = (v) => { if (dlg.open) dlg.close(); resolve(v); };
      yesBtn.onclick = () => done(true);
      noBtn.onclick = () => done(false);
      dlg.oncancel = (e) => { e.preventDefault(); done(false); };
      dlg.showModal();
      noBtn.focus();
    });
  }

  /* ── list ── */
  async function load() {
    const r = await call("GET", "/api/admin/tech");
    if (!r.ok) { say(r.body.error || "Could not load the profiles (" + r.status + ").", "error"); return; }
    profiles = r.body.tech || [];
    if (Array.isArray(r.body.types) && r.body.types.length) types = r.body.types;
    if (r.body.limits) Object.assign(LIMITS, r.body.limits);
    draw();
  }

  function draw() {
    count.textContent = profiles.length ? String(profiles.length) : "";
    empty.hidden = profiles.length > 0;
    addBtn.disabled = busy;
    cards.replaceChildren(...profiles.map(card));
  }

  function card(p, i) {
    const n = p.shots.length;
    const cov = el("span", { class: "tk-cov" });
    const src = preview(p.cover) || preview(p.shots[0]);
    if (src) cov.append(el("img", { src, alt: "", loading: "lazy", decoding: "async" }));
    cov.append(el("b", { text: n === 1 ? "1 screenshot" : n + " screenshots" }));
    const state = !p.published ? el("span", { class: "tk-state", text: "New, not published" })
      : p.changed ? el("span", { class: "tk-state", text: "Changed, not published" })
        : el("span", { class: "tk-hint", text: "Published" });
    const mk = (ic, label, fn, off) => el("button", { class: "tk-ibtn", type: "button", "aria-label": label + ": " + p.name.en, title: label, disabled: busy || off, onclick: fn }, icon(ic));
    const isOpen = editing && editing.id === p.id;
    return el("li", { "data-id": p.id, "data-changed": p.changed ? "1" : "0" },
      el("article", { class: "tk-card", "aria-current": isOpen ? "true" : null },
        cov,
        el("div", { class: "tk-bd" },
          el("h3", { text: p.name.en }),
          el("p", { class: "tk-ar", dir: "rtl", lang: "ar", text: p.name.ar }),
          el("p", { class: "tk-meta" },
            el("span", { class: "tk-chip", text: typeName(p.type) }),
            p.url ? el("a", { href: p.url, target: "_blank", rel: "noopener noreferrer", class: "tk-link" }, el("span", { text: shortUrl(p.url) }), icon("ext")) : el("span", { class: "tk-hint", text: "No link" })),
          el("div", { class: "tk-ft" },
            state,
            el("span", { class: "tk-sp" }),
            mk("left", "Earlier", () => move(i, -1), i === 0),
            mk("right", "Later", () => move(i, +1), i === profiles.length - 1),
            el("button", { class: "tk-btn tk-btn-2", type: "button", disabled: busy, "aria-label": "Edit " + p.name.en, onclick: () => openEditor(p) }, icon("edit"), "Edit")))));
  }

  async function move(i, d) {
    const j = i + d;
    if (busy || j < 0 || j >= profiles.length) return;
    const next = profiles.slice();
    [next[i], next[j]] = [next[j], next[i]];
    busy = true; draw();
    const r = await call("PUT", "/api/admin/tech/order", { items: next.map((p) => ({ id: p.id, rev: p.rev })) });
    busy = false;
    await load();
    if (editing && editing.id) { const cur = profiles.find((p) => p.id === editing.id); if (cur) editing.rev = cur.rev; }
    if (r.ok) { changed(); say("Moved " + next[j].name.en + " to place " + (j + 1) + " (not published yet).", "ok"); return; }
    if (r.status === 409) say("The profiles changed elsewhere. The list now shows the current order; try again.", "error");
    else say(r.body.error || "The server refused it (" + r.status + ").", "error");
  }

  /* ── editor ── */
  const blank = () => ({
    name: { en: "", ar: "" }, tagline: { en: "", ar: "" }, desc: { en: "", ar: "" }, body: { en: "", ar: "" },
    type: "site", url: "", date: "", cover: "", shots: [],
  });
  const copyForm = (p) => ({
    name: { ...p.name }, tagline: { ...p.tagline }, desc: { ...p.desc }, body: { ...p.body },
    type: p.type, url: p.url, date: p.date, cover: p.cover, shots: p.shots.slice(),
  });
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  async function openEditor(p) {
    if (busy) return;
    if (editing && isDirty() && !(await confirmBox("Close this profile without saving? Your unsaved edits are lost.", "Discard edits"))) return;
    editing = p ? { id: p.id, rev: p.rev, saved: copyForm(p), form: copyForm(p) } : { id: null, rev: 0, saved: blank(), form: blank() };
    renderEditor();
    draw();
    editorBox.hidden = false;
    const h = document.getElementById("tech-ed-h");
    editorBox.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    h.focus({ preventScroll: true });
  }

  function closeEditor() {
    editing = null;
    editorBox.hidden = true;
    editorBox.replaceChildren();
    draw();
  }

  const isDirty = () => !!editing && !same(editing.form, editing.saved);

  /** A labelled text field bound to editing.form[key][lang] (or editing.form[key] when lang is null). */
  function field(label, key, lang, opts) {
    const o = opts || {};
    const id = "tech-f-" + key + (lang ? "-" + lang : "");
    const val = lang ? editing.form[key][lang] : editing.form[key];
    const attrs = { id, class: "tk-in", name: id, maxlength: String(o.max || LIMITS[key] || 500), "data-field": lang ? key + "." + lang : key };
    if (lang === "ar") { attrs.dir = "rtl"; attrs.lang = "ar"; }
    if (lang === "en") { attrs.dir = "ltr"; attrs.lang = "en"; }
    if (o.type) attrs.type = o.type;
    if (o.placeholder) attrs.placeholder = o.placeholder;
    if (o.required) attrs.required = true;
    if (o.inputmode) attrs.inputmode = o.inputmode;
    const input = o.area ? el("textarea", Object.assign(attrs, { rows: String(o.rows || 6) })) : el("input", attrs);
    input.value = val;
    input.addEventListener("input", () => {
      if (lang) editing.form[key][lang] = input.value; else editing.form[key] = input.value;
      input.removeAttribute("aria-invalid");
      dirtyMark();
    });
    const hintId = o.hint && !o.ghost ? id + "-hint" : null;
    if (hintId) input.setAttribute("aria-describedby", hintId);
    // ghost: the Arabic column keeps the English hint's height, hidden, so
    // the two columns' fields stay level side by side
    const hint = hintId ? el("p", { class: "tk-hint", id: hintId, lang: "en", dir: "ltr", text: o.hint })
      : o.hint ? el("p", { class: "tk-hint tk-ghost", "aria-hidden": "true", lang: "en", dir: "ltr", text: o.hint }) : null;
    return el("div", { class: "tk-fld" },
      el("label", { for: id, lang: "en", dir: "ltr" }, label, o.required ? el("span", { class: "tk-req", "aria-hidden": "true", text: " *" }) : null),
      input,
      hint);
  }

  function lang(code) {
    const en = code === "en";
    return el("div", { class: "tk-lang", lang: en ? "en" : "ar", dir: en ? "ltr" : "rtl" },
      el("b", { lang: "en", dir: "ltr", text: en ? "English" : "Arabic" }),
      field("Title", "name", code, { required: true }),
      field("Tagline", "tagline", code, { hint: "The line under the title, e.g. Website · Booking", ghost: !en }),
      field("Short line", "desc", code, { hint: "One sentence for the home ring and search results. Empty: the tagline is used.", ghost: !en }),
      field("Description", "body", code, { area: true, rows: 7 }));
  }

  let footState;
  function dirtyMark() {
    if (!footState) return;
    footState.textContent = isDirty() ? "Unsaved edits" : editing.id ? "Saved to draft" : "";
    footState.dataset.kind = isDirty() ? "dirty" : "";
  }

  function renderEditor() {
    const f = editing.form;
    const title = editing.id ? "Editing " + (editing.saved.name.en || "profile") : "New profile";
    const typeSel = el("select", { id: "tech-f-type", class: "tk-in", "data-field": "type" },
      types.map((t) => el("option", { value: t.id, selected: t.id === f.type }, t.en + " · " + t.ar)));
    typeSel.addEventListener("change", () => { f.type = typeSel.value; dirtyMark(); });
    const urlField = field("Link", "url", null, { type: "url", placeholder: "https://", inputmode: "url", hint: "The live site or store page. https:// or http:// only." });
    const openLink = el("a", { class: "tk-ibtn tk-ibtn-b", href: f.url || "#", target: "_blank", rel: "noopener noreferrer", title: "Open the link", "aria-label": "Open the link in a new tab" }, icon("ext"));
    const urlInput = urlField.querySelector("input");
    const syncLink = () => { const ok = /^https?:\/\/\S+\.\S+/i.test(urlInput.value); openLink.href = ok ? urlInput.value : "#"; openLink.toggleAttribute("aria-disabled", !ok); };
    urlInput.addEventListener("input", syncLink);
    syncLink();
    urlInput.after(openLink);
    urlInput.parentNode.insertBefore(el("span", { class: "tk-url" }), urlInput);
    const urlRow = urlField.querySelector(".tk-url");
    urlRow.append(urlInput, openLink);
    const dateField = field("Month", "date", null, { type: "month", placeholder: "YYYY-MM", hint: "Shown on the Library tile; places it among the other work by date." });

    const coverBox = el("div", { class: "tk-cover" });
    const shotsBox = el("div", { class: "tk-shotsbox" });
    footState = el("span", { class: "tk-dirty", role: "status" });
    const saveBtn = el("button", { class: "tk-btn", type: "button", id: "tech-save", onclick: save }, editing.id ? "Save to draft" : "Create draft");
    const delBtn = editing.id ? el("button", { class: "tk-btn tk-btn-q tk-danger", type: "button", id: "tech-delete", onclick: remove }, icon("trash"), "Delete profile") : null;

    editorBox.replaceChildren(
      el("header", { class: "tk-ehead" },
        el("h3", { id: "tech-ed-h", tabindex: "-1", text: title }),
        el("button", { class: "tk-btn tk-btn-q", type: "button", id: "tech-close", onclick: tryClose }, icon("x"), "Close")),
      el("p", { class: "tk-emsg", id: "tech-emsg", role: "alert" }),
      el("div", { class: "tk-ebody" },
        el("div", { class: "tk-bil" }, lang("en"), lang("ar")),
        el("div", { class: "tk-two" },
          el("div", { class: "tk-fld" }, el("label", { for: "tech-f-type", text: "Type" }), typeSel,
            el("p", { class: "tk-hint", text: "Shown in the Library, in Arabic, as the heading of its group." })),
          urlField, dateField),
        el("div", { class: "tk-pics" }, coverBox, shotsBox)),
      el("footer", { class: "tk-efoot" },
        delBtn, el("span", { class: "tk-sp" }), footState,
        el("button", { class: "tk-btn tk-btn-2", type: "button", id: "tech-cancel", onclick: tryClose }, "Cancel"),
        saveBtn,
        el("p", { class: "tk-hint tk-full", text: "Saved changes go live when you publish." })));
    drawCover(coverBox);
    drawShots(shotsBox);
    dirtyMark();
  }

  function emsg(text) {
    const m = document.getElementById("tech-emsg");
    if (m) m.textContent = text || "";
  }

  function drawCover(box) {
    const f = editing.form;
    const input = el("input", { type: "file", accept: "image/png,image/webp,image/jpeg,image/avif", hidden: true, id: "tech-cover-file" });
    input.addEventListener("change", async () => {
      const file = input.files[0]; input.value = "";
      if (!file) return;
      const key = await uploadOne(file, "cover");
      if (key) { f.cover = key; drawCover(box); dirtyMark(); }
    });
    const pv = el("div", { class: "tk-pv" });
    if (f.cover) pv.append(el("img", { src: preview(f.cover), alt: "Cover photo" }));
    else pv.append(el("span", { class: "tk-hint", text: "No cover: the first screenshot is used." }));
    box.replaceChildren(
      el("span", { class: "tk-lbl", id: "tech-cover-l", text: "Cover photo" }),
      pv,
      el("div", { class: "tk-row" },
        el("button", { class: "tk-btn tk-btn-2", type: "button", id: "tech-cover-pick", "aria-describedby": "tech-cover-l", disabled: uploading > 0, onclick: () => input.click() }, icon("up"), f.cover ? "Replace" : "Upload"),
        f.cover ? el("button", { class: "tk-btn tk-btn-q tk-danger", type: "button", id: "tech-cover-remove", onclick: () => { f.cover = ""; drawCover(box); dirtyMark(); } }, "Remove") : null),
      el("p", { class: "tk-hint", text: "The tile in the Library (cropped to 16:10) and the square on the profile. Landscape, at least 1600 px wide. PNG, WebP, JPEG or AVIF, up to 25 MB." }),
      input);
  }

  function drawShots(box) {
    const f = editing.form;
    const input = el("input", { type: "file", multiple: true, accept: "image/png,image/webp,image/jpeg,image/avif", hidden: true, id: "tech-shots-file" });
    input.addEventListener("change", async () => {
      const files = [...input.files]; input.value = "";
      const room = LIMITS.shots - f.shots.length;
      if (files.length > room) emsg("A profile holds " + LIMITS.shots + " screenshots. Only the first " + Math.max(room, 0) + " of these were added.");
      for (const file of files.slice(0, Math.max(room, 0))) {
        const key = await uploadOne(file, "screenshot");
        if (key) { f.shots.push(key); drawShots(box); dirtyMark(); }
      }
    });
    const list = el("ol", { class: "tk-shots", id: "tech-shots", "aria-label": "Screenshots, in order" });
    f.shots.forEach((ref, i) => {
      const n = i + 1;
      const mv = (d) => { const j = i + d; [f.shots[i], f.shots[j]] = [f.shots[j], f.shots[i]]; drawShots(box); dirtyMark(); box.querySelector(`[data-shot="${j}"] [data-act="${d < 0 ? "earlier" : "later"}"]`)?.focus(); };
      list.append(el("li", { class: "tk-shot", "data-shot": String(i) },
        el("span", { class: "tk-sp2" }, el("img", { src: preview(ref), alt: "Screenshot " + n, loading: "lazy" }), el("b", { text: String(n) })),
        el("span", { class: "tk-la" },
          el("button", { class: "tk-ibtn", type: "button", "data-act": "earlier", "aria-label": "Move screenshot " + n + " earlier", disabled: i === 0, onclick: () => mv(-1) }, icon("left")),
          el("button", { class: "tk-ibtn", type: "button", "data-act": "later", "aria-label": "Move screenshot " + n + " later", disabled: i === f.shots.length - 1, onclick: () => mv(+1) }, icon("right")),
          el("button", { class: "tk-ibtn", type: "button", "data-act": "remove", "aria-label": "Remove screenshot " + n, onclick: () => { f.shots.splice(i, 1); drawShots(box); dirtyMark(); } }, icon("x")))));
    });
    if (f.shots.length < LIMITS.shots) {
      list.append(el("li", { class: "tk-addcell" },
        el("button", { type: "button", id: "tech-shots-add", class: "tk-addbtn", disabled: uploading > 0, onclick: () => input.click() }, icon("plus"), "Add screenshots")));
    }
    box.replaceChildren(
      el("span", { class: "tk-lbl" }, "Screenshots ", el("span", { class: "tk-hint", text: f.shots.length + " of " + LIMITS.shots + ", shown in this order" })),
      list,
      el("p", { class: "tk-hint", text: "Pictures of the work at 16:10 look best (1600 × 1000). PNG, WebP, JPEG or AVIF, up to 25 MB each." }),
      input);
  }

  /** One picture to R2. Returns its key, or "" after saying why not. */
  async function uploadOne(file, what) {
    const label = file.name || what;
    const t = (file.type || "").toLowerCase();
    if (t === "image/svg+xml" || /\.svgz?$/i.test(label)) { emsg(label + ": SVG is not accepted. Export it as PNG or WebP."); return ""; }
    if (!(IMG_TYPES.includes(t) || (!t && IMG_EXT.test(label)))) { emsg(label + ": that file type is not accepted. Use PNG, WebP, JPEG or AVIF."); return ""; }
    if (file.size > MAX_BYTES) { emsg(label + ": that picture is over 25 MB. Save it smaller and try again."); return ""; }
    uploading++;
    emsg("");
    say("Uploading " + label + "…");
    let r;
    try {
      r = await fetch("/api/admin/tech/upload", { method: "POST", headers: { "x-file-name": encodeURIComponent(label) }, body: file });
    } catch {
      uploading--; say(""); emsg(label + ": " + NETWORK); return "";
    }
    uploading--;
    const j = await r.json().catch(() => ({}));
    say("");
    if (r.status === 415) { emsg(label + ": that file type is not accepted. Use PNG, WebP, JPEG or AVIF."); return ""; }
    if (r.status === 413) { emsg(label + ": that picture is over 25 MB. Save it smaller and try again."); return ""; }
    if (!r.ok || !j.key) { emsg(label + ": the upload did not finish (" + (j.error || r.status) + "). Try again."); return ""; }
    return j.key;
  }

  /** Client-side checks the server also makes, so the owner hears it before a round trip. */
  function precheck(f) {
    if (!f.name.en.trim()) return ["name.en", "Give the profile an English title."];
    if (!f.name.ar.trim()) return ["name.ar", "Give the profile an Arabic title."];
    if (f.url && !/^https?:\/\/[^\s/?#]+\.[^\s]+$/i.test(f.url)) return ["url", "The link must be a full address starting with https://"];
    if (f.date && !/^\d{4}-(0[1-9]|1[0-2])$/.test(f.date)) return ["date", "The month must be like 2026-08."];
    for (const k of ["name", "tagline", "desc", "body"]) {
      for (const l of ["en", "ar"]) if (/[<>"]/.test(f[k][l])) return [k + "." + l, "Use “ ” instead of \" and leave out < and >."];
    }
    return null;
  }

  const FIELD_LABEL = { name: "Title", tagline: "Tagline", desc: "Short line", body: "Description", url: "Link", date: "Month", type: "Type", cover: "Cover photo", shots: "Screenshots" };

  function showFieldError(field, text) {
    const base = String(field || "").split(".")[0];
    const lng = String(field || "").split(".")[1];
    const where = FIELD_LABEL[base] ? FIELD_LABEL[base] + (lng === "ar" ? " (Arabic)" : lng === "en" ? " (English)" : "") + ": " : "";
    emsg("Not saved. " + where + text);
    const input = editorBox.querySelector(`[data-field="${field}"]`) || editorBox.querySelector(`[data-field="${base}"]`);
    if (input) { input.setAttribute("aria-invalid", "true"); input.focus(); }
    else if (base === "cover") editorBox.querySelector("#tech-cover-pick")?.focus();
    else if (base === "shots") editorBox.querySelector("#tech-shots-add, #tech-shots [data-act]")?.focus();
  }

  async function save() {
    if (!editing || busy) return;
    if (uploading) { emsg("Wait for the upload to finish, then save."); return; }
    editorBox.querySelectorAll("[aria-invalid]").forEach((n) => n.removeAttribute("aria-invalid"));
    const f = editing.form;
    const bad = precheck(f);
    if (bad) { showFieldError(bad[0], bad[1]); return; }
    busy = true; draw();
    const saveBtn = document.getElementById("tech-save");
    if (saveBtn) saveBtn.disabled = true;
    emsg("");
    const payload = copyForm(f);
    const r = editing.id
      ? await call("PUT", "/api/admin/tech/" + encodeURIComponent(editing.id), Object.assign(payload, { rev: editing.rev }))
      : await call("POST", "/api/admin/tech", payload);
    busy = false;
    if (saveBtn) saveBtn.disabled = false;
    if (r.ok) {
      const p = r.body.profile;
      editing = { id: p.id, rev: p.rev, saved: copyForm(p), form: copyForm(p) };
      await load();
      renderEditor();
      changed();
      say("Saved “" + p.name.en + "” to the draft. It goes live when you publish.", "ok");
      document.getElementById("tech-ed-h")?.focus();
      return;
    }
    if (r.status === 409) {
      const cur = (r.body.current || []).find((x) => x.id === editing.id);
      await load();
      if (cur) {
        editing.rev = cur.rev;
        editing.saved = copyForm(cur);
        emsg("Someone else saved this profile while you were editing. Your edits are still here: press Save again to replace their version, or Cancel to see theirs.");
      } else {
        emsg("This profile was deleted elsewhere. Copy anything you need, then Close.");
      }
      dirtyMark();
      return;
    }
    if (r.status === 404) { await load(); emsg("This profile no longer exists (deleted elsewhere)."); return; }
    if (r.status === 400 && r.body.field) { showFieldError(r.body.field, r.body.error); draw(); return; }
    draw();
    emsg("Not saved: " + (r.body.error || "the server refused it (" + r.status + ")") + ".");
  }

  async function tryClose() {
    if (isDirty() && !(await confirmBox("Close without saving? Your unsaved edits are lost.", "Discard edits"))) return;
    const id = editing && editing.id;
    closeEditor();
    const c = id && cards.querySelector(`[data-id="${CSS.escape(id)}"] .tk-btn-2`);
    (c || addBtn).focus();
  }

  async function remove() {
    if (!editing || !editing.id || busy) return;
    const name = editing.saved.name.en || "this profile";
    if (!(await confirmBox("Delete “" + name + "”? It leaves the Library when you publish.", "Delete profile"))) return;
    busy = true;
    const r = await call("DELETE", "/api/admin/tech/" + encodeURIComponent(editing.id) + "?rev=" + editing.rev);
    busy = false;
    if (r.ok) {
      closeEditor();
      await load();
      changed();
      say("Deleted “" + name + "” (not published yet).", "ok");
      addBtn.focus();
      return;
    }
    await load();
    if (r.status === 409) emsg("This profile changed elsewhere. Look at the current version before deleting it.");
    else emsg(r.body.error || "The server refused it (" + r.status + ").");
  }

  window.addEventListener("beforeunload", (e) => { if (isDirty()) { e.preventDefault(); e.returnValue = ""; } });
  document.addEventListener("gallery:published", () => { if (!busy) load(); });
  document.addEventListener("admin:published", () => { if (!busy) load(); });
  load();
})();
