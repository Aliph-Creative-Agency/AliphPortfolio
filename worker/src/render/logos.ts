// The client logos strip rendered into /library (logos feature), so its height is reserved by CSS and its
// pictures are in the first bytes: no layout jump when main.js (setupLogos) arrives to decide the loop.
//
// Only when the published snapshot has logos, and only on /library. With none, this adds no handler and the
// page is byte-identical to the one served before logos existed. The strip goes right before the page's
// <main> (the category sections). Markup, one set of the logos in strip order:
//   <section class="lib-logos" aria-label="عملاؤنا"><div class="ll-scroll"><div class="ll-track">
//     <div class="ll-set"><img src alt="" width height loading="lazy" decoding="async">…</div></div></div></section>
// main.js adds the aria-hidden copy and the animation class only when the set is wider than the strip.

import type { Snapshot } from "../store";
import { escapeAttr, type Page } from "./text";

export const MEDIA_ORIGIN = "https://media.aliphcreative.com/";
export const LOGOS_LABEL_AR = "عملاؤنا";

/** The strip's markup for the published logos ("" when there are none). */
export function logosStrip(s: Snapshot): string {
  const list = s.logos ?? [];
  if (!list.length) return "";
  const imgs = list
    .map((l) => `<img src="${escapeAttr(MEDIA_ORIGIN + l.key)}" alt="" width="${l.w}" height="${l.h}" loading="lazy" decoding="async">`)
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
