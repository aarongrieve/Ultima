import { Badge } from './ui'
import { availabilityLabel, calloutLabel, rankLabel, reviewLabel } from '../lib/types'
import type { Availability, CalloutStatus, OperatorRank, ReviewStatus } from '../lib/types'

export function AvailabilityBadge({ value }: { value: Availability }) {
  const tone = value === 'available_for_callouts' ? 'green' : value === 'unavailable' ? 'red' : 'amber'
  return <Badge tone={tone}>{availabilityLabel[value]}</Badge>
}

export function RankBadge({ value }: { value: OperatorRank | null }) {
  if (!value) return null
  const tone = value === 'preferred' ? 'green' : value === 'good' ? 'blue' : value === 'needs_improvement' ? 'red' : 'slate'
  return <Badge tone={tone}>{rankLabel[value]}</Badge>
}

export function ReviewBadge({ value }: { value: ReviewStatus }) {
  const tone = value === 'approved' ? 'green' : value === 'rejected' ? 'red' : value === 'in_review' ? 'amber' : 'slate'
  return <Badge tone={tone}>{reviewLabel[value]}</Badge>
}

export function CalloutBadge({ value }: { value: CalloutStatus }) {
  const tone = value === 'assigned' ? 'green' : value === 'escalated' ? 'red' : 'amber'
  return <Badge tone={tone}>{calloutLabel[value]}</Badge>
}
