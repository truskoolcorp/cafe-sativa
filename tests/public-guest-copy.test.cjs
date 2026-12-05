const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')

function load(file, mocks = {}) {
  const exports = {}
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText
  vm.runInNewContext(code, { exports, require: name => mocks[name] ?? require(name) }, { filename: file })
  return exports
}

const { MEMBER_COPY } = load('lib/membership-copy.ts')
const { guestSiteFeatureCopy } = load('lib/content/site-feature-copy.ts')
const { guestAuthError } = load('lib/auth/guest-copy.ts')

test('homepage describes eligible benefits without promising every event, and all membership surfaces reuse those facts', () => {
  const { MembershipTeaser } = load('components/home/MembershipTeaser.tsx', {
    '@/lib/membership-copy': { MEMBER_COPY },
    '@/lib/utils': { cn: (...classes) => classes.filter(Boolean).join(' ') },
    '@/components/ui/button': { Button: ({ children }) => children },
  })
  const html = renderToStaticMarkup(React.createElement(MembershipTeaser))
  assert.match(html, /Eligible confirmed VIP events included/)
  assert.match(html, /Guest Q&amp;A priority when offered/)
  assert.match(html, /Buy tickets to events open to Explorer members/)
  assert.doesNotMatch(html, /Every event included free|Free events every week|Most Popular/)
  for (const file of ['app/membership/page.tsx', 'app/account/page.tsx']) {
    const source = fs.readFileSync(file, 'utf8')
    assert.match(source, /import \{ MEMBER_COPY \} from '@\/lib\/membership-copy'/)
    assert.doesNotMatch(source, /Every event free|Most events included free/)
  }
})

test('known legacy planning notes are presented as room descriptions without booking claims', () => {
  const input = {
    title: 'The Kitchen: featured chefs and Café Sativa After Dark',
    site_category: 'kitchen',
    copy_final: 'Earlier planning included sourdough; the historical June date is not a current booking.',
  }
  const output = guestSiteFeatureCopy(input)
  assert.equal(output.title, input.title)
  assert.match(output.copy_final, /Andromeda’s Kitchen/)
  assert.doesNotMatch(output.copy_final, /historical June|current booking/)
  assert.notEqual(input.copy_final, output.copy_final)
})

test('legacy corrections do not overwrite new editorial copy or lookalike content in other rooms', () => {
  const edit = { title: 'Inside the virtual Kitchen', site_category: 'kitchen', copy_final: 'Chef demonstrations are listed on the calendar.' }
  assert.equal(guestSiteFeatureCopy(edit).copy_final, edit.copy_final)
  const other = { ...edit, site_category: 'stage', copy_final: 'menus and guest appearances remain to be confirmed' }
  assert.equal(guestSiteFeatureCopy(other).copy_final, other.copy_final)
})

test('account errors use actionable messages and never echo provider text', () => {
  assert.match(guestAuthError('sign in', 'invalid_credentials'), /email and password/)
  assert.match(guestAuthError('sign in', 'email_not_confirmed'), /confirmation link/)
  assert.match(guestAuthError('sign up', 'weak_password'), /stronger password/)
  assert.match(guestAuthError('sign up', 'over_email_send_rate_limit'), /Too many attempts/)
  assert.equal(guestAuthError('sign in', 'unexpected backend details'), 'We couldn’t sign you in. Please try again in a moment.')
  for (const page of ['app/auth/signin/page.tsx', 'app/auth/signup/page.tsx']) {
    assert.doesNotMatch(fs.readFileSync(page, 'utf8'), /Supabase is not configured for this deployment/)
  }
})
