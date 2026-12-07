/**
 * The admin console as a school's representative sees it while the ActivKlass
 * team is still reviewing the request: every section is there, view only, and
 * nothing in it reads a school that does not exist yet. Static markup, the
 * house pattern (components/ProtectedRoute.test.jsx is the model).
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import PendingAdminPreview, { PendingApprovalBanner } from './PendingAdminPreview.jsx'

const profile = {
  role: 'teacher',
  school_request_pending: true,
  first_name: 'Drew',
  last_name: 'Enarciso',
  email: 'drew@example.test',
  teaching_school_name: 'Talamban National High School',
}

const render = (tab) => renderToStaticMarkup(<PendingAdminPreview tab={tab} profile={profile} />)

describe('PendingApprovalBanner', () => {
  it('names the school and says the request is with the ActivKlass team', () => {
    const html = renderToStaticMarkup(<PendingApprovalBanner profile={profile} />)
    expect(html).toContain('Your request to set up Talamban National High School is with the ActivKlass team.')
    expect(html).toContain('once it&#x27;s approved')
  })

  it('does not call this a teacher workspace', () => {
    expect(renderToStaticMarkup(<PendingApprovalBanner profile={profile} />)).not.toMatch(/teacher workspace/i)
  })

  it('falls back to "your school" when no school name is on the profile', () => {
    expect(renderToStaticMarkup(<PendingApprovalBanner profile={{}} />)).toContain('set up your school')
  })
})

describe('PendingAdminPreview', () => {
  it('shows the banner on every section', () => {
    for (const tab of ['home', 'users', 'classes', 'subscription']) {
      expect(render(tab)).toContain('is with the ActivKlass team')
    }
  })

  it('home: shows the account on file and that it is waiting for approval', () => {
    const html = render('home')
    expect(html).toContain('Drew Enarciso')
    expect(html).toContain('drew@example.test')
    expect(html).toContain('Waiting for approval')
  })

  it('users: shows the actions, disabled, and an empty table', () => {
    const html = render('users')
    expect(html).toContain('Add User')
    expect(html).toContain('Upload Users')
    // every button on a view-only screen is disabled
    const buttons = html.match(/<button\b[^>]*>/g) ?? []
    expect(buttons.length).toBeGreaterThan(0)
    for (const b of buttons) expect(b).toMatch(/\bdisabled\b/)
    expect(html).toContain('No users yet')
  })

  it('classes and subscription: explain what appears after approval, and the one action is disabled', () => {
    expect(render('classes')).toContain('No classes yet')
    const sub = render('subscription')
    expect(sub).toContain('set up after approval')
    for (const b of sub.match(/<button\b[^>]*>/g) ?? []) expect(b).toMatch(/\bdisabled\b/)
  })

  it('an unknown tab falls back to the home panel instead of crashing', () => {
    expect(render('nope')).toContain('Waiting for approval')
  })

  it('names no payment vendor', () => {
    for (const tab of ['home', 'users', 'classes', 'subscription']) {
      expect(render(tab)).not.toMatch(/paymongo|firebase|gemini/i)
    }
  })
})
