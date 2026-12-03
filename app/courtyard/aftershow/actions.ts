'use server'

import { redirect } from 'next/navigation'
import { courtyardEventPath } from '@/lib/events/courtyard-policy'
import { aftershowAccess, aftershowEvent } from './data'

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const reasons = ['spam', 'harassment', 'privacy', 'other']

export async function changeAftershow(form: FormData) {
  const slug = form.get('slug')
  if (typeof slug !== 'string' || !courtyardEventPath(slug)) redirect('/courtyard')
  const route = `/courtyard/aftershow/${slug}`
  function back(status: 'queued' | 'duplicate' | 'updated' | 'reported' | 'blocked' | 'unavailable' | 'invalid'): never {
    redirect(`${route}?result=${status}`)
  }

  const access = await aftershowAccess()
  if (access.state !== 'member') redirect('/courtyard')
  const info = await aftershowEvent(access, slug)
  if (!info) redirect('/courtyard')
  const { db, user } = access
  const eventId = info.event.id
  const intent = form.get('intent')

  if (intent === 'submit') {
    const input = form.get('body')
    const body = typeof input === 'string' ? input.trim() : ''
    if (!body || body.length > 600) back('invalid')
    const { error } = await db.from('cs_courtyard_notes').insert({ event_id: eventId, author_id: user.id, body })
    if (error?.code === '23505') back('duplicate')
    if (error) back('unavailable')
    back('queued')
  }

  if (intent === 'unblock') {
    const guest = form.get('guest')
    if (typeof guest !== 'string' || !uuid.test(guest)) back('invalid')
    const { data, error } = await db.from('cs_courtyard_blocks').delete()
      .eq('blocker_id', user.id).eq('blocked_id', guest).select('blocked_id')
    back(!error && data?.length ? 'updated' : 'unavailable')
  }

  const id = form.get('postId')
  if (typeof id !== 'string' || !uuid.test(id)) back('invalid')
  if (intent === 'withdraw' || intent === 'approve' || intent === 'hide') {
    const state = intent === 'approve' ? 'visible' : intent === 'hide' ? 'hidden' : 'withdrawn'
    const { data, error } = await db.from('cs_courtyard_notes').update({ state })
      .eq('id', id).eq('event_id', eventId).select('id')
    back(!error && data?.length ? 'updated' : 'unavailable')
  }
  if (intent === 'review-reports') {
    const { data, error } = await db.from('cs_courtyard_note_reports').update({ reviewed: true })
      .eq('post_id', id).eq('event_id', eventId).eq('reviewed', false).select('post_id')
    back(!error && data?.length ? 'updated' : 'unavailable')
  }
  if (intent === 'report') {
    const reason = form.get('reason')
    if (typeof reason !== 'string' || !reasons.includes(reason)) back('invalid')
    const { error } = await db.from('cs_courtyard_note_reports')
      .insert({ event_id: eventId, post_id: id, reporter_id: user.id, reason })
    back(!error || error.code === '23505' ? 'reported' : 'unavailable')
  }
  if (intent === 'block') {
    const { data: note } = await db.from('cs_courtyard_notes').select('author_id')
      .eq('id', id).eq('event_id', eventId).eq('state', 'visible').neq('author_id', user.id).maybeSingle()
    if (!note) back('unavailable')
    const { error } = await db.from('cs_courtyard_blocks').insert({ blocker_id: user.id, blocked_id: note.author_id })
    back(!error || error.code === '23505' ? 'blocked' : 'unavailable')
  }
  back('invalid')
}
