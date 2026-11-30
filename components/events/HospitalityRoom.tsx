import Image from 'next/image'
import Link from 'next/link'
import { Button } from '@/components/ui/button'

export type RoomRecipe = {
  id: string
  title: string
  summary: string
  yield: string
  ingredients: readonly string[]
  steps: readonly string[]
  servingNote: string
}

export function RoomHost({
  id, name, buttonLabel, description, scheduleLabel, recipeLabel,
}: {
  id: 'andromeda' | 'laviche'
  name: string
  buttonLabel: string
  description: string
  scheduleLabel: string
  recipeLabel?: string
}) {
  return (
    <div className="grid items-center gap-6 sm:grid-cols-[8rem_1fr]">
      <Image
        src={`/api/hosts/portrait?host=${id}`}
        alt={name}
        width={128}
        height={160}
        unoptimized
        className="h-40 w-32 rounded-xl border border-border bg-background object-contain"
      />
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-primary">Meet your host</p>
        <h2 className="mt-2 font-heading text-3xl font-bold">{name}</h2>
        <p className="mt-3 max-w-2xl leading-relaxed text-muted-foreground">{description}</p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Button asChild><Link href={`/ask?host=${id}`}>{buttonLabel}</Link></Button>
          <Button asChild variant="outline"><Link href="#room-schedule">{scheduleLabel}</Link></Button>
          {recipeLabel && <Button asChild variant="ghost"><Link href="#recipes">{recipeLabel}</Link></Button>}
        </div>
      </div>
    </div>
  )
}

export function RoomRecipes({ title, recipes, library = false }: {
  title: string
  recipes: readonly RoomRecipe[]
  library?: boolean
}) {
  return (
    <section aria-labelledby="recipes" className="border-t border-border bg-card/30 px-4 py-14 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl">
        <p className="text-xs font-semibold uppercase tracking-widest text-primary">Make it at home</p>
        <h2 id="recipes" className="mt-2 scroll-mt-24 font-heading text-3xl font-bold sm:text-4xl">{title}</h2>
        <div className="mt-7 grid gap-5 md:grid-cols-2">
          {recipes.map(recipe => (
            <article key={recipe.id} id={recipe.id} className="scroll-mt-24 rounded-xl border border-border bg-background p-5 sm:p-7">
              <p className="text-sm text-primary">{recipe.yield}</p>
              <h3 className="mt-2 font-heading text-2xl font-bold">{recipe.title}</h3>
              <p className="mt-2 text-muted-foreground">{recipe.summary}</p>
              <details className="mt-5">
                <summary className="cursor-pointer font-semibold text-primary">Ingredients and method</summary>
                <h4 className="mt-4 font-semibold">Ingredients</h4>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
                  {recipe.ingredients.map(item => <li key={item}>{item}</li>)}
                </ul>
                <h4 className="mt-4 font-semibold">Method</h4>
                <ol className="mt-2 list-decimal space-y-2 pl-5 text-muted-foreground">
                  {recipe.steps.map(step => <li key={step}>{step}</li>)}
                </ol>
                <p className="mt-4 text-sm text-muted-foreground">{recipe.servingNote}</p>
              </details>
            </article>
          ))}
        </div>
        {library && <Button asChild variant="outline" className="mt-6"><Link href="/library?kind=recipe">Browse the recipe collection</Link></Button>}
      </div>
    </section>
  )
}
