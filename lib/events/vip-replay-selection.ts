export function vipReplayId(value: string | null): string | null {
  return value && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value) ? value.toLowerCase() : null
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
