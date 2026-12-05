type AuthAction = 'sign in' | 'sign up'

// Provider details are not guest copy. Keep only actions a guest can take.
export function guestAuthError(action: AuthAction, code?: string): string {
  if (code === 'over_request_rate_limit' || code === 'over_email_send_rate_limit') {
    return 'Too many attempts. Please wait a moment and try again.'
  }
  if (action === 'sign in' && code === 'invalid_credentials') {
    return 'That email and password didn’t match. Check them and try again.'
  }
  if (action === 'sign in' && code === 'email_not_confirmed') {
    return 'Check your email for the confirmation link, then sign in again.'
  }
  if (action === 'sign up' && code === 'weak_password') {
    return 'Please choose a stronger password and try again.'
  }
  return action === 'sign in'
    ? 'We couldn’t sign you in. Please try again in a moment.'
    : 'We couldn’t create your account. Please try again in a moment.'
}
