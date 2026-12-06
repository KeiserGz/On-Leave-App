-- On-Leave-App: database schema for Supabase
-- Run once in the Supabase SQL editor (or `supabase db push`).
-- All writes to leave requests and staff profiles go through the functions
-- below, which check the rules on the server. Row level security blocks
-- everything else.

-- ---------------------------------------------------------------- tables

create table public.teams (
  name text primary key check (length(trim(name)) between 1 and 60),
  sort int not null default 0
);

insert into public.teams (name, sort) values
  ('Management', 1),
  ('IT Support / Installer', 2),
  ('Berjaya', 3)
on conflict do nothing;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  staff_id text not null unique check (staff_id ~ '^[A-Za-z0-9_-]{2,20}$'),
  full_name text not null check (length(trim(full_name)) between 1 and 80),
  team text not null references public.teams (name) on update cascade,
  role text not null default 'Employee' check (role in ('Employee', 'Employer')),
  active boolean not null default true,
  must_change_password boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.settings (
  id int primary key default 1 check (id = 1),
  rest_days int[] not null default '{5,6,0}'
    check (rest_days <@ '{0,1,2,3,4,5,6}' and cardinality(rest_days) < 7),
  quota jsonb not null default '{"Annual": 14, "Sick": 14, "Emergency": 3}',
  timezone text not null default 'Asia/Kuala_Lumpur'
);

insert into public.settings default values on conflict do nothing;

create table public.holidays (
  day date primary key,
  name text not null check (length(trim(name)) between 1 and 80)
);

create table public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  staff uuid not null references public.profiles (id) on delete cascade,
  type text not null check (type in ('Annual', 'Sick', 'Emergency', 'Unpaid')),
  start_date date not null,
  end_date date not null,
  half_day boolean not null default false,
  days numeric(5, 1) not null,
  reason text not null,
  cover uuid references public.profiles (id) on delete set null,
  status text not null default 'Pending'
    check (status in ('Pending', 'Approved', 'Rejected', 'Cancelled')),
  decided_by uuid references public.profiles (id) on delete set null,
  decision_note text not null default '',
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  check (end_date >= start_date)
);

create index leave_requests_staff_start on public.leave_requests (staff, start_date);
create index leave_requests_status on public.leave_requests (status);

-- ---------------------------------------------------------------- helpers

create or replace function public.today_local() returns date
language sql stable security definer set search_path = public as $$
  select (now() at time zone (select timezone from settings where id = 1))::date
$$;

create or replace function public.is_employer() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'Employer' and active)
$$;

-- True for any signed-in person with an active staff profile.
create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and active)
$$;

-- Working days between two dates, skipping rest days and public holidays.
create or replace function public.working_days(a date, b date, half boolean default false)
returns numeric
language sql stable security definer set search_path = public as $$
  select case when half and a = b and count(*) > 0 then 0.5 else count(*)::numeric end
  from generate_series(a, b, interval '1 day') as g(d)
  where not (extract(dow from g.d)::int = any (coalesce((select rest_days from settings where id = 1), '{}')))
    and g.d::date not in (select day from holidays)
$$;

-- ---------------------------------------------------------------- actions

create or replace function public.submit_request(
  p_type text, p_start date, p_end date, p_half boolean, p_reason text, p_cover uuid default null
) returns public.leave_requests
language plpgsql security definer set search_path = public as $$
declare
  me profiles;
  n numeric;
  q numeric;
  taken numeric;
  clash leave_requests;
  r leave_requests;
begin
  -- Locking the profile row stops two quick submissions from both passing the balance check.
  select * into me from profiles where id = auth.uid() and active for update;
  if not found then raise exception 'Your account is not active.'; end if;
  if p_type is null or p_type not in ('Annual', 'Sick', 'Emergency', 'Unpaid') then
    raise exception 'Choose a leave type.';
  end if;
  if p_start is null or p_end is null then raise exception 'Choose a first and last day.'; end if;
  if p_end < p_start then raise exception 'The last day is before the first day.'; end if;
  if extract(year from p_start) <> extract(year from p_end) then
    raise exception 'Split leave that crosses into a new year into two requests.';
  end if;
  if coalesce(p_half, false) and p_start <> p_end then
    raise exception 'Half day is only for a single date.';
  end if;
  if p_end - p_start > 120 then raise exception 'One request can cover at most 120 days.'; end if;
  if p_type <> 'Sick' and p_start < today_local() then
    raise exception 'Only sick leave can be backdated.';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Add a short reason.'; end if;

  n := working_days(p_start, p_end, coalesce(p_half, false));
  if n = 0 then
    raise exception 'Those dates are all rest days or holidays, so no leave is needed.';
  end if;

  select * into clash from leave_requests
  where staff = me.id and status in ('Pending', 'Approved')
    and start_date <= p_end and end_date >= p_start
  limit 1;
  if found then
    raise exception 'Overlaps your % % leave from % to %.',
      lower(clash.status), lower(clash.type),
      to_char(clash.start_date, 'FMDD Mon YYYY'), to_char(clash.end_date, 'FMDD Mon YYYY');
  end if;

  if p_type <> 'Unpaid' then
    select coalesce((quota ->> p_type)::numeric, 0) into q from settings where id = 1;
    select coalesce(sum(days), 0) into taken from leave_requests
    where staff = me.id and type = p_type and status in ('Pending', 'Approved')
      and extract(year from start_date) = extract(year from p_start);
    if taken + n > q then
      raise exception 'Not enough % leave: this needs % day(s) and % left.',
        lower(p_type), trim_scale(n), trim_scale(greatest(q - taken, 0));
    end if;
  end if;

  if p_cover = me.id or not exists (select 1 from profiles where id = p_cover and active) then
    p_cover := null;
  end if;

  insert into leave_requests (staff, type, start_date, end_date, half_day, days, reason, cover)
  values (me.id, p_type, p_start, p_end, coalesce(p_half, false), n, left(trim(p_reason), 300), p_cover)
  returning * into r;
  return r;
end $$;

create or replace function public.cancel_request(p_id uuid) returns public.leave_requests
language plpgsql security definer set search_path = public as $$
declare r leave_requests;
begin
  select * into r from leave_requests where id = p_id for update;
  if not found or (r.staff <> auth.uid() and not is_employer()) then
    raise exception 'Request not found.';
  end if;
  if not (r.status = 'Pending' or (r.status = 'Approved' and r.start_date > today_local())) then
    raise exception 'This request can no longer be cancelled.';
  end if;
  update leave_requests
  set status = 'Cancelled',
      decided_by = case when r.staff <> auth.uid() then auth.uid() else decided_by end,
      decided_at = now()
  where id = p_id returning * into r;
  return r;
end $$;

create or replace function public.decide_request(p_id uuid, p_approve boolean, p_note text default '')
returns public.leave_requests
language plpgsql security definer set search_path = public as $$
declare r leave_requests;
begin
  if not is_employer() then raise exception 'Only employer accounts can decide leave.'; end if;
  select * into r from leave_requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if r.status <> 'Pending' then raise exception 'This request has already been decided.'; end if;
  if r.staff = auth.uid() then raise exception 'Another employer must decide your own request.'; end if;
  update leave_requests
  set status = case when p_approve then 'Approved' else 'Rejected' end,
      decided_by = auth.uid(),
      decision_note = left(coalesce(trim(p_note), ''), 200),
      decided_at = now()
  where id = p_id returning * into r;
  return r;
end $$;

create or replace function public.update_staff(p_id uuid, p_name text, p_team text, p_role text)
returns public.profiles
language plpgsql security definer set search_path = public as $$
declare p profiles;
begin
  if not is_employer() then raise exception 'Only employer accounts can edit staff.'; end if;
  if p_id = auth.uid() and p_role <> 'Employer' then
    raise exception 'You cannot remove your own employer access.';
  end if;
  update profiles set full_name = trim(p_name), team = p_team, role = p_role
  where id = p_id returning * into p;
  if not found then raise exception 'Staff member not found.'; end if;
  return p;
end $$;

create or replace function public.password_changed() returns void
language sql security definer set search_path = public as $$
  update profiles set must_change_password = false where id = auth.uid()
$$;

-- ---------------------------------------------------------------- security

alter table public.teams enable row level security;
alter table public.profiles enable row level security;
alter table public.settings enable row level security;
alter table public.holidays enable row level security;
alter table public.leave_requests enable row level security;

-- Active staff can see colleagues' names and teams (for the cover list).
-- Everyone can read their own profile, so a switched-off person gets a clear message.
create policy "staff read teams" on public.teams for select to authenticated using (public.is_staff());
create policy "staff read profiles" on public.profiles for select to authenticated using (id = auth.uid() or public.is_staff());
create policy "staff read settings" on public.settings for select to authenticated using (public.is_staff());
create policy "staff read holidays" on public.holidays for select to authenticated using (public.is_staff());

-- Employees see their own requests; employers see everyone's.
create policy "own or employer read requests" on public.leave_requests
  for select to authenticated using (staff = auth.uid() or public.is_employer());

-- Employers change settings and holidays directly.
create policy "employer update settings" on public.settings
  for update to authenticated using (public.is_employer()) with check (public.is_employer());
create policy "employer add holidays" on public.holidays
  for insert to authenticated with check (public.is_employer());
create policy "employer rename holidays" on public.holidays
  for update to authenticated using (public.is_employer()) with check (public.is_employer());
create policy "employer remove holidays" on public.holidays
  for delete to authenticated using (public.is_employer());

-- Nothing is open to signed-out visitors, and requests and profiles change only through the functions above.
revoke all on public.teams, public.profiles, public.settings, public.holidays, public.leave_requests from anon;
revoke insert, update, delete on public.leave_requests, public.profiles, public.teams from authenticated;

revoke execute on function public.today_local(), public.is_employer(), public.is_staff(), public.working_days(date, date, boolean),
  public.submit_request(text, date, date, boolean, text, uuid), public.cancel_request(uuid),
  public.decide_request(uuid, boolean, text), public.update_staff(uuid, text, text, text),
  public.password_changed() from public, anon;
grant execute on function public.today_local(), public.is_employer(), public.is_staff(), public.working_days(date, date, boolean),
  public.submit_request(text, date, date, boolean, text, uuid), public.cancel_request(uuid),
  public.decide_request(uuid, boolean, text), public.update_staff(uuid, text, text, text),
  public.password_changed() to authenticated;
