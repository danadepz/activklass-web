/**
 * The school admin's attendance change history as a table (2026-12-04).
 *
 * The events are the immutable `classes/{id}/attendance_audit` documents
 * lib/attendanceAudit.js writes; this file only shapes them for reading. It
 * used to be one sentence per event (describeAuditEvent), which put the class
 * day, the time of the change, every student touched, the reason and the
 * teacher on one monospace line -- a whole-class recording ran to three lines
 * of "Pangan, Wagas: none → absent; Balingit, Amihan: none → absent; …".
 *
 * Here each event becomes one row with separate columns, students who got the
 * same change are grouped under it, and the admin can filter by class day,
 * action and student, a page of PAGE_SIZE rows at a time. Pure functions, so
 * the shaping is tested without rendering.
 */
import { formatAcademicDate } from '@/lib/academicDate'
import { blueText, goldDeep, greenDeep, inkMuted, navy, red, violetDeep } from '@/theme'

/** Rows per page of the history table. */
export const PAGE_SIZE = 10

/* The colours the teacher's register (teacher/classes/$classId/attendance.jsx)
   and the student's class page (student/classes/$classId/index.jsx) already
   give each mark, so Absent reads red and Late gold on every screen. A test
   holds these to the student page's own values. */
export const MARK_TONE = {
  present: { fg: greenDeep, bg: 'rgba(31,138,91,0.10)', border: 'rgba(31,138,91,0.4)' },
  late: { fg: goldDeep, bg: 'rgba(245,197,24,0.18)', border: 'rgba(245,197,24,0.55)' },
  absent: { fg: red, bg: 'rgba(192,57,43,0.08)', border: 'rgba(192,57,43,0.38)' },
  excused: { fg: blueText, bg: 'rgba(63,169,245,0.12)', border: 'rgba(63,169,245,0.45)' },
}

/* Action tags. A first recording in the brand navy; a correction in violet,
   because changed marks are what an admin reviewing a class looks for; the
   session events (cancel, restore, either half of a move) in neutral slate.
   Violet and slate are kept off the four mark colours so an action is never
   mistaken for a mark. */
const ACTION_TONE = {
  record: { fg: navy, bg: 'rgba(14,42,92,0.07)' },
  correction: { fg: violetDeep, bg: 'rgba(124,92,224,0.12)' },
}
const SESSION_TONE = { fg: inkMuted, bg: 'rgba(58,74,107,0.08)' }

/** The tag colours for an action kind. */
export function actionTone(kind) {
  return ACTION_TONE[kind] ?? SESSION_TONE
}

/* Same words lib/attendanceAudit.js's describeAuditEvent uses (a test holds
   the two together), in the order the Action filter lists them. */
export const ACTION_LABEL = {
  record: 'Recorded',
  correction: 'Corrected',
  cancel: 'Cancelled',
  restore: 'Restored',
  reschedule_out: 'Moved away',
  reschedule_in: 'Make-up created',
}

/** 'absent' -> 'Absent'; no mark (none, missing) -> 'Not marked'. A bare '—'
 *  beside the arrow ("— → Absent") read as a typo in the first preview. */
export function markLabel(status) {
  if (!status || status === 'none') return 'Not marked'
  return status.charAt(0).toUpperCase() + status.slice(1)
}

/** A Firestore Timestamp (or Date) as MM-DD-YYYY h:mm AM/PM, local time; '' while pending. */
export function formatChangedAt(at) {
  const d = at?.toDate ? at.toDate() : at instanceof Date ? at : null
  if (!d || Number.isNaN(d.getTime())) return ''
  const two = (n) => String(n).padStart(2, '0')
  const hours = d.getHours() % 12 || 12
  return `${two(d.getMonth() + 1)}-${two(d.getDate())}-${d.getFullYear()} ${hours}:${two(d.getMinutes())} ${d.getHours() < 12 ? 'AM' : 'PM'}`
}

/** What a move points at: the make-up day for the day moved away, and back. */
function relatedText(event) {
  if (!event.related_date) return ''
  const day = formatAcademicDate(event.related_date)
  if (event.kind === 'reschedule_out') return `to ${day}`
  if (event.kind === 'reschedule_in') return `for ${day}`
  return day
}

/**
 * One row per event. `groups` holds the students who got the same change
 * (from -> to), in the order the changes first appear, names sorted.
 * `nameOf(id)` names a student or the actor.
 */
export function historyRows(events, nameOf, actorName) {
  return (events ?? []).map((event) => {
    const groups = []
    const byChange = new Map()
    for (const id of event.student_ids ?? []) {
      const fromStatus = event.before_records?.[id]?.status ?? ''
      const toStatus = event.after_records?.[id]?.status ?? ''
      const from = markLabel(fromStatus)
      const to = markLabel(toStatus)
      const key = `${from}→${to}`
      if (!byChange.has(key)) {
        // The raw statuses ride along so the table can colour each mark.
        const group = { from, to, fromStatus, toStatus, students: [] }
        byChange.set(key, group)
        groups.push(group)
      }
      byChange.get(key).students.push({ id, name: nameOf(id) })
    }
    for (const group of groups) group.students.sort((a, b) => a.name.localeCompare(b.name))
    return {
      id: event.id,
      day: event.date ?? '',
      dayLabel: formatAcademicDate(event.date),
      changedAt: formatChangedAt(event.at),
      kind: event.kind,
      action: ACTION_LABEL[event.kind] ?? event.kind ?? '',
      related: relatedText(event),
      groups,
      reason: String(event.reason ?? '').trim(),
      by: actorName(event.actor_uid),
    }
  })
}

/** What each filter can offer: only values that occur in this history. */
export function filterOptions(rows) {
  const days = [...new Set(rows.map((r) => r.day).filter(Boolean))].sort().reverse()
  const kinds = Object.keys(ACTION_LABEL).filter((k) => rows.some((r) => r.kind === k))
  const students = new Map()
  for (const row of rows) {
    for (const group of row.groups) {
      for (const s of group.students) students.set(s.id, s.name)
    }
  }
  return {
    days: days.map((d) => ({ value: d, label: formatAcademicDate(d) })),
    actions: kinds.map((k) => ({ value: k, label: ACTION_LABEL[k] })),
    students: [...students].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label)),
  }
}

/**
 * Rows matching every filter that is set ('' means any). Filtering by a
 * student also narrows each row's Students cell to that one student -- a
 * whole-class recording otherwise lists nine names to show the one asked for.
 */
export function filterRows(rows, { day = '', kind = '', student = '' } = {}) {
  return rows.flatMap((row) => {
    if (day && row.day !== day) return []
    if (kind && row.kind !== kind) return []
    if (!student) return [row]
    const groups = row.groups
      .map((g) => ({ ...g, students: g.students.filter((s) => s.id === student) }))
      .filter((g) => g.students.length)
    return groups.length ? [{ ...row, groups }] : []
  })
}

/**
 * One page of rows. `page` is 0-based and clamped, so a filter that leaves
 * fewer pages never strands the admin past the end. `first`/`last` are the
 * 1-based positions shown ("Showing 11–20 of 23"); both 0 when empty.
 */
export function pageOf(rows, page, size = PAGE_SIZE) {
  const pageCount = Math.max(1, Math.ceil(rows.length / size))
  const current = Math.min(Math.max(0, page), pageCount - 1)
  const start = current * size
  const pageRows = rows.slice(start, start + size)
  return {
    pageRows,
    page: current,
    pageCount,
    first: pageRows.length ? start + 1 : 0,
    last: start + pageRows.length,
    total: rows.length,
  }
}
