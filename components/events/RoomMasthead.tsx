import Image from 'next/image'
import type { ReactNode } from 'react'

export type RoomScene = { src: string; alt: string; fit?: 'contain' | 'cover'; position?: string }

export function RoomMasthead({ title, tagline, description, scene, media, children }: {
  title: string
  tagline: string
  description: string
  scene?: RoomScene
  media?: ReactNode
  children?: ReactNode
}) {
  return (
    <section aria-labelledby="room-title" data-room-masthead className="mx-auto grid max-w-7xl items-center gap-7 px-4 pb-9 pt-24 sm:px-6 md:grid-cols-[2fr_3fr] md:gap-9 md:pt-28 lg:px-8 lg:pb-14">
      <div className="md:py-4">
        <p className="mb-3 font-body text-xs font-semibold uppercase tracking-widest text-primary">{title}</p>
        <h1 id="room-title" className="font-heading text-4xl font-bold leading-tight sm:text-5xl">{tagline}</h1>
        <p className="mt-4 font-body text-base leading-relaxed text-muted-foreground">{description}</p>
        {children}
      </div>
      <div className="relative aspect-video overflow-hidden rounded-2xl border border-border bg-card">
        {media ?? (scene && <Image src={scene.src} alt={scene.alt} fill priority sizes="(min-width: 1280px) 720px, (min-width: 768px) 58vw, 100vw" className={scene.fit === 'cover' ? 'object-cover' : 'object-contain'} style={scene.position ? { objectPosition: scene.position } : undefined} />)}
      </div>
    </section>
  )
}
