import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/hooks/useTeacherClasses', () => ({
  useTeacherClasses: () => ({ data: [{ id: 'c1' }] }),
}))
vi.mock('@/hooks/useTeacherStudents', () => ({
  useTeacherStudents: () => ({
    data: { rows: [{
      classId: 'c1', studentId: 's1', firstName: 'Ada', lastName: 'Student',
      classLabel: 'Fictional class', grade: null, configured: true,
      riskScore: null, riskStatus: 'insufficient_data',
      riskTraining: { real_data: false },
    }, {
      classId: 'c1', studentId: 's2', firstName: 'Ben', lastName: 'Scored',
      classLabel: 'Fictional class', grade: 46, configured: true,
      riskScore: 0.75, riskStatus: 'scored',
      riskTraining: { real_data: false },
    }] },
    isLoading: false,
    isError: false,
  }),
}))
vi.mock('@/hooks/useMySubscription', () => ({
  useMySubscription: () => ({ isSolo: false }),
}))
vi.mock('./StudentAccounts', () => ({ default: () => null }))

import StudentsPage, { RiskBadge } from './students.jsx'

describe('student directory risk badge', () => {
  it('labels insufficient evidence without exposing a numeric risk score', () => {
    const html = renderToStaticMarkup(
      <RiskBadge score={0.75} status="insufficient_data" training={{ real_data: false }} />,
    )

    expect(html).toContain('Insufficient data')
    expect(html).not.toContain('75')
    expect(html).not.toContain('%')
  })

  it('keeps a supported risk score for students with sufficient evidence', () => {
    const html = renderToStaticMarkup(
      <RiskBadge score={0.73} status="scored" training={{ real_data: false }} />,
    )

    expect(html).toContain('Moderate risk') // 65-79%: the Performance tab's levels (owner, 2026-12-08)
    expect(html).toContain('not a validated chance of failing')
    expect(html).not.toMatch(/sample data|uncalibrated/)
    expect(html).toContain('score 73.00%') // owner decision 2026-11-22: two decimals
    // The footnote it pointed to was removed; RISK_CAVEAT now explains the score.
    expect(html).not.toContain('†')
  })

  it('never shows a number for insufficient evidence, whatever score arrives', () => {
    for (const score of [0, 0.2, 0.4, 0.99, null]) {
      const html = renderToStaticMarkup(<RiskBadge score={score} status="insufficient_data" />)
      expect(html).toContain('Insufficient data')
      expect(html.replace(/<[^>]*>/g, '')).not.toMatch(/\d/) // visible text only
    }
  })

  it('uses the Performance tab levels, read from the unrounded score (owner, 2026-12-08)', () => {
    const shown = (score) => renderToStaticMarkup(<RiskBadge score={score} status="scored" />).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
    expect(shown(0.4999)).toMatch(/Not flagged.*score 49\.99%/)
    expect(shown(0.5)).toMatch(/Low risk.*score 50\.00%/)
    expect(shown(0.6499)).toMatch(/Low risk.*score 64\.99%/)
    expect(shown(0.65)).toMatch(/Moderate risk.*score 65\.00%/)
    expect(shown(0.7999)).toMatch(/Moderate risk.*score 79\.99%/)
    expect(shown(0.8)).toMatch(/High risk.*score 80\.00%/)
  })

  it('gives a student the same level the Performance tab gives them', async () => {
    const { riskTier } = await import('@/lib/riskPanel')
    const names = { low: 'Low risk', medium: 'Moderate risk', high: 'High risk' }
    for (const score of [0.2, 0.49, 0.5, 0.55, 0.64, 0.65, 0.72, 0.79, 0.8, 0.95]) {
      const tier = riskTier({ status: 'scored', score })
      const html = renderToStaticMarkup(<RiskBadge score={score} status="scored" />)
      expect(html).toContain(tier ? names[tier] : 'Not flagged')
    }
  })

  it('shows the plain caution beside the roster risk labels', () => {
    const html = renderToStaticMarkup(<MemoryRouter><StudentsPage /></MemoryRouter>)
    expect(html).toContain('Insufficient data')
    expect(html).toContain('score 75.00%')
    expect(html).not.toContain('†')
    expect(html).toContain('Risk is an early guide only. Use it as a reminder')
    expect(html.indexOf('Risk is an early guide only.')).toBeLessThan(html.indexOf('>Roster</h3>'))
  })
})
