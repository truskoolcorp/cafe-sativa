// Only known legacy blurbs are rewritten. Later editorial updates pass through.
// The website's release, approval and media checks are separate from copy.
const legacyFeatures = [
  ['stage', 'The Stage: voices, verses and an open floor', 'music and spoken-word intentions',
    'Take the mic or settle in for a set. Ahnika’s open-mic format gives each performer three minutes for a song, verse or spoken word. Laviche’s Comedy Night Open Floor makes space for stand-up and improv. Check The Stage for upcoming dates and sign-ups.'],
  ['kitchen', 'The Kitchen: featured chefs and Café Sativa After Dark', 'the historical June date',
    'Explore Andromeda’s Kitchen for recipes, cook-alongs and guest-chef sessions. Café Sativa After Dark brings food, conversation and creative challenges together. Check The Kitchen for the menu preview and upcoming sessions.'],
  ['cigar_lounge', 'The Cigar Lounge: conversation, craft and guided formats', 'Earlier June and July planning dates',
    'Explore cigar craft in the Cigar Lounge, from blind tastings and whisky pairings to conversations with master blenders. Check the calendar for session dates and access details.'],
  ['bar', 'The Bar: explore the future venue vision', 'This page does not announce operating hours',
    'Step into the warm light of The Bar. Explore Laviche’s Tenerife opening menu preview, make an alcohol-free drink at home, or check the calendar for mixology sessions.', 'A first look at The Bar'],
  ['gallery', 'Gallery: art within the Café Sativa vision', 'fusion cuisines in the virtual venue',
    'Get closer to the art and the people behind it. Explore the collection and visit The Gallery for new work, artist conversations and exhibition updates.', 'Explore the Café Sativa Gallery'],
  ['community', 'At the Table: the Café Sativa conversation', 'the earlier planning date',
    'Pull up a chair with Keith and Laviche. At the Table is a long-table conversation about culture, ideas and the people shaping Café Sativa. Check At the Table for upcoming conversations.'],
  ['kitchen', 'Inside the virtual Kitchen', 'menus and guest appearances remain to be confirmed',
    'Take a first look around the virtual Kitchen. See what Andromeda is planning for Tenerife in the opening menu preview.'],
  ['kitchen', 'Inside the virtual Kitchen', 'an available menu or a booked class',
    'Take a first look around the virtual Kitchen. Visit The Kitchen for Andromeda’s recipes and the Tenerife opening menu preview.'],
  ['cigar_lounge', 'The virtual Cigar Lounge', 'not a booked tasting or available product offer',
    'Look around the virtual Cigar Lounge, a space for stories, craft and conversation. Visit the room for Don Aurelio’s podcast and upcoming sessions.'],
  ['community', 'A place for At the Table', 'the approved virtual long-table setting',
    'Take a look at the long table where the Café Sativa community comes together for conversation.'],
  ['venue', 'Cold Stoned: the street-opening concept', 'actual hours and menus are not yet announced',
    'Take a peek at Cold Stoned’s planned street-side gelato counter. Explore the Tenerife gelato menu preview; opening hours will be announced separately.'],
  ['venue', 'Cold Stoned: the interior concept', 'inside the approved virtual Cold Stoned gelato concept',
    'Step inside the planned Cold Stoned gelato counter and see the space behind Freya’s menu.'],
  ['venue', 'Inside the virtual lounge', 'shape the atmosphere we are building',
    'Step inside the virtual Lounge, a place for music, art and conversation.'],
  ['venue', 'The virtual Courtyard', 'approved outdoor concept',
    'Take a quieter moment in Café Sativa’s virtual Courtyard.'],
] as const

type GuestFeature = { title: string; site_category: string | null; copy_final: string }

export function guestSiteFeatureCopy(item: GuestFeature): Pick<GuestFeature, 'title' | 'copy_final'> {
  const copy = item.copy_final.toLowerCase()
  const entry = legacyFeatures.find(([category, title, oldText]) =>
    category === item.site_category && title === item.title && copy.includes(oldText.toLowerCase()))
  return entry ? { title: entry[4] ?? item.title, copy_final: entry[3] } : { title: item.title, copy_final: item.copy_final }
}
