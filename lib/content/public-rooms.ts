/** Public room identity. Calendar categories are not alternative room URLs. */
export const PUBLIC_ROOMS = {
  stage: { href: '/stage', title: 'The Stage', host: 'Ahnika Merlot', image: '/events/ahnika-acoustic-set.webp', alt: 'Ahnika Merlot at the microphone with her acoustic guitar.' },
  kitchen: { href: '/kitchen', title: 'The Kitchen', host: 'Andromeda Zouganelis', image: '/rooms/andromeda-kitchen-host.webp', alt: 'Andromeda Zouganelis in her black chef wrap in the Café Sativa Kitchen.' },
  bar: { href: '/bar', title: 'The Bar', host: 'Laviche Cárdenas', image: '/rooms/laviche-bar-host.webp', alt: 'Laviche Cárdenas behind The Bar in her black Concrete Rose signature corset dress.' },
  cigar_lounge: { href: '/cigar-lounge', title: 'Cigar Lounge', host: 'Don Aurelio Vanté', image: '/rooms/aurelio-cigar-lounge-host.webp', alt: 'Don Aurelio Vanté seated in the Café Sativa Cigar Lounge.' },
  gallery: { href: '/gallery', title: 'The Gallery', host: 'Zaria Solenne', image: '/rooms/zaria-gallery-host.webp', alt: 'Zaria Solenne inside the Café Sativa Gallery, with artwork on the walls.' },
  community: { href: '/at-the-table', title: 'At the Table', host: 'Keith Ingram', image: '/rooms/keith-table-host.webp', alt: 'Keith Ingram seated at the table at Café Sativa.' },
} as const

export type PublicRoom = keyof typeof PUBLIC_ROOMS

export function roomEventsHref(room: PublicRoom) {
  return `/events?category=${room}`
}
