/**
 * Owner, 2026-12-10: an approved school that has not paid for its year sees
 * its admin dashboard greyed out and locked, pointing to the Subscription tab,
 * where it pays. Once paid (or for any other school) nothing is locked.
 *
 * Static markup, the house pattern. The four tabs are stubbed to markers so
 * only the console's own locking is under test.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

const authState = vi.hoisted(() => ({ current: null }))
vi.mock('@/context/useAuth', () => ({ useAuth: () => authState.current }))
vi.mock('./AccountMenu', () => ({ default: () => <div>MENU</div> }))
vi.mock('./HomeTab', () => ({ default: () => <div>HOME_TAB</div> }))
vi.mock('./UsersTab', () => ({ default: () => <div>USERS_TAB</div> }))
vi.mock('./ClassesTab', () => ({ default: () => <div>CLASSES_TAB</div> }))
vi.mock('./SubscriptionTab', () => ({ default: () => <div>SUBSCRIPTION_TAB</div> }))

import AdminPage from './index.jsx'

function render({ status, url = '/admin' }) {
  authState.current = {
    profile: { role: 'admin' },
    school: { id: 'S1', name: 'UCB', subscription_status: status },
    isSuperAdmin: false,
  }
  return renderToStaticMarkup(<MemoryRouter initialEntries={[url]}><AdminPage /></MemoryRouter>)
}

describe('admin console — approved but not paid for the year', () => {
  it('shows the Home tab greyed out and inert under a lock card that points to Subscription', () => {
    const html = render({ status: 'approved_unpaid' })
    expect(html).toContain('HOME_TAB')
    expect(html).toMatch(/inert=""[^>]*aria-hidden="true"/)
    expect(html).toContain('grayscale(1)')
    expect(html).toContain('Your Dashboard Is Locked')
    expect(html).toContain('Go to Subscription')
  })

  it('marks every tab but Subscription as locked', () => {
    const html = render({ status: 'approved_unpaid' })
    expect(html.match(/aria-label="Locked"/g)).toHaveLength(3)
  })

  it('leaves the Subscription tab itself unlocked, so the admin can pay', () => {
    const html = render({ status: 'approved_unpaid', url: '/admin?tab=subscription' })
    expect(html).toContain('SUBSCRIPTION_TAB')
    expect(html).not.toContain('Your Dashboard Is Locked')
  })
})

describe('admin console — a paid (or trial) school', () => {
  it('locks nothing', () => {
    for (const status of ['active', 'trial', undefined]) {
      const html = render({ status })
      expect(html).toContain('HOME_TAB')
      expect(html).not.toContain('Your Dashboard Is Locked')
      expect(html).not.toContain('inert')
      expect(html).not.toContain('aria-label="Locked"')
    }
  })
})
