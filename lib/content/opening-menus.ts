type MenuItem = { name: string; description: string; note?: string }
type MenuGroup = { title: string; items: readonly MenuItem[] }
type OpeningMenu = {
  roomTitle: string
  host: string
  introduction: string
  signature: MenuItem & { note: string }
  groups: readonly MenuGroup[]
  vip: MenuGroup
  companion: { href: string; label: string }
}

const bestOfBreadBoard: MenuItem = {
  name: 'Best of Bread Charcuterie Board',
  description: 'Warm sourdough and grilled flatbread with cured meats, Canarian cheese, olives, whipped lemon feta and seasonal preserves.',
  note: 'For sharing',
}

const tapas = [
  { name: 'Papas Arrugadas & Two Mojos', description: 'Salt-wrinkled potatoes with red pepper mojo and green herb mojo.' },
  { name: 'Whipped Lemon Feta', description: 'Feta and Greek yogurt whipped with lemon and olive oil, with cucumber and warm pita.' },
  { name: 'Charred Carrots & Smoky Chickpeas', description: 'Charred carrots, crisp chickpeas, lemon and dill.' },
  { name: 'Charred Octopus', description: 'Grilled octopus, crushed potatoes, green mojo and pickled red onion.' },
]

export const OPENING_MENUS = {
  bar: {
    roomTitle: 'The Bar',
    host: 'Laviche Cárdenas',
    introduction: 'Bright, dry pours for the terrace. Bolder flavors for after dark. Alcohol-free drinks with a section of their own.',
    signature: {
      name: 'La Viche',
      description: 'Viche from Colombia’s Pacific coast, tart lulo, a touch of fresh lime and panela. Shaken and served up.',
      note: 'Laviche’s signature',
    },
    groups: [
      { title: 'House Cocktails', items: [
        { name: 'Tenerife Golden Hour', description: 'Canary Islands rum, grilled pineapple, fresh lime and a pinch of sea salt.', note: 'House signature' },
        { name: 'Concrete Rose', description: 'Gin, hibiscus, lemon and a dry sparkling-wine finish.' },
        { name: 'Oak Cliff After Dark', description: 'Bourbon, orange bitters and demerara; an Old Fashioned with a Dallas nod.' },
        { name: 'Atlantic Highball', description: 'Dry vermouth, grapefruit, rosemary and soda. Light, herbal and tall.' },
      ] },
      { title: 'Alcohol-Free', items: [
        { name: 'Rosemary Grapefruit Spritz', description: 'Grapefruit, lime, rosemary and sparkling water.' },
        { name: 'Ginger Lime Fizz', description: 'Fresh lime, alcohol-free ginger beer, mint and soda.' },
        { name: 'Golden Hour, No Rum', description: 'Grilled pineapple, lime, ginger and soda, with a pinch of sea salt.' },
      ] },
      { title: 'Wine & Beer', items: [
        { name: 'By the Glass', description: 'Dry Canarian white, Canarian red and sparkling wine.' },
        { name: 'Beer', description: 'Local lager and a 0.0% beer.' },
      ] },
      { title: 'Tapas & Boards', items: [bestOfBreadBoard, ...tapas.slice(0, 3)] },
    ],
    vip: { title: 'VIP Botanical Pours', items: [
      { name: 'Bay & Orange Rum Highball', description: 'Canarian rum, culinary bay-infused syrup, orange and soda.' },
      { name: 'Lemon Verbena & White Grape Fizz', description: 'Lemon verbena infusion, white grape, lime and sparkling water.', note: 'Alcohol-free' },
    ] },
    companion: { href: '/kitchen#opening-menu', label: 'Explore The Kitchen menu' },
  },
  kitchen: {
    roomTitle: 'The Kitchen',
    host: 'Andromeda Zouganelis',
    introduction: 'Canarian ingredients and sauces, Greek island hospitality and a few Nordic touches. Start with plates for sharing and stay for something sweet.',
    signature: {
      name: 'Atlantic Fish, Green Mojo',
      description: 'Pan-seared fish of the day, crushed potatoes, shaved fennel and green mojo.',
      note: 'House signature',
    },
    groups: [
      { title: 'Tapas & Boards', items: [bestOfBreadBoard, ...tapas] },
      { title: 'From The Kitchen', items: [
        { name: 'Lemon-Oregano Chicken', description: 'Roast chicken with lemon, garlic and oregano, served with charred carrots and lemon yogurt.' },
        { name: 'Mojo Short Rib', description: 'Slow-braised beef, red mojo, crushed potatoes and pickled red onions.' },
        { name: 'Andromeda’s Lemon-Oregano Chickpeas', description: 'Chickpeas simmered with tomatoes, garlic and oregano, with fresh lemon and grilled flatbread.', note: 'Plant-forward' },
      ] },
      { title: 'Something Sweet', items: [
        { name: 'Orange & Olive Oil Cake', description: 'Orange-scented cake, yogurt and citrus compote.' },
        { name: 'Cold Stoned Seasonal Scoop', description: 'Signature pineapple-lime sorbet, with other scoops rotating seasonally.' },
      ] },
      { title: 'Kitchen × Bar Pairings', items: [
        { name: 'Charred Octopus', description: 'With La Viche: tart lulo and a touch of lime.' },
        { name: 'Lemon-Oregano Chickpeas', description: 'With the alcohol-free Rosemary Grapefruit Spritz.' },
        { name: 'Atlantic Fish', description: 'With dry Canarian white or Ginger Lime Fizz.' },
        { name: 'Mojo Short Rib', description: 'With Canarian red or Golden Hour, No Rum.' },
      ] },
    ],
    vip: { title: 'VIP Botanical Plates', items: [
      { name: 'Thyme & Citrus Carrots', description: 'Charred carrots, lemon zest and thyme-infused olive oil.' },
      { name: 'Lemon Verbena Custard', description: 'Lemon verbena steeped in cream, with orange compote.' },
    ] },
    companion: { href: '/bar#opening-menu', label: 'Explore The Bar menu' },
  },
  'cold-stoned': {
    roomTitle: 'Cold Stoned',
    host: 'Freya',
    introduction: 'Chill Different. Small scoops, bold flavors and a little Tenerife sunshine, from rich gelato to bright fruit sorbet.',
    signature: {
      name: 'Pineapple-Lime Sorbet',
      description: 'Pineapple and fresh lime with a clean, tart finish. The opening scoop we’d pair with a night at Café Sativa.',
      note: 'Signature scoop',
    },
    groups: [
      { title: 'Gelato', items: [
        { name: 'Canarian Banana & Caramel', description: 'Ripe banana gelato with a ribbon of dark caramel.' },
        { name: 'Dark Chocolate & Sea Salt', description: 'Deep cocoa with a clean sea-salt finish.' },
        { name: 'Roasted Pistachio', description: 'Roasted pistachio gelato with a toasted, nutty finish.' },
        { name: 'Orange & Olive Oil', description: 'Sweet orange and fruity olive oil in a cream gelato.' },
      ] },
      { title: 'Sorbet', items: [
        { name: 'Mango–Passion Fruit', description: 'Ripe mango with a sharp passion-fruit finish.' },
      ] },
      { title: 'From the Counter', items: [
        { name: 'Single Scoop', description: 'Pick one flavor in a cup or cone.' },
        { name: 'Double Scoop', description: 'Pick two flavors and make your own pairing.' },
        { name: 'Tasting Flight', description: 'Three small scoops for the indecisive or the curious.' },
      ] },
    ],
    vip: { title: 'VIP Botanical Scoops', items: [
      { name: 'Honey & Thyme Gelato', description: 'Honey gelato with cream steeped in culinary thyme.' },
      { name: 'Hibiscus-Lime Sorbet', description: 'Tart hibiscus infusion, fresh lime and a bright finish.' },
    ] },
    companion: { href: '/kitchen#opening-menu', label: 'Explore The Kitchen menu' },
  },
} satisfies Record<string, OpeningMenu>

export type OpeningMenuRoom = keyof typeof OPENING_MENUS
export type { MenuGroup }
