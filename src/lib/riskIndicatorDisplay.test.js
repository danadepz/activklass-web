import { describe, expect, it } from 'vitest'
import { formatRiskIndicator } from './riskIndicatorDisplay'

describe('risk indicator presentation units', () => {
  it('formats fractional attendance and missing-work rates as percentages', () => {
    expect(formatRiskIndicator('attendance_rate', 0.93)).toBe('93.00%')
    expect(formatRiskIndicator('missing_work_rate', 0.19)).toBe('19.00%')
  })

  it('formats both model trends as signed percentage points', () => {
    expect(formatRiskIndicator('attendance_trend', -0.125)).toBe('-12.50 pp')
    expect(formatRiskIndicator('quiz_trend', 4.25)).toBe('+4.25 pp')
    expect(formatRiskIndicator('quiz_trend', 0)).toBe('+0.00 pp')
  })

  it('keeps unmeasured inputs unavailable rather than inventing zero', () => {
    expect(formatRiskIndicator('attendance_rate', null)).toBe('Not enough recorded data')
  })
})
