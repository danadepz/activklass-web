import { describe, expect, it } from 'vitest'
import { UNTAGGED, bloomCounts, bloomKeyOf, bloomSummary, draftReadiness, matchesBloomFilter, publishChecklist } from './quizEditorChecks'
import { quizPublishError } from './validation'

describe('Bloom counts in the quiz editor', () => {
  const qs = [
    { blooms_level: 'apply' },
    { blooms_level: 'apply' },
    { blooms_level: 'remember' },
    { blooms_level: '' },
    { blooms_level: 'nonsense' },
    {},
  ]

  it('counts each level and puts anything else under untagged', () => {
    const { counts, total, tagged } = bloomCounts(qs)
    expect(counts.apply).toBe(2)
    expect(counts.remember).toBe(1)
    expect(counts.create).toBe(0)
    expect(counts[UNTAGGED]).toBe(3)
    expect(total).toBe(6)
    expect(tagged).toBe(3)
  })

  it('reads a missing or unknown level as untagged', () => {
    expect(bloomKeyOf({})).toBe(UNTAGGED)
    expect(bloomKeyOf({ blooms_level: 'evaluate' })).toBe('evaluate')
  })

  it('shows everything with no filter, and only the level with one', () => {
    expect(qs.filter((q) => matchesBloomFilter(q, null))).toHaveLength(6)
    expect(qs.filter((q) => matchesBloomFilter(q, 'apply'))).toHaveLength(2)
  })

  it('sums the levels up for At a Glance', () => {
    expect(bloomSummary(qs)).toBe('Levels 1–3 · No Creating')
    expect(bloomSummary([{ blooms_level: 'create' }])).toBe('Level 6')
    expect(bloomSummary([{}])).toBe('Not tagged yet')
  })
})

describe('Ready to Publish? checklist', () => {
  const good = { title: 'Quiz', questions: [{ points: 1, blooms_level: 'apply' }], classIds: ['c1'], missingConfig: [], warnings: [] }
  const failing = (args) => publishChecklist(args).filter((i) => !i.ok).map((i) => i.id)

  it('passes every row on a quiz Publish accepts', () => {
    expect(failing(good)).toEqual([])
    expect(publishChecklist(good).map((i) => i.text)).toEqual([
      'Title set', '1 question, every one with points', 'Every question has a Bloom level', 'Assigned to 1 class', 'Every class has a Grade Config',
    ])
  })

  it('agrees with quizPublishError on the four things it refuses', () => {
    const cases = [
      { ...good, title: '  ' },
      { ...good, questions: [] },
      { ...good, questions: [{ points: 2 }, { points: 0 }] },
      { ...good, classIds: [] },
    ]
    for (const c of cases) {
      const blocked = !!quizPublishError(c)
      const core = failing(c).filter((id) => ['title', 'questions', 'classes'].includes(id))
      expect(core.length > 0).toBe(blocked)
    }
  })

  it('names the first question without points', () => {
    const row = publishChecklist({ ...good, questions: [{ points: 2 }, { points: '' }] }).find((i) => i.id === 'questions')
    expect(row.text).toBe('Question 2 has no points yet')
  })

  it('counts untagged questions, and leaves the row out with no questions', () => {
    const row = publishChecklist({ ...good, questions: [{ points: 1 }, { points: 1 }] }).find((i) => i.id === 'bloom')
    expect(row).toMatchObject({ ok: false, text: '2 questions have no Bloom level' })
    expect(publishChecklist({ ...good, questions: [] }).some((i) => i.id === 'bloom')).toBe(false)
  })

  it('names the classes without a Grade Config and links the first', () => {
    const row = publishChecklist({ ...good, missingConfig: [{ id: 'c2', name: 'Block B' }] }).find((i) => i.id === 'config')
    expect(row).toEqual({ id: 'config', ok: false, text: 'Block B has no Grade Config yet.', linkTo: 'c2' })
  })

  it('leaves the Grade Config row out while gradebooks load, or with no class', () => {
    expect(publishChecklist({ ...good, missingConfig: null }).some((i) => i.id === 'config')).toBe(false)
    expect(publishChecklist({ ...good, classIds: [] }).some((i) => i.id === 'config')).toBe(false)
  })

  it('adds a settings row only while a field warning shows', () => {
    expect(failing({ ...good, warnings: [null, 'Pool points differ.', false] })).toEqual(['settings'])
    expect(publishChecklist(good).some((i) => i.id === 'settings')).toBe(false)
  })
})

describe('draft readiness on the Quizzes list', () => {
  it('counts the four things Publish needs', () => {
    expect(draftReadiness({ title: 'Q', questions: [{ points: 1 }], class_ids: ['c1'] })).toEqual({ done: 4, total: 4 })
    expect(draftReadiness({ title: 'Q', questions: [], class_ids: [] })).toEqual({ done: 1, total: 4 })
  })
})
