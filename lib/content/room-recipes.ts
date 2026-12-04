import type { RoomRecipe } from '@/components/events/HospitalityRoom'

export const KITCHEN_RECIPES = [
  {
    id: 'lemon-oregano-chickpeas',
    title: 'Lemon-Oregano Chickpeas',
    yield: 'Serves 2 · about 20 minutes',
    summary: 'A bright, one-pan chickpea dish with sweet tomatoes, garlic and oregano.',
    ingredients: ['1 (15 oz / 425 g) can chickpeas, drained and rinsed', '1 cup halved cherry tomatoes', '2 tbsp olive oil', '1 garlic clove, finely chopped', '½ tsp dried oregano', '1 tbsp lemon juice', 'Salt and black pepper to taste'],
    steps: ['Warm the oil in a skillet over medium heat. Add the tomatoes and cook for 5–7 minutes, stirring occasionally, until they soften.', 'Add the garlic and oregano and stir for 30 seconds. Add the chickpeas and cook for 4–5 minutes, stirring, until hot throughout.', 'Take the skillet off the heat. Stir in the lemon juice, then season with salt and pepper.'],
    servingNote: 'Serve warm with rice or crusty bread, or spoon over greens.',
  },
  {
    id: 'whipped-feta-with-lemon',
    title: 'Whipped Feta with Lemon',
    yield: 'Serves 4 as a starter · 10 minutes',
    summary: 'A salty, creamy spread for cucumbers, warm pita or roasted vegetables.',
    ingredients: ['5 oz (140 g) feta, drained', '½ cup plain Greek yogurt', '1 tbsp olive oil', '1 tsp finely grated lemon zest', '1 tsp lemon juice', 'Black pepper to taste'],
    steps: ['Add the feta, yogurt, oil, lemon zest and juice to a food processor. Blend until spreadable, scraping down the bowl as needed.', 'Spoon into a shallow bowl, finish with black pepper and serve chilled.'],
    servingNote: 'Contains milk. Start without extra salt; the feta usually brings enough.',
  },
] satisfies readonly RoomRecipe[]

export const BAR_RECIPES = [
  {
    id: 'rosemary-grapefruit-spritz',
    title: 'Rosemary Grapefruit Spritz',
    yield: 'Makes 1 · alcohol-free',
    summary: 'Tart grapefruit, a hint of rosemary and a dry, sparkling finish.',
    ingredients: ['3 oz (90 mL) grapefruit juice', '½ oz (15 mL) fresh lime juice', '½ oz (15 mL) simple syrup, or to taste', '3 oz (90 mL) chilled sparkling water', '1 rosemary sprig and ice'],
    steps: ['Stir the grapefruit juice, lime juice and syrup in a tall glass.', 'Fill the glass with ice, add the sparkling water and stir gently once.', 'Clap the rosemary sprig between your palms and tuck it into the glass.'],
    servingNote: 'Try this with the lemon-oregano chickpeas.',
  },
  {
    id: 'ginger-lime-fizz',
    title: 'Ginger Lime Fizz',
    yield: 'Makes 1 · alcohol-free',
    summary: 'Fresh lime and a little heat from ginger, finished with a mint sprig.',
    ingredients: ['¾ oz (22 mL) fresh lime juice', '4 oz (120 mL) chilled alcohol-free ginger beer', '2 oz (60 mL) chilled sparkling water', '1 mint sprig and ice'],
    steps: ['Fill a tall glass with ice and pour in the lime juice.', 'Add the ginger beer and sparkling water. Stir gently once.', 'Clap the mint sprig between your palms and add it just before serving.'],
    servingNote: 'Add more sparkling water for a drier finish.',
  },
] satisfies readonly RoomRecipe[]
