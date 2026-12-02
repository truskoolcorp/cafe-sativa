import { findKitchenBar, kitchenBarUrl } from '@/lib/events/kitchen-bar-series'

export const dynamic = 'force-dynamic'
const icalTime = (iso: string) => iso.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')

export function GET(request: Request) {
  const dates = new URL(request.url).searchParams.getAll('date')
  const slot = dates.length === 1 ? findKitchenBar(dates[0]) : null
  if (!slot) return new Response(null, { status: 404 })
  const canonicalUrl = 'https://www.cafe-sativa.com' + kitchenBarUrl(slot.date)
  // Fold URLs per RFC 5545 (ASCII here, so characters equal bytes).
  const foldedUrl = ('URL:' + canonicalUrl).replace(/^(.{75})(.+)$/, '$1\r\n $2')
  const body = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Cafe Sativa//Saturday Kitchen and Bar//EN',
    'BEGIN:VEVENT',
    'UID:kitchen-bar-' + slot.date + '@cafe-sativa.com',
    'DTSTAMP:' + icalTime(new Date().toISOString()),
    'DTSTART:' + icalTime(slot.startsAt),
    'DTEND:' + icalTime(slot.endsAt),
    'SUMMARY:Saturday Kitchen and Bar (Self-guided)',
    'DESCRIPTION:Suggested start. A free self-guided cook-along.',
    foldedUrl,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
  return new Response(body, {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'attachment; filename="cafe-sativa-kitchen-and-bar-' + slot.date + '.ics"',
      'Cache-Control': 'private, no-store',
    },
  })
}
