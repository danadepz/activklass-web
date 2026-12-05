/**
 * Generate Module sends the course context the editor actually has.
 *
 * D-01 regression: the modal used to send an empty subject code, so the
 * backend inferred CHED from the empty value. This client-side test pins the
 * request shape: an explicit framework is forwarded, and no framework means
 * the field is omitted rather than guessed or defaulted.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./api', async () => {
  const actual = await vi.importActual('./api')
  return { ...actual, api: vi.fn() }
})

const { api } = await import('./api')
const { generateModule } = await import('./ai.js')

const response = {
  draft: {
    title: 'A new module',
    description: 'A module for this course.',
    topics: [
      {
        title: 'A new topic',
        melc_code: '',
        objectives: ['Explain the new concept'],
      },
    ],
  },
}

beforeEach(() => {
  api.mockReset()
  api.mockResolvedValue(response)
})

describe('generateModule course context', () => {
  it('forwards an explicit framework, level, terminology and outline', async () => {
    await generateModule({
      brief: 'Add a unit',
      subjectCode: 'BREAD',
      subjectDescription: 'Bread and Pastry Production NC II',
      gradeLevel: 'TVET Level II',
      curriculum: 'general',
      educationLevel: 'TVET',
      syllabusTitle: 'Bakery Operations',
      syllabusDescription: 'A practical TVET course.',
      existingTitles: ['Existing Module'],
      existingOutline: [
        {
          title: 'Existing Module',
          description: 'Already covered.',
          topics: [
            {
              title: 'Existing Topic',
              learning_objectives: ['Prepare yeast bread dough'],
            },
          ],
        },
      ],
      topicCount: 3,
    })

    const [path, options] = api.mock.calls[0]
    expect(path).toBe('/api/syllabus/generate-module')
    expect(options.body).toEqual({
      module_brief: 'Add a unit',
      subject_code: 'BREAD',
      subject_description: 'Bread and Pastry Production NC II',
      grade_level: 'TVET Level II',
      curriculum: 'general',
      education_level: 'TVET',
      syllabus_title: 'Bakery Operations',
      syllabus_description: 'A practical TVET course.',
      existing_titles: ['Existing Module'],
      existing_outline: [
        {
          title: 'Existing Module',
          description: 'Already covered.',
          topics: [
            {
              title: 'Existing Topic',
              learning_objectives: ['Prepare yeast bread dough'],
            },
          ],
        },
      ],
      topic_count: 3,
    })
  })

  it('sends no selected framework when the syllabus has none', async () => {
    await generateModule({
      brief: 'Add a unit',
      subjectDescription: 'Grade 8 Science',
      gradeLevel: 'Grade 8',
    })

    const body = api.mock.calls[0][1].body
    expect(body.curriculum).toBeUndefined()
    expect(body.subject_description).toBe('Grade 8 Science')
    expect(body.grade_level).toBe('Grade 8')
  })
})
