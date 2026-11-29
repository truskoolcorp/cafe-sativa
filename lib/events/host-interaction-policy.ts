// Pure server-side policy. Call with freshly resolved, trusted event assignments,
// never with event/identity information supplied by a visitor or voice client.
// null = event authority unavailable; [] = authoritative absence of active assignments.
export type HostEventAssignment = Readonly<{
  host: string
  role: 'performing' | 'involved'
  startsAt: number
  endsAt: number
}>
export type HostInteractionDecision =
  | { allowed: true }
  | { allowed: false; code: 'host_performing' | 'host_event_sign_in' | 'host_status_unavailable'; status: 409 | 503; message: string; offerSignIn: boolean }

export function hostInteractionPolicy(
  host: string,
  authenticated: boolean,
  assignments: readonly HostEventAssignment[] | null,
  now = Date.now(),
): HostInteractionDecision {
  if (!assignments || !Number.isFinite(now) || assignments.some(a =>
    !a.host || !['performing', 'involved'].includes(a.role) ||
    !Number.isFinite(a.startsAt) || !Number.isFinite(a.endsAt) || a.endsAt <= a.startsAt
  )) {
    return { allowed: false, code: 'host_status_unavailable', status: 503,
      message: 'Host availability is temporarily unavailable. Please try again shortly.', offerSignIn: false }
  }
  const active = assignments.filter(a => a.host === host && now >= a.startsAt && now < a.endsAt)
  if (active.some(a => a.role === 'performing')) {
    return { allowed: false, code: 'host_performing', status: 409,
      message: 'Your host is performing right now. Please come back after the set.', offerSignIn: false }
  }
  if (!authenticated && active.some(a => a.role === 'involved')) {
    return { allowed: false, code: 'host_event_sign_in', status: 409,
      message: 'Your host is busy with a live event. Sign in to check whether you can join the conversation, or continue exploring.', offerSignIn: true }
  }
  // An allowed result does not grant event membership, ticket, rate-limit,
  // ownership or provider entitlements. Existing checks remain mandatory.
  return { allowed: true }
}
