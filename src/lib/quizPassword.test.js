import { describe, expect, it } from 'vitest'
import {
  generateQuizPassword,
  quizPasswordError,
  summarizePasswordLog,
  settingsForm,
  settingsBody,
  settingsProblems,
  passwordReady,
  passwordStatus,
  DEFAULT_EXPIRY_MINUTES,
} from './quizPassword.js'

const NOW = new Date('2026-12-12T10:00:00Z').getTime()
const ago = (minutes) => new Date(NOW - minutes * 60000).toISOString()

describe('generateQuizPassword', () => {
  it('makes 8 characters from the endpoint alphabet, never 0, O, 1, l or I', () => {
    for (let i = 0; i < 50; i += 1) {
      const p = generateQuizPassword()
      expect(p).toMatch(/^[A-HJ-NP-Za-km-z2-9]{8}$/)
    }
  })
  it('maps each random number onto the alphabet', () => {
    expect(generateQuizPassword(() => [0, 1, 2, 3, 4, 5, 6, 7])).toBe('ABCDEFGH')
  })
})

describe('quizPasswordError', () => {
  it('accepts 4 to 64 characters, trimmed', () => {
    expect(quizPasswordError('abcd')).toBeNull()
    expect(quizPasswordError('  abcd  ')).toBeNull()
    expect(quizPasswordError('a'.repeat(64))).toBeNull()
  })
  it('names what is wrong', () => {
    expect(quizPasswordError('')).toBe('Type a password or generate one.')
    expect(quizPasswordError('abc')).toBe('A quiz password needs 4 to 64 characters.')
    expect(quizPasswordError('a'.repeat(65))).toBe('A quiz password needs 4 to 64 characters.')
  })
})

describe('summarizePasswordLog', () => {
  const log = [
    { student_id: 's1', class_id: 'A', ok: false, at: ago(30) },
    { student_id: 's1', class_id: 'A', ok: true, at: ago(29) },
    { student_id: 's2', class_id: 'B', ok: false, at: ago(5) },
    { student_id: 's2', class_id: 'B', ok: false, at: ago(4) },
    { student_id: 's2', class_id: 'B', ok: false, at: ago(3) },
    { student_id: 's2', class_id: 'B', ok: false, at: ago(2) },
    { student_id: 's2', class_id: 'B', ok: false, at: ago(1) },
    { student_id: 's3', class_id: 'A', ok: false, at: ago(40) },
  ]
  it('gives one row per student, newest first, with their latest result', () => {
    const { rows } = summarizePasswordLog(log, NOW)
    expect(rows.map((r) => r.student_id)).toEqual(['s2', 's1', 's3'])
    expect(rows[1]).toMatchObject({ gotIn: true, lastOk: true, wrongTries: 1, class_id: 'A' })
    expect(rows[2]).toMatchObject({ gotIn: false, lastOk: false, wrongTries: 1 })
  })
  it('flags a student with five wrong tries in the last 15 minutes as paused', () => {
    const { rows } = summarizePasswordLog(log, NOW)
    expect(rows[0]).toMatchObject({ student_id: 's2', paused: true, wrongTries: 5 })
    expect(rows[1].paused).toBe(false)
    // The same five tries an hour later no longer pause them.
    expect(summarizePasswordLog(log, NOW + 60 * 60000).rows[0].paused).toBe(false)
  })
  it('counts who got in and every wrong try', () => {
    expect(summarizePasswordLog(log, NOW)).toMatchObject({ gotIn: 1, wrongTries: 7 })
    expect(summarizePasswordLog([], NOW)).toEqual({ rows: [], gotIn: 0, wrongTries: 0 })
  })
})

describe('the settings form (per class, every attempt, auto-expire)', () => {
  const SAVED = {
    required: true, password: 'Mango42', every_attempt: false, per_class: false,
    class_passwords: { A: 'AlphaA1' }, expire_minutes: null, expires_at: null,
  }
  it('starts as a copy of what was saved, with 30 minutes offered for expiry', () => {
    expect(settingsForm(SAVED)).toEqual({
      password: 'Mango42', every_attempt: false, per_class: false, class_passwords: { A: 'AlphaA1' },
      expire: false, expire_minutes: DEFAULT_EXPIRY_MINUTES, restart_expiry: false,
    })
    expect(settingsForm({ ...SAVED, expire_minutes: 45 })).toMatchObject({ expire: true, expire_minutes: 45 })
  })
  it('an untouched form sends nothing', () => {
    expect(settingsBody(SAVED, settingsForm(SAVED), ['A', 'B'])).toBeNull()
  })
  it('sends only what changed, trimmed', () => {
    const form = { ...settingsForm(SAVED), password: ' Kiwi77 ', every_attempt: true, expire: true, expire_minutes: 60 }
    expect(settingsBody(SAVED, form, ['A'])).toEqual({ password: 'Kiwi77', every_attempt: true, expire_minutes: 60 })
  })
  it('sends a changed class password only for the quiz\'s own classes', () => {
    const form = { ...settingsForm(SAVED), per_class: true, class_passwords: { A: 'AlphaA1', B: 'BetaB22', Z: 'Stray99' } }
    expect(settingsBody(SAVED, form, ['A', 'B'])).toEqual({ per_class: true, class_passwords: { B: 'BetaB22' } })
  })
  it('turning expiry off sends null; Restart Clock is sent only with a time set', () => {
    const timed = { ...SAVED, expire_minutes: 30 }
    expect(settingsBody(timed, { ...settingsForm(timed), expire: false }, [])).toEqual({ expire_minutes: null })
    expect(settingsBody(timed, { ...settingsForm(timed), restart_expiry: true }, [])).toEqual({ restart_expiry: true })
    expect(settingsBody(SAVED, { ...settingsForm(SAVED), restart_expiry: true }, [])).toBeNull()
  })
  it('a blank password is never sent; it is named as a problem instead', () => {
    const form = { ...settingsForm(SAVED), password: '' }
    expect(settingsBody(SAVED, form, [])).toBeNull()
    expect(settingsProblems(form, { saved: SAVED })).toEqual({ password: 'Type a password or generate one.' })
  })
  it('per class: every class needs its own password when it is on', () => {
    const form = { ...settingsForm(SAVED), per_class: true, class_passwords: { A: 'AlphaA1', B: 'ab' } }
    expect(settingsProblems(form, { saved: SAVED, required: true, classIds: ['A', 'B', 'C'] })).toEqual({
      classes: { B: 'A quiz password needs 4 to 64 characters.', C: 'This class needs a password.' },
    })
    expect(settingsProblems({ ...form, class_passwords: { A: 'AlphaA1' } }, { classIds: ['A', 'C'] })).toBeNull()
    expect(settingsProblems(form, { classIds: [] })).toMatchObject({ noClasses: true })
  })
  it('ready to turn on: the password the mode uses is saved', () => {
    expect(passwordReady(SAVED, ['A'])).toBe(true)
    expect(passwordReady({ ...SAVED, per_class: true }, ['A'])).toBe(true)
    expect(passwordReady({ ...SAVED, per_class: true }, ['A', 'B'])).toBe(false)
    expect(passwordReady({ ...SAVED, password: null }, ['A'])).toBe(false)
  })
  it('status: Active, Expired once entry has closed, Off', () => {
    expect(passwordStatus(SAVED, NOW)).toBe('active')
    expect(passwordStatus({ ...SAVED, expires_at: new Date(NOW - 1000).toISOString() }, NOW)).toBe('expired')
    expect(passwordStatus({ ...SAVED, expires_at: new Date(NOW + 1000).toISOString() }, NOW)).toBe('active')
    expect(passwordStatus({ ...SAVED, required: false }, NOW)).toBe('off')
  })
})
