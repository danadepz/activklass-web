import { describe, expect, it } from 'vitest'
import {
  SCHOOL_YEAR_WINDOW, currentSchoolYearStart, fromYearOptions, parseSchoolYear, pickSchoolYear,
  schoolYearError, schoolYearValue, toYearOptions,
} from './schoolYear'

describe('the school year in progress', () => {
  it('opens in June: before June it began the calendar year before', () => {
    expect(currentSchoolYearStart(new Date(2026, 11, 5))).toBe(2026) // December
    expect(currentSchoolYearStart(new Date(2026, 5, 1))).toBe(2026)  // June 1
    expect(currentSchoolYearStart(new Date(2027, 4, 31))).toBe(2026) // May 31
    expect(currentSchoolYearStart(new Date(2027, 0, 15))).toBe(2026) // January
    expect(currentSchoolYearStart(new Date(2027, 5, 1))).toBe(2027)
  })
})

describe('the dropdowns offer five years at a time, never a past one', () => {
  it('five first years from the window start, and the same five plus one as second years', () => {
    expect(SCHOOL_YEAR_WINDOW).toBe(5)
    expect(fromYearOptions(2026)).toEqual([2026, 2027, 2028, 2029, 2030])
    expect(toYearOptions(2026)).toEqual([2027, 2028, 2029, 2030, 2031])
  })

  it('every first year has its second year on offer', () => {
    const to = toYearOptions(2030)
    for (const from of fromYearOptions(2030)) expect(to).toContain(from + 1)
  })
})

describe('picking keeps the pair consecutive and slides the window', () => {
  it('picking the first year sets the second to the next year', () => {
    expect(pickSchoolYear(2026, { from: 2028 })).toEqual({ from: 2028, to: 2029, windowStart: 2026 })
  })

  it('picking the second year sets the first to the year before', () => {
    expect(pickSchoolYear(2026, { to: 2029 })).toEqual({ from: 2028, to: 2029, windowStart: 2026 })
    expect(pickSchoolYear(2026, { to: '2027' })).toEqual({ from: 2026, to: 2027, windowStart: 2026 })
  })

  it('never produces a span longer than one year, whichever dropdown moves', () => {
    for (const pick of [{ from: 2026 }, { from: 2030 }, { to: 2027 }, { to: 2031 }]) {
      const { from, to } = pickSchoolYear(2026, pick)
      expect(to - from).toBe(1)
    }
  })

  it('choosing the fifth year slides the window so it leads the next five', () => {
    const next = pickSchoolYear(2026, { from: 2030 })
    expect(next).toEqual({ from: 2030, to: 2031, windowStart: 2030 })
    expect(fromYearOptions(next.windowStart)).toEqual([2030, 2031, 2032, 2033, 2034])
    // the chosen year is still on offer, so the dropdown never shows a blank
    expect(fromYearOptions(next.windowStart)).toContain(next.from)
    expect(toYearOptions(next.windowStart)).toContain(next.to)
  })

  it('choosing the last second year slides it too, by the first year it implies', () => {
    expect(pickSchoolYear(2026, { to: 2031 })).toEqual({ from: 2030, to: 2031, windowStart: 2030 })
  })

  it('a year before the last one leaves the window where it is', () => {
    expect(pickSchoolYear(2026, { from: 2029 }).windowStart).toBe(2026)
  })

  it('the window only ever moves forward: no past year can appear', () => {
    let windowStart = 2026
    for (const from of [2030, 2030, 2034, 2031]) windowStart = pickSchoolYear(windowStart, { from }).windowStart
    expect(windowStart).toBeGreaterThanOrEqual(2026)
  })
})

describe('the stored value', () => {
  it('is "2026-2027", no spaces', () => {
    expect(schoolYearValue(2026)).toBe('2026-2027')
    expect(schoolYearValue('2030')).toBe('2030-2031')
  })

  it('parses a consecutive pair, tolerating the older spelling, and nothing else', () => {
    expect(parseSchoolYear('2026-2027')).toEqual({ from: 2026, to: 2027 })
    expect(parseSchoolYear('2026 - 2027')).toEqual({ from: 2026, to: 2027 })
    expect(parseSchoolYear('2026–2027')).toEqual({ from: 2026, to: 2027 })
    for (const bad of ['2026-2031', '2027-2026', '2026-2026', '26-27', '2026', '', null, undefined, 'SY 2026-2027']) {
      expect(parseSchoolYear(bad)).toBeNull()
    }
  })

  it('names what is wrong: nothing chosen, or not a single school year', () => {
    expect(schoolYearError('')).toBe('Choose the school year your school is registering for.')
    expect(schoolYearError('2026-2031')).toBe('A school year runs from one year to the next, like 2026-2027.')
    expect(schoolYearError('2026-2027')).toBe('')
  })
})
