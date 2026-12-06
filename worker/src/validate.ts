// Server-side validation of everything an admin can write, by the registry
// (worker/src/generated/registry.json) and the defaults it was generated
// from. Every write handler (editor team: text + slots; gallery team:
// gallery, rings, logos) runs its input through these BEFORE touching D1
// and answers a failure with `badRequest(result)` — a 400 the editor can show
// next to the field. worker/CONTENT_API.md "Validation" is the contract.
//
// Values are TEXT. The Worker escapes everything it injects (P-06), but main.js
// does NOT only set textContent: it builds markup from its tables with
// innerHTML (renderLibrary's fill(): the SUBCATS name) and writes I18N values
// into double-quoted attributes (aria-label on the lightbox and the thumbs,
// renderServiceSections). The boot merge feeds published values into those
// tables, so `<`, `>` and `"` are refused in every text value, alt and
// name (P-10a) instead of being escaped sink by sink; “ ” stand in for ".
// Also refused is what text cannot carry: control characters, and line breaks
// outside a `richline`.

import registry from "./generated/registry.json";
import defaults from "./generated/defaults.json";
import type { SlotValue, Pair, GalleryItem, Logo, TechProfile, TechType, BiText } from "./store";
import { DEFAULT_TECH, TECH_TYPE_IDS } from "./store";

export type Invalid = { ok: false; error: string; field?: string };
export type Valid<T> = { ok: true; value: T };
export type Result<T> = Valid<T> | Invalid;

const bad = (error: string, field?: string): Invalid => (field ? { ok: false, error, field } : { ok: false, error });
const good = <T>(value: T): Valid<T> => ({ ok: true, value });

export function badRequest(r: Invalid): Response {
  return new Response(JSON.stringify({ error: r.error, ...(r.field ? { field: r.field } : {}) }), {
    status: 400,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

/* ── text: I18N keys + fields ─────────────────────────────────────── */

export interface TextEntry {
  key: string;
  kind: "text" | "richline";
  locales: ("ar" | "en")[];
  minLength: number;
  maxLength: number;
}

const TEXT = new Map<string, TextEntry>();
for (const e of registry.text) {
  TEXT.set(e.key, { key: e.key, kind: e.kind as TextEntry["kind"], locales: ["ar", "en"], minLength: 0, maxLength: e.maxLength });
}
for (const e of registry.fields) {
  TEXT.set(e.key, {
    key: e.key,
    kind: e.kind as TextEntry["kind"],
    locales: e.locales as TextEntry["locales"],
    minLength: e.minLength,
    maxLength: e.maxLength,
  });
}

export const textEntry = (key: string): TextEntry | undefined => TEXT.get(key);

/* C0 controls and DEL, except \n (allowed in a richline only) */
const CONTROL = /[\u0000-\u0009\u000B-\u001F\u007F]/;
/* plain text in an attribute or a short label: no \n either */
const CONTROL_OR_NL = /[\u0000-\u001F\u007F]/;
/* what would make a value markup in main.js's innerHTML and double-quoted
   attribute sinks (P-10a). `'` and `&` stay: no sink is single-quoted, and an
   entity decodes to text. */
const MARKUP = /[<>"]/;
export const MARKUP_ERROR = "use “ ” instead of \"; no < or >";

/** A text value for (key, locale). `null` = reset to the default. */
export function validateText(key: unknown, locale: unknown, value: unknown): Result<string | null> {
  if (typeof key !== "string" || !TEXT.has(key)) return bad("unknown key", "key");
  const e = TEXT.get(key)!;
  if (typeof locale !== "string" || !(e.locales as string[]).includes(locale)) return bad("locale not editable", "locale");
  if (value === null) return good(null);
  if (typeof value !== "string") return bad("value must be a string or null", "value");
  if ((e.kind === "richline" ? CONTROL : CONTROL_OR_NL).test(value)) {
    return bad(e.kind === "richline" ? "control characters are not allowed" : "line breaks are not allowed here", "value");
  }
  if (MARKUP.test(value)) return bad(MARKUP_ERROR, "value");
  if (value.length < e.minLength) return bad("value is required", "value");
  if (value.length > e.maxLength) return bad(`longer than ${e.maxLength} characters`, "value");
  return good(value);
}

/* ── media slots ──────────────────────────────────────────────────── */

const SLOTS = new Map(registry.slots.map((s) => [s.id, s as { id: string; preview?: string }]));

/* the site's own bundle, or the media bucket's public host; no `..`, no
   query, no other origin */
const FILE = "[A-Za-z0-9][A-Za-z0-9._-]*";
const IMAGE = new RegExp(
  `^(assets/media/${FILE}|https://media\\.aliphcreative\\.com/(${FILE}/)*${FILE})\\.(webp|jpe?g|png|avif)$`,
);
const VIDEO = new RegExp(`^https://media\\.aliphcreative\\.com/(${FILE}/)*${FILE}\\.(mp4|webm)$`);
const isUrl = (re: RegExp, v: unknown) => typeof v === "string" && v.length <= 512 && !v.includes("..") && re.test(v);

export const ALT_MAX = 300;

function validateAlt(v: unknown, field: string): Result<Pair> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return bad("alt must be {ar?, en?}", field);
  const out: Pair = {};
  for (const [l, s] of Object.entries(v)) {
    if (l !== "ar" && l !== "en") return bad("unknown locale", `${field}.${l}`);
    if (typeof s !== "string" || CONTROL_OR_NL.test(s)) return bad("alt must be plain text", `${field}.${l}`);
    if (MARKUP.test(s)) return bad(MARKUP_ERROR, `${field}.${l}`);
    if (s.length > ALT_MAX) return bad(`longer than ${ALT_MAX} characters`, `${field}.${l}`);
    out[l] = s;
  }
  return good(out);
}

/** A slot override. `null` = reset to the markup's default. */
export function validateSlot(id: unknown, value: unknown): Result<SlotValue | null> {
  if (typeof id !== "string" || !SLOTS.has(id)) return bad("unknown slot", "slot");
  if (value === null) return good(null);
  if (typeof value !== "object" || Array.isArray(value)) return bad("value must be an object or null", "value");
  const slot = SLOTS.get(id)!;
  const out: SlotValue = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === "src" || (k === "poster" && slot.preview)) {
      if (!isUrl(IMAGE, v)) return bad("not an image under assets/media/ or media.aliphcreative.com", k);
      out[k] = v as string;
    } else if (k === "preview" && slot.preview) {
      if (!isUrl(VIDEO, v)) return bad("not an mp4/webm on media.aliphcreative.com", k);
      out.preview = v as string;
    } else if (k === "alt") {
      const a = validateAlt(v, "alt");
      if (!a.ok) return a;
      out.alt = a.value;
    } else {
      return bad("field not editable on this slot", k);
    }
  }
  if (Object.keys(out).length === 0) return bad("empty override; send null to reset", "value");
  return good(out);
}

/* ── rings ────────────────────────────────────────────────────────── */

type RingDefault = { f?: string; shot?: string };
const RINGS = defaults.RINGS as Record<string, RingDefault[]>;

/** A ring item's id: its MEDIA file name (`f`), or `shot` for the tech
 *  ring's site screenshots. */
export const ringItemId = (it: RingDefault): string => (it.f ?? it.shot) as string;

export const RING_MAX = 24;
const MEDIA_CAT = new Map((defaults.MEDIA as { f: string; c: string }[]).map((m) => [m.f, m.c]));
const MEDIA_VIDEO = new Set((defaults.MEDIA as { f: string; v?: number }[]).filter((m) => m.v).map((m) => m.f));

/** True for an id the ring may hold without a gallery lookup: one of its
 *  default items, or a MEDIA file of the same category. */
export function isDefaultRingItem(service: string, id: string): boolean {
  return (RINGS[service] || []).some((it) => ringItemId(it) === id) || MEDIA_CAT.get(id) === service;
}

/** A ring's draft list. `null` = reset to main.js's RINGS (staged as
 *  state 'deleted'). `isGalleryItem(id)` answers for uploads (an active
 *  gallery_items row of the same category), which only the caller can look up. */
export function validateRing(
  service: unknown,
  ids: unknown,
  isGalleryItem: (id: string) => boolean = () => false,
): Result<string[] | null> {
  if (typeof service !== "string" || !Object.hasOwn(RINGS, service)) return bad("unknown ring", "service");
  if (ids === null) return good(null);
  if (!Array.isArray(ids) || ids.length === 0) return bad("a ring needs at least one item; send null to reset", "items");
  if (ids.length > RING_MAX) return bad(`at most ${RING_MAX} items`, "items");
  const seen = new Set<string>();
  for (const [i, id] of ids.entries()) {
    if (typeof id !== "string" || seen.has(id)) return bad("ids must be distinct strings", `items.${i}`);
    if (!isDefaultRingItem(service, id) && !isGalleryItem(id)) return bad("unknown item", `items.${i}`);
    seen.add(id);
  }
  return good(ids as string[]);
}

/* ── gallery + logos ────────────────────────────────────────────── */

const CAT_IDS = new Set((defaults.CATS as { id: string }[]).map((c) => c.id).filter((id) => id !== "all"));
const SUBS = defaults.SUBCATS as Record<string, { id: string }[]>;
export const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/;

/** A gallery item as it would be stored (snapshot shape, CONTENT_API.md
 *  "Gallery"). An id that is not a MEDIA `f` is an upload and needs src + cat. */
export function validateGalleryItem(v: unknown): Result<GalleryItem> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return bad("item must be an object", "item");
  const it = v as Record<string, unknown>;
  if (typeof it.id !== "string" || !ID_RE.test(it.id)) return bad("bad id", "id");
  const isDefault = MEDIA_CAT.has(it.id);
  /* A video's src is the film main.js plays (data-film, the ring preview) and
     its poster the picture it shows; an image has a src and no poster. A
     default row is what MEDIA says it is; an upload is a video when it
     carries a poster (P-10b). */
  const isVideo = isDefault ? MEDIA_VIDEO.has(it.id) : it.poster !== undefined;
  const out: GalleryItem = { id: it.id };
  for (const [k, x] of Object.entries(it)) {
    switch (k) {
      case "id":
        break;
      case "src":
        if (isVideo && !isUrl(VIDEO, x)) return bad("a video's src must be an mp4/webm on media.aliphcreative.com", k);
        if (!isVideo && !isUrl(IMAGE, x)) {
          if (!isDefault && isUrl(VIDEO, x)) return bad("a video upload needs a poster", "poster");
          return bad("not an image under assets/media/ or media.aliphcreative.com", k);
        }
        out.src = x as string;
        break;
      case "poster":
        if (!isVideo) return bad("only a video has a poster", k);
        if (!isUrl(IMAGE, x)) return bad("not an image under assets/media/ or media.aliphcreative.com", k);
        out.poster = x as string;
        break;
      case "cat":
        if (typeof x !== "string" || !CAT_IDS.has(x)) return bad("unknown category", k);
        out.cat = x;
        break;
      case "sub":
        if (typeof x !== "string") return bad("unknown subcategory", k);
        out.sub = x;
        break;
      case "ratio":
        if (typeof x !== "number" || !(x > 0 && x <= 10)) return bad("ratio must be width/height in (0, 10]", k);
        out.ratio = x;
        break;
      case "date":
        if (typeof x !== "string" || !DATE_RE.test(x)) return bad("date must be YYYY-MM or YYYY-MM-DD", k);
        out.date = x;
        break;
      case "alt": {
        const a = validateAlt(x, "alt");
        if (!a.ok) return a;
        out.alt = a.value;
        break;
      }
      case "client": // client profiles are gone: an old revision's value is dropped, not refused
        break;
      case "hidden":
        if (typeof x !== "boolean") return bad("hidden must be a boolean", k);
        if (x) out.hidden = true;
        break;
      case "sort":
        if (typeof x !== "number" || !Number.isFinite(x)) return bad("sort must be a number", k);
        out.sort = x;
        break;
      default:
        return bad("unknown field", k);
    }
  }
  const cat = out.cat ?? (isDefault ? MEDIA_CAT.get(out.id) : undefined);
  if (!isDefault && (!out.src || !out.cat)) return bad("an upload needs src and cat", out.src ? "cat" : "src");
  if (out.sub !== undefined && !(SUBS[cat as string] || []).some((s) => s.id === out.sub)) {
    return bad("unknown subcategory for this category", "sub");
  }
  return good(out);
}

/** An uploaded logo's key (logos/upload.ts writes only these). */
export const LOGO_KEY_RE = /^admin\/logos\/[a-z0-9-]{1,60}\.(png|jpg|webp|avif)$/;
export const LOGO_DIM_MAX = 20000;

/** A logo as it is stored (snapshot shape, CONTENT_API.md "Logos"): id, the
 *  R2 key of an uploaded logo, and its pixel size. Other keys are ignored. */
export function validateLogo(v: unknown): Result<Logo> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return bad("logo must be an object", "logo");
  const l = v as { id?: unknown; key?: unknown; w?: unknown; h?: unknown };
  if (typeof l.id !== "string" || !ID_RE.test(l.id)) return bad("bad id", "id");
  if (typeof l.key !== "string" || !LOGO_KEY_RE.test(l.key)) return bad("not an uploaded logo key (admin/logos/…)", "key");
  for (const d of ["w", "h"] as const) {
    const n = l[d];
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > LOGO_DIM_MAX) {
      return bad(`${d} must be a whole number of pixels from 1 to ${LOGO_DIM_MAX}`, d);
    }
  }
  return good({ id: l.id, key: l.key, w: l.w as number, h: l.h as number });
}

/* ── tech solutions profiles ──────────────────────────────────────── */

/** An uploaded tech image's key (tech/upload.ts writes only these). */
export const TECH_KEY_RE = /^admin\/tech\/[a-z0-9-]{1,60}\.(png|jpg|webp|avif)$/;
/** The built-in profiles' own files (main.js PROJECTS): the only site paths a profile may name. */
export const TECH_SITE_REFS: ReadonlySet<string> = new Set(DEFAULT_TECH.flatMap((t) => [t.cover, ...t.shots].filter(Boolean)));
const SITE_REF_RE = /^\/assets\/shots\/[a-z0-9][a-z0-9-]{0,80}\.webp$/;
export const isTechRef = (v: unknown): v is string =>
  typeof v === "string" && (TECH_KEY_RE.test(v) || (SITE_REF_RE.test(v) && TECH_SITE_REFS.has(v)));

export const TECH_MAX = { name: 120, tagline: 200, desc: 300, body: 4000, url: 500, shots: 12 } as const;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const TECH_FIELDS = new Set(["id", "name", "tagline", "desc", "body", "type", "url", "date", "cover", "shots"]);

/** A link a visitor may be sent to: http(s) only, no credentials, no spaces or markup characters. */
export function validTechUrl(v: unknown): Result<string> {
  if (v === undefined || v === "") return good("");
  if (typeof v !== "string") return bad("the link must be text", "url");
  if (v.length > TECH_MAX.url) return bad(`longer than ${TECH_MAX.url} characters`, "url");
  if (/[\s<>"'`\\\u0000-\u001F\u007F]/.test(v)) return bad("the link has spaces or characters a link cannot carry", "url");
  if (!/^https?:\/\//i.test(v)) return bad("the link must start with https:// or http://", "url");
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return bad("not a valid link", "url");
  }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || !u.hostname || !u.hostname.includes(".")) {
    return bad("not a valid link", "url");
  }
  if (u.username || u.password) return bad("a link with a user name or password is not allowed", "url");
  return good(v);
}

function techText(v: unknown, field: string, min: number, max: number, lines: boolean): Result<BiText> {
  if (v === undefined) v = {};
  if (typeof v !== "object" || v === null || Array.isArray(v)) return bad(`${field} must be {ar, en}`, field);
  const out: BiText = { ar: "", en: "" };
  for (const [l, s] of Object.entries(v as Record<string, unknown>)) {
    if (l !== "ar" && l !== "en") return bad("unknown language", `${field}.${l}`);
    if (typeof s !== "string") return bad("must be text", `${field}.${l}`);
    out[l] = s;
  }
  for (const l of ["en", "ar"] as const) {
    const s = out[l];
    if ((lines ? CONTROL : CONTROL_OR_NL).test(s)) {
      return bad(lines ? "control characters are not allowed" : "line breaks are not allowed here", `${field}.${l}`);
    }
    if (MARKUP.test(s)) return bad(MARKUP_ERROR, `${field}.${l}`);
    if (s.trim().length < min) return bad("required", `${field}.${l}`);
    if (s.length > max) return bad(`longer than ${max} characters`, `${field}.${l}`);
  }
  return good(out);
}

/** A Tech solutions profile as it is stored (snapshot shape, CONTENT_API.md
 *  "Tech"). Missing optional fields are "" (or [] for shots); `type` and both
 *  names are required. `id` is checked only when present (the API makes it). */
export function validateTech(v: unknown): Result<TechProfile> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return bad("profile must be an object", "profile");
  const p = v as Record<string, unknown>;
  for (const k of Object.keys(p)) if (!TECH_FIELDS.has(k)) return bad("unknown field", k);
  if (p.id !== undefined && (typeof p.id !== "string" || !ID_RE.test(p.id) || p.id.length > 64)) return bad("bad id", "id");
  const name = techText(p.name, "name", 1, TECH_MAX.name, false);
  if (!name.ok) return name;
  const tagline = techText(p.tagline, "tagline", 0, TECH_MAX.tagline, false);
  if (!tagline.ok) return tagline;
  const desc = techText(p.desc, "desc", 0, TECH_MAX.desc, false);
  if (!desc.ok) return desc;
  const body = techText(p.body, "body", 0, TECH_MAX.body, true);
  if (!body.ok) return body;
  if (typeof p.type !== "string" || !(TECH_TYPE_IDS as readonly string[]).includes(p.type)) {
    return bad(`type must be one of ${TECH_TYPE_IDS.join(", ")}`, "type");
  }
  const url = validTechUrl(p.url);
  if (!url.ok) return url;
  const date = p.date ?? "";
  if (typeof date !== "string" || (date !== "" && !MONTH_RE.test(date))) return bad("date must be YYYY-MM", "date");
  const cover = p.cover ?? "";
  if (cover !== "" && !isTechRef(cover)) return bad("not an uploaded tech image (admin/tech/…)", "cover");
  const shots = p.shots ?? [];
  if (!Array.isArray(shots)) return bad("shots must be a list", "shots");
  if (shots.length > TECH_MAX.shots) return bad(`at most ${TECH_MAX.shots} screenshots`, "shots");
  const seen = new Set<string>();
  for (const [i, s] of shots.entries()) {
    if (!isTechRef(s)) return bad("not an uploaded tech image (admin/tech/…)", `shots.${i}`);
    if (seen.has(s)) return bad("listed twice", `shots.${i}`);
    seen.add(s);
  }
  return good({
    id: typeof p.id === "string" ? p.id : "",
    name: name.value,
    tagline: tagline.value,
    desc: desc.value,
    body: body.value,
    type: p.type as TechType,
    url: url.value,
    date,
    cover: cover as string,
    shots: shots as string[],
  });
}
