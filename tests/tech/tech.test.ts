// Tech solutions profiles (migration 0005, worker/src/tech): the seed and the
// table's constraints, the admin API (validation, rev locks, Access, order,
// upload), draft → publish → public content and pages, history and discard,
// and the merge that turns the published list back into main.js's PROJECTS.
import { createExecutionContext, env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import worker from "../../worker/src/index";
import {
  DEFAULT_TECH, isEmpty, normTech, techFromProject, techPublishedJson, type Snapshot, type TechProfile,
} from "../../worker/src/store";
import { validateTech, validTechUrl } from "../../worker/src/validate";
import { mergeContent, projectRow } from "../../worker/src/shared/merge.mjs";
import defaults from "../../worker/src/generated/defaults.json";
import { auditFloor, call, del, installAccess, post, put, resetTech, uninstallAccess } from "../gallery/helpers";

beforeEach(async () => {
  await installAccess(); // clears the content tables and puts the tech seed back
  // revisions is append-only (a trigger refuses DELETE): continue numbering after the last one
  await env.DB.prepare("UPDATE meta SET v = (SELECT CAST(COALESCE(MAX(id), 0) AS TEXT) FROM revisions) WHERE k = 'publish_rev'").run();
});
afterEach(async () => {
  uninstallAccess();
  await resetTech();
});

const SEED_IDS = ["al-baydar", "queens-retreat", "seeko-seeko"];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const PNG = (() => {
  const b = new Uint8Array(64);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return b;
})();
const WEBP = (() => {
  const b = new Uint8Array(64);
  b.set([...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBP")]);
  return b;
})();
const SVG = new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`);

interface T extends TechProfile {
  position: number;
  rev: number;
  published: boolean;
  changed: boolean;
  previews: { cover: string; shots: string[] };
}
const list = async () => ((await (await call("/api/admin/tech")).json()) as { tech: T[] }).tech;
const content = async () => (await (await call("/api/content")).json()) as Snapshot;
const changes = async () =>
  (await (await call("/api/admin/changes")).json()) as { token: string; changes: { section: string; id: string; page?: string }[] };
async function publish() {
  const r = await post("/api/admin/publish", { token: (await changes()).token });
  expect(r.status).toBe(200);
  return (await r.json()) as { rev: number; changed: { section: string; id: string }[] };
}
const upload = (body: Uint8Array, name = "Shot One.png", init: { origin?: string | null } = {}) =>
  call("/api/admin/tech/upload", { method: "POST", body, headers: { "x-file-name": name }, ...init });
async function uploaded(name = "shot.png", body = PNG): Promise<string> {
  const r = await upload(body, name);
  expect(r.status).toBe(201);
  return ((await r.json()) as { key: string }).key;
}
const page = async (path: string) =>
  (await worker.fetch(new Request("https://aliphcreative.com" + path), env as never, createExecutionContext())).text();
const asset = async (file: string) => (await env.ASSETS.fetch(`https://aliphcreative.com/${file}`)).text();
const between = (html: string, name: string) =>
  html.slice(html.indexOf(`<!-- @static:${name} -->`), html.indexOf(`<!-- @/static:${name} -->`));
const audits = async (action: string) =>
  (await env.DB.prepare("SELECT target FROM audit WHERE id > ? AND action = ?").bind(auditFloor, action).all()).results.length;

/** A valid new profile body. */
const body = (over: Record<string, unknown> = {}) => ({
  name: { en: "Field Notes", ar: "ملاحظات ميدانية" },
  tagline: { en: "Website · Booking", ar: "موقع · حجز" },
  desc: { en: "A short line.", ar: "سطر قصير." },
  body: { en: "The long description.\nSecond paragraph.", ar: "الوصف الطويل." },
  type: "portfolio",
  url: "https://fieldnotes.example.com/",
  date: "2026-10",
  cover: "",
  shots: [],
  ...over,
});
async function create(over: Record<string, unknown> = {}): Promise<T> {
  const r = await post("/api/admin/tech", body(over));
  expect(r.status, JSON.stringify(await r.clone().json())).toBe(201);
  return ((await r.json()) as { profile: T }).profile;
}

describe("migration 0005: the seed and the constraints", () => {
  it("seeds the three built-in profiles, published, in the library's order, equal to main.js PROJECTS", async () => {
    const rows = await list();
    expect(rows.map((t) => t.id)).toEqual(SEED_IDS);
    expect(rows.map(({ position, rev, published, changed, previews: _p, ...t }) => [t, position, rev, published, changed])).toEqual(
      DEFAULT_TECH.map((t, i) => [normTech(t), i, 1, true, false]),
    );
    const pub = await env.DB.prepare("SELECT id, published_json AS v FROM tech ORDER BY position").all<{ id: string; v: string }>();
    expect(pub.results.map((r) => r.v)).toEqual(DEFAULT_TECH.map((t, i) => techPublishedJson(t, i)));
    expect(rows[0].previews).toEqual({ cover: "/assets/shots/al-baydar-cover.webp", shots: rows[0].shots });
  });

  it("the seed equals the defaults, so the store stays empty: no tech key, no change, pages untouched", async () => {
    const pub = await content();
    expect(pub.tech).toBeUndefined();
    expect(isEmpty(pub)).toBe(true);
    expect((await changes()).changes).toEqual([]);
    expect(await page("/library")).toBe(await asset("library.html"));
    expect(await page("/")).toBe(await asset("index.html"));
  });

  it("every built-in profile passes validateTech", () => {
    for (const t of DEFAULT_TECH) expect(validateTech(t)).toEqual({ ok: true, value: normTech(t) });
  });

  it("refuses a bad type, url scheme, image ref, date, shots list or empty name (CHECK)", async () => {
    const ins = (cols: Record<string, unknown>) => {
      const c = { id: "chk", name_ar: "س", name_en: "N", type: "site", created_by: "t", updated_by: "t", ...cols };
      const keys = Object.keys(c);
      return env.DB.prepare(`INSERT INTO tech (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`)
        .bind(...Object.values(c))
        .run();
    };
    for (const bad of [
      { type: "blog" }, { url: "javascript:alert(1)" }, { url: "ftp://x.y" }, { url: "https://" + "a".repeat(500) },
      { cover: "https://evil.example/x.png" }, { cover: "/assets/media/x.webp" }, { date: "2026-13-01" }, { date: "26-01" },
      { shots_json: "{}" }, { shots_json: "not json" }, { shots_json: JSON.stringify(Array(13).fill("admin/tech/a.png")) },
      { name_en: "" }, { name_ar: "   " }, { name_en: "x".repeat(121) }, { body_ar: "x".repeat(4001) },
      { state: "hidden" }, { id: "bad id" }, { published_json: "{bad" },
    ]) {
      await expect(ins(bad), JSON.stringify(bad)).rejects.toThrow(/CHECK|constraint/i);
    }
    await ins({ url: "https://ok.example", cover: "admin/tech/abc-x.png", shots_json: '["admin/tech/abc-x.png"]', date: "2026-01" });
    await env.DB.prepare("DELETE FROM tech WHERE id = 'chk'").run();
  });
});

describe("validation", () => {
  it("links: http(s) only, a host, no credentials, no spaces or markup", () => {
    for (const ok of ["", "https://a.example", "http://a.example/x?y=1#z", "https://sub.a.example:8443/p"]) {
      expect(validTechUrl(ok).ok, ok).toBe(true);
    }
    for (const bad of [
      "javascript:alert(1)", "JAVASCRIPT:alert(1)", "data:text/html,x", "ftp://a.example", "//a.example", "a.example",
      "https://", "https://localhost", "https://u:p@a.example", "https://a.example/ x", 'https://a.example/"><script>',
      "https://a.example/\n", "https://a.example/" + "x".repeat(500), 42,
    ]) {
      expect(validTechUrl(bad).ok, String(bad)).toBe(false);
    }
  });

  it("the API refuses bad bodies with a field to show; nothing is written", async () => {
    const before = await list();
    const key = await uploaded();
    const cases: [Record<string, unknown>, string][] = [
      [{ url: "javascript:alert(1)" }, "url"],
      [{ url: "ftp://files.example.com" }, "url"],
      [{ name: { en: "", ar: "س" } }, "name.en"],
      [{ name: { en: "x".repeat(121), ar: "س" } }, "name.en"],
      [{ name: { en: "A <b>", ar: "س" } }, "name.en"],
      [{ tagline: { en: 'say "hi"', ar: "" } }, "tagline.en"],
      [{ tagline: { en: "two\nlines", ar: "" } }, "tagline.en"],
      [{ body: { en: "x".repeat(4001), ar: "" } }, "body.en"],
      [{ desc: { en: "x".repeat(301), ar: "" } }, "desc.en"],
      [{ name: { en: "N", ar: "س", fr: "n" } }, "name.fr"],
      [{ type: "blog" }, "type"],
      [{ date: "2026-1" }, "date"],
      [{ cover: "admin/logos/abc.png" }, "cover"],
      [{ cover: "https://media.aliphcreative.com/admin/tech/x.png" }, "cover"],
      [{ cover: "/assets/shots/not-a-seed.webp" }, "cover"],
      [{ cover: "admin/tech/never-uploaded.png" }, "cover"],
      [{ shots: [key, key] }, "shots.1"],
      [{ shots: Array.from({ length: 13 }, (_, i) => `/assets/shots/al-baydar-${(i % 5) + 1}.webp`) }, "shots"],
      [{ shots: "admin/tech/x.png" }, "shots"],
      [{ id: "mine" }, "id"],
      [{ extra: 1 }, "extra"],
    ];
    for (const [over, field] of cases) {
      const r = await post("/api/admin/tech", body(over));
      expect(r.status, JSON.stringify(over).slice(0, 80)).toBe(400);
      expect(((await r.json()) as { field?: string }).field, JSON.stringify(over).slice(0, 80)).toBe(field);
    }
    expect((await post("/api/admin/tech", "nope" as never)).status).toBe(400);
    expect(await list()).toEqual(before);
  });

  it("needs Access: no token is a 403 on every tech route, before anything runs", async () => {
    const anon = (path: string, init: RequestInit = {}) =>
      worker.fetch(new Request("https://aliphcreative.com" + path, init), env as never, createExecutionContext());
    for (const [path, method] of [
      ["/api/admin/tech", "GET"], ["/api/admin/tech", "POST"], ["/api/admin/tech/upload", "POST"],
      ["/api/admin/tech/order", "PUT"], ["/api/admin/tech/al-baydar", "PUT"], ["/api/admin/tech/al-baydar?rev=1", "DELETE"],
    ]) {
      const r = await anon(path, { method, headers: { origin: "https://aliphcreative.com" }, body: method === "GET" || method === "DELETE" ? undefined : "{}" });
      expect(r.status, `${method} ${path}`).toBe(403);
    }
    expect((await list()).map((t) => t.rev)).toEqual([1, 1, 1]);
  });

  it("a cross-origin write is refused", async () => {
    expect((await post("/api/admin/tech", body(), { origin: "https://evil.example" })).status).toBe(403);
    expect((await upload(PNG, "x.png", { origin: null })).status).toBe(403);
  });
});

describe("upload", () => {
  it("png and webp land under admin/tech/ with the sniffed type; the preview route serves them", async () => {
    for (const [b, type, ext] of [[PNG, "image/png", "png"], [WEBP, "image/webp", "webp"]] as const) {
      const r = await upload(b, "Screen Shot.exe");
      expect(r.status).toBe(201);
      const j = (await r.json()) as { key: string; url: string; preview: string; type: string };
      expect(j.key).toMatch(new RegExp(`^admin/tech/[a-z0-9]{6}-screen-shot\\.${ext}$`));
      expect(j.type).toBe(type);
      expect(j.url).toBe(`https://media.aliphcreative.com/${j.key}`);
      expect(j.preview).toBe(`/api/admin/media/${j.key}`);
      const g = await call(j.preview);
      expect(g.status).toBe(200);
      expect(g.headers.get("content-type")).toBe(type);
    }
    expect(await audits("tech.upload")).toBe(2);
  });

  it("svg and anything else is a 415, over 25 MB a 413; nothing stored", async () => {
    const r = await upload(SVG, "x.svg");
    expect(r.status).toBe(415);
    const big = await call("/api/admin/tech/upload", {
      method: "POST", body: PNG, headers: { "content-length": String(25 * 1024 * 1024 + 1), "x-file-name": "big.png" },
    }).catch(() => null);
    // workerd may refuse a body shorter than its declared length before the Worker sees it; either way nothing lands
    if (big) expect([400, 413]).toContain(big.status);
    expect((await env.MEDIA_BUCKET.list({ prefix: "admin/tech/" })).objects).toEqual([]);
  });
});

describe("create / update / delete / order", () => {
  it("creates appended last with a server-made id; a draft until publish", async () => {
    const cover = await uploaded("cover.png");
    const s1 = await uploaded("one.png");
    const t = await create({ cover, shots: [s1, "/assets/shots/al-baydar-2.webp"] });
    expect(t.id).toMatch(/^tech-[a-z0-9]{6}$/);
    expect(t).toMatchObject({ position: 3, rev: 1, published: false, changed: true, cover, type: "portfolio" });
    expect(t.previews).toEqual({ cover: `/api/admin/media/${cover}`, shots: [`/api/admin/media/${s1}`, "/assets/shots/al-baydar-2.webp"] });
    expect((await list()).map((x) => x.id)).toEqual([...SEED_IDS, t.id]);
    expect((await changes()).changes).toEqual([{ section: "tech", id: t.id, page: "library" }]);
    expect((await content()).tech).toBeUndefined(); // nothing live yet
    expect(await audits("tech.create")).toBe(1);
  });

  it("update replaces every field under the rev lock; a stale rev is a 409 with the current list; unknown id 404", async () => {
    const t = await create();
    const r = await put(`/api/admin/tech/${t.id}`, { ...body({ type: "app", url: "", date: "" }), rev: t.rev });
    expect(r.status).toBe(200);
    const u = ((await r.json()) as { profile: T }).profile;
    expect(u).toMatchObject({ id: t.id, rev: 2, type: "app", url: "", date: "" });
    const stale = await put(`/api/admin/tech/${t.id}`, { ...body(), rev: 1 });
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as { current: T[] }).current.find((x) => x.id === t.id)!.rev).toBe(2);
    expect((await put(`/api/admin/tech/nope`, { ...body(), rev: 1 })).status).toBe(404);
    expect((await put(`/api/admin/tech/${t.id}`, body())).status).toBe(400); // no rev
    // a field left out is emptied
    const r3 = await put(`/api/admin/tech/${t.id}`, { name: { en: "Only", ar: "فقط" }, type: "other", rev: 2 });
    expect(((await r3.json()) as { profile: T }).profile).toMatchObject({ tagline: { ar: "", en: "" }, url: "", shots: [] });
    expect(await audits("tech.update")).toBe(2);
  });

  it("editing a seeded profile is a change; its rev guards it", async () => {
    const [a] = await list();
    const edited = { ...a, tagline: { ...a.tagline, en: "Invitation · RSVP" } };
    const { id: _i, position: _p, rev: _r, published: _pu, changed: _c, previews: _pv, ...fields } = edited;
    expect((await put(`/api/admin/tech/${a.id}`, { ...fields, rev: a.rev })).status).toBe(200);
    expect((await list())[0]).toMatchObject({ changed: true, published: true, rev: 2 });
    expect((await changes()).changes).toEqual([{ section: "tech", id: a.id, page: "library" }]);
  });

  it("delete stages the removal; a stale rev is a 409; a removed profile is a 404", async () => {
    const [a] = await list();
    expect((await del(`/api/admin/tech/${a.id}?rev=9`)).status).toBe(409);
    expect((await del(`/api/admin/tech/${a.id}?rev=x`)).status).toBe(400);
    expect((await del(`/api/admin/tech/${a.id}?rev=${a.rev}`)).status).toBe(200);
    expect((await list()).map((t) => t.id)).toEqual(SEED_IDS.slice(1));
    expect((await env.DB.prepare("SELECT state FROM tech WHERE id = ?").bind(a.id).first())!.state).toBe("deleted");
    expect((await del(`/api/admin/tech/${a.id}?rev=2`)).status).toBe(404);
    expect((await changes()).changes).toEqual([{ section: "tech", id: a.id, page: "library" }]);
  });

  it("order: every profile, all or nothing; stale is a 409 and nothing moves", async () => {
    const cur = await list();
    const items = (ids: string[]) => ids.map((id) => ({ id, rev: cur.find((t) => t.id === id)!.rev }));
    expect((await put("/api/admin/tech/order", { items: items(["seeko-seeko", "al-baydar"]) })).status).toBe(400);
    expect((await put("/api/admin/tech/order", { items: items(["seeko-seeko", "seeko-seeko", "al-baydar"]) })).status).toBe(400);
    expect((await put("/api/admin/tech/order", { items: [...items(["seeko-seeko", "al-baydar"]), { id: "queens-retreat", rev: 7 }] })).status).toBe(409);
    expect((await list()).map((t) => t.id)).toEqual(SEED_IDS);
    const r = await put("/api/admin/tech/order", { items: items(["seeko-seeko", "al-baydar", "queens-retreat"]) });
    expect(r.status).toBe(200);
    const after = ((await r.json()) as { tech: T[] }).tech;
    expect(after.map((t) => [t.id, t.position, t.rev])).toEqual([["seeko-seeko", 0, 2], ["al-baydar", 1, 2], ["queens-retreat", 2, 2]]);
    // every one whose place among the common ids moved is a change (the logos rule)
    expect((await changes()).changes.map((c) => c.id).sort()).toEqual(["al-baydar", "queens-retreat", "seeko-seeko"]);
  });
});

describe("draft → publish → public", () => {
  it("a new profile goes live on publish: /api/content, the archive region, the JSON-LD and the home services block", async () => {
    const cover = await uploaded("cover.png");
    const t = await create({ cover, shots: [await uploaded("s1.png")], type: "system", name: { en: "Clinic System", ar: "نظام العيادة" } });
    expect(await page("/library")).toBe(await asset("library.html")); // a draft changes nothing public
    const p = await publish();
    expect(p.changed).toEqual([{ section: "tech", id: t.id, page: "library" }]);
    const pub = await content();
    expect(pub.tech!.map((x) => x.id)).toEqual([...SEED_IDS, t.id]);
    expect(pub.tech![3]).toEqual(normTech({ ...t }));
    expect((await list())[3]).toMatchObject({ published: true, changed: false });

    const lib = await page("/library");
    const archive = between(lib, "archive");
    expect(archive).toContain("<h4>نظام العيادة</h4>");
    expect(archive).toContain("أنظمة <span"); // its type's run, in Arabic
    expect(archive).toContain('href="https://fieldnotes.example.com/"');
    expect(between(lib, "ld")).toContain('"name": "نظام العيادة"');
    expect(between(lib, "ld")).toContain('"@type": "SoftwareApplication"');
    // the blob main.js merges carries the list
    expect(lib).toContain('"tech":[');
    const home = await page("/");
    expect(between(home, "services")).toContain("نظام العيادة");
  });

  it("order and removals publish; removing every profile publishes an empty list (no tech panel at all)", async () => {
    const cur = await list();
    const order = ["queens-retreat", "seeko-seeko", "al-baydar"];
    await put("/api/admin/tech/order", { items: order.map((id) => ({ id, rev: cur.find((t) => t.id === id)!.rev })) });
    await publish();
    expect((await content()).tech!.map((t) => t.id)).toEqual(order);
    const arch = between(await page("/library"), "archive");
    const at = (name: string) => arch.indexOf(`<h4>${name}</h4>`);
    expect(at("رتريت عودة الملكة")).toBeLessThan(at("سيكو سيكو: ليلة سينما"));
    expect(at("سيكو سيكو: ليلة سينما")).toBeLessThan(at("دعوة افتتاح البيدر"));

    for (const t of await list()) expect((await del(`/api/admin/tech/${t.id}?rev=${t.rev}`)).status).toBe(200);
    await publish();
    const pub = await content();
    expect(pub.tech).toEqual([]);
    expect(isEmpty(pub)).toBe(false);
    const lib = await page("/library");
    expect(between(lib, "archive")).not.toContain('data-cat="tech"');
    expect(between(lib, "ld")).toContain('"numberOfItems": 0');
    expect((await env.DB.prepare("SELECT count(*) AS n FROM tech WHERE published_json IS NOT NULL").first<{ n: number }>())!.n).toBe(0);
  });

  it("restoring a revision with no tech key (made before the table) brings back the built-in profiles: empty store again", async () => {
    const base = (await env.DB.prepare("SELECT CAST(v AS INTEGER) AS n FROM meta WHERE k = 'publish_rev'").first<{ n: number }>())!.n;
    await env.DB.prepare("INSERT INTO revisions (id, published_by, snapshot_json) VALUES (?, 'a@b.c', ?)")
      .bind(base + 1, JSON.stringify({ rev: base + 1, text: {}, slots: {}, gallery: [], rings: {} }))
      .run();
    await env.DB.prepare("UPDATE meta SET v = ? WHERE k = 'publish_rev'").bind(String(base + 1)).run();
    const [a] = await list();
    await del(`/api/admin/tech/${a.id}?rev=${a.rev}`);
    const t = await create();
    await publish();
    expect((await content()).tech!.length).toBe(3);

    const res = await post(`/api/admin/revisions/${base + 1}/restore`, {});
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ restored: base + 1, skipped: [] });
    expect((await list()).map((x) => x.id)).toEqual(SEED_IDS);
    expect((await env.DB.prepare("SELECT state FROM tech WHERE id = ?").bind(t.id).first())!.state).toBe("deleted");
    await publish();
    expect((await content()).tech).toBeUndefined();
    expect(await page("/library")).toBe(await asset("library.html"));
  });

  it("history restore brings back a revision's profiles and stages later ones as removed", async () => {
    const t = await create();
    const r1 = (await publish()).rev;
    const [a] = await list();
    await del(`/api/admin/tech/${a.id}?rev=${a.rev}`);
    const t2 = await create({ name: { en: "Later", ar: "لاحق" } });
    await publish();
    expect((await content()).tech!.map((x) => x.id)).toEqual([...SEED_IDS.slice(1), t.id, t2.id]);

    const res = await post(`/api/admin/revisions/${r1}/restore`, {});
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ restored: r1, skipped: [] });
    expect((await list()).map((x) => x.id)).toEqual([...SEED_IDS, t.id]);
    expect((await env.DB.prepare("SELECT state FROM tech WHERE id = ?").bind(t2.id).first())!.state).toBe("deleted");
    await publish();
    expect((await content()).tech!.map((x) => x.id)).toEqual([...SEED_IDS, t.id]);
  });

  it("History lists tech changes per revision", async () => {
    await create({ name: { en: "First", ar: "أول" } });
    await publish();
    const t = await create();
    const { rev } = await publish();
    const h = (await (await call("/api/admin/revisions?limit=1")).json()) as { id: number; changed: { section: string; id: string }[] }[];
    expect(h[0].id).toBe(rev);
    expect(h[0].changed).toEqual([{ section: "tech", id: t.id, page: "library" }]);
  });

  it("discard drops unpublished tech changes and restores the live list", async () => {
    const live = await content();
    const [a, b] = await list();
    await del(`/api/admin/tech/${a.id}?rev=${a.rev}`);
    const { id: _i, position: _p, rev: _r, published: _pu, changed: _c, previews: _pv, ...fb } = b;
    await put(`/api/admin/tech/${b.id}`, { ...fb, name: { ...b.name, en: "Renamed" }, rev: b.rev });
    const t = await create();
    expect((await changes()).changes.map((c) => c.id).sort()).toEqual([a.id, b.id, t.id].sort());
    const r = await post("/api/admin/discard", { token: (await changes()).token });
    expect(r.status).toBe(200);
    expect((await changes()).changes).toEqual([]);
    expect((await list()).map((x) => [x.id, x.name.en])).toEqual(DEFAULT_TECH.map((x) => [x.id, x.name.en]));
    expect(await content()).toEqual(live);
    expect((await env.DB.prepare("SELECT state FROM tech WHERE id = ?").bind(t.id).first())!.state).toBe("deleted");
    // a save holding a pre-discard rev is stale
    expect((await del(`/api/admin/tech/${b.id}?rev=${b.rev + 1}`)).status).toBe(409);
  });
});

describe("the merge (shared/merge.mjs) and main.js's PROJECTS", () => {
  const P = (defaults as unknown as { PROJECTS: Record<string, unknown>[] }).PROJECTS;

  it("projectRow(techFromProject(p)) gives back every built-in PROJECTS row exactly", () => {
    for (const p of P) expect(projectRow(techFromProject(p as never))).toEqual(p);
  });

  it("a snapshot tech list replaces the tech rows in order; an empty short line shows the tagline; no key = untouched", () => {
    const T = { PROJECTS: structuredClone(P) };
    const same = T.PROJECTS;
    mergeContent(T, { text: {} });
    expect(T.PROJECTS).toEqual(P);
    const t: TechProfile = { ...normTech(DEFAULT_TECH[2]), id: "tech-new", desc: { ar: "", en: "" }, type: "other", cover: "", shots: [] };
    mergeContent(T, { tech: [t, DEFAULT_TECH[0]] });
    expect(T.PROJECTS).toBe(same); // main.js's binding is const: the same array, spliced
    expect(T.PROJECTS.map((p) => p.id)).toEqual(["tech-new", "al-baydar"]);
    expect((T.PROJECTS[0] as { desc: unknown }).desc).toEqual(t.tagline);
    expect((T.PROJECTS[0] as { profile: { kind: string; cover: string } }).profile).toMatchObject({ kind: "other", cover: "" });
    mergeContent(T, { tech: [] });
    expect(T.PROJECTS).toEqual([]);
  });

  it("published_json is written once per change: an unchanged profile keeps its stored string", async () => {
    const before = await env.DB.prepare("SELECT id, published_json AS v, rev, updated_at FROM tech ORDER BY id").all();
    await create();
    await publish();
    const after = await env.DB.prepare("SELECT id, published_json AS v, rev, updated_at FROM tech WHERE id IN (?, ?, ?) ORDER BY id")
      .bind(...SEED_IDS)
      .all();
    expect(after.results).toEqual(before.results);
  });
});
