import { describe, expect, it } from 'vitest'
import { scaffoldRecipients } from './scaffoldInitiation'

describe('scaffold recipient scope', () => {
  it('keeps evidence-based recipients within the authorized roster', () => {
    expect(scaffoldRecipients({ mode: 'evidence', topicAffectedIds: ['a', 'b', 'outsider'], rosterIds: ['a', 'b'] })).toEqual(['a', 'b'])
  })
  it('pins a performance-dashboard scaffold to the selected eligible student', () => {
    expect(scaffoldRecipients({ mode: 'evidence', focusId: 'a', focusIsEligible: true, topicAffectedIds: ['b'], rosterIds: ['a', 'b'] })).toEqual(['a'])
  })
  it('starts teacher-selected support with no fabricated recipients or evidence', () => {
    expect(scaffoldRecipients({ mode: 'teacher', rosterIds: ['a', 'b'] })).toEqual([])
  })
  it('rejects stale or unauthorized focused student context', () => {
    expect(scaffoldRecipients({ mode: 'teacher', focusId: 'outsider', focusIsEligible: false, rosterIds: ['a'] })).toBeNull()
  })
})
