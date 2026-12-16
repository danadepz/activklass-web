import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import SubscriptionStatusPanel from '@/components/subscription/SubscriptionStatusPanel'
import PaymentSuccessModal from '@/components/subscription/PaymentSuccessModal'
import { confirmDialog } from '@/components/ui/dialogs'
import { startBalanceCheckout } from '@/lib/subscription'
import { followPayment, formatCentavos, installmentToView } from '@/lib/subscriptionPayment'
import { red } from '@/theme'

/**
 * The current term's payment state and, while a 50% balance is owed, the
 * button that pays it. Renders nothing for a term with no installment plan.
 *
 * Since 2026-12-06 paying the balance is confirmed in the app (no payment
 * gateway): the button asks first, then the payment is applied at once.
 * `onPaid(payment)` hands the confirmed payment to the page, which shows
 * "Payment Confirmed" itself -- this panel disappears once nothing is owed,
 * so a popup living here would vanish with it. Without `onPaid` the panel
 * shows the popup on its own.
 */
export default function InstallmentStatus({ ownerId, subscription, installment, canPay = true, onPaid, payButtonStyle, payButtonIcon }) {
  const [err, setErr] = useState('')
  const [paid, setPaid] = useState(null)
  const pay = useMutation({
    mutationFn: () => startBalanceCheckout(ownerId),
    onSuccess: (res) => followPayment(res, (answer) => (onPaid ? onPaid(answer.payment) : setPaid(answer.payment))),
    onError: (e) => setErr(e.message),
  })
  const view = installmentToView(subscription, installment)
  if (!view) return null

  async function payBalance() {
    setErr('')
    const amount = formatCentavos(view.payment.remaining_centavos)
    const ok = await confirmDialog({
      title: `Pay the remaining ${amount}?`,
      message: 'This completes the payment for your current subscription period. It is applied as soon as you confirm.',
      confirmLabel: `Pay ${amount}`,
    })
    if (ok) pay.mutate()
  }

  return (
    <div>
      <SubscriptionStatusPanel
        view={view}
        busy={pay.isPending}
        payButtonStyle={payButtonStyle}
        payButtonIcon={payButtonIcon}
        onPayBalance={canPay ? payBalance : undefined}
      />
      {err ? <p role="alert" style={{ margin: '8px 0 0', fontSize: 13, color: red }}>{err}</p> : null}
      <PaymentSuccessModal open={Boolean(paid)} payment={paid} onConfirm={() => setPaid(null)} />
    </div>
  )
}
