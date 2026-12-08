/**
 * D-02 request construction for full AI syllabus generation.
 *
 * The UI can supply arbitrary context, and no framework is required. This file
 * pins the body sent to `/api/syllabus/generate`: an explicit framework is
 * forwarded, an absent framework is omitted, and an arbitrary identifier is
 * never converted to a DepEd/CHED preset.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./api', async () => {
  const actual = await vi.importActual('./api')
  return { ...actual, api: vi.fn() }
})

const { api } = await import('./api')
const { generateSyllabus } = await import('./ai.js')

const response = {
  draft: {
    title: 'Generated course',
    description: 'A generated course.',
    curriculum_standard: '',
    modules: [
      {
        title: 'Module',
        description: '',
        topics: [
          {
            title: 'Topic',
            melc_code: '',
            objectives: ['Explain the topic'],
            summary: 'A summary.',
            key_terms: [{ term: 'term', definition: 'definition' }],
          },
        ],
      },
    ],
  },
}

beforeEach(() => {
  api.mockReset()
  api.mockResolvedValue(response)
})

describe('generateSyllabus scope request', () => {
  it('forwards an arbitrary institution/TVET framework and full context', async () => {
    const draft = await generateSyllabus({
      subjectCode: 'BREAD',
      subjectDescription: 'Bread and Pastry Production',
      gradeLevel: 'TVET Level II',
      curriculum: 'institution_tvet_framework',
      curriculumVersion: '2026',
      curriculumFamily: 'TVET',
      courseCode: 'BREAD-NC2',
      educationLevel: 'TVET',
      yearLevel: 'Year 1',
      trainingLevel: 'TVET',
      qualificationLevel: 'NC II',
      institutionId: 'training-center-1',
      country: 'PH',
      jurisdiction: 'Region IV-A',
      durationWeeks: 12,
    })

    const [path, options] = api.mock.calls[0]
    expect(path).toBe('/api/syllabus/generate')
    expect(options.body).toMatchObject({
      subject_code: 'BREAD',
      subject_description: 'Bread and Pastry Production',
      grade_level: 'TVET Level II',
      curriculum: 'institution_tvet_framework',
      curriculum_version: '2026',
      curriculum_family: 'TVET',
      course_code: 'BREAD-NC2',
      education_level: 'TVET',
      year_level: 'Year 1',
      training_level: 'TVET',
      qualification_level: 'NC II',
      institution_id: 'training-center-1',
      country: 'PH',
      jurisdiction: 'Region IV-A',
      duration_weeks: 12,
    })
    expect(draft.scope).toMatchObject({
      subject: 'Bread and Pastry Production',
      curriculum: 'institution_tvet_framework',
      training_level: 'TVET',
      qualification_level: 'NC II',
      country: 'PH',
    })
  })

  it('omits a framework when none is selected; a subject code does not infer one', async () => {
    await generateSyllabus({
      subjectCode: 'MATH10',
      subjectDescription: 'Mathematics',
      gradeLevel: 'Grade 10',
      durationWeeks: 10,
    })

    const body = api.mock.calls[0][1].body
    expect(body.curriculum).toBeUndefined()
    expect(body.curriculum_version).toBeUndefined()
    expect(body.curriculum_family).toBeUndefined()
    expect(body.subject_code).toBe('MATH10')
  })

  it('preserves an explicit DepEd selection', async () => {
    await generateSyllabus({
      subjectCode: 'MATH10',
      subjectDescription: 'Mathematics',
      gradeLevel: 'Grade 10',
      curriculum: 'deped_k12',
      quarter: 2,
      durationWeeks: 10,
    })

    expect(api.mock.calls[0][1].body).toMatchObject({
      curriculum: 'deped_k12',
      quarter: 2,
    })
  })

  it('preserves no official standard without converting it to DepEd/CHED', async () => {
    await generateSyllabus({
      subjectDescription: 'Community Learning',
      curriculum: 'general',
      durationWeeks: 8,
    })

    const body = api.mock.calls[0][1].body
    expect(body.curriculum).toBe('general')
    expect(body.subject_description).toBe('Community Learning')
  })
})
