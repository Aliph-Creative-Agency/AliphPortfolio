// The Tech solutions admin routes (CONTENT_API.md "Tech"). index.ts hands
// every verified /api/admin/* request to techRoute() before the gallery's;
// null means "not mine".
//
//   GET    /api/admin/tech             {tech: [AdminTech], types: [{id, en, ar}], limits}
//   POST   /api/admin/tech             create (write.ts)
//   POST   /api/admin/tech/upload      one picture (PNG, WebP, JPEG, AVIF; 25 MB, the gallery's image cap)
//   PUT    /api/admin/tech/order       reorder
//   PUT    /api/admin/tech/:id         save the draft
//   DELETE /api/admin/tech/:id?rev=n   stage the removal
//
// Contract for every write route (CONTENT_API.md "Validation"):
// requireSameOrigin → validate → rev-locked write → audit row.

import type { AdminCtx, Env } from "../index";
import { json, requireSameOrigin } from "../gallery/routes";
import { IMAGE_MAX } from "../gallery/upload";
import { imageUpload } from "../logos/upload";
import { TECH_MAX } from "../validate";
import { techList, techTypes } from "./read";
import { techCreate, techDelete, techOrder, techUpdate } from "./write";

const isMine = (path: string) => /^\/api\/admin\/tech(\/|$)/.test(path);
const ID = /^\/api\/admin\/tech\/([^/]+)$/;

export const TECH_UPLOAD_MAX = IMAGE_MAX;

export async function techRoute(request: Request, env: Env, url: URL, ctx: AdminCtx): Promise<Response | null> {
  const path = url.pathname;
  if (!isMine(path)) return null;
  const method = request.method;

  // Checked before routing, so a new route cannot forget the guard.
  if (method !== "GET" && method !== "HEAD") {
    const bad = requireSameOrigin(request, url);
    if (bad) return bad;
  }

  if (path === "/api/admin/tech") {
    if (method === "GET") {
      return json({ tech: await techList(env), types: techTypes(), limits: { ...TECH_MAX, upload: TECH_UPLOAD_MAX } });
    }
    if (method === "POST") return techCreate(request, env, ctx);
    return json({ error: "method not allowed" }, 405);
  }
  if (path === "/api/admin/tech/upload") {
    if (method !== "POST") return json({ error: "method not allowed" }, 405);
    return imageUpload(request, env, ctx, { prefix: "tech", max: TECH_UPLOAD_MAX, tooBig: "image over 25 MB", action: "tech.upload" });
  }
  if (path === "/api/admin/tech/order") {
    if (method === "PUT") return techOrder(request, env, ctx);
    return json({ error: "method not allowed" }, 405);
  }
  const m = ID.exec(path);
  if (!m) return json({ error: "not found" }, 404);
  let id: string;
  try {
    id = decodeURIComponent(m[1]);
  } catch {
    return json({ error: "not found" }, 404);
  }
  if (method === "PUT") return techUpdate(request, env, id, ctx);
  if (method === "DELETE") return techDelete(env, id, url, ctx);
  return json({ error: "method not allowed" }, 405);
}
