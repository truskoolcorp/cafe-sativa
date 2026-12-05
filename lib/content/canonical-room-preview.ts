import { createHash } from 'node:crypto'

// Exact offline motion exports, not a general upload surface. Retire a row when its
// room reference changes; a new room revision requires a new reviewed export.
const previews = {
  stage: {
    jobId: 'dbdfe374-1bca-44db-b150-63daa8c77c3c',
    assetId: 'c3fdd406-c739-4535-bf7f-60ec7e54fd09',
    sourceSha: '08787b1a4d8f14765000b778711758ad1110a050d072844ee7b755be353d3f2a',
    sha: '4203724b5966ac3887da9a36e21be7c278e07162e5507c4947d3a0ed3858b7a4',
    size: 2356462,
    title: 'The Stage room preview',
    caption: 'Take a look inside the virtual Stage, from the terrace seats to the mic.',
  },
  gallery: {
    jobId: '07d455e8-f8cf-4b60-a944-84a79e886618',
    assetId: '1ea38505-ea73-4b1a-bbda-75bbd9d0bced',
    sourceSha: '16cce496557645ed2921816e800d861f56ae0f4a6cf8ff57cf31fa635b21e887',
    sha: '5f4cd87613212de98efce85490324263e74c61db08eccaa96283288d42c16b40',
    size: 1807461,
    title: 'The Gallery room preview',
    caption: 'Take a look inside the virtual Gallery, where warm light meets the art on the walls.',
  },
} as const

export function canonicalRoomPreview(room: string | null) {
  return room === 'stage' || room === 'gallery' ? { room, ...previews[room] } : null
}

export function matchesRoomPreview(bytes: Buffer, candidate: NonNullable<ReturnType<typeof canonicalRoomPreview>>) {
  return bytes.length === candidate.size && bytes.toString('ascii', 4, 8) === 'ftyp' &&
    createHash('sha256').update(bytes).digest('hex') === candidate.sha
}
