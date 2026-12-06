import Modal from '@/components/ui/Modal'
import Button from '@/components/ui/Button'
import PaymentOptionPicker from '@/components/subscription/PaymentOptionPicker'
import SubscriptionCostBreakdown from '@/components/subscription/SubscriptionCostBreakdown'
import { legacyQuoteToCosting } from '@/lib/subscriptionPayment'
import { ink, muted, red, line } from '@/theme'

/**
 * The last step of an Institution registration (owner decision 2026-12-06):
 * after the seats and the two agreements, this popup asks how the school wants
 * to pay -- Full Payment or 50% Down Payment -- with the price breakdown, and
 * its Confirm Registration sends the request. Nothing is charged here: the
 * choice is saved on the request, the ActivKlass team sees the amount when it
 * approves, and the admin pays after approval (and may still change the
 * seats or the option then).
 *
 * `quote` is the registration quote's `quote` (POST /registration-quote): its
 * `payment_options` are the schedules the server offers (Full only under the
 * legacy price list), and `costing` is Option B's itemised cost.
 */
export default function RegistrationPaymentModal({ open, quote, value, onChange, busy = false, error, onBack, onConfirm }) {
  const options = quote?.payment_options || {}
  const schedule = options[value] ?? options.full ?? null
  const costing = !quote ? null : quote.costing ?? legacyQuoteToCosting(quote)
  const ready = Boolean(quote && schedule && costing)
  return (
    <Modal
      open={open}
      onClose={busy ? undefined : onBack}
      closeOnBackdrop={!busy}
      title="Choose How to Pay"
      subtitle="Pick a payment option, then confirm your registration. Nothing is charged now."
      size="lg"
      footer={(
        <div style={{ width: '100%', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ flex: '1 1 260px', minWidth: 0 }}>
            {error ? <p role="alert" style={{ margin: 0, fontSize: 13, color: red, fontWeight: 600 }}>{error}</p> : null}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginLeft: 'auto' }}>
            <Button variant="quiet" onClick={onBack} disabled={busy}>Go Back</Button>
            <Button onClick={() => ready && onConfirm()} disabled={!ready || busy}>
              {busy ? 'Sending…' : 'Confirm Registration'}
            </Button>
          </div>
        </div>
      )}
    >
      {ready ? (
        <>
          <div style={{ marginBottom: 20 }}>
            <PaymentOptionPicker value={schedule.option} onChange={onChange} disabled={busy} paymentOptions={options} />
          </div>
          <SubscriptionCostBreakdown costing={costing} schedule={schedule} title="Subscription" compact columns />
          <p role="note" style={{ margin: '18px 0 0', padding: '12px 14px', fontSize: 13, color: muted, lineHeight: 1.6, background: 'rgba(14,42,92,0.04)', border: `1px solid ${line}`, borderRadius: 12 }}>
            <strong style={{ color: ink }}>Nothing is charged now.</strong> The ActivKlass team reviews
            your request first. Once your school is approved, sign in to check these seats and this
            payment option — you can still change either one — and pay from there.
          </p>
        </>
      ) : (
        <p role="status" style={{ margin: 0, fontSize: 13.5, color: muted }}>
          The price for these seats is not available right now. Go back and try again in a moment.
        </p>
      )}
    </Modal>
  )
}
