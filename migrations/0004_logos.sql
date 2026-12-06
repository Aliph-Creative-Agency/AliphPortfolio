-- ══════════════════════════════════════════════════════════════════
-- logos — the client logos strip on /library (replaces client profiles).
--
-- Same draft / published shape as gallery_items: the plain columns ARE the
-- draft; the published copy is `published_json` ({id, key, w, h, position},
-- NULL = not live). state 'deleted' is a removal staged in the draft: publish
-- turns published_json NULL. `rev` is the row's optimistic lock.
--   key       the R2 object key (admin/logos/<id>.<ext>)
--   w, h      the image's pixel size (the strip reserves its height from them)
--   position  order on the strip, 0, 1, 2 …
--
-- Adds a table only. `clients` and `gallery_items.client_id` stay in the
-- schema untouched (no destructive migration) but nothing reads them now.
-- ══════════════════════════════════════════════════════════════════

CREATE TABLE logos (
  id              TEXT    PRIMARY KEY NOT NULL,
  key             TEXT    NOT NULL,
  w               INTEGER NOT NULL CHECK (w > 0),
  h               INTEGER NOT NULL CHECK (h > 0),
  position        INTEGER NOT NULL DEFAULT 0,
  state           TEXT    NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'deleted')),
  published_json  TEXT    CHECK (published_json IS NULL OR json_valid(published_json)),
  rev             INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  created_by      TEXT    NOT NULL,
  updated_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by      TEXT    NOT NULL
) WITHOUT ROWID;

CREATE INDEX logos_position ON logos (position, id);
