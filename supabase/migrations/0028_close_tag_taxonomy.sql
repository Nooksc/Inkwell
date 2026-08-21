-- Closes the tags vocabulary at the database level, per the design_handoff
-- bundle's explicit product decision: "should stay closed at the database
-- level: add a CHECK constraint or a server-side validation layer so nothing
-- outside this list can be tagged even via direct API access -- the UI
-- picker alone doesn't guarantee that."
--
-- 0017 let any signed-in writer INSERT a brand-new tag name while tagging
-- their manuscript (`authenticated writers add tags`), so the vocabulary was
-- open-ended in practice even though web/genreTags.js's TAG_GROUPS only ever
-- *offers* a fixed list through the UI -- a direct POST to /rest/v1/tags
-- could add anything. Closing it means: seed every name the picker already
-- offers, then remove the INSERT policy so no new rows can ever be added
-- (RLS defaults to deny once no INSERT policy exists for a role).
--
-- Seeded from web/genreTags.js's TAG_GROUPS verbatim (62 names, the actual
-- live picker vocabulary writers use today) -- not the narrower ~40-name
-- browse/discovery taxonomy in web/catalog.js's ALL_GENRES, which is a
-- display-grouping subset for Storefront/Genres pages, not the tagging
-- vocabulary itself. Seeding the broader list means no tag a writer has
-- already attached to a manuscript becomes orphaned by this migration.
insert into tags (name) values
  ('Wuxia'), ('Xianxia'), ('Cultivation'), ('Martial Arts'), ('Fantasy'), ('High Fantasy'),
  ('Dark Fantasy'), ('Epic Fantasy'), ('Progression Fantasy'), ('LitRPG'), ('Isekai'), ('Sci-Fi'),
  ('Cyberpunk'), ('Steampunk'), ('Horror'), ('Mystery'), ('Thriller'), ('Romance'), ('Romantasy'),
  ('Historical'), ('Literary'),
  ('Ancient China'), ('Imperial Court'), ('Sect Politics'), ('Wandering Swordsman'), ('Grimdark'),
  ('Gothic'), ('Cosmic Horror'), ('Cozy'), ('Mythic'), ('Post-Apocalyptic'), ('Magic School'),
  ('Dungeon Crawl'), ('Immortals'), ('Gods & Demons'), ('Beast Taming'), ('Low Magic'),
  ('Hard Magic System'),
  ('Slow Burn'), ('Weak to Strong'), ('Revenge'), ('Political Intrigue'), ('Coming of Age'),
  ('Tournament Arc'), ('Found Family'), ('Enemies to Lovers'), ('Redemption'), ('Tragedy'), ('War'),
  ('Heist'), ('Survival'), ('Serial'), ('Completed'),
  ('Female Lead'), ('Male Lead'), ('Ensemble Cast'), ('Anti-Hero'), ('Overpowered MC'),
  ('Underdog MC'), ('Multiple POV'), ('First Person'), ('Morally Grey Cast')
on conflict (name) do nothing;

drop policy "authenticated writers add tags" on tags;

-- No replacement INSERT policy -- RLS denies all inserts by default once
-- none exists for a role. The tags table stays publicly readable (existing
-- "tags are publicly readable" policy, unchanged) and manuscript_tags stays
-- writer-editable (existing "writers manage own manuscript tags" policy,
-- unchanged) -- writers can still attach/detach any of the seeded tags to
-- their own manuscripts, they just can't mint a new tag name anymore.
