-- Phase 3 (Conceive view): backs the OutlineTrack tool. The tool's own input
-- schema is just a `beats` array with no per-beat identifier, so each call
-- replaces the manuscript's whole outline rather than patching one beat --
-- see src/lib/tools/outlineTrack.ts.

create table outline_beats (
  id uuid primary key default gen_random_uuid(),
  manuscript_id uuid not null references manuscripts (id) on delete cascade,
  position integer not null,
  content text not null,
  status text not null default 'pending' check (status in ('pending', 'in_progress', 'completed')),
  chapter_target text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (manuscript_id, position)
);

create index outline_beats_manuscript_id_idx on outline_beats (manuscript_id);

create trigger outline_beats_set_updated_at
  before update on outline_beats
  for each row execute function set_updated_at();

alter table outline_beats enable row level security;

create policy "writers manage own outline beats"
  on outline_beats for all
  using (
    exists (
      select 1 from manuscripts m
      where m.id = outline_beats.manuscript_id and m.writer_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from manuscripts m
      where m.id = outline_beats.manuscript_id and m.writer_id = auth.uid()
    )
  );
