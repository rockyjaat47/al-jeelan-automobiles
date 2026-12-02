begin;

create or replace function public.valid_site_content(p_content jsonb)
returns boolean
language sql
immutable
strict
set search_path = ''
as $$
  select case when jsonb_typeof(p_content) <> 'object' then false else
    octet_length(p_content::text) <= 131072
    and not exists (
      select 1
      from jsonb_each(p_content) as entry(key, value)
      where char_length(entry.key) > 128
        or entry.key !~ '^[a-z][a-z0-9_-]*(\.[a-z0-9][a-z0-9_-]*)*$'
        or jsonb_typeof(entry.value) <> 'string'
        or char_length(entry.value #>> '{}') > 8000
    )
  end;
$$;

revoke all on function public.valid_site_content(jsonb) from public, anon, authenticated;
grant execute on function public.valid_site_content(jsonb) to authenticated;

create table if not exists public.site_content (
  id smallint primary key check (id = 1),
  content jsonb not null default '{}' check (public.valid_site_content(content)),
  updated_at timestamptz not null default now()
);

insert into public.site_content (id) values (1) on conflict (id) do nothing;

create table if not exists public.bookings (
  id uuid primary key,
  reference text not null unique default ('AJ-' || upper(left(replace(gen_random_uuid()::text, '-', ''), 12)))
    check (reference ~ '^AJ-[0-9A-F]{12}$'),
  name text not null check (char_length(btrim(name)) between 2 and 80),
  phone text not null check (phone ~ '^[6-9][0-9]{9}$'),
  category text not null check (category in ('used_vehicle', 'scrap_vehicle', 'scrap_machinery')),
  area text not null check (char_length(btrim(area)) between 2 and 100),
  details text not null default '' check (char_length(details) <= 1000),
  kind text not null check (kind in ('callback', 'inspection')),
  requested_date date not null check (isfinite(requested_date)),
  requested_window text not null check (requested_window in ('morning', 'afternoon', 'evening')),
  scheduled_date date check (isfinite(scheduled_date)),
  scheduled_window text check (scheduled_window in ('morning', 'afternoon', 'evening')),
  status text not null default 'requested' check (status in ('requested', 'confirmed', 'completed', 'cancelled')),
  notes text not null default '' check (char_length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((scheduled_date is null) = (scheduled_window is null)),
  check (status not in ('confirmed', 'completed') or scheduled_date is not null)
);

create index if not exists bookings_recent_idx on public.bookings (created_at desc, id desc);
create index if not exists bookings_status_recent_idx on public.bookings (status, created_at desc, id desc);

alter table public.site_content enable row level security;
alter table public.bookings enable row level security;

revoke all on table public.site_content, public.bookings from public, anon, authenticated;
grant select on table public.site_content to anon, authenticated;
grant update (content) on table public.site_content to authenticated;
grant select on table public.bookings to authenticated;
grant update (status, notes, scheduled_date, scheduled_window) on table public.bookings to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('website-media', 'website-media', true, 4194304, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'site_content' and policyname = 'site_content_public_read') then
    create policy site_content_public_read on public.site_content for select to anon, authenticated
      using (id = 1);
  end if;

  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'site_content' and policyname = 'site_content_admin_update') then
    create policy site_content_admin_update on public.site_content for update to authenticated
      using (exists (select 1 from public.admin_accounts where user_id = (select auth.uid())))
      with check (exists (select 1 from public.admin_accounts where user_id = (select auth.uid())));
  end if;

  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'bookings' and policyname = 'bookings_admin_read') then
    create policy bookings_admin_read on public.bookings for select to authenticated
      using (exists (select 1 from public.admin_accounts where user_id = (select auth.uid())));
  end if;

  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'bookings' and policyname = 'bookings_admin_update') then
    create policy bookings_admin_update on public.bookings for update to authenticated
      using (exists (select 1 from public.admin_accounts where user_id = (select auth.uid())))
      with check (exists (select 1 from public.admin_accounts where user_id = (select auth.uid())));
  end if;

  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'website_media_admin_upload') then
    create policy website_media_admin_upload on storage.objects for insert to authenticated
      with check (
        bucket_id = 'website-media'
        and name ~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}\.(jpg|jpeg|png|webp)$'
        and exists (select 1 from public.admin_accounts where user_id = (select auth.uid()))
      );
  end if;
end;
$$;

create or replace function public.set_website_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := greatest(clock_timestamp(), old.updated_at + interval '1 microsecond');
  return new;
end;
$$;

revoke all on function public.set_website_updated_at() from public, anon, authenticated;

create or replace trigger site_content_set_updated_at
  before update on public.site_content for each row execute function public.set_website_updated_at();
create or replace trigger bookings_set_updated_at
  before update on public.bookings for each row execute function public.set_website_updated_at();

create or replace function public.request_booking(
  p_id uuid,
  p_name text,
  p_phone text,
  p_category text,
  p_area text,
  p_details text,
  p_kind text,
  p_requested_date date,
  p_requested_window text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := timezone('Asia/Kolkata', now())::date;
  saved public.bookings%rowtype;
begin
  select * into saved from public.bookings where id = p_id;

  if not found then
    if p_requested_date is null or p_requested_date not between today and today + 60 then
      raise exception using errcode = '22023', message = 'Choose a booking date within the next 60 days.';
    end if;

    insert into public.bookings (id, name, phone, category, area, details, kind, requested_date, requested_window)
    values (p_id, btrim(p_name), p_phone, p_category, btrim(p_area), btrim(coalesce(p_details, '')),
      p_kind, p_requested_date, p_requested_window)
    on conflict (id) do nothing
    returning * into saved;

    if not found then
      select * into saved from public.bookings where id = p_id;
    end if;
  end if;

  if saved.reference is null or
      (saved.name, saved.phone, saved.category, saved.area, saved.details, saved.kind, saved.requested_date, saved.requested_window)
      is distinct from
      (btrim(p_name), p_phone, p_category, btrim(p_area), btrim(coalesce(p_details, '')), p_kind, p_requested_date, p_requested_window)
  then
    raise exception using errcode = '22023', message = 'This request could not be retried. Start a new booking.';
  end if;

  return saved.reference;
end;
$$;

create or replace function public.track_booking(p_reference text, p_phone text)
returns table (
  status text,
  requested_date date,
  requested_window text,
  scheduled_date date,
  scheduled_window text,
  kind text
)
language sql
stable
security definer
set search_path = ''
as $$
  select b.status, b.requested_date, b.requested_window, b.scheduled_date, b.scheduled_window, b.kind
  from public.bookings as b
  where b.reference = upper(btrim(p_reference)) and b.phone = p_phone;
$$;

revoke all on function public.request_booking(uuid, text, text, text, text, text, text, date, text),
  public.track_booking(text, text) from public, anon, authenticated;
grant execute on function public.request_booking(uuid, text, text, text, text, text, text, date, text),
  public.track_booking(text, text) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
