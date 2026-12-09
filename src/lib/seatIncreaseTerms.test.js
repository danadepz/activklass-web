/**
 * Add Seats and the subscription Terms (2026-12-09). The server refuses a seat purchase
 * without an accepted Terms version ("Accept the current subscription Terms before
 * continuing"), but the Add Seats card never asked for them or sent them, so every
 * attempt was refused. confirmSeatIncrease now reads the Terms, says what Pay means,
 * records the acceptance, and hands both to startSeatIncreaseCheckout.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from './api'
import { confirmDialog } from '../components/ui/dialogs'
import { confirmSeatIncrease, startSeatIncreaseCheckout } from './subscription'

vi.mock('./api', () => ({ api: vi.fn() }))
vi.mock('../components/ui/dialogs', () => ({ confirmDialog: vi.fn() }))

const SEAT_QUOTE = {
  quote: {
    pricing_version: 'v1', payment_due_php: 600,
    requested_limits: { teacher_seats: 21, student_seats: 2000 },
  },
}
const planQuote = (terms) => ({ quote: { terms } })
const run = (onError = vi.fn()) => confirmSeatIncrease({
  ownerId: 'school-1', current: { teacherSeats: 20, studentSeats: 2000 }, next: { teacherSeats: 21, studentSeats: 2000 }, onError,
})

// api() is called in order: seat quote, plan quote (Terms), then the acceptance.
function backend({ terms, accept = { acceptance_id: 'acc-1' } }) {
  api.mockReset()
  api.mockResolvedValueOnce(SEAT_QUOTE)
  api.mockResolvedValueOnce(planQuote(terms))
  if (accept) api.mockResolvedValueOnce(accept)
}

beforeEach(() => confirmDialog.mockReset())

describe('Add Seats sends the Terms the server requires', () => {
  it('records the acceptance when the dialog is confirmed and returns it with the seats', async () => {
    backend({ terms: { required: true, available: true, version: 'terms-v2' } })
    confirmDialog.mockResolvedValue(true)
    const out = await run()
    expect(api).toHaveBeenLastCalledWith('/api/subscription/school-1/terms/accept', expect.objectContaining({
      method: 'POST', body: expect.objectContaining({ accepted: true, terms_version: 'terms-v2' }),
    }))
    expect(out).toMatchObject({ teacherSeats: 21, studentSeats: 2000, amount: 600, termsVersion: 'terms-v2', termsAcceptanceId: 'acc-1' })
  })

  it('says in the dialog that choosing Pay accepts the Terms', async () => {
    backend({ terms: { required: true, available: true, version: 'terms-v2' } })
    confirmDialog.mockResolvedValue(true)
    await run()
    expect(confirmDialog.mock.calls[0][0].message).toContain('you agree to the current subscription Terms and Conditions')
  })

  it('records nothing when the admin cancels', async () => {
    backend({ terms: { required: true, available: true, version: 'terms-v2' }, accept: null })
    confirmDialog.mockResolvedValue(false)
    expect(await run()).toBeNull()
    expect(api).toHaveBeenCalledTimes(2)
  })

  it('stops with a plain message when the Terms are required but not published', async () => {
    backend({ terms: { required: true, available: false }, accept: null })
    const onError = vi.fn()
    expect(await run(onError)).toBeNull()
    expect(confirmDialog).not.toHaveBeenCalled()
    expect(onError.mock.calls[0][0]).toContain('Terms are not available right now')
  })

  it('does not ask for or send Terms when the server does not require them', async () => {
    backend({ terms: { required: false }, accept: null })
    confirmDialog.mockResolvedValue(true)
    const out = await run()
    expect(confirmDialog.mock.calls[0][0].message).not.toContain('Terms')
    expect(out.termsVersion).toBeUndefined()
    expect(api).toHaveBeenCalledTimes(2)
  })

  it('reports a failed acceptance instead of starting the checkout', async () => {
    backend({ terms: { required: true, available: true, version: 'terms-v2' }, accept: null })
    api.mockRejectedValueOnce(new Error('Could not save'))
    confirmDialog.mockResolvedValue(true)
    const onError = vi.fn()
    expect(await run(onError)).toBeNull()
    expect(onError).toHaveBeenCalledWith('Could not save')
  })

  it('puts the Terms version and acceptance id on the checkout request', async () => {
    api.mockReset()
    api.mockResolvedValueOnce({ payment: { status: 'paid' } })
    await startSeatIncreaseCheckout('school-1', {
      teacherSeats: 21, studentSeats: 2000, quoteTotalPhp: 600, pricingVersion: 'v1', termsVersion: 'terms-v2', termsAcceptanceId: 'acc-1',
    })
    expect(api.mock.calls[0][1].body).toMatchObject({ terms_version: 'terms-v2', terms_acceptance_id: 'acc-1', quote_total_php: 600 })
  })
})
