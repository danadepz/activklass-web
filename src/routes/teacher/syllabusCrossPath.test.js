/**
 * D-04 -- the three creation paths converge on one canonical syllabus shape.
 *
 * Typed editor state uses `objectivesText`; AI and upload drafts use
 * `learning_objectives`. They must all normalize to the same saved tree and
 * the same validation payload, without losing optional D-03 scope.
 */
import { describe, expect, it } from 'vitest'
import { toDraftState } from './syllabus'
import { syllabusPayload } from '@/lib/syllabusValidation'

const SCOPE = {
  subject: 'Science',
  subject_code: 'SCI8',
  education_level: 'High School',
  grade_level: 'Grade 8',
  curriculum: 'deped_k12',
  curriculum_version: 'MELCs 2020',
  country: 'PH',
}

const RESOURCE = {
  id: 'r1',
  title: 'Reference note',
  resource_type: 'rich_text',
  url: '',
  content_markdown: 'Same resource shape on every path.',
}

const TYPED = {
  title: 'Science 8',
  description: 'Same course.',
  scope: SCOPE,
  modules: [{
    id: 'm1',
    title: 'Matter',
    description: 'Matter and its properties.',
    topics: [{
      id: 't1',
      title: 'Properties',
      learning_objectives: ['Describe matter', 'Compare properties'],
      resources: [RESOURCE],
    }],
  }],
}

const TYPED_EDITOR = {
  ...TYPED,
  modules: [{
    ...TYPED.modules[0],
    topics: [{
      ...TYPED.modules[0].topics[0],
      objectivesText: 'Describe matter\nCompare properties',
    }],
  }],
}

const GENERATED = {
  title: 'Science 8',
  description: 'Same course.',
  scope: SCOPE,
  modules: [{
    id: 'm1',
    title: 'Matter',
    description: 'Matter and its properties.',
    topics: [{
      id: 't1',
      title: 'Properties',
      learning_objectives: ['Describe matter', 'Compare properties'],
      resources: [RESOURCE],
    }],
  }],
}

const UPLOADED = {
  title: 'Science 8',
  description: 'Same course.',
  scope: SCOPE,
  modules: [{
    id: 'm1',
    title: 'Matter',
    description: 'Matter and its properties.',
    topics: [{
      id: 't1',
      title: 'Properties',
      learning_objectives: ['Describe matter', 'Compare properties'],
      resources: [RESOURCE],
    }],
  }],
}

describe('D-04 cross-path canonical convergence', () => {
  it('typed, generated and uploaded trees normalize to the same editor shape', () => {
    const typed = toDraftState(TYPED, 'manual')
    const generated = toDraftState(GENERATED, 'ai_generated')
    const uploaded = toDraftState(UPLOADED, 'manual')

    expect(typed.scope).toEqual(SCOPE)
    expect(generated.scope).toEqual(SCOPE)
    expect(uploaded.scope).toEqual(SCOPE)

    expect(typed.modules[0].topics[0].objectivesText).toBe('Describe matter\nCompare properties')
    expect(generated.modules[0].topics[0].objectivesText).toBe('Describe matter\nCompare properties')
    expect(uploaded.modules[0].topics[0].objectivesText).toBe('Describe matter\nCompare properties')

    expect(typed.modules[0].topics[0].resources).toHaveLength(1)
    expect(generated.modules[0].topics[0].resources).toHaveLength(1)
    expect(uploaded.modules[0].topics[0].resources).toHaveLength(1)
  })

  it('all paths produce the same validation payload', () => {
    const typed = syllabusPayload(toDraftState(TYPED, 'manual'))
    const generated = syllabusPayload(toDraftState(GENERATED, 'ai_generated'))
    const uploaded = syllabusPayload(toDraftState(UPLOADED, 'manual'))
    expect(syllabusPayload(TYPED_EDITOR)).toEqual(typed)
    expect(typed).toEqual(generated)
    expect(generated).toEqual(uploaded)
    expect(typed.modules[0].topics[0].learning_objectives).toEqual([
      'Describe matter',
      'Compare properties',
    ])
  })

  it('existing trees without scope remain compatible on every path', () => {
    for (const tree of [TYPED, GENERATED, UPLOADED]) {
      const withoutScope = { ...tree }
      delete withoutScope.scope
      expect(toDraftState(withoutScope, 'manual').scope).toEqual({})
      expect(syllabusPayload(withoutScope).title).toBe('Science 8')
    }
  })

  it('preserves divergent optional scope without inventing a framework', () => {
    const scope = {
      subject: 'Bread and Pastry Production',
      training_level: 'TVET',
      qualification_level: 'NC II',
      institution_id: 'training-center-1',
      curriculum: 'institution_tvet_framework',
      curriculum_version: '2026',
      country: 'PH',
      jurisdiction: 'Region IV-A',
    }
    const state = toDraftState({ ...UPLOADED, scope }, 'manual')
    expect(state.scope).toEqual(scope)
    expect(state.scope).not.toHaveProperty('official_curriculum')
  })
})
