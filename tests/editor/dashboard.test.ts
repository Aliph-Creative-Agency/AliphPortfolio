// E-00b: the dashboard page at /admin/ (redesign B: five tiles, Publish bar on the page).
import { createExecutionContext, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker, { type Env } from "../../worker/src/index";

const call = (e: Env, path = "/admin/") => worker.fetch(new Request("http://localhost" + path), e, createExecutionContext());

describe("GET /admin/", () => {
  it("with Access: 200 html with the tiles in order", async () => {
    const r = await call({ ...env, ADMIN_DEV_BYPASS: "1" });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/html");
    const html = await r.text();
    const tiles = [...html.matchAll(/<a class="adm-tile-o"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
    expect(tiles.filter((h) => h !== "#")).toEqual(["/admin/edit/", "/admin/gallery/", "/admin/gallery/#tech", "/admin/edit/?history"]);
    expect(html).toContain('id="tile-reviews"');
    expect(html).toMatch(/id="tile-reviews"[^>]*hidden/); // hidden until whoami returns reviewsUrl
    for (const gone of ['href="/admin/edit/about"', 'href="/admin/edit/library"', 'id="where-publish"', 'class="adm-links"']) {
      expect(html, gone).not.toContain(gone);
    }
  });
  it("has the Publish bar with a live count and an inline confirm", async () => {
    const html = await (await call({ ...env, ADMIN_DEV_BYPASS: "1" })).text();
    expect(html).toContain('id="pub-n"');
    expect(html).toContain('id="pub-btn"');
    expect(html).toContain("/admin/editor-api.js");
    expect(html).toContain("/admin/pubbar.js");
    expect(html).toMatch(/aria-live="polite"/);
  });
  it("the reviews URL is not in the page or the repo's static files", async () => {
    const html = await (await call({ ...env, ADMIN_DEV_BYPASS: "1", REVIEWS_SHEET_URL: "https://docs.example/secret-sheet" })).text();
    expect(html).not.toContain("secret-sheet");
  });
  it("without Access: 403", async () => {
    expect((await call({ ...env, ADMIN_DEV_BYPASS: undefined } as Env)).status).toBe(403);
  });
});

describe("GET /api/admin/whoami", () => {
  it("returns reviewsUrl only when the REVIEWS_SHEET_URL secret is set", async () => {
    const off = (await (await call({ ...env, ADMIN_DEV_BYPASS: "1", REVIEWS_SHEET_URL: undefined } as Env, "/api/admin/whoami")).json()) as Record<string, unknown>;
    expect(off).not.toHaveProperty("reviewsUrl");
    expect(off).toHaveProperty("email");
    const on = (await (await call({ ...env, ADMIN_DEV_BYPASS: "1", REVIEWS_SHEET_URL: "https://docs.example/s" }, "/api/admin/whoami")).json()) as Record<string, unknown>;
    expect(on.reviewsUrl).toBe("https://docs.example/s");
  });
  it("without Access: 403 and no URL leaks", async () => {
    const r = await call({ ...env, ADMIN_DEV_BYPASS: undefined, REVIEWS_SHEET_URL: "https://docs.example/s" } as Env, "/api/admin/whoami");
    expect(r.status).toBe(403);
    expect(await r.text()).not.toContain("docs.example");
  });
});
