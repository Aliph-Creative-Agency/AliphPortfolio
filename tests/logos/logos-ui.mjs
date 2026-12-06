// Client logos, end to end in a browser: the admin panel (upload three generated PNG logos, SVG refused, reorder,
// remove, publish) and the strip on /library (above the sections, Arabic + English, 390 + 1440, published order,
// own colours, no sideways scroll, the loop runs / pauses on hover / stands still with reduced motion, no layout
// jump), then restore an older revision (strip back to that state) and no published logos (no strip markup).
//   PORT=8891 INSPECTOR=9291 node tests/logos/logos-ui.mjs        (starts its own local wrangler dev; ONLY=edge|webkit)
// Edge at 1440 and WebKit as a 390 touch phone (tap()). The logos are generated here (a tiny PNG encoder), never
// downloaded. LOCAL D1/R2 only; every logo it makes is removed again and the store is published back.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { startDev, stopDev, edge, webkit, ORIGIN, shot, watch, check, done } from "../qa/lib/harness.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
process.env.QA_SHOTS ??= path.join(HERE, "shots");
const H = { origin: ORIGIN };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "aliph-logos-"));

/* ── a minimal RGBA PNG writer ── */
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const t = Buffer.from(type), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(data.length); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([l, t, data, c]); };
function png(w, h, px) { // px(x, y) -> [r, g, b, a]
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 4 + 1); raw[o] = 0; raw.set(px(x, y), o + 1 + x * 4); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
// three wordmark-shaped logos of different ratios: opaque red 10:1, TRANSPARENT green-on-nothing 8:1, opaque blue 6:1
const LOGOS = [
  { name: "alpha.png", w: 1000, h: 100, rgb: [200, 30, 40], px: () => [200, 30, 40, 255] },
  // an Arabic file name: the panel sends it URI-encoded (a browser refuses a non-ASCII header value) and the Worker decodes it
  { name: "شعار-بيتا.png", w: 800, h: 100, rgb: [20, 150, 60], px: (x, y) => (x > 60 && x < 740 && y > 20 && y < 80 ? [20, 150, 60, 255] : [0, 0, 0, 0]) },
  { name: "gamma.png", w: 600, h: 100, rgb: [30, 70, 200], px: () => [30, 70, 200, 255] },
];
for (const l of LOGOS) { l.file = path.join(TMP, l.name); fs.writeFileSync(l.file, png(l.w, l.h, l.px)); }
// shapes for the trim + optical-size test: a tight circle (square, transparent corners), a tight two-colour 4:1
// wordmark, a small mark on a big transparent canvas, a small mark inside a solid dark box
const SH = {};
{
  const mark = (x, y, W, H) => x >= (W - 200) / 2 && x < (W + 200) / 2 && y >= (H - 100) / 2 && y < (H + 100) / 2;
  const defs = {
    square: [400, 400, (x, y) => ((x - 200) ** 2 + (y - 200) ** 2 < 200 ** 2 ? [220, 40, 40, 255] : [0, 0, 0, 0])],
    word: [800, 200, (x) => (x < 400 ? [200, 30, 40, 255] : [30, 70, 200, 255])],
    pad: [1000, 600, (x, y) => (mark(x, y, 1000, 600) ? [20, 150, 60, 255] : [0, 0, 0, 0])],
    box: [600, 600, (x, y) => (mark(x, y, 600, 600) ? [250, 250, 250, 255] : [20, 20, 30, 255])],
  };
  for (const [n, [w, h, f]] of Object.entries(defs)) { SH[n] = path.join(TMP, `shape-${n}.png`); fs.writeFileSync(SH[n], png(w, h, f)); }
}
const SIZES = {};
const SVG = path.join(TMP, "mark.svg");
fs.writeFileSync(SVG, '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="40"><rect width="100" height="40" fill="red"/></svg>');
const BIG = path.join(TMP, "huge.png");
fs.writeFileSync(BIG, Buffer.concat([png(10, 10, () => [0, 0, 0, 255]), Buffer.alloc(5.5 * 1024 * 1024)]));

const ratioOf = (r) => Math.round((r.w / r.h) * 100) / 100;
const get = async (R, p) => (await R.get(ORIGIN + p)).json();
const publishApi = async (R) => { const c = await get(R, "/api/admin/changes"); if (!c.changes.length) return 204; return (await R.post(ORIGIN + "/api/admin/publish", { headers: H, data: { token: c.token } })).status(); };
const adminLogos = async (R) => (await get(R, "/api/admin/logos")).logos;
async function wipe(R) { // remove every logo, publish
  for (const l of await adminLogos(R)) await R.delete(`${ORIGIN}/api/admin/logos/${l.id}?rev=${l.rev}`, { headers: H });
  return publishApi(R);
}
const stage = (page, files) => page.locator("#logos-file").setInputFiles(files);
const tap = (page, loc, touch) => (touch ? loc.tap() : loc.click());
const tiles = (page) => page.locator("#logos-list .adm-logo");

/** The strip as the visitor sees it. */
const probe = () => {
  const sec = document.querySelector(".lib-logos");
  if (!sec) return null;
  const set = sec.querySelector(".ll-set:not([aria-hidden])");
  const track = sec.querySelector(".ll-track");
  const view = sec.querySelector(".ll-scroll");
  const imgs = [...set.querySelectorAll("img")];
  const main = document.querySelector("main");
  const cs = getComputedStyle(imgs[0]);
  const m = new DOMMatrix(getComputedStyle(track).transform);
  return {
    label: sec.getAttribute("aria-label"), tag: sec.tagName,
    before: !!(sec.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING) && !!(sec.compareDocumentPosition(document.querySelector(".acc-panel")) & Node.DOCUMENT_POSITION_FOLLOWING),
    keys: imgs.map((i) => new URL(i.src).pathname.slice(1)), alts: imgs.map((i) => i.getAttribute("alt")),
    h: imgs.map((i) => Math.round(i.getBoundingClientRect().height * 10) / 10), w: imgs.map((i) => Math.round(i.getBoundingClientRect().width * 10) / 10),
    lw: imgs.map((i) => parseFloat(i.style.getPropertyValue("--lw"))), lh: imgs.map((i) => parseFloat(i.style.getPropertyValue("--lh"))),
    attrWH: imgs.map((i) => [+i.getAttribute("width"), +i.getAttribute("height")]),
    ratio: imgs.map((i) => { const r = i.getBoundingClientRect(); return r.width / r.height; }),
    gapL: Math.round((set.getBoundingClientRect().left - view.getBoundingClientRect().left) * 10) / 10, gapR: Math.round((view.getBoundingClientRect().right - set.getBoundingClientRect().right) * 10) / 10,
    attrs: imgs.map((i) => `${i.getAttribute("width")}x${i.getAttribute("height")}|${i.loading}|${i.decoding}`),
    filter: cs.filter, opacity: cs.opacity,
    copies: sec.querySelectorAll(".ll-set[aria-hidden='true']").length, copyAlts: [...sec.querySelectorAll(".ll-set[aria-hidden='true'] img")].every((i) => i.getAttribute("alt") === ""),
    anim: getComputedStyle(track).animationName, play: getComputedStyle(track).animationPlayState, run: sec.classList.contains("ll-run"),
    x: m.m41, setW: Math.round(set.getBoundingClientRect().width), viewW: view.clientWidth, viewScroll: view.scrollWidth, overflowX: getComputedStyle(view).overflowX,
    dir: document.documentElement.dir, sw: document.documentElement.scrollWidth, iw: innerWidth,
    stripTop: Math.round(sec.getBoundingClientRect().top), stripH: Math.round(sec.getBoundingClientRect().height),
  };
};

async function publicChecks({ label, context, page, R, expect, widths, touch }) {
  const tag0 = `${label}`;
  for (const lang of ["ar", "en"]) {
    for (const width of widths) {
      const tag = `${tag0} ${lang} ${width}`;
      await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
      await page.goto(ORIGIN + "/library", { waitUntil: "load" });
      if (await page.evaluate((l) => localStorage.getItem("aliph-lang") !== l && (localStorage.setItem("aliph-lang", l), true), lang)) await page.reload({ waitUntil: "load" });
      await page.waitForSelector(".lib-logos img", { state: "attached", timeout: 15000 });
      await page.waitForFunction(() => document.querySelector(".lib-logos")?.getAttribute("aria-label") === (localStorage.getItem("aliph-lang") === "en" ? "Clients" : "عملاؤنا"), null, { timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(1500);
      const p = await page.evaluate(probe);
      check(`${tag} strip exists, a <section>, above the category sections`, !!p && p.tag === "SECTION" && p.before);
      if (!p) continue;
      check(`${tag} label "${lang === "ar" ? "عملاؤنا" : "Clients"}" (page language)`, p.label === (lang === "ar" ? "عملاؤنا" : "Clients"), p.label);
      check(`${tag} the published logos in the published order`, JSON.stringify(p.keys) === JSON.stringify(expect.keys), JSON.stringify(p.keys));
      check(`${tag} imgs: alt="" lazy async width/height attributes`, p.alts.every((a) => a === "") && p.attrs.every((a) => /^\d+x\d+\|lazy\|async$/.test(a)) && p.attrWH.every(([w, h], i) => w === Math.round(p.lw[i]) && h === Math.round(p.lh[i])), JSON.stringify(p.attrs));
      const k = width >= 1024 ? 1 : 0.6;
      check(`${tag} optical sizes: rendered = Worker size x ${k} (${p.h.join(", ")} high)`, p.h.every((h, i) => Math.abs(h - p.lh[i] * k) <= 0.6 && Math.abs(p.w[i] - p.lw[i] * k) <= 0.6 && p.lh[i] <= 80.1 && p.lw[i] <= 220.1));
      check(`${tag} widths follow each picture's ratio (${p.ratio.map((r) => r.toFixed(2)).join(", ")})`, p.ratio.every((r, i) => Math.abs(r / expect.ratios[i] - 1) < 0.03));
      check(`${tag} own colours: no filter, full opacity`, p.filter === "none" && p.opacity === "1", `${p.filter} ${p.opacity}`);
      check(`${tag} page does not scroll sideways (${p.sw} <= ${p.iw})`, p.sw <= p.iw);
      check(`${tag} direction follows the page (dir=${p.dir})`, p.dir === (lang === "ar" ? "rtl" : "ltr"));
      const overflows = p.setW > p.viewW + 1;
      check(`${tag} ${overflows ? "overflows: one aria-hidden copy, animation runs" : "fits: no copy, no animation"}`, overflows ? p.copies === 1 && p.copyAlts && p.run && p.anim !== "none" : p.copies === 0 && !p.run && p.anim === "none", JSON.stringify({ setW: p.setW, viewW: p.viewW, copies: p.copies, anim: p.anim }));
      if (!overflows) check(`${tag} fits: centred (space ${p.gapL} / ${p.gapR})`, Math.abs(p.gapL - p.gapR) <= 2 && p.gapL > 4);
      if (overflows) {
        const a = (await page.evaluate(probe)).x; await page.waitForTimeout(500); const b = (await page.evaluate(probe)).x;
        const dx = b - a;
        check(`${tag} the loop moves ${lang === "ar" ? "right (RTL)" : "left (LTR)"} at about 40 px/s (${Math.round(dx)} px in 0.5 s, ${p.play})`, lang === "ar" ? dx > 5 : dx < -5);
        await page.hover(".lib-logos");
        await page.waitForTimeout(250);
        const c = (await page.evaluate(probe)); await page.waitForTimeout(500); const d = (await page.evaluate(probe)).x;
        check(`${tag} pauses on hover (play-state ${c.play}, moved ${Math.abs(d - c.x).toFixed(2)} px)`, c.play === "paused" && Math.abs(d - c.x) < 0.5);
        const c2 = await page.evaluate(() => getComputedStyle(document.querySelector(".lib-logos img")).filter + getComputedStyle(document.querySelector(".lib-logos img")).opacity);
        check(`${tag} hover changes nothing about the logos`, c2 === "none1");
        await page.mouse.move(2, 2);
        if (width === 390 || width === 1440) await shot(page, `strip-${label}-${lang}-${width}`);
      } else if (lang === "ar" || width === 1440) await shot(page, `strip-${label}-${lang}-${width}-fit`);
    }
  }
}

async function run(label, launch, vp, touch) {
  const { browser, context, page } = await launch(vp);
  const w = watch(page);
  const R = context.request;
  const pub = await context.newPage();
  const pw = watch(pub);
  await context.route("https://media.aliphcreative.com/admin/**", async (route) => {
    try { await route.fulfill({ response: await R.get(ORIGIN + "/api/admin/media/" + new URL(route.request().url()).pathname.slice(1)) }); } catch { await route.abort().catch(() => {}); }
  });
  try {
    await page.goto(ORIGIN + "/admin/", { waitUntil: "load" });
    await wipe(R);

    // ---- nothing published: no strip markup, no request for a logo
    const reqs = [];
    pub.on("request", (r) => { if (/admin\/logos/.test(r.url())) reqs.push(r.url()); });
    const html0 = await (await R.get(ORIGIN + "/library")).text();
    check(`${label} none published: /library has no strip markup`, !/lib-logos|ll-track|ll-set/.test(html0));
    await pub.goto(ORIGIN + "/library", { waitUntil: "load" }); await pub.waitForTimeout(1200);
    check(`${label} none published: no .lib-logos node, no logo request`, (await pub.locator(".lib-logos").count()) === 0 && reqs.length === 0);

    // ---- the panel: empty state, then upload
    await page.goto(ORIGIN + "/admin/gallery/", { waitUntil: "load" });
    await page.waitForSelector("#logos", { timeout: 15000 });
    await page.waitForFunction(() => !document.getElementById("logos-empty").hidden, null, { timeout: 10000 });
    const lim = await page.textContent("#logos-limits");
    check(`${label} panel: states the formats ("PNG ... not SVG")`, /PNG/.test(lim) && /WebP/.test(lim) && /JPEG/.test(lim) && /AVIF/.test(lim) && /5 MB/.test(lim) && /not SVG/.test(lim), lim);
    check(`${label} panel: no name field, only picture tiles`, (await page.locator("#logos input[type=text], #logos input:not([type=file])").count()) === 0);
    // "Add logos" opens the file chooser
    const [fc] = await Promise.all([page.waitForEvent("filechooser", { timeout: 6000 }), tap(page, page.locator("#logos-add"), touch)]);
    check(`${label} "Add logos" opens a chooser that takes several files`, fc.isMultiple());
    await fc.setFiles([LOGOS[0].file, LOGOS[1].file]);
    await page.waitForFunction(() => document.querySelectorAll("#logos-list .adm-logo").length === 2, null, { timeout: 20000 });
    await stage(page, [LOGOS[2].file]);
    await page.waitForFunction(() => document.querySelectorAll("#logos-list .adm-logo").length === 3, null, { timeout: 20000 });
    {
      const k = (await adminLogos(R))[1]?.key || "";
      check(`${label} Arabic file name uploads: decoded by the Worker, slug falls back to "file" (${k})`, /^admin\/logos\/[a-z0-9]+-file\.png$/.test(k));
    }
    check(`${label} three logos added, in the order chosen`, JSON.stringify((await adminLogos(R)).map(ratioOf)) === JSON.stringify([10, 10.84, 6]), JSON.stringify((await adminLogos(R)).map(ratioOf)));
    check(`${label} each tile is a draft (marker) and the bar counts 3`, (await page.locator('.adm-logo[data-changed="1"] .adm-dot').count()) === 3);
    await page.waitForFunction(() => /Draft changes: 3/.test(document.getElementById("pub-state").textContent), null, { timeout: 8000 });
    check(`${label} tiles show the logo on a checkered background at a fixed height`, await page.evaluate(() => [...document.querySelectorAll(".adm-logo-pic")].every((p) => p.getBoundingClientRect().height === document.querySelector(".adm-logo-pic").getBoundingClientRect().height && getComputedStyle(p).backgroundImage.includes("conic-gradient"))));
    // SVG and a too-big file
    await stage(page, [SVG]);
    await page.waitForFunction(() => /SVG logos are not accepted/.test(document.getElementById("logos-note").textContent), null, { timeout: 8000 });
    check(`${label} SVG refused: "SVG logos are not accepted: export the logo as PNG", nothing added`, (await tiles(page).count()) === 3 && /export the logo as PNG/.test(await page.textContent("#logos-note")), await page.textContent("#logos-note"));
    await stage(page, [BIG]);
    await page.waitForFunction(() => /over 5 MB/.test(document.getElementById("logos-note").textContent), null, { timeout: 8000 });
    check(`${label} a file over 5 MB is refused with a clear message`, (await tiles(page).count()) === 3, await page.textContent("#logos-note"));
    // touch targets
    const small = await page.evaluate(() => [...document.querySelectorAll("#logos button, #logos-zone")].filter((b, _i, _a, touch = !!document.querySelector("body") && matchMedia("(pointer: coarse), (max-width: 520px)").matches) => { const r = b.getBoundingClientRect(); return r.width && touch && (r.width < 43.5 || r.height < 43.5); }).map((b) => `${b.textContent.trim()} ${Math.round(b.getBoundingClientRect().width)}x${Math.round(b.getBoundingClientRect().height)}`));
    check(`${label} panel: every control is at least 44 x 44 px`, !small.length, small.join(", "));
    check(`${label} panel does not scroll sideways`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await shot(page, `panel-${label}-${vp.width}`);
    // reorder: Earlier on the 3rd twice -> [gamma, alpha, beta]
    await tap(page, tiles(page).nth(2).locator("button", { hasText: "Earlier" }), touch);
    await page.waitForFunction(() => /Moved to place 2/.test(document.getElementById("logos-note").textContent), null, { timeout: 8000 });
    await tap(page, tiles(page).nth(1).locator("button", { hasText: "Earlier" }), touch);
    await page.waitForFunction(() => /Moved to place 1/.test(document.getElementById("logos-note").textContent), null, { timeout: 8000 });
    const order = (await adminLogos(R)).map(ratioOf);
    check(`${label} Earlier twice: order is [6, 10, 10.84] (${order})`, JSON.stringify(order) === JSON.stringify([6, 10, 10.84]));
    check(`${label} first tile's Earlier and last tile's Later are off`, (await tiles(page).first().locator("button", { hasText: "Earlier" }).isDisabled()) && (await tiles(page).last().locator("button", { hasText: "Later" }).isDisabled()));
    await tap(page, tiles(page).first().locator("button", { hasText: "Later" }), touch);
    await page.waitForFunction(() => /Moved to place 2/.test(document.getElementById("logos-note").textContent), null, { timeout: 8000 });
    await tap(page, tiles(page).nth(1).locator("button", { hasText: "Earlier" }), touch);
    await page.waitForFunction(() => /Moved to place 1/.test(document.getElementById("logos-note").textContent), null, { timeout: 8000 });
    check(`${label} Later then Earlier: back to [6, 10, 10.84]`, JSON.stringify((await adminLogos(R)).map(ratioOf)) === JSON.stringify([6, 10, 10.84]));

    // ---- publish through the gallery bar
    await tap(page, page.locator("#pub-btn"), touch);
    await page.waitForSelector("#pub-dlg[open]", { timeout: 6000 });
    check(`${label} Publish dialog counts the logo changes`, /Publish 3 changes/.test(await page.textContent("#pub-text")), await page.textContent("#pub-text"));
    await tap(page, page.locator("#pub-yes"), touch);
    await page.waitForFunction(() => document.querySelectorAll("#logos-list .adm-logo[data-changed='1']").length === 0 && document.querySelectorAll("#logos-list .adm-logo").length === 3, null, { timeout: 15000 });
    const L1 = await adminLogos(R);
    check(`${label} published: tiles lose the draft marker`, L1.length === 3 && L1.every((l) => !l.changed && l.published));
    const keys1 = L1.map((l) => l.key), dims1 = L1.map((l) => `${l.w}x${l.h}`), ratios1 = L1.map(ratioOf);
    const rev1 = (await get(R, "/api/admin/revisions?limit=5"))[0].id;
    const exp1 = { keys: keys1, dims: dims1, ratios: ratios1 };

    // ---- the strip on /library (cache: poll until the new revision is served)
    for (let k = 0; k < 10; k++) { if ((await (await R.get(ORIGIN + "/library")).text()).includes("lib-logos")) break; await sleep(800); }
    const iw = [390, 1440];
    await publicChecks({ label, context, page: pub, R, expect: exp1, widths: iw, touch });

    // layout jump: the strip's height is the same from first layout to the end (reserved by CSS and the Worker's markup)
    {
      const cl = await context.newPage();
      await cl.addInitScript(() => {
        localStorage.setItem("aliph-lang", "ar"); // the served language: an English visitor's text swap is not the strip's doing
        window.__ls = [];
        new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__ls.push({ v: e.value, s: (e.sources || []).map((s) => ({ n: (s.node && (s.node.className || s.node.tagName)) + "", dh: Math.round(s.currentRect.height - s.previousRect.height) })) }); }).observe({ type: "layout-shift", buffered: true });
        document.addEventListener("DOMContentLoaded", () => { const s = document.querySelector(".lib-logos"); window.__h0 = s && s.getBoundingClientRect().height; });
      });
      for (const width of iw) {
        await cl.setViewportSize({ width, height: 900 });
        await cl.goto(ORIGIN + "/library", { waitUntil: "load" }); await cl.waitForTimeout(3500);
        const m = await cl.evaluate(() => ({ ls: window.__ls, h0: window.__h0, h1: document.querySelector(".lib-logos").getBoundingClientRect().height }));
        const own = m.ls.filter((e) => e.s.some((x) => /lib-logos/.test(x.n) && x.dh !== 0));
        check(`${label} /library ${width}: the strip keeps its height from first layout (${m.h0} -> ${m.h1}) and no shift resizes it (CLS total ${m.ls.reduce((a, e) => a + e.v, 0).toFixed(4)})`, m.h0 === m.h1 && own.length === 0, JSON.stringify(own.slice(0, 2)));
      }
      await cl.close();
    }

    // reduced motion: no copy, no animation, the row scrolls
    {
      const rm = await context.browser().newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce", hasTouch: !!touch, isMobile: !!touch });
      await rm.route("https://media.aliphcreative.com/admin/**", async (route) => { try { await route.fulfill({ response: await R.get(ORIGIN + "/api/admin/media/" + new URL(route.request().url()).pathname.slice(1)) }); } catch { await route.abort().catch(() => {}); } });
      const rp = await rm.newPage();
      await rp.goto(ORIGIN + "/library", { waitUntil: "load" }); await rp.waitForSelector(".lib-logos img", { state: "attached" }); await rp.waitForTimeout(1500);
      const q = await rp.evaluate(probe);
      const x0 = q.x; await rp.waitForTimeout(500); const x1 = (await rp.evaluate(probe)).x;
      check(`${label} reduced motion: no copy, no animation, row is scrollable (${q.viewScroll} > ${q.viewW}, ${q.overflowX})`, q.copies === 0 && q.anim === "none" && x0 === x1 && q.viewScroll > q.viewW && q.overflowX === "auto" && q.sw <= q.iw);
      await rm.close();
    }

    // ---- remove one (confirm), publish: 2 logos; at 1440 they fit
    await page.goto(ORIGIN + "/admin/gallery/", { waitUntil: "load" });
    await page.waitForFunction(() => document.querySelectorAll("#logos-list .adm-logo").length === 3, null, { timeout: 10000 });
    await tap(page, tiles(page).nth(2).locator("button", { hasText: "Remove" }), touch);
    await page.waitForSelector("#confirm[open]", { timeout: 4000 });
    await tap(page, page.locator("#confirm-no"), touch);
    check(`${label} Remove asks first; Cancel keeps it`, (await tiles(page).count()) === 3 && (await adminLogos(R)).length === 3);
    await tap(page, tiles(page).nth(2).locator("button", { hasText: "Remove" }), touch);
    await page.waitForSelector("#confirm[open]", { timeout: 4000 });
    await tap(page, page.locator("#confirm-yes"), touch);
    await page.waitForFunction(() => document.querySelectorAll("#logos-list .adm-logo").length === 2, null, { timeout: 10000 });
    check(`${label} removed: 2 left, order kept [6, 10]`, JSON.stringify((await adminLogos(R)).map(ratioOf)) === JSON.stringify([6, 10]));
    check(`${label} the removal counts as a draft change (bar: ${await page.textContent("#pub-state")})`, await page.waitForFunction(() => /Draft changes: 1/.test(document.getElementById("pub-state").textContent), null, { timeout: 8000 }).then(() => true, () => false));
    check(`${label} publish removal`, (await publishApi(R)) === 200);
    const L2 = await adminLogos(R);
    const exp2 = { keys: L2.map((l) => l.key), dims: L2.map((l) => `${l.w}x${l.h}`), ratios: L2.map(ratioOf) };
    for (let k = 0; k < 10; k++) { if (((await (await R.get(ORIGIN + "/library")).text()).match(/<img src="[^"]*admin\/logos/g) || []).length === 2) break; await sleep(800); }
    await publicChecks({ label: label + " (2 logos)", context, page: pub, R, expect: exp2, widths: [1440], touch });

    // ---- restore the older revision: strip back to 3 logos, in order
    const rs = await R.post(`${ORIGIN}/api/admin/revisions/${rev1}/restore`, { headers: H });
    check(`${label} restore revision ${rev1} into the draft (${rs.status()})`, rs.status() === 200);
    check(`${label} publish the restore`, (await publishApi(R)) === 200);
    for (let k = 0; k < 10; k++) { if (((await (await R.get(ORIGIN + "/library")).text()).match(/<img src="[^"]*admin\/logos/g) || []).length === 3) break; await sleep(800); }
    const L3 = await adminLogos(R);
    check(`${label} restored: the same 3 pictures in the same order`, JSON.stringify(L3.map((l) => l.key)) === JSON.stringify(keys1), JSON.stringify(L3.map((l) => l.key)));
    await publicChecks({ label: label + " (restored)", context, page: pub, R, expect: exp1, widths: [390], touch });

    // ---- trim + optical sizes + centred / loop, with generated shapes
    {
      const upd = async () => { await page.goto(ORIGIN + "/admin/gallery/", { waitUntil: "load" }); await page.waitForSelector("#logos-zone", { timeout: 15000 }); };
      check(`${label} wipe before the shapes test`, [200, 204].includes(await wipe(R)));
      await upd();
      const tips = await page.textContent("#logos-tips");
      check(`${label} panel: tips say transparent PNG, cropped close, 400 px, trims automatically`, /transparent PNG/.test(tips) && /cropped close/.test(tips) && /400 px/.test(tips) && /trims empty borders automatically/.test(tips), tips);
      await stage(page, [SH.square, SH.word, SH.pad]);
      await page.waitForFunction(() => document.querySelectorAll("#logos-list .adm-logo").length === 3, null, { timeout: 25000 });
      const T = await adminLogos(R);
      check(`${label} trim: tight square and tight wordmark keep their size (${T[0].w}x${T[0].h}, ${T[1].w}x${T[1].h})`, T[0].w === 400 && T[0].h === 400 && T[1].w === 800 && T[1].h === 200);
      check(`${label} trim: padded transparent logo shrinks 1000x600 -> ${T[2].w}x${T[2].h} (mark 200x100 + 4% padding = 208x108)`, T[2].w === 208 && T[2].h === 108);
      await stage(page, [SH.box]);
      await page.waitForFunction(() => document.querySelectorAll("#logos-list .adm-logo").length === 4, null, { timeout: 25000 });
      const T4 = await adminLogos(R);
      check(`${label} trim: logo inside a solid dark box 600x600 shrinks to ${T4[3].w}x${T4[3].h} (208x108)`, T4[3].w === 208 && T4[3].h === 108);
      if (vp.width < 1024) for (const l of T4.slice(2)) await R.delete(`${ORIGIN}/api/admin/logos/${l.id}?rev=${l.rev}`, { headers: H }); // a phone row holds two before it overflows
      check(`${label} publish the shapes`, (await publishApi(R)) === 200);
      for (let k = 0; k < 10; k++) { if (((await (await R.get(ORIGIN + "/library")).text()).match(/<img src="[^"]*admin\/logos/g) || []).length === (vp.width < 1024 ? 2 : 4)) break; await sleep(800); }
      const desk = vp.width >= 1024;
      await pub.setViewportSize({ width: vp.width, height: vp.height });
      await pub.goto(ORIGIN + "/library", { waitUntil: "load" });
      await pub.evaluate((l) => localStorage.setItem("aliph-lang", l), desk ? "en" : "ar");
      await pub.reload({ waitUntil: "load" }); await pub.waitForSelector(".lib-logos img", { state: "attached" }); await pub.waitForTimeout(1500);
      const q = await pub.evaluate(probe);
      const k = desk ? 1 : 0.6;
      const sq = q.h[0] / k, wd = q.h[1] / k, wmax = Math.max(...q.w) / k;
      SIZES[label] = { square: q.h[0], word4: q.h[1], word4w: q.w[1], maxW: Math.max(...q.w), band: q.stripH };
      check(`${label} sizes: square ~80 (${q.h[0]} px), 4:1 ~44 (${q.h[1]} px, ${q.w[1]} wide) at x${k}`, Math.abs(sq - 80) <= 1 && Math.abs(wd - 44) <= 1 && wmax <= 220.5);
      check(`${label} few logos: fit, centred (${q.gapL}/${q.gapR}), no copy, no animation`, q.copies === 0 && !q.run && q.anim === "none" && Math.abs(q.gapL - q.gapR) <= 2 && q.gapL > 4);
      await shot(pub, `strip2-${label}-${desk ? "en" : "ar"}-${vp.width}-few`);
      await stage(page, Array(7).fill(SH.word));
      await page.waitForFunction((n) => document.querySelectorAll("#logos-list .adm-logo").length === n, vp.width < 1024 ? 9 : 11, { timeout: 60000 });
      check(`${label} publish many`, (await publishApi(R)) === 200);
      for (let k2 = 0; k2 < 10; k2++) { if (((await (await R.get(ORIGIN + "/library")).text()).match(/<img src="[^"]*admin\/logos/g) || []).length === (vp.width < 1024 ? 9 : 11)) break; await sleep(800); }
      await pub.evaluate((l) => localStorage.setItem("aliph-lang", l), desk ? "ar" : "en");
      await pub.reload({ waitUntil: "load" }); await pub.waitForSelector(".lib-logos img", { state: "attached" }); await pub.waitForTimeout(1500);
      const m = await pub.evaluate(probe);
      const x0 = m.x; await pub.waitForTimeout(500); const x1 = (await pub.evaluate(probe)).x;
      check(`${label} many logos: overflow -> one aria-hidden copy, loop runs (${m.setW} > ${m.viewW}, moved ${Math.round(x1 - x0)} px), no sideways scroll`, m.setW > m.viewW && m.copies === 1 && m.run && Math.abs(x1 - x0) > 5 && m.sw <= m.iw);
      await shot(pub, `strip2-${label}-${desk ? "ar" : "en"}-${vp.width}-many`);
    }

    // ---- remove everything and publish: no strip markup again
    check(`${label} wipe + publish`, [200, 204].includes(await wipe(R)));
    let gone = false;
    for (let k = 0; k < 10 && !gone; k++) { gone = !/lib-logos|ll-track/.test(await (await R.get(ORIGIN + "/library")).text()); if (!gone) await sleep(800); }
    check(`${label} all removed: /library has no strip markup again`, gone);
    for (const [n, x] of [["admin", w], ["visitor", pw]]) {
      const errs = x.errors.filter((e) => !/Failed to load resource/.test(e));
      check(`${label} ${n} pages: no console / page errors`, errs.length === 0, errs.slice(0, 3).join(" | ").slice(0, 300));
    }
  } catch (e) {
    check(`${label} ran to the end (${String(e.stack || e.message).split("\n").slice(0, 3).join(" / ").slice(0, 400)})`, false);
    await shot(page, `failure-${label}`).catch(() => {});
  } finally {
    try { await wipe(R); } catch {}
    await browser.close();
  }
}

const dev = await startDev();
try {
  if (process.env.ONLY !== "webkit") await run("edge", edge, { width: 1440, height: 900 }, false);
  if (process.env.ONLY !== "edge") await run("webkit", webkit, { width: 390, height: 844 }, true);
} finally {
  stopDev(dev);
  console.log("SIZES", JSON.stringify(SIZES));
  fs.rmSync(TMP, { recursive: true, force: true });
}
done();
