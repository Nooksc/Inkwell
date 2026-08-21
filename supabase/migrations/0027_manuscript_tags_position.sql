-- Adds an explicit ordering column to manuscript_tags.
--
-- Writer-Studio's redesign (design_handoff_inkwell_platform/Writer-Studio.dc.html)
-- has a genre-tag picker where a writer chooses up to five tags "in order of
-- importance" -- the first tag is what the storefront leads with. The
-- existing manuscript_tags join table (0017) has no ordering column, and
-- `created_at` can't stand in for it: saveManuscriptTags() in web/app.js
-- deletes and re-inserts a manuscript's whole tag set in one bulk INSERT,
-- and Postgres's `now()` returns the same value for every row written by a
-- single statement, so multiple tags saved together would tie on
-- created_at and sort unpredictably.
--
-- `position` is writer-supplied (0-based, the order chosen in the UI), not
-- database-generated -- same "whole-set overwrite" semantics the rest of
-- saveManuscriptTags already uses.
alter table manuscript_tags
  add column position smallint not null default 0;

-- Ties should not happen once every write always supplies a position, but a
-- deterministic secondary sort key costs nothing and protects against any
-- caller that doesn't (e.g. a future direct SQL fix-up).
create index manuscript_tags_position_idx on manuscript_tags (manuscript_id, position);
