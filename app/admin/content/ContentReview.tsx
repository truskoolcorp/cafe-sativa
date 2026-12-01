'use client'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import WatermarkReview from './WatermarkReview'
import styles from './review.module.css'
import { clipGroup, clipStatus, groups, hasApprovedReference } from './reviewQueue'

const checks = { geometry: 'Room layout matches the reference', furniture: 'Furniture and materials match', lighting: 'Lighting remains believable and consistent', noPeople: 'No people or invented characters appear', noInventedText: 'No invented logos or distorted text appear', captionAccuracy: 'Caption accurately describes the virtual venue' }
const pilotSlot = '2026-10-07:bar'
const plannerUrl = 'https://app.metricool.com/planner/calendar?blogId=7605217'
const guidance: Record<string, string> = {
  planned: 'A future room clip idea. Nothing to approve yet.',
  blocked: 'Resolve the setup requirements shown below before running this clip.',
  generating: 'The worker checks for finished footage every 15 minutes. Refresh this view for its preview.',
  pending_qa: 'Play the video, compare it with the reference, then complete the checks below.',
  approved: 'Clip accuracy was approved. Captions and release times are managed separately in Website programming.',
  scheduled: 'This clip is scheduled. You can review its delivery details in the planner.',
  published: 'Publication has been recorded. No action is needed.',
  failed: 'This clip needs attention. Review the details before attempting another generation.',
  submission_unknown: 'Submission needs checking before any retry to avoid a duplicate charge.',
}

function Disclosure({ label, children, target = false, className = '' }: { label: ReactNode; children: ReactNode; target?: boolean; className?: string }) {
  const [opened, setOpened] = useState(target)
  const ref = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (target && ref.current) {
      ref.current.open = true
      setOpened(true)
    }
  }, [target])
  return <details ref={ref} className={className} onToggle={event => setOpened(event.currentTarget.open)}>
    <summary>{label}</summary>
    {opened && children}
  </details>
}

export default function ContentReview({ jobId, embedded = false, onChanged }: { jobId?: string; embedded?: boolean; onChanged?: () => void } = {}) {
  const [data, setData] = useState<any>(null)
  const [targetJob, setTargetJob] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [socialPreviews, setSocialPreviews] = useState<Record<string,string>>({})
  async function prepareSocialPreview(jobId: string, format = 'feed') {
    setBusy(true); setError(''); setMessage('')
    try {
      const res=await fetch('/api/content/video-export',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jobId,format})})
      const result=await res.json()
      if(!res.ok || !result.url)throw new Error(result.error || 'Preview unavailable')
      setSocialPreviews(current=>({...current,[`${jobId}:${format}`]:result.url})); setMessage(result.message)
    } catch(err) {setError(err instanceof Error?err.message:'Preview unavailable')}
    finally {setBusy(false)}
  }
  const reviewedSources=useRef<Record<string,string>>({})
  const [selected, setSelected] = useState<Record<string, Record<string, boolean>>>({})
  async function load() {
    setLoading(true)
    try {
      const r = await fetch('/api/content/review', { cache: 'no-store' }), body = await r.json()
      if (!r.ok) throw new Error(body.error)
      const sources:Record<string,string>={}
      for(const job of body.jobs || []) {
        const asset=body.assets?.find((item:any)=>item.id===job.canonical_asset_id)
        sources[job.id]=JSON.stringify([job.output_url,job.status,asset?.id,asset?.sha256,asset?.version,asset?.active,asset?.approved_at])
      }
      const previous=reviewedSources.current
      setSelected(current=>Object.fromEntries(Object.entries(current).filter(([id])=>previous[id]===sources[id] && sources[id])))
      reviewedSources.current=sources
      setData(body); setError('')
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to load review data.') }
    finally { setLoading(false) }
  }
  useEffect(() => { void load() }, [])
  useEffect(() => {
    if (embedded || jobId) return
    const readHash = () => setTargetJob(window.location.hash.match(/^#(?:job|review)-([a-f0-9-]{36})$/i)?.[1] || '')
    readHash()
    window.addEventListener('hashchange', readHash)
    return () => window.removeEventListener('hashchange', readHash)
  }, [embedded, jobId])
  useEffect(() => {
    if (!targetJob || !data) return
    const frame = requestAnimationFrame(() => document.getElementById(`job-${targetJob}`)?.scrollIntoView({ block: 'start' }))
    return () => cancelAnimationFrame(frame)
  }, [targetJob, data])
  async function pilot() {
    setBusy(true); setError(''); setMessage('Checking the pilot. Please wait…')
    try {
      const r = await fetch('/api/content/pilot', { method: 'POST' })
      const body = await r.json()
      if (!r.ok) throw new Error(body.error)
      setMessage(body.submitted ? 'Pilot submitted. Check its result shortly.' : body.blocker || 'Pilot checked. See the current status below.')
      await load(); onChanged?.()
    } catch (e) { setMessage(''); setError(e instanceof Error ? e.message : 'Pilot unavailable.') }
    finally { setBusy(false) }
  }
  async function review(id: string, action: string, reason = '') {
    const job=data?.jobs.find((item:any)=>item.id===id)
    const asset=data?.assets.find((item:any)=>item.id===job?.canonical_asset_id)
    setBusy(true); setError(''); setMessage('Saving your review…')
    try {
      const r = await fetch('/api/content/review', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, action, reason, checks: selected[id], canonicalSnapshot:asset?{id:asset.id,sha256:asset.sha256,version:asset.version}:null }) })
      const body = await r.json()
      if (!r.ok) throw new Error(body.error)
      setSelected({}); setMessage(action !== 'reject' ? body.websiteDraftWarning || 'Clip accuracy approved. Open Website programming to review its caption, release time and optional social delivery.' : 'Clip rejected. No automatic paid retry will run.'); await load(); onChanged?.()
    } catch (e) { setMessage(''); setError(e instanceof Error ? e.message : 'Unable to save review.') }
    finally { setBusy(false) }
  }
  const locked = busy || loading
  const venues = data?.assets.filter((asset: any) => asset.kind === 'venue') || []
  const scoped = embedded || Boolean(jobId)
  const jobs = (data?.jobs || []).filter((job: any) => !jobId || job.id === jobId)
  const referenceFor = (job: any) => data?.assets.find((a: any) => a.id === job.canonical_asset_id)
  const queue = Object.fromEntries(groups.map(group => [group.key, jobs.filter((job: any) => clipGroup(job, referenceFor(job)) === group.key)]))
  const websitePending = (data?.websiteItems || []).filter((item: any) => item.status === 'pending_approval').length
  function renderJob(job: any) {
    const asset = referenceFor(job)
    const count = Object.keys(checks).filter(key => selected[job.id]?.[key]).length
    const currentReference = hasApprovedReference(asset)
    const canApprove = currentReference && !!job.previewUrl && count === Object.keys(checks).length
    return <article id={scoped ? `job-${job.id}` : undefined} key={job.id} className={styles.card}>
      {scoped && <div className={styles.cardTitle}><h3>{job.title}</h3><span className={`${styles.badge} ${['approved','scheduled','published'].includes(job.status) ? styles.success : ''}`}>{job.status.replaceAll('_', ' ')}</span></div>}
      {scoped && <p className={styles.meta}>{job.slot_key}</p>}<p>{job.caption}</p>
      <div className={styles.nextAction}><strong>{job.status === 'pending_qa' && job.previewUrl && currentReference ? 'What to review' : 'Status'}</strong><p>{job.status === 'pending_qa' && !(job.previewUrl && currentReference) ? 'This clip is not ready to approve. A playable preview and a current approved reference are needed.' : guidance[job.status] || 'See the job details below.'}</p>
        {job.slot_key === pilotSlot && ['planned','blocked','generating'].includes(job.status) && <button className={`${styles.button} ${styles.primary}`} disabled={locked} onClick={pilot}>{busy ? 'Working…' : job.status === 'generating' ? 'Check pilot result →' : 'Run approved 5-second pilot · $1 reserved →'}</button>}
        {job.slot_key === pilotSlot && ['scheduled','published'].includes(job.status) && <a className={`${styles.button} ${styles.primary}`} href={plannerUrl} target="_blank" rel="noreferrer">View scheduled post ↗</a>}
        {job.status === 'approved' && <Link className={`${styles.button} ${styles.primary}`} href="/admin?view=website">Review caption and release time →</Link>}
        {['approved','scheduled','published'].includes(job.status) && <button className={styles.button} disabled={locked} onClick={()=>prepareSocialPreview(job.id)}>Prepare social preview · 4:5</button>}
        {socialPreviews[`${job.id}:feed`] && <a className={`${styles.button} ${styles.primary}`} href={socialPreviews[`${job.id}:feed`]} target="_blank" rel="noreferrer">Open social preview ↗</a>}
        {['approved','scheduled','published'].includes(job.status) && <button className={styles.button} disabled={locked} onClick={()=>prepareSocialPreview(job.id,'landscape')}>Prepare landscape preview · 16:9</button>}
        {socialPreviews[`${job.id}:landscape`] && <a className={`${styles.button} ${styles.primary}`} href={socialPreviews[`${job.id}:landscape`]} target="_blank" rel="noreferrer">Open landscape preview ↗</a>}
        {job.status === 'pending_qa' && <a className={`${styles.button} ${styles.primary}`} href={`#review-${job.id}`}>Complete review below ↓</a>}
      </div>
      {job.output_url && <WatermarkReview jobId={job.id} revision={job.updated_at} />}
      {job.blocker && <details className={styles.details}><summary>{job.status === 'scheduled' ? 'Show delivery receipt' : 'Show setup details'}</summary><p>{job.blocker}</p></details>}
      <div className={styles.mediaGrid}>
        {job.previewUrl && <section><h4>Video preview</h4><video src={job.previewUrl} controls preload="metadata" className={styles.media} /><a className={styles.textLink} href={job.previewUrl} target="_blank" rel="noreferrer">Open video in a new tab ↗</a></section>}
        {asset && <section><h4>{currentReference?'Approved reference':'Reference requires attention'}</h4><p className={styles.meta}>Version {asset.version} · {currentReference?'Current approved master':'Approval is blocked; refresh Master References'}</p><img src={asset.url} alt={`Approved ${asset.subject} reference`} className={styles.media} /><a className={styles.textLink} href={asset.url} target="_blank" rel="noreferrer">Open full-size reference ↗</a></section>}
      </div>
      {['pending_qa','failed'].includes(job.status) && !!job.previewUrl && currentReference && (job.status !== 'failed' || (job.blocker || '').includes('canonical accuracy review')) && <div className={styles.actions}><button className={`${styles.button} ${styles.approve}`} disabled={locked} onClick={() => { const reason=window.prompt('Owner override: explain why this conceptual video is acceptable despite automated visual QA (10–500 characters). Approval prepares it for publishing but does not post immediately.'); if (reason === null) return; if (reason.trim().length < 10 || reason.trim().length > 500) { setError('Owner override needs a reason between 10 and 500 characters. No approval was saved.'); return; } void review(job.id,'override',reason.trim()); }}>✓ Owner override — approve conceptual rendering</button></div>}
      {job.status === 'pending_qa' && <fieldset id={`review-${job.id}`} className={styles.checklist} disabled={locked}>
        <legend>Accuracy review · {count} of {Object.keys(checks).length} complete</legend>
        <p>Check each statement after watching the whole clip.</p>
        {Object.entries(checks).map(([key, label]) => <label key={key} className={styles.check}><input type="checkbox" checked={selected[job.id]?.[key] || false} onChange={e => setSelected(p => ({ ...p, [job.id]: { ...p[job.id], [key]: e.target.checked } }))} /><span>{label}</span></label>)}
        <div className={styles.actions}><button className={`${styles.button} ${styles.approve}`} disabled={locked || !canApprove} aria-describedby={`approve-help-${job.id}`} onClick={() => review(job.id, 'approve')}>{busy ? 'Saving…' : '✓ Approve for reuse'}</button><button className={`${styles.button} ${styles.reject}`} disabled={locked} onClick={() => review(job.id, 'reject')}>Reject clip</button></div>
        <p id={`approve-help-${job.id}`} className={styles.meta}>{!currentReference ? 'A current approved room reference is required before approval.' : !job.previewUrl ? 'Refresh previews to load the video before approval.' : canApprove ? 'Ready to save your approval.' : `Complete all ${Object.keys(checks).length} checks to enable approval.`}</p>
      </fieldset>}
    </article>
  }
  function clipRows(items: any[]) {
    return items.map(job => <div key={job.id} id={`job-${job.id}`} className={styles.clipRow}>
      <Disclosure className={styles.clipDisclosure} target={job.id === targetJob}
        label={<><strong>{job.title}</strong><span className={styles.meta}>{clipStatus(job, clipGroup(job, referenceFor(job)))}</span></>}>
        {renderJob(job)}
      </Disclosure>
    </div>)
  }
  return <main className={styles.page} aria-busy={locked}>
    {!embedded && <Link className={`${styles.button} ${styles.secondary}`} href="/admin">← Content dashboard</Link>}
    <header className={styles.header}>
      <div><h1>{scoped ? 'Clip review' : 'Room clip review'}</h1>
        <p>{scoped ? 'Compare this clip with its approved reference. Approval does not publish it.' : 'This page is for short room videos only. Review a clip here when it has a playable preview and an approved room reference.'}</p>
      </div>
      <button className={`${styles.button} ${styles.secondary}`} onClick={load} disabled={locked}>{loading ? 'Refreshing…' : '↻ Refresh'}</button>
    </header>
    {!scoped && <nav className={styles.workflowLinks} aria-label="Other content workflows">
      <Link className={styles.textLink} href="/admin?view=website">Website programming{websitePending > 0 ? ` (${websitePending} drafts to review)` : ''} →</Link>
      <Link className={styles.textLink} href="/admin?view=approvals">All approvals →</Link>
      <Link className={styles.textLink} href="/admin/episodes">Character episode scripts →</Link>
    </nav>}
    {error && <div className={`${styles.notice} ${styles.error}`} role="alert"><strong>Couldn’t complete that step</strong><p>{error}</p></div>}
    {message && <div className={`${styles.notice} ${styles.success}`} role="status">{message}</div>}
    {loading && !data && <p role="status">Loading clips…</p>}
    {data && scoped && (jobs.length ? jobs.map(renderJob) : <p>This clip is not in the current review list.</p>)}
    {data && !scoped && <>
      <section className={styles.inbox} aria-labelledby="room-review-inbox">
        <h2 id="room-review-inbox">Ready for your review{queue.ready.length ? ` (${queue.ready.length})` : ''}</h2>
        {error ? <p>The list may be out of date. Refresh before deciding what needs a review.</p>
          : queue.ready.length === 0 ? <p>No room clips are ready for you to review right now. The room ideas below don’t need your approval.</p>
          : <p>Open a clip to compare it with its reference and approve it for reuse or reject it. Neither publishes anything.</p>}
        {clipRows(queue.ready)}
      </section>
      {groups.filter(group => group.key !== 'ready').map(group => queue[group.key].length > 0 && <Disclosure key={group.key}
        className={styles.queueDisclosure} target={queue[group.key].some((job: any) => job.id === targetJob)}
        label={<><strong>{group.title}</strong><span className={styles.meta}>{queue[group.key].length}</span></>}>
        {group.key === 'planned' && <p>Backlog only. These entries are ideas, not finished media or requests for approval.</p>}
        {group.key === 'waiting' && <p>These aren’t ready for standard review. Open an entry to see its status.</p>}
        {clipRows(queue[group.key])}
      </Disclosure>)}
      <Disclosure className={styles.queueDisclosure} label={<strong>Room references &amp; generation settings</strong>}>
        <div className={styles.summary}><span className={styles.badge}>Recurring generation: {data.generationEnabled ? 'enabled' : 'paused'}</span><span>Monthly generation limit: <strong>${(data.monthlyLimitCents / 100).toFixed(2)}</strong></span></div>
        <p>Reserved this month: <strong>${((data.monthlyReservedCents || 0)/100).toFixed(2)}</strong>. This is a generation limit, not a provider invoice.</p>
        {!venues.length && <p>No venue references registered yet.</p>}
        {venues.map((asset: any) => <div className={styles.reference} key={asset.id}><div><strong>{asset.subject}</strong><p className={styles.meta}>{asset.version} · {hasApprovedReference(asset) ? 'Approved' : 'Candidate'}</p></div><a className={`${styles.button} ${styles.secondary}`} href={asset.url} target="_blank" rel="noreferrer">View reference ↗</a></div>)}
      </Disclosure>
    </>}
  </main>
}
