import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { CALENDARS } from '@/lib/pricing'
import { parseSchoolYear, schoolYearValue } from '@/lib/schoolYear'
import { fetchRegistrationQuote } from '@/lib/subscription'
import { formatCentavos, OPTION_LABEL } from '@/lib/subscriptionPayment'
import { approveRequest, declineRequest, purgeRequest, resendApprovalNotice } from '@/lib/superadmin'
import { approvalMessage } from '@/lib/approvalMessage'
import { toast } from '@/components/ui/toast'
import MessageDialog from './MessageDialog'
import PurgeConfirmDialog, { SCHOOL_PURGE_GUARD } from './PurgeConfirmDialog'
import { isIncompletePurge, purgeErrorMessage, purgeResultMessage } from '@/lib/purgeFeedback'
import { PENDING_REQUESTS_KEY, fetchPendingRequests } from './queues'
import { SkeletonTable } from '@/components/ui/Skeleton'
import { Dialog, Field, inputCls } from './index'

/**
 * School access requests -- the "Institution" path on /register.
 *
 * A school cannot create itself: the requester leaves their details and the
 * seats they want in subscription_requests, and one of us turns that into a
 * school here. Until this page existed the only way to see a request was the
 * Firebase console.
 *
 * Firestore-direct for the list, like the verifications queue next door:
 * firestore.rules lets the super admin claim -- and nobody else -- read this
 * collection. Approving and Declining both go through Flask: approving
 * creates the school and the subscription and promotes the requester's
 * account, and declining (T-256) disables the requester's login -- writes
 * the client is deliberately not allowed to make.
 *
 * T-82 (Option B, 2026-09-26): a request may already point at a pending
 * school that paid for its year at sign-up. Declining one of those refunds
 * it first, and Approving one confirms the paid school instead of creating a
 * fresh one (`fetchPendingRequests` attaches each row's
 * `school_payment_status` so this page knows which is which).
 *
 * Owner decision 2026-12-06: the school chose Full Payment or 50% Down
 * Payment at registration (`payment_option` on the request). The card and the
 * Approve dialog show that option and its amounts from the server's price
 * list, and the dialog re-prices as the seats are edited. An institution gets
 * no free trial: approval opens a pay page, not a trial.
 */

/* T-256: the purge stopped partway. Its accounts are disabled; Retry purge finishes it. */
function PurgeIncompleteBadge() {
  return (
    <span className="rounded-full border border-red-500/40 bg-red-500/10 px-2 py-0.5 text-[11px] font-semibold text-red-300">
      Purge incomplete
    </span>
  )
}

const CALENDAR_LABEL = Object.fromEntries(CALENDARS.map((c) => [c.value, c.label]))

/* The last few approvals, so the notice can be copied again after the
   dialog is gone -- a lost email must not mean a lost school. */
async function fetchApproved() {
  const snap = await getDocs(
    query(collection(db, 'subscription_requests'), where('status', '==', 'approved')),
  )
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.decided_at?.seconds ?? 0) - (a.decided_at?.seconds ?? 0))
    .slice(0, 8)
}

const signInUrl = () => `${window.location.origin}/login`

function when(ts) {
  const d = ts?.toDate?.()
  return d ? d.toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) : '—'
}

function n(v) {
  return Number(v ?? 0).toLocaleString('en-PH')
}

/**
 * Students per teacher for a seat pair, or null when the students do not
 * divide evenly -- approval refuses that shape too (superadmin.py's
 * approve_request), so there is no price to show for it.
 */
function perTeacherFor(teacherSeats, studentSeats) {
  const t = Number(teacherSeats)
  const s = Number(studentSeats)
  if (!Number.isInteger(t) || !Number.isInteger(s) || t < 1 || s < 1 || s % t) return null
  return s / t
}

/**
 * What the school will pay for these seats under the option it chose, from
 * the server's registration price list -- the same seat rules approval
 * enforces, so any seats this page can approve have a price here. Under the
 * legacy price list only Full Payment exists, and approval records Full
 * Payment whatever the request says; the line says so.
 */
function RequestPricing({ teacherSeats, studentSeats, option }) {
  const perTeacher = perTeacherFor(teacherSeats, studentSeats)
  const quote = useQuery({
    queryKey: ['sa-request-quote', Number(teacherSeats), perTeacher],
    queryFn: () => fetchRegistrationQuote({
      subscription_type: 'institution', teacher_seats: Number(teacherSeats), students_per_teacher: perTeacher,
    }),
    enabled: perTeacher != null,
    staleTime: 60_000,
    retry: false,
  })
  if (perTeacher == null) {
    return <span className="text-amber-400">The student seats must divide evenly among the teachers before this can be priced.</span>
  }
  if (quote.isLoading) return <span className="text-zinc-500">Working out the price…</span>
  if (quote.isError || !quote.data) return <span className="text-red-300">Could not load the price. Try again in a moment.</span>
  if (!quote.data.eligible) {
    return <span className="text-amber-400">{quote.data.ineligibility_reasons?.[0] ?? 'These seats are outside the active price list.'}</span>
  }
  const options = quote.data.quote?.payment_options || {}
  const asked = option === 'half' ? 'half' : 'full'
  const chosen = options[asked] ? asked : 'full'
  const schedule = options[chosen]
  if (!schedule) return <span className="text-zinc-500">No price for these seats.</span>
  const total = schedule.due_now_centavos + schedule.remaining_centavos
  return (
    <span className="block">
      <span className="font-semibold text-zinc-100">{OPTION_LABEL[chosen]}</span>
      {chosen !== asked && <span className="text-amber-400"> (they chose {OPTION_LABEL[asked]}, which the active price list does not offer)</span>}
      <span className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        <span className="text-zinc-500">First payment</span>
        <span className="font-mono font-semibold text-emerald-400">{formatCentavos(schedule.due_now_centavos)}</span>
        {schedule.remaining_centavos > 0 && (
          <>
            <span className="text-zinc-500">Balance</span>
            <span className="font-mono text-zinc-200">
              {formatCentavos(schedule.remaining_centavos)}
              <span className="font-sans text-zinc-500"> · due 30 days after the first payment</span>
            </span>
          </>
        )}
        <span className="text-zinc-500">Total</span>
        <span className="font-mono text-zinc-200">{formatCentavos(total)}</span>
      </span>
      <span className="mt-1 block text-zinc-500">
        Nothing is charged at approval. The admin pays after signing in, and may still change the
        seats or the option first — the Subscribers list shows the amount they end up with.
      </span>
    </span>
  )
}

export default function SuperAdminRequestsPage() {
  const queryClient = useQueryClient()
  const { data: rows, isLoading, error } = useQuery({
    queryKey: PENDING_REQUESTS_KEY,
    queryFn: fetchPendingRequests,
  })
  const [declining, setDeclining] = useState(null) // request id whose note box is open
  const [note, setNote] = useState('')
  const [approving, setApproving] = useState(null) // the request open in the approve dialog
  const [purging, setPurging] = useState(null) // { id, name, email } to purge
  const [message, setMessage] = useState(null) // { school, subject, body } to copy
  const { data: approved } = useQuery({ queryKey: ['sa-requests-approved'], queryFn: fetchApproved })

  // T-256: a purge can also remove an approved school's subscription, so
  // every list it can touch is refreshed, not just this page's.
  const refreshAfterPurge = () => {
    queryClient.invalidateQueries({ queryKey: PENDING_REQUESTS_KEY })
    queryClient.invalidateQueries({ queryKey: ['sa-requests-approved'] })
    queryClient.invalidateQueries({ queryKey: ['sa-subscribers'] })
  }
  const purge = useMutation({
    mutationFn: (requestId) => purgeRequest(requestId),
    onSuccess: (result) => {
      // Success only when the server confirms every account and record is gone.
      const { ok, message } = purgeResultMessage(result, 'Request and its accounts')
      if (ok) toast.success(message)
      else toast.error(message)
      setPurging(null)
      refreshAfterPurge()
    },
    onError: (err) => {
      toast.error(purgeErrorMessage(err, 'Could not purge request.'))
      // An incomplete purge changed things: show the row's new state.
      if (isIncompletePurge(err)) {
        setPurging(null)
        refreshAfterPurge()
      }
    },
  })

  /* Rebuild the notice for a request approved earlier. The trial end lives
     on the subscription, which the superadmin claim may read directly. */
  const reopen = useMutation({
    mutationFn: async (r) => {
      const sub = r.school_id ? await getDoc(doc(db, 'subscriptions', r.school_id)) : null
      const data = sub?.exists() ? sub.data() : {}
      return approvalMessage({
        schoolName: data.name ?? r.school_name,
        campus: r.campus,
        firstName: r.first_name,
        email: r.email,
        teacherSeats: data.limits?.teacher_seats ?? r.teacher_seats,
        studentSeats: data.limits?.student_seats ?? r.student_seats,
        trialEndsAt: data.trial_ends_at ?? null,
        status: data.status,
        signInUrl: signInUrl(),
      })
    },
    onSuccess: (m, r) => setMessage({ school: r.school_name, sent: Boolean(r.notice_sent_at), sentTo: r.notice_to, ...m }),
    onError: () => toast.error('Could not rebuild the message. Try again.'),
  })

  /* Sends the same email again, without touching the approval -- how to
     confirm a delivery actually landed, or retry one that didn't. */
  const resend = useMutation({
    mutationFn: (r) => resendApprovalNotice(r.id),
    onSuccess: (res) => {
      toast[res.sent ? 'success' : 'error'](
        res.sent
          ? `Sent to ${res.to}.`
          : 'Did not send -- check the backend has MAIL_USER / MAIL_APP_PASSWORD configured.',
      )
      queryClient.invalidateQueries({ queryKey: ['sa-requests-approved'] })
    },
    onError: () => toast.error('That did not go through. Try again.'),
  })

  const decline = useMutation({
    // T-256: every decline goes through Flask, which disables the
    // requester's login -- a bare Firestore write left it working. A paid
    // school is refunded there first (T-82).
    mutationFn: ({ id, note }) => declineRequest(id, note.trim()),
    onSuccess: (res, { school, paid } = {}) => {
      toast.success(
        paid
          ? `${school} declined and refunded${res?.refund ? ` (₱${Number(res.refund.amount).toLocaleString('en-PH')})` : ''}. Their account can no longer sign in.`
          : `${school} declined. Their account can no longer sign in.`,
      )
      setDeclining(null)
      setNote('')
      queryClient.invalidateQueries({ queryKey: PENDING_REQUESTS_KEY })
    },
    onError: (err, { paid } = {}) =>
      toast.error(
        paid
          ? (err.message || 'The refund could not be started, so nothing was declined. Try again in a moment.')
          : (err.message || 'That did not go through. Try again.'),
      ),
  })

  if (isLoading) return <SkeletonTable rows={4} cols={4} tone="dark" label="Loading school requests" />
  if (error) {
    return (
      <div className="rounded-xl border border-red-500/30 bg-red-500/5 p-5 text-sm text-red-300">
        Could not load the requests. {error.message}
      </div>
    )
  }

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">School Requests</h1>
          <p className="mt-1 text-sm text-zinc-500">
            Schools asking for access from the sign-up page. Approving creates the school and makes the
            requester its admin.
          </p>
        </div>
        <span className="font-mono text-xs text-zinc-500">{rows.length} pending</span>
      </div>

      {rows.length === 0 ? (
        <div className="mt-6 rounded-xl border border-zinc-800 bg-zinc-900/40 px-5 py-10 text-center text-sm text-zinc-500">
          Nothing waiting. New school requests from /register land here.
        </div>
      ) : (
        <ul className="mt-6 flex flex-col gap-3">
          {rows.map((r) => {
            const contact = `${r.first_name ?? ''} ${r.last_name ?? ''}`.trim() || r.email
            const school = r.school_name || 'Unnamed school'
            const busy = decline.isPending && decline.variables?.id === r.id
            const teacherSeats = Number(r.teacher_seats ?? 0)
            const studentSeats = Number(r.student_seats ?? 0)
            const paid = r.school_payment_status === 'paid'
            return (
              <li key={r.id} className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-base font-semibold text-zinc-100">
                      {school}{r.campus ? <span className="text-zinc-400">, {r.campus}</span> : null}
                      {paid && (
                        <span className="ml-2 rounded-full bg-emerald-500/15 px-2 py-0.5 align-middle text-[10px] font-bold uppercase tracking-wide text-emerald-400">
                          Paid
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs text-zinc-500">
                      {r.school_type ? `${r.school_type} · ` : ''}
                      {CALENDAR_LABEL[r.academic_calendar] ?? r.academic_calendar ?? '—'}
                    </div>
                    <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
                      <dt className="text-zinc-500">Contact</dt>
                      <dd className="text-zinc-300">
                        {contact}{r.position ? ` · ${String(r.position).replace(/_/g, ' ')}` : ''}
                        <span className="font-mono text-zinc-400"> · {r.email}{r.phone ? ` · ${r.phone}` : ''}</span>
                      </dd>
                      <dt className="text-zinc-500">Seats</dt>
                      <dd className="text-zinc-300">
                        {n(teacherSeats)} teachers × {n(r.students_per_teacher)} students each ={' '}
                        <span className="font-mono">{n(studentSeats)}</span> student seats
                      </dd>
                      <dt className="text-zinc-500">Payment</dt>
                      <dd className="text-zinc-300">
                        {paid
                          ? 'Payment amount is recorded by the backend; approval confirms the paid request without a second charge.'
                          : <RequestPricing teacherSeats={teacherSeats} studentSeats={studentSeats} option={r.payment_option} />}
                      </dd>
                      <dt className="text-zinc-500">Requested</dt>
                      <dd className="text-zinc-300">{when(r.created_at)}</dd>
                    </dl>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setApproving(r)}
                      className="rounded-lg bg-emerald-400 px-3 py-1.5 text-xs font-bold text-zinc-950 hover:bg-emerald-300 disabled:opacity-50"
                    >
                      Approve…
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => { setDeclining(declining === r.id ? null : r.id); setNote('') }}
                      className="rounded-lg border border-red-500/40 px-3 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-500/10 disabled:opacity-50"
                    >
                      Decline…
                    </button>
                    {r.purge_state === 'incomplete' && <PurgeIncompleteBadge />}
                    <button
                      type="button"
                      disabled={busy || purge.isPending}
                      onClick={() => setPurging({ id: r.id, name: r.school_name, email: r.email })}
                      className="rounded-lg border border-zinc-800 px-3 py-1.5 text-xs font-semibold text-zinc-400 hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-50 transition-colors"
                    >
                      {r.purge_state === 'incomplete' ? 'Retry purge…' : 'Purge…'}
                    </button>
                  </div>
                </div>

                {declining === r.id && (
                  <div className="mt-4 flex flex-col gap-2 border-t border-zinc-800 pt-4">
                    <label htmlFor={`note-${r.id}`} className="text-xs font-semibold text-zinc-400">
                      Why? Kept on the request for our own record; the school is told by hand.
                    </label>
                    {paid && (
                      <p className="text-xs text-amber-400">
                        This school has a recorded payment. The backend refunds that payment before anything else is written.
                      </p>
                    )}
                    <textarea
                      id={`note-${r.id}`}
                      rows={2}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Could not confirm the school exists under this name."
                      className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600"
                    />
                    <div>
                      <button
                        type="button"
                        disabled={busy || !note.trim()}
                        onClick={() => decline.mutate({ id: r.id, note, school, paid })}
                        className="rounded-lg bg-red-500 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-400 disabled:opacity-50"
                      >
                        {busy ? (paid ? 'Refunding…' : 'Declining…') : paid ? 'Decline & refund' : 'Decline request'}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {approving && (
        <ApproveDialog
          request={approving}
          onClose={() => setApproving(null)}
          onDone={(res) => {
            setApproving(null)
            const emailed = res.notice?.sent
            toast.success(
              `${res.school.name} is set up. ${res.admin.first_name ?? 'The requester'} is now its admin and signs in with the password they already have.` +
                (emailed ? ` The welcome email went out to ${res.notice.to}.` : ' The welcome email did not go out automatically — send it by hand below.'),
            )
            setMessage({
              school: res.school.name,
              sent: emailed,
              sentTo: res.notice?.to,
              ...approvalMessage({
                schoolName: res.school.name,
                campus: res.school.campus,
                firstName: res.admin.first_name,
                email: res.admin.email,
                teacherSeats: res.subscription.limits?.teacher_seats,
                studentSeats: res.subscription.limits?.student_seats,
                trialEndsAt: res.subscription.trial_ends_at,
                status: res.subscription.status,
                signInUrl: signInUrl(),
              }),
            })
            queryClient.invalidateQueries({ queryKey: PENDING_REQUESTS_KEY })
            queryClient.invalidateQueries({ queryKey: ['sa-requests-approved'] })
            queryClient.invalidateQueries({ queryKey: ['sa-subscribers'] })
          }}
        />
      )}

      {message && (
        <MessageDialog
          title={`Approval notice — ${message.school}`}
          subtitle={
            message.sent
              ? `Emailed to ${message.sentTo} automatically. Copy it below only if you need to send it again.`
              : 'The automatic email did not go out — copy this into an email to the school yourself.'
          }
          message={message}
          copiedHint="Copied. Paste it into an email to the school."
          onClose={() => setMessage(null)}
        />
      )}

      {approved?.length > 0 && (
        <div className="mt-10">
          <div className="flex items-end justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-zinc-200">Recently Approved</h2>
              <p className="mt-0.5 text-xs text-zinc-500">
                The welcome email goes out on approval. Resend it to confirm it landed, or open
                it to copy by hand.
              </p>
            </div>
          </div>
          <ul className="mt-3 divide-y divide-zinc-800 rounded-xl border border-zinc-800 bg-zinc-900/40">
            {approved.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0 text-sm">
                  <span className="font-semibold text-zinc-200">{r.school_name}</span>
                  <span className="text-zinc-500"> · {r.email} · {when(r.decided_at)}</span>
                  {r.notice_sent_at ? (
                    <span className="ml-2 text-xs text-emerald-400">emailed</span>
                  ) : (
                    <span className="ml-2 text-xs text-amber-400">not sent — copy it</span>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    disabled={resend.isPending && resend.variables?.id === r.id}
                    onClick={() => resend.mutate(r)}
                    className="rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-zinc-950 hover:bg-amber-300 disabled:opacity-50"
                  >
                    {resend.isPending && resend.variables?.id === r.id ? 'Sending…' : 'Resend welcome email'}
                  </button>
                  <button
                    type="button"
                    disabled={reopen.isPending && reopen.variables?.id === r.id}
                    onClick={() => reopen.mutate(r)}
                    className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:border-zinc-500 disabled:opacity-50"
                  >
                    Approval Message
                  </button>
                  {r.purge_state === 'incomplete' && <PurgeIncompleteBadge />}
                  <button
                    type="button"
                    disabled={purge.isPending}
                    onClick={() => setPurging({ id: r.id, name: r.school_name, email: r.email })}
                    className="rounded-lg border border-zinc-800 px-3 py-1.5 text-xs font-semibold text-zinc-500 hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-50 transition-colors"
                  >
                    {r.purge_state === 'incomplete' ? 'Retry purge…' : 'Purge…'}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {purging && (
        <PurgeConfirmDialog
          title="Purge School Request & Account"
          name={purging.name}
          email={purging.email}
          detail="This will permanently delete the subscription request, the admin's login, and the school with everything it owns."
          guard={SCHOOL_PURGE_GUARD}
          isPending={purge.isPending}
          onClose={() => setPurging(null)}
          onConfirm={() => purge.mutate(purging.id)}
        />
      )}
    </div>
  )
}

/**
 * Review-and-confirm before the school is created.
 *
 * Everything starts as what the school asked for; the superadmin can correct
 * a name or negotiate the seats here, and what they confirm is what the
 * server writes. There is no password field on purpose: the requester's own
 * account becomes the admin, and they keep the password they chose.
 */
function ApproveDialog({ request, onClose, onDone }) {
  const [form, setForm] = useState({
    name: request.school_name ?? '',
    campus: request.campus ?? '',
    // The school year the institution chose when it registered (step 3);
    // blank on a request filed before that existed.
    school_year_current: request.school_year ?? '',
    teacher_seats: String(request.teacher_seats ?? ''),
    student_seats: String(request.student_seats ?? ''),
    // T-255: the abbreviation from registration becomes the login prefix.
    // A prefix another school holds is refused by the server (409), and this
    // is where the superadmin picks a free one instead of the admin finding
    // the box empty after sign-in.
    login_prefix: String(request.school_abbr ?? '').toLowerCase(),
  })
  const [error, setError] = useState(null)
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))
  const requester = `${request.first_name ?? ''} ${request.last_name ?? ''}`.trim() || request.email
  // T-82: this school already paid for the seats on the request -- changing
  // them here would approve a seat count the payment does not match
  // (checkout charged the request's own numbers, not whatever this dialog
  // is later edited to). Seats stay locked to what was actually paid for;
  // name/campus/school year, none of which the price depends on, still edit.
  const paid = request.school_payment_status === 'paid'

  const approve = useMutation({
    mutationFn: () =>
      approveRequest(request.id, {
        name: form.name.trim(),
        campus: form.campus.trim(),
        school_year_current: parseSchoolYear(form.school_year_current)
          ? schoolYearValue(parseSchoolYear(form.school_year_current).from)
          : null,
        teacher_seats: Number(form.teacher_seats),
        student_seats: Number(form.student_seats),
        ...(form.login_prefix.trim() && { login_prefix: form.login_prefix.trim().toLowerCase() }),
      }),
    onSuccess: onDone,
    onError: (err) => setError(err.message),
  })

  const submit = (e) => {
    e.preventDefault()
    setError(null)
    if (!form.name.trim()) return setError('The school needs a name.')
    // Optional, but a year given must be one school year (2026-2027), the same
    // rule the registration picker and the server apply.
    if (form.school_year_current.trim() && !parseSchoolYear(form.school_year_current)) {
      return setError('The school year must run from one year to the next, like 2026-2027.')
    }
    const t = Number(form.teacher_seats)
    const s = Number(form.student_seats)
    if (!Number.isInteger(t) || t < 1 || !Number.isInteger(s) || s < 1) {
      return setError('Seats must be whole numbers above zero.')
    }
    approve.mutate()
  }

  return (
    <Dialog
      title={`Approve ${request.school_name || 'this school'}`}
      subtitle={
        paid
          ? 'This school already paid at sign-up (T-82) -- approving confirms it and activates the paid year, makes the requester its admin, and emails them the welcome notice.'
          : 'Creates the school and its subscription, makes the requester its admin, and emails them the welcome notice. There is no free trial: the admin signs in to a pay page. Check the details; what you confirm is what gets written.'
      }
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-4">
        {error && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/5 px-3 py-2 text-xs text-red-300">
            {error}
          </div>
        )}

        <Field label="School name">
          <input value={form.name} onChange={set('name')} className={inputCls} />
        </Field>
        <Field label="Login prefix" hint="From the abbreviation they registered. Every login this school issues starts with it, and no two schools may share one.">
          <input value={form.login_prefix} onChange={set('login_prefix')} className={inputCls} placeholder="e.g. ucb" />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Campus" hint="Optional.">
            <input value={form.campus} onChange={set('campus')} className={inputCls} />
          </Field>
          <Field label="Current school year" hint={request.school_year ? 'Registered by the school.' : 'Optional. None on file.'}>
            <input value={form.school_year_current} onChange={set('school_year_current')} className={inputCls} placeholder="2026-2027" />
          </Field>
        </div>

        <div className="border-t border-zinc-800 pt-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Seats</p>
          <div className="mt-3 grid grid-cols-2 gap-4">
            <Field label="Teacher seats" hint={paid ? 'Locked -- already paid for at this count.' : undefined}>
              <input type="number" min="1" step="1" disabled={paid} value={form.teacher_seats} onChange={set('teacher_seats')} className={inputCls} />
            </Field>
            <Field label="Student seats" hint={paid ? 'Locked -- already paid for at this count.' : undefined}>
              <input type="number" min="1" step="1" disabled={paid} value={form.student_seats} onChange={set('student_seats')} className={inputCls} />
            </Field>
          </div>
          <p className="mt-2 text-[11px] text-zinc-500">
            They asked for {Number(request.teacher_seats ?? 0).toLocaleString('en-PH')} teachers × {Number(request.students_per_teacher ?? 0).toLocaleString('en-PH')} students each.
            {paid ? (
              <> The backend payment record is authoritative; approval does not create another charge.</>
            ) : (
              <> The backend validates these seats against the active price list.</>
            )}
          </p>
        </div>

        {!paid && (
          <div className="border-t border-zinc-800 pt-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Payment</p>
            <div className="mt-2 text-xs text-zinc-300">
              <RequestPricing teacherSeats={form.teacher_seats} studentSeats={form.student_seats} option={request.payment_option} />
            </div>
          </div>
        )}

        <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2.5 text-xs text-zinc-400">
          <span className="font-semibold text-zinc-200">{requester}</span> ({request.email}) becomes the school's admin.
          Their account is promoted in place — same email, same password, no temporary credential to send.
        </div>

        <div className="flex gap-3 pt-2">
          <button
            type="submit"
            disabled={approve.isPending}
            className="flex-1 rounded-lg bg-emerald-400 py-2.5 text-sm font-bold text-zinc-950 hover:bg-emerald-300 disabled:opacity-50"
          >
            {approve.isPending ? (paid ? 'Confirming the school…' : 'Creating the school…') : paid ? 'Approve and activate the school' : 'Approve and create the school'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-lg border border-zinc-800 py-2.5 text-sm font-semibold text-zinc-400"
          >
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  )
}
