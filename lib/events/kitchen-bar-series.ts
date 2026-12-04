export const SERIES_PATH = '/events/kitchen-and-bar'
export const SERIES_TITLE = 'Saturday Kitchen × Bar'
const FIRST = Date.UTC(2026, 11, 5)
const WEEK = 7 * 86400_000
const DURATION = 25 * 60_000
const pairings = [
  ['lemon-oregano-chickpeas', 'rosemary-grapefruit-spritz'],
  ['whipped-feta-with-lemon', 'ginger-lime-fizz'],
  ['lemon-oregano-chickpeas', 'ginger-lime-fizz'],
  ['whipped-feta-with-lemon', 'rosemary-grapefruit-spritz'],
] as const
const dallasHour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hourCycle: 'h23' })

export function occurrence(index: number) {
  if (!Number.isSafeInteger(index) || index < 0 || index > 5200) return null
  const day = FIRST + index * WEEK
  const candidate = day + 11 * 3600_000
  // Sample an hour on the same local date, safely away from overnight DST.
  const observed = Number(dallasHour.formatToParts(candidate).find(part => part.type === 'hour')?.value)
  const start = candidate + (11 - observed) * 3600_000
  const [dish, drink] = pairings[index % pairings.length]
  return { date: new Date(day).toISOString().slice(0, 10), startsAt: new Date(start).toISOString(), endsAt: new Date(start + DURATION).toISOString(), dish, drink }
}

export function upcomingKitchenBar(now = new Date(), count = 4) {
  const validCount = Math.max(0, Math.min(8, Math.floor(count)))
  if (!Number.isFinite(now.getTime()) || !Number.isFinite(validCount)) return []
  const guess = Math.max(0, Math.floor((now.getTime() - FIRST) / WEEK) - 1)
  const slots = []
  for (let i = guess; i < guess + validCount + 3 && slots.length < validCount; i++) {
    const next = occurrence(i)
    if (next && Date.parse(next.endsAt) > now.getTime()) slots.push(next)
  }
  return slots
}

export function findKitchenBar(date: unknown) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const i = (Date.parse(date + 'T00:00:00Z') - FIRST) / WEEK
  const found = occurrence(i)
  // Reject overflowing values normalized by Date.parse and earlier Saturdays.
  return found?.date === date ? found : null
}

export const kitchenBarUrl = (date: string) => SERIES_PATH + '?date=' + encodeURIComponent(date)
