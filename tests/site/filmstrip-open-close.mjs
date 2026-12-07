// Home film strip: open and close frames over and over (tap -> lightbox -> close). The strip must keep covering its
// whole width, and a pointer/touch-initiated close must leave no focus ring behind. A KEYBOARD close still returns
// focus with a visible ring (is-kbd).
//   PORT=8891 INSPECTOR=9291 node tests/site/filmstrip-open-close.mjs   (uses a server on PORT if up, else starts one; ONLY=edge|webkit)
import { startDev, stopDev, edge, webkit, ORIGIN, shot, watch, check, done } from "../qa/lib/harness.mjs";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
process.env.QA_SHOTS ??= "D:/Personal/Projects/aliph-portfolio/.orchestration/teams/filmstrip";
const CYCLES = 16;

let dev = null;
try { const r = await fetch(ORIGIN + "/", { redirect: "manual" }); if (r.status !== 200) throw 0; } catch { dev = await startDev(); }

/* does the track still cover the strip's width? sample points across the strip and look for a frame under each */
const probe = (page) => page.evaluate(() => {
  const s = document.querySelector(".filmstrip").getBoundingClientRect();
  const sc = document.querySelector(".filmstrip");
  const track = document.getElementById("filmScroll").getBoundingClientRect();
  /* widest stretch of the strip with no frame in it: a gap between two frames is ~20px, a run-out is hundreds */
  const rs = [...document.querySelectorAll(".film-frame")].map((f) => f.getBoundingClientRect())
    .filter((r) => r.right > s.left && r.left < s.right).sort((a, b) => a.left - b.left);
  let at = s.left, gap = 0;
  for (const r of rs) { gap = Math.max(gap, r.left - at); at = Math.max(at, r.right); }
  gap = Math.max(gap, s.right - at);
  const covered = Math.max(0, 1 - gap / s.width), n = 1;
  const ring = [...document.querySelectorAll(".film-frame")].some((f) => {
    const cs = getComputedStyle(f);
    return cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0;
  });
  return { frac: covered / n, gap: Math.round(gap), scrollLeft: sc.scrollLeft, trackL: Math.round(track.left), trackR: Math.round(track.right), ring, dir: document.documentElement.dir };
});
const visibleFrames = (page) => page.evaluate(() => {
  const s = document.querySelector(".filmstrip").getBoundingClientRect();
  return [...document.querySelectorAll(".film-frame")].map((f, k) => ({ k, r: f.getBoundingClientRect() }))
    .filter(({ r }) => r.right > s.left + 20 && r.left < s.right - 20).map(({ k }) => k);
});

async function run(name, launcher, touch) {
  const { browser, page } = await launcher();
  const w = watch(page);
  try {
    await page.addInitScript(() => localStorage.setItem("aliph-lang", "ar"));
    await page.goto(ORIGIN + "/", { waitUntil: "load" });
    await page.waitForFunction(() => document.querySelectorAll("#filmScroll .film-frame").length > 4);
    await page.evaluate(() => document.querySelector(".filmstrip").scrollIntoView());
    await sleep(600);
    const before = await probe(page);
    check(`${name} start: strip covers the width`, before.gap < 80, JSON.stringify(before));
    let worst = 1, firstBad = 0, ringAfterPointer = false;
    for (let i = 0; i < CYCLES; i++) {
      const idx = await visibleFrames(page);
      if (!idx.length) { worst = 0; firstBad ||= i + 1; break; }
      const k = idx[i % idx.length];
      const fr = page.locator("#filmScroll .film-frame").nth(k);
      /* the strip is moving, so tap by coordinates rather than waiting for a "stable" element */
      const b = await fr.boundingBox();
      const sb = await page.locator(".filmstrip").boundingBox();
      const x = Math.min(Math.max(b.x + b.width / 2, sb.x + 10), sb.x + sb.width - 10), y = b.y + b.height / 2;
      if (touch) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
      await page.waitForSelector(".lb-close", { state: "visible", timeout: 4000 });
      await sleep(150);
      await page.locator(".lb-close").click();   // pointer/touch close
      await sleep(500);
      const p = await probe(page);
      if (p.ring) ringAfterPointer = true;
      if (p.frac < worst) { worst = p.frac; if (p.gap >= 80 && !firstBad) { firstBad = i + 1; await shot(page, `strip-broken-${name}`); } }
    }
    const end = await probe(page);
    check(`${name} after ${CYCLES} open/close the strip still covers the width (worst ${worst.toFixed(2)}, first bad cycle ${firstBad || "none"})`, worst > 0.85 && end.gap < 80, JSON.stringify(end));
    check(`${name} no focus ring left after a pointer/touch close`, !ringAfterPointer && !end.ring);
    check(`${name} strip scrollLeft stays 0`, end.scrollLeft === 0, String(end.scrollLeft));
    await shot(page, `strip-end-${name}`);

    /* keyboard: Tab onto a frame, Enter opens, Escape closes -> ring returns */
    await page.evaluate(() => { document.activeElement?.blur?.(); });
    const f0 = page.locator("#filmScroll .film-frame").nth(1);
    await f0.focus({ timeout: 3000 }).catch(() => {});
    await page.keyboard.press("Tab"); await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".lb-close", { state: "visible", timeout: 4000 }).catch(() => {});
    await page.keyboard.press("Escape");
    await sleep(700);
    const kb = await probe(page);
    check(`${name} keyboard close returns focus with a visible ring`, kb.ring, JSON.stringify(kb));
    check(`${name} no page errors`, w.errors.length === 0, w.errors.join(" | "));
  } finally { await browser.close(); }
}

const only = process.env.ONLY;
try {
  if (!only || only === "edge") await run("edge", () => edge({ width: 390, height: 844 }, { hasTouch: true, isMobile: true }), true);
  if (!only || only === "webkit") await run("webkit", () => webkit(), true);
} finally { if (dev) stopDev(dev); }
done();
