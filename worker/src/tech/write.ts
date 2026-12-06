// Tech solutions profile writes (CONTENT_API.md "Tech").
//
//   POST   /api/admin/tech            {name, tagline, desc, body, type, url, date, cover, shots} → 201 {profile}, appended last
//   PUT    /api/admin/tech/:id        {rev, …the same fields}                                → 200 {profile}
//   DELETE /api/admin/tech/:id?rev=n                                                         → 200 {deleted: id}
//   PUT    /api/admin/tech/order      {items: [{id, rev}]}                                    → 200 {tech}
//
// Every write: Origin check (routes.ts) → validate (validate.ts validateTech)
// → rev-locked write → audit. PUT replaces every editable field (a field left
// out is emptied). A stale rev is 409 {error, current} (current = the active
// profiles now); an unknown or removed id is 404. The Worker makes the id
// ("tech-" + 6 random [a-z0-9]). Rows are drafts until publish; DELETE stages
// the removal (state 'deleted'). Uploaded pictures must exist in R2.
// ORDER lists EVERY active profile, all or nothing in ONE D1 batch (the logos
// way): the audit row goes first, and its detail turns into the non-JSON
// 'stale' when any listed rev is not the one sent, failing audit's json_valid
// CHECK and rolling the batch back.

import type { AdminCtx, Env } from "../index";
import { audit } from "../gallery/upload";
import { json } from "../gallery/routes";
import { TECH_KEY_RE, badRequest, validateTech } from "../validate";
import type { TechProfile } from "../store";
import { readTech, techList } from "./read";

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const ALNUM = "abcdefghijklmnopqrstuvwxyz0123456789";
const isRev = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1;

const newId = () => "tech-" + Array.from(crypto.getRandomValues(new Uint8Array(6)), (x) => ALNUM[x % ALNUM.length]).join("");

async function readObject(request: Request): Promise<Record<string, unknown> | Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest({ ok: false, error: "body must be JSON", field: "profile" });
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return badRequest({ ok: false, error: "body must be an object", field: "profile" });
  }
  return body as Record<string, unknown>;
}

const stale = async (env: Env) => json({ error: "changed elsewhere; reload", current: await techList(env) }, 409);

/** Every uploaded picture the profile names must be in the bucket (uploaded
 *  through POST /api/admin/tech/upload). Site paths are checked by validateTech. */
async function missingUpload(env: Env, t: TechProfile): Promise<Response | null> {
  const refs: [string, string][] = [];
  if (t.cover && TECH_KEY_RE.test(t.cover)) refs.push(["cover", t.cover]);
  t.shots.forEach((s, i) => {
    if (TECH_KEY_RE.test(s)) refs.push([`shots.${i}`, s]);
  });
  for (const [field, key] of refs) {
    if (!(await env.MEDIA_BUCKET.head(key))) return badRequest({ ok: false, error: "no such uploaded file", field });
  }
  return null;
}

/** [name_ar, name_en, tagline_ar, tagline_en, desc_ar, desc_en, body_ar, body_en, type, url, date, cover, shots_json] */
const columns = (t: TechProfile) => [
  t.name.ar, t.name.en, t.tagline.ar, t.tagline.en, t.desc.ar, t.desc.en, t.body.ar, t.body.en,
  t.type, t.url, t.date, t.cover, JSON.stringify(t.shots),
];

/** The fields of a body, validated: `id` is never the client's to choose. */
async function fields(env: Env, body: Record<string, unknown>): Promise<TechProfile | Response> {
  if (body.id !== undefined) return badRequest({ ok: false, error: "the id is made by the server", field: "id" });
  const { rev: _rev, ...rest } = body;
  const v = validateTech(rest);
  if (!v.ok) return badRequest(v);
  return (await missingUpload(env, v.value)) ?? v.value;
}

export async function techCreate(request: Request, env: Env, ctx: AdminCtx): Promise<Response> {
  const body = await readObject(request);
  if (body instanceof Response) return body;
  if (body.rev !== undefined) return badRequest({ ok: false, error: "a new profile has no rev", field: "rev" });
  const t = await fields(env, body);
  if (t instanceof Response) return t;

  for (let i = 0; i < 5; i++) {
    const id = newId();
    const res = await env.DB.prepare(
      `INSERT INTO tech (id, name_ar, name_en, tagline_ar, tagline_en, desc_ar, desc_en, body_ar, body_en,
                         type, url, date, cover, shots_json, position, created_by, updated_by)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14,
               (SELECT coalesce(max(position) + 1, 0) FROM tech WHERE state = 'active'), ?15, ?15)
       ON CONFLICT (id) DO NOTHING`,
    )
      .bind(id, ...columns(t), ctx.adminEmail)
      .run();
    if (!res.meta.changes) continue;
    const profile = await readTech(env, id);
    await audit(env, ctx.adminEmail, "tech.create", id, { name: t.name.en, rev: profile?.rev });
    return json({ profile }, 201);
  }
  return json({ error: "could not find a free id; try again" }, 503);
}

export async function techUpdate(request: Request, env: Env, id: string, ctx: AdminCtx): Promise<Response> {
  const body = await readObject(request);
  if (body instanceof Response) return body;
  if (!isRev(body.rev)) return badRequest({ ok: false, error: "rev must be the rev you read", field: "rev" });
  const t = await fields(env, body);
  if (t instanceof Response) return t;
  const res = await env.DB.prepare(
    `UPDATE tech SET name_ar = ?3, name_en = ?4, tagline_ar = ?5, tagline_en = ?6, desc_ar = ?7, desc_en = ?8,
       body_ar = ?9, body_en = ?10, type = ?11, url = ?12, date = ?13, cover = ?14, shots_json = ?15,
       rev = rev + 1, updated_at = ${NOW}, updated_by = ?16
     WHERE id = ?1 AND rev = ?2 AND state = 'active'`,
  )
    .bind(id, body.rev, ...columns(t), ctx.adminEmail)
    .run();
  if (!res.meta.changes) {
    const live = await env.DB.prepare("SELECT 1 FROM tech WHERE id = ?1 AND state = 'active'").bind(id).first();
    return live ? stale(env) : json({ error: "no such profile" }, 404);
  }
  const profile = await readTech(env, id);
  await audit(env, ctx.adminEmail, "tech.update", id, { rev: profile?.rev });
  return json({ profile });
}

export async function techDelete(env: Env, id: string, url: URL, ctx: AdminCtx): Promise<Response> {
  const raw = url.searchParams.get("rev");
  const rev = raw !== null && /^\d{1,15}$/.test(raw) ? Number(raw) : NaN;
  if (!isRev(rev)) return badRequest({ ok: false, error: "rev must be the rev you read", field: "rev" });
  const res = await env.DB.prepare(
    `UPDATE tech SET state = 'deleted', rev = rev + 1, updated_at = ${NOW}, updated_by = ?3
     WHERE id = ?1 AND rev = ?2 AND state = 'active'`,
  )
    .bind(id, rev, ctx.adminEmail)
    .run();
  if (!res.meta.changes) {
    const live = await env.DB.prepare("SELECT 1 FROM tech WHERE id = ?1 AND state = 'active'").bind(id).first();
    return live ? stale(env) : json({ error: "no such profile" }, 404);
  }
  await audit(env, ctx.adminEmail, "tech.delete", id, { rev });
  return json({ deleted: id });
}

export async function techOrder(request: Request, env: Env, ctx: AdminCtx): Promise<Response> {
  const body = await readObject(request);
  if (body instanceof Response) return body;
  const items = body.items;
  if (!Array.isArray(items)) return badRequest({ ok: false, error: "items must be a list of {id, rev}", field: "items" });

  const active = new Set((await techList(env)).map((t) => t.id));
  const seen = new Set<string>();
  const sent: { id: string; rev: number }[] = [];
  for (const [i, e] of items.entries()) {
    const field = `items.${i}`;
    const { id, rev } = (typeof e === "object" && e !== null ? e : {}) as Record<string, unknown>;
    if (typeof id !== "string" || !isRev(rev)) return badRequest({ ok: false, error: "each item is {id, rev}", field });
    if (seen.has(id)) return badRequest({ ok: false, error: "listed twice", field });
    if (!active.has(id)) return badRequest({ ok: false, error: "not a profile", field });
    seen.add(id);
    sent.push({ id, rev });
  }
  if (sent.length !== active.size) {
    const missing = [...active].filter((id) => !seen.has(id));
    return badRequest({ ok: false, error: `every profile must be listed; missing ${missing.join(", ")}`, field: "items" });
  }

  const db = env.DB;
  const writes = sent.map((e, i) =>
    db
      .prepare(
        `UPDATE tech SET position = ?2, rev = rev + 1, updated_at = ${NOW}, updated_by = ?3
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
           VALUES (?1, 'tech.order', 'tech', CASE WHEN (
             SELECT COUNT(*) FROM json_each(?2) j LEFT JOIN tech g ON g.id = json_extract(j.value, '$[0]')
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
  return json({ tech: await techList(env) });
}
