// A Worker code deploy changes the rendered markup, so the deployed version id
// is part of the page cache key and the browser ETag (cache.ts, render/text.ts).
import { describe, expect, it } from "vitest";
import { pageKey } from "../../worker/src/cache";
import { etagMatches, pageEtag } from "../../worker/src/render/text";

const ASSET = 'W/"abc123"';

describe("pageKey with a code version", () => {
  it("differs between version ids and is stable for the same id", () => {
    const a = pageKey("3.pub", "/about", ASSET, "ver-a");
    const b = pageKey("3.pub", "/about", ASSET, "ver-b");
    expect(a).not.toBe(b);
    expect(a).toBe(pageKey("3.pub", "/about", ASSET, "ver-a"));
  });
  it("keeps today's format when the id is missing or empty", () => {
    const today = `page/3.pub/about?a=${encodeURIComponent(ASSET)}`;
    expect(pageKey("3.pub", "/about", ASSET)).toBe(today);
    expect(pageKey("3.pub", "/about", ASSET, "")).toBe(today);
  });
  it("still returns null without a publish key or asset etag", () => {
    expect(pageKey(null, "/", ASSET, "v")).toBeNull();
    expect(pageKey("3.pub", "/", null, "v")).toBeNull();
  });
});

describe("pageEtag with a code version", () => {
  it("differs between version ids and is stable for the same id", () => {
    const a = pageEtag(ASSET, 3, "ver-a");
    expect(a).not.toBe(pageEtag(ASSET, 3, "ver-b"));
    expect(a).toBe(pageEtag(ASSET, 3, "ver-a"));
    expect(a).toMatch(/^W\/"[^"]+"$/);
  });
  it("keeps today's format when the id is missing or empty", () => {
    expect(pageEtag(ASSET, 3)).toBe('W/"abc123-r3"');
    expect(pageEtag(ASSET, 3, "")).toBe('W/"abc123-r3"');
    expect(pageEtag(null, 3)).toBe('W/"page-r3"');
  });
  it("etagMatches works on versioned etags, not across versions", () => {
    const a = pageEtag(ASSET, 3, "ver-a");
    expect(etagMatches(a, a)).toBe(true);
    expect(etagMatches(`"x", ${a}`, a)).toBe(true);
    expect(etagMatches(pageEtag(ASSET, 3, "ver-b"), a)).toBe(false);
  });
});
