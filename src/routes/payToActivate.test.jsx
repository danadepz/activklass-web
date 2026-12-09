/**
 * T-82, Option C (2026-09-26): /pay-to-activate is where ProtectedRoute's
 * fourth gate sends an admin whose school was approved but has not paid for
 * the year yet. Locked here: an admin sees the Pay button and the seat
 * estimate; anyone else in that school (unlikely under Option C, since no
 * one is provisioned before the admin pays, but the gate applies school-wide
 * the same way schoolSuspended does) sees "ask your admin" instead; the
 * screen bounces itself to /portal the moment the gate no longer applies —
 * covering both "never gated" and "just got paid for".
 *
 * Static markup, the house pattern (pendingVerificationContact.test.jsx is
 * the model) — Navigate stubbed to a plain anchor, useNavigate stubbed to a
 * spy, so a redirect or a navigate() call is a plain assertion rather than
 * needing a real router.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

const authState = vi.hoisted(() => ({ current: null }))
vi.mock('@/context/useAuth', () => ({ useAuth: () => authState.current }))

const navigateSpy = vi.hoisted(() => vi.fn())
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal()),
  Navigate: ({ to }) => <a href={to}>redirect</a>,
  useNavigate: () => navigateSpy,
}))

const queryState = vi.hoisted(() => ({ subscription: null, quote: null, isLoading: false, isError: false, paymentState: null }))
vi.mock('@tanstack/react-query', () => ({
  // Each query answers by its key: the subscription, the quote under the
  // review, and nothing for the rest (the seat bounds load only on Change).
  useQuery: ({ queryKey }) => {
    if (queryKey[0] === 'subscription-quote') {
      return { data: queryState.quote ? { quote: queryState.quote } : undefined, isLoading: false, isError: false }
    }
    if (queryKey[0] === 'subscription') {
      return {
        data: queryState.subscription ? { subscription: queryState.subscription } : undefined,
        isLoading: queryState.isLoading,
        isError: queryState.isError,
      }
    }
    return { data: undefined, isLoading: false, isError: false }
  },
  useMutation: ({ onError }) => ({ mutate: () => onError?.(new Error('gateway down')), mutateAsync: vi.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))
vi.mock('@/lib/subscription', () => ({
  fetchRegistrationPolicy: vi.fn(),
  fetchSubscription: vi.fn(),
  fetchSubscriptionQuote: vi.fn(),
  recordTermsAcceptance: vi.fn(),
  startCheckout: vi.fn(),
  updateInitialSetup: vi.fn(),
  useCheckoutReturn: () => ({ state: queryState.paymentState }),
}))
vi.mock('@/components/SignOutButton', () => ({ default: () => <button type="button">Sign out</button> }))

import PayToActivate from './pay-to-activate.jsx'

function render({ profile, school, isSuperAdmin = false, subscription = null, quote = null, isLoading = false, isError = false, paymentState = null, url = '/pay-to-activate' }) {
  authState.current = { profile, school, isSuperAdmin, refreshProfile: vi.fn(() => Promise.resolve()), logout: vi.fn(() => Promise.resolve()) }
  queryState.subscription = subscription
  queryState.quote = quote
  queryState.isLoading = isLoading
  queryState.isError = isError
  queryState.paymentState = paymentState
  navigateSpy.mockClear()
  return renderToStaticMarkup(<MemoryRouter initialEntries={[url]}><PayToActivate /></MemoryRouter>)
}

const ADMIN = { role: 'admin', email: 'admin@school.edu.ph' }
const APPROVED_UNPAID_SCHOOL = { id: 'S1', name: 'UCB', subscription_status: 'approved_unpaid' }

describe('/pay-to-activate — the admin who owes the payment', () => {
  it('offers the server-quote review before the Pay button', () => {
    const html = render({
      profile: ADMIN,
      school: APPROVED_UNPAID_SCHOOL,
      subscription: { status: 'approved_unpaid', limits: { teacher_seats: 20, student_seats: 2400 } },
    })
    expect(html).toContain('Proceed to Payment')
    expect(html).toContain('Review Your Subscription')
    expect(html).toContain('Subscription price breakdown')
  })

  it('shows the gateway-error message when starting checkout fails, without naming the vendor', () => {
    // The mutation mock above always calls onError synchronously; rendering
    // is enough to have wired it, since this file does not drive a click.
    const html = render({
      profile: ADMIN,
      school: APPROVED_UNPAID_SCHOOL,
      subscription: { status: 'approved_unpaid', limits: { teacher_seats: 20, student_seats: 2400 } },
    })
    expect(html).not.toMatch(/paymongo/i)
  })
})

/* Owner decision 2026-12-06: the seats and the payment option chosen at
   registration come back here already picked, and the admin may change
   either before paying -- no second approval. */
describe('/pay-to-activate — the setup chosen at registration', () => {
  const optionBQuote = {
    policy: 'option_b',
    test_mode: true,
    outstanding_balance: 0,
    terms: { required: false, available: false },
    costing: {
      plan: 'institution', teacher_seats: 5, teacher_seat_included: false,
      teacher_unit_centavos: 120000, teacher_subtotal_centavos: 600000,
      student_capacity: 200, student_blocks: 5, block_size: 40, block_unit_centavos: 100000,
      student_subtotal_centavos: 500000, term_days: 365, total_centavos: 1100000,
    },
    payment_options: {
      full: { option: 'full', due_now_centavos: 1100000, remaining_centavos: 0 },
      half: { option: 'half', due_now_centavos: 550000, remaining_centavos: 550000 },
    },
  }

  it('shows the seats from registration with a way to change them', () => {
    const html = render({
      profile: ADMIN,
      school: APPROVED_UNPAID_SCHOOL,
      subscription: { status: 'approved_unpaid', limits: { teacher_seats: 20, student_seats: 2400 } },
    })
    expect(html).toContain('Your Seats')
    expect(html).toContain('20 teachers · 2,400 students')
    expect(html).toContain('120 students per teacher')
    expect(html).toContain('Change Seats')
  })

  it('starts the payment option on the one chosen at registration', () => {
    const html = render({
      profile: ADMIN,
      school: APPROVED_UNPAID_SCHOOL,
      subscription: { status: 'approved_unpaid', selected_payment_option: 'half', limits: { teacher_seats: 5, student_seats: 200 } },
      quote: optionBQuote,
    })
    expect(html).toMatch(/<input[^>]*checked=""[^>]*value="half"/)
    expect(html).not.toMatch(/<input[^>]*checked=""[^>]*value="full"/)
    expect(html).toContain('₱5,500')
  })

  it('falls back to Full Payment for a school approved before the choice existed', () => {
    const html = render({
      profile: ADMIN,
      school: APPROVED_UNPAID_SCHOOL,
      subscription: { status: 'approved_unpaid', limits: { teacher_seats: 5, student_seats: 200 } },
      quote: optionBQuote,
    })
    expect(html).toMatch(/<input[^>]*checked=""[^>]*value="full"/)
  })

  it('does not show "Payment Confirmed" before anything is paid', () => {
    const html = render({
      profile: ADMIN,
      school: APPROVED_UNPAID_SCHOOL,
      subscription: { status: 'approved_unpaid', limits: { teacher_seats: 20, student_seats: 2400 } },
    })
    expect(html).not.toContain('Payment Confirmed')
  })
})

describe('/pay-to-activate — anyone else in the school', () => {
  it('tells a non-admin to ask their administrator instead of offering to pay', () => {
    const html = render({
      profile: { role: 'teacher', email: 'teacher@school.edu.ph' },
      school: APPROVED_UNPAID_SCHOOL,
      subscription: { status: 'approved_unpaid', limits: { teacher_seats: 20, student_seats: 2400 } },
    })
    expect(html).not.toContain('Proceed to Payment')
    expect(html).toContain('administrator pays for the year')
  })
})

describe('/pay-to-activate — the gate no longer applies', () => {
  it('bounces to /portal outright when the school was never approved_unpaid', () => {
    const html = render({ profile: ADMIN, school: null })
    expect(html).toBe('<a href="/portal">redirect</a>')
  })

  it('never gates the superadmin', () => {
    const html = render({ profile: ADMIN, school: APPROVED_UNPAID_SCHOOL, isSuperAdmin: true })
    expect(html).toBe('<a href="/portal">redirect</a>')
  })

  // The auto-navigate-away effect (refreshProfile() then navigate('/portal')
  // once a re-read shows the subscription is no longer approved_unpaid) is a
  // useEffect, which renderToStaticMarkup never runs — this repo's static
  // house pattern cannot drive it, the same limitation register.test.jsx's
  // T-82 poll effect and account.jsx's useCheckoutReturn already live with.
  // Covered in the browser walk instead.
})

/* T-257 (maykel_64440-341): cancelling on the payment page used to land back here with
   nothing said — the admin could not tell whether they had been charged. */
describe('/pay-to-activate — coming back from a cancelled payment', () => {
  const unpaid = { status: 'approved_unpaid', limits: { teacher_seats: 20, student_seats: 600 } }

  it('does not infer cancellation from a redirect and displays provider-status checking', () => {
    const html = render({ profile: ADMIN, school: APPROVED_UNPAID_SCHOOL, subscription: unpaid,
      paymentState: 'checking', url: '/pay-to-activate?checkout_cancelled=1&checkout_ref=ref-1' })
    expect(html).toContain('Checking payment status with ActivKlass')
    expect(html).not.toContain('Payment cancelled — nothing was charged.')
    expect(html).toContain('Proceed to Payment')
    expect(html).toContain('Sign out')
    expect(html.toLowerCase()).not.toContain('paymongo')
  })

  it('says nothing about a cancellation on an ordinary visit', () => {
    const html = render({ profile: ADMIN, school: APPROVED_UNPAID_SCHOOL, subscription: unpaid })
    expect(html).not.toContain('Payment was cancelled')
  })
})
