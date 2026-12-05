-- Ultima schema: mirrors the Bubble app "ultima-38065".
-- Each table keeps bubble_id so data can be re-imported and relationships rebuilt.

create extension if not exists postgis with schema extensions;
create extension if not exists pg_trgm with schema extensions;

-- ---------------------------------------------------------------------------
-- Enums (Bubble option sets)
-- ---------------------------------------------------------------------------
create type public.account_role as enum ('super_admin', 'admin', 'dispatcher', 'operator');
create type public.operator_rank as enum ('unrated', 'preferred', 'good', 'needs_improvement');
create type public.callout_status as enum ('awaiting_assignment', 'assigned', 'escalated');
create type public.operator_availability as enum ('available_for_callouts', 'unavailable', 'confirm_by_phone');
create type public.filter_link as enum ('service', 'equipped_for', 'experienced_in');
create type public.dispatch_outcome as enum ('no_answer', 'unavailable');
create type public.review_status as enum ('draft', 'in_review', 'approved', 'rejected', 'superseded');

-- ---------------------------------------------------------------------------
-- Users
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text,
  account_role public.account_role,
  ultima_admin boolean not null default false,
  dispatcher_access_revoked boolean not null default false,
  current_membership_id uuid,
  bubble_id text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Reference data
-- ---------------------------------------------------------------------------
create table public.dispatch_job_types (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  name_key text generated always as (lower(trim(name))) stored unique,
  archived boolean not null default false,
  bubble_id text unique,
  created_at timestamptz not null default now()
);

insert into public.dispatch_job_types (name) values
  ('General callout'),
  ('Road traffic accident cleaning + ATP');

create table public.operator_filters (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  name_key text generated always as (lower(trim(name))) stored unique,
  category text not null default 'Services',
  archived boolean not null default false,
  bubble_id text unique,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Operator companies (the rolodex)
-- ---------------------------------------------------------------------------
create table public.operator_companies (
  id uuid primary key default gen_random_uuid(),
  company_name text not null,
  archived boolean not null default false,
  availability public.operator_availability not null default 'confirm_by_phone',
  available_until date,
  rank public.operator_rank not null default 'unrated',
  ranking_notes text,

  duty_contact_name text,
  duty_phone text,
  duty_email text,
  backup_phone text,
  website text,
  postal_address text,

  base_postcode text,
  dispatch_postcode text,
  dispatch_latitude double precision,
  dispatch_longitude double precision,
  dispatch_location extensions.geography(point, 4326) generated always as (
    case when dispatch_latitude is not null and dispatch_longitude is not null
      then extensions.st_setsrid(extensions.st_makepoint(dispatch_longitude, dispatch_latitude), 4326)::extensions.geography
    end
  ) stored,
  travel_radius_miles numeric,
  service_restrictions text,

  company_registration_number text,
  vat_number text,
  waste_carrier_licence_number text,
  membership_due_date date,
  profile_last_confirmed_at timestamptz,
  operator_setup_step int not null default 0,
  portal_invitation_id uuid,

  legacy_admin_notes text,
  legacy_import_reference text,
  legacy_insurance_expiry date,
  legacy_insurance_type text,
  legacy_member_numbers text[] not null default '{}',
  legacy_training_attendance text,
  legacy_waste_carrier_licence_expiry date,
  standardised_imported_notes text,
  oxford_demo_record boolean not null default false,

  bubble_id text unique,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index operator_companies_location_idx on public.operator_companies using gist (dispatch_location);
create index operator_companies_name_trgm_idx on public.operator_companies using gin (company_name extensions.gin_trgm_ops);
create index operator_companies_archived_idx on public.operator_companies (archived);

create table public.company_filters (
  company_id uuid not null references public.operator_companies (id) on delete cascade,
  filter_id uuid not null references public.operator_filters (id) on delete cascade,
  link public.filter_link not null default 'service',
  primary key (company_id, filter_id, link)
);
create index company_filters_filter_idx on public.company_filters (filter_id);

-- ---------------------------------------------------------------------------
-- Memberships (user <-> company)
-- ---------------------------------------------------------------------------
create table public.operator_memberships (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.operator_companies (id) on delete cascade,
  member_id uuid references public.profiles (id) on delete set null,
  invitation_email text,
  invitation_sent_at timestamptz,
  invitation_accepted_at timestamptz,
  active boolean not null default true,
  company_admin boolean not null default false,
  bubble_id text unique,
  created_at timestamptz not null default now()
);
create index operator_memberships_member_idx on public.operator_memberships (member_id);
create index operator_memberships_company_idx on public.operator_memberships (company_id);

alter table public.profiles
  add constraint profiles_current_membership_fk
  foreign key (current_membership_id) references public.operator_memberships (id) on delete set null;
alter table public.operator_companies
  add constraint operator_companies_portal_invitation_fk
  foreign key (portal_invitation_id) references public.operator_memberships (id) on delete set null;

-- ---------------------------------------------------------------------------
-- Compliance: evidence, document requests, approvals
-- ---------------------------------------------------------------------------
create table public.evidence_submissions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.operator_companies (id) on delete cascade,
  document_request_id uuid,
  document_title text,
  evidence_summary text,
  file_path text,               -- path in the "evidence" storage bucket
  legacy_file_url text,         -- original Bubble file URL, kept for reference
  document_expiry_date date,
  required_for_work boolean not null default false,
  review_status public.review_status not null default 'draft',
  review_reason text,
  submitted_at timestamptz,
  submitted_by uuid references public.profiles (id) on delete set null,
  renewal_requested_at timestamptz,
  oxford_demo_record boolean not null default false,
  bubble_id text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index evidence_company_idx on public.evidence_submissions (company_id);
create index evidence_expiry_idx on public.evidence_submissions (document_expiry_date) where required_for_work;

create table public.operator_approvals (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.operator_companies (id) on delete cascade,
  job_type_id uuid not null references public.dispatch_job_types (id),
  valid_until date,
  no_end_date boolean not null default false,
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_evidence_id uuid references public.evidence_submissions (id) on delete set null,
  oxford_demo_record boolean not null default false,
  bubble_id text unique,
  created_at timestamptz not null default now()
);
create index operator_approvals_company_idx on public.operator_approvals (company_id);

create table public.document_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.operator_companies (id) on delete cascade,
  approval_id uuid references public.operator_approvals (id) on delete set null,
  replacement_for_id uuid references public.evidence_submissions (id) on delete set null,
  document_title text not null,
  requested_job_type text,
  request_key text unique,
  emailed_at timestamptz,
  email_attempt_started_at timestamptz,
  submitted_at timestamptz,
  cancelled_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  bubble_id text unique,
  created_at timestamptz not null default now()
);
create index document_requests_company_idx on public.document_requests (company_id);

alter table public.evidence_submissions
  add constraint evidence_document_request_fk
  foreign key (document_request_id) references public.document_requests (id) on delete set null;

-- ---------------------------------------------------------------------------
-- Dispatch
-- ---------------------------------------------------------------------------
create table public.dispatch_searches (
  id uuid primary key default gen_random_uuid(),
  postcode text,
  postcode_district text,
  latitude double precision,
  longitude double precision,
  radius_miles numeric,
  job_type_searched text,
  coverage_label text,
  approved_matches int,
  accepted_company_id uuid references public.operator_companies (id) on delete set null,
  phone_outcome text,
  phone_outcome_at timestamptz,
  minutes_to_acceptance numeric,
  created_by uuid references public.profiles (id) on delete set null,
  bubble_id text unique,
  created_at timestamptz not null default now()
);
create index dispatch_searches_created_idx on public.dispatch_searches (created_at desc);

create table public.dispatch_search_outcomes (
  search_id uuid not null references public.dispatch_searches (id) on delete cascade,
  company_id uuid not null references public.operator_companies (id) on delete cascade,
  outcome public.dispatch_outcome not null,
  recorded_at timestamptz not null default now(),
  primary key (search_id, company_id, outcome)
);

create table public.callouts (
  id uuid primary key default gen_random_uuid(),
  job_reference text,
  job_postcode text,
  latitude double precision,
  longitude double precision,
  job_type_id uuid references public.dispatch_job_types (id),
  status public.callout_status not null default 'awaiting_assignment',
  assigned_company_id uuid references public.operator_companies (id) on delete set null,
  assigned_at timestamptz,
  assigned_by uuid references public.profiles (id) on delete set null,
  escalated_at timestamptz,
  escalated_by uuid references public.profiles (id) on delete set null,
  escalation_note text,
  created_by uuid references public.profiles (id) on delete set null,
  bubble_id text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();
create trigger operator_companies_touch before update on public.operator_companies
  for each row execute function public.touch_updated_at();
create trigger evidence_touch before update on public.evidence_submissions
  for each row execute function public.touch_updated_at();
create trigger callouts_touch before update on public.callouts
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- New auth user -> profile. Links any pending invitation by email.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  m_id uuid;
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, lower(new.email), new.raw_user_meta_data ->> 'full_name')
  on conflict (id) do nothing;

  select id into m_id
  from public.operator_memberships
  where lower(invitation_email) = lower(new.email) and member_id is null
  order by invitation_sent_at desc nulls last
  limit 1;

  if m_id is not null then
    update public.operator_memberships set member_id = new.id where id = m_id;
    update public.profiles
      set current_membership_id = m_id, account_role = coalesce(account_role, 'operator')
      where id = new.id;
  end if;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();
