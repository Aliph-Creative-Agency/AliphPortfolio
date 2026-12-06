// The client logos strip rendered into /library (logos feature), so its height is reserved by CSS and its
// pictures are in the first bytes: no layout jump when main.js (setupLogos) arrives to decide the loop.
//
// Only when the published snapshot has logos, and only on /library. With none, this adds no handler and the
// page is byte-identical to the one served before logos existed. The strip goes right before the page's
// <main> (the category sections). Markup, one set of the logos in strip order:
//   <section class="lib-logos" aria-label="عملاؤنا"><div class="ll-scroll"><div class="ll-track">
//     <div class="ll-set"><img src alt="" width height style="--lw;--lh" loading="lazy" decoding="async">…</div></div></div></section>
// main.js adds the aria-hidden copy and the animation class only when the set is wider than the strip.

import type { Snapshot } from "../store";
import { escapeAttr, type Page } from "./text";

export const MEDIA_ORIGIN = "https://media.aliphcreative.com/";
export const LOGOS_LABEL_AR = "عملاؤنا";

// Optical sizing: every logo gets the same visual AREA instead of the same height (a square mark would otherwise
// look small beside a wordmark). Desktop numbers in px; phones scale them by --ll-k (0.6) in CSS, so no JS.
export const LOGO_AREA = 6400, LOGO_H_MIN = 44, LOGO_H_MAX = 80, LOGO_W_MAX = 220;
/** Desktop size of a logo whose picture is w x h pixels: h = sqrt(A / ratio), clamped, width capped. */
export function logoSize(w: number, h: number): { w: number; h: number } {
  const ratio = w > 0 && h > 0 ? w / h : 1;
  let ph = Math.min(LOGO_H_MAX, Math.max(LOGO_H_MIN, Math.sqrt(LOGO_AREA / ratio)));
  ph = Math.min(ph, LOGO_W_MAX / ratio);
  const r1 = (n: number) => Math.round(n * 10) / 10;
  return { w: r1(ph * ratio), h: r1(ph) };
}

/** The strip's markup for the published logos ("" when there are none). */
export function logosStrip(s: Snapshot): string {
  const list = s.logos ?? [];
  if (!list.length) return "";
  const imgs = list
    .map((l) => {
      const z = logoSize(l.w, l.h);
      return `<img src="${escapeAttr(MEDIA_ORIGIN + l.key)}" alt="" width="${Math.round(z.w)}" height="${Math.round(z.h)}" style="--lw:${z.w};--lh:${z.h}" loading="lazy" decoding="async">`;
    })
    .join("");
  return `<section class="lib-logos" aria-label="${LOGOS_LABEL_AR}"><div class="ll-scroll"><div class="ll-track"><div class="ll-set">${imgs}</div></div></div></section>\n`;
}

/** Add the strip to a rewriter for `page`; no-op unless it is /library with published logos. */
export function onLogos(rw: HTMLRewriter, s: Snapshot, page: Page): void {
  if (page !== "library") return;
  const html = logosStrip(s);
  if (!html) return;
  let placed = false;
  rw.on("main", {
    element(el) {
      if (placed) return;
      placed = true;
      el.before(html, { html: true });
    },
  });
}
