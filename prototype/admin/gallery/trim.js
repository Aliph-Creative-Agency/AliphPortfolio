// Logo trimming, in the browser, before upload: cut away the empty margin of a logo file so the strip can size
// the mark itself, not its canvas. Margin = transparent (alpha < 10), or, when all four corners are one solid
// colour, that colour (small tolerance). Keeps ~4% of the shorter side as padding, exports PNG (keeps
// transparency), never upscales. Anything odd (cannot decode, nothing left, almost everything cut) -> the
// original file is used unchanged. Also used as-is when there is nothing to trim.
//   trimLogo(file) -> Promise<{ blob, name, w, h, trimmed }>      (w, h = the pixels of what will be uploaded)

const ALPHA_MIN = 10;     // alpha below this counts as empty
const TOL = 24;           // per-channel distance counted as "the corner colour"
const PAD = 0.04;         // of the shorter side of the cropped mark
const KEEP_MIN = 0.02;    // if the mark is under 2% of the file's area, distrust the result
const MAX_BYTES = 5 * 1024 * 1024;

/** The box (x0, y0, x1, y1 exclusive) of what is not margin in RGBA data, or null when nothing is. Pure. */
export function contentBox(data, w, h) {
  const px = (x, y) => (y * w + x) * 4;
  const corner = [px(0, 0), px(w - 1, 0), px(0, h - 1), px(w - 1, h - 1)].map((o) => [data[o], data[o + 1], data[o + 2], data[o + 3]]);
  const c0 = corner[0];
  const solid = corner.every((c) => c[3] >= 245 && Math.abs(c[0] - c0[0]) <= TOL && Math.abs(c[1] - c0[1]) <= TOL && Math.abs(c[2] - c0[2]) <= TOL);
  const margin = (o) => {
    if (data[o + 3] < ALPHA_MIN) return true;
    return solid && Math.abs(data[o] - c0[0]) <= TOL && Math.abs(data[o + 1] - c0[1]) <= TOL && Math.abs(data[o + 2] - c0[2]) <= TOL && data[o + 3] >= 245;
  };
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (margin(px(x, y))) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

/** The crop rectangle with padding, clamped to the picture. Pure. */
export function cropRect(box, w, h) {
  const pad = Math.round(PAD * Math.min(box.x1 - box.x0, box.y1 - box.y0));
  const x = Math.max(0, box.x0 - pad), y = Math.max(0, box.y0 - pad);
  return { x, y, w: Math.min(w, box.x1 + pad) - x, h: Math.min(h, box.y1 + pad) - y };
}

async function decode(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function trimLogo(file) {
  const keep = async () => {
    const img = await decode(file);
    return { blob: file, name: file.name, w: img.naturalWidth, h: img.naturalHeight, trimmed: false };
  };
  try {
    const img = await decode(file);
    const w = img.naturalWidth, h = img.naturalHeight;
    if (!w || !h) return await keep();
    const cv = document.createElement("canvas");
    cv.width = w; cv.height = h;
    const cx = cv.getContext("2d", { willReadFrequently: true });
    cx.drawImage(img, 0, 0);
    const box = contentBox(cx.getImageData(0, 0, w, h).data, w, h);
    if (!box) return { blob: file, name: file.name, w, h, trimmed: false };
    if ((box.x1 - box.x0) * (box.y1 - box.y0) < KEEP_MIN * w * h) return { blob: file, name: file.name, w, h, trimmed: false };
    const r = cropRect(box, w, h);
    if (r.w >= w && r.h >= h) return { blob: file, name: file.name, w, h, trimmed: false };
    const out = document.createElement("canvas");
    out.width = r.w; out.height = r.h;
    out.getContext("2d").drawImage(cv, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
    const blob = await new Promise((res) => out.toBlob(res, "image/png"));
    if (!blob || blob.size > MAX_BYTES) return { blob: file, name: file.name, w, h, trimmed: false };
    return { blob, name: (file.name || "logo").replace(/\.[a-z0-9]+$/i, "") + ".png", w: r.w, h: r.h, trimmed: true };
  } catch {
    return keep().catch(() => ({ blob: file, name: file.name, w: 0, h: 0, trimmed: false }));
  }
}
