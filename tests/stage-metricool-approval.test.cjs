const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createHash } = require('node:crypto')
const { captureStageApprovals } = require('../scripts/stage-metricool-approval.cjs')
const facebook = '105363501666032'
const instagram = 'cafesativainc'

function fixture() {
  const approval = { postId: '100', postUuid: '-901', network: 'facebook', caption: 'Virtual premiere — save your seat.',
    scheduledAt: '2026-11-30T23:00:00Z', mediaUrl: 'https://static.metricool.com/planner/202611/7605217-file-art.webp',
    mediaSha256: 'b'.repeat(64), expectedFacebookPageId: facebook, approvedAt: '2026-11-29T20:00:00Z', approvalRef: 'review:123' }
  const manifest = { brandId: '7605217', approvals: [approval] }
  const post = { id: 100, uuid: '-901', text: approval.caption, autoPublish: true, draft: false, media: [approval.mediaUrl],
    publicationDate: { timezone: 'America/Chicago', dateTime: '2026-11-30T17:00:00' }, providers: [{ network: 'facebook', status: 'PENDING' }],
    postApprovalData: { approvalStatus: 'approved' } }
  const stage = { id: 7605217, userId: 4174093, timezone: 'America/Chicago',
    networksData: { facebookData: facebook, instagramData: instagram } }
  const snapshot = { brandId: '7605217', capturedAt: '2026-11-29T20:05:00Z',
    settingsCapturedAt: '2026-11-29T20:05:00Z', brandSettings: [stage], data: [post] }
  return { approval, post, manifest, snapshot, now: Date.parse('2026-11-29T20:06:00Z') }
}

test('exports compatible bindings and review references without echoing the caption or provider snapshot', () => {
  const { approval, manifest, snapshot, now } = fixture()
  const result = captureStageApprovals(manifest, snapshot, now)
  assert.deepEqual(result.bindings, [{ postId: '100', postUuid: '-901', network: 'facebook', mediaUrl: approval.mediaUrl,
    captionSha256: createHash('sha256').update(approval.caption).digest('hex'), scheduledAt: approval.scheduledAt, expectedFacebookPageId: facebook }])
  assert.equal(result.settingsCapturedAt, snapshot.settingsCapturedAt)
  assert.equal(result.brandSettings, undefined)
  assert.equal(result.audit[0].approvalRef, 'review:123')
  assert.equal(result.audit[0].mediaSha256, approval.mediaSha256)
  assert(!JSON.stringify(result).includes(approval.caption))
})

test('missing provider approval cannot replace a manifest; independent Instagram approval can stand on its own', () => {
  const { approval, post, manifest, snapshot, now } = fixture()
  approval.network = post.providers[0].network = 'instagram'
  approval.expectedInstagramUsername = instagram
  delete post.postApprovalData
  assert.throws(() => captureStageApprovals(null, snapshot, now), /Reviewed manifest/)
  assert.equal(captureStageApprovals(manifest, snapshot, now).audit[0].account, instagram)
  post.postApprovalData = { approvalStatus: 'pending' }
  assert.throws(() => captureStageApprovals(manifest, snapshot, now), /provider approval/)
})

test('rejects published observations, corrections made after posting, and captures before review', () => {
  const { approval, post, manifest, snapshot, now } = fixture()
  post.providers[0].status = 'PUBLISHED'
  assert.throws(() => captureStageApprovals(manifest, snapshot, now), /exact pending/)
  post.providers[0].status = 'PENDING'
  approval.scheduledAt = '2026-11-29T20:06:00Z'
  assert.throws(() => captureStageApprovals(manifest, snapshot, now), /precede publication/)
  approval.scheduledAt = '2026-11-30T23:00:00Z'
  snapshot.capturedAt = '2026-11-29T19:55:00Z'
  assert.throws(() => captureStageApprovals(manifest, snapshot, now), /precede publication/)
})

test('fails closed on cross-account, modified content, date or identity collisions', () => {
  const { approval, post, manifest, snapshot, now } = fixture()
  approval.expectedFacebookPageId = '1172464628642964'
  assert.throws(() => captureStageApprovals(manifest, snapshot, now), /account mismatch/)
  approval.expectedFacebookPageId = facebook
  post.text += ' '
  assert.throws(() => captureStageApprovals(manifest, snapshot, now), /exact pending/)
  post.text = approval.caption
  approval.scheduledAt = '2026-11-31T23:00:00Z'
  assert.throws(() => captureStageApprovals(manifest, snapshot, now), /precede publication/)
  approval.scheduledAt = '2026-11-30T23:00:00Z'
  snapshot.data.push({ ...post, id: 101 })
  assert.throws(() => captureStageApprovals(manifest, snapshot, now), /ambiguous/)
})

test('rejects the repeated Chicago hour that the provider local timestamp cannot distinguish', () => {
  const { approval, post, manifest, snapshot } = fixture()
  approval.approvedAt = '2026-10-31T20:00:00Z'
  snapshot.capturedAt = '2026-10-31T20:05:00Z'
  snapshot.settingsCapturedAt = snapshot.capturedAt
  approval.scheduledAt = '2026-11-01T06:30:00Z'
  post.publicationDate.dateTime = '2026-11-01T01:30:00'
  assert.throws(() => captureStageApprovals(manifest, snapshot, Date.parse('2026-10-31T20:06:00Z')), /ambiguous Central time/)
})

test('checks the pending export within fifteen minutes of capture', () => {
  const { manifest, snapshot } = fixture()
  assert.equal(captureStageApprovals(manifest, snapshot, Date.parse('2026-11-29T20:20:00Z')).bindings.length, 1)
  snapshot.settingsCapturedAt = '2026-11-29T20:05:01Z'
  assert.throws(() => captureStageApprovals(manifest, snapshot, Date.parse('2026-11-29T20:20:01Z')), /export is stale/)
})

test('agreed but wrong connected accounts, or drift on either channel, never capture an approval', () => {
  const alias = fixture()
  alias.approval.expectedFacebookPageId = alias.snapshot.brandSettings[0].networksData.facebookData = '1172464628642964'
  assert.throws(() => captureStageApprovals(alias.manifest, alias.snapshot, alias.now), /preflight held/)
  const ig = fixture()
  ig.approval.network = ig.post.providers[0].network = 'instagram'
  ig.approval.expectedInstagramUsername = ig.snapshot.brandSettings[0].networksData.instagramData = 'wrong'
  assert.throws(() => captureStageApprovals(ig.manifest, ig.snapshot, ig.now), /preflight held/)
  const facebookOnly = fixture()
  delete facebookOnly.snapshot.brandSettings[0].networksData.instagramData
  assert.throws(() => captureStageApprovals(facebookOnly.manifest, facebookOnly.snapshot, facebookOnly.now), /preflight held/)
})

test('requires fresh independent settings instead of just approved destination fields', () => {
  const { manifest, snapshot, now } = fixture()
  for (const staleAt of [undefined, '2026-11-29T19:50:59Z', '2026-11-29T20:06:01Z']) {
    assert.throws(() => captureStageApprovals(manifest, { ...snapshot, settingsCapturedAt: staleAt }, now), /separately captured/)
  }
  assert.throws(() => captureStageApprovals(manifest, { ...snapshot, brandSettings: undefined, facebookPageId: facebook }, now), /preflight held/)
})

test('holds unreviewed first comments, shortened links and malformed binding fields', () => {
  const { approval, post, manifest, snapshot, now } = fixture()
  post.firstCommentText = 'Another destination'
  assert.throws(() => captureStageApprovals(manifest, snapshot, now), /unreviewed first comment/)
  post.firstCommentText = ''
  post.shortener = true
  assert.throws(() => captureStageApprovals(manifest, snapshot, now), /link shortening/)
  post.shortener = false
  assert.equal(captureStageApprovals(manifest, snapshot, now).bindings.length, 1)
  approval.mediaSha256 += '\n'
  assert.throws(() => captureStageApprovals(manifest, snapshot, now), /invalid or duplicate binding/)
})
