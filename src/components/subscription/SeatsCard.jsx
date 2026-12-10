import { useId, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchRegistrationPolicy, updateInitialSetup } from '@/lib/subscription'
import Button from '@/components/ui/Button'
import { ink, muted, line, navy, red } from '@/theme'

const seatInput = {
  width: '100%', padding: '10px 12px', fontSize: 15, fontWeight: 700, color: navy,
  border: '1.5px solid rgba(14,42,92,0.14)', borderRadius: 10, fontVariantNumeric: 'tabular-nums',
}

/**
 * The seats the school chose at registration, and a way to change them before
 * paying. Bounds come from the active registration policy, the same limits the
 * server checks (POST /initial-setup). Saving re-reads the quote below it.
 */
export default function SeatsCard({ schoolId, subscription, disabled }) {
  const queryClient = useQueryClient()
  const teacherId = useId()
  const perTeacherId = useId()
  const limits = subscription.limits || {}
  const teachers = limits.teacher_seats || 0
  const students = limits.student_seats || 0
  const perTeacher = teachers ? Math.round(students / teachers) : 0
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState({ teachers: String(teachers), perTeacher: String(perTeacher) })
  const [error, setError] = useState('')

  const policy = useQuery({
    queryKey: ['subscription-registration-policy'],
    queryFn: fetchRegistrationPolicy,
    staleTime: 5 * 60_000,
    retry: false,
    enabled: editing,
  })
  const bounds = policy.data?.registration_limits?.institution
  // A teacher count the Super Admin raised at approval (e.g. a college held to 20) is
  // this school's floor; the server refuses anything under it.
  const floor = subscription.minimum_teacher_seats || 0
  const tb = bounds?.teacher_seats && { ...bounds.teacher_seats, min: Math.max(bounds.teacher_seats.min, floor) }
  const sb = bounds?.students_per_teacher

  const save = useMutation({
    mutationFn: () => updateInitialSetup(schoolId, {
      teacherSeats: Number(form.teachers),
      studentsPerTeacher: Number(form.perTeacher),
    }),
    onSuccess: () => {
      setEditing(false)
      queryClient.invalidateQueries({ queryKey: ['subscription', schoolId] })
      queryClient.invalidateQueries({ queryKey: ['subscription-quote', schoolId] })
    },
    onError: (e) => setError(e.message || 'We could not save the seats. Try again.'),
  })

  function startEditing() {
    setForm({ teachers: String(teachers), perTeacher: String(perTeacher) })
    setError('')
    setEditing(true)
  }

  function submit(e) {
    e.preventDefault()
    setError('')
    if (Number(form.teachers) === teachers && Number(form.perTeacher) === perTeacher) {
      setEditing(false)
      return
    }
    save.mutate()
  }

  return (
    <section aria-label="Your seats" style={{ marginTop: 20, padding: '16px 18px', border: `1px solid ${line}`, borderRadius: 14, background: 'rgba(14,42,92,0.02)' }}>
      {!editing ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: muted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Your Seats</div>
            <div style={{ fontSize: 17, fontWeight: 700, color: navy, marginTop: 2 }}>
              {teachers.toLocaleString('en-PH')} teachers · {students.toLocaleString('en-PH')} students
            </div>
            <div style={{ fontSize: 12.5, color: muted, marginTop: 2 }}>
              {perTeacher.toLocaleString('en-PH')} students per teacher. Changing the seats changes the amount below.
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={startEditing} disabled={disabled}>Change Seats</Button>
        </div>
      ) : (
        <form onSubmit={submit}>
          <div style={{ fontSize: 12, fontWeight: 700, color: muted, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 10 }}>Change Your Seats</div>
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
            <label htmlFor={teacherId} style={{ fontSize: 13, fontWeight: 600, color: ink }}>
              Teachers
              <input
                id={teacherId} type="number" required
                min={tb?.min} max={tb?.max} step={tb?.step}
                value={form.teachers}
                onChange={(e) => setForm((f) => ({ ...f, teachers: e.target.value }))}
                style={{ ...seatInput, marginTop: 6 }}
              />
            </label>
            <label htmlFor={perTeacherId} style={{ fontSize: 13, fontWeight: 600, color: ink }}>
              Students Per Teacher
              <input
                id={perTeacherId} type="number" required
                min={sb?.min} max={sb?.max} step={sb?.step}
                value={form.perTeacher}
                onChange={(e) => setForm((f) => ({ ...f, perTeacher: e.target.value }))}
                style={{ ...seatInput, marginTop: 6 }}
              />
            </label>
          </div>
          {tb && sb ? (
            <p style={{ fontSize: 12, color: muted, margin: '8px 0 0', lineHeight: 1.5 }}>
              Teachers from {tb.min} to {tb.max}{tb.step > 1 ? `, in steps of ${tb.step}` : ''}
              {floor ? ' (your minimum was set when your school was approved)' : ''}. Students per
              teacher from {sb.min} to {sb.max}{sb.step > 1 ? `, in steps of ${sb.step}` : ''}. No second approval
              is needed; ActivKlass sees the new amount.
            </p>
          ) : null}
          {error ? <p role="alert" style={{ margin: '8px 0 0', fontSize: 13, color: red }}>{error}</p> : null}
          <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
            <Button type="submit" size="sm" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save Seats'}</Button>
            <Button type="button" size="sm" variant="quiet" onClick={() => setEditing(false)} disabled={save.isPending}>Cancel</Button>
          </div>
        </form>
      )}
    </section>
  )
}
