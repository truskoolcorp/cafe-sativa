import { AHNIKA_QA_END, AHNIKA_PREMIERE_START } from './ahnika-premiere-window'
import { HIT_EM_PREMIERE } from './hit-em-premiere'

// These were public, owner-approved shows. This editorial history never
// grants playback, changes an event record, or reads private recordings.
const shows = [
  {
    title: 'Ahnika Merlot — Already Gone',
    description: 'An intimate acoustic set on The Stage.',
    startsAt: AHNIKA_PREMIERE_START,
    archiveFrom: AHNIKA_QA_END,
    href: '/events/ahnika-already-gone',
    image: '/events/ahnika-acoustic-set.webp',
    action: 'Premiere details',
    vip: true,
  },
  {
    title: HIT_EM_PREMIERE.title,
    description: 'THE Verse Alkemist’s music video premiere and release gathering.',
    startsAt: HIT_EM_PREMIERE.startsAt,
    // Date the calendar treatment changed, not an asserted performance end.
    archiveFrom: '2026-12-03T03:40:00.000Z',
    href: HIT_EM_PREMIERE.path,
    action: 'Release party details',
    image: '/events/hit-em-release-party.svg',
    vip: false,
  },
] as const

export function pastStageShows(now = Date.now()) {
  return shows.filter((show) => now >= Date.parse(show.archiveFrom))
}

export function hitEmIsPast(now = Date.now()) {
  return pastStageShows(now).some((show) => show.href === HIT_EM_PREMIERE.path)
}
