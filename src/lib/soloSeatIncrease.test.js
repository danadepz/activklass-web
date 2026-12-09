/**
 * Solo Add Seats (2026-12-09). An individual teacher adding student seats saw "A solo plan
 * is always one teacher seat — only student seats can be added." The solo card leaves the
 * teacher seat out, but confirmSeatIncrease turned the missing value into 0 and sent it,
 * and the server refuses 0 as a change to the one fixed seat. A missing value is read as
 * that seat, so the solo request must leave it out, and the quote check must not demand it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from './api'
import { confirmDialog } from '../components/ui/dialogs'
import { confirmSeatIncrease } from './subscription'

vi.mock('./api', () => ({ api: vi.fn() }))
vi.mock('../components/ui/dialogs', () => ({ confirmDialog: vi.fn() }))

// The server's own rule for a solo plan (subscriptions.py): a missing teacher_seats is the
// fixed one seat; any other value is "only student seats can be added".
function soloServer(body) {
  const teacher = body.teacher_seats ?? 1
  if (teacher !== 1) throw new Error('A solo plan is always one teacher seat — only student seats can be added.')
  return { quote: { pricing_version: 'v1', payment_due_php: 900, requested_limits: { teacher_seats: 1, student_seats: body.student_seats } } }
}

beforeEach(() => {
  api.mockReset()
  confirmDialog.mockReset().mockResolvedValue(true)
  api.mockImplementation(async (path, opts) => {
    if (path.endsWith('/seats/quote')) return soloServer(opts.body)
    return { quote: { terms: { required: false } } }
  })
})

describe('solo Add Seats', () => {
  it('asks the server for a student-seat quote without a teacher seat count', async () => {
    const onError = vi.fn()
    const out = await confirmSeatIncrease({ ownerId: 'u1', current: { studentSeats: 40 }, next: { studentSeats: 55 }, onError })
    expect(onError).not.toHaveBeenCalled()
    expect(api.mock.calls[0][1].body).toEqual({ student_seats: 55 })
    expect(out).toMatchObject({ studentSeats: 55, amount: 900 })
  })

  it('still sends both counts for a school, and still checks the teacher seats it asked for', async () => {
    api.mockReset()
    api.mockResolvedValueOnce({ quote: { pricing_version: 'v1', payment_due_php: 600, requested_limits: { teacher_seats: 21, student_seats: 2000 } } })
    api.mockResolvedValueOnce({ quote: { terms: { required: false } } })
    const out = await confirmSeatIncrease({
      ownerId: 's1', current: { teacherSeats: 20, studentSeats: 2000 }, next: { teacherSeats: 21, studentSeats: 2000 }, onError: vi.fn(),
    })
    expect(api.mock.calls[0][1].body).toEqual({ teacher_seats: 21, student_seats: 2000 })
    expect(out.teacherSeats).toBe(21)

    api.mockReset()
    api.mockResolvedValueOnce({ quote: { pricing_version: 'v1', payment_due_php: 600, requested_limits: { teacher_seats: 20, student_seats: 2000 } } })
    const onError = vi.fn()
    expect(await confirmSeatIncrease({
      ownerId: 's1', current: { teacherSeats: 20, studentSeats: 2000 }, next: { teacherSeats: 21, studentSeats: 2000 }, onError,
    })).toBeNull()
    expect(onError.mock.calls[0][0]).toContain('incomplete seat-increase quote')
  })
})
