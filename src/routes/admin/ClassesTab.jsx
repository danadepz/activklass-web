import { Fragment, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '@/context/useAuth'
import { db } from '@/lib/firebase'
import { fetchUsersByIds } from '@/lib/roster'
import { fetchAttendanceAudit } from '@/lib/attendanceAudit'
import { useAdminOverview } from '@/hooks/useAdminOverview'
import { downloadCsv, stampedName } from '@/lib/csv'
import { buildClassReportHtml, printReport, reportDate } from '@/lib/classReport'
import { navy, ink, muted, faint, green, red, blueText, orangeDeep, line, serif, mono, cream } from '@/theme'
import { Layers, BookOpen, Users, BarChart, School } from '@/components/icons'
import { card, field, btnGhost, th } from './ui'
import { MetricCard } from '@/components/ui/Card'
import Notice from './Notice'
import CardHead from './CardHead'
import { MARK_TONE, actionTone, filterOptions, filterRows, historyRows, pageOf } from './attendanceHistory'

function pct(value) {
  return value == null ? '—' : `${value}%`
}

/* C5 (2026-11-22): a school admin READS a class's attendance change history --
   who changed which marks, when and why. Nothing here writes: the rules give
   an admin no attendance or audit write at all. Loaded only when opened. */
export function AttendanceAuditPanel({ classId }) {
  const [open, setOpen] = useState(false)
  const { data, isLoading, isError } = useQuery({
    queryKey: ['admin-attendance-audit', classId],
    enabled: open,
    queryFn: async () => {
      const events = await fetchAttendanceAudit(db, classId)
      const ids = [...new Set(events.flatMap((e) => [...(e.student_ids ?? []), e.actor_uid]).filter(Boolean))]
      const users = ids.length ? await fetchUsersByIds(ids).catch(() => []) : []
      return { events, names: Object.fromEntries(users.map((u) => [u.id, `${u.last_name}, ${u.first_name}`])) }
    },
  })
  return (
    <details style={{ marginTop: 12, fontSize: 12.5, color: muted }} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary style={{ cursor: 'pointer' }}>
        Attendance change history (view only){data ? ` (${data.events.length})` : ''}
      </summary>
      {isLoading && <p style={{ margin: '6px 0 0' }}>Loading…</p>}
      {isError && <p style={{ margin: '6px 0 0', color: red }}>The history could not be loaded. Try again in a moment.</p>}
      {data && data.events.length === 0 && (
        <p style={{ margin: '6px 0 0' }}>No audited attendance changes yet. Marks saved before change history was kept have no entries.</p>
      )}
      {data && data.events.length > 0 && <AttendanceHistoryTable events={data.events} names={data.names} />}
    </details>
  )
}

const historyCell = { padding: '9px 12px', textAlign: 'left' }
const filterLabel = {
  display: 'grid', gap: 4, fontSize: 11, fontWeight: 700, letterSpacing: '0.05em',
  textTransform: 'uppercase', color: muted,
}
const pagerBtn = (disabled) => ({ ...btnGhost, opacity: disabled ? 0.45 : 1, cursor: disabled ? 'default' : 'pointer' })

/* A filter that is narrowing the table wears the navy outline and wash, so
   the admin can see at a glance which of the three is doing it. */
function FilterSelect({ label, value, onChange, all, options }) {
  const active = Boolean(value)
  return (
    <label style={filterLabel}>
      {label}
      <select value={value} onChange={onChange}
              style={{
                ...field, width: 'auto', minWidth: 170, padding: '7px 10px', fontSize: 13, cursor: 'pointer',
                ...(active ? { border: `1.5px solid ${navy}`, background: 'rgba(14,42,92,0.05)', color: navy, fontWeight: 600 } : {}),
              }}>
        <option value="">{all}</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  )
}

/* A mark in the colours it has on the register; "Not marked" stays plain. */
function MarkPill({ status, label }) {
  const tone = MARK_TONE[status]
  if (!tone) return <span style={{ color: muted }}>{label}</span>
  return (
    <span style={{
      display: 'inline-block', padding: '1px 8px', borderRadius: 999, fontSize: 12, fontWeight: 700,
      lineHeight: 1.5, color: tone.fg, background: tone.bg, border: `1px solid ${tone.border}`,
    }}>
      {label}
    </span>
  )
}

/* One change's students: a single student by name, or "N students" with
   their names under it when several got the same change. */
function ChangeGroup({ group, first }) {
  const many = group.students.length > 1
  return (
    <div style={{ marginTop: first ? 0 : 8 }}>
      {many ? `${group.students.length} students: ` : `${group.students[0].name}: `}
      <MarkPill status={group.fromStatus} label={group.from} />
      <span aria-hidden="true" style={{ color: faint, margin: '0 5px' }}>→</span>
      <MarkPill status={group.toStatus} label={group.to} />
      {many && (
        <div style={{ fontSize: 12, color: muted, marginTop: 2, lineHeight: 1.5 }}>
          {group.students.map((s) => s.name).join(' · ')}
        </div>
      )}
    </div>
  )
}

/* The history as a table (2026-12-04): one row per change, newest first,
   filterable by class day, action and student, PAGE_SIZE rows a page with
   Previous / Next. The shaping lives in ./attendanceHistory.js. */
export function AttendanceHistoryTable({ events, names }) {
  const rows = useMemo(
    () => historyRows(events, (id) => names[id] ?? 'a former student', (id) => names[id] ?? 'the class teacher'),
    [events, names],
  )
  const options = useMemo(() => filterOptions(rows), [rows])
  const [filters, setFilters] = useState({ day: '', kind: '', student: '' })
  const [page, setPage] = useState(0)
  const shown = useMemo(() => filterRows(rows, filters), [rows, filters])
  const view = pageOf(shown, page)
  const filtered = Boolean(filters.day || filters.kind || filters.student)

  // A new filter always starts from its first page.
  const setFilter = (key) => (e) => {
    const value = e.target.value
    setFilters((f) => ({ ...f, [key]: value }))
    setPage(0)
  }
  function clearFilters() {
    setFilters({ day: '', kind: '', student: '' })
    setPage(0)
  }

  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12, marginBottom: 10 }}>
        <FilterSelect label="Class day" value={filters.day} onChange={setFilter('day')} all="All days" options={options.days} />
        <FilterSelect label="Action" value={filters.kind} onChange={setFilter('kind')} all="All actions" options={options.actions} />
        <FilterSelect label="Student" value={filters.student} onChange={setFilter('student')} all="All students" options={options.students} />
        {filtered && <button type="button" style={btnGhost} onClick={clearFilters}>Clear Filters</button>}
      </div>

      <div style={{ border: `1px solid ${line}`, borderRadius: 12, overflowX: 'auto', background: '#FFFFFF' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 900, fontSize: 13, color: ink }}>
          <thead>
            {/* The header row in the brand navy of the console's own top bar.
                Cells end on fractional pixels, so two navy cells meet on an
                anti-aliased edge that renders as a light seam; the 1px shadow
                to the right of each cell paints over it. */}
            <tr>
              {['Class Day', 'Changed On', 'Action', 'Students', 'Reason', 'By'].map((h) => (
                <th key={h} style={{ ...th, color: cream, background: navy, boxShadow: `1px 0 0 ${navy}`, padding: '10px 12px' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {view.pageRows.map((r, i) => (
              <tr key={r.id} style={{
                borderTop: `1px solid ${line}`, verticalAlign: 'top',
                background: i % 2 ? 'rgba(14,42,92,0.025)' : '#FFFFFF',
              }}>
                <td style={{ ...historyCell, whiteSpace: 'nowrap', fontWeight: 700, color: navy }}>{r.dayLabel}</td>
                <td style={{ ...historyCell, whiteSpace: 'nowrap', color: muted }}>{r.changedAt || '—'}</td>
                <td style={{ ...historyCell, whiteSpace: 'nowrap' }}>
                  <span style={{
                    display: 'inline-block', padding: '2px 9px', borderRadius: 999, fontSize: 12, fontWeight: 700,
                    lineHeight: 1.5, color: actionTone(r.kind).fg, background: actionTone(r.kind).bg,
                  }}>
                    {r.action}
                  </span>
                  {r.related && <div style={{ fontSize: 12, color: muted, marginTop: 3 }}>{r.related}</div>}
                </td>
                <td style={{ ...historyCell, minWidth: 260 }}>
                  {r.groups.length
                    ? r.groups.map((g, i) => <ChangeGroup key={`${g.from}→${g.to}`} group={g} first={i === 0} />)
                    : <span style={{ color: faint }}>—</span>}
                </td>
                <td style={{ ...historyCell, maxWidth: 260, overflowWrap: 'anywhere' }}>
                  {r.reason || <span style={{ color: faint }}>—</span>}
                </td>
                <td style={{ ...historyCell, whiteSpace: 'nowrap' }}>{r.by}</td>
              </tr>
            ))}
            {view.total === 0 && (
              <tr>
                <td colSpan={6} style={{ padding: 18, textAlign: 'center', color: faint }}>
                  No changes match these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 10 }}>
        <span>
          {view.total
            ? `Showing ${view.first}–${view.last} of ${view.total} change${view.total === 1 ? '' : 's'}`
            : 'Showing 0 changes'}
          {filtered ? ` (filtered from ${rows.length})` : ''}
        </span>
        {view.pageCount > 1 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button type="button" style={pagerBtn(view.page === 0)} disabled={view.page === 0}
                    onClick={() => setPage(view.page - 1)}>
              Previous
            </button>
            <span style={{ color: ink }}>Page {view.page + 1} of {view.pageCount}</span>
            <button type="button" style={pagerBtn(view.page >= view.pageCount - 1)} disabled={view.page >= view.pageCount - 1}
                    onClick={() => setPage(view.page + 1)}>
              Next
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

/** Class Oversight: View All Classes, View Class Records, School-Wide Statistics. */
export default function ClassesTab() {
  const { profile, school } = useAuth()
  const { data, isLoading, isError, error } = useAdminOverview(profile.school_id)
  const [search, setSearch] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [openId, setOpenId] = useState(null)

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (data?.rows ?? []).filter((r) => {
      if (!showArchived && r.archived) return false
      if (!q) return true
      return `${r.section} ${r.subject} ${r.teacherName}`.toLowerCase().includes(q)
    })
  }, [data, search, showArchived])

  // The export follows the search box and the archived toggle — it is the table, not the
  // school. The search term goes into the filename so the file says what it holds.
  const slug = search.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

  function exportCsv() {
    downloadCsv(stampedName(slug ? `class-oversight-${slug}` : 'class-oversight'), [
      ['Class', 'Subject', 'Teacher', 'Students', 'Quizzes', 'Attempts', 'Graded', 'Average %', 'Archived'],
      ...rows.map((r) => [
        r.section, r.subject, r.teacherName, r.studentCount, r.quizCount,
        r.attemptCount, r.gradedCount, r.averagePct ?? '', r.archived ? 'yes' : 'no',
      ]),
    ])
  }

  // The report is the page for presenting; the CSV above is the data. Its table follows the
  // same search and archive filter as the export, and says so when that narrows it.
  function generateReport() {
    const narrowed = search.trim() ? `Showing ${rows.length === 1 ? '1 class' : `${rows.length} classes`} matching "${search.trim()}".` : null
    printReport(buildClassReportHtml({
      schoolName: school?.name ?? profile.teaching_school_name ?? 'Your school',
      date: reportDate(), stats: data.stats, rows, note: narrowed,
    }))
  }

  if (isLoading) return <p style={{ color: faint }}>Loading school data…</p>
  if (isError) return <Notice>{error?.message ?? 'Could not load school data.'}</Notice>

  const s = data.stats

  return (
    <div style={{ display: 'grid', gap: 22 }}>
      {/* School-wide statistics */}
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))' }}>
        {/* One hue per tile — decorative variety, not status coding. */}
        {[
          { label: 'Classes', value: s.activeClasses, sub: s.classes !== s.activeClasses ? `${s.classes} incl. archived` : null, tint: 'rgba(14,42,92,0.08)', Icon: Layers, iconColor: navy },
          { label: 'Teachers', value: s.teachers, tint: 'rgba(63,169,245,0.15)', Icon: BookOpen, iconColor: blueText },
          { label: 'Students', value: s.students, tint: 'rgba(31,138,91,0.12)', Icon: Users, iconColor: green },
          { label: 'School Average', value: pct(s.schoolAverage), color: orangeDeep, tint: 'rgba(230,126,34,0.13)', Icon: BarChart, iconColor: orangeDeep },
        ].map((k) => (
          <MetricCard key={k.label} label={k.label} value={k.value} sub={k.sub} valueColor={k.color} tint={k.tint} Icon={k.Icon} iconColor={k.iconColor} />
        ))}
      </div>

      {s.attempts === 0 && (
        <Notice tone="ok">
          No quiz attempts recorded yet, so the school average has nothing to compute from. It fills
          in once students start submitting.
        </Notice>
      )}

      <section style={{ ...card, overflow: 'hidden' }}>
        <div style={{ padding: '18px 20px', borderBottom: `1px solid ${line}` }}>
          <CardHead
            icon={<School className="w-5 h-5" style={{ color: navy }} />}
            tint="rgba(14,42,92,0.07)"
            title="All Classes"
            count={rows.length}
            action={
              <div className="flex flex-wrap items-center gap-3">
                <input placeholder="Search class, subject or teacher" value={search}
                       onChange={(e) => setSearch(e.target.value)}
                       style={{ ...field, width: 250, padding: '8px 12px', fontSize: 13 }} />
                <label style={{ fontSize: 13, color: muted, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
                  Show Archive
                </label>
                <button style={btnGhost} onClick={exportCsv} disabled={!rows.length}
                        title={rows.length ? `Download ${rows.length === 1 ? 'this class' : `these ${rows.length} classes`} as a CSV file`
                                           : 'Nothing to export — no classes match this filter'}>
                  {rows.length === 1 ? 'Export 1 class' : `Export ${rows.length} classes`}
                </button>
                <button style={btnGhost} onClick={generateReport} disabled={!rows.length}
                        title={rows.length ? 'Open a printable report (title, school, date, summary figures and the class table) to print or save as PDF'
                                           : 'Nothing to report — no classes match this filter'}>
                  Generate Report
                </button>
              </div>
            }
          />
        </div>

        {rows.length === 0 ? (
          <p style={{ padding: 28, textAlign: 'center', color: faint }}>No classes match that filter.</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 760 }}>
              <thead>
                <tr style={{ background: 'rgba(14,42,92,0.03)' }}>
                  {['Class', 'Teacher', 'Students', 'Quizzes', 'Attempts', 'Average', ''].map((h, i) => (
                    <th key={h || i} style={{ ...th, color: muted, textAlign: i >= 2 && i <= 5 ? 'right' : 'left' }}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <Fragment key={r.id}>
                    <tr style={{ borderTop: `1px solid ${line}` }}>
                      <td style={{ padding: '12px 14px' }}>
                        <div style={{ fontSize: 14, fontWeight: 700, color: ink }}>
                          {r.section}
                          {r.archived && (
                            <span style={{ ...mono, fontSize: 11, color: faint, marginLeft: 8 }}>archived</span>
                          )}
                        </div>
                        <div style={{ fontSize: 12.5, color: muted }}>{r.subject}</div>
                      </td>
                      <td style={{ padding: '12px 14px', fontSize: 13.5, color: ink }}>{r.teacherName}</td>
                      <td style={{ padding: '12px 14px', textAlign: 'right', fontSize: 13.5 }}>{r.studentCount}</td>
                      <td style={{ padding: '12px 14px', textAlign: 'right', fontSize: 13.5 }}>{r.quizCount}</td>
                      <td style={{ padding: '12px 14px', textAlign: 'right', fontSize: 13.5 }}>{r.attemptCount}</td>
                      <td style={{ padding: '12px 14px', textAlign: 'right', fontSize: 13.5,
                                   color: r.averagePct == null ? faint : r.averagePct < 75 ? red : green,
                                   fontWeight: 700 }}>
                        {pct(r.averagePct)}
                      </td>
                      <td style={{ padding: '12px 14px', textAlign: 'right' }}>
                        <button style={btnGhost} onClick={() => setOpenId(openId === r.id ? null : r.id)}>
                          {openId === r.id ? 'Hide' : 'Record'}
                        </button>
                      </td>
                    </tr>
                    {openId === r.id && (
                      <tr>
                        <td colSpan={7} style={{ padding: '0 14px 16px', background: 'rgba(14,42,92,0.02)' }}>
                          <div style={{ display: 'flex', gap: 26, flexWrap: 'wrap', paddingTop: 14, fontSize: 13 }}>
                            {[
                              ['Enrolled', r.studentCount],
                              ['Quizzes assigned', r.quizCount],
                              ['Attempts submitted', r.attemptCount],
                              ['Attempts graded', r.gradedCount],
                              ['Class average', pct(r.averagePct)],
                            ].map(([label, value]) => (
                              <div key={label}>
                                <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.05em',
                                              textTransform: 'uppercase', color: muted }}>
                                  {label}
                                </div>
                                <div style={{ ...serif, fontSize: 20, color: ink, marginTop: 3 }}>{value}</div>
                              </div>
                            ))}
                          </div>
                          {r.attemptCount > r.gradedCount && (
                            <p style={{ fontSize: 12.5, color: muted, marginTop: 12 }}>
                              {r.attemptCount - r.gradedCount} attempt(s) are awaiting manual grading, so the
                              average covers only the {r.gradedCount} already scored.
                            </p>
                          )}
                          <AttendanceAuditPanel classId={r.id} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
