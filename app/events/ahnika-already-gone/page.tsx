import Link from 'next/link'
import { notFound } from 'next/navigation'
import StagePremiereRefresh from '@/components/events/StagePremiereRefresh'
import StageLobby from '@/components/events/StageLobby'
import StagePremiereVideo from '@/components/events/StagePremiereVideo'
import StageTimedArtistLink from '@/components/events/StageTimedArtistLink'
import { AHNIKA_AUDIENCE_SCHEDULE, AHNIKA_PREMIERE_SLUG as slug, AHNIKA_PREMIERE_START, AHNIKA_PREMIERE_END, ahnikaAudiencePhase, ahnikaPlaybackOpen, isCanonicalAhnikaPremiere } from '@/lib/events/ahnika-premiere-window'
import { ahnikaTrackCta } from '@/lib/events/ahnika-track-cta'
import { LoungeRoom } from '@/app/lounge/LoungeRoom'
import { loungeMembershipTier } from '@/lib/lounge-membership'
import { vipReplayMembershipHref } from '@/lib/events/vip-replay-selection'
import { loungeDisplayName } from '@/lib/lounge-speaker'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'
export const revalidate = 0

const startsAt = AHNIKA_PREMIERE_START
const audience = AHNIKA_AUDIENCE_SCHEDULE
const localDoors = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago', month: 'long', day: 'numeric',
  hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
}).format(audience.doors)
const lobbyIntro = 'Good evening, Café Sativa! Let’s give our artist a warm welcome in the chat. Tonight on The Stage: an intimate acoustic performance of “Already Gone.” Please welcome Ahnika Merlot.'

const canonicalUrl = `https://www.cafe-sativa.com/events/${slug}`
const title = 'Ahnika Merlot — Already Gone'
const description = 'Ahnika Merlot’s intimate acoustic premiere of “Already Gone” on The Stage at Café Sativa.'

export const metadata = {
  title,
  description,
  alternates: { canonical: canonicalUrl },
  openGraph: {
    title: `${title} | Café Sativa`,
    description,
    type: 'website' as const,
    url: canonicalUrl,
  },
}

export default async function AhnikaPremierePage() {
  const supabase = createClient()
  const { data: event } = await supabase.from('events')
    .select('id, slug, starts_at, ticket_price_cents, status, presenter_name')
    .eq('slug', slug).maybeSingle()
  if (!event || !isCanonicalAhnikaPremiere(event)) notFound()

  const serverNow = Date.now()
  const phase = ahnikaAudiencePhase(event, serverNow)
  const chatOpen = phase === 'mingling' || phase === 'hosted'
  const started = serverNow >= audience.kickoff
  const finished = serverNow >= AHNIKA_PREMIERE_END
  const artistTrack = ahnikaTrackCta(process.env.STAGE_AHNIKA_APPROVED_TRACK_URL, audience.kickoff, AHNIKA_PREMIERE_END)
  const video = ahnikaPlaybackOpen(serverNow) ? '/api/events/ahnika-premiere' : null
  const refreshAt = [audience.doors, audience.intro, audience.kickoff, AHNIKA_PREMIERE_END, audience.closes].find(at => at > serverNow)
  const { data: auth } = chatOpen ? await supabase.auth.getUser() : { data: { user: null } }

  const user = auth.user
  const { data: room } = user ? await supabase.from('lounge_rooms')
    .select('id').eq('slug', slug).maybeSingle() : { data: null }
  const [profiles, memberships, messages] = user && room ? await Promise.all([
    supabase.from('profiles').select('display_name, is_staff, is_admin').eq('id', user.id).maybeSingle(),
    supabase.from('memberships').select('tier, status, current_period_end').eq('user_id', user.id).maybeSingle(),
    supabase.from('lounge_messages').select('id, user_id, author_name, author_tier, is_staff, content, created_at')
      .eq('room_id', room.id).is('deleted_at', null).order('created_at', { ascending: false }).limit(50),
  ]) : [{ data: null }, { data: null }, { data: null }]
  const hostChatOpen = process.env.STAGE_PREMIERE_HOST_CHAT_ENABLED === 'true' && chatOpen
  const conciergeOpen = process.env.STAGE_CONCIERGE_DRAFTS_ENABLED === 'true' && phase === 'hosted'
  const { data: premiereGrant } = user && room && conciergeOpen && !hostChatOpen
    ? await supabase.from('stage_premiere_reply_moderators').select('user_id')
      .eq('user_id', user.id).eq('room_id', room.id).maybeSingle()
    : { data: null }
  return (
    <main className="mx-auto min-h-screen max-w-screen-2xl space-y-6 px-4 pb-16 pt-28 sm:px-8">
      {refreshAt !== undefined && (
        <StagePremiereRefresh key={refreshAt} startsAt={new Date(refreshAt).toISOString()} serverNow={serverNow} />
      )}
      <Link href="/stage" className="text-primary underline">The Stage</Link>
      <header className="space-y-3">
        <h1 className="font-heading text-4xl font-bold">Ahnika Merlot — Already Gone</h1>
        <p>An intimate acoustic premiere at Café Sativa.</p>
        <p><time dateTime={startsAt}>December 1, 2026 at 12:00 a.m. Central</time></p>
      </header>
      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3">
          <p className="text-xs font-semibold uppercase tracking-widest text-primary">Café Sativa · The Stage</p>
          <span className="rounded-full border border-border px-3 py-1 text-xs" aria-live="polite">
            {!started ? 'Pre-show lobby' : finished ? 'Premiere ended' : 'Premiere viewing'}
          </span>
        </div>
        <div className="grid xl:grid-cols-[minmax(0,1fr)_minmax(20rem,25rem)]">
          <div className="min-w-0 p-4 sm:p-5">
      {!started ? (
        <StageLobby startsAt={startsAt} serverNow={serverNow}
          poster="/rooms/stage-beach-terrace-v2.webp"
          loop={{ webm: '/rooms/stage-golden-hour-surf-v3.webm', mp4: '/rooms/stage-golden-hour-surf-v3.mp4' }}
          sound="/rooms/stage-golden-hour-surf-v2.wav"
          intro={lobbyIntro} />
      ) : video ? (
        <StagePremiereVideo src={video} label="Ahnika Merlot performing Already Gone"
          kickoff={audience.kickoff} serverNow={serverNow} />
      ) : (
        <section className="rounded-xl border border-border bg-card p-6" aria-live="polite">
          <h2 className="font-heading text-2xl font-semibold">Thanks for joining us on The Stage</h2>
          <p className="mt-3">The premiere has ended. Check the VIP archive for the “Already Gone” replay.</p>
          <div className="mt-4 flex flex-wrap gap-4">
            <Link href={`/vip/recordings?show=${encodeURIComponent(event.id)}`} className="text-primary underline">Find the “Already Gone” replay</Link>
            <Link href={vipReplayMembershipHref(event.id)} className="text-primary underline">Explore VIP membership</Link>
            <Link href="/ask?host=ahnika" className="text-primary underline">Talk to Ahnika</Link>
          </div>
        </section>
      )}
            {started && artistTrack && <StageTimedArtistLink href={artistTrack.url}
              label="Listen to “Already Gone” on Spotify" showAt={artistTrack.showAt} serverNow={serverNow} />}
          </div>
      <section className="min-w-0 space-y-3 border-t border-border p-4 sm:p-5 xl:border-l xl:border-t-0" aria-labelledby="audience-heading">
        <h2 id="audience-heading" className="font-heading text-2xl font-semibold">Live audience room</h2>
        <div role="status" className="space-y-2">
          {phase === 'waiting' ? (
            <>
              <p className="font-semibold">Doors open <time dateTime={new Date(audience.doors).toISOString()}>{localDoors}</time>.</p>
              <p>Doors open 15 minutes before showtime. Come early to mingle in chat before the house introduction.</p>
            </>
          ) : phase === 'mingling' ? (
            <>
              <p className="font-semibold text-primary">Doors are open</p>
              <p>Get comfortable and say hello to the room. The house introduction is next.</p>
            </>
          ) : phase === 'hosted' ? (
            <p>Chat with the audience throughout the show.{hostChatOpen ? ' Use Ask a host for private text Q&A.' : conciergeOpen ? ' Use Ask a host to send a question for moderator review.' : ''}</p>
          ) : (
            <p>The live audience room is closed.</p>
          )}
        </div>
        {chatOpen && <p className="text-sm text-muted-foreground">Keep it respectful. Harassment, threats, explicit content, private contact details, spam, and external links aren’t allowed. Report anything that slips through.</p>}
        {!chatOpen ? null : user && room ? (
          <div className="flex h-[28rem] min-h-0 flex-col">
            <LoungeRoom roomId={room.id} userId={user.id}
              displayName={loungeDisplayName(profiles.data?.display_name, room.id, user.id)}
              tier={loungeMembershipTier(memberships.data)}
              isStaff={Boolean(profiles.data?.is_staff || profiles.data?.is_admin)}
              minPostTier="explorer" initialMessages={(messages.data || []).reverse()}
              conciergeDrafts={hostChatOpen || conciergeOpen} premiereDraftModerator={Boolean(premiereGrant)}
              stageHostInbox={hostChatOpen} ahnikaOnStage={ahnikaPlaybackOpen(serverNow)}
              stageReports={process.env.STAGE_PREMIERE_REPORTS_ENABLED === 'true' && !user.is_anonymous}
              applauseFor={finished ? 'Ahnika Merlot' : undefined} />
          </div>
        ) : user ? (
          <p role="status">The audience room is temporarily unavailable.</p>
        ) : (
          <Link className="text-primary underline" href="/auth/signin?next=%2Fevents%2Fahnika-already-gone">Sign in to join the live audience room</Link>
        )}
        {phase === 'hosted' && <Link href="/ask" target="_blank" rel="noopener noreferrer" className="inline-block text-primary underline">Open private concierge chat in a new tab</Link>}
      </section>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">This performance includes AI-assisted production under Tru Skool Entertainment International Corp.’s creative direction.</p>
    </main>
  )
}
