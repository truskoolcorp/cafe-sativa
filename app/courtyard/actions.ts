'use server'

import { redirect } from 'next/navigation'
import { courtyardSeatCommand } from '@/lib/events/courtyard-policy'
import { getUpcomingEvents } from '@/lib/events'
import { courtyardAccess } from './access'

function finish(status: 'saved' | 'removed' | 'unavailable' | 'closed'): never {
  redirect(`/courtyard?seat=${status}`)
}

export async function changeCourtyardSeat(formData: FormData) {
  const command = courtyardSeatCommand(formData.get('eventId'), formData.get('intent'))
  const access = await courtyardAccess()
  if (!command || access.state !== 'member') finish('closed')
  const { db, user } = access

  if (command.intent === 'remove') {
    const { error } = await db.from('cs_courtyard_seats').delete()
      .eq('user_id', user.id).eq('event_id', command.eventId).select('event_id')
    if (error) finish('unavailable')
    finish('removed')
  }

  const events = await getUpcomingEvents({ limit: 12, futureOnly: true })
  if (!events.some(event => event.id === command.eventId && event.status === 'scheduled')) finish('closed')
  const { error } = await db.from('cs_courtyard_seats')
    .insert({ user_id: user.id, event_id: command.eventId })
  // The composite primary key makes a duplicate save equivalent to success.
  if (error?.code === '42501') finish('closed')
  if (error && error.code !== '23505') finish('unavailable')
  finish('saved')
}
