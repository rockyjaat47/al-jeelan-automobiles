begin;

create table if not exists public.admin_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table if not exists public.enquiries (
  id uuid primary key,
  name text not null check (char_length(btrim(name)) between 2 and 80),
  phone text not null check (phone ~ '^[6-9][0-9]{9}$'),
  category text not null check (category in ('used_vehicle', 'scrap_vehicle', 'scrap_machinery')),
  area text not null check (char_length(btrim(area)) between 2 and 100),
  details text not null default '' check (char_length(details) <= 1000),
  status text not null default 'new' check (status in ('new', 'contacted', 'closed')),
  notes text not null default '' check (char_length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists enquiries_recent_idx on public.enquiries (created_at desc, id desc);
create index if not exists enquiries_status_recent_idx on public.enquiries (status, created_at desc, id desc);

create table if not exists public.site_settings (
  id smallint primary key check (id = 1),
  announcement text not null default '' check (char_length(announcement) <= 160),
  instagram_url text not null default '' check (
    instagram_url = '' or (
      char_length(instagram_url) <= 500 and instagram_url ~ '^https://(www\.)?instagram\.com/[^[:space:]]+$'
    )
  ),
  facebook_url text not null default '' check (
    facebook_url = '' or (
      char_length(facebook_url) <= 500 and facebook_url ~ '^https://((www|m)\.)?facebook\.com/[^[:space:]]+$'
    )
  )
);

insert into public.site_settings (id) values (1) on conflict (id) do nothing;

alter table public.admin_accounts enable row level security;
alter table public.enquiries enable row level security;
alter table public.site_settings enable row level security;

revoke all on table public.admin_accounts, public.enquiries, public.site_settings from public, anon, authenticated;
grant select on table public.admin_accounts, public.enquiries to authenticated;
grant update (status, notes) on table public.enquiries to authenticated;
grant select on table public.site_settings to anon, authenticated;
grant update (announcement, instagram_url, facebook_url) on table public.site_settings to authenticated;

drop policy if exists admin_accounts_own_membership on public.admin_accounts;
create policy admin_accounts_own_membership on public.admin_accounts for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists enquiries_admin_read on public.enquiries;
create policy enquiries_admin_read on public.enquiries for select to authenticated
  using (exists (select 1 from public.admin_accounts where user_id = (select auth.uid())));

drop policy if exists enquiries_admin_update on public.enquiries;
create policy enquiries_admin_update on public.enquiries for update to authenticated
  using (exists (select 1 from public.admin_accounts where user_id = (select auth.uid())))
  with check (exists (select 1 from public.admin_accounts where user_id = (select auth.uid())));

drop policy if exists settings_public_read on public.site_settings;
create policy settings_public_read on public.site_settings for select to anon, authenticated
  using (id = 1);

drop policy if exists settings_admin_update on public.site_settings;
create policy settings_admin_update on public.site_settings for update to authenticated
  using (exists (select 1 from public.admin_accounts where user_id = (select auth.uid())))
  with check (exists (select 1 from public.admin_accounts where user_id = (select auth.uid())));

create or replace function public.set_enquiry_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

revoke all on function public.set_enquiry_updated_at() from public, anon, authenticated;
drop trigger if exists enquiries_set_updated_at on public.enquiries;
create trigger enquiries_set_updated_at before update on public.enquiries
  for each row execute function public.set_enquiry_updated_at();

create or replace function public.submit_enquiry(
  p_id uuid,
  p_name text,
  p_phone text,
  p_category text,
  p_area text,
  p_details text
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.enquiries (id, name, phone, category, area, details)
  values (p_id, btrim(p_name), p_phone, p_category, btrim(p_area), btrim(coalesce(p_details, '')))
  on conflict (id) do nothing;
$$;

revoke all on function public.submit_enquiry(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.submit_enquiry(uuid, text, text, text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
