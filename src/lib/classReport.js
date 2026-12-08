/**
 * The Class Oversight Report: a printable page of Class Overview, for an admin
 * to save as PDF or print (2026-12-09). The Export button stays the data file;
 * this is the one to present -- a title, the school, the date, the four summary
 * figures and the class table.
 *
 * No PDF library: the browser's own print dialog does "Save as PDF", so there
 * is nothing new to install. Everything typed by people (school, class and
 * teacher names) is escaped, since it is written into a page.
 */

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
))

const pct = (v) => (v == null ? '—' : `${v}%`)

/** "9 December 2026" -- written out, so the day and month cannot be swapped. */
export function reportDate(date = new Date()) {
  return date.toLocaleDateString('en-PH', { day: 'numeric', month: 'long', year: 'numeric' })
}

/**
 * @param {object} o
 * @param {string} o.schoolName
 * @param {string} o.date        already formatted (see reportDate)
 * @param {object} o.stats       the page's own school-wide figures
 * @param {object[]} o.rows      the classes shown in the table, as the page filters them
 * @param {string|null} o.note   what the table is limited to, when it is
 */
export function buildClassReportHtml({ schoolName, date, stats, rows, note }) {
  const figures = [
    ['Classes', stats.activeClasses],
    ['Teachers', stats.teachers],
    ['Students', stats.students],
    ['School Average', pct(stats.schoolAverage)],
  ]
  const body = rows.length
    ? rows.map((r) => `<tr><td>${esc(r.section)}</td><td>${esc(r.subject)}</td><td>${esc(r.teacherName)}</td>`
      + `<td class="n">${esc(r.studentCount)}</td><td class="n">${esc(r.quizCount)}</td><td class="n">${esc(pct(r.averagePct))}</td></tr>`).join('')
    : '<tr><td colspan="6">No classes to show.</td></tr>'

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Class Oversight Report</title><style>
@page { margin: 18mm; }
body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 12px; }
h1 { font-size: 22px; margin: 0 0 4px; }
.meta { color: #444; margin: 0 0 18px; }
.figures { display: flex; gap: 10px; margin: 0 0 18px; }
.figures div { flex: 1; border: 1px solid #999; padding: 10px 12px; }
.figures b { display: block; font-size: 20px; margin-top: 4px; }
table { width: 100%; border-collapse: collapse; }
th, td { border-bottom: 1px solid #bbb; padding: 6px 8px; text-align: left; }
th { border-bottom: 2px solid #111; font-size: 11px; text-transform: uppercase; }
.n { text-align: right; }
.note { color: #444; margin: 0 0 8px; }
tr { page-break-inside: avoid; }
</style></head><body>
<h1>Class Oversight Report</h1>
<p class="meta">${esc(schoolName)} · Generated ${esc(date)}</p>
<div class="figures">${figures.map(([l, v]) => `<div>${esc(l)}<b>${esc(v ?? '—')}</b></div>`).join('')}</div>
${note ? `<p class="note">${esc(note)}</p>` : ''}
<table><thead><tr><th>Class</th><th>Subject</th><th>Teacher</th><th class="n">Students</th><th class="n">Quizzes</th><th class="n">Average</th></tr></thead>
<tbody>${body}</tbody></table>
</body></html>`
}

/** Opens the print dialog for a report, through a hidden frame (no popup to be blocked). */
export function printReport(html) {
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  frame.onload = () => {
    frame.contentWindow.focus()
    frame.contentWindow.print()
    setTimeout(() => frame.remove(), 1000)
  }
  frame.srcdoc = html
  document.body.appendChild(frame)
}
