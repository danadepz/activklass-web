/**
 * Phase 1 client contract: the editor's draft becomes the canonical tree the
 * shared validator sees.
 *
 * The important property is that all three sources converge here. A typed
 * draft keeps objectives in `objectivesText`; a saved or AI tree keeps
 * `learning_objectives`; older documents keep `objectives`. All three must
 * produce the same payload, with editor-only keys and attachments removed.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('./api', () => ({ api: vi.fn() }))

import { api } from './api'
import {
  objectiveTexts,
  syllabusPayload,
  treeFingerprint,
  validateSyllabus,
  validateSyllabusFull,
  validationRequest,
} from './syllabusValidation'

const CANONICAL = {
  title: 'Grade 10 Mathematics',
  description: 'Quarters 1-4',
  modules: [
    {
      _key: 'm1',
      title: 'Algebra',
      description: 'Quadratics',
      published: true,
      topics: [
        {
          _key: 't1',
          title: 'Quadratic Equations',
          melc_code: 'M10AL-Ia-1',
          melc_status: 'unverified',
          learning_objectives: [
            'Solve quadratic equations by factoring',
            '  Identify the discriminant  ',
            '',
          ],
          resources: [
            { _key: 'r1', title: 'Slides', resource_type: 'link', url: 'https://example.test' },
          ],
        },
      ],
    },
  ],
}

describe('objectiveTexts', () => {
  it('reads canonical learning_objectives and drops blanks', () => {
    expect(objectiveTexts(CANONICAL.modules[0].topics[0])).toEqual([
      'Solve quadratic equations by factoring',
      'Identify the discriminant',
    ])
  })

  it('reads the legacy objectives key', () => {
    expect(objectiveTexts({ objectives: ['Add fractions', '  '] })).toEqual(['Add fractions'])
  })

  it('reads the editor textarea representation line by line', () => {
    expect(objectiveTexts({ objectivesText: 'First objective\n\n  Second objective  \n' })).toEqual([
      'First objective',
      'Second objective',
    ])
  })

  it('keeps a bare string objective, matching the backend', () => {
    expect(objectiveTexts({ learning_objectives: 'One objective' })).toEqual(['One objective'])
    expect(objectiveTexts({ objectives: 'Legacy objective' })).toEqual(['Legacy objective'])
  })

  it('returns nothing for a missing value', () => {
    expect(objectiveTexts({})).toEqual([])
    expect(objectiveTexts(null)).toEqual([])
  })
})

describe('syllabusPayload', () => {
  it('keeps the canonical tree and drops editor-only keys and resources', () => {
    const payload = syllabusPayload(CANONICAL)
    expect(payload.title).toBe('Grade 10 Mathematics')
    expect(payload.modules[0].title).toBe('Algebra')
    expect(payload.modules[0].topics[0]).toEqual({
      title: 'Quadratic Equations',
      melc_code: 'M10AL-Ia-1',
      learning_objectives: [
        'Solve quadratic equations by factoring',
        'Identify the discriminant',
      ],
    })
    expect(JSON.stringify(payload)).not.toContain('_key')
    expect(JSON.stringify(payload)).not.toContain('example.test')
  })

  it('turns an in-progress editor tree into the same shape', () => {
    const draft = {
      title: 'Draft',
      modules: [
        {
          _key: 'm1',
          title: 'Module',
          topics: [{ _key: 't1', title: 'Topic', objectivesText: 'One\nTwo' }],
        },
      ],
    }
    expect(syllabusPayload(draft).modules[0].topics[0].learning_objectives).toEqual(['One', 'Two'])
  })

  it('never throws on a partial tree', () => {
    expect(syllabusPayload({})).toEqual({ title: '', description: '', modules: [] })
    expect(syllabusPayload(null)).toEqual({ title: '', description: '', modules: [] })
  })

  it('produces one payload for typed, AI-generated and stored/uploaded trees', () => {
    const typed = {
      title: 'Shared',
      modules: [
        {
          _key: 'm1',
          title: 'Module',
          topics: [{ _key: 't1', title: 'Topic', objectivesText: 'First\nSecond' }],
        },
      ],
    }
    const generated = {
      title: 'Shared',
      modules: [
        {
          title: 'Module',
          topics: [{ title: 'Topic', objectives: ['First', 'Second'] }],
        },
      ],
    }
    const stored = {
      title: 'Shared',
      modules: [
        {
          title: 'Module',
          topics: [{ title: 'Topic', learning_objectives: ['First', 'Second'] }],
        },
      ],
    }
    expect(syllabusPayload(typed)).toEqual(syllabusPayload(generated))
    expect(syllabusPayload(generated)).toEqual(syllabusPayload(stored))
  })
})

describe('validationRequest and fingerprint', () => {
  it('carries only a valid scope', () => {
    expect(
      validationRequest(CANONICAL, {
        curriculum: 'deped_k12',
        subject_code: ' MATH10 ',
        quarter: '2',
        unknown: 'ignored',
      }),
    ).toMatchObject({
      schema_version: 1,
      scope: { curriculum: 'deped_k12', subject_code: 'MATH10', quarter: 2 },
    })
    expect(validationRequest(CANONICAL, { quarter: 9 }).scope).toEqual({})
    expect(validationRequest(CANONICAL, { quarter: 'two' }).scope).toEqual({})
    expect(validationRequest(CANONICAL, { quarter: true }).scope).toEqual({})
  })

  it('carries universal optional context without inventing a framework', () => {
    const body = validationRequest(CANONICAL, {
      subject: 'Science',
      subject_code: 'SCI8',
      course_code: 'SCI-8',
      education_level: 'High School',
      grade_level: 'Grade 8',
      year_level: 'Year 8',
      program: 'General Science',
      strand: 'STEM',
      training_level: 'TVET',
      qualification_level: 'NC II',
      institution_id: 'school-1',
      curriculum: 'institution_specific',
      curriculum_version: 'v3',
      curriculum_family: 'local',
      country: 'PH',
      jurisdiction: 'Region IV-A',
      semester: '1st',
      quarter: '2',
    })
    expect(body.scope).toEqual({
      subject: 'Science',
      subject_code: 'SCI8',
      course_code: 'SCI-8',
      education_level: 'High School',
      grade_level: 'Grade 8',
      year_level: 'Year 8',
      program: 'General Science',
      strand: 'STEM',
      training_level: 'TVET',
      qualification_level: 'NC II',
      institution_id: 'school-1',
      curriculum: 'institution_specific',
      curriculum_version: 'v3',
      curriculum_family: 'local',
      country: 'PH',
      jurisdiction: 'Region IV-A',
      semester: '1st',
      quarter: 2,
    })
  })

  it('changes when the validated content changes', () => {
    const before = treeFingerprint(CANONICAL)
    const after = treeFingerprint({
      ...CANONICAL,
      modules: [
        {
          ...CANONICAL.modules[0],
          topics: [
            {
              ...CANONICAL.modules[0].topics[0],
              learning_objectives: ['A different objective'],
            },
          ],
        },
      ],
    })
    expect(after).not.toBe(before)
  })

  it('does not change when only an editor-only key changes', () => {
    const before = treeFingerprint(CANONICAL)
    const after = treeFingerprint({
      ...CANONICAL,
      modules: [{ ...CANONICAL.modules[0], _key: 'somewhere-else' }],
    })
    expect(after).toBe(before)
  })
})

describe('validateSyllabus', () => {
  it('posts the contract to the shared endpoint and unwraps the report', async () => {
    api.mockResolvedValueOnce({ validation: { contract: 'activklass.syllabus_validation' } })
    const report = await validateSyllabus({ tree: CANONICAL, scope: { curriculum: 'deped_k12' } })

    expect(api).toHaveBeenCalledWith('/api/syllabus/validate', {
      method: 'POST',
      body: validationRequest(CANONICAL, { curriculum: 'deped_k12' }),
    })
    expect(report).toEqual({ contract: 'activklass.syllabus_validation' })
  })

  it('returns the semantic half for the Phase 4 panel', async () => {
    api.mockResolvedValueOnce({
      validation: { contract: 'activklass.syllabus_validation' },
      semantic: { contract: 'activklass.semantic_matching', status: 'insufficient_reference' },
    })
    const result = await validateSyllabusFull({ tree: CANONICAL })
    expect(result.validation.contract).toBe('activklass.syllabus_validation')
    expect(result.semantic.status).toBe('insufficient_reference')
  })
})

describe('declared language', () => {
  it('reaches the validate request unchanged, so the server picks the model and never guesses', () => {
    expect(validationRequest({ title: 'S', modules: [] }, { subject: 'Math', language: ' Tagalog ' }).scope.language).toBe('Tagalog')
    // A value saved before English/Tagalog-only matching is sent as typed, never re-labelled.
    expect(validationRequest({ title: 'S', modules: [] }, { subject: 'Math', language: 'Taglish' }).scope.language).toBe('Taglish')
  })
})
