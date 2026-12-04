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


const ROOM_HOST_ACCESS = {
  stage: { hostId: 'ahnika', name: 'Ahnika', type: 'conversation', href: '/ask?host=ahnika', label: 'Talk to Ahnika' },
  bar: { hostId: 'laviche', name: 'Laviche', type: 'conversation', href: '/ask?host=laviche', label: 'Talk to Laviche' },
  gallery: { hostId: 'zaria', name: 'Zaria', type: 'room', href: '#curator-heading', label: 'Meet Zaria' },
  kitchen: { hostId: 'andromeda', name: 'Andromeda', type: 'room', href: '#room-host', label: 'Meet Andromeda' },
  cigar_lounge: { hostId: 'aurelio', name: 'Don Aurelio', type: 'room', href: '#room-host', label: 'Meet Don Aurelio' },
  community: { hostId: 'keith', name: 'Keith', type: 'room', href: '#room-schedule', label: 'See discussions with Keith' },
} as const satisfies Record<PublicRoom, { hostId: string; name: string; type: 'conversation' | 'room'; href: string; label: string }>

export function roomHostAccess(room: PublicRoom) {
  return ROOM_HOST_ACCESS[room]
}

export function publicRoomHostDirectory() {
  return (Object.keys(PUBLIC_ROOMS) as PublicRoom[]).map(room => {
    const access = roomHostAccess(room)
    const identity = PUBLIC_ROOMS[room]
    return {
      ...access,
      ...identity,
      label: access.type === 'room' ? access.label : `Meet ${access.name}`,
      roomHref: access.type === 'room' ? identity.href + access.href : identity.href,
    }
  })
}

export function roomDirectoryHost(hostId: string | null) {
  const aliases: Record<string, string> = { 'don-aurelio': 'aurelio', don_aurelio: 'aurelio' }
  const normalized = hostId === null ? null : (Object.prototype.hasOwnProperty.call(aliases, hostId) ? aliases[hostId] : hostId)
  return publicRoomHostDirectory().find(host => host.type === 'room' && host.hostId === normalized)
}
