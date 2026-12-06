// The content store, read as ONE shape (worker/CONTENT_API.md "Snapshot").
//
// A snapshot holds only overrides and additions on top of main.js's tables
// (worker/src/generated/defaults.json); an empty one is today's site. The
// same shape comes out for both states:
//   published  what visitors get: text_values.published, slot_values.
//              published_json, and the published_json copy of every gallery
//              item / ring / logo that has one.
//   draft      what the site would be if it were published now: the draft
//              columns, minus rows staged for removal (state 'deleted'),
//              plus `locks` — every row's optimistic-lock rev, so the editor
//              can send the rev it read with each save.
// One D1 batch per read (one round trip), no per-row queries.

import defaults from "./generated/defaults.json";

export type State = "published" | "draft";

/** One string per locale; a locale is present only when it is overridden. */
export interface Pair {
  ar?: string;
  en?: string;
}

/** A media slot's override (CONTENT_API.md "Slots"). */
export interface SlotValue {
  src?: string;
  poster?: string;
  preview?: string;
  alt?: Pair;
}

/** A gallery piece: an override of a MEDIA entry (id = its `f`) or an upload. */
export interface GalleryItem {
  id: string;
  src?: string;
  poster?: string;
  cat?: string;
  sub?: string;
  ratio?: number;
  date?: string;
  alt?: Pair;
  hidden?: true;
  sort?: number;
}

/** A client logo on the /library strip (migration 0004; CONTENT_API.md
 *  "Logos"). `key` is the R2 object key (admin/logos/…), `w` × `h` the
 *  image's pixel size. The strip's order is the array's order. */
export interface Logo {
  id: string;
  key: string;
  w: number;
  h: number;
}

/** Both languages of one Tech solutions field ("" = empty). */
export interface BiText {
  ar: string;
  en: string;
}

/** The profile types, in the dashboard's order (shared/regions.mjs TECH_TYPES has their words). */
export const TECH_TYPE_IDS = ["site", "app", "portfolio", "system", "other"] as const;
export type TechType = (typeof TECH_TYPE_IDS)[number];

/** A Tech solutions profile (migration 0005; CONTENT_API.md "Tech"). `body`
 *  is the profile's description, `desc` its one-line summary ("" = the
 *  tagline stands in). `cover` and every `shots` entry is an image ref: an R2
 *  key admin/tech/… (an upload) or a site path /assets/shots/… (the built-in
 *  profiles' files). "" = no cover / no link / no date. */
export interface TechProfile {
  id: string;
  name: BiText;
  tagline: BiText;
  desc: BiText;
  body: BiText;
  type: TechType;
  url: string;
  /** YYYY-MM or "" */
  date: string;
  cover: string;
  shots: string[];
}

/** Optimistic-lock revs of every row that exists (draft snapshots only). */
export interface Locks {
  text: Record<string, { ar?: number; en?: number }>;
  slots: Record<string, number>;
  gallery: Record<string, number>;
  rings: Record<string, number>;
  logos: Record<string, number>;
  tech: Record<string, number>;
}

export interface Snapshot {
  /** meta.publish_rev: 0 = nothing ever published. */
  rev: number;
  text: Record<string, Pair>;
  slots: Record<string, SlotValue>;
  gallery: GalleryItem[];
  /** service → ring item ids, in ring order (CONTENT_API.md "Rings"). */
  rings: Record<string, string[]>;
  /** the client logos strip, in order; present ONLY when there is at least
   *  one, so a store with none serves exactly what it did before logos. */
  logos?: Logo[];
  /** the Tech solutions profiles, in the dashboard's order; present ONLY when
   *  they differ from main.js's PROJECTS (DEFAULT_TECH), so a store whose
   *  profiles are still the built-in three serves exactly what it did before
   *  the table existed. [] = every profile removed. */
  tech?: TechProfile[];
  locks?: Locks;
}

export const emptySnapshot = (rev = 0): Snapshot => ({ rev, text: {}, slots: {}, gallery: [], rings: {} });

/** True when the snapshot overrides nothing — serve the assets untouched. */
export function isEmpty(s: Snapshot): boolean {
  return (
    Object.keys(s.text).length === 0 &&
    Object.keys(s.slots).length === 0 &&
    s.gallery.length === 0 &&
    Object.keys(s.rings).length === 0 &&
    !s.logos?.length &&
    s.tech === undefined
  );
}

/* ── rows ─────────────────────────────────────────────────────────── */

export interface GalleryRow {
  id: string;
  src: string | null;
  poster: string | null;
  cat: string | null;
  sub: string | null;
  ratio: number | null;
  date: string | null;
  alt_ar: string | null;
  alt_en: string | null;
  hidden: number;
  sort: number | null;
}

/** A gallery row's draft columns as a snapshot item. publish() writes
 *  JSON.stringify(galleryItemFromRow(row)) into published_json, so both
 *  states come out identical for an unchanged row. NULL columns are left out
 *  (= keep the MEDIA default for an override). */
export function galleryItemFromRow(r: GalleryRow): GalleryItem {
  const it: GalleryItem = { id: r.id };
  if (r.src != null) it.src = r.src;
  if (r.poster != null) it.poster = r.poster;
  if (r.cat != null) it.cat = r.cat;
  if (r.sub != null) it.sub = r.sub;
  if (r.ratio != null) it.ratio = r.ratio;
  if (r.date != null) it.date = r.date;
  const alt: Pair = {};
  if (r.alt_ar != null) alt.ar = r.alt_ar;
  if (r.alt_en != null) alt.en = r.alt_en;
  if (alt.ar !== undefined || alt.en !== undefined) it.alt = alt;
    if (r.hidden === 1) it.hidden = true;
  if (r.sort != null) it.sort = r.sort;
  return it;
}

export interface LogoRow {
  id: string;
  key: string;
  w: number;
  h: number;
  position: number;
}

/** The draft columns every logo read selects, in LogoRow order. */
export const LOGO_COLS = "id, key, w, h, position";

/** A logo row as a snapshot logo (fixed key order: id, key, w, h). */
export const logoFromRow = (r: LogoRow): Logo => ({ id: r.id, key: r.key, w: r.w, h: r.h });

/** What publish() writes into logos.published_json: the logo plus its place
 *  on the strip. The snapshot's own array order carries the position, so
 *  readers strip it again (publishedLogos). */
export const logoPublishedJson = (l: Logo, position: number): string =>
  JSON.stringify({ id: l.id, key: l.key, w: l.w, h: l.h, position });

/** Published logo rows (published_json strings) as the snapshot array, in strip order. */
export function publishedLogos(rows: { id: string; v: string }[]): Logo[] {
  return rows
    .map((r) => ({ ...parse<Logo & { position: number }>(r.v), id: r.id }))
    .sort((x, y) => x.position - y.position || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))
    .map(({ id, key, w, h }) => ({ id, key, w, h }));
}

/* ── tech ─────────────────────────────────────────────────────────── */

export interface TechRow {
  id: string;
  name_ar: string;
  name_en: string;
  tagline_ar: string;
  tagline_en: string;
  desc_ar: string;
  desc_en: string;
  body_ar: string;
  body_en: string;
  type: string;
  url: string;
  date: string;
  cover: string;
  shots_json: string;
  position: number;
}

/** The draft columns every tech read selects, in TechRow order. */
export const TECH_COLS =
  "id, name_ar, name_en, tagline_ar, tagline_en, desc_ar, desc_en, body_ar, body_en, type, url, date, cover, shots_json, position";

const bi = (p: { ar?: unknown; en?: unknown } | null | undefined): BiText => ({
  ar: typeof p?.ar === "string" ? p.ar : "",
  en: typeof p?.en === "string" ? p.en : "",
});

/** A profile with its keys in the one fixed order (id, name, tagline, desc,
 *  body, type, url, date, cover, shots), so equal profiles stringify equal. */
export const normTech = (t: TechProfile): TechProfile => ({
  id: t.id,
  name: bi(t.name),
  tagline: bi(t.tagline),
  desc: bi(t.desc),
  body: bi(t.body),
  type: t.type,
  url: t.url ?? "",
  date: t.date ?? "",
  cover: t.cover ?? "",
  shots: Array.isArray(t.shots) ? [...t.shots] : [],
});

/** A tech row's draft columns as a snapshot profile. */
export function techFromRow(r: TechRow): TechProfile {
  let shots: string[] = [];
  try {
    const v = JSON.parse(r.shots_json) as unknown;
    if (Array.isArray(v)) shots = v.filter((x): x is string => typeof x === "string");
  } catch {
    /* the CHECK keeps it valid JSON; an unreadable list is no screenshots */
  }
  return normTech({
    id: r.id,
    name: { ar: r.name_ar, en: r.name_en },
    tagline: { ar: r.tagline_ar, en: r.tagline_en },
    desc: { ar: r.desc_ar, en: r.desc_en },
    body: { ar: r.body_ar, en: r.body_en },
    type: r.type as TechType,
    url: r.url,
    date: r.date,
    cover: r.cover,
    shots,
  });
}

/** What publish() writes into tech.published_json: the profile plus its place. */
export const techPublishedJson = (t: TechProfile, position: number): string => JSON.stringify({ ...normTech(t), position });

/** Published tech rows (published_json strings) as the profile list, in order. */
export function publishedTech(rows: { id: string; v: string }[]): TechProfile[] {
  return rows
    .map((r) => ({ ...parse<TechProfile & { position: number }>(r.v), id: r.id }))
    .sort((x, y) => x.position - y.position || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))
    .map((t) => normTech(t));
}

interface ProjectDefault {
  id: string;
  ar: string;
  en: string;
  date?: string;
  cat: string;
  desc?: { ar?: string; en?: string };
  profile?: { kind: string; url?: string; tagline?: BiText; body?: BiText; cover?: string; shots?: string[] };
}

/** A main.js PROJECTS row as a profile (the inverse of shared/merge.mjs projectRow). */
export const techFromProject = (p: ProjectDefault): TechProfile =>
  normTech({
    id: p.id,
    name: { ar: p.ar, en: p.en },
    tagline: bi(p.profile?.tagline),
    desc: bi(p.desc),
    body: bi(p.profile?.body),
    type: p.profile!.kind as TechType,
    url: p.profile?.url ?? "",
    date: p.date ?? "",
    cover: p.profile?.cover ?? "",
    shots: p.profile?.shots ?? [],
  });

/** main.js's built-in profiles (PROJECTS), which migration 0005 seeded. */
export const DEFAULT_TECH: readonly TechProfile[] = Object.freeze(
  (defaults.PROJECTS as unknown as ProjectDefault[]).filter((p) => p.cat === "tech" && p.profile).map(techFromProject),
);
const DEFAULT_TECH_JSON = JSON.stringify(DEFAULT_TECH);

/** True when `list` is exactly the built-in profiles (same order, same values). */
export const isDefaultTech = (list: readonly TechProfile[]): boolean =>
  JSON.stringify(list.map(normTech)) === DEFAULT_TECH_JSON;

/** The profiles a snapshot stands for: its own list, or the built-in ones when it carries none. */
export const techOf = (s: Snapshot): TechProfile[] => (s.tech ?? DEFAULT_TECH).map(normTech);

/** Gallery order: `sort` ascending (unsorted last), then id. Deterministic,
 *  so the snapshot (and the ETag'd body) is the same for the same rows. */
export function sortGallery(items: GalleryItem[]): GalleryItem[] {
  return items.sort((a, b) => {
    const sa = a.sort ?? Number.POSITIVE_INFINITY;
    const sb = b.sort ?? Number.POSITIVE_INFINITY;
    if (sa !== sb) return sa < sb ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

const parse = <T>(s: string): T => JSON.parse(s) as T;

/* ── reads ────────────────────────────────────────────────────────── */

const REV_SQL = "SELECT CAST(v AS INTEGER) AS rev FROM meta WHERE k = 'publish_rev'";

/* meta.publish_id: a random id publish() writes with every rev (P-09). The
   rev alone could repeat (a D1 restore rolls it back, and the next publish
   reuses the number with different content), so caches key on both. '' =
   never set (a store published before P-09, or a test's hand-made rows). */
const VERSION_SQL =
  "SELECT CAST(v AS INTEGER) AS rev, (SELECT v FROM meta WHERE k = 'publish_id') AS id FROM meta WHERE k = 'publish_rev'";

/** Which publish is live: one statement, two rows read. */
export interface Version {
  rev: number;
  id: string;
}

const versionOf = (row: { rev: number; id: string | null } | undefined | null): Version => ({
  rev: row?.rev ?? 0,
  id: row?.id ?? "",
});

/** The publish rev alone: what an If-None-Match check needs. */
export async function readPublishRev(db: D1Database): Promise<number> {
  const row = await db.prepare(REV_SQL).first<{ rev: number }>();
  return row?.rev ?? 0;
}

/** The live publish's rev + id (cache.ts checks it before trusting a copy). */
export async function readPublishVersion(db: D1Database): Promise<Version> {
  return versionOf(await db.prepare(VERSION_SQL).first<{ rev: number; id: string | null }>());
}

export async function readSnapshot(db: D1Database, state: State): Promise<Snapshot> {
  return state === "published" ? (await readPublishedVersioned(db)).snap : (await readDraftWith(db, [])).snap;
}

/** The published snapshot plus the publish id read in the same batch, so the
 *  two always describe the same publish. */
export async function readPublishedVersioned(db: D1Database): Promise<{ snap: Snapshot; id: string }> {
  const [meta, text, slots, gallery, rings, logos, tech] = await db.batch([
    db.prepare(VERSION_SQL),
    db.prepare("SELECT key, locale, published AS v FROM text_values WHERE published IS NOT NULL ORDER BY key, locale"),
    db.prepare("SELECT slot, published_json AS v FROM slot_values WHERE published_json IS NOT NULL ORDER BY slot"),
    db.prepare("SELECT id, published_json AS v FROM gallery_items WHERE published_json IS NOT NULL"),
    db.prepare("SELECT service, published_json AS v FROM ring_picks WHERE published_json IS NOT NULL ORDER BY service"),
    db.prepare("SELECT id, published_json AS v FROM logos WHERE published_json IS NOT NULL"),
    db.prepare("SELECT id, published_json AS v FROM tech WHERE published_json IS NOT NULL"),
  ]);
  const version = versionOf(meta.results[0] as { rev: number; id: string | null } | undefined);
  const s = emptySnapshot(version.rev);
  for (const r of text.results as { key: string; locale: "ar" | "en"; v: string }[]) {
    (s.text[r.key] ??= {})[r.locale] = r.v;
  }
  for (const r of slots.results as { slot: string; v: string }[]) s.slots[r.slot] = parse<SlotValue>(r.v);
  /* the row id wins over whatever id the JSON carries */
  s.gallery = sortGallery(
    (gallery.results as { id: string; v: string }[]).map((r) => ({ ...parse<GalleryItem>(r.v), id: r.id })),
  );
  for (const r of rings.results as { service: string; v: string }[]) s.rings[r.service] = parse<string[]>(r.v);
  const pl = publishedLogos(logos.results as { id: string; v: string }[]);
  if (pl.length) s.logos = pl;
  const pt = publishedTech(tech.results as { id: string; v: string }[]);
  if (!isDefaultTech(pt)) s.tech = pt;
  return { snap: s, id: version.id };
}

/** The draft snapshot, plus the results of `extra` statements run in the SAME
 *  batch (one transaction, so they see exactly the rows the snapshot came
 *  from). publish() reads its draft fingerprint this way. */
export async function readDraftWith(
  db: D1Database,
  extra: D1PreparedStatement[],
): Promise<{ snap: Snapshot; extra: D1Result[] }> {
  const [meta, text, slots, gallery, rings, logos, tech, ...more] = await db.batch([
    db.prepare(REV_SQL),
    db.prepare("SELECT key, locale, draft AS v, rev FROM text_values ORDER BY key, locale"),
    db.prepare("SELECT slot, draft_json AS v, rev FROM slot_values ORDER BY slot"),
    db.prepare(
      "SELECT id, src, poster, cat, sub, ratio, date, alt_ar, alt_en, hidden, sort, state, rev FROM gallery_items",
    ),
    db.prepare("SELECT service, item_ids_json AS v, state, rev FROM ring_picks ORDER BY service"),
    db.prepare(`SELECT ${LOGO_COLS}, state, rev FROM logos ORDER BY position, id`),
    db.prepare(`SELECT ${TECH_COLS}, state, rev FROM tech ORDER BY position, id`),
    ...extra,
  ]);
  const s = emptySnapshot((meta.results[0] as { rev: number } | undefined)?.rev ?? 0);
  const locks: Locks = { text: {}, slots: {}, gallery: {}, rings: {}, logos: {}, tech: {} };

  for (const r of text.results as { key: string; locale: "ar" | "en"; v: string | null; rev: number }[]) {
    (locks.text[r.key] ??= {})[r.locale] = r.rev;
    if (r.v !== null) (s.text[r.key] ??= {})[r.locale] = r.v;
  }
  for (const r of slots.results as { slot: string; v: string | null; rev: number }[]) {
    locks.slots[r.slot] = r.rev;
    if (r.v !== null) s.slots[r.slot] = parse<SlotValue>(r.v);
  }
  for (const r of gallery.results as (GalleryRow & { state: string; rev: number })[]) {
    locks.gallery[r.id] = r.rev;
    if (r.state === "active") s.gallery.push(galleryItemFromRow(r));
  }
  sortGallery(s.gallery);
  for (const r of rings.results as { service: string; v: string; state: string; rev: number }[]) {
    locks.rings[r.service] = r.rev;
    if (r.state === "active") s.rings[r.service] = parse<string[]>(r.v);
  }
  const live: Logo[] = [];
  for (const r of logos.results as (LogoRow & { state: string; rev: number })[]) {
    locks.logos[r.id] = r.rev;
    if (r.state === "active") live.push(logoFromRow(r));
  }
  if (live.length) s.logos = live;
  const profiles: TechProfile[] = [];
  for (const r of tech.results as (TechRow & { state: string; rev: number })[]) {
    locks.tech[r.id] = r.rev;
    if (r.state === "active") profiles.push(techFromRow(r));
  }
  if (!isDefaultTech(profiles)) s.tech = profiles;
  s.locks = locks;
  return { snap: s, extra: more };
}
