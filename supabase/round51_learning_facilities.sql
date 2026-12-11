-- learning_facilities exists in production but had no migration in this repository.
-- Reconstructed from the application code so a fresh database can be built.
-- Does nothing at all when the table already exists (production is not touched).
do $$
begin
  if to_regclass('public.learning_facilities') is not null then
    return;
  end if;

  create table public.learning_facilities (
    id uuid primary key default gen_random_uuid(),
    type text not null default 'lab',
    title text not null,
    slug text,
    short_description text,
    description text,
    cover_image_url text,
    cover_image_alt text,
    cover_image_crop jsonb,
    gallery_images jsonb default '[]',
    location text,
    capacity text,
    highlights text[],
    equipment_list text[],
    is_featured boolean default false,
    is_active boolean default true,
    sort_order int default 0,
    created_at timestamptz default now(),
    updated_at timestamptz default now()
  );
  alter table public.learning_facilities enable row level security;
  create policy "public read active facilities" on public.learning_facilities
    for select using (is_active = true);
end $$;
