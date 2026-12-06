// Client logos (worker/src/logos): upload, create, delete, order, publish,
// history, discard, and the published content shape.
import { createExecutionContext, env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import worker from "../../worker/src/index";
import { auditFloor, call, del, installAccess, post, put, uninstallAccess } from "../gallery/helpers";

beforeEach(async () => {
  await installAccess();
  await env.DB.prepare("DELETE FROM logos").run();
  // revisions is append-only (a trigger refuses DELETE): continue numbering after the last one
  await env.DB.prepare("UPDATE meta SET v = (SELECT CAST(COALESCE(MAX(id), 0) AS TEXT) FROM revisions) WHERE k = ?").bind("publish_rev").run();
});
afterEach(uninstallAccess);

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const bytes = (head: number[], total = 64) => {
  const b = new Uint8Array(total);
  b.set(head);
  return b;
};
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG = bytes(PNG_HEAD);
const WEBP = bytes([...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBP")]);
const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0]);
const AVIF = bytes([0, 0, 0, 0x1c, ...ascii("ftyp"), ...ascii("avif")]);
const SVG = new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`);
const MP4 = bytes([0, 0, 0, 0x18, ...ascii("ftyp"), ...ascii("isom")]);
const GIF = new TextEncoder().encode("GIF89a" + "x".repeat(60));

const upload = (body: Uint8Array, name = "Brand Logo.png", opts: { origin?: string | null } = {}) =>
  call("/api/admin/logos/upload", { method: "POST", body, headers: { "x-file-name": name }, ...opts });

interface L { id: string; key: string; w: number; h: number; position: number; rev: number; changed: boolean; published: boolean }
const list = async () => ((await (await call("/api/admin/logos")).json()) as { logos: L[] }).logos;

/** upload a PNG and register it as a logo; returns the logo. */
async function addLogo(name = "Brand Logo.png", w = 120, h = 40): Promise<L> {
  const up = await upload(PNG, name);
  expect(up.status).toBe(201);
  const { key } = (await up.json()) as { key: string };
  const r = await post("/api/admin/logos", { key, w, h });
  expect(r.status).toBe(201);
  return ((await r.json()) as { logo: L }).logo;
}

const changes = async () =>
  (await (await call("/api/admin/changes")).json()) as { token: string; changes: { section: string; id: string }[] };
async function publish() {
  const r = await post("/api/admin/publish", { token: (await changes()).token });
  expect(r.status).toBe(200);
  return (await r.json()) as { rev: number };
}
const content = async () => (await (await call("/api/content")).json()) as Record<string, unknown>;
const audits = async (action: string) =>
  (await env.DB.prepare("SELECT target FROM audit WHERE id > ? AND action = ?").bind(auditFloor, action).all()).results.length;
const ids = (xs: unknown) => (xs as { id: string }[]).map((l) => l.id);

describe("upload", () => {
  it("png, webp, jpeg and avif are stored under admin/logos/ with the sniffed type", async () => {
    for (const [b, type, ext] of [
      [PNG, "image/png", "png"], [WEBP, "image/webp", "webp"], [JPEG, "image/jpeg", "jpg"], [AVIF, "image/avif", "avif"],
    ] as const) {
      const r = await upload(b, "renamed.exe");
      expect(r.status).toBe(201);
      const j = (await r.json()) as { key: string; url: string; type: string };
      expect(j.type).toBe(type);
      expect(j.key).toMatch(new RegExp(`^admin/logos/[a-z0-9]{6}-renamed\\.${ext}$`));
      expect(j.url).toBe(`https://media.aliphcreative.com/${j.key}`);
      expect((await env.MEDIA_BUCKET.get(j.key))!.httpMetadata!.contentType).toBe(type);
    }
    expect(await audits("logo.upload")).toBe(4);
  });

  it("svg, gif, video and anything else is refused with the shared wording, nothing stored", async () => {
    for (const b of [SVG, GIF, MP4, bytes([0x4d, 0x5a, 0x90, 0], 32)]) {
      const r = await upload(b, "x.svg");
      expect(r.status).toBe(415);
      expect(((await r.json()) as { error: string }).error).toMatch(/^unsupported file type/);
    }
    expect((await env.MEDIA_BUCKET.list({ prefix: "admin/logos/" })).objects).toHaveLength(0);
  });

  it("over 5 MB is refused (announced and unannounced), exactly 5 MB is fine", async () => {
    const big = bytes(PNG_HEAD, 5 * 1024 * 1024 + 1);
    expect((await upload(big)).status).toBe(413);
    expect((await upload(bytes(PNG_HEAD, 5 * 1024 * 1024))).status).toBe(201);
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(big);
        c.close();
      },
    });
    const r = await call("/api/admin/logos/upload", {
      method: "POST", body: stream, headers: { "x-file-name": "a.png" }, duplex: "half",
    } as RequestInit);
    expect(r.status).toBe(413);
  });

  it("a cross-origin upload is refused", async () => {
    expect((await upload(PNG, "a.png", { origin: "https://evil.example" })).status).toBe(403);
    expect((await upload(PNG, "a.png", { origin: null })).status).toBe(403);
    expect((await env.MEDIA_BUCKET.list({ prefix: "admin/logos/" })).objects).toHaveLength(0);
  });
});

describe("create / list / delete", () => {
  it("creates appended last, with a server-made id, and lists in order", async () => {
    const a = await addLogo("a.png", 100, 50);
    const b = await addLogo("b.png", 80, 80);
    expect(a.id).toMatch(/^logo-[a-z0-9]{6}$/);
    expect([a.position, b.position]).toEqual([0, 1]);
    expect(a).toMatchObject({ w: 100, h: 50, rev: 1, published: false, changed: true });
    expect(ids(await list())).toEqual([a.id, b.id]);
    expect(await audits("logo.create")).toBe(2);
  });

  it("refuses a bad key, size, id, a missing file and a cross-origin write; nothing is written", async () => {
    await env.MEDIA_BUCKET.put("admin/logos/there.png", PNG);
    const cases: [Record<string, unknown>, string][] = [
      [{ key: "admin/logos/there.svg", w: 1, h: 1 }, "key"],
      [{ key: "admin/2026/12/there.png", w: 1, h: 1 }, "key"],
      [{ key: "admin/logos/missing.png", w: 1, h: 1 }, "key"],
      [{ key: "admin/logos/there.png", w: 0, h: 1 }, "w"],
      [{ key: "admin/logos/there.png", w: 1, h: 2.5 }, "h"],
      [{ key: "admin/logos/there.png", w: 1, h: 1, id: "mine" }, "id"],
    ];
    for (const [b, field] of cases) {
      const r = await post("/api/admin/logos", b);
      expect(r.status, field).toBe(400);
      expect(((await r.json()) as { field: string }).field).toBe(field);
    }
    const x = await post("/api/admin/logos", { key: "admin/logos/there.png", w: 1, h: 1 }, { origin: "https://evil.example" });
    expect(x.status).toBe(403);
    expect(await list()).toEqual([]);
  });

  it("delete stages the removal; a stale rev is a 409 with the current list", async () => {
    const a = await addLogo();
    const b = await addLogo();
    const stale = await del(`/api/admin/logos/${a.id}?rev=${a.rev + 1}`);
    expect(stale.status).toBe(409);
    expect(ids(((await stale.json()) as { current: L[] }).current)).toEqual([a.id, b.id]);
    expect((await del(`/api/admin/logos/${a.id}`)).status).toBe(400);
    expect((await del(`/api/admin/logos/${a.id}?rev=${a.rev}`, { origin: "https://evil.example" })).status).toBe(403);
    const ok = await del(`/api/admin/logos/${a.id}?rev=${a.rev}`);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ deleted: a.id });
    expect(ids(await list())).toEqual([b.id]);
    expect((await env.DB.prepare("SELECT state FROM logos WHERE id = ?").bind(a.id).first())!.state).toBe("deleted");
    // gone: a second delete is stale
    expect((await del(`/api/admin/logos/${a.id}?rev=${a.rev + 1}`)).status).toBe(409);
    expect(await audits("logo.delete")).toBe(1);
    // a new one is appended after the remaining one
    expect((await addLogo()).position).toBe(1);
  });
});

describe("order", () => {
  const order = (items: { id: string; rev: number }[], init = {}) => put("/api/admin/logos/order", { items }, init);

  it("reorders every logo in one batch, bumping each rev", async () => {
    const [a, b, c] = [await addLogo(), await addLogo(), await addLogo()];
    const r = await order([c, a, b].map((l) => ({ id: l.id, rev: l.rev })));
    expect(r.status).toBe(200);
    const now = ((await r.json()) as { logos: L[] }).logos;
    expect(ids(now)).toEqual([c.id, a.id, b.id]);
    expect(now.map((l) => l.rev)).toEqual([2, 2, 2]);
    expect(ids(await list())).toEqual([c.id, a.id, b.id]);
    expect(await audits("logo.order")).toBe(1);
  });

  it("a stale rev is a 409 and NOTHING moves (all or nothing)", async () => {
    const [a, b, c] = [await addLogo(), await addLogo(), await addLogo()];
    const before = await list();
    const r = await order([
      { id: c.id, rev: c.rev }, { id: b.id, rev: b.rev + 5 }, { id: a.id, rev: a.rev },
    ]);
    expect(r.status).toBe(409);
    expect(ids(((await r.json()) as { current: L[] }).current)).toEqual([a.id, b.id, c.id]);
    expect(await list()).toEqual(before);
    expect(await audits("logo.order")).toBe(0);
  });

  it("refuses an incomplete list, a duplicate, an unknown id, a bad body and a cross-origin write", async () => {
    const [a, b] = [await addLogo(), await addLogo()];
    expect((await order([{ id: a.id, rev: a.rev }])).status).toBe(400);
    expect((await order([{ id: a.id, rev: a.rev }, { id: a.id, rev: a.rev }])).status).toBe(400);
    expect((await order([{ id: a.id, rev: a.rev }, { id: "nope", rev: 1 }])).status).toBe(400);
    expect((await put("/api/admin/logos/order", { items: "x" })).status).toBe(400);
    const bad = await order([b, a].map((l) => ({ id: l.id, rev: l.rev })), { origin: "https://evil.example" });
    expect(bad.status).toBe(403);
    expect(ids(await list())).toEqual([a.id, b.id]);
  });
});

describe("publish, content shape, history, discard", () => {
  it("no logos: the published content has no logos key and is the empty store", async () => {
    const c = await content();
    expect(c).toEqual({ rev: 0, text: {}, slots: {}, gallery: [], rings: {} });
    expect("logos" in c).toBe(false);
    expect("clients" in c).toBe(false);
  });

  it("a draft logo is a change; nothing shows until publish, then /api/content lists them in order", async () => {
    const a = await addLogo("a.png", 100, 50);
    const b = await addLogo("b.png", 80, 80);
    expect((await changes()).changes).toEqual(
      [{ section: "logos", id: a.id }, { section: "logos", id: b.id }].sort((x, y) => (x.id < y.id ? -1 : 1)),
    );
    expect((await content()).logos).toBeUndefined();

    await publish();
    const c = await content();
    expect(c.logos).toEqual([
      { id: a.id, key: a.key, w: 100, h: 50 },
      { id: b.id, key: b.key, w: 80, h: 80 },
    ]);
    expect((await changes()).changes).toEqual([]);
    expect((await list()).every((l) => l.published && !l.changed)).toBe(true);
    const row = await env.DB.prepare("SELECT published_json AS v FROM logos WHERE id = ?").bind(b.id).first<{ v: string }>();
    expect(JSON.parse(row!.v)).toEqual({ id: b.id, key: b.key, w: 80, h: 80, position: 1 });
    // the draft read model carries the same list plus locks
    const d = (await (await call("/api/admin/content")).json()) as { logos: unknown[]; locks: { logos: Record<string, number> } };
    expect(d.logos).toEqual(c.logos);
    expect(d.locks.logos).toEqual({ [a.id]: 1, [b.id]: 1 });
  });

  it("a reorder and a removal are changes; publishing them updates the strip; the last removal drops the key again", async () => {
    const [a, b, c] = [await addLogo(), await addLogo(), await addLogo()];
    await publish();
    const now = await list();
    await put("/api/admin/logos/order", { items: [c, a, b].map((l) => ({ id: l.id, rev: now.find((n) => n.id === l.id)!.rev })) });
    const ch = (await changes()).changes;
    expect(ch.every((x) => x.section === "logos")).toBe(true);
    expect(ch.map((x) => x.id).sort()).toEqual([a.id, b.id, c.id].sort());
    await publish();
    expect(ids((await content()).logos)).toEqual([c.id, a.id, b.id]);

    // remove one: only that one is a change
    const cur = await list();
    await del(`/api/admin/logos/${a.id}?rev=${cur.find((l) => l.id === a.id)!.rev}`);
    expect((await changes()).changes).toEqual([{ section: "logos", id: a.id }]);
    await publish();
    expect(ids((await content()).logos)).toEqual([c.id, b.id]);

    // remove the rest: the key is gone, the content is the empty store again
    for (const l of await list()) await del(`/api/admin/logos/${l.id}?rev=${l.rev}`);
    await publish();
    const c2 = await content();
    expect("logos" in c2).toBe(false);
    expect(c2).toMatchObject({ text: {}, slots: {}, gallery: [], rings: {} });
  });

  it("restore brings back that revision's logos (and stages later ones as removed)", async () => {
    const a = await addLogo("a.png", 10, 10);
    const b = await addLogo("b.png", 20, 20);
    const r1 = (await publish()).rev;
    const c = await addLogo("c.png", 30, 30);
    const cur = await list();
    await del(`/api/admin/logos/${a.id}?rev=${cur.find((l) => l.id === a.id)!.rev}`);
    await publish();
    expect(ids((await content()).logos)).toEqual([b.id, c.id]);

    const res = await post(`/api/admin/revisions/${r1}/restore`, {});
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ restored: r1, skipped: [] });
    // the draft is revision 1's list; live is untouched until publish
    expect((await list()).map((l) => [l.id, l.key, l.w, l.h])).toEqual([
      [a.id, a.key, 10, 10], [b.id, b.key, 20, 20],
    ]);
    expect(ids((await content()).logos)).toEqual([b.id, c.id]);
    expect((await env.DB.prepare("SELECT state FROM logos WHERE id = ?").bind(c.id).first())!.state).toBe("deleted");
    await publish();
    expect(ids((await content()).logos)).toEqual([a.id, b.id]);
  });

  it("restoring a revision made before logos existed stages every logo as removed", async () => {
    await env.DB.prepare("UPDATE meta SET v = (SELECT CAST(coalesce(max(id), 0) AS TEXT) FROM revisions) WHERE k = 'publish_rev'").run();
    const base = (await env.DB.prepare("SELECT CAST(v AS INTEGER) AS n FROM meta WHERE k = 'publish_rev'").first<{ n: number }>())!.n;
    await env.DB.prepare("INSERT INTO revisions (id, published_by, snapshot_json) VALUES (?, 'a@b.c', ?)")
      .bind(base + 1, JSON.stringify({ rev: base + 1, text: {}, slots: {}, gallery: [], rings: {}, clients: [] }))
      .run();
    await env.DB.prepare("UPDATE meta SET v = ? WHERE k = 'publish_rev'").bind(String(base + 1)).run();
    await addLogo();
    expect((await post(`/api/admin/revisions/${base + 1}/restore`, {})).status).toBe(200);
    expect(await list()).toEqual([]);
  });

  it("discard drops unpublished logo changes and restores the live strip", async () => {
    const a = await addLogo();
    const b = await addLogo();
    await publish();
    const live = await content();
    const cur = await list();
    const aRev = cur.find((l) => l.id === a.id)!.rev;
    await del(`/api/admin/logos/${a.id}?rev=${aRev}`);
    const c = await addLogo();
    expect((await changes()).changes.map((x) => x.id).sort()).toEqual([a.id, c.id].sort());

    const r = await post("/api/admin/discard", { token: (await changes()).token });
    expect(r.status).toBe(200);
    expect((await changes()).changes).toEqual([]);
    expect(ids(await list())).toEqual([a.id, b.id]);
    expect(await content()).toEqual(live);
    expect((await env.DB.prepare("SELECT state FROM logos WHERE id = ?").bind(c.id).first())!.state).toBe("deleted");
    // a save holding the pre-discard rev is stale
    expect((await del(`/api/admin/logos/${a.id}?rev=${aRev + 1}`)).status).toBe(409);
  });

  it("?client=anything is ignored: /library renders as plain /library", async () => {
    const a = await addLogo();
    await publish();
    const get = (p: string) => worker.fetch(new Request("https://aliphcreative.com" + p), env as never, createExecutionContext());
    const plain = await get("/library");
    const withClient = await get(`/library?client=${a.id}`);
    expect(withClient.status).toBe(plain.status);
    expect(withClient.headers.get("etag")).toBe(plain.headers.get("etag"));
    expect(await withClient.text()).toBe(await plain.text());
  });
});
