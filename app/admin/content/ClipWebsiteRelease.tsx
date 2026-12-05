'use client'
import { useState } from 'react'
import Link from 'next/link'
import { guestWebsiteHref, roomLabel, websiteHref, websiteState, type WebsiteItem } from './review-queue'
import styles from './review.module.css'

const primary = styles.button + ' ' + styles.primary
const formatTime = (iso: string) => new Date(iso).toLocaleString()

function localTime(iso: string) {
  const date = new Date(iso)
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset())
  return date.toISOString().slice(0, 16)
}

export default function ClipWebsiteRelease({item, jobId, currentReference, watermark, refresh, request}: {
  item?: WebsiteItem; jobId: string; currentReference: boolean; watermark: string | null
  refresh: () => Promise<void>; request: (path: string, body: unknown) => Promise<Record<string, unknown>>
}) {
  const future = item?.scheduled_at && Date.parse(item.scheduled_at) > Date.now() ? item.scheduled_at : ''
  const [copy, setCopy] = useState(item?.copy_draft || '')
  const [schedule, setSchedule] = useState(Boolean(future))
  const [time, setTime] = useState(future ? localTime(future) : '')
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const canEdit = currentReference && watermark === 'pass' && !saved
  const scheduledAt = schedule && time ? new Date(time).getTime() : NaN
  const invalidTime = schedule && !(scheduledAt > Date.now())

  async function submit(action: 'prepare_clip' | 'approve') {
    if (busy || !canEdit) return
    if (action === 'approve' && (!item?.updated_at || !copy.trim() || !confirmed || invalidTime)) return
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await request('/api/content/site', action === 'prepare_clip' ? { action, jobId } : {
        action, id: item!.id, sourceJobId: jobId, copy, expectedUpdatedAt: item!.updated_at, confirmAccuracy: true,
        scheduledAt: schedule ? new Date(scheduledAt).toISOString() : '', publishSocial: false,
      })
      if (action === 'approve' && result.saved === true) {
        setSaved(true)
        setNotice(typeof result.websiteWarning === 'string' ? result.websiteWarning :
          schedule ? 'Website approval saved for the selected time.' : 'Website approval saved. Checking publication status…')
      }
      await refresh()
    } catch (e) { setError(e instanceof Error ? e.message : 'The website action could not be completed.') }
    finally { setBusy(false) }
  }

  return <section id="clip-website-release" tabIndex={-1} className={styles.nextAction} aria-label="Website release">
    <h2>{item?.status === 'published' && item.published_at ? 'Published to the website' : 'Website release'}</h2>
    {item && item.status !== 'pending_approval' ? <>
      <p>{item.status === 'published' && item.published_at
        ? <>Release recorded {formatTime(item.published_at)}. <Link className={styles.textLink} href={guestWebsiteHref(item)} target="_blank" rel="noreferrer">View on the website ↗</Link></>
        : <>{websiteState(item).next}{item.scheduled_at && ` Release time: ${formatTime(item.scheduled_at)}.`}</>}</p>
      <Link className={styles.textLink} href={websiteHref(item.id)}>Open website record →</Link>
    </> : !currentReference ? <p>This clip needs the current approved room reference before it can go live.</p>
      : watermark === null ? <p>Checking the saved watermark review for this video…</p>
      : watermark === 'unavailable' ? <p>The existing watermark check couldn’t be read. Reload the private video below before continuing.</p>
      : watermark !== 'pass' ? <p>Save a passing watermark check below. Your clip accuracy approval is already saved.</p>
      : !item ? <>
        <p>Both video checks are saved. Prepare a website draft for this clip only. This doesn’t publish anything.</p>
        <button type="button" className={primary} disabled={busy} onClick={() => void submit('prepare_clip')}>{busy ? 'Preparing…' : 'Prepare website draft'}</button>
      </> : <>
        <p>Video approved. You’re publishing <strong>{item.title}</strong> to <strong>{roomLabel(item.site_category)}</strong> on the website only.</p>
        <fieldset className={styles.form} disabled={busy || saved}>
          <label>Website caption <textarea maxLength={15000} value={copy} onChange={event => { setCopy(event.target.value); setConfirmed(false) }} /></label>
          <label>When should it go live?
            <select value={schedule ? 'later' : 'now'} onChange={event => { setSchedule(event.target.value === 'later'); setConfirmed(false) }}>
              <option value="now">Now</option><option value="later">Schedule for later</option>
            </select>
          </label>
          {schedule && <label>Release date and time (your device’s time zone)
            <input type="datetime-local" value={time} onChange={event => { setTime(event.target.value); setConfirmed(false) }} />
            {invalidTime && <small>Choose a time in the future.</small>}
          </label>}
          <label className={styles.check}><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />I confirm this caption and release time.</label>
          <button type="button" className={primary} disabled={!item.updated_at || !copy.trim() || !confirmed || invalidTime} onClick={() => void submit('approve')}>
            {busy ? 'Saving…' : schedule ? 'Schedule on website' : 'Publish to website now'}
          </button>
        </fieldset>
        <details className={styles.details}><summary>Other publishing options</summary><Link className={styles.textLink} href={websiteHref(item.id)}>Open the full website record →</Link></details>
      </>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className={styles.notice + ' ' + styles.error}>{error}</p>}
  </section>
}
