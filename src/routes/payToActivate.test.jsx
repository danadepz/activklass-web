/**
 * T-82, Option C (2026-09-26): /pay-to-activate is where ProtectedRoute's
 * fourth gate sends a member of a school that was approved but has not paid
 * for the year. Since 2026-12-10 (owner) the school's admin pays from their
 * own dashboard's Subscription tab instead, so an admin who lands here (an
 * old bookmark) is sent there; anyone else sees "ask your administrator";
 * the screen bounces to /portal once the gate no longer applies.
 *
 * Static markup, the house pattern — Navigate stubbed to a plain anchor.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

const authState = vi.hoisted(() => ({ current: null }))
vi.mock('@/context/useAuth', () => ({ useAuth: () => authState.current }))
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal()),
  Navigate: ({ to }) => <a href={to}>redirect</a>,
}))
vi.mock('@/components/SignOutButton', () => ({ default: () => <button type="button">Sign out</button> }))

import PayToActivate from './pay-to-activate.jsx'

function render({ profile, school, isSuperAdmin = false, url = '/pay-to-activate' }) {
  authState.current = { profile, school, isSuperAdmin }
  return renderToStaticMarkup(<MemoryRouter initialEntries={[url]}><PayToActivate /></MemoryRouter>)
}

const ADMIN = { role: 'admin', email: 'admin@school.edu.ph' }
const APPROVED_UNPAID_SCHOOL = { id: 'S1', name: 'UCB', subscription_status: 'approved_unpaid' }

describe('/pay-to-activate — the admin pays from their own dashboard now', () => {
  it('sends the admin to the Subscription tab of /admin', () => {
    const html = render({ profile: ADMIN, school: APPROVED_UNPAID_SCHOOL })
    expect(html).toBe('<a href="/admin?tab=subscription">redirect</a>')
  })

  // A backend that still returns checkouts to /pay-to-activate must not lose
  // the reference the Subscription tab confirms the payment with.
  it('keeps the checkout reference and the cancelled flag on the way', () => {
    const html = render({ profile: ADMIN, school: APPROVED_UNPAID_SCHOOL, url: '/pay-to-activate?checkout_cancelled=1&checkout_ref=ref-1&other=x' })
    expect(html).toBe('<a href="/admin?tab=subscription&amp;checkout_ref=ref-1&amp;checkout_cancelled=1">redirect</a>')
  })

  it('still forwards a returning admin whose school was marked paid before the return landed', () => {
    const html = render({ profile: ADMIN, school: { ...APPROVED_UNPAID_SCHOOL, subscription_status: 'active' }, url: '/pay-to-activate?checkout_ref=ref-2' })
    expect(html).toBe('<a href="/admin?tab=subscription&amp;checkout_ref=ref-2">redirect</a>')
  })

  it('does not forward anyone else carrying a reference', () => {
    const html = render({ profile: { role: 'teacher' }, school: { ...APPROVED_UNPAID_SCHOOL, subscription_status: 'active' }, url: '/pay-to-activate?checkout_ref=ref-3' })
    expect(html).toBe('<a href="/portal">redirect</a>')
  })
})

describe('/pay-to-activate — anyone else in the school', () => {
  it('tells a non-admin to ask their administrator instead of offering to pay', () => {
    const html = render({ profile: { role: 'teacher', email: 'teacher@school.edu.ph' }, school: APPROVED_UNPAID_SCHOOL })
    expect(html).not.toContain('Proceed to Payment')
    expect(html).toContain('administrator pays for the year')
    expect(html).toContain('Sign out')
    expect(html.toLowerCase()).not.toContain('paymongo')
  })
})

describe('/pay-to-activate — the gate no longer applies', () => {
  it('bounces to /portal outright when the school was never approved_unpaid', () => {
    expect(render({ profile: ADMIN, school: null })).toBe('<a href="/portal">redirect</a>')
  })

  it('never gates the superadmin', () => {
    expect(render({ profile: ADMIN, school: APPROVED_UNPAID_SCHOOL, isSuperAdmin: true })).toBe('<a href="/portal">redirect</a>')
  })
})
