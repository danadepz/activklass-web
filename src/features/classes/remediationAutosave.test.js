import { beforeEach, describe, expect, it, vi } from 'vitest'

const firestore = vi.hoisted(() => ({
  updateDoc: vi.fn(), getDoc: vi.fn(), getDocs: vi.fn(), serverTimestamp: vi.fn(() => 'server-time'),
}))
vi.mock('firebase/firestore', () => ({
  doc: vi.fn((...parts) => parts),
  collection: vi.fn((...parts) => parts),
  getDoc: firestore.getDoc,
  getDocs: firestore.getDocs,
  query: vi.fn((...parts) => parts),
  serverTimestamp: firestore.serverTimestamp,
  updateDoc: firestore.updateDoc,
  where: vi.fn((...parts) => parts),
}))
vi.mock('@/lib/firebase', () => ({ db: {} }))

import { loadClassRemediations, newRemediationPlanData, newRemediationPlanEditorState, updateRemediationPlan } from './remediation'

describe('private remediation material autosave persistence', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    firestore.getDoc.mockResolvedValue({ exists: () => true, data: () => ({ status: 'published', kind: 'plan' }) })
  })

  it('saves only teacher-owned plan material fields and never creates or changes student assignments', async () => {
    await updateRemediationPlan('plan-1', {
      guidance: 'Teacher edited notes',
      stage_content: { concept_review: 'Draft', worked_example: '', guided_practice: '', independent_practice: '' },
      progression_version: 1,
      status: 'published',
      student_id: 'student-1',
    })

    const patch = firestore.updateDoc.mock.calls[0][1]
    expect(patch).toMatchObject({
      guidance: 'Teacher edited notes',
      stage_content: { concept_review: 'Draft' },
      progression_version: 1,
      updated_at: 'server-time',
    })
    expect(patch).not.toHaveProperty('status')
    expect(patch).not.toHaveProperty('student_id')
    expect(firestore.updateDoc.mock.calls[0][0]).toEqual([{}, 'remediations', 'plan-1'])
  })

  it('restores saved guidance and stage materials when the private plan is loaded again', async () => {
    firestore.getDocs.mockResolvedValue({ docs: [{
      id: 'plan-1',
      data: () => ({
        kind: 'plan',
        class_id: 'class-1',
        status: 'draft',
        guidance: 'Restored private guidance',
        stage_content: { concept_review: 'Restored review', worked_example: '', guided_practice: '', independent_practice: '' },
      }),
    }] })

    const loaded = await loadClassRemediations('class-1')
    expect(loaded.plans[0]).toMatchObject({
      id: 'plan-1',
      guidance: 'Restored private guidance',
      stage_content: { concept_review: 'Restored review' },
      status: 'draft',
    })
    expect(loaded.plans[0]).not.toHaveProperty('student_id')
  })

  it('initializes the editor with the same progressive workflow mode and stage fields written to Firestore', () => {
    const input = {
      classId: 'class-1', teacherId: 'teacher-1', topicId: 'topic-1', topicTitle: 'Fractions',
      targetStudentIds: ['student-1'], mastery: 42,
    }
    const stored = newRemediationPlanData(input)
    const editor = newRemediationPlanEditorState('plan-1', input)

    expect(editor).toMatchObject({
      id: 'plan-1',
      class_id: stored.class_id,
      progression_version: 1,
      stage_content: stored.stage_content,
      guided_practice_quiz_id: null,
      independent_practice_quiz_id: null,
      recommended_quiz_id: null,
      assignments: [],
    })
  })

})
