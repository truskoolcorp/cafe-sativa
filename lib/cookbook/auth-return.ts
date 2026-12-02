import { PATH } from './policy'

/** Only cookbook returns may travel through account creation. */
export function cookbookAuthHref(page: 'signin' | 'signup', next: string | null) {
  const valid = next !== null &&
    ['direct', 'kitchen', 'saturday_kitchen_bar'].some(source => next === PATH + '?from=' + source)
  return '/auth/' + page + (valid ? '?next=' + encodeURIComponent(next) : '')
}
