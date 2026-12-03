import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { changeAftershow } from '../actions'
import { aftershowAccess, aftershowEvent } from '../data'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'After the Show', robots: { index: false, follow: false } }

const feedback: Readonly<Record<string, string>> = {
  queued: 'Your reflection is awaiting moderator review.',
  duplicate: 'You’ve already left your reflection for this show.',
  updated: 'Updated.',
  reported: 'Report sent privately to the event moderators.',
  blocked: 'Guest blocked. Blocking hides your reflections from each other as guests; assigned moderators can still review them.',
  unavailable: 'Couldn’t complete that action. It may no longer be available.',
  invalid: 'Check the entry and try again.',
}

type Note = { id: string; author_id: string; state: string; body: string }
type Report = { post_id: string; reason: string }

function NoteAction({ slug, postId, intent, label }: { slug: string; postId: string; intent: string; label: string }) {
  return <form action={changeAftershow}>
    <input type="hidden" name="slug" value={slug} /><input type="hidden" name="postId" value={postId} />
    <button type="submit" className="text-sm text-primary underline" name="intent" value={intent}>{label}</button>
  </form>
}

export default async function AftershowPage({ params, searchParams }: {
  params: { slug: string }; searchParams?: { result?: string | string[] }
}) {
  const access = await aftershowAccess()
  if (access.state === 'disabled') notFound()
  if (access.state !== 'member') redirect('/courtyard')
  const info = await aftershowEvent(access, params.slug)
  if (!info) notFound()
  const { event, discussion } = info
  const { db, user } = access
  const slug = event.slug
  const fields = 'id,author_id,state,body'
  const [mine, feed, grant, blocks] = await Promise.all([
    db.from('cs_courtyard_notes').select(fields).eq('event_id', event.id).eq('author_id', user.id).maybeSingle(),
    db.from('cs_courtyard_notes').select(fields).eq('event_id', event.id).eq('state', 'visible')
      .neq('author_id', user.id).order('created_at', { ascending: false }).limit(40),
    db.from('cs_courtyard_moderators').select('event_id').eq('event_id', event.id).eq('user_id', user.id).maybeSingle(),
    db.from('cs_courtyard_blocks').select('blocked_id').eq('blocker_id', user.id).order('blocked_id').limit(50),
  ])
  const moderator = Boolean(!grant.error && grant.data)
  const [pending, reports] = moderator ? await Promise.all([
    db.from('cs_courtyard_notes').select(fields).eq('event_id', event.id).eq('state', 'pending')
      .neq('author_id', user.id).order('created_at').limit(30),
    db.from('cs_courtyard_note_reports').select('post_id,reason').eq('event_id', event.id)
      .eq('reviewed', false).order('created_at').limit(60),
  ]) : [null, null]

  const reportGroups = new Map<string, Set<string>>()
  for (const report of (reports?.data ?? []) as Report[]) {
    const reasons = reportGroups.get(report.post_id) ?? new Set<string>()
    reasons.add(report.reason)
    reportGroups.set(report.post_id, reasons)
  }
  const reportedNotes = reportGroups.size ? await db.from('cs_courtyard_notes').select(fields)
    .eq('event_id', event.id).in('id', [...reportGroups.keys()]) : null
  const raw = searchParams?.result
  const status = typeof raw === 'string' && Object.hasOwn(feedback, raw) ? feedback[raw] : undefined
  const open = Date.parse(discussion.closes_at) > Date.now()

  return <main className="mx-auto max-w-3xl px-4 pb-20 pt-24 sm:px-8 sm:pt-28">
    <Link href="/courtyard" className="text-sm text-primary underline">Back to The Courtyard</Link>
    <p className="mt-6 text-xs font-semibold uppercase tracking-[0.3em] text-primary">After the Show · Private pilot</p>
    <h1 className="mt-2 font-heading text-4xl">{event.title}</h1>
    <p className="mt-3 text-muted-foreground">What stayed with you? Leave one short reflection for the group. A moderator reviews each reflection before it appears.</p>
    {status && <p role="status" className="mt-5 rounded-lg border p-3">{status}</p>}

    <section className="mt-7 rounded-2xl border bg-card p-5" aria-labelledby="your-reflection">
      <h2 className="font-heading text-xl" id="your-reflection">Your reflection</h2>
      {mine.error ? <p className="mt-2">Couldn’t load your reflection.</p> : mine.data ? <>
        <p className="mt-2 text-sm text-muted-foreground">Status: {mine.data.state === 'visible' ? 'published' : mine.data.state}</p>
        {['pending', 'visible'].includes(mine.data.state) && <>
          <p className="my-3 whitespace-pre-wrap break-words">{mine.data.body}</p>
          <NoteAction slug={slug} postId={mine.data.id} intent="withdraw" label="Withdraw my reflection" />
        </>}
      </> : open ? <form action={changeAftershow} className="mt-3 space-y-3">
        <input type="hidden" name="slug" value={slug} />
        <label className="block text-sm" htmlFor="reflection">Share up to 600 characters</label>
        <textarea id="reflection" name="body" maxLength={600} required rows={3} className="w-full rounded-lg border bg-background p-3" />
        <button className="rounded-lg border border-primary px-4 py-2 text-sm text-primary" name="intent" value="submit">Submit for review</button>
      </form> : <p className="mt-2 text-muted-foreground">This discussion has closed to new reflections.</p>}
    </section>

    <section className="mt-7" aria-labelledby="guest-reflections">
      <h2 className="font-heading text-xl" id="guest-reflections">Guest reflections</h2>
      {feed.error ? <p className="mt-3">Couldn’t load reflections.</p> : !feed.data?.length
        ? <p className="mt-3 text-muted-foreground">No other reflections to show yet.</p>
        : <ul className="mt-4 space-y-3">{(feed.data as Note[]).map(note => <li className="rounded-xl border bg-card p-4" key={note.id}>
          <p className="text-xs text-muted-foreground">Café guest · …{note.author_id.slice(-6)}</p>
          <p className="my-3 whitespace-pre-wrap break-words">{note.body}</p>
          <div className="flex flex-wrap gap-4">
            <NoteAction slug={slug} postId={note.id} intent="block" label="Block guest" />
            <form action={changeAftershow} className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="slug" value={slug} /><input type="hidden" name="postId" value={note.id} />
              <label className="sr-only" htmlFor={`reason-${note.id}`}>Report reason</label>
              <select id={`reason-${note.id}`} name="reason" required defaultValue="" className="rounded border bg-background p-1 text-sm">
                <option value="" disabled>Choose report reason</option>
                <option value="spam">Spam</option><option value="harassment">Harassment</option>
                <option value="privacy">Privacy</option><option value="other">Other</option>
              </select>
              <button name="intent" value="report" className="text-sm text-primary underline">Report privately</button>
            </form>
          </div>
        </li>)}</ul>}
    </section>

    {!blocks.error && !!blocks.data?.length && <details className="mt-7 rounded-xl border p-4">
      <summary>Manage blocked guests</summary>
      <ul className="mt-3 space-y-2">{blocks.data.map(block => <li key={block.blocked_id}>
        <form action={changeAftershow}>
          <input type="hidden" name="slug" value={slug} /><input type="hidden" name="guest" value={block.blocked_id} />
          <button name="intent" value="unblock" className="text-sm text-primary underline">Unblock guest (…{block.blocked_id.slice(-6)})</button>
        </form>
      </li>)}</ul>
    </details>}

    {moderator && <section className="mt-9 rounded-xl border border-primary/40 bg-card p-5" aria-labelledby="staff-review">
      <h2 className="font-heading text-xl" id="staff-review">Private moderator queue</h2>
      <p className="mt-2 text-sm text-muted-foreground">Only moderators assigned to this show can see this queue. Reviewing a report doesn’t automatically hide the post.</p>
      {pending?.error || reports?.error || reportedNotes?.error
        ? <p role="status" className="mt-3">Part of the review queue is unavailable.</p> : null}
      {(pending?.data ?? []).map(note => <article key={note.id} className="mt-4 rounded-lg border p-3">
        <h3 className="text-xs uppercase text-muted-foreground">Pending reflection</h3>
        <p className="my-2 whitespace-pre-wrap break-words">{note.body}</p>
        <div className="flex gap-4">
          <NoteAction slug={slug} postId={note.id} intent="approve" label="Approve" />
          <NoteAction slug={slug} postId={note.id} intent="hide" label="Decline" />
        </div>
      </article>)}
      {(reportedNotes?.data ?? []).map(note => <article key={note.id} className="mt-4 rounded-lg border p-3">
        <h3 className="text-xs uppercase text-muted-foreground">Reported · {[...(reportGroups.get(note.id) ?? [])].join(', ')}</h3>
        <p className="my-2 whitespace-pre-wrap break-words">{note.body}</p>
        <div className="flex gap-4">
          {note.state === 'visible' && note.author_id !== user.id && <NoteAction slug={slug} postId={note.id} intent="hide" label="Hide reflection" />}
          <NoteAction slug={slug} postId={note.id} intent="review-reports" label="Mark reports reviewed" />
        </div>
      </article>)}
    </section>}
  </main>
}
