import type { SupabaseClient } from '@supabase/supabase-js'

// Pass the existing privileged server client, never an audience client.
// Requires the draft schema to be installed and verified on an isolated DB.
const TABLE = 'cs_gallery_voice_dispatches'
type Occurrence = { key: string }

export function galleryVoiceLedger(db: Pick<SupabaseClient, 'from'>) {
  return {
    async reserve({ key }: Occurrence) {
      // INSERT ON CONFLICT DO NOTHING serializes contenders on the primary key.
      // Returned rows identify the winner without changing a prior reservation.
      const inserted = await db.from(TABLE)
        .upsert({ occurrence_key: key }, { onConflict: 'occurrence_key', ignoreDuplicates: true })
        .select('occurrence_key').maybeSingle()
      if (inserted.error) throw Error('Gallery dispatch reservation unavailable')
      if (inserted.data?.occurrence_key === key) return 'acquired' as const
      if (inserted.data) throw Error('Gallery dispatch reservation mismatch')

      const existing = await db.from(TABLE).select('provider_receipt_id').eq('occurrence_key', key).maybeSingle()
      if (existing.error || !existing.data) throw Error('Gallery dispatch reservation could not be reconciled')
      const receipt: unknown = existing.data.provider_receipt_id
      if (receipt === null) return 'pending' as const
      if (typeof receipt !== 'string' || !receipt.trim()) throw Error('Gallery dispatch receipt is invalid')
      return 'submitted' as const
    },

    async recordSubmitted({ key }: Occurrence, receiptId: string) {
      if (!receiptId || receiptId !== receiptId.trim() || receiptId.length > 256) throw Error('Invalid Gallery receipt')
      const saved = await db.from(TABLE).update({ provider_receipt_id: receiptId })
        .eq('occurrence_key', key).is('provider_receipt_id', null)
        .select('occurrence_key').maybeSingle()
      if (saved.error || saved.data?.occurrence_key !== key) throw Error('Gallery dispatch receipt was not saved')
    },
  }
}
