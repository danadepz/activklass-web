import { describe, expect, it, vi } from 'vitest'

const fs = vi.hoisted(() => ({ reads: [] }))
vi.mock('@/lib/firebase', () => ({ db: {} }))
vi.mock('@/context/useAuth', () => ({ useAuth: () => ({ profile: { id: 'teacher-a' } }) }))
vi.mock('@tanstack/react-query', () => ({ useQuery: (options) => options }))
vi.mock('firebase/firestore', () => ({
  collection: (_db, name) => name,
  query: (name, ...filters) => ({ name, filters }),
  where: (field, operator, value) => ({ field, operator, value }),
  getDocs: async (ref) => {
    fs.reads.push(ref)
    if (ref.name === 'quizzes' && fs.hold) await fs.hold
    if (ref.name === 'quizzes') return { docs: [
      { id: 'regular-q', data: () => ({ teacher_id: 'teacher-a' }) },
      { id: 'legacy-remediation', data: () => ({ teacher_id: 'teacher-a', remediation_plan_id: 'plan-a', remediation_stage: 'legacy' }) },
    ] }
    if (ref.name === 'classes') return { docs: [{ id: 'class-a', data: () => ({ teacher_id: 'teacher-a' }) }] }
    if (ref.name === 'remediation_assessment_drafts') return { docs: [{ id: 'draft-q', data: () => ({ class_id: 'class-a' }) }] }
    if (ref.name === 'remediation_assessments') return { docs: [{ id: 'protected-q', data: () => ({ class_id: 'class-a' }) }] }
    return { docs: [] }
  },
}))

const { fetchQuizzes } = await import('./useQuizzes.js')

describe('fetchQuizzes', () => {
  it('keeps regular quizzes and scopes protected teacher reads to owned classes', async () => {
    fs.reads = []
    const quizzes = await fetchQuizzes('teacher-a')
    expect(quizzes.map((quiz) => quiz.id)).toEqual(['regular-q', 'legacy-remediation', 'draft-q', 'protected-q'])
    expect(quizzes[1]._protectedRemediationAssessment).toBe(true)
    expect(quizzes[2]).toMatchObject({ status: 'draft', remediation_status: 'ready' })
    expect(quizzes[3]._protectedRemediationAssessment).toBe(true)
    for (const ref of fs.reads.filter((item) => item.name !== 'classes' && item.name !== 'quizzes')) {
      expect(ref.filters).toContainEqual({ field: 'teacher_id', operator: '==', value: 'teacher-a' })
      expect(ref.filters).toContainEqual({ field: 'class_id', operator: '==', value: 'class-a' })
    }
  })

  it('asks for the quizzes and the classes at the same time', async () => {
    // The two lists do not depend on each other; reading one after the other
    // added a full round trip to every screen that waits on the quiz list.
    fs.reads = []
    let release
    fs.hold = new Promise((resolve) => { release = resolve })
    const pending = fetchQuizzes('teacher-a')
    for (let i = 0; i < 10; i += 1) await Promise.resolve()
    // The quiz read is still held open; the class read must already be out.
    expect(fs.reads.map((ref) => ref.name)).toEqual(expect.arrayContaining(['quizzes', 'classes']))
    release()
    fs.hold = null
    await pending
  })
})
