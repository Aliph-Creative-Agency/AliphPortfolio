// POST /api/admin/logos/upload: one raw logo image into R2 under admin/logos/.
// The same pipeline as the gallery's upload (gallery/upload.ts): the bytes are
// sniffed (the name and the declared type are never trusted), the key is a
// fresh free one, and the put only writes if the key is still free (F-05).
// Differences: PNG, WebP, JPEG and AVIF only, up to 5 MB. SVG is refused
// (it can carry script), as is everything else. imageUpload() is the same
// pipeline for any picture-only prefix (the tech profiles use it).

import type { AdminCtx, Env } from "../index";
import { CACHE, IF_ABSENT, KEY_TAKEN, MEDIA_ORIGIN, audit, freeKeyBase, readHead, tooBig } from "../gallery/upload";
import { json } from "../gallery/routes";
import { SNIFF_BYTES, sniff } from "../gallery/sniff";

export const LOGO_MAX = 5 * 1024 * 1024;
const WORDING = "unsupported file type (png, webp, jpeg, avif)";

/** One picture-only upload under admin/<prefix>/ (logos here, tech/upload.ts for the tech profiles). */
export interface ImageUpload {
  prefix: string;
  max: number;
  /** the 413 wording, e.g. "logo over 5 MB" */
  tooBig: string;
  /** the audit action, e.g. "logo.upload" */
  action: string;
}

export const logoUpload = (request: Request, env: Env, ctx: AdminCtx): Promise<Response> =>
  imageUpload(request, env, ctx, { prefix: "logos", max: LOGO_MAX, tooBig: "logo over 5 MB", action: "logo.upload" });

export async function imageUpload(request: Request, env: Env, ctx: AdminCtx, o: ImageUpload): Promise<Response> {
  const declared = Number(request.headers.get("content-length"));
  const hasLen = request.headers.has("content-length") && Number.isFinite(declared);
  if (hasLen && declared > o.max) {
    await request.body?.cancel();
    return tooBig(o.tooBig);
  }
  if (hasLen && (declared < 0 || !Number.isInteger(declared))) {
    await request.body?.cancel();
    return json({ error: "bad content-length" }, 400);
  }
  if (!request.body) return json({ error: "empty body" }, 400);

  const reader = request.body.getReader();
  const { head, chunks, done } = await readHead(reader, SNIFF_BYTES);
  const kind = sniff(head);
  if (!kind || kind.kind !== "image") {
    await reader.cancel();
    return json({ error: WORDING }, 415);
  }

  // buffer, counting, never past the cap
  let total = head.length;
  if (total > o.max) {
    await reader.cancel();
    return tooBig(o.tooBig);
  }
  const parts: Uint8Array[] = chunks.slice();
  if (!done) {
    for (;;) {
      const r = await reader.read();
      if (r.done) break;
      total += r.value.length;
      if (total > o.max) {
        await reader.cancel();
        return tooBig(o.tooBig);
      }
      parts.push(r.value);
    }
  }
  const buf = new Uint8Array(total);
  let at = 0;
  for (const c of parts) {
    buf.set(c, at);
    at += c.length;
  }

  const nb = await freeKeyBase(env, request.headers.get("x-file-name") ?? "", kind.ext, o.prefix);
  if (!nb) return KEY_TAKEN();
  const key = `${nb.base}.${kind.ext}`;
  const put = await env.MEDIA_BUCKET.put(key, buf, {
    httpMetadata: { contentType: kind.type, cacheControl: CACHE },
    onlyIf: IF_ABSENT(),
  });
  if (!put) return KEY_TAKEN();
  await audit(env, ctx.adminEmail, o.action, key, { size: total, type: kind.type });
  return json({ key, url: `${MEDIA_ORIGIN}/${key}`, preview: `/api/admin/media/${key}`, type: kind.type, size: total }, 201);
}
