import { beforeEach, describe, expect, it, vi } from 'vitest'

const { api } = vi.hoisted(() => ({ api: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: (...args) => api(...args) }))

import { generateQuiz, generateScaffoldMaterials } from './ai'

describe('AI generation educational context contract', () => {
  beforeEach(() => api.mockReset())

  it('sends class education and grade/year fields in regular quiz requests', async () => {
    api.mockResolvedValue({ draft: { questions: [{ type: 'mcq', text: 'Choose one', points: 1, objective: '', options: [{ text: 'A', correct: true }, { text: 'B', correct: false }] }] } })
    await generateQuiz({ topic: 'Place value', numQuestions: 1, educationLevel: 'Elementary', gradeLevel: 'Grade 3' })
    expect(api.mock.calls[0][0]).toBe('/api/quizzes/generate')
    expect(api.mock.calls[0][1].body).toMatchObject({ education_level: 'Elementary', grade_level: 'Grade 3', topic: 'Place value' })
  })

  it('sends the same context with scaffold learning-material requests', async () => {
    api.mockResolvedValue({ concept_summary: 'A place tells how much a digit is worth.' })
    await generateScaffoldMaterials({ topic: 'Place value', educationLevel: 'Elementary', gradeLevel: 'Grade 3' })
    expect(api.mock.calls[0][0]).toBe('/api/generate_scaffold')
    expect(api.mock.calls[0][1].body).toMatchObject({ education_level: 'Elementary', grade_level: 'Grade 3', topic: 'Place value' })
  })

  it('sends the staged opt-in only when asked, so legacy scaffold callers are unchanged', async () => {
    api.mockResolvedValue({ concept_summary: 'x' })
    await generateScaffoldMaterials({ topic: 'Place value', staged: true })
    expect(api.mock.calls[0][1].body).toMatchObject({ staged: true })
    await generateScaffoldMaterials({ topic: 'Place value' })
    expect(api.mock.calls[1][1].body).not.toHaveProperty('staged')
  })

  it('keeps generation callable without educational metadata for legacy callers', async () => {
    api.mockResolvedValue({ draft: { questions: [{ type: 'mcq', text: 'Choose one', points: 1, objective: '', options: [{ text: 'A', correct: true }, { text: 'B', correct: false }] }] } })
    await generateQuiz({ topic: 'Place value', numQuestions: 1 })
    expect(api.mock.calls[0][1].body).not.toHaveProperty('education_level')
    expect(api.mock.calls[0][1].body).not.toHaveProperty('grade_level')
  })
})
