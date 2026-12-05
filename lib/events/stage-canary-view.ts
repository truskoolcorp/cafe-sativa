import { stageProgramStatusLabel, validStageProgram, type StageProgram } from './stage-program.ts'

/** Server-side projection for the *local* protected canary. No release or room evidence belongs in client props. */
export function toStageCanaryView(program: StageProgram) {
  if (program.state !== 'preview' || program.interaction.mode !== 'local_rehearsal' || !validStageProgram(program)) return null
  const { title, subtitle, disclosure } = program
  const { video, poster, accessibleLabel } = program.media
  const { accessibility, chatRules, startsAt } = program.lobby
  return {
    title, subtitle, disclosure,
    statusLabel: stageProgramStatusLabel(program),
    media: { video, poster, accessibleLabel },
    lobby: { accessibility, chatRules: [...chatRules], hasBoundStart: Boolean(startsAt) },
    reactions: [...program.interaction.reactions],
    links: program.ctas.flatMap(cta => cta.verification === 'verified' && cta.destination
      ? [{ id: cta.id, label: cta.label, href: cta.destination }] : []),
    heldLinks: program.ctas.flatMap(cta => cta.verification === 'held'
      ? [{ id: cta.id, label: cta.label }] : []),
    hasReplay: program.replay.status === 'ready' && Boolean(program.replay.href),
  }
}

export type StageCanaryView = NonNullable<ReturnType<typeof toStageCanaryView>>
