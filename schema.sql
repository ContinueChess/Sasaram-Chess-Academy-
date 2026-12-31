-- Run this in Supabase SQL Editor.
create extension if not exists pgcrypto;

create table if not exists public.registrations (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  email text not null,
  mobile text not null,
  dob date not null,
  place text not null,
  fide_id text,
  fide_rating integer check (fide_rating is null or (fide_rating between 0 and 3000)),
  amount_paise integer not null default 50000 check (amount_paise=50000),
  payment_status text not null default 'pending' check (payment_status in ('pending','paid','failed')),
  razorpay_order_id text unique,
  razorpay_payment_id text unique,
  created_at timestamptz not null default now()
);
create index if not exists registrations_paid_idx on public.registrations(payment_status,created_at);
create table if not exists public.pairings (
  id uuid primary key default gen_random_uuid(),
  round_no integer not null check(round_no between 1 and 5),
  board_no integer not null check(board_no>0),
  white_name text not null,
  white_rating integer,
  black_name text not null,
  black_rating integer,
  result text not null default 'Pending' check(result in ('Pending','1-0','0-1','½-½','0-0')),
  updated_at timestamptz not null default now(),
  unique(round_no,board_no)
);
create table if not exists public.standings (
  id uuid primary key default gen_random_uuid(),
  round_no integer not null check(round_no between 1 and 5),
  rank_no integer not null,
  player_name text not null,
  points numeric(4,1) not null,
  tiebreak text,
  created_at timestamptz not null default now(),
  unique(round_no,rank_no),
  unique(round_no,player_name)
);
create table if not exists public.admin_uploads (
  id uuid primary key default gen_random_uuid(),
  kind text not null check(kind in ('pairing','standings')),
  round_no integer not null check(round_no between 1 and 5),
  file_path text not null,
  file_name text not null,
  created_at timestamptz not null default now()
);
create table if not exists public.certificates (
  id uuid primary key default gen_random_uuid(),
  player_name text not null,
  file_path text not null,
  created_at timestamptz not null default now()
);

-- Atomic 50-seat reservation. Only paid entries count as confirmed; pending holds expire after 15 minutes.
create or replace function public.reserve_registration(
  p_full_name text,p_email text,p_mobile text,p_dob date,p_place text,p_fide_id text,p_fide_rating integer,p_order_id text
) returns uuid language plpgsql security definer set search_path=public as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('sca_tournament_seat_limit'));
  delete from registrations where payment_status='pending' and created_at < now()-interval '15 minutes';
  if (select count(*) from registrations where payment_status='paid') +
     (select count(*) from registrations where payment_status='pending') >= 50 then
    raise exception 'REGISTRATION_FULL';
  end if;
  insert into registrations(full_name,email,mobile,dob,place,fide_id,fide_rating,razorpay_order_id)
  values(p_full_name,p_email,p_mobile,p_dob,p_place,nullif(p_fide_id,''),p_fide_rating,p_order_id)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.reserve_registration(text,text,text,date,text,text,integer,text) from public,anon,authenticated;
grant execute on function public.reserve_registration(text,text,text,date,text,text,integer,text) to service_role;

alter table public.registrations enable row level security;
alter table public.pairings enable row level security;
alter table public.standings enable row level security;
alter table public.admin_uploads enable row level security;
alter table public.certificates enable row level security;

-- Public view intentionally excludes email and mobile.
create or replace view public.public_players as
select id,full_name,place,fide_id,fide_rating,created_at
from public.registrations where payment_status='paid';

grant select on public.public_players to anon,authenticated;
grant select on public.pairings,public.standings to anon,authenticated;
grant select,insert,update,delete on public.pairings,public.standings,public.admin_uploads,public.certificates to authenticated;

-- Public can read only confirmed player rows through the safe view.
create policy "public read confirmed registrations" on public.registrations
for select to anon,authenticated using (payment_status='paid');
create policy "public read pairings" on public.pairings for select to anon,authenticated using (true);
create policy "public read standings" on public.standings for select to anon,authenticated using (true);

-- Admin tables: only authenticated users. Restrict admin membership with a dedicated allowlist.
create table if not exists public.admin_users(user_id uuid primary key references auth.users(id) on delete cascade);
alter table public.admin_users enable row level security;
create policy "admins can read admin allowlist" on public.admin_users for select to authenticated
using (user_id=auth.uid());
create or replace function public.is_sca_admin() returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from public.admin_users where user_id=auth.uid())
$$;
create policy "admins manage pairings" on public.pairings for all to authenticated using(public.is_sca_admin()) with check(public.is_sca_admin());
create policy "admins manage standings" on public.standings for all to authenticated using(public.is_sca_admin()) with check(public.is_sca_admin());
create policy "admins manage uploads" on public.admin_uploads for all to authenticated using(public.is_sca_admin()) with check(public.is_sca_admin());
create policy "admins manage certificates" on public.certificates for all to authenticated using(public.is_sca_admin()) with check(public.is_sca_admin());

-- Private admin storage bucket. Create it and its policies.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('tournament-admin','tournament-admin',false,15728640,array['application/pdf','image/jpeg','image/png','image/webp'])
on conflict(id) do nothing;
create policy "SCA admins upload files" on storage.objects for insert to authenticated
with check(bucket_id='tournament-admin' and public.is_sca_admin());
create policy "SCA admins read files" on storage.objects for select to authenticated
using(bucket_id='tournament-admin' and public.is_sca_admin());
create policy "SCA admins update files" on storage.objects for update to authenticated
using(bucket_id='tournament-admin' and public.is_sca_admin()) with check(bucket_id='tournament-admin' and public.is_sca_admin());

-- Important: add your admin user's auth UUID to public.admin_users after creating the user in Supabase Auth.
