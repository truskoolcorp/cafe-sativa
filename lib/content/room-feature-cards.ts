type Feature = {
  id: string
  site_category: string | null
  title: string
  copy_final: string
  media_url: string | null
  cover_url: string | null
  released: boolean
}

// Only the matching evergreen overview and room tour are interchangeable as
// card illustrations. Don't infer that unrelated content is a duplicate just
// because it uses the standard room cover.
const roomPairs = [
  ['community', 'A place for At the Table', ['At the Table: the Café Sativa conversation']],
  ['kitchen', 'Inside the virtual Kitchen', ['The Kitchen: featured chefs and Café Sativa After Dark']],
  ['bar', 'A moment at the virtual bar', ['A first look at The Bar']],
  ['cigar_lounge', 'The virtual Cigar Lounge', ['The Cigar Lounge: conversation, craft and guided formats']],
  ['stage', 'The Stage room preview', ['The Stage: voices, verses and an open floor']],
  ['gallery', 'The Gallery room preview', ['Gallery: art within the Café Sativa vision', 'Explore the Café Sativa Gallery']],
] as const

export function roomFeatureCards<T extends Feature>(items: readonly T[]) {
  const overviews = new Map<string, T>()
  const pairedOverviewIds = new Set<string>()
  for (const [category, tourTitle, overviewTitles] of roomPairs) {
    const tours = items.filter(item => item.site_category === category && item.title === tourTitle &&
      item.released && item.media_url && item.cover_url)
    if (tours.length !== 1) continue
    const tour = tours[0]
    const matches = items.filter(item => item.site_category === category && overviewTitles.some(title => item.title === title) &&
      item.released && !item.media_url && item.cover_url === tour.cover_url)
    if (matches.length !== 1) continue
    overviews.set(tour.id, matches[0])
    pairedOverviewIds.add(matches[0].id)
  }
  return items.filter(item => !pairedOverviewIds.has(item.id)).map(item => ({
    item,
    overview: overviews.get(item.id) ?? item,
  }))
}
