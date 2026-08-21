-- Dev/test seed data: one sample manuscript to develop the Studio UI and
-- Phase 2 tools against, per docs/build-plan.md Phase 1. Not for production
-- use -- the auth.users row here is a hand-inserted stand-in, not a real
-- signup, which is fine for local development but shouldn't be run against
-- a project you're about to put real users on.

insert into auth.users (id, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000001', 'test-writer@example.com', now(), now())
on conflict (id) do nothing;

insert into writers (id, display_name, tier)
values ('00000000-0000-0000-0000-000000000001', 'Test Writer', 'quill')
on conflict (id) do nothing;

insert into manuscripts (id, writer_id, title, genre, premise)
values (
  '00000000-0000-0000-0000-000000000002',
  '00000000-0000-0000-0000-000000000001',
  'Ashes of the Second Sun',
  'serial fantasy',
  'A fading empire, a forbidden letter, and the sister who has to decide whether to burn it.'
)
on conflict (id) do nothing;

insert into chapters (manuscript_id, chapter_number, title, content, word_count)
values (
  '00000000-0000-0000-0000-000000000002',
  1,
  'The Letter',
  'Mira found the letter beneath the floorboard, sealed in wax the color of dried blood...',
  420
)
on conflict (manuscript_id, chapter_number) do nothing;

insert into story_bible_entries (manuscript_id, tier, entity_type, name, content)
values (
  '00000000-0000-0000-0000-000000000002',
  'global',
  'character',
  'Mira',
  'Protagonist. Second daughter of the fallen House Ashworth. Distrustful of authority since her father''s execution.'
);
