/**
 * Save or discard a quiz the teacher has just created (owner request
 * 2026-12-07).
 *
 * Generating or creating a quiz writes it straight to Firestore, so before
 * this every abandoned attempt sat in the Drafts tab. A quiz that was just
 * created now carries a `newQuiz` marker in the editor's history state until
 * the teacher keeps it (Save, Publish, or "Save as Draft" in the popup);
 * leaving before that asks Save as Draft / Discard / Keep Editing.
 *
 * These pin the pure decisions the editor's listeners delegate to. No DOM
 * library exists in this repo, so the click itself is a plain object.
 */
import { describe, expect, it } from 'vitest'
import {
  deferredBank,
  isUnconfirmedNewQuiz,
  leaveGuardMode,
  leaveTarget,
  newQuizState,
  withoutNewQuiz,
} from './quizLeaveGuard'

function click(href, overrides = {}) {
  const anchor = href == null
    ? null
    : {
        target: overrides.anchorTarget ?? '',
        hasAttribute: (name) => name === 'download' && !!overrides.download,
        getAttribute: (name) => (name === 'href' ? href : null),
      }
  return {
    defaultPrevented: false,
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...overrides,
    target: { closest: () => anchor },
  }
}

describe('the new-quiz marker', () => {
  it('marks a quiz that was just created, with or without a deferred bank save', () => {
    expect(isUnconfirmedNewQuiz(newQuizState())).toBe(true)
    const bank = { topicId: 't1', topicLabel: 'Fractions', syllabusId: 's1' }
    expect(isUnconfirmedNewQuiz(newQuizState(bank))).toBe(true)
    expect(deferredBank(newQuizState(bank))).toEqual(bank)
    expect(deferredBank(newQuizState())).toBeNull()
  })

  it('is absent when a saved quiz is opened from the list', () => {
    expect(isUnconfirmedNewQuiz(null)).toBe(false)
    expect(isUnconfirmedNewQuiz(undefined)).toBe(false)
    expect(isUnconfirmedNewQuiz({ remediationReturn: { classId: 'c', planId: 'p' } })).toBe(false)
    expect(deferredBank(null)).toBeNull()
  })

  it('clears the marker and keeps everything else in the state', () => {
    const remediationReturn = { classId: 'c1', planId: 'p1' }
    expect(withoutNewQuiz({ ...newQuizState(), remediationReturn })).toEqual({ remediationReturn })
    expect(withoutNewQuiz(newQuizState())).toBeNull()
    expect(withoutNewQuiz(null)).toBeNull()
  })
})

describe('which popup leaving asks for', () => {
  it('asks Save as Draft or Discard for a quiz that was never kept', () => {
    expect(leaveGuardMode({ dirty: false, unconfirmed: true })).toBe('save-or-discard')
    expect(leaveGuardMode({ dirty: true, unconfirmed: true })).toBe('save-or-discard')
  })

  it('keeps the old discard-changes warning for a saved quiz with edits', () => {
    expect(leaveGuardMode({ dirty: true, unconfirmed: false })).toBe('discard-changes')
  })

  it('asks nothing for a saved quiz with no edits', () => {
    expect(leaveGuardMode({ dirty: false, unconfirmed: false })).toBeNull()
  })
})

describe('which clicks count as leaving', () => {
  const here = '/teacher/quizzes/q1'

  it('catches Back to Quizzes and any other in-app link', () => {
    expect(leaveTarget(click('/teacher/quizzes'), here)).toBe('/teacher/quizzes')
    expect(leaveTarget(click('/teacher/classes'), here)).toBe('/teacher/classes')
  })

  it('lets through clicks that are not leaving the quiz in this tab', () => {
    expect(leaveTarget(click(null), here)).toBeNull()
    expect(leaveTarget(click(here), here)).toBeNull()
    expect(leaveTarget(click('https://example.com'), here)).toBeNull()
    expect(leaveTarget(click('//other.host/x'), here)).toBeNull()
    expect(leaveTarget(click('/teacher/quizzes', { anchorTarget: '_blank' }), here)).toBeNull()
    expect(leaveTarget(click('/file.pdf', { download: true }), here)).toBeNull()
    expect(leaveTarget(click('/teacher/quizzes', { ctrlKey: true }), here)).toBeNull()
    expect(leaveTarget(click('/teacher/quizzes', { metaKey: true }), here)).toBeNull()
    expect(leaveTarget(click('/teacher/quizzes', { button: 1 }), here)).toBeNull()
    expect(leaveTarget(click('/teacher/quizzes', { defaultPrevented: true }), here)).toBeNull()
  })
})
