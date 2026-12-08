/**
 * Performance tab order (2026-12-08, the owner's layout guide): header, the
 * four summary cards, At-Risk Students, then Below Very Satisfactory beside
 * Top Performers, then the two charts at the bottom. The At-Risk card takes
 * the place of the old Below VS card. Source-text pin, the house pattern for
 * layout order on a page that needs Firestore to render.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const src = readFileSync(fileURLToPath(new URL('./performance.jsx', import.meta.url)), 'utf8')
const at = (s) => {
  const i = src.indexOf(s)
  if (i < 0) throw new Error(`not found: ${s}`)
  return i
}

describe('Performance tab: page order from the layout guide', () => {
  it('cards, At-Risk Students, Below VS beside Top Performers, then the charts', () => {
    const order = [
      'label="Class Average"',
      'label="Passing Rate"',
      '<AtRiskSummaryCard',
      'label={pointScale ? \'Best Grade\' : \'Highest\'}',
      '<PredictedRisk',
      'Below Very Satisfactory</h3>',
      'title="Top Performers"',
      'title="Grade Distribution"',
      'title="Component Averages"',
    ].map(at)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })

  it('the old Below VS summary card is gone; the section and its Scaffold button stay', () => {
    expect(src).not.toContain('label="Below VS"')
    expect(src).toContain('Scaffold →')
  })

  it('Below VS says it is marked work, not a forecast', () => {
    expect(src).toContain('grades already marked, not a forecast')
  })

  it('the card and the section get the same rows and period, and the section gets the Below VS ids', () => {
    const card = src.slice(at('<AtRiskSummaryCard'), src.indexOf('/>', at('<AtRiskSummaryCard')))
    const panel = src.slice(at('<PredictedRisk'), src.indexOf('/>', at('<PredictedRisk')))
    for (const prop of ['classId={classId}', 'periodId={period.id}', 'rows={riskRows}']) {
      expect(card).toContain(prop)
      expect(panel).toContain(prop)
    }
    expect(panel).toContain('belowVsIds=')
  })

  it('each section is placed once', () => {
    expect(src.split('<PredictedRisk').length).toBe(2)
    expect(src.split('<AtRiskSummaryCard').length).toBe(2)
  })
})
