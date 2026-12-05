export type AccountRole = 'super_admin' | 'admin' | 'dispatcher' | 'operator'
export type OperatorRank = 'unrated' | 'preferred' | 'good' | 'needs_improvement'
export type Availability = 'available_for_callouts' | 'unavailable' | 'confirm_by_phone'
export type CalloutStatus = 'awaiting_assignment' | 'assigned' | 'escalated'
export type ReviewStatus = 'draft' | 'in_review' | 'approved' | 'rejected' | 'superseded'
export type FilterLink = 'service' | 'equipped_for' | 'experienced_in'

export interface Profile {
  id: string
  email: string
  full_name: string | null
  account_role: AccountRole | null
  ultima_admin: boolean
  dispatcher_access_revoked: boolean
  current_membership_id: string | null
  created_at: string
}

export interface OperatorFilter {
  id: string
  name: string
  category: string
  archived: boolean
}

export interface JobType {
  id: string
  name: string
  archived: boolean
}

export interface OperatorCompany {
  id: string
  company_name: string
  archived: boolean
  availability: Availability
  available_until: string | null
  rank: OperatorRank
  ranking_notes: string | null
  duty_contact_name: string | null
  duty_phone: string | null
  duty_email: string | null
  backup_phone: string | null
  website: string | null
  postal_address: string | null
  base_postcode: string | null
  dispatch_postcode: string | null
  dispatch_latitude: number | null
  dispatch_longitude: number | null
  travel_radius_miles: number | null
  service_restrictions: string | null
  company_registration_number: string | null
  vat_number: string | null
  waste_carrier_licence_number: string | null
  membership_due_date: string | null
  profile_last_confirmed_at: string | null
  legacy_admin_notes: string | null
  legacy_import_reference: string | null
  legacy_insurance_expiry: string | null
  legacy_insurance_type: string | null
  legacy_member_numbers: string[]
  legacy_training_attendance: string | null
  legacy_waste_carrier_licence_expiry: string | null
  standardised_imported_notes: string | null
  created_at: string
  updated_at: string
  company_filters?: { filter_id: string; link: FilterLink }[]
}

export interface SearchResult {
  id: string
  company_name: string
  availability: Availability
  available_until: string | null
  duty_contact_name: string | null
  duty_phone: string | null
  duty_email: string | null
  backup_phone: string | null
  base_postcode: string | null
  dispatch_postcode: string | null
  dispatch_latitude: number
  dispatch_longitude: number
  travel_radius_miles: number | null
  distance_miles: number
  within_operator_radius: boolean
  approved_for_job: boolean
  approval_valid_until: string | null
  rank: OperatorRank | null
  ranking_notes: string | null
  service_restrictions: string | null
  profile_last_confirmed_at: string | null
  filter_ids: string[]
  drive_minutes?: number | null
}

export interface Evidence {
  id: string
  company_id: string
  document_title: string | null
  evidence_summary: string | null
  file_path: string | null
  legacy_file_url: string | null
  document_expiry_date: string | null
  required_for_work: boolean
  review_status: ReviewStatus
  review_reason: string | null
  submitted_at: string | null
  renewal_requested_at: string | null
  created_at: string
  operator_companies?: { company_name: string } | null
}

export interface Callout {
  id: string
  job_reference: string | null
  job_postcode: string | null
  latitude: number | null
  longitude: number | null
  job_type_id: string | null
  status: CalloutStatus
  assigned_company_id: string | null
  assigned_at: string | null
  escalated_at: string | null
  escalation_note: string | null
  created_at: string
  dispatch_job_types?: { name: string } | null
  operator_companies?: { company_name: string; duty_phone: string | null } | null
}

export const availabilityLabel: Record<Availability, string> = {
  available_for_callouts: 'Available for callouts',
  unavailable: 'Unavailable',
  confirm_by_phone: 'Confirm by phone',
}

export const rankLabel: Record<OperatorRank, string> = {
  preferred: 'Preferred',
  good: 'Good',
  unrated: 'Unrated',
  needs_improvement: 'Needs improvement',
}

export const roleLabel: Record<AccountRole, string> = {
  super_admin: 'Super admin',
  admin: 'Admin',
  dispatcher: 'Dispatcher',
  operator: 'Operator',
}

export const reviewLabel: Record<ReviewStatus, string> = {
  draft: 'Draft',
  in_review: 'In review',
  approved: 'Approved',
  rejected: 'Rejected',
  superseded: 'Superseded',
}

export const calloutLabel: Record<CalloutStatus, string> = {
  awaiting_assignment: 'Awaiting assignment',
  assigned: 'Assigned',
  escalated: 'Escalated',
}
