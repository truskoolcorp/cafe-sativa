import { headers } from 'next/headers'
import { CANONICAL } from './policy'

export function cookbookRequestUrl() {
  const host = headers().get('host') ?? ''
  if(host==='www.cafe-sativa.com') return CANONICAL
  return /^(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(host) ? 'http://'+host : 'https://disabled.invalid'
}
