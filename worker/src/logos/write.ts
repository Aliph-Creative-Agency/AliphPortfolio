// Logo writes (CONTENT_API.md "Logos").
//
//   POST   /api/admin/logos           {key, w, h}      → 201 {logo}   appended last
//   DELETE /api/admin/logos/:id?rev=n                  → 200 {deleted: id}
//   PUT    /api/admin/logos/order     {items: [{id, rev}]} → 200 {logos}
//
// Every write: Origin check (routes.ts) → validate → rev-locked write → audit.
// A stale rev is 409 {error, current} (current = the active logos now).
// The Worker makes the id ("logo-" + 6 random [a-z0-9]). The row is a draft
// until publish; DELETE stages the removal (state 'deleted').
// ORDER lists EVERY active logo in the new order, all or nothing in ONE D1
// batch (gallery/order.ts way): the first statement is the audit row, whose
// detail turns into the non-JSON 'stale' when any listed row's rev is not the
// one sent (failing audit's json_valid CHECK and rolling the batch back).

import type { AdminCtx, Env } from "../index";
import { audit } from "../gallery/upload";
import { json } from "../gallery/routes";
import { badRequest, validateLogo } from "../validate";
import { logosList, readLogo } from "./read";

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const ALNUM = "abcdefghijklmnopqrstuvwxyz0123456789";
const isRev = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1;

const newId = () => "logo-" + Array.from(crypto.getRandomValues(new Uint8Array(6)), (x) => ALNUM[x % ALNUM.length]).join("");

async function readObject(request: Request): Promise<Record<string, unknown> | Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest({ ok: false, error: "body must be JSON", field: "logo" });
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return badRequest({ ok: false, error: "body must be an object", field: "logo" });
  }
  return body as Record<string, unknown>;
}

const stale = async (env: Env) => json({ error: "changed elsewhere; reload", current: await logosList(env) }, 409);

export async function logoCreate(request: Request, env: Env, ctx: AdminCtx): Promise<Response> {
  const body = await readObject(request);
  if (body instanceof Response) return body;
  if (body.id !== undefined) return badRequest({ ok: false, error: "the id is made by the server", field: "id" });
  const v = validateLogo({ id: "new", key: body.key, w: body.w, h: body.h });
  if (!v.ok) return badRequest(v);
  const { key, w, h } = v.value;
  // the file must be there (uploaded through POST /api/admin/logos/upload)
  if (!(await env.MEDIA_BUCKET.head(key))) return badRequest({ ok: false, error: "no such uploaded file", field: "key" });

  for (let i = 0; i < 5; i++) {
    const id = newId();
    const res = await env.DB.prepare(
      `INSERT INTO logos (id, key, w, h, position, created_by, updated_by)
       VALUES (?1, ?2, ?3, ?4, (SELECT coalesce(max(position) + 1, 0) FROM logos WHERE state = 'active'), ?5, ?5)
       ON CONFLICT (id) DO NOTHING`,
    )
      .bind(id, key, w, h, ctx.adminEmail)
      .run();
    if (!res.meta.changes) continue;
    const logo = await readLogo(env, id);
    await audit(env, ctx.adminEmail, "logo.create", id, { key, rev: logo?.rev });
    return json({ logo }, 201);
  }
  return json({ error: "could not find a free id; try again" }, 503);
}

export async function logoDelete(env: Env, id: string, url: URL, ctx: AdminCtx): Promise<Response> {
  const raw = url.searchParams.get("rev");
  const rev = raw !== null && /^\d{1,15}$/.test(raw) ? Number(raw) : NaN;
  if (!isRev(rev)) return badRequest({ ok: false, error: "rev must be the rev you read", field: "rev" });
  const res = await env.DB.prepare(
    `UPDATE logos SET state = 'deleted', rev = rev + 1, updated_at = ${NOW}, updated_by = ?3
     WHERE id = ?1 AND rev = ?2 AND state = 'active'`,
  )
    .bind(id, rev, ctx.adminEmail)
    .run();
  if (!res.meta.changes) return stale(env);
  await audit(env, ctx.adminEmail, "logo.delete", id, { rev });
  return json({ deleted: id });
}

export async function logosOrder(request: Request, env: Env, ctx: AdminCtx): Promise<Response> {
  const body = await readObject(request);
  if (body instanceof Response) return body;
  const items = body.items;
  if (!Array.isArray(items)) return badRequest({ ok: false, error: "items must be a list of {id, rev}", field: "items" });

  const active = new Set((await logosList(env)).map((l) => l.id));
  const seen = new Set<string>();
  const sent: { id: string; rev: number }[] = [];
  for (const [i, e] of items.entries()) {
    const field = `items.${i}`;
    const { id, rev } = (typeof e === "object" && e !== null ? e : {}) as Record<string, unknown>;
    if (typeof id !== "string" || !isRev(rev)) return badRequest({ ok: false, error: "each item is {id, rev}", field });
    if (seen.has(id)) return badRequest({ ok: false, error: "listed twice", field });
    if (!active.has(id)) return badRequest({ ok: false, error: "not a logo", field });
    seen.add(id);
    sent.push({ id, rev });
  }
  if (sent.length !== active.size) {
    const missing = [...active].filter((id) => !seen.has(id));
    return badRequest({ ok: false, error: `every logo must be listed; missing ${missing.join(", ")}`, field: "items" });
  }

  const db = env.DB;
  const writes = sent.map((e, i) =>
    db
      .prepare(
        `UPDATE logos SET position = ?2, rev = rev + 1, updated_at = ${NOW}, updated_by = ?3
         WHERE id = ?1 AND rev = ?4`,
      )
      .bind(e.id, i, ctx.adminEmail, e.rev),
  );
  try {
    await db.batch([
      // first, so the guard sees the rows before this batch touches them
      db
        .prepare(
          `INSERT INTO audit (actor, action, target, detail)
           VALUES (?1, 'logo.order', 'logos', CASE WHEN (
             SELECT COUNT(*) FROM json_each(?2) j LEFT JOIN logos g ON g.id = json_extract(j.value, '$[0]')
             WHERE g.state IS NOT 'active' OR g.rev <> json_extract(j.value, '$[1]')
           ) = 0 THEN ?3 ELSE 'stale' END)`,
        )
        .bind(ctx.adminEmail, JSON.stringify(sent.map((e) => [e.id, e.rev])), JSON.stringify({ ids: sent.map((e) => e.id) })),
      ...writes,
    ]);
  } catch (err) {
    if (/constraint failed/i.test(String((err as Error)?.message ?? err))) return stale(env);
    throw err;
  }
  return json({ logos: await logosList(env) });
}
