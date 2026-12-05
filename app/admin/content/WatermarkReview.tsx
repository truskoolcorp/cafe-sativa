'use client'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import styles from './review.module.css'

type Preview = { url: string; sha256: string; objectPath: string; expectedReviewAt: string | null; recorded: string }
const checkLabel: Record<string, string> = { pass: 'Passed', fail: 'Third-party mark found', needs_review: 'Needs review' }

export default function WatermarkReview({ jobId, reference, onReady, onResult, objectPath, compact }: { jobId: string; reference?: ReactNode; onReady?: (ready: boolean) => void; onResult?: (result: string | null) => void; objectPath?: string; compact?: boolean }) {
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [result, setResult] = useState('needs_review')
  const [evidence, setEvidence] = useState('')
  const [complete, setComplete] = useState(false)
  const [method, setMethod] = useState('personal')
  const epoch = useRef(0)
  const blob = useRef<string | null>(null)
  const request = useRef<AbortController | null>(null)
  const clearPreview = useCallback(() => {
    epoch.current++
    request.current?.abort()
    if (blob.current) URL.revokeObjectURL(blob.current)
    blob.current = null
  }, [])
  const load = useCallback(async (notice = '') => {
    clearPreview()
    const current = epoch.current
    const abort = new AbortController()
    request.current = abort
    setBusy(true); setPreview(null); setEvidence(''); setComplete(false); setResult('needs_review'); onReady?.(false); onResult?.(null); setMessage(notice)
    try {
      const r = await fetch(`/api/content/watermark-review?jobId=${encodeURIComponent(jobId)}${objectPath ? '&objectPath=' + encodeURIComponent(objectPath) : ''}`, { cache: 'no-store', signal: abort.signal })
      if (!r.ok) throw Error('The private video could not load. Try again.')
      const sha256 = r.headers.get('X-Media-Sha256') || '', reviewedPath = r.headers.get('X-Media-Path') || ''
      if (!/^[a-f0-9]{64}$/.test(sha256) || !reviewedPath || (objectPath && reviewedPath !== objectPath)) throw Error('Could not verify the video. Try again.')
      const bytes = await r.blob()
      if (current !== epoch.current) return
      const url = URL.createObjectURL(bytes)
      blob.current = url
      setPreview({ url, sha256, objectPath: reviewedPath, expectedReviewAt: r.headers.get('X-Review-At') || null, recorded: r.headers.get('X-Review-Result') || '' })
      onReady?.(true); onResult?.(r.headers.get('X-Review-Result') || '')
    } catch (e) {
      if (current === epoch.current) { onResult?.('unavailable'); setMessage(e instanceof Error ? e.message : 'Preview unavailable.') }
    } finally { if (current === epoch.current) setBusy(false) }
  }, [clearPreview, jobId, onReady, onResult, objectPath])
  useEffect(() => { void load(); return clearPreview }, [clearPreview, load])

  async function save() {
    if (!preview || !complete || !evidence.trim() || busy) return
    const current = epoch.current
    setBusy(true); setMessage('Saving watermark check…')
    try {
      const r = await fetch('/api/content/watermark-review', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobId, objectPath: preview.objectPath, sha256: preview.sha256, expectedReviewAt: preview.expectedReviewAt, result,
          fullClipReviewed: complete, evidence: `${method === 'assisted' ? 'AI-assisted inspection, recorded by authenticated operator' : 'Personal inspection by authenticated operator'}: ${evidence.trim()}` }),
      })
      const body = await r.json()
      if (current !== epoch.current) return
      if (!r.ok || !body.saved) throw Error(body.error || 'Watermark check was not saved.')
      await load('Watermark check saved. This did not approve or publish the video.')
    } catch (e) { if (current === epoch.current) setMessage(e instanceof Error ? e.message : 'Watermark check was not saved.') }
    finally { if (current === epoch.current) setBusy(false) }
  }
  const content = <>
    <div className={styles.mediaGrid}>
      <div>
        <h3>{objectPath ? 'Optional download preview' : 'Video to review'}</h3>
        {preview ? <video src={preview.url} controls playsInline preload="metadata" className={styles.media} aria-label="Video to review" /> :
          busy ? <p role="status">Loading private video…</p> : <button className={`${styles.button} ${styles.secondary}`} onClick={() => void load()}>Reload private video</button>}
      </div>
      {reference}
    </div>
    <details className={styles.details} open={objectPath && preview?.recorded !== 'pass' ? true : undefined}>
      <summary>{objectPath ? 'Download copy watermark check' : '1. Watermark check'} <span className={styles.badge}>{preview ? checkLabel[preview.recorded] || 'Not recorded' : 'Status unavailable'}</span></summary>
      <p>Watch the whole video and look for third-party marks. Café Sativa and owned brand marks are allowed.</p>
      {preview && <fieldset className={styles.form} disabled={busy}>
        <label>Result <select aria-label="Watermark result" value={result} onChange={e => setResult(e.target.value)}>
          <option value="needs_review">Needs review / uncertain</option><option value="fail">Third-party watermark present</option><option value="pass">No third-party watermark observed</option>
        </select></label>
        <label>What did you check? <textarea maxLength={800} value={evidence} onChange={e => setEvidence(e.target.value)} /></label>
        <label className={styles.check}><input type="checkbox" checked={complete} onChange={e => setComplete(e.target.checked)} />I checked the entire video.</label>
        <details><summary>Inspection method and file details</summary>
          <label>Method <select value={method} onChange={e => setMethod(e.target.value)}><option value="personal">Personal inspection</option><option value="assisted">AI-assisted inspection (describe actual coverage)</option></select></label>
          <p className={styles.meta}>File hash: <code>{preview.sha256}</code></p>
        </details>
        <button type="button" className={`${styles.button} ${styles.primary}`} disabled={!complete || !evidence.trim()} onClick={save}>Save watermark check</button>
      </fieldset>}
    </details>
    {objectPath && preview?.recorded === 'pass' && <a className={`${styles.button} ${styles.primary}`} href={preview.url} download="cafe-sativa-reviewed-export.mp4">Download reviewed copy</a>}
    {message && <p role="status">{message}</p>}
  </>
  return compact && preview?.recorded === 'pass'
    ? <details className={styles.details}><summary>Reviewed video &amp; watermark check (passed)</summary>{content}</details>
    : <section aria-label="Private video and watermark check">{content}</section>
}
