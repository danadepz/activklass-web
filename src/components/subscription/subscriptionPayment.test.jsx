import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import SubscriptionCostBreakdown from './SubscriptionCostBreakdown'
import PaymentConfirmModal from './PaymentConfirmModal'
import PaymentOptionPicker from './PaymentOptionPicker'
import SubscriptionStatusPanel from './SubscriptionStatusPanel'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import InstallmentStatus from './InstallmentStatus'
import PaymentSuccessModal from './PaymentSuccessModal'
import RegistrationPaymentModal from './RegistrationPaymentModal'
import {
  ACK_COSTS, canConfirm, confirmPayment, followPayment, formatCentavos, installmentToView, legacyQuoteToCosting, paidNow,
} from '@/lib/subscriptionPayment'

// Shapes as the backend returns them (app/services/installments.py).
const institution = {
  plan: 'institution', teacher_seats: 10, teacher_seat_included: false, teacher_unit_centavos: 150000,
  teacher_subtotal_centavos: 1500000, student_capacity: 400, block_size: 40, student_blocks: 10,
  block_unit_centavos: 120000, student_subtotal_centavos: 1200000, total_centavos: 2700000, term_days: 300,
  allowances: { ai_credits: 1000000, teacher_generations_per_seat_per_day: 15, student_explanations_per_student_per_day: 10, storage_gb: 50 },
}
const individual = {
  plan: 'individual', teacher_seats: 1, teacher_seat_included: true, teacher_unit_centavos: 0,
  teacher_subtotal_centavos: 0, student_capacity: 80, block_size: 40, student_blocks: 2,
  block_unit_centavos: 120000, student_subtotal_centavos: 240000, total_centavos: 240000, term_days: 300,
}
const half = { option: 'half', due_now_centavos: 1350000, remaining_centavos: 1350000 }
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('formatCentavos', () => {
  it('formats whole pesos and keeps real centavos', () => {
    expect(formatCentavos(2700000)).toBe('₱27,000')
    expect(formatCentavos(1350050)).toBe('₱13,500.50')
    expect(formatCentavos(undefined)).toBe('—')
  })
})

describe('SubscriptionCostBreakdown', () => {
  it('shows the payment summary before seat costs and included features', () => {
    const t = text(renderToStaticMarkup(<SubscriptionCostBreakdown costing={institution} schedule={half} />))
    expect(t.indexOf('Amount Due Now')).toBeLessThan(t.indexOf('Teacher Seats'))
    expect(t.indexOf('Remaining Balance')).toBeLessThan(t.indexOf('Included Features'))
    expect(t.match(/Total Subscription Cost/g)).toHaveLength(1)
    expect(t.match(/Amount Due Now/g)).toHaveLength(1)
  })

  it('itemises the institution reference example', () => {
    const t = text(renderToStaticMarkup(<SubscriptionCostBreakdown costing={institution} />))
    expect(t).toContain('Plan Institution')
    expect(t).toContain('Teacher Seats 10 × ₱1,500 ₱15,000')
    expect(t).toContain('Student Capacity 400 unique students · 10 blocks of 40 × ₱1,200 ₱12,000')
    expect(t).toContain('AI Credits 1,000,000')
    expect(t).toContain('Teacher AI Generations Per teacher 15/day')
    expect(t).toContain('Student AI Explanations Per student 10/day')
    expect(t).toContain('Storage 50 GB')
    expect(t).toContain('Total Subscription Cost ₱27,000')
    expect(t).toContain('Subscription Period 300 days')
  })

  it('shows the included teacher and the 50% schedule with an estimated due date', () => {
    const t = text(renderToStaticMarkup(
      <SubscriptionCostBreakdown
        costing={individual}
        schedule={{ option: 'half', due_now_centavos: 120000, remaining_centavos: 120000 }}
        dueDate={{ seconds: 1800000000, estimate: true }}
      />,
    ))
    expect(t).toContain('Teacher Seats 1 teacher Included')
    expect(t).toContain('Total Subscription Cost ₱2,400')
    expect(t).toContain('Payment Option 50% Down Payment')
    expect(t).toContain('Amount Due Now ₱1,200')
    expect(t).toContain('Remaining Balance')
    expect(t).toContain('(estimated')
  })

  it('omits the balance row for full payment', () => {
    const t = text(renderToStaticMarkup(
      <SubscriptionCostBreakdown costing={institution} schedule={{ option: 'full', due_now_centavos: 2700000, remaining_centavos: 0 }} />,
    ))
    expect(t).toContain('Amount Due Now ₱27,000')
    expect(t).not.toContain('Remaining Balance')
  })

  it('renders the live per-seat quote without inventing blocks', () => {
    const costing = legacyQuoteToCosting({
      subscription_type: 'teacher', teacher_seats: 1, student_capacity: 40, term_days: 300,
      total_contract_php: 3600, payment_due_php: 3600,
      line_items: [
        { key: 'teacher_seats', quantity: 1, unit_price_php: 1200, subtotal_php: 1200 },
        { key: 'student_capacity', quantity: 40, unit_price_php: 60, subtotal_php: 2400 },
      ],
    })
    const t = text(renderToStaticMarkup(<SubscriptionCostBreakdown costing={costing} />))
    expect(t).toContain('Student Capacity 40 unique students × ₱60 ₱2,400')
    expect(t).not.toContain('AI Credits')
    expect(t).toContain('Total Subscription Cost ₱3,600')
    expect(t).not.toContain('student blocks')
  })
})

describe('PaymentOptionPicker', () => {
  it('displays the exact quoted amounts for each option', () => {
    const html = renderToStaticMarkup(
      <PaymentOptionPicker value="half" onChange={() => {}} paymentOptions={{
        full: { due_now_centavos: 2700000 },
        half: { due_now_centavos: 1349950 },
      }} />,
    )
    const t = text(html)
    expect(t).toContain('Full Payment ₱27,000 now')
    expect(t).toContain('50% Down Payment ₱13,499.50 now')
    expect(t).toContain('within 30 days of your confirmed first payment')
    const selected = html.match(/<input[^>]*value="half"[^>]*>/)?.[0]
    expect(selected).toContain('checked=""')
  })

  it('keeps the picker usable for callers without a quote', () => {
    const t = text(renderToStaticMarkup(<PaymentOptionPicker value="full" onChange={() => {}} />))
    expect(t).toContain('Full Payment')
    expect(t).toContain('50% Down Payment')
    expect(t).not.toContain('₱')
    expect(t).not.toContain('NaN')
  })
})

describe('PaymentConfirmModal', () => {
  it('shows the plan, costs, both acknowledgments, and starts with Confirm disabled', () => {
    const html = renderToStaticMarkup(
      <PaymentConfirmModal open costing={institution} schedule={half} terms={{ version: 'subscription-terms-1.0-proposed', version_label: 'Version 1.0 — Proposed for Review', sections: [{ heading: 'Subscription Agreement', blocks: [['p', 'x']] }] }} onBack={() => {}} onConfirm={() => {}} />,
    )
    const t = text(html)
    expect(t).toContain(ACK_COSTS)
    expect(t).toContain('I have read and agree to the Terms and Conditions')
    expect(t).not.toContain('Demonstration Terms')
    expect(html).toMatch(/<button type="button"[^>]*>Terms and Conditions<\/button>/)
    expect(t).toContain('Go Back')
    expect(t).toContain('Total Subscription Cost ₱27,000')
    expect(t).toContain('Amount Due Now ₱13,500')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Pay Now/)
  })

  it('requires both boxes', () => {
    expect(canConfirm(false, false, false)).toBe(false)
    expect(canConfirm(true, false, false)).toBe(false)
    expect(canConfirm(false, true, false)).toBe(false)
    expect(canConfirm(true, true, true)).toBe(false)
    expect(canConfirm(true, true, false)).toBe(true)
  })

  it('renders nothing when closed', () => {
    expect(renderToStaticMarkup(<PaymentConfirmModal open={false} costing={institution} onBack={() => {}} onConfirm={() => {}} />)).toBe('')
  })
  it('shows a refusal inside the popup, beside Pay Now', () => {
    const t = text(renderToStaticMarkup(
      <PaymentConfirmModal open costing={institution} schedule={half} error="Your teacher account must be verified before you can subscribe." onBack={() => {}} onConfirm={() => {}} />,
    ))
    expect(t).toContain('Your teacher account must be verified before you can subscribe.')
    expect(t).toContain('Pay Now')
  })

  it('locks the button while the payment is being confirmed', () => {
    const html = renderToStaticMarkup(<PaymentConfirmModal open busy costing={institution} schedule={half} onBack={() => {}} onConfirm={() => {}} />)
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Confirming payment…/)
  })

  // 2026-12-06: the popup was a narrow phone-width column; it is a wide
  // dialog now, with the payment summary beside the cost list.
  it('opens at the wide size with the summary and the costs side by side', () => {
    const html = renderToStaticMarkup(<PaymentConfirmModal open costing={institution} schedule={half} onBack={() => {}} onConfirm={() => {}} />)
    expect(html).toContain('max-width:720px')
    expect(html).toContain('grid-template-columns:repeat(auto-fit, minmax(min(100%, 280px), 1fr))')
    expect(text(html)).toContain('Check the details below, then confirm your payment.')
  })
})

/* Pay Now used to close the popup before the request, so a refusal was drawn
   off-screen and the button looked dead. confirmPayment is the handler now. */
describe('confirmPayment — what Pay Now does', () => {
  const spies = () => ({ setPaying: vi.fn(), setPayError: vi.fn() })

  it('locks, starts checkout, and stays locked once it resolves (the browser is leaving)', async () => {
    const s = spies()
    const start = vi.fn().mockResolvedValue({ checkout_url: 'https://checkout.example.test' })
    await confirmPayment(start, s)
    expect(start).toHaveBeenCalledTimes(1)
    expect(s.setPaying.mock.calls).toEqual([[true]])
    expect(s.setPayError.mock.calls).toEqual([['']])
  })

  it('reports the server refusal and unlocks so the user can go back or retry', async () => {
    const s = spies()
    await confirmPayment(() => Promise.reject(new Error('This school must be approved before it can subscribe.')), s)
    expect(s.setPayError).toHaveBeenLastCalledWith('This school must be approved before it can subscribe.')
    expect(s.setPaying.mock.calls).toEqual([[true], [false]])
  })

  it('never shows an empty error', async () => {
    const s = spies()
    await confirmPayment(() => Promise.reject(new Error('')), s)
    expect(s.setPayError).toHaveBeenLastCalledWith('Could not confirm the payment. Try again.')
  })

  it('hands back the server answer so the caller can show "Payment Confirmed"', async () => {
    const s = spies()
    const answer = { status: 'paid', reference: 'ref-1', payment: { kind: 'subscription', amount_centavos: 1350000 } }
    await expect(confirmPayment(() => Promise.resolve(answer), s)).resolves.toBe(answer)
    expect(paidNow(answer)).toBe(true)
  })
})

/* 2026-12-06: no payment gateway by default. A confirmed payment is shown in
   the app; only a checkout URL (gateway switched back on) leaves the page. */
describe('followPayment — where the answer goes', () => {
  it('shows a confirmed payment and never redirects for it', () => {
    const onPaid = vi.fn()
    const answer = { status: 'paid', reference: 'ref-1', payment: { kind: 'seat_increase' } }
    followPayment(answer, onPaid)
    expect(onPaid).toHaveBeenCalledWith(answer)
  })

  it('does nothing for an answer that is neither paid nor a checkout', () => {
    const onPaid = vi.fn()
    followPayment({ status: 'pending' }, onPaid)
    followPayment(undefined, onPaid)
    expect(onPaid).not.toHaveBeenCalled()
    expect(paidNow({ checkout_url: 'https://x.test' })).toBe(false)
  })
})

describe('PaymentSuccessModal', () => {
  const firstPayment = {
    reference: 'NG-REF-1', kind: 'subscription', amount_centavos: 1350000, payment_option: 'half',
    remaining_balance_centavos: 1350000, balance_due_at: 1802592000, receipt_sent_to: 'admin@school.edu.ph',
  }

  it('does not call a real payment a test payment', () => {
    const t = text(renderToStaticMarkup(<PaymentSuccessModal open payment={firstPayment} onConfirm={() => {}} />))
    expect(t).not.toMatch(/test payment|no real money/i)
    expect(t).toContain('A receipt was sent to admin@school.edu.ph.')
  })

  it('says the payment went through, with the amount, the balance and its due date', () => {
    const t = text(renderToStaticMarkup(<PaymentSuccessModal open payment={firstPayment} onConfirm={() => {}} />))
    expect(t).toContain('Payment Confirmed')
    expect(t).toContain('Your subscription is now active.')
    expect(t).toContain('₱13,500')
    expect(t).toContain('50% Down Payment')
    expect(t).toContain('Remaining Balance')
    expect(t).toContain('Due ')
    expect(t).toContain('A receipt was sent to admin@school.edu.ph.')
    expect(t).toContain('NG-REF-1')
    expect(t).toContain('Done')
  })

  it("an approved school's first payment asks the admin to sign in again", () => {
    const t = text(renderToStaticMarkup(<PaymentSuccessModal open signOutAfter payment={firstPayment} onConfirm={() => {}} />))
    expect(t).toContain('Click Confirm to sign out, then sign in again to open your dashboard.')
    expect(t).toMatch(/Confirm\s*$/)
    expect(t).not.toContain('Done')
  })

  it('reports the new seats after a seat increase', () => {
    const t = text(renderToStaticMarkup(<PaymentSuccessModal open payment={{
      kind: 'seat_increase', amount_centavos: 90000, new_limits: { teacher_seats: 8, student_seats: 350 },
    }} onConfirm={() => {}} />))
    expect(t).toContain('Your new seats are ready to use.')
    expect(t).toContain('8 teachers · 350 students')
  })

  it('never names a payment vendor', () => {
    const html = renderToStaticMarkup(<PaymentSuccessModal open signOutAfter payment={firstPayment} onConfirm={() => {}} />)
    expect(html).not.toMatch(/paymongo/i)
  })

  it('renders nothing without a payment', () => {
    expect(renderToStaticMarkup(<PaymentSuccessModal open payment={null} onConfirm={() => {}} />)).toBe('')
  })
})

/* Owner decision 2026-12-06: an Institution picks Full or 50% in a popup at
   the end of registration, and Confirm Registration sends the request. */
describe('RegistrationPaymentModal', () => {
  const optionBQuote = {
    costing: institution,
    payment_options: {
      full: { option: 'full', due_now_centavos: 2700000, remaining_centavos: 0 },
      half: { option: 'half', due_now_centavos: 1350000, remaining_centavos: 1350000 },
    },
  }

  it('offers both options with the breakdown, says nothing is charged, and confirms the registration', () => {
    const t = text(renderToStaticMarkup(<RegistrationPaymentModal open quote={optionBQuote} value="half" onChange={() => {}} onBack={() => {}} onConfirm={() => {}} />))
    expect(t).toContain('Full Payment')
    expect(t).toContain('50% Down Payment')
    expect(t).toContain('Amount Due Now')
    expect(t).toContain('Remaining Balance')
    expect(t).toContain('Nothing is charged now.')
    expect(t).toContain('Confirm Registration')
    expect(t).not.toContain('Request access')
  })

  it('shows only Full Payment when the price list offers only that', () => {
    const legacy = {
      subscription_type: 'institution', teacher_seats: 20, student_capacity: 600, term_days: 365,
      total_contract_php: 48000, payment_due_php: 48000,
      line_items: [
        { key: 'teacher_seats', unit_price_php: 1200, subtotal_php: 24000 },
        { key: 'student_capacity', unit_price_php: 40, subtotal_php: 24000 },
      ],
      payment_options: { full: { option: 'full', due_now_centavos: 4800000, remaining_centavos: 0 } },
    }
    const html = renderToStaticMarkup(<RegistrationPaymentModal open quote={legacy} value="half" onChange={() => {}} onBack={() => {}} onConfirm={() => {}} />)
    expect(html).toMatch(/<input[^>]*checked=""[^>]*value="full"/)
    expect(html).not.toContain('value="half"')
    expect(text(html)).toContain('₱48,000')
  })

  it('locks while the request is being sent', () => {
    const html = renderToStaticMarkup(<RegistrationPaymentModal open busy quote={optionBQuote} value="full" onChange={() => {}} onBack={() => {}} onConfirm={() => {}} />)
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Sending…/)
  })
})

describe('SubscriptionStatusPanel', () => {
  const view = (payment, subscription = { status: 'active', paid_through: 1825920000 }) => ({
    costing: institution, schedule: half, subscription,
    payment: { amount_paid_centavos: 1350000, remaining_centavos: 1350000, balance_due_at: 1802592000, overdue_warning: null, balance_checkout_available: true, ...payment },
  })

  it('shows the overdue warning, amount and due date while access stays active', () => {
    const warning = 'Your remaining subscription balance is overdue. Please settle your payment to avoid possible limitations to your access.'
    const t = text(renderToStaticMarkup(
      <SubscriptionStatusPanel view={view({ status: 'overdue', overdue_warning: warning })} onPayBalance={() => {}} />,
    ))
    expect(t).toContain('Overdue Balance')
    expect(t).toContain(warning)
    expect(t).toContain('Remaining: ₱13,500')
    expect(t).toContain('Status Active')
    expect(t).toContain('Pay Remaining ₱13,500')
  })

  it('shows partial payment details and no warning before the deadline', () => {
    const t = text(renderToStaticMarkup(<SubscriptionStatusPanel view={view({ status: 'partially_paid' })} onPayBalance={() => {}} />))
    expect(t).toContain('Partially Paid')
    expect(t).toContain('Total Subscription Cost ₱27,000')
    expect(t).toContain('Amount Paid ₱13,500')
    expect(t).not.toContain('Overdue Balance')
  })

  it('clears the warning and the balance action once fully paid', () => {
    const t = text(renderToStaticMarkup(<SubscriptionStatusPanel view={view({
      status: 'fully_paid', amount_paid_centavos: 2700000, remaining_centavos: 0, balance_checkout_available: false,
    })} onPayBalance={() => {}} />))
    expect(t).toContain('Fully Paid')
    expect(t).not.toContain('Overdue Balance')
    expect(t).not.toContain('Pay Remaining')
  })
})

describe('live installment status (GET /api/subscription installment block)', () => {
  const withQuery = (el) => <QueryClientProvider client={new QueryClient()}>{el}</QueryClientProvider>
  const sub = { type: 'teacher', status: 'active', paid_through: 1825920000 }
  const plan = { option: 'half', total_centavos: 240000, paid_centavos: 120000, remaining_centavos: 120000,
    teacher_seats: 1, student_capacity: 80, balance_due_at: 1802592000 }

  it('maps the server block to the panel and offers the balance while one is owed', () => {
    const view = installmentToView(sub, { ...plan, status: 'partially_paid', overdue_warning: null })
    expect(view.costing).toMatchObject({ plan: 'individual', total_centavos: 240000, student_capacity: 80 })
    expect(view.payment.balance_checkout_available).toBe(true)
    const t = text(renderToStaticMarkup(withQuery(<InstallmentStatus ownerId="u1" subscription={sub} installment={{ ...plan, status: 'partially_paid' }} />)))
    expect(t).toContain('Partially Paid')
    expect(t).toContain('Pay Remaining ₱1,200')
  })

  it('shows the overdue warning with access still active, and nothing to pay once settled', () => {
    const warning = 'Your remaining subscription balance is overdue. Please settle your payment to avoid possible limitations to your access.'
    const overdue = text(renderToStaticMarkup(withQuery(<InstallmentStatus ownerId="u1" subscription={sub} installment={{ ...plan, status: 'overdue', overdue_warning: warning }} />)))
    expect(overdue).toContain(warning)
    expect(overdue).toContain('Status Active')
    const settled = text(renderToStaticMarkup(withQuery(<InstallmentStatus ownerId="u1" subscription={sub} installment={{ ...plan, status: 'fully_paid', paid_centavos: 240000, remaining_centavos: 0 }} />)))
    expect(settled).toContain('Fully Paid')
    expect(settled).not.toContain('Pay Remaining')
  })

  it('renders nothing for a term with no installment plan', () => {
    expect(installmentToView(sub, null)).toBe(null)
  })
})
