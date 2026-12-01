import { readFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { ImageResponse } from 'next/og'
import { BAR_RECIPES, KITCHEN_RECIPES } from '@/lib/content/room-recipes'
import { selectCharacterRender } from '@/lib/content/character-render-routing'
import { formatEventDate } from '@/lib/events'
import { findKitchenBar } from '@/lib/events/kitchen-bar-series'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const values = new URL(request.url).searchParams.getAll('date')
  const slot = values.length === 1 ? findKitchenBar(values[0]) : null
  if (!slot) return new Response(null, { status: 404 })
  const dish = KITCHEN_RECIPES.find(recipe => recipe.id === slot.dish)
  const drink = BAR_RECIPES.find(recipe => recipe.id === slot.drink)
  if (!dish || !drink) return new Response(null, { status: 404 })

  // Only vetted, code-owned room derivatives. No user URL, paid provider, or image generation.
  const now = Date.now()
  const engine = selectCharacterRender({
    purpose: 'scheduled-room-card', canonicalApproved: true, voiceApproved: false, seconds: 1, maxCents: 0, now,
  }, [{
    vendor: 'local', model: 'next-og-room-card', capabilities: ['deterministic-layout'], maxSeconds: 1,
    executable: true, approvedScope: true, walletVerified: false, noWatermark: true,
    quoteCents: 0, quoteExpires: now + 60_000, balanceCents: 0,
  }])
  if (engine.status !== 'selected' || engine.vendor !== 'local') return new Response(null, { status: 503 })

  const [kitchen, bar] = await Promise.all([
    readFile(path.join(process.cwd(), 'public/rooms/andromeda-kitchen-host.webp')),
    readFile(path.join(process.cwd(), 'public/rooms/laviche-bar-host.webp')),
  ]).catch(() => [null, null])
  if (!kitchen || !bar) return new Response(null, { status: 503 })
  const time = formatEventDate(slot.startsAt)
  const photo = async (image: Buffer) => 'data:image/jpeg;base64,' + (await sharp(image).resize(600, 282, {fit:'cover',position:'centre'}).jpeg({quality:86}).toBuffer()).toString('base64')
  const [kitchenPhoto, barPhoto] = await Promise.all([photo(kitchen), photo(bar)])
  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', background: '#171111', color: '#fcf2e7' }}>
      <div style={{ display: 'flex', height: 282, overflow: 'hidden' }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img alt="" src={kitchenPhoto} width={600} height={282} style={{ objectFit: 'cover' }}/>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img alt="" src={barPhoto} width={600} height={282} style={{ objectFit: 'cover' }}/>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', padding: '22px 62px 0', borderTop: '3px solid #dcb086', flex: 1 }}>
        <div style={{ display: 'flex', color: '#e4b890', fontSize: 24, letterSpacing: 4 }}>CAFÉ SATIVA / WEEKLY SERIES</div>
        <div style={{ display: 'flex', marginTop: 6, fontSize: 62, fontWeight: 700 }}>Saturday Kitchen × Bar</div>
        <div style={{ display: 'flex', fontSize: 30, marginTop: 7 }}>{dish.title}</div>
        <div style={{ display: 'flex', fontSize: 30, color: '#e4b890' }}>+ {drink.title}</div>
        <div style={{ display: 'flex', marginTop: 18, fontSize: 23, color: '#f1ded2' }}>
          {time.dateShort} / 11 a.m. Dallas suggested start / Free and self-guided
        </div>
      </div>
    </div>,
    {
      width: 1200, height: 630,
      headers: { 'Cache-Control': 'public, max-age=3600, s-maxage=86400', 'X-Content-Type-Options': 'nosniff' },
    },
  )
}
