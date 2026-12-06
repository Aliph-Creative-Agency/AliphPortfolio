// The client logos admin routes (CONTENT_API.md "Logos"). index.ts hands every
// verified /api/admin/* request to logosRoute() before the gallery's; null
// means "not mine".
//
// Contract for every write route (CONTENT_API.md "Validation"):
// requireSameOrigin → validate → rev-locked write → audit row.

import type { AdminCtx, Env } from "../index";
import { json, requireSameOrigin } from "../gallery/routes";
import { logosList } from "./read";
import { logoUpload } from "./upload";
import { logoCreate, logoDelete, logosOrder } from "./write";

const isMine = (path: string) => /^\/api\/admin\/logos(\/|$)/.test(path);
const ID = /^\/api\/admin\/logos\/([^/]+)$/;

export async function logosRoute(request: Request, env: Env, url: URL, ctx: AdminCtx): Promise<Response | null> {
  const path = url.pathname;
  if (!isMine(path)) return null;
  const method = request.method;

  // Checked before routing, so a new route cannot forget the guard.
  if (method !== "GET" && method !== "HEAD") {
    const bad = requireSameOrigin(request, url);
    if (bad) return bad;
  }

  if (path === "/api/admin/logos") {
    if (method === "GET") return json({ logos: await logosList(env) });
    if (method === "POST") return logoCreate(request, env, ctx);
    return json({ error: "method not allowed" }, 405);
  }
  if (path === "/api/admin/logos/upload") {
    if (method === "POST") return logoUpload(request, env, ctx);
    return json({ error: "method not allowed" }, 405);
  }
  if (path === "/api/admin/logos/order") {
    if (method === "PUT") return logosOrder(request, env, ctx);
    return json({ error: "method not allowed" }, 405);
  }
  const m = ID.exec(path);
  if (!m) return json({ error: "not found" }, 404);
  if (method !== "DELETE") return json({ error: "method not allowed" }, 405);
  let id: string;
  try {
    id = decodeURIComponent(m[1]);
  } catch {
    return json({ error: "not found" }, 404);
  }
  return logoDelete(env, id, url, ctx);
}
