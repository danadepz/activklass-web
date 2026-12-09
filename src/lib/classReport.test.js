import { describe, expect, it } from 'vitest'
import { buildClassReportHtml, reportDate } from './classReport'

const stats = { activeClasses: 1, teachers: 11, students: 6, schoolAverage: 43.1 }
const row = { section: 'Grade 6 - Gold', subject: 'English', teacherName: 'Magbanua, Lakan', studentCount: 6, quizCount: 3, averagePct: 43.1 }
const build = (over = {}) => buildClassReportHtml({
  schoolName: 'San Roque National High School', date: '9 December 2026', stats, rows: [row], note: null, ...over,
})

describe('Class Oversight Report', () => {
  it('has the title, the school and the date', () => {
    const html = build()
    expect(html).toContain('<h1>Class Oversight Report</h1>')
    expect(html).toContain('San Roque National High School · Generated 9 December 2026')
  })

  it('shows the four summary figures from the page', () => {
    const html = build()
    for (const [label, value] of [['Classes', '1'], ['Teachers', '11'], ['Students', '6'], ['School Average', '43.1%']]) {
      expect(html).toContain(`<div>${label}<b>${value}</b></div>`)
    }
  })

  it('lists class, subject, teacher, students, quizzes and average', () => {
    const html = build()
    expect(html).toContain('<th>Class</th><th>Subject</th><th>Teacher</th><th class="n">Students</th><th class="n">Quizzes</th><th class="n">Average</th>')
    expect(html).toContain('<td>Grade 6 - Gold</td><td>English</td><td>Magbanua, Lakan</td><td class="n">6</td><td class="n">3</td><td class="n">43.1%</td>')
  })

  it('shows a dash for an average that is not there, and says when the table is limited', () => {
    const html = build({ rows: [{ ...row, averagePct: null }], note: 'Showing 1 class matching "gold".', stats: { ...stats, schoolAverage: null } })
    expect(html).toContain('<td class="n">—</td>')
    expect(html).toContain('<div>School Average<b>—</b></div>')
    expect(html).toContain('Showing 1 class matching &quot;gold&quot;.')
  })

  it('escapes names typed by people', () => {
    const html = build({ schoolName: '<script>x</script>', rows: [{ ...row, section: '5 & <b>6</b>' }] })
    expect(html).not.toContain('<script>x')
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;')
    expect(html).toContain('5 &amp; &lt;b&gt;6&lt;/b&gt;')
  })

  it('says so when there are no classes', () => {
    expect(build({ rows: [] })).toContain('No classes to show.')
  })

  it('writes the date out in words', () => {
    expect(reportDate(new Date(2026, 11, 9))).toMatch(/9 December 2026|December 9, 2026/)
  })
})
