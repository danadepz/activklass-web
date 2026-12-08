import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { QueryClient } from '@tanstack/react-query'

const performanceSource = readFileSync(new URL('./performance.jsx', import.meta.url), 'utf8')
const recordSource = readFileSync(new URL('./record.jsx', import.meta.url), 'utf8')
const syncSource = readFileSync(new URL('../../../../hooks/useQuizRecordSync.js', import.meta.url), 'utf8')

describe('Performance loads quiz scores without opening Class Record', () => {
  it('starts the shared class-scoped idempotent poster after its own gradebook and quiz queries resolve', () => {
    expect(performanceSource).toContain("useAutoPostScores({")
    expect(performanceSource).toContain('quizzesToAutoPost(quizzes ?? [], classId)')
    expect(performanceSource).toContain('enabled: !!bundle?.configured && !quizzesLoading && !quizzesError')
  })

  it('waits for the active gradebook refresh and exposes sync failures', () => {
    expect(syncSource).toContain('await onPosted?.()')
    expect(performanceSource).toContain('autoPost.status === \'posting\'')
    expect(performanceSource).toContain('autoPost.skipped.join')
    expect(performanceSource).toContain('Quiz results could not be refreshed')
  })
})

describe('Performance opens without waiting on one read after another', () => {
  it('reads the gradebook and the class together, then the roster and the assessments together', () => {
    const loader = performanceSource.slice(performanceSource.indexOf('async function loadPerf'), performanceSource.indexOf('function gradeForPeriod'))
    expect(loader.match(/Promise\.all\(/g)?.length).toBe(2)
  })

  it('starts loading the quiz list at once instead of after the gradebook', () => {
    expect(performanceSource).toContain('useQuizzes()')
    expect(performanceSource).not.toMatch(/useQuizzes\(\{[^}]*enabled:/)
  })

  it('does not hold an unconfigured class on the quiz list it will never use', () => {
    expect(performanceSource).toContain("isLoading || (bundle?.configured && (quizzesLoading || autoPost.status === 'posting'))")
  })
})

describe('Performance and Class Record no longer share one cache entry', () => {
  it('stores its own shape under its own key, and Class Record keeps its key', () => {
    // The two pages stored DIFFERENT data under the same key -- loadPerf and
    // loadBundle -- so whichever page opened second was handed the other one's
    // shape for a moment (Class Record had no `klass`; Performance no `age`).
    expect(performanceSource).toContain("queryKey: ['fs-record', classId, 'performance'],")
    expect(performanceSource).not.toContain("queryKey: ['fs-record', classId],")
    expect(recordSource).toContain("queryKey: ['fs-record', classId],")
  })

  it('is still refreshed by everything that refreshes the class record', () => {
    // grading.jsx, the record page and the auto-post all invalidate
    // ['fs-record', classId]; the Performance key must sit under that prefix.
    const client = new QueryClient()
    client.setQueryData(['fs-record', 'C1', 'performance'], { configured: true })
    client.invalidateQueries({ queryKey: ['fs-record', 'C1'] })
    expect(client.getQueryState(['fs-record', 'C1', 'performance']).isInvalidated).toBe(true)
  })
})
