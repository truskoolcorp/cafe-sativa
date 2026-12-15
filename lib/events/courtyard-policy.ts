const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const site = 'https://www.cafe-sativa.com'

export function courtyardEventPath(slug: string): string | null {
  return slug.length <= 120 && slugPattern.test(slug) ? `/events/${slug}` : null
}

export function courtyardShareUrl(slug: string): string | null {
  const path = courtyardEventPath(slug)
  return path ? `${site}${path}` : null
}

export function courtyardSeatCommand(eventId: unknown, intent: unknown) {
  if (typeof eventId !== 'string' || !uuidPattern.test(eventId)) return null
  if (intent !== 'save' && intent !== 'remove') return null
  return { eventId, intent } as const
}
