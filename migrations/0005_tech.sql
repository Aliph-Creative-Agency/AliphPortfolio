-- ══════════════════════════════════════════════════════════════════
-- tech — the Tech solutions profiles on /library (the "حلول تقنية وبرمجية"
-- section and its profile sheet), edited in the dashboard (Media → Tech).
--
-- Same draft / published shape as logos: the plain columns ARE the draft; the
-- published copy is `published_json` (the profile as the snapshot carries it,
-- plus its `position`; NULL = not live). state 'deleted' is a removal staged in
-- the draft: publish turns published_json NULL. `rev` is the optimistic lock.
--   name_*      the title, both languages required
--   tagline_*   the line under the title on the sheet
--   desc_*      the one-line summary (home ring line, search snippets); ''
--               = the tagline stands in
--   body_*      the description, the sheet's write-up
--   type        site | app | portfolio | system | other
--   url         the live link (http/https) or ''
--   date        YYYY-MM or '' (the tile's date, the mixed archive's order)
--   cover       an image ref or '': an uploaded R2 key admin/tech/<x>.<ext>,
--               or a site path /assets/shots/<x>.webp (the seeded profiles'
--               own files; validate.ts only accepts those)
--   shots_json  the screenshots, in order: a JSON array of image refs (≤ 12)
--   position    order in the Tech section, 0, 1, 2 …
-- The Worker validates everything (validate.ts validateTech) before a write;
-- the CHECKs below are the backstop.
--
-- SEED: the three profiles main.js's PROJECTS carried until now, inserted as
-- PUBLISHED rows whose values equal those defaults exactly, so the live site
-- renders the same after this migration (a published list equal to the
-- defaults leaves the snapshot without `tech`). Adds a table only.
-- ══════════════════════════════════════════════════════════════════

CREATE TABLE tech (
  id              TEXT    PRIMARY KEY NOT NULL
                          CHECK (length(id) BETWEEN 1 AND 64 AND id NOT GLOB '*[^A-Za-z0-9._-]*'),
  name_ar         TEXT    NOT NULL CHECK (length(trim(name_ar)) >= 1 AND length(name_ar) <= 120),
  name_en         TEXT    NOT NULL CHECK (length(trim(name_en)) >= 1 AND length(name_en) <= 120),
  tagline_ar      TEXT    NOT NULL DEFAULT '' CHECK (length(tagline_ar) <= 200),
  tagline_en      TEXT    NOT NULL DEFAULT '' CHECK (length(tagline_en) <= 200),
  desc_ar         TEXT    NOT NULL DEFAULT '' CHECK (length(desc_ar) <= 300),
  desc_en         TEXT    NOT NULL DEFAULT '' CHECK (length(desc_en) <= 300),
  body_ar         TEXT    NOT NULL DEFAULT '' CHECK (length(body_ar) <= 4000),
  body_en         TEXT    NOT NULL DEFAULT '' CHECK (length(body_en) <= 4000),
  type            TEXT    NOT NULL DEFAULT 'site' CHECK (type IN ('site', 'app', 'portfolio', 'system', 'other')),
  url             TEXT    NOT NULL DEFAULT ''
                          CHECK (url = '' OR (length(url) <= 500 AND (url GLOB 'https://?*' OR url GLOB 'http://?*'))),
  date            TEXT    NOT NULL DEFAULT ''
                          CHECK (date = '' OR date GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]'),
  cover           TEXT    NOT NULL DEFAULT ''
                          CHECK (cover = '' OR cover GLOB 'admin/tech/?*.?*' OR cover GLOB '/assets/shots/?*.webp'),
  shots_json      TEXT    NOT NULL DEFAULT '[]'
                          CHECK (json_valid(shots_json) AND json_type(shots_json) = 'array' AND json_array_length(shots_json) <= 12),
  position        INTEGER NOT NULL DEFAULT 0,
  state           TEXT    NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'deleted')),
  published_json  TEXT    CHECK (published_json IS NULL OR json_valid(published_json)),
  rev             INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  created_by      TEXT    NOT NULL,
  updated_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by      TEXT    NOT NULL
) WITHOUT ROWID;

CREATE INDEX tech_position ON tech (position, id);

INSERT INTO tech (id, name_ar, name_en, tagline_ar, tagline_en, desc_ar, desc_en, body_ar, body_en,
                  type, url, date, cover, shots_json, position, state, published_json, created_by, updated_by)
VALUES
  ('al-baydar',
   'دعوة افتتاح البيدر', 'Al Baydar Opening',
   'دعوة · اختيار ورشة · تأكيد حضور', 'Invitation · Workshop choice · RSVP',
   'بطاقة دعوة تعمل: عدٌّ تنازليّ للموعد، ورشتان تُختار إحداهما، واستمارة تحجز المقعد باسمٍ واحد.',
   'An invitation that works: a countdown to the evening, two workshops to pick between, and a form that holds a seat on one name.',
   'مساء واحد، وصفحة واحدة تحمله. المكان يُعرَّف قبل أن يُدعى إليه أحد، ثمّ العدّ التنازليّ يجعل الموعد شيئًا يقترب لا سطرًا مكتوبًا. الورشتان، تعبئة العطر مع Méjana وزراعة الصبّار في الفخّار، معروضتان جنبًا إلى جنب لأنّ الاختيار بينهما هو القرار الوحيد المطلوب من الضيف، والاستمارة تحته لا تسأل إلّا عن الاسم؛ الهاتف وعدد المرافقين اختياريّان. وما إن يُسجَّل الاسم حتى تعرض الصفحة الموعد جاهزًا للإضافة إلى التقويم والمكان جاهزًا على الخريطة، لأنّ الدعوة التي لا تُوصِل إلى الباب لم تكتمل.',
   'One evening, and one page carrying it. The place introduces itself before anyone is invited into it, and the countdown turns the date into something approaching rather than a line of text. The two workshops, perfume-filling with Méjana and planting a cactus in pottery, sit side by side because choosing between them is the only decision the guest is asked to make, and the form beneath asks for nothing but a name; phone and companions are optional. The moment the name is in, the page hands back the date ready for a calendar and the address ready for a map, because an invitation that does not get you to the door is unfinished.',
   'site', 'https://albaydaropening.aliphcreative.com', '2026-08', '/assets/shots/al-baydar-cover.webp',
   '["/assets/shots/al-baydar-1.webp","/assets/shots/al-baydar-2.webp","/assets/shots/al-baydar-3.webp","/assets/shots/al-baydar-4.webp","/assets/shots/al-baydar-5.webp"]',
   0, 'active',
   '{"id":"al-baydar","name":{"ar":"دعوة افتتاح البيدر","en":"Al Baydar Opening"},"tagline":{"ar":"دعوة · اختيار ورشة · تأكيد حضور","en":"Invitation · Workshop choice · RSVP"},"desc":{"ar":"بطاقة دعوة تعمل: عدٌّ تنازليّ للموعد، ورشتان تُختار إحداهما، واستمارة تحجز المقعد باسمٍ واحد.","en":"An invitation that works: a countdown to the evening, two workshops to pick between, and a form that holds a seat on one name."},"body":{"ar":"مساء واحد، وصفحة واحدة تحمله. المكان يُعرَّف قبل أن يُدعى إليه أحد، ثمّ العدّ التنازليّ يجعل الموعد شيئًا يقترب لا سطرًا مكتوبًا. الورشتان، تعبئة العطر مع Méjana وزراعة الصبّار في الفخّار، معروضتان جنبًا إلى جنب لأنّ الاختيار بينهما هو القرار الوحيد المطلوب من الضيف، والاستمارة تحته لا تسأل إلّا عن الاسم؛ الهاتف وعدد المرافقين اختياريّان. وما إن يُسجَّل الاسم حتى تعرض الصفحة الموعد جاهزًا للإضافة إلى التقويم والمكان جاهزًا على الخريطة، لأنّ الدعوة التي لا تُوصِل إلى الباب لم تكتمل.","en":"One evening, and one page carrying it. The place introduces itself before anyone is invited into it, and the countdown turns the date into something approaching rather than a line of text. The two workshops, perfume-filling with Méjana and planting a cactus in pottery, sit side by side because choosing between them is the only decision the guest is asked to make, and the form beneath asks for nothing but a name; phone and companions are optional. The moment the name is in, the page hands back the date ready for a calendar and the address ready for a map, because an invitation that does not get you to the door is unfinished."},"type":"site","url":"https://albaydaropening.aliphcreative.com","date":"2026-08","cover":"/assets/shots/al-baydar-cover.webp","shots":["/assets/shots/al-baydar-1.webp","/assets/shots/al-baydar-2.webp","/assets/shots/al-baydar-3.webp","/assets/shots/al-baydar-4.webp","/assets/shots/al-baydar-5.webp"],"position":0}',
   'migration 0005', 'migration 0005'),
  ('queens-retreat',
   'رتريت عودة الملكة', 'Queen''s Retreat',
   'موقع · نظام تسجيل · جدولة محطّات', 'Website · Registration · Station scheduling',
   'موقع الرتريت ونظام التسجيل الذي يقف خلفه: استمارة، وتوزيع على المحطّات، وسقف لكل جلسة.',
   'The retreat''s site and the registration system behind it: a form, station allocation, and a ceiling on every session.',
   'رتريت قيادي ليوم واحد بستّ محطّات، كل واحدة باسم مدرّبتها، وكل مشتركة تدور على ثلاث منها في أوقات محدّدة. الصفحة تحكي الرتريت، والاستمارة تفعل الباقي: تتحقّق من المدخلات، وتحسب ما تبقّى من المقاعد في كل محطّة وكل جولة، ثم تكتب الصفّ في جدول المنظّمات مباشرة. والمقاعد المتبقّية معروضة على الصفحة نفسها، لأنّ رتريتًا محدود العدد يجب أن يقول ذلك قبل التسجيل لا بعده.',
   'A one-day leadership retreat with six stations, each named for the woman running it, and every participant rotating through three of them at set times. The page tells the retreat''s story; the form does the rest: it validates, works out how many seats are left in each station in each round, then writes the row straight into the organisers'' sheet. The remaining seats are shown on the page itself, because a retreat with a hard limit should say so before you register, not after.',
   'site', 'https://queensretreat.ceo-6c6.workers.dev', '2026-07', '/assets/shots/queens-retreat-cover.webp',
   '["/assets/shots/queens-retreat-1.webp","/assets/shots/queens-retreat-2.webp","/assets/shots/queens-retreat-3.webp","/assets/shots/queens-retreat-4.webp","/assets/shots/queens-retreat-5.webp"]',
   1, 'active',
   '{"id":"queens-retreat","name":{"ar":"رتريت عودة الملكة","en":"Queen''s Retreat"},"tagline":{"ar":"موقع · نظام تسجيل · جدولة محطّات","en":"Website · Registration · Station scheduling"},"desc":{"ar":"موقع الرتريت ونظام التسجيل الذي يقف خلفه: استمارة، وتوزيع على المحطّات، وسقف لكل جلسة.","en":"The retreat''s site and the registration system behind it: a form, station allocation, and a ceiling on every session."},"body":{"ar":"رتريت قيادي ليوم واحد بستّ محطّات، كل واحدة باسم مدرّبتها، وكل مشتركة تدور على ثلاث منها في أوقات محدّدة. الصفحة تحكي الرتريت، والاستمارة تفعل الباقي: تتحقّق من المدخلات، وتحسب ما تبقّى من المقاعد في كل محطّة وكل جولة، ثم تكتب الصفّ في جدول المنظّمات مباشرة. والمقاعد المتبقّية معروضة على الصفحة نفسها، لأنّ رتريتًا محدود العدد يجب أن يقول ذلك قبل التسجيل لا بعده.","en":"A one-day leadership retreat with six stations, each named for the woman running it, and every participant rotating through three of them at set times. The page tells the retreat''s story; the form does the rest: it validates, works out how many seats are left in each station in each round, then writes the row straight into the organisers'' sheet. The remaining seats are shown on the page itself, because a retreat with a hard limit should say so before you register, not after."},"type":"site","url":"https://queensretreat.ceo-6c6.workers.dev","date":"2026-07","cover":"/assets/shots/queens-retreat-cover.webp","shots":["/assets/shots/queens-retreat-1.webp","/assets/shots/queens-retreat-2.webp","/assets/shots/queens-retreat-3.webp","/assets/shots/queens-retreat-4.webp","/assets/shots/queens-retreat-5.webp"],"position":1}',
   'migration 0005', 'migration 0005'),
  ('seeko-seeko',
   'سيكو سيكو: ليلة سينما', 'Seeko Seeko: Movie Night',
   'صفحة هبوط · حجز مقاعد · ملف واحد', 'Landing page · Seat booking · One file',
   'صفحة واحدة لليلة سينمائيّة واحدة، مبنيّة حول فعلٍ واحد: احجز مقعدك.',
   'One page for one film night, built around a single action: book your seat.',
   'ليلة واحدة، ومكان واحد، وسعر واحد، فالصفحة كلّها فعل واحد. التاريخ والمكان والوقت والتذكرة في صفٍّ واحد أعلى الطيّة، والاستمارة تحتها مباشرةً بأربعة حقول لا أكثر. صُمِّمت للهاتف أوّلًا، لأنّ الرابط يصل عبر واتساب ويُفتح في الشارع.',
   'One night, one venue, one price, so the whole page is one action. Date, venue, time and ticket sit in a single row above the fold, with the form directly beneath it and four fields in it, no more. Built phone-first, because the link arrives over WhatsApp and gets opened in the street.',
   'site', 'https://seekoseeko.ceo-6c6.workers.dev', '2026-05', '/assets/shots/seeko-seeko-cover.webp',
   '["/assets/shots/seeko-seeko-1.webp","/assets/shots/seeko-seeko-2.webp","/assets/shots/seeko-seeko-3.webp","/assets/shots/seeko-seeko-4.webp"]',
   2, 'active',
   '{"id":"seeko-seeko","name":{"ar":"سيكو سيكو: ليلة سينما","en":"Seeko Seeko: Movie Night"},"tagline":{"ar":"صفحة هبوط · حجز مقاعد · ملف واحد","en":"Landing page · Seat booking · One file"},"desc":{"ar":"صفحة واحدة لليلة سينمائيّة واحدة، مبنيّة حول فعلٍ واحد: احجز مقعدك.","en":"One page for one film night, built around a single action: book your seat."},"body":{"ar":"ليلة واحدة، ومكان واحد، وسعر واحد، فالصفحة كلّها فعل واحد. التاريخ والمكان والوقت والتذكرة في صفٍّ واحد أعلى الطيّة، والاستمارة تحتها مباشرةً بأربعة حقول لا أكثر. صُمِّمت للهاتف أوّلًا، لأنّ الرابط يصل عبر واتساب ويُفتح في الشارع.","en":"One night, one venue, one price, so the whole page is one action. Date, venue, time and ticket sit in a single row above the fold, with the form directly beneath it and four fields in it, no more. Built phone-first, because the link arrives over WhatsApp and gets opened in the street."},"type":"site","url":"https://seekoseeko.ceo-6c6.workers.dev","date":"2026-05","cover":"/assets/shots/seeko-seeko-cover.webp","shots":["/assets/shots/seeko-seeko-1.webp","/assets/shots/seeko-seeko-2.webp","/assets/shots/seeko-seeko-3.webp","/assets/shots/seeko-seeko-4.webp"],"position":2}',
   'migration 0005', 'migration 0005');
