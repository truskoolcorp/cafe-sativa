'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import WatermarkReview from './WatermarkReview'
import ClipWebsiteRelease from './ClipWebsiteRelease'
import { clipHref, clipState, currentReference, groupReviewQueue, roomLabel, websiteHref, type ReviewAsset, type ReviewData, type ReviewGroup, type ReviewJob, type WebsiteItem } from './review-queue'
import styles from './review.module.css'

const checks = {
  geometry: 'Layout matches the approved room',
  furniture: 'Furniture and materials match',
  lighting: 'Lighting matches and looks natural',
  noPeople: 'No people or invented characters appear',
  noInventedText: 'No invented logos or distorted text',
  captionAccuracy: 'The caption accurately describes this clip',
}
const groups = [
  { key: 'action', label: 'Needs you', hint: 'Reviews and decisions you can make now.' },
  { key: 'waiting', label: 'Waiting', hint: 'In production, scheduled, or blocked. Nothing to approve yet.' },
  { key: 'history', label: 'Completed & stopped', hint: 'Recorded releases and stopped items. Open a row for its outcome.' },
] as const
const button = styles.button + ' ' + styles.secondary
const primary = styles.button + ' ' + styles.primary

async function post(path: string, body?: unknown) {
  const response = await fetch(path, { method: 'POST', ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
  const data = await response.json()
  if (!response.ok) throw Error(data.error || 'Unable to save. Try again.')
  return data
}

function RoomPreviewIntake({ onStaged }: { onStaged: (id: string) => void }) {
  const [room, setRoom] = useState('stage')
  const [file, setFile] = useState<File | null>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  async function stage() {
    if (!file || sending) return
    setSending(true); setError('')
    try {
      const response = await fetch(`/api/content/canonical-room-preview?room=${room}`, {
        method: 'POST', headers: { 'Content-Type': 'video/mp4' }, body: file,
      })
      const data = await response.json()
      if (!response.ok || !data.jobId) throw Error(data.error || 'The room preview was not added.')
      onStaged(data.jobId)
    } catch (e) { setError(e instanceof Error ? e.message : 'The room preview was not added.') }
    finally { setSending(false) }
  }
  return <details className={styles.details}>
    <summary>Add a room preview</summary>
    <p>Upload the approved-reference Stage or Gallery MP4. It goes to private review; this does not publish or start generation.</p>
    <fieldset className={styles.form} disabled={sending}>
      <label>Room <select value={room} onChange={event => setRoom(event.target.value)}><option value="stage">The Stage</option><option value="gallery">The Gallery</option></select></label>
      <label>Preview MP4 <input type="file" accept="video/mp4,.mp4" onChange={event => setFile(event.target.files?.[0] ?? null)} /></label>
      <button type="button" className={primary} disabled={!file} onClick={stage}>{sending ? 'Adding…' : 'Add to review queue'}</button>
    </fieldset>
    {error && <p role="alert" className={styles.meta}>{error}</p>}
  </details>
}

function ClipReview({ job, asset, items, related, refresh }: { job: ReviewJob; asset?: ReviewAsset; items: WebsiteItem[]; related?: WebsiteItem[]; refresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [watermark, setWatermark] = useState<string | null>(null)
  const [checked, setChecked] = useState<Record<string, boolean>>({})
  const [exports, setExports] = useState<Record<string,string>>({})
  const [exportCheck, setExportCheck] = useState<{ format: string; path: string } | null>(null)
  const [exportNotice, setExportNotice] = useState('')
  const [exportError, setExportError] = useState('')
  const [overrideReason, setOverrideReason] = useState('')
  const [rejectConfirmed, setRejectConfirmed] = useState(false)
  const [showReviewedVideo, setShowReviewedVideo] = useState(false)
  const validReference = currentReference(job, asset)
  const item = items.length === 1 ? items[0] : undefined
  const state = clipState(job, asset, item)
  const candidate = validReference && related?.length === 1 ? related[0] : undefined
  const reused = candidate && items.every(entry => ['pending_approval','archived'].includes(entry.status) &&
    entry.site_category === candidate.site_category && entry.title.trim() === candidate.title.trim()) ? candidate : undefined
  const checkCount = Object.keys(checks).filter(key => checked[key]).length
  const wantsReview = job.status === 'pending_qa'
  const hasRelease = job.status === 'approved' || Boolean(items.length && ['scheduled','published'].includes(job.status))
  const canOverride = ready && validReference && (wantsReview || (job.status === 'failed' && job.blocker?.includes('canonical accuracy review')))
  const canExport = ['approved','scheduled','published'].includes(job.status) && !job.slot_key.startsWith('canonical-still:')
  const legacyPilot = job.slot_key === '2026-10-07:bar'
  const canRunPilot = legacyPilot && ['planned','blocked','generating'].includes(job.status)
  const focusRelease = useRef(false)
  useEffect(() => {
    if (!hasRelease || !focusRelease.current) return
    focusRelease.current = false
    document.getElementById('clip-website-release')?.focus()
  }, [hasRelease])
  const sourceProof = JSON.stringify([job.updated_at, job.output_url, job.status, asset?.id, asset?.version, asset?.sha256, asset?.active, asset?.approved_at])
  const lastSource = useRef(sourceProof)
  useEffect(() => {
    if (lastSource.current === sourceProof) return
    lastSource.current = sourceProof
    setReady(false); setWatermark(null); setChecked({}); setRejectConfirmed(false); setOverrideReason(''); setExports({}); setExportCheck(null); setExportNotice(''); setExportError('')
  }, [sourceProof])
  async function review(action: 'approve' | 'reject' | 'override') {
    setBusy(true); setError(''); setMessage('')
    try {
      const data = await post('/api/content/review', {
        id: job.id, action, reason: action === 'override' ? overrideReason.trim() : undefined, checks: checked,
        canonicalSnapshot: asset ? { id: asset.id, sha256: asset.sha256, version: asset.version } : null,
      })
      setMessage(action === 'reject' ? 'Clip stopped. No automatic retry will run.'
        : data.websiteDraftWarning || 'Clip accuracy saved. Continue with Website release above.')
      if(action !== 'reject') focusRelease.current = true
      await refresh()
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to save review.') }
    finally { setBusy(false) }
  }
  async function exportVideo(format: 'feed' | 'landscape') {
    setBusy(true); setExportError(''); setExportNotice(''); setExportCheck(null)
    try {
      const data = await post('/api/content/video-export', { jobId: job.id, format })
      if (data.status === 'review_required' && data.objectPath) {
        setExportCheck({ format, path:data.objectPath })
        setExportNotice('Copy prepared. Check this download for watermarks. You can skip this if you only wanted the website video.')
        return
      }
      if (!data.url) throw Error('Export unavailable.')
      setExports(prev => ({ ...prev, [format]: data.url })); setExportNotice(data.message || 'Export ready.')
    } catch (e) { setExportError(e instanceof Error ? e.message : 'Export unavailable.') }
    finally { setBusy(false) }
  }
  async function pilot() {
    setBusy(true); setError(''); setMessage('')
    try {
      const data = await post('/api/content/pilot')
      setMessage(data.submitted ? 'Pilot submitted. No publication was triggered.' : data.blocker || 'Existing pilot checked.')
      await refresh()
    } catch (e) { setError(e instanceof Error ? e.message : 'Pilot unavailable.') }
    finally { setBusy(false) }
  }
  return <>
    <div className={styles.clipHeading}>
      <p className={styles.eyebrow}>{roomLabel(job.room)} · Video</p>
      <h1>{job.title}</h1>
      <span className={styles.badge}>{reused ? 'Already used on the website' : state.status}</span>
      {reused ? <p>This is a reused copy of the same website video. No new website draft or approval is needed.</p>
        : !hasRelease && <p>{state.next}</p>}
      {!hasRelease && job.caption && <details className={styles.details}><summary>Proposed caption</summary><p>{job.caption}</p></details>}
    </div>
    {reused ? <Link className={primary} href={websiteHref(reused.id)}>Open existing website record →</Link> : hasRelease && (
      items.length > 1 ? <section className={styles.nextAction} aria-label="Website release">
        <h2>More than one website record</h2><p>No new draft will be created. Open the intended record to check its status.</p>
        <ul>{items.map(entry => <li key={entry.id}><Link className={styles.textLink} href={websiteHref(entry.id)}>{entry.title} — {entry.status.replaceAll('_', ' ')}</Link></li>)}</ul>
      </section> : <ClipWebsiteRelease key={item ? `${item.id}:${item.updated_at}` : job.id} item={item} jobId={job.id}
        currentReference={validReference} watermark={job.output_url ? watermark : ''} refresh={refresh} request={post} />
    )}
    {message && <p className={styles.notice} role="status">{message}</p>}
    {error && <p className={`${styles.notice} ${styles.error}`} role="alert">{error}</p>}
    {reused && <button className={button} type="button" aria-expanded={showReviewedVideo} onClick={() => setShowReviewedVideo(open => !open)}>
      {showReviewedVideo ? 'Hide video and checks' : 'See video and checks'}
    </button>}
    {job.output_url && (!reused || showReviewedVideo) && <WatermarkReview key={sourceProof} jobId={job.id} onReady={setReady} onResult={setWatermark} compact={hasRelease && !reused} reference={asset && <div>
      <h3>{validReference ? 'Approved room reference' : 'Room reference (not current)'}</h3>
      <img src={asset.url} alt={`${roomLabel(job.room)} room reference`} className={styles.media} />
      <a className={styles.textLink} href={asset.url} target="_blank" rel="noreferrer">Open full-size reference ↗</a>
    </div>} />}
    {!job.output_url && <p className={styles.meta}>No private video is attached.</p>}
    {wantsReview && <details className={styles.details}>
      <summary>2. Accuracy review <span className={styles.badge}>{checkCount} of {Object.keys(checks).length} checked</span></summary>
      <p>Compare the clip with the current room reference and read the proposed caption. Approval does not publish it.</p>
      {!validReference && <p role="status">Approval is blocked until the clip has a current approved reference.</p>}
      {!ready ? <p>Load the private video before approving accuracy.</p> : watermark !== 'pass' && <p>Save a passing watermark check above before continuing.</p>}
      <fieldset className={styles.form} disabled={busy}>
        {Object.entries(checks).map(([key, label]) => <label key={key} className={styles.check}><input type="checkbox" checked={checked[key] || false} onChange={e => setChecked(p => ({ ...p, [key]: e.target.checked }))} /><span>{label}</span></label>)}
        <button type="button" className={primary} disabled={!ready || watermark !== 'pass' || !validReference || checkCount !== Object.keys(checks).length} onClick={() => review('approve')}>Approve clip accuracy</button>
      </fieldset>
    </details>}
    {canExport && <details className={styles.details}>
      <summary>Optional download copy</summary>
      <p>Use this only if you need a separate file. It doesn’t change the website video.</p>
      <div className={styles.actions}>{(['feed', 'landscape'] as const).map(format => <div key={format}><button className={button} disabled={busy} onClick={() => exportVideo(format)}>{format === 'feed' ? 'Prepare 4:5 copy' : 'Prepare 16:9 copy'}</button>{exports[format] && <a className={styles.textLink} href={exports[format]} target="_blank" rel="noreferrer">Open reviewed copy ↗</a>}</div>)}</div>
      {exportError && <p className={styles.error} role="alert">{exportError}</p>}
      {exportNotice && <p role="status">{exportNotice}</p>}
      {exportCheck && <WatermarkReview key={exportCheck.path} jobId={job.id} objectPath={exportCheck.path} />}
    </details>}
    <details className={styles.details}>
      <summary>Technical details &amp; other actions</summary>
      <p className={styles.meta}>Record: {job.slot_key}</p>
      {job.blocker && <p>{job.blocker}</p>}
      {asset && <p className={styles.meta}>Reference version: {asset.version}</p>}
      {job.status === 'submission_unknown' && <Link className={styles.textLink} href="/admin?view=genlog">Open generation log →</Link>}
      {legacyPilot && ['scheduled','published'].includes(job.status) && <a className={styles.textLink} href="https://app.metricool.com/planner/calendar?blogId=7605217" target="_blank" rel="noreferrer">Open the Café Sativa planner ↗</a>}
      {canRunPilot && <button className={button} disabled={busy} onClick={pilot}>{job.status === 'generating' ? 'Check existing pilot' : 'Run approved pilot · $1 reserved'}</button>}
      {canOverride && <fieldset className={styles.form} disabled={busy}>
        <label>Owner override reason <textarea value={overrideReason} maxLength={500} onChange={e => setOverrideReason(e.target.value)} /></label>
        <button className={button} disabled={overrideReason.trim().length < 10} onClick={() => review('override')}>Save owner override (does not publish)</button>
      </fieldset>}
      {wantsReview && <fieldset className={styles.form} disabled={busy}>
        <label className={styles.check}><input type="checkbox" checked={rejectConfirmed} onChange={e => setRejectConfirmed(e.target.checked)} />Stop this clip without retrying.</label>
        <button className={`${styles.button} ${styles.reject}`} disabled={!rejectConfirmed} onClick={() => review('reject')}>Reject clip</button>
      </fieldset>}
    </details>
  </>
}

export default function ContentReview({ jobId }: { jobId?: string }) {
  const router = useRouter()
  const [data, setData] = useState<ReviewData | null>(null)
  const [error, setError] = useState('')
  const [needsSignIn, setNeedsSignIn] = useState(false)
  const [loading, setLoading] = useState(true)
  const [group, setGroup] = useState<ReviewGroup>('action')
  const [search, setSearch] = useState('')
  const generation = useRef(0)
  const refresh = useCallback(async () => {
    const request = ++generation.current
    setLoading(true); setError(''); setNeedsSignIn(false)
    try {
      const r = await fetch(`/api/content/review?mode=inbox${jobId ? '&job=' + encodeURIComponent(jobId) : ''}`, { cache: 'no-store' })
      const body = await r.json()
      if (request !== generation.current) return
      if (!r.ok) {
        if (r.status === 401) { setNeedsSignIn(true); setData(null) }
        throw Error(body.error || 'Content Review could not load.')
      }
      setData(body)
    } catch (e) { if (request === generation.current) setError(e instanceof Error ? e.message : 'Content Review could not load.') }
    finally { if (request === generation.current) setLoading(false) }
  }, [jobId])
  useEffect(() => { void refresh(); return () => { generation.current++ } }, [refresh])
  const selected = jobId ? data?.jobs.find(job => job.id === jobId) : undefined
  const queue = !jobId && data ? groupReviewQueue(data) : null
  const query = search.trim().toLowerCase()
  const visible = queue && (query ? queue[group].filter(row => `${row.title} ${roomLabel(row.room)} ${row.kind} ${row.status}`.toLowerCase().includes(query)) : queue[group])
  return <main className={styles.page} aria-busy={loading}>
    <nav className={styles.breadcrumb} aria-label="Desk navigation">
      {jobId && <Link href="/admin/content">← Review queue</Link>}
      <Link href={websiteHref()}>Website publishing</Link>
      <Link href="/admin">Admin dashboard</Link>
    </nav>
    {!jobId && <header className={styles.header}>
      <div><p className={styles.eyebrow}>Café Sativa · Admin</p><h1>Content Review</h1><p>Start with <strong>Needs you</strong>. Open a clip to review it and publish it to the website from the same page.</p></div>
      <button type="button" className={button} onClick={refresh} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>
    </header>}
    {jobId && <div className={styles.breadcrumb}><button className={button} type="button" onClick={refresh} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh clip'}</button></div>}
    {error && <p className={`${styles.notice} ${styles.error}`} role="alert">{error}{needsSignIn && <> <Link className={styles.textLink} href={`/auth/signin?next=${encodeURIComponent(jobId ? clipHref(jobId) : '/admin/content')}`}>Sign in to Content Review →</Link></>}</p>}
    {loading && !data && <p role="status">Loading your review queue…</p>}
    {jobId && data && (selected ? <ClipReview key={selected.id} job={selected} asset={data.assets.find(asset => asset.id === selected.canonical_asset_id)} items={data.websiteItems} related={data.relatedWebsiteItems} refresh={refresh} /> : <p role="status">This clip could not be found.</p>)}
    {queue && data && <>
      <div className={styles.queueGroups} role="group" aria-label="Queue status">
        {groups.map(tab => <button type="button" key={tab.key} className={styles.queueTab} aria-pressed={group === tab.key} onClick={() => setGroup(tab.key)}><span>{tab.label}</span><strong>{queue[tab.key].length}</strong></button>)}
      </div>
      <section aria-label="Review queue" className={styles.queueSection}>
        <div className={styles.queueHeading}><div><h2>{groups.find(tab => tab.key === group)?.label}</h2><p>{groups.find(tab => tab.key === group)?.hint}</p></div>
          <label className={styles.search}>Find in this list<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Title, room or status" /></label>
        </div>
        {visible?.length ? <ul className={styles.queueList}>{visible.map(row => <li key={`${row.kind}:${row.key}`} className={styles.queueRow}>
          <div className={styles.queueTitle}><p className={styles.eyebrow}>{roomLabel(row.room)} · {row.kind}</p><h3>{row.title}</h3></div>
          <div><strong>{row.status}</strong><p>{row.next}</p></div>
          <Link className={group === 'action' ? primary : button} href={row.href} aria-label={`${row.link}: ${row.title}`}>{row.link} →</Link>
        </li>)}</ul> : <p role="status" className={styles.notice}>{query ? 'No matching items in this list.' : group === 'action' ? 'Nothing in this view needs your approval right now.' : 'No items in this view yet.'}</p>}
        {data.limited && <p className={styles.meta}>This view prioritizes items needing review and shows recent history. Counts are for the records loaded here.</p>}
      </section>
      <RoomPreviewIntake onStaged={id => router.push(clipHref(id))} />
      <details className={styles.details}><summary>Tools, references &amp; budget</summary>
        <p>Need to publish copy, find a reference, or track a social post? Use its own desk.</p>
        <div className={styles.actions}>
          <Link className={button} href={websiteHref()}>Website publishing</Link>
          <Link className={button} href="/admin?view=references">Master references</Link>
          <Link className={button} href="/admin?view=genlog">Generation log</Link>
          <Link className={button} href="/admin?view=publog">Delivery log</Link>
          <Link className={button} href="/admin/archive">Archive</Link>
        </div>
        <p className={styles.meta}>Generation {data.generationEnabled ? 'enabled' : 'paused'} · ${(data.monthlyReservedCents / 100).toFixed(2)} reserved of ${(data.monthlyLimitCents / 100).toFixed(2)} this month. Reservations are not invoices.</p>
      </details>
    </>}
  </main>
}
