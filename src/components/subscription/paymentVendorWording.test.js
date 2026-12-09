import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/* What a school admin reads on the payment screens never names the payment
   vendor -- say what is happening instead ("Opening checkout…"). */
const files = [
  './PaymentConfirmModal.jsx',
  './PaymentSuccessModal.jsx',
  './RegistrationPaymentModal.jsx',
  './InstallmentStatus.jsx',
  './SubscriptionStatusPanel.jsx',
  '../SubscriptionQuoteReview.jsx',
]

describe('payment screens do not name the payment vendor in visible text', () => {
  for (const file of files) {
    it(file, () => {
      const src = readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8')
      expect(src).not.toMatch(/['"`][^'"`\n]*PayMongo[^'"`\n]*['"`]/)
    })
  }

  // 2026-12-06: there is no payment page to send anyone to any more -- Pay
  // Now confirms in the app, and the popup says so.
  it('the confirm popup says the payment is confirmed here, not on another page', () => {
    const src = readFileSync(fileURLToPath(new URL('./PaymentConfirmModal.jsx', import.meta.url)), 'utf8')
    expect(src).toContain('Check the details below, then confirm your payment.')
    expect(src).not.toContain('secure payment page')
  })
})
