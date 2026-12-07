// Tech solutions profiles, end to end in a browser: the admin panel (cards, Add profile, the editor in place with
// English | Arabic, type, link, month, cover and ordered screenshots, validation, a stale save, Earlier / Later,
// Cancel with unsaved edits, Delete with confirm) and what a visitor sees on /library after Publish (the profile
// sheet with its screenshots, the type's run), then everything put back and published (the seed state again).
//   EDITOR_BASE=http://127.0.0.1:8893 node tests/tech/tech-ui.mjs      (ONLY=edge|webkit)
// Uses the server at EDITOR_BASE when one answers; otherwise starts `wrangler dev --local` on that port (inspector
// 9293 by default, INSPECTOR to change) and stops it at the end. Edge at 1440 and WebKit as a 390 touch phone.
// The panel is loaded from the dashboard's Media page when it carries the mount (section[data-mount="tech"]),
// else from tests/tech/fixture.html served by a Playwright route. Pictures are generated here, never downloaded.
// LOCAL D1/R2 only.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const BASE = new URL(process.env.EDITOR_BASE || "http://127.0.0.1:8893");
process.env.PORT = BASE.port || "80";
process.env.INSPECTOR ??= "9293";
const { startDev, stopDev, edge, webkit, ORIGIN, shot, watch, check, done } = await import("../qa/lib/harness.mjs");

const HERE = path.dirname(fileURLToPath(import.meta.url));
process.env.QA_SHOTS ??= path.join(HERE, "shots");
const FIXTURE = fs.readFileSync(path.join(HERE, "fixture.html"), "utf8");
const H = { origin: ORIGIN };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "aliph-tech-"));
const SEED_IDS = ["al-baydar", "queens-retreat", "seeko-seeko"];
const MEDIA = "https://media.aliphcreative.com/";

/* ── a minimal RGBA PNG writer ── */
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const t = Buffer.from(type), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(data.length); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([l, t, data, c]); };
function png(w, h, px) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 4 + 1); raw[o] = 0; raw.set(px(x, y), o + 1 + x * 4); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const PICS = {};
for (const [name, rgb] of [["cover", [187, 92, 57]], ["shot-a", [30, 70, 200]], ["shot-b", [20, 150, 60]], ["shot-c", [200, 30, 40]]]) {
  PICS[name] = path.join(TMP, (name === "shot-a" ? "لقطة شاشة" : name) + ".png"); // an Arabic file name: the header must be ASCII
  fs.writeFileSync(PICS[name], png(400, 250, (x, y) => (x < 40 || y < 30 ? [15, 24, 32, 255] : [...rgb, 255])));
}
const SVG = path.join(TMP, "mark.svg");
fs.writeFileSync(SVG, '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');

const NEW = {
  name: { en: "Atlas Test", ar: "أطلس تجريبي" },
  tagline: { en: "App · Field notes", ar: "تطبيق · ملاحظات ميدانية" },
  desc: { en: "A field notes app for survey teams.", ar: "تطبيق ملاحظات ميدانية لفرق المسح." },
  body: { en: "Offline first.\nSyncs when the signal is back.", ar: "يعمل دون اتصال.\nيتزامن عند عودة الإشارة." },
};

const get = async (R, p) => (await R.get(ORIGIN + p)).json();
const list = async (R) => (await get(R, "/api/admin/tech")).tech;
async function publishApi(R) {
  const c = await get(R, "/api/admin/changes");
  if (!c.changes.length) return 204;
  return (await R.post(ORIGIN + "/api/admin/publish", { headers: H, data: { token: c.token } })).status();
}
/** Back to the seed: only the three built-in profiles, as migration 0005 wrote them, in their order; published. */
async function reset(R, seed) {
  for (const p of await list(R)) if (!SEED_IDS.includes(p.id)) await R.delete(`${ORIGIN}/api/admin/tech/${p.id}?rev=${p.rev}`, { headers: H });
  for (const s of seed) {
    const cur = (await list(R)).find((p) => p.id === s.id);
    if (cur && JSON.stringify(fields(cur)) !== JSON.stringify(fields(s))) await R.put(`${ORIGIN}/api/admin/tech/${s.id}`, { headers: H, data: { ...fields(s), rev: cur.rev } });
  }
  const now = await list(R);
  if (now.map((p) => p.id).join() !== SEED_IDS.join()) {
    await R.put(`${ORIGIN}/api/admin/tech/order`, { headers: H, data: { items: SEED_IDS.map((id) => ({ id, rev: now.find((p) => p.id === id).rev })) } });
  }
  return publishApi(R);
}
const fields = (p) => ({ name: p.name, tagline: p.tagline, desc: p.desc, body: p.body, type: p.type, url: p.url, date: p.date, cover: p.cover, shots: p.shots });
const tap = (page, loc, touch) => (touch ? loc.tap() : loc.click());
const cards = (page) => page.locator("#tech-list > li");
const note = (page) => page.textContent("#tech-note");
const emsg = (page) => page.textContent("#tech-emsg");
const waitText = (page, sel, re, timeout = 10000) => page.waitForFunction(([s, r]) => new RegExp(r).test(document.querySelector(s)?.textContent || ""), [sel, re.source], { timeout });

let SEED = null;

async function run(label, launch, vp, touch) {
  const { browser, context, page } = await launch(vp);
  const w = watch(page);
  const R = context.request;
  await context.route(MEDIA + "admin/**", async (route) => {
    try { await route.fulfill({ response: await R.get(ORIGIN + "/api/admin/media/" + new URL(route.request().url()).pathname.slice(1)) }); } catch { await route.abort().catch(() => {}); }
  });
  const real = /data-mount="tech"/.test(await (await R.get(ORIGIN + "/admin/gallery/")).text());
  const PANEL = ORIGIN + (real ? "/admin/gallery/" : "/admin/gallery/tech-fixture.html");
  if (!real) await context.route(ORIGIN + "/admin/gallery/tech-fixture.html", (r) => r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: FIXTURE }));
  try {
    check(`${label} reset to the seed (${real ? "dashboard Media page" : "fixture page"})`, [200, 204].includes(await reset(R, SEED)));
    const libBefore = await (await R.get(ORIGIN + "/library")).text();

    // ---- the cards
    await page.goto(PANEL, { waitUntil: "load" });
    await page.waitForFunction(() => document.querySelectorAll("#tech-list > li").length === 3, null, { timeout: 15000 });
    await page.locator("#tech-list").scrollIntoViewIfNeeded(); // on the Media page the panel sits below the grid: lazy covers load in view
    await page.waitForFunction(() => [...document.querySelectorAll("#tech-list .tk-cov img")].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 15000 }).catch(() => {});
    const c0 = await page.evaluate(() => [...document.querySelectorAll("#tech-list > li")].map((li) => ({
      id: li.dataset.id, en: li.querySelector("h3").textContent, ar: li.querySelector(".tk-ar").textContent, arDir: li.querySelector(".tk-ar").dir,
      chip: li.querySelector(".tk-chip").textContent, link: li.querySelector("a.tk-link")?.href || "", state: li.querySelector(".tk-ft").textContent,
      count: li.querySelector(".tk-cov b").textContent, img: (() => { const i = li.querySelector(".tk-cov img"); return i ? i.complete && i.naturalWidth > 0 : false; })(),
      ratio: (() => { const r = li.querySelector(".tk-cov").getBoundingClientRect(); return r.width / r.height; })(),
    })));
    check(`${label} three seed cards in Library order`, c0.map((c) => c.id).join() === SEED_IDS.join(), c0.map((c) => c.id).join());
    check(`${label} cards: English + Arabic (rtl) title, type chip, link, "Published"`, c0.every((c, i) => c.en === SEED[i].name.en && c.ar === SEED[i].name.ar && c.arDir === "rtl" && c.chip === "Website" && c.link.startsWith("https://") && /Published/.test(c.state)), JSON.stringify(c0.map((c) => [c.chip, c.state])));
    check(`${label} cards: 16:9 cover loaded, screenshot count`, c0.every((c, i) => c.img && Math.abs(c.ratio - 16 / 9) < 0.03 && c.count === `${SEED[i].shots.length} screenshots`), JSON.stringify(c0.map((c) => [c.img, c.ratio.toFixed(2), c.count])));
    check(`${label} first card's Earlier and last card's Later are off`, (await cards(page).first().getByRole("button", { name: /^Earlier/ }).isDisabled()) && (await cards(page).last().getByRole("button", { name: /^Later/ }).isDisabled()));

    // ---- Add profile: the editor in place under the cards
    await tap(page, page.locator("#tech-add"), touch);
    await page.waitForSelector("#tech-editor:not([hidden])");
    const lay = await page.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const langs = [...document.querySelectorAll(".tk-lang")].map((n) => n.getBoundingClientRect());
      const ar = [...document.querySelectorAll('#tech-editor [lang="ar"].tk-in')];
      return {
        below: r("#tech-editor").top >= r("#tech-list").bottom, focus: document.activeElement.id, h: document.getElementById("tech-ed-h").textContent,
        side: Math.abs(langs[0].top - langs[1].top) < 2 && langs[1].left > langs[0].right, stacked: langs[1].top >= langs[0].bottom,
        ar: ar.length, arOk: ar.every((n) => n.dir === "rtl" && n.lang === "ar"), types: [...document.querySelectorAll("#tech-f-type option")].map((o) => o.value).join(),
        save: document.getElementById("tech-save").textContent, del: !!document.getElementById("tech-delete"),
        hint: document.querySelector(".tk-efoot").textContent.includes("Saved changes go live when you publish."),
      };
    });
    check(`${label} editor opens under the cards, heading "New profile" focused`, lay.below && lay.focus === "tech-ed-h" && lay.h === "New profile", JSON.stringify(lay));
    check(`${label} English | Arabic ${vp.width >= 720 ? "side by side" : "stacked"}`, vp.width >= 720 ? lay.side : lay.stacked && !lay.side);
    check(`${label} the 4 Arabic inputs are dir=rtl lang=ar`, lay.ar === 4 && lay.arOk, String(lay.ar));
    check(`${label} type select: site, app, portfolio, system, other`, lay.types === "site,app,portfolio,system,other", lay.types);
    check(`${label} footer: Create draft, no Delete for a new one, the publish hint`, lay.save === "Create draft" && !lay.del && lay.hint);

    // validation: no titles; a bad link; a straight quote
    await tap(page, page.locator("#tech-save"), touch);
    await waitText(page, "#tech-emsg", /English title/);
    check(`${label} no title: "Give the profile an English title", that input focused and marked`, await page.evaluate(() => document.activeElement.id === "tech-f-name-en" && document.activeElement.getAttribute("aria-invalid") === "true"));
    await page.fill("#tech-f-name-en", NEW.name.en);
    await page.fill("#tech-f-name-ar", NEW.name.ar);
    await page.fill("#tech-f-url", "javascript:alert(1)");
    await tap(page, page.locator("#tech-save"), touch);
    await waitText(page, "#tech-emsg", /Link/);
    check(`${label} a javascript: link is refused before saving`, /https:\/\//.test(await emsg(page)) && (await list(R)).length === 3, await emsg(page));
    await page.fill("#tech-f-url", "https://atlas.example.com/");
    check(`${label} the open-link button follows the link field`, (await page.getAttribute("#tech-f-url + a, .tk-url a", "href")) === "https://atlas.example.com/");
    for (const k of ["tagline", "desc", "body"]) for (const l of ["en", "ar"]) await page.fill(`#tech-f-${k}-${l}`, NEW[k][l]);
    await page.selectOption("#tech-f-type", "app");
    await page.locator("#tech-f-date").fill("2026-05");

    // pictures: the Upload button opens a chooser; SVG refused; a cover; three screenshots, reordered, one removed
    const [fc] = await Promise.all([page.waitForEvent("filechooser", { timeout: 6000 }), tap(page, page.locator("#tech-cover-pick"), touch)]);
    check(`${label} cover "Upload" opens a chooser for one picture`, !fc.isMultiple());
    await fc.setFiles(PICS.cover);
    await page.waitForFunction(() => { const i = document.querySelector(".tk-pv img"); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 20000 });
    check(`${label} cover uploaded and previewed; the button now says Replace, Remove shown`, /Replace/.test(await page.textContent("#tech-cover-pick")) && (await page.locator("#tech-cover-remove").count()) === 1);
    await page.locator("#tech-shots-file").setInputFiles([SVG]);
    await waitText(page, "#tech-emsg", /SVG is not accepted/);
    check(`${label} SVG screenshot refused with a clear message`, (await page.locator("#tech-shots .tk-shot").count()) === 0, await emsg(page));
    await page.locator("#tech-shots-file").setInputFiles([PICS["shot-a"], PICS["shot-b"], PICS["shot-c"]]);
    await page.waitForFunction(() => document.querySelectorAll("#tech-shots .tk-shot").length === 3, null, { timeout: 30000 });
    const keys = () => page.evaluate(() => [...document.querySelectorAll("#tech-shots .tk-shot img")].map((i) => i.getAttribute("src").replace("/api/admin/media/", "")));
    const k3 = await keys();
    check(`${label} three screenshots (one with an Arabic file name), numbered 1-3, uploaded to admin/tech/`, k3.every((k) => /^admin\/tech\/[a-z0-9-]+\.png$/.test(k)) && (await page.locator("#tech-shots .tk-sp2 b").allTextContents()).join() === "1,2,3", k3.join());
    await tap(page, page.getByRole("button", { name: "Move screenshot 3 earlier" }), touch);
    const k3b = await keys();
    check(`${label} "Move screenshot 3 earlier": order a, c, b; focus stays on the moved one`, k3b.join() === [k3[0], k3[2], k3[1]].join() && (await page.evaluate(() => document.activeElement.getAttribute("aria-label"))) === "Move screenshot 2 earlier");
    await tap(page, page.getByRole("button", { name: "Remove screenshot 1" }), touch);
    const shotsWant = [k3[2], k3[1]];
    check(`${label} "Remove screenshot 1": two left, c then b`, (await keys()).join() === shotsWant.join());
    check(`${label} footer says "Unsaved edits"`, /Unsaved edits/.test(await page.textContent(".tk-dirty")));

    // touch targets + no sideways scroll, with the editor open
    const small = await page.evaluate(() => [...document.querySelectorAll("#tech button, #tech a, #tech select, #tech input:not([type=file]), #tech textarea")]
      .filter((b) => { const r = b.getBoundingClientRect(); return r.width && (r.width < 43.5 || r.height < 43.5); })
      .map((b) => `${(b.getAttribute("aria-label") || b.textContent || b.id).trim().slice(0, 30)} ${Math.round(b.getBoundingClientRect().width)}x${Math.round(b.getBoundingClientRect().height)}`));
    check(`${label} every control is at least 44 x 44 px`, !small.length, small.join(", "));
    const ink = await page.evaluate(() => [...document.querySelectorAll("#tech .tk-btn")].filter((b) => b.offsetWidth && !b.disabled)
      .filter((b) => { const c = getComputedStyle(b); return c.color === c.backgroundColor; }).map((b) => b.textContent.trim()));
    check(`${label} every button's text is visible on its background`, !ink.length, ink.join(", "));
    check(`${label} the page does not scroll sideways`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await shot(page, `editor-new-${label}-${vp.width}`);

    // save: a new draft card
    await tap(page, page.locator("#tech-save"), touch);
    await waitText(page, "#tech-note", /Saved “Atlas Test”/);
    const L1 = await list(R);
    const made = L1.find((p) => p.name.en === NEW.name.en);
    check(`${label} saved: a 4th profile, last, with every field as typed`, L1.length === 4 && L1[3] === made && made.type === "app" && made.url === "https://atlas.example.com/" && made.date === "2026-05"
      && ["name", "tagline", "desc", "body"].every((k) => made[k].en === NEW[k].en && made[k].ar === NEW[k].ar) && made.shots.join() === shotsWant.join() && /^admin\/tech\//.test(made.cover), JSON.stringify(made));
    check(`${label} the new card: "New, not published", App chip, 2 screenshots; the editor now says Save to draft + Delete`, await page.evaluate((id) => {
      const li = document.querySelector(`#tech-list > li[data-id="${id}"]`);
      return !!li && /New, not published/.test(li.textContent) && li.querySelector(".tk-chip").textContent === "App" && li.querySelector(".tk-cov b").textContent === "2 screenshots"
        && document.getElementById("tech-save").textContent === "Save to draft" && !!document.getElementById("tech-delete") && document.getElementById("tech-ed-h").textContent === "Editing Atlas Test";
    }, made.id));
    const ch1 = await get(R, "/api/admin/changes");
    check(`${label} /api/admin/changes lists it under section "tech" (page library)`, ch1.changes.some((c) => c.section === "tech" && c.page === "library"), JSON.stringify(ch1.changes.filter((c) => c.section === "tech")));

    // a stale save: someone else saves the same profile while the editor is open
    await R.put(`${ORIGIN}/api/admin/tech/${made.id}`, { headers: H, data: { ...fields(made), tagline: { en: "Changed elsewhere", ar: made.tagline.ar }, rev: made.rev } });
    await page.fill("#tech-f-tagline-en", "App · Field notes, offline");
    await tap(page, page.locator("#tech-save"), touch);
    await waitText(page, "#tech-emsg", /Someone else saved this profile/);
    check(`${label} stale save: told someone else saved it; the edits are still in the form`, (await page.inputValue("#tech-f-tagline-en")) === "App · Field notes, offline");
    await tap(page, page.locator("#tech-save"), touch);
    await waitText(page, "#tech-note", /Saved “Atlas Test”/);
    // the note still says "Saved" from the first save: wait for the server to have the second
    let again = "";
    for (let k = 0; k < 20 && again !== "App · Field notes, offline"; k++) { again = (await list(R)).find((p) => p.id === made.id).tagline.en; if (again !== "App · Field notes, offline") await page.waitForTimeout(250); }
    check(`${label} Save again replaces their version`, again === "App · Field notes, offline", again);

    // Cancel with unsaved edits asks first
    await page.fill("#tech-f-desc-en", "Unsaved words");
    await tap(page, page.locator("#tech-cancel"), touch);
    await page.waitForSelector("#tech-confirm[open]");
    check(`${label} Cancel with unsaved edits asks before closing`, /Close without saving/.test(await page.textContent("#tech-confirm")));
    await tap(page, page.locator("#tech-confirm").getByRole("button", { name: "Cancel" }), touch);
    check(`${label} ...and "Cancel" there keeps the editor and the words`, (await page.isVisible("#tech-editor")) && (await page.inputValue("#tech-f-desc-en")) === "Unsaved words");
    await tap(page, page.locator("#tech-cancel"), touch);
    await page.waitForSelector("#tech-confirm[open]");
    await tap(page, page.locator("#tech-confirm").getByRole("button", { name: "Discard edits" }), touch);
    await page.waitForSelector("#tech-editor", { state: "hidden" });
    check(`${label} "Discard edits" closes it; nothing saved; focus back on the card's Edit`, (await list(R)).find((p) => p.id === made.id).desc.en === NEW.desc.en
      && (await page.evaluate(() => document.activeElement.getAttribute("aria-label"))) === "Edit Atlas Test");

    // edit a seed profile through its card
    await tap(page, cards(page).nth(1).getByRole("button", { name: /^Edit / }), touch);
    await page.waitForSelector("#tech-editor:not([hidden])");
    const seedVals = await page.evaluate(() => ({ en: document.getElementById("tech-f-name-en").value, cover: !!document.querySelector(".tk-pv img"), shots: document.querySelectorAll("#tech-shots .tk-shot").length, cur: document.querySelector("#tech-list > li:nth-child(2) .tk-card").hasAttribute("aria-current") }));
    check(`${label} Edit on a seed card fills the editor (title, cover, screenshots) and marks the card`, seedVals.en === SEED[1].name.en && seedVals.cover && seedVals.shots === SEED[1].shots.length && seedVals.cur, JSON.stringify(seedVals));
    await page.fill("#tech-f-tagline-en", SEED[1].tagline.en + " (edited)");
    await tap(page, page.locator("#tech-save"), touch);
    await waitText(page, "#tech-note", /Saved “Queen's Retreat”/);
    check(`${label} the seed card now says "Changed, not published"`, /Changed, not published/.test(await cards(page).nth(1).textContent()));
    await tap(page, page.locator("#tech-close"), touch);
    await page.waitForSelector("#tech-editor", { state: "hidden" });

    // Earlier: the new profile moves to place 3
    await tap(page, cards(page).nth(3).getByRole("button", { name: /^Earlier/ }), touch);
    await waitText(page, "#tech-note", /to place 3/);
    const order = (await list(R)).map((p) => p.id);
    check(`${label} Earlier on the last card: it is 3rd now`, order[2] === made.id && order.length === 4, order.join());
    await shot(page, `cards-${label}-${vp.width}`);

    // ---- publish (API, like the bar) and the panel reloads on "gallery:published"
    check(`${label} publish`, (await publishApi(R)) === 200);
    await page.evaluate(() => document.dispatchEvent(new Event("gallery:published")));
    await page.waitForFunction(() => [...document.querySelectorAll("#tech-list .tk-ft")].every((f) => /Published/.test(f.textContent)), null, { timeout: 10000 });
    check(`${label} after publish every card says "Published"`, true);

    // ---- the visitor: the sheet for the new profile, its screenshots from R2, the Apps run
    const pub = await context.newPage();
    const pw = watch(pub);
    await pub.addInitScript(() => localStorage.setItem("aliph-lang", "en"));
    let html = "";
    for (let k = 0; k < 10; k++) { html = await (await R.get(ORIGIN + "/library")).text(); if (html.includes("Atlas Test")) break; await new Promise((r) => setTimeout(r, 800)); }
    check(`${label} /library (Worker HTML) carries the new profile`, html.includes("Atlas Test") && html.includes("أطلس تجريبي"));
    await pub.goto(ORIGIN + "/library?project=2", { waitUntil: "load" });
    await pub.waitForFunction(() => { const s = document.getElementById("sheet"); return s && !s.hidden && document.getElementById("sheetTitle").textContent; }, null, { timeout: 15000 });
    const sh = await pub.evaluate(() => ({
      title: document.getElementById("sheetTitle").textContent, tag: document.getElementById("sheetTagline").textContent, body: document.getElementById("sheetBody").textContent,
      thumbs: [...document.querySelectorAll("#sheet [data-shot] img")].map((i) => i.getAttribute("src")),
      cover: document.getElementById("sheetCover").getAttribute("src"), lang: document.documentElement.lang,
    }));
    const T = (o) => o[sh.lang === "ar" ? "ar" : "en"];
    check(`${label} public sheet: title, tagline, body of the new profile (${sh.lang})`, sh.title === T(NEW.name) && sh.tag === (sh.lang === "ar" ? NEW.tagline.ar : "App · Field notes, offline") && sh.body === T(NEW.body), JSON.stringify(sh));
    check(`${label} public sheet: cover + the 2 screenshots, in order, from ${MEDIA}`, sh.cover === MEDIA + made.cover && sh.thumbs.join() === shotsWant.map((k) => MEDIA + k).join(), sh.thumbs.join());
    const run = await pub.evaluate(() => [...document.querySelectorAll('.acc-panel[data-cat="tech"] .tile[data-project]')].map((t) => t.textContent.trim().split(/\s{2,}|\n/)[0]));
    check(`${label} the tech panel shows four profiles`, run.length === 4, run.join(" | "));
    check(`${label} public pages: no console errors`, !pw.errors.length, pw.errors.join(" | "));
    await shot(pub, `public-sheet-${label}-${vp.width}`);
    await pub.close();

    // ---- Delete profile (with confirm) from the editor
    await tap(page, page.locator(`#tech-list > li[data-id="${made.id}"]`).getByRole("button", { name: /^Edit / }), touch);
    await page.waitForSelector("#tech-delete");
    await tap(page, page.locator("#tech-delete"), touch);
    await page.waitForSelector("#tech-confirm[open]");
    check(`${label} Delete asks first ("It leaves the Library when you publish")`, /Delete “Atlas Test”\?.*publish/.test(await page.textContent("#tech-confirm")));
    await tap(page, page.locator("#tech-confirm").getByRole("button", { name: "Delete profile" }), touch);
    await waitText(page, "#tech-note", /Deleted “Atlas Test”/);
    check(`${label} deleted: three cards, the editor closed`, (await cards(page).count()) === 3 && !(await page.isVisible("#tech-editor")));

    // ---- put the seed back, publish: /library is as it was
    check(`${label} back to the seed and published`, [200, 204].includes(await reset(R, SEED)));
    const libAfter = await (await R.get(ORIGIN + "/library")).text();
    const strip = (s) => s.replace(/<script[^>]*id="aliph-content"[\s\S]*?<\/script>/, "").replace(/\s+/g, " ");
    const sa = strip(libAfter), sb = strip(libBefore);
    let at = 0; while (at < sa.length && sa[at] === sb[at]) at++;
    check(`${label} /library matches the start again`, sa === sb && !libAfter.includes("Atlas Test"), sa === sb ? "" : `differs at ${at}: before «${sb.slice(at - 80, at + 120)}» after «${sa.slice(at - 80, at + 120)}»`);
    const errs = w.errors.filter((e) => !/status of 409/.test(e)); // the stale save above is a 409 on purpose
    check(`${label} admin page: no console errors (the deliberate 409 aside)`, !errs.length, errs.join(" | "));
  } catch (e) {
    check(`${label} run finished without an exception`, false, e.stack || String(e));
    await shot(page, `error-${label}`).catch(() => {});
    await reset(R, SEED).catch(() => {});
  } finally {
    await browser.close();
  }
}

let dev = null;
try { await fetch(ORIGIN + "/", { redirect: "manual" }); } catch { dev = await startDev(); }
try {
  // the seed as migration 0005 wrote it: the three built-in profiles, unchanged since (a fresh local DB)
  const start = (await (await fetch(ORIGIN + "/api/admin/tech")).json()).tech.filter((p) => SEED_IDS.includes(p.id));
  if (start.length !== 3 || start.some((p) => p.changed)) throw new Error("the three seed profiles are not in the local store unchanged: use a fresh local DB");
  SEED = start.map((p) => ({ id: p.id, ...fields(p) }));
  const only = process.env.ONLY;
  if (!only || only === "edge") await run("edge", edge, { width: 1440, height: 900 }, false);
  if (!only || only === "webkit") await run("webkit", webkit, { width: 390, height: 844 }, true);
} finally {
  stopDev(dev);
  fs.rmSync(TMP, { recursive: true, force: true });
}
done();
