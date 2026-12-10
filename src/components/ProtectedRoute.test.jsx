/**
 * T-82, Option C (2026-09-26): a superadmin approves an Institution request
 * before any money moves. Since 2026-12-10 (owner) the school's admin goes
 * on to their own dashboard -- greyed out and locked, paying from its
 * Subscription tab -- and only the school's other members land on
 * /pay-to-activate until it is paid. This is the fourth gate,
 * built the same shape as the three that came before it (temp-password,
 * awaitingVerification, schoolSuspended): checked in both ProtectedRoute and
 * RoleHomeRedirect, opted out of by exactly the one screen it sends people
 * to, and never applied to a superadmin.
 *
 * Static markup, the house pattern (pendingVerificationContact.test.jsx is
 * the model) — Navigate is stubbed to a plain anchor so a redirect's target
 * is readable off the rendered markup instead of needing a real router to
 * actually navigate, and Outlet is stubbed to a marker so "did the gate let
 * this through" is a plain string match.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

const authState = vi.hoisted(() => ({ current: null }))
vi.mock('../context/useAuth', () => ({ useAuth: () => authState.current }))
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal()),
  Navigate: ({ to }) => <a href={to}>redirect</a>,
  Outlet: () => <div>OUTLET</div>,
}))

import ProtectedRoute, { RoleHomeRedirect } from './ProtectedRoute.jsx'

const BASE = {
  status: 'signed_in',
  profile: { role: 'admin', is_temp_password: false },
  school: null,
  errorDetail: null,
  isSuperAdmin: false,
}

function redirectTarget(html) {
  const m = html.match(/href="([^"]+)">redirect/)
  return m ? m[1] : null
}

function protectedRoute(overrides, authOverrides = {}) {
  authState.current = { ...BASE, ...authOverrides }
  return renderToStaticMarkup(<MemoryRouter><ProtectedRoute {...overrides} /></MemoryRouter>)
}

function roleHomeRedirect(authOverrides = {}) {
  authState.current = { ...BASE, ...authOverrides }
  return renderToStaticMarkup(<MemoryRouter><RoleHomeRedirect /></MemoryRouter>)
}

describe('ProtectedRoute — the approved_unpaid gate', () => {
  it('lets the admin of an approved_unpaid school into their own (locked) dashboard', () => {
    const html = protectedRoute({ roles: ['admin'] }, { school: { subscription_status: 'approved_unpaid' } })
    expect(html).toContain('OUTLET')
  })

  it('still sends anyone else in an approved_unpaid school to /pay-to-activate', () => {
    const html = protectedRoute(
      { roles: ['teacher'] },
      { profile: { role: 'teacher', is_temp_password: false }, school: { subscription_status: 'approved_unpaid' } },
    )
    expect(redirectTarget(html)).toBe('/pay-to-activate')
    expect(html).not.toContain('OUTLET')
  })

  it('lets /pay-to-activate itself through via allowApprovedUnpaid, or the gate would loop', () => {
    const html = protectedRoute(
      { allowApprovedUnpaid: true },
      { school: { subscription_status: 'approved_unpaid' } },
    )
    expect(html).toContain('OUTLET')
  })

  it('never gates the superadmin', () => {
    const html = protectedRoute(
      { superAdmin: true },
      { school: { subscription_status: 'approved_unpaid' }, isSuperAdmin: true },
    )
    expect(html).toContain('OUTLET')
  })

  it('does not gate a school that is merely trial, active, or has no status yet', () => {
    for (const subscription_status of ['trial', 'active', undefined]) {
      const html = protectedRoute({ roles: ['admin'] }, { school: subscription_status ? { subscription_status } : null })
      expect(html).toContain('OUTLET')
    }
  })

  it('checks approved_unpaid before the roles check — a student who fails role too is sent to /pay-to-activate, not /portal', () => {
    const html = protectedRoute(
      { roles: ['teacher'] },
      { profile: { role: 'student', is_temp_password: false }, school: { subscription_status: 'approved_unpaid' } },
    )
    expect(redirectTarget(html)).toBe('/pay-to-activate')
  })
})

describe('RoleHomeRedirect — the same gate, so "/" agrees with every other route', () => {
  it('sends an approved_unpaid admin home to /admin, where the console is locked', () => {
    const html = roleHomeRedirect({ school: { subscription_status: 'approved_unpaid' } })
    expect(redirectTarget(html)).toBe('/admin')
  })

  it('sends anyone else in an approved_unpaid school to /pay-to-activate', () => {
    const html = roleHomeRedirect({ profile: { role: 'teacher', is_temp_password: false }, school: { subscription_status: 'approved_unpaid' } })
    expect(redirectTarget(html)).toBe('/pay-to-activate')
  })

  it('sends an ordinary admin home as before, once the school is not approved_unpaid', () => {
    const html = roleHomeRedirect({ school: null })
    expect(redirectTarget(html)).toBe('/admin')
  })

  it('never gates the superadmin, even one whose own school carries the status', () => {
    const html = roleHomeRedirect({ school: { subscription_status: 'approved_unpaid' }, isSuperAdmin: true })
    expect(redirectTarget(html)).toBe('/superadmin')
  })
})

/* A school's representative waiting for approval is shown the admin console,
   view only, not a teacher workspace. Their profile is still role 'teacher'
   (the rules refuse a self-assigned admin), so this is a routing rule keyed on
   school_request_pending, not a role change. */
describe('ProtectedRoute — a school representative waiting for approval', () => {
  const requester = { profile: { role: 'teacher', is_temp_password: false, school_request_pending: true } }

  it('is sent from the teacher routes to /admin', () => {
    const html = protectedRoute({ roles: ['teacher'] }, requester)
    expect(redirectTarget(html)).toBe('/admin')
    expect(html).not.toContain('OUTLET')
  })

  it('is let into /admin, which opts in with allowPendingAdmin', () => {
    expect(protectedRoute({ roles: ['admin'], allowPendingAdmin: true }, requester)).toContain('OUTLET')
  })

  it('is still refused an admin route that has not opted in', () => {
    expect(protectedRoute({ roles: ['admin'] }, requester)).not.toContain('OUTLET')
  })

  it('does not change anything for an ordinary teacher or an approved admin', () => {
    const teacher = { profile: { role: 'teacher', is_temp_password: false } }
    expect(protectedRoute({ roles: ['teacher'] }, teacher)).toContain('OUTLET')
    expect(protectedRoute({ roles: ['admin'], allowPendingAdmin: true }, teacher)).not.toContain('OUTLET')
    const admin = { profile: { role: 'admin', is_temp_password: false, school_id: 's1' } }
    expect(protectedRoute({ roles: ['admin'], allowPendingAdmin: true }, admin)).toContain('OUTLET')
  })

  it('"/" sends them to /admin, not /teacher', () => {
    expect(redirectTarget(roleHomeRedirect(requester))).toBe('/admin')
  })
})

describe('ProtectedRoute — an existing account verifying only to pay keeps its classes', () => {
  const teacher = (p) => ({ profile: { role: 'teacher', is_temp_password: false, ...p } })

  it('still holds a self-registered teacher on /pending-verification', () => {
    for (const status of ['pending', 'rejected']) {
      expect(redirectTarget(protectedRoute({ roles: ['teacher'] }, teacher({ verification_status: status })))).toBe('/pending-verification')
    }
  })

  it('lets an existing account through while its payment verification is pending or sent back', () => {
    for (const status of ['pending', 'rejected']) {
      const html = protectedRoute({ roles: ['teacher'] }, teacher({ verification_status: status, verification_context: 'payment' }))
      expect(html).toContain('OUTLET')
    }
  })
})
