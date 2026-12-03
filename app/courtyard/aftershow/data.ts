import 'server-only'
import { courtyardEventPath } from '@/lib/events/courtyard-policy'
import { courtyardAccess } from '../access'

export async function aftershowAccess() {
  if (process.env.CS_COURTYARD_AFTERSHOW_ENABLED !== 'true') return { state: 'disabled' } as const
  return courtyardAccess()
}

type MemberAccess = Extract<Awaited<ReturnType<typeof aftershowAccess>>, { state: 'member' }>

export async function aftershowEvent(access: MemberAccess, slug: string) {
  if (!courtyardEventPath(slug)) return null
  const { data: event, error: eventError } = await access.db.from('my_events_v')
    .select('id,slug,title').eq('slug', slug).maybeSingle()
  if (eventError || !event) return null
  const { data: discussion, error } = await access.db.from('cs_courtyard_discussions')
    .select('event_id,closes_at').eq('event_id', event.id).maybeSingle()
  return error || !discussion ? null : { event, discussion }
}

export async function aftershowLinks(access: MemberAccess) {
  const { data: threads, error } = await access.db.from('cs_courtyard_discussions')
    .select('event_id').order('opens_at', { ascending: false }).limit(5)
  if (error || !threads?.length) return []
  const { data: events } = await access.db.from('my_events_v')
    .select('id,title,slug').in('id', threads.map(thread => thread.event_id))
  const byId = new Map((events ?? []).map(event => [event.id, event]))
  return threads.flatMap(thread => {
    const event = byId.get(thread.event_id)
    return event && courtyardEventPath(event.slug) ? [{ title: event.title, slug: event.slug }] : []
  })
}
