export function vipReplayId(value: string | null): string | null {
  return value?.length === 36 && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value) ? value.toLowerCase() : null
}

export function vipReplayHref(value: string | null) {
  const show = vipReplayId(value)
  return show ? '/vip/recordings?show=' + show : '/vip/recordings'
}

export function vipReplayMembershipHref(value: string | null) {
  const show = vipReplayId(value)
  return show ? '/membership?show=' + show : '/membership'
}

export function vipReplayAuthHref(page: 'signin' | 'signup', next: string | null) {
  const match = next?.match(/^\/(vip\/recordings|membership)\?show=([a-f0-9-]+)$/)
  const show = match?.[0] === next ? vipReplayId(match?.[2] ?? null) : null
  if (!show) return null
  const path = match?.[1] === 'vip/recordings' ? vipReplayHref(show) : vipReplayMembershipHref(show)
  return '/auth/' + page + '?next=' + encodeURIComponent(path)
}

export function vipReplayCheckoutSuffix(tier: string, value: string | null) {
  const show = tier === 'vip' ? vipReplayId(value) : null
  return show ? '&show=' + show : ''
}

/** Only the latest replay request may update the player, even if a transport ignores abort. */
export function createReplaySelection() {
  let active: AbortController | undefined
  function cancel() {
    const previous = active
    active = undefined
    previous?.abort()
  }
  async function select<T>(
    load: (signal: AbortSignal) => Promise<T>,
    onSuccess: (value: T) => void,
    onError: (error: unknown) => void,
  ) {
    cancel()
    const request = new AbortController()
    active = request
    try {
      const value = await load(request.signal)
      if (active === request) onSuccess(value)
    } catch (error) {
      if (active === request) onError(error)
    } finally {
      if (active === request) active = undefined
    }
  }
  return { select, cancel }
}
