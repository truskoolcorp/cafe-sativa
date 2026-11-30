// Presentation-only replacement for identified legacy copy. A later editorial revision wins.
const copyByTitle = new Map<string, { legacy: string; text: string }>([
  ['A place for At the Table', { legacy: 'The approved virtual long-table setting', text: 'Take a seat at the virtual long table, a space for stories and good conversation.' }],
  ['The virtual Cigar Lounge', { legacy: 'Explore the virtual Café Sativa Cigar Lounge', text: 'Step inside the virtual Cigar Lounge and meet Don Aurelio Vanté.' }],
  ['At the Table: the Café Sativa conversation', { legacy: 'At the Table is a 90-minute long-table conversation', text: 'Join founder Keith Ingram and Laviche around the long table for stories about Café Sativa, the people behind it, and the community taking shape. Check the events calendar for the next gathering.' }],
  ['The Kitchen: featured chefs and Café Sativa After Dark', { legacy: 'Fusion cuisines are one of Café Sativa', text: 'Explore global flavors with Kitchen host Andromeda Zouganelis. Watch the calendar for guest-chef sessions, cooking conversations, and Café Sativa After Dark.' }],
  ['The Cigar Lounge: conversation, craft and guided formats', { legacy: 'Laviche’s established Cigar Lounge formats', text: 'Settle in with Don Aurelio Vanté for conversations on cigar craft and pairing traditions. Check the events calendar for dates and membership details.' }],
  ['The Bar: explore the future venue vision', { legacy: 'Explore the approved virtual Café Sativa bar preview', text: 'Take a look around the virtual bar: warm light, thoughtful drinks, and room for good conversation.' }],
  ['Gallery: art within the Café Sativa vision', { legacy: 'Art is one of Café Sativa’s core creative directions', text: 'Visit the Gallery with Zaria Solenne, discover the work on display, and explore the stories behind it.' }],
  ['The Stage: voices, verses and an open floor', { legacy: 'The Stage brings Café Sativa’s music and spoken-word intentions', text: 'The Stage brings together acoustic sets, verse, comedy and spoken word. Find upcoming shows and details on how to join.' }],
  ['Inside the virtual Kitchen', { legacy: 'A first look at the virtual Café Sativa Kitchen', text: 'Take a first look at The Kitchen, where global flavors and good conversation come together.' }],
  ['A moment at the virtual bar', { legacy: 'A preview of the virtual Café Sativa bar', text: 'Step into the virtual bar for a look at the room and its warm, relaxed atmosphere.' }],
])

export function visitorFeatureCopy(title: string, fallback: string): string {
  const copy = copyByTitle.get(title)
  return copy && fallback.trimStart().startsWith(copy.legacy) ? copy.text : fallback
}
