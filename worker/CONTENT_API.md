# Content API: the contract between the store, the Worker and the admin teams

The content store is D1 `aliph-admin` (schema: `migrations/`). It holds only overrides of main.js's tables and
additions to them. `worker/src/generated/defaults.json` is what the site says today, and an empty store means the
site is unchanged. The editable surface is `worker/src/generated/registry.json` (`npm run gen:defaults`, see
`worker/scripts/gen-defaults.mjs`). The code behind this document:

| file | what |
|---|---|
| `worker/src/store.ts` | `readSnapshot(db, "published" \| "draft")`, `galleryItemFromRow`, `isEmpty` |
| `worker/src/api/content.ts` | the GET routes below |
| `worker/src/validate.ts` | `validateText / validateSlot / validateRing / validateGalleryItem / validateLogo`, `badRequest` |
| `worker/src/publish.ts` | `publish(db, by)`, `PublishConflictError` (see "Publish") |
| `worker/src/cache.ts` | the published snapshot + rendered pages, cached per publish (see "Publish") |

## Routes

| route | who | answers |
|---|---|---|
| `GET /api/content` (= `?state=published`) | public | the published snapshot. `ETag: "<publish_rev>"`, `Cache-Control: public, max-age=60`. `If-None-Match` with the current tag (weak, a list, or `*`) gets a `304` (from the cache in a warm isolate, without D1). |
| `GET /api/admin/content` | Access | the **draft** snapshot plus `locks`, with `Cache-Control: private, no-store`. **Editor and gallery screens use this one.** |
| `GET /api/content?state=draft` | Access | the same as above. The route is not under `/api/admin`, so the handler calls `verifyAccess` itself. |
| `?state=` anything else | | `400 {"error"}` |
| non-GET/HEAD on `/api/content` | | `405` |
| `/api/content` published, the store failing and nothing cached | | `503 {"error": "content store unavailable"}`, `no-store` (the pages fall back to the assets instead) |

With no valid Access JWT, either draft route returns `403` (plain text, `no-store`). If `ACCESS_*` is empty, they
also return 403 (fail closed). Locally, `ADMIN_DEV_BYPASS=1` in `.dev.vars` works on localhost only (see `auth.ts`).

## Snapshot

```jsonc
{
  "rev": 3,                         // meta.publish_rev (0 = never published). Draft: the rev the draft sits on.
  "text":  { "<key>": { "ar"?: "…", "en"?: "…" } },   // only the overridden locales
  "slots": { "<slot id>": { "src"?, "poster"?, "preview"?, "alt"?: { "ar"?, "en"? } } },
  "gallery": [ { "id", "src"?, "poster"?, "cat"?, "sub"?, "ratio"?, "date"?, "alt"?: {…}, "hidden"?: true, "sort"? } ],
  "rings": { "<service>": ["<item id>", …] },          // whole list, ring order
  "logos"?: [ { "id", "key", "w", "h" } ],   // the /library client logos strip, in order; ONLY when at least one is published
  "tech"?: [ { "id", "name", "tagline", "desc", "body", "type", "url", "date", "cover", "shots" } ],  // ONLY when it differs from the built-in three (see "Tech")
  "locks": {                         // DRAFT ONLY: every existing row's optimistic-lock rev
    "text": { "<key>": { "ar"?: 1, "en"?: 2 } }, "slots": { "<id>": 1 },
    "gallery": { "<id>": 1 }, "rings": { "<service>": 1 }, "logos": { "<id>": 1 }, "tech": { "<id>": 1 }
  }
}
```

- An absent key, slot, locale, ring or field means the default applies.
- A published snapshot is built from `text_values.published`, `slot_values.published_json` and each row's
  `published_json`. A draft snapshot is built from the draft columns, leaving out rows with `state = 'deleted'`.
- The empty-string value `""` is a real value; it is not a reset.
- `isEmpty(snapshot)` is true when nothing is overridden. In that case P-06 serves the assets untouched (exact parity).
- `gallery` is ordered by `sort` ascending (items with no `sort` come last), then by `id`. `logos` keeps the strip order (see "Logos").
- `locks` contains a row's rev even when its draft is NULL or the row is `deleted`, so a save can always send the
  rev it read.

## Keys (text_values)

Each text row is one `(key, locale)` pair. There are two kinds of key, and both live in the snapshot's `text`.

**I18N keys** (`registry.text`, 82 keys) are the keys of main.js's `I18N`, both locales. Each entry carries `page`
and `pages`, `section`, `uses` (`text` = element content, `label` = `data-i18n-label` attribute), `kind` and
`maxLength`.

**Fields** (`registry.fields`) are stored the same way but are not in I18N. Each one carries `table`, `path`,
`locales`, `minLength` and `maxLength`:

| key | locales | where the value goes (`path` into defaults) |
|---|---|---|
| `meta.<home\|about\|library>.title` | ar | `<title>` |
| `meta.<page>.description` | ar | `<meta name="description">` |
| `meta.<page>.ogTitle` | ar | `og:title`, and `twitter:title` mirrors it |
| `meta.<page>.ogDescription` | ar | `og:description`, and `twitter:description` mirrors it |
| `subcat.<svc>.<id>.name` | ar, en | `SUBCATS[svc][i].{ar,en}`, the subsection name (also the ring kicker) |
| `subcat.<svc>.<id>.desc` | ar, en | `SUBCATS[svc][i].desc`. **This is the ring line** under a service ring. |
| `subcat.<svc>.<id>.descShort` | ar, en | `SUBCATS[svc][i].descShort`, the phone ring line. It may be added where none exists yet. |
| `testimonial.<i>.name` / `.business` / `.quote` | ar, en | `TESTIMONIALS[i].*` (0-based). An anonymous one (`name: null`) can be given a name. |

- The meta keys are Arabic only. The served HTML is Arabic and nothing switches the head in English. They have
  `minLength` 1, so a page can never lose its title.
- `path` points at the `{ar, en}` holder in `defaults.json`. To merge a value (P-07b), create the holder when it is
  null or absent (descShort, an anonymous name), then set `holder[locale] = value`. The indexes in `path` are
  regenerated with the tables, so key off `key`, never off a stored `path`.
- A ring item's line comes from `SUBCATS` via the item's `sub`; every ring item has one.
- The `project.<i>.*` keys are retired (migration 0005): the Tech solutions profiles are rows of their own (see
  "Tech"). A stored `project.*` text value is ignored.
- Not editable here: SUBCATS `seed`, CATS, RING_MARKS, AR_DIGITS.

**Kinds**
- `text`: one line of plain text. No line breaks and no control characters.
- `richline`: plain text whose only structure is `\n` (a line break). `\r`, other control characters and markup
  are not structure. The kind is decided by the default: `heroPara` and `rateAskPhone` today, and any field whose
  default contains `\n`.
- Values are always text, and `<`, `>` and `"` are refused in every value (see Validation). Use “ ” for quotes.

**Lengths.** `maxLength = ceil(longest default locale × 1.6)`, counted in UTF-16 code units (JS `.length`). For
`descShort` it is sized on the full `desc` when there is no short one. For a testimonial `name` it is sized on all
the names. The limit is the most FIT THE TYPE (`shrinkToFit`) can absorb, not a design target.

## Slots (slot_values)

The ids are `<page>.<kind>.<ordinal>` from `registry.slots`. `home.media.N` / `about.media.N` is the Nth
`<img src="assets/media/…">` in that page's markup, and `home.film.N` is `FILM_FRAMES[N-1]`. A value is an object
holding at least one of these fields:

| field | allowed on | value |
|---|---|---|
| `src` | every slot | an image: `assets/media/<file>` or `https://media.aliphcreative.com/<path>`, ending in `.webp`, `.jpg`/`.jpeg`, `.png` or `.avif` |
| `poster` | slots whose registry entry has `preview` (the reels and BTS videos) | an image, under the same rule |
| `preview` | the same slots | `https://media.aliphcreative.com/<path>.mp4` or `.webm` |
| `alt` | every slot | `{ar?, en?}`, plain text, at most 300 characters each |

The rules for every URL: at most 512 characters, no `..`, no query string, and no other origin. `srcset` is not
editable, because the markup has none. Any other field returns 400. A draft of `null` resets the slot to the
markup's default.

## Rings (ring_picks)

- `rings.<service>` (design, photo, tech) is the whole list of item ids in ring order. An item id is the MEDIA file
  name (`f`), `shot` for the tech ring's site screenshots, or a `gallery_items.id` for an upload.
- The list holds 1 to 24 distinct ids. Each must be one of that ring's default items, a MEDIA file of the same
  category, or an active gallery item of that category (the caller passes that lookup to `validateRing`).
- Resolving an id when merging (P-07b, P-08): first the service's default RINGS entry with that id (it keeps its
  `sub`, `open`, `project` and `full`), then a MEDIA entry, then a gallery item. For the last two, `sub` comes from
  the item, and for a gallery video `open` is its file. A MEDIA or gallery pick always gets a full picture URL,
  never `assets/media/<f>` (only the default ring entries are in the bundle; five photo posters are on R2 alone):
  the upload's `src` (image) or `poster` (video), else `R2/img/<f>` or `R2/poster/<p>`, the archive's `full`. A
  video pick plays its `src` when one is set, else `R2/video/<f>`.

**Resetting a ring to its default** is a staged removal. `item_ids_json` is NOT NULL, so it cannot be a NULL draft.
It works like gallery items do (migration `0002_ring_picks_state.sql`):

```sql
-- set (or re-set) a list: the row becomes active
INSERT INTO ring_picks (service, item_ids_json, state, updated_by) VALUES (?1, ?2, 'active', ?3)
  ON CONFLICT (service) DO UPDATE SET item_ids_json = ?2, state = 'active', rev = rev + 1,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_by = ?3
  WHERE ring_picks.rev = ?4;                       -- 0 rows changed = conflict (someone saved first)
-- reset to main.js's RINGS: staged until publish; item_ids_json keeps the last list and is ignored
UPDATE ring_picks SET state = 'deleted', rev = rev + 1, updated_at = …, updated_by = ?2 WHERE service = ?1 AND rev = ?3;
```

The draft snapshot leaves a `deleted` ring out, so the default shows. On publish, an active ring gets
`published_json = item_ids_json`, and a deleted one gets `published_json = NULL`. Publish may then delete a row
that is both deleted and unpublished.

## Gallery (gallery_items)

- The item's `id` is the MEDIA `f` when the row overrides a default piece (to hide it, re-file it, give it alt
  text), and an id matching `[A-Za-z0-9][A-Za-z0-9._-]{0,127}` for an upload.
- An upload needs `src` and `cat`. An override leaves NULL every column it keeps from MEDIA.
- `cat` is design, photo or tech. `sub` must be one of `SUBCATS[cat]`, where cat is the item's own `cat` or, for
  an override, its MEDIA category.
- `ratio` is width/height, in the range (0, 10]. `date` is `YYYY-MM` or `YYYY-MM-DD`. `hidden` is a boolean.
  `sort` is a finite number.
- Mapping to MEDIA: `src` ≈ `f`, `poster` ≈ `p` (set means video), `cat` ≈ `c`, `ratio` ≈ `r`, `date` ≈ `d`.
- **Images and videos (P-10b).** An item is a video when it overrides a MEDIA row with `v`, or when it is an upload
  carrying `poster`. A video's `src` is the film main.js plays (`data-film`, the ring preview, the lightbox), so it
  must be an mp4/webm on `media.aliphcreative.com`, and its `poster` is the picture (an image). Anything else is an
  image: `src` is an image and `poster` is refused (400 `only a video has a poster`). An upload whose `src` is a
  video and has no `poster` gets 400 on `poster`. An override may set either field alone: main.js falls back per
  field, so a video tile shows `poster || R2/thumb/<p>` (lightbox `poster || R2/poster/<p>`) and plays
  `src || R2/video/<f>`, and an image tile shows `src || R2/thumb/<f>` (lightbox `src || R2/img/<f>`).
  Upload tiles use the full file as the thumbnail (there is no `thumb/` derivative for an upload).
- `published_json` is exactly `JSON.stringify(galleryItemFromRow(row))`, so an unchanged row reads the same in
  both states. A row with `state = 'deleted'` is a removal staged until publish. For an override, removing the row
  means going back to the default piece. Use `hidden` to take a default piece off the site.
## Logos (worker/src/logos, migration 0004)

The client logos strip on /library replaces the old client profiles. A logo is an uploaded picture and nothing
else: no name, no link. Table `logos` (id, key, w, h, position, state, published_json, rev, created/updated
at/by) works like `gallery_items`: the plain columns are the draft, `published_json` the live copy
(`{id, key, w, h, position}`, NULL = not live), `state = 'deleted'` a removal staged until publish. The old
`clients` table and `gallery_items.client_id` stay in the schema but nothing reads or writes them (a `client`
key in a gallery body or an old revision is dropped, not refused).

Published content: `logos: [{id, key, w, h}]` in strip order, present ONLY when at least one logo is published
(none: the key is absent and the content is byte-identical to a store without logos). The picture is
`https://media.aliphcreative.com/<key>`. The draft read (`/api/admin/content`) has the same list plus
`locks.logos`.

Every write: Origin check, validate, rev-locked write, audit row. A stale rev is `409 {error, current}`
(`current` = the active logos now).

- `GET /api/admin/logos` → `{logos: [AdminLogo]}`, ACTIVE rows in strip order. `AdminLogo` = `{id, key, url, preview,
  w, h, position, rev, published, changed}` (`url` = the media address, `preview` = `/api/admin/media/<key>`, works
  locally; `position` is the index in the list; `changed` = new or moved since the live copy).
- `POST /api/admin/logos/upload` raw body (header `x-file-name`) → `201 {key, url, type, size}`. The gallery upload
  pipeline (magic-byte sniff, free key, no overwrite) under `admin/logos/<id>.<ext>`. PNG, WebP, JPEG, AVIF only,
  up to 5 MB. SVG and everything else: `415 {error: "unsupported file type (png, webp, jpeg, avif)"}`; over 5 MB:
  `413`. Audit `logo.upload`.
- `POST /api/admin/logos` `{key, w, h}` → `201 {logo}`, appended last. `key` must be an uploaded
  `admin/logos/…` key whose file exists; `w`/`h` whole pixels 1 to 20000; an `id` in the body is a 400 (the Worker
  makes `logo-xxxxxx`). Audit `logo.create`.
- `DELETE /api/admin/logos/<id>?rev=<n>` → `200 {deleted: id}`. Stages the removal. Audit `logo.delete`.
- `PUT /api/admin/logos/order` `{items: [{id, rev}]}` → `200 {logos}`. EVERY active logo, in the new order (400:
  `items`, `items.N` for a bad entry, duplicate or unknown id, or a missing logo). All or nothing in ONE D1 batch:
  the first statement is the audit row `logo.order`, whose detail turns into the non-JSON `'stale'` (failing
  audit's `json_valid` CHECK and rolling the batch back) unless every listed logo is active at that rev. Writes
  `position` 0, 1, 2 … and `rev` + 1 on each.

Publish, changes, history, discard: logos take part like everything else. The change list has one
`{section: "logos", id}` per logo added, removed, moved relative to the logos both sides have, or whose
file/size changed. Publish writes `published_json` (with the strip position) in the same batch; History restore
re-drafts a revision's `logos` (position = index; later logos become `deleted`; a revision without `logos`
stages every logo as removed); discard puts the live strip back. `/library?client=` is ignored: plain /library.

## Tech (worker/src/tech, migration 0005)

The Tech solutions profiles: the websites and apps on /library (Tech panel and its profile sheet), the home
services list and the JSON-LD. Table `tech` (id, name_ar/en, tagline_ar/en, desc_ar/en, body_ar/en, type, url,
date, cover, shots_json, position, state, published_json, rev, created/updated at/by). Migration 0005 seeds the
three built-in projects as PUBLISHED rows (`al-baydar`, `queens-retreat`, `seeko-seeko`).

- `type` is one of `site`, `app`, `portfolio`, `system`, `other` (`TECH_TYPES` in shared/regions.mjs: Arabic and
  English names, singular and plural; the Library groups the profiles by type under the plural Arabic name).
- `desc` is the optional short line (home ring, search); empty means the tagline is used. `body` is the profile text
  (line breaks allowed). `date` is `""` or `YYYY-MM`. `url` is `""` or http(s).
- An image ref (`cover`, each of `shots`, at most 12, distinct) is an R2 key `admin/tech/<slug>.<png|jpg|webp|avif>`
  (served at `https://media.aliphcreative.com/<key>`, previewed at `/api/admin/media/<key>`) or one of the built-in
  site paths `/assets/shots/….webp` (an allow-list). No cover: the first screenshot is used.

Snapshot: `tech` is present ONLY when the list differs from the built-in three (defaults.json PROJECTS, in their
order); absent = the defaults, so a seeded store is byte-identical to no store. `[]` = every profile removed.
`techOf(s)` = `s.tech ?? DEFAULT_TECH`. The merge (shared/merge.mjs `projectRow`) replaces the tech rows of
PROJECTS; the Worker re-renders the archive, JSON-LD and home services regions when `tech` is present.

- `GET /api/admin/tech` → `{tech: [AdminTech], types, limits}`, ACTIVE rows in order. `AdminTech` = the profile +
  `{position, rev, published, changed, previews: {cover, shots}}`.
- `POST /api/admin/tech/upload` raw body (header `x-file-name`, URI-encoded) → `201 {key, preview, …}` under
  `admin/tech/`. PNG, WebP, JPEG, AVIF; 25 MB. Audit `tech.upload`.
- `POST /api/admin/tech` `{name, tagline?, desc?, body?, type?, url?, date?, cover?, shots?}` → `201 {profile}`,
  appended last, id `tech-xxxxxx`. An `id` or `rev` in the body is a 400. Uploaded keys must exist. Audit `tech.create`.
- `PUT /api/admin/tech/<id>` the full profile + `rev` → `200 {profile}`; `409 {error, current}` stale; `404` unknown.
  Audit `tech.update`.
- `DELETE /api/admin/tech/<id>?rev=<n>` → `200`. Stages the removal. Audit `tech.delete`.
- `PUT /api/admin/tech/order` `{items: [{id, rev}]}` → `200 {tech}`. Every active profile; all or nothing (one batch,
  the `'stale'` audit guard as for logos). Audit `tech.order`.

Publish, changes, history, discard: like logos. The change list has `{section: "tech", id, page: "library"}` per
profile added, removed, edited or moved. History restore re-drafts a revision's `tech` (a revision without `tech`
restores the built-in three); discard puts the live list back.

## Validation (every write, server side)

1. Run the input through `validate.ts`. On `{ok:false}`, return `badRequest(result)` (HTTP 400,
   `{"error", "field"}`) before touching D1. These all return 400: an unknown key, slot, ring, ring item or gallery
   field; a locale the entry does not list; a wrong kind; a length outside `[minLength, maxLength]`; a URL outside
   the allowed origins.
   Also 400 `{"error": "use “ ” instead of \"; no < or >", field}`: a `<`, `>` or `"` in any text value
   (I18N keys, fields, `meta.*`, richlines), or any `alt` (slots and gallery). Why: the Worker escapes
   what it injects, but main.js does not only set `textContent`. It builds markup with `innerHTML` from table text
   (renderLibrary `fill()` writes the SUBCATS name) and puts I18N values inside double-quoted attributes
   (`aria-label` on the lightbox and the thumbs, renderServiceSections). The boot merge feeds published values into
   those tables, so these three characters are refused at the door instead of escaped at each sink. `'` and `&` are
   allowed: no sink is single-quoted, and an entity decodes to text. No default value contains them.
   Logos (`validateLogo`): `id` as above, `key` matching `^admin/logos/[a-z0-9-]{1,60}\.(png|jpg|webp|avif)$`, `w` and `h`
   whole numbers 1 to 20000. Other keys are ignored.
2. Write with the rev the client read (`locks`) using `… WHERE rev = ?` and `rev = rev + 1`. Zero rows changed
   means a conflict: return 409 with the current row.
3. Text and slot drafts reset with `draft = NULL` / `draft_json = NULL`. Gallery items, rings and logos reset or
   remove with `state = 'deleted'`.
4. Append an `audit` row (`actor` = the Access email, `action` e.g. `text.save`, and `target` = the key, slot or id).

## Served HTML (render/text.ts, P-06)

`/`, `/index.html`, `/about*`, `/library*` (GET, 200, `text/html`) are rewritten while streaming, and only when the
published snapshot is not empty. An empty store, or a D1 read that fails, serves the assets response untouched.

- `[data-i18n="k"]` gets the **Arabic** published value of an I18N key `k` as its content, and
  `[data-i18n-label="k"]` gets it as `aria-label`. An EN-only override changes no HTML; main.js applies it from the
  blob. `meta.*` and table fields never reach these elements.
- `meta.<page>.title` sets `<title>`. `og:title` and `twitter:title` take `meta.<page>.ogTitle`, or the title
  override when there is no ogTitle override. The defaults are equal, so a title edit carries to the share card.
  `description` / `ogDescription` work the same way.
- `<script type="application/json" id="aliph-content">` holds the published snapshot (`/api/content`'s body, no
  `locks`). It sits immediately before `<script src="main.js">`, once per page. `<`, `>`, `&`, U+2028 and U+2029 are
  `\u`-escaped, so a value can never close the script.
- A rewritten page carries `ETag: W/"<asset etag>-r<publish_rev>"` and answers `If-None-Match` itself. The asset's
  own 304 is never passed on for a rewritten page.
- `?client=<anything>` is ignored (client profiles are gone): `/library?client=x` is plain `/library` with the same
  bytes, ETag and cache key.
- Published media slots (render/slots.ts, P-06b) go into the same pass. `<page>.media.N` is the Nth
  `<img src="assets/media/…">`, counted the way gen-defaults counts. Its `src` becomes `poster` on a slot that has a
  preview, and `src` otherwise. `alt` becomes `alt.ar`, and the enclosing `<figure data-preview>` gets `preview`.
  Each element is checked against its registry default first; one that no longer matches is skipped with a
  `console.warn`. `home.film.N` has no markup and is left to the main.js merge.
- The `@static:*` SEO regions (render/regions.ts, P-08) go into the same pass. The tables are `defaults.json` with
  the snapshot merged in by `worker/src/shared/merge.mjs` `mergeContent(T, snapshot)`, the ONE merge main.js's boot
  hook copies (P-07b). `pageRegions(T)` renders them with build_static's own renderers. A region is replaced only
  when its output differs from the default's, between its markers, with the exact bytes `fill()` writes. So the
  markup never changes, and a snapshot that touches no region (EN-only, head, slots, rings) leaves them byte-identical.
  The merge, in place (arrays spliced and pushed, never reassigned):
  - An I18N key sets `I18N[key][locale]`. A field key sets the holder at `fieldPath(T, key)`. That path is derived
    from the key alone (main.js has no registry), and a test pins it equal to `registry.fields[].path`.
  - Gallery: a row whose `id` is a MEDIA `f` overrides that row in place (`cat`→`c`, `ratio`→`r`, `date`→`d`; a
    `poster` sets `v: 1`; `src`/`poster` are full URLs and stay under those names, so `f`/`p` keep the file names).
    `hidden` removes the row. Any other id is an upload, appended as `{f: id, c: cat, r: ratio ?? 1, d: date ?? null,
    src, poster?, v?, sub?, alt?}`. Hidden uploads and uploads without `src` and `cat` are skipped.
  - Rings, slots and film frames are not merged here (no region reads them); the boot merge does them.

## Publish (publish.ts, cache.ts, P-09)

`publish(db, by)` (`by` = the Access email) makes the whole draft live and returns `{rev, publishedAt, snapshot}`.
The editor team's `POST /api/admin/publish` calls it. It writes everything in ONE D1 batch:

- `text_values.published = draft` and `slot_values.published_json = draft_json`, for every row.
- `gallery_items` and `logos`: `published_json` = `JSON.stringify(galleryItemFromRow(row))` /
  `logoPublishedJson(logo, index)` for an active row, and `NULL` for a `deleted` one. The rows stay, so a
  deleted row is invisible in both states, and saving it with `state = 'active'` brings it back.
- `ring_picks.published_json` = `item_ids_json` when active, `NULL` when deleted.
- `meta.publish_rev` + 1, a fresh `meta.publish_id` (random), a `revisions` row (`id` = the new rev,
  `snapshot_json` = the published snapshot, equal to `/api/content`'s body), and an `audit` row
  (`action = 'publish'`, `target = 'rev:<n>'`).

The batch rolls back, and publish starts over from a fresh read, when a draft row changed after publish read it, or
when another publish took the rev. Two concurrent publishes therefore both land, as revs n+1 and n+2. After 4 lost
races it throws `PublishConflictError`; answer 409. A draft save must bump `rev` (see Validation), because that
is how publish notices it.

**Cache.** A publish is identified by `publish_rev` + `publish_id`, and everything is cached under that version, so
nothing is ever purged:

- In-isolate memo: the published snapshot, trusted for `CONTENT_CACHE_TTL_MS` (unset = 5000 ms) without asking D1.
  After that, one row read re-validates it. The isolate that ran `publish()` switches at once; other isolates switch
  within the TTL. If D1 fails after a snapshot was cached, the cached one keeps being served.
- Cache API (per colo; stores nothing on `*.workers.dev`): the snapshot per version, and each rewritten page per
  version + asset ETag, under `<origin>/__aliph-cache/`.
- `CONTENT_CACHE_TTL_MS = "0"` turns all caching off, so every request reads D1. The test config uses it.
