-- Row-level security. Each policy mirrors a Bubble privacy rule:
--   * Ultima internal administrators  -> is_staff(): full access
--   * Dispatcher operator details     -> is_dispatcher(): dispatch fields only, via search_operators()
--   * Current company administrator   -> my_company() / update_my_company()
--   * Own invited company             -> members see their own company through my_company()
--   * everyone                        -> nothing

-- ---------------------------------------------------------------------------
-- Helper functions
-- ---------------------------------------------------------------------------
create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from profiles
    where id = auth.uid()
      and ultima_admin
      and (account_role in ('admin', 'super_admin') or account_role is null)
  );
$$;

create or replace function public.is_dispatcher() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from profiles
    where id = auth.uid()
      and account_role = 'dispatcher'
      and not dispatcher_access_revoked
  );
$$;

create or replace function public.can_dispatch() returns boolean
language sql stable as $$ select public.is_staff() or public.is_dispatcher(); $$;

-- Companies the current user is an active member of
create or replace function public.my_company_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select company_id from operator_memberships
  where member_id = auth.uid() and active;
$$;

create or replace function public.is_company_admin(p_company uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from operator_memberships
    where member_id = auth.uid() and active and company_admin and company_id = p_company
  );
$$;

-- ---------------------------------------------------------------------------
-- Enable RLS everywhere
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.dispatch_job_types enable row level security;
alter table public.operator_filters enable row level security;
alter table public.operator_companies enable row level security;
alter table public.company_filters enable row level security;
alter table public.operator_memberships enable row level security;
alter table public.evidence_submissions enable row level security;
alter table public.operator_approvals enable row level security;
alter table public.document_requests enable row level security;
alter table public.dispatch_searches enable row level security;
alter table public.dispatch_search_outcomes enable row level security;
alter table public.callouts enable row level security;

-- Profiles
create policy "own profile" on public.profiles for select using (id = auth.uid());
create policy "staff manage profiles" on public.profiles for all using (public.is_staff()) with check (public.is_staff());

-- Reference data: readable by any signed-in user, written by staff
create policy "read job types" on public.dispatch_job_types for select to authenticated using (true);
create policy "staff job types" on public.dispatch_job_types for all using (public.is_staff()) with check (public.is_staff());
create policy "read filters" on public.operator_filters for select to authenticated using (true);
create policy "staff filters" on public.operator_filters for all using (public.is_staff()) with check (public.is_staff());
create policy "read company filters" on public.company_filters for select to authenticated using (true);
create policy "staff company filters" on public.company_filters for all using (public.is_staff()) with check (public.is_staff());

-- Companies: direct table access is staff only. Dispatchers and operators go through functions below.
create policy "staff companies" on public.operator_companies for all using (public.is_staff()) with check (public.is_staff());

-- Memberships
create policy "staff memberships" on public.operator_memberships for all using (public.is_staff()) with check (public.is_staff());
create policy "own memberships" on public.operator_memberships for select using (member_id = auth.uid());
create policy "company admin sees team" on public.operator_memberships for select using (public.is_company_admin(company_id));

-- Evidence: operators can create and edit drafts for their own company and submit them for review.
create policy "staff evidence" on public.evidence_submissions for all using (public.is_staff()) with check (public.is_staff());
create policy "members read evidence" on public.evidence_submissions for select
  using (company_id in (select public.my_company_ids()));
create policy "members add evidence" on public.evidence_submissions for insert
  with check (company_id in (select public.my_company_ids()) and review_status in ('draft', 'in_review'));
create policy "members edit drafts" on public.evidence_submissions for update
  using (company_id in (select public.my_company_ids()) and review_status in ('draft', 'rejected'))
  with check (company_id in (select public.my_company_ids()) and review_status in ('draft', 'in_review'));
create policy "members delete drafts" on public.evidence_submissions for delete
  using (company_id in (select public.my_company_ids()) and review_status = 'draft');

-- Approvals and document requests: operators can see their own
create policy "staff approvals" on public.operator_approvals for all using (public.is_staff()) with check (public.is_staff());
create policy "members read approvals" on public.operator_approvals for select
  using (company_id in (select public.my_company_ids()));
create policy "staff document requests" on public.document_requests for all using (public.is_staff()) with check (public.is_staff());
create policy "members read document requests" on public.document_requests for select
  using (company_id in (select public.my_company_ids()));

-- Dispatch log and callouts: staff and dispatchers
create policy "dispatch searches" on public.dispatch_searches for all using (public.can_dispatch()) with check (public.can_dispatch());
create policy "dispatch outcomes" on public.dispatch_search_outcomes for all using (public.can_dispatch()) with check (public.can_dispatch());
create policy "callouts" on public.callouts for all using (public.can_dispatch()) with check (public.can_dispatch());

-- ---------------------------------------------------------------------------
-- Dispatch search: operators within a radius of a point, nearest first.
-- Returns only the fields Bubble's "Dispatcher operator details" rule exposes;
-- rank and notes are included for staff only.
-- ---------------------------------------------------------------------------
create or replace function public.search_operators(
  p_lat double precision,
  p_lng double precision,
  p_radius_miles numeric default 25,
  p_job_type_id uuid default null,
  p_filter_ids uuid[] default null,
  p_include_unavailable boolean default true
) returns table (
  id uuid,
  company_name text,
  availability public.operator_availability,
  available_until date,
  duty_contact_name text,
  duty_phone text,
  duty_email text,
  backup_phone text,
  base_postcode text,
  dispatch_postcode text,
  dispatch_latitude double precision,
  dispatch_longitude double precision,
  travel_radius_miles numeric,
  distance_miles numeric,
  within_operator_radius boolean,
  approved_for_job boolean,
  approval_valid_until date,
  rank public.operator_rank,
  ranking_notes text,
  service_restrictions text,
  profile_last_confirmed_at timestamptz,
  filter_ids uuid[]
)
language plpgsql stable security definer set search_path = public, extensions as $$
declare
  staff boolean := public.is_staff();
  origin geography := st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography;
begin
  if not (staff or public.is_dispatcher()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  return query
  with matches as (
    select c.*,
           round((st_distance(c.dispatch_location, origin) / 1609.344)::numeric, 1) as dist
    from operator_companies c
    where not c.archived
      and c.dispatch_location is not null
      and st_dwithin(c.dispatch_location, origin, p_radius_miles * 1609.344)
      and (p_include_unavailable or c.availability <> 'unavailable')
      and (
        p_filter_ids is null or cardinality(p_filter_ids) = 0
        or not exists (
          select 1 from unnest(p_filter_ids) f
          where not exists (select 1 from company_filters cf where cf.company_id = c.id and cf.filter_id = f)
        )
      )
  ),
  approvals as (
    select a.company_id, max(case when a.no_end_date then date '9999-12-31' else a.valid_until end) as valid_until
    from operator_approvals a
    where (p_job_type_id is null or a.job_type_id = p_job_type_id)
      and (a.no_end_date or a.valid_until >= current_date)
    group by a.company_id
  )
  select m.id, m.company_name, m.availability, m.available_until,
         m.duty_contact_name, m.duty_phone, m.duty_email, m.backup_phone,
         m.base_postcode, m.dispatch_postcode, m.dispatch_latitude, m.dispatch_longitude,
         m.travel_radius_miles, m.dist,
         (m.travel_radius_miles is null or m.dist <= m.travel_radius_miles),
         ap.company_id is not null,
         nullif(ap.valid_until, date '9999-12-31'),
         case when staff then m.rank end,
         case when staff then m.ranking_notes end,
         case when staff then m.service_restrictions end,
         m.profile_last_confirmed_at,
         array(select cf.filter_id from company_filters cf where cf.company_id = m.id)
  from matches m
  left join approvals ap on ap.company_id = m.id
  order by (ap.company_id is not null) desc,
           (m.availability = 'available_for_callouts') desc,
           (m.availability = 'unavailable') asc,
           case m.rank when 'preferred' then 0 when 'good' then 1 when 'unrated' then 2 else 3 end,
           m.dist asc;
end $$;

-- Operator checks shown to a dispatcher for one company: approvals and evidence summary.
create or replace function public.operator_checks(p_company uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_dispatch() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'approvals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'job_type', jt.name, 'valid_until', a.valid_until, 'no_end_date', a.no_end_date)
        order by jt.name)
      from operator_approvals a join dispatch_job_types jt on jt.id = a.job_type_id
      where a.company_id = p_company), '[]'::jsonb),
    'evidence', coalesce((
      select jsonb_agg(jsonb_build_object(
        'title', e.document_title, 'status', e.review_status,
        'expires', e.document_expiry_date, 'required_for_work', e.required_for_work)
        order by e.document_expiry_date nulls last)
      from evidence_submissions e
      where e.company_id = p_company and e.review_status <> 'draft'), '[]'::jsonb)
  );
end $$;

-- ---------------------------------------------------------------------------
-- Operator portal: the signed-in member's company (safe fields only)
-- ---------------------------------------------------------------------------
create or replace function public.my_company() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', c.id,
    'company_name', c.company_name,
    'availability', c.availability,
    'available_until', c.available_until,
    'duty_contact_name', c.duty_contact_name,
    'duty_phone', c.duty_phone,
    'duty_email', c.duty_email,
    'backup_phone', c.backup_phone,
    'base_postcode', c.base_postcode,
    'travel_radius_miles', c.travel_radius_miles,
    'profile_last_confirmed_at', c.profile_last_confirmed_at,
    'operator_setup_step', c.operator_setup_step,
    'is_company_admin', m.company_admin
  )
  from profiles p
  join operator_memberships m on m.id = p.current_membership_id and m.member_id = p.id and m.active
  join operator_companies c on c.id = m.company_id
  where p.id = auth.uid();
$$;

create or replace function public.update_my_company(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  cid uuid;
begin
  select m.company_id into cid
  from profiles pr
  join operator_memberships m on m.id = pr.current_membership_id and m.member_id = pr.id
  where pr.id = auth.uid() and m.active and m.company_admin;

  if cid is null then
    raise exception 'only a company admin can update company details' using errcode = '42501';
  end if;

  update operator_companies set
    availability        = coalesce((p ->> 'availability')::operator_availability, availability),
    available_until     = case when p ? 'available_until' then (p ->> 'available_until')::date else available_until end,
    duty_contact_name   = coalesce(p ->> 'duty_contact_name', duty_contact_name),
    duty_phone          = coalesce(p ->> 'duty_phone', duty_phone),
    duty_email          = coalesce(p ->> 'duty_email', duty_email),
    backup_phone        = case when p ? 'backup_phone' then p ->> 'backup_phone' else backup_phone end,
    base_postcode       = coalesce(p ->> 'base_postcode', base_postcode),
    travel_radius_miles = coalesce((p ->> 'travel_radius_miles')::numeric, travel_radius_miles),
    operator_setup_step = coalesce((p ->> 'operator_setup_step')::int, operator_setup_step),
    profile_last_confirmed_at = now()
  where id = cid;
end $$;

-- Dashboard numbers for staff
create or replace function public.admin_metrics() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'operators_active', (select count(*) from operator_companies where not archived),
    'operators_archived', (select count(*) from operator_companies where archived),
    'operators_available', (select count(*) from operator_companies where not archived and availability = 'available_for_callouts'),
    'operators_missing_location', (select count(*) from operator_companies where not archived and dispatch_location is null),
    'profiles_stale', (select count(*) from operator_companies where not archived and (profile_last_confirmed_at is null or profile_last_confirmed_at < now() - interval '90 days')),
    'evidence_in_review', (select count(*) from evidence_submissions where review_status = 'in_review'),
    'evidence_expiring_30d', (select count(*) from evidence_submissions where review_status = 'approved' and document_expiry_date between current_date and current_date + 30),
    'callouts_open', (select count(*) from callouts where status <> 'assigned'),
    'searches_30d', (select count(*) from dispatch_searches where created_at > now() - interval '30 days'),
    'searches_accepted_30d', (select count(*) from dispatch_searches where created_at > now() - interval '30 days' and accepted_company_id is not null),
    'avg_minutes_to_acceptance_30d', (select round(avg(minutes_to_acceptance), 1) from dispatch_searches where created_at > now() - interval '30 days')
  );
end $$;

grant execute on function public.search_operators, public.operator_checks, public.my_company,
  public.update_my_company, public.admin_metrics, public.is_staff, public.is_dispatcher,
  public.can_dispatch, public.my_company_ids, public.is_company_admin to authenticated;

-- ---------------------------------------------------------------------------
-- Storage: private "evidence" bucket. Files live at <company_id>/<file name>.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public) values ('evidence', 'evidence', false)
on conflict (id) do nothing;

create policy "staff evidence files" on storage.objects for all
  using (bucket_id = 'evidence' and public.is_staff())
  with check (bucket_id = 'evidence' and public.is_staff());

create policy "members read own evidence files" on storage.objects for select
  using (bucket_id = 'evidence' and (storage.foldername(name))[1]::uuid in (select public.my_company_ids()));

create policy "members upload own evidence files" on storage.objects for insert
  with check (bucket_id = 'evidence' and (storage.foldername(name))[1]::uuid in (select public.my_company_ids()));

-- Called when an invited user first signs in through their link.
create or replace function public.accept_invitation() returns void
language sql security definer set search_path = public as $$
  update operator_memberships set invitation_accepted_at = now()
  where member_id = auth.uid() and invitation_accepted_at is null;
$$;
grant execute on function public.accept_invitation to authenticated;
