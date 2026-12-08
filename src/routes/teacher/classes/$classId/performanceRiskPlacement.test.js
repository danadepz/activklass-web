/**
 * Where the at-risk panel sits on the Performance tab (2026-12-08, owner's
 * mock-up): straight under Grade Distribution and Component Averages, above
 * Top Performers and Below Very Satisfactory. Source-text pin, the house
 * pattern for layout order on a page that needs Firestore to render.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const src = readFileSync(fileURLToPath(new URL('./performance.jsx', import.meta.url)), 'utf8')

describe('Performance tab: the at-risk panel position', () => {
  it('comes after the two chart cards and before Top Performers', () => {
    const at = (s) => src.indexOf(s)
    expect(at('<PredictedRisk')).toBeGreaterThan(at('title="Grade Distribution"'))
    expect(at('<PredictedRisk')).toBeGreaterThan(at('title="Component Averages"'))
    expect(at('<PredictedRisk')).toBeLessThan(at('title="Top Performers"'))
    expect(at('<PredictedRisk')).toBeLessThan(at('Below Very Satisfactory'))
  })

  it('is placed once', () => {
    expect(src.split('<PredictedRisk').length).toBe(2)
  })
})
