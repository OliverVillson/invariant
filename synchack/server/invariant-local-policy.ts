import { randomUUID } from 'node:crypto'
import type { Decide } from './gate.ts'

// Local workspaces can start without a separate service. Only an authenticated
// owner can release a change, through the same review gate as external policies.
export const localReview: Decide = async request => {
  const inspectable = request.diff !== null && request.context.source === 'sync'
  return {
    event_id: request.event_id,
    decision_id: randomUUID(),
    decision: inspectable ? 'review' : 'block',
    policy: {
      verdict: inspectable ? 'review' : 'deny',
      rule_ids: [inspectable ? 'local.owner_review' : 'local.unreviewable'],
    },
    detector: { verdict: 'not_run' },
    policy_version: 'local-review-1',
    reason: inspectable
      ? 'Le responsable de l’espace doit vérifier cette modification avant publication.'
      : 'Le contrôle local ne peut pas vérifier cette modification (conflit, contenu binaire ou trop volumineux).',
  }
}

export async function localReviewProbe() {
  return { health: { ok: true, ready: true, mock: false, mode: 'human_review' }, scopes: null }
}
