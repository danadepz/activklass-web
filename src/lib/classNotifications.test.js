/**
 * Scores posted, a task published, an announcement made: each notice now goes
 * through Flask, because firestore.rules refuses every client create on
 * `notifications` (FINDING-12) and the browser writes these used to make were
 * refused and swallowed -- no student got one. Pinned here: the requests the
 * helpers make, that they never throw, and that nothing in the app still
 * writes a notification from the browser.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'

const mockApi = vi.fn(async () => ({ ok: true }))
vi.mock('./api', () => ({ api: (...a) => mockApi(...a) }))

import { notifyAnnouncement, notifyQuizPublished, notifyScoresPosted, notifyTaskPublished } from './classNotifications'

describe('the requests', () => {
  it('scores posted: the changed students and the period, for the server to word', async () => {
    await notifyScoresPosted('c1', ['s1', 's2'], 'q2')
    expect(mockApi).toHaveBeenCalledWith('/api/notify/scores/c1', { method: 'POST', body: { student_ids: ['s1', 's2'], period_id: 'q2' } })
  })

  it('scores posted with nobody changed asks for nothing', async () => {
    mockApi.mockClear()
    await notifyScoresPosted('c1', [], 'q2')
    expect(mockApi).not.toHaveBeenCalled()
  })

  it('a published task, by id', async () => {
    await notifyTaskPublished('task 1')
    expect(mockApi).toHaveBeenCalledWith('/api/notify/task/task%201', { method: 'POST' })
  })

  it('a published quiz, by id (tester report: a published quiz reached nobody)', async () => {
    await notifyQuizPublished('quiz 7')
    expect(mockApi).toHaveBeenCalledWith('/api/notify/quiz/quiz%207', { method: 'POST' })
  })

  it('publishing a quiz asks for the notice, after the quiz is saved as published', () => {
    const page = readFileSync(fileURLToPath(new URL('../routes/teacher/quizzes.$quizId.jsx', import.meta.url)), 'utf8')
    const publishedAt = page.indexOf("status: 'published',")
    // Searched from the publish write on: the published Quiz Settings panel,
    // earlier in the file, also notifies students newly added to a quiz.
    const notifyAt = page.indexOf('notifyQuizPublished(quiz.id)', publishedAt)
    expect(publishedAt, 'publish write not found').toBeGreaterThan(-1)
    expect(notifyAt, 'publishing never notifies').toBeGreaterThan(publishedAt)
  })

  it('an announcement, by id', async () => {
    await notifyAnnouncement('a-1')
    expect(mockApi).toHaveBeenCalledWith('/api/notify/announcement/a-1', { method: 'POST' })
  })

  it('never throws: what is announced is already saved', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockApi.mockImplementation(async () => { throw new Error('offline') })
    await expect(notifyTaskPublished('t')).resolves.toBeUndefined()
    await expect(notifyAnnouncement('a')).resolves.toBeUndefined()
    await expect(notifyScoresPosted('c', ['s'], null)).resolves.toBeUndefined()
    quiet.mockRestore()
  })
})

describe('nothing writes a notification from the browser any more', () => {
  const src = fileURLToPath(new URL('..', import.meta.url))
  const files = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) walk(path)
      else if (/\.(js|jsx)$/.test(name) && !/\.test\.(js|jsx)$/.test(name)) files.push(path)
    }
  }
  walk(src)

  it('no screen or helper calls notifyStudents (the rules refuse it)', () => {
    const callers = files
      .filter((f) => !f.replace(/\\/g, '/').endsWith('/lib/notifications.js'))
      .filter((f) => /\bnotifyStudents\s*\(/.test(readFileSync(f, 'utf8')))
    expect(callers).toEqual([])
  })

  it('no code creates a notifications document directly', () => {
    const writers = files.filter((f) => {
      const text = readFileSync(f, 'utf8')
      return /(setDoc|addDoc|batch\.set)\([^)]*['"]notifications['"]/.test(text)
        || /batch\.set\(\s*doc\(\s*collection\(\s*db\s*,\s*['"]notifications['"]/.test(text)
    }).filter((f) => !f.replace(/\\/g, '/').endsWith('/lib/notifications.js'))
    expect(writers).toEqual([])
  })
})
