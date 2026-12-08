import { describe, expect, it } from 'vitest'
import { confirmedRelatedTopics, setTopicLink, topicsLinked } from './topicRelations'
import { toSavedModules } from './syllabusSave'

let n = 0
const makeId = () => `new-${++n}`
const editor = () => [
  { id: 'm1', title: 'Numbers', topics: [
    { id: 't1', title: 'Fractions', objectivesText: 'Add fractions\nClassify an angle' },
    { id: null, title: 'Decimals', objectivesText: 'Write decimals' },
  ] },
  { id: 'm2', title: 'Geometry', topics: [{ id: 't3', title: 'Angles', objectivesText: 'Measure angles' }] },
]
const A = { moduleIndex: 0, topicIndex: 0 }
const B = { moduleIndex: 1, topicIndex: 0 }
const NEW = { moduleIndex: 0, topicIndex: 1 }
const ids = (saved) => saved.flatMap((m) => m.topics.map((t) => [t.title, t.related_topic_ids]))
const topic = (modules, p) => modules[p.moduleIndex].topics[p.topicIndex]
const patch = (modules, p, change) => modules.map((m, i) => (i !== p.moduleIndex ? m : {
  ...m, topics: m.topics.map((t, j) => (j === p.topicIndex ? { ...t, ...change } : t)),
}))
const related = () => setTopicLink(editor(), A, B, true, makeId)
const placement = () => setTopicLink(editor(), A, B, true, makeId, 'Classify an angle')

describe('confirming and undoing a link', () => {
  it('stores the link on both topics with what it was confirmed against, and moves nothing', () => {
    const before = editor()
    const after = placement()
    expect(topic(after, A).related_topic_ids).toEqual(['t3'])
    expect(topic(after, B).related_topic_ids).toEqual(['t1'])
    expect(topic(after, A).related_topic_links).toEqual([{ topic_id: 't3', own_title: 'Fractions', other_title: 'Angles', own_objective: 'Classify an angle', other_objective: null }])
    expect(topic(after, B).related_topic_links[0]).toMatchObject({ topic_id: 't1', own_objective: null, other_objective: 'Classify an angle' })
    expect(after.map((m) => m.topics.map((t) => [t.title, t.objectivesText]))).toEqual(before.map((m) => m.topics.map((t) => [t.title, t.objectivesText])))
    expect(topicsLinked(after, A, B)).toBe(true)
  })

  it('a topic not saved yet gets its id at confirm', () => {
    const after = setTopicLink(editor(), NEW, B, true, makeId)
    expect(topic(after, NEW).id).toMatch(/^new-/)
    expect(topic(after, B).related_topic_ids).toEqual([topic(after, NEW).id])
  })

  it('undo removes it from both sides; confirming twice never duplicates; never to itself', () => {
    const twice = setTopicLink(related(), A, B, true, makeId)
    expect(topic(twice, A).related_topic_links).toHaveLength(1)
    const undone = setTopicLink(twice, A, B, false, makeId)
    expect([topic(undone, A).related_topic_ids, topic(undone, B).related_topic_ids]).toEqual([[], []])
    expect(topicsLinked(undone, A, B)).toBe(false)
    const modules = editor()
    expect(setTopicLink(modules, A, A, true, makeId)).toBe(modules)
  })
})

describe('no invalid link survives an edit or a deletion (checked at save)', () => {
  it('an untouched link is kept on both sides', () => {
    expect(ids(toSavedModules(related(), makeId))).toEqual([['Fractions', ['t3']], ['Decimals', []], ['Angles', ['t1']]])
    expect(ids(toSavedModules(placement(), makeId))).toEqual([['Fractions', ['t3']], ['Decimals', []], ['Angles', ['t1']]])
  })

  it('editing an unrelated objective keeps a placement link', () => {
    const edited = patch(placement(), A, { objectivesText: 'Add fractions with like denominators\nClassify an angle' })
    expect(topic(toSavedModules(edited, makeId), A).related_topic_ids).toEqual(['t3'])
  })

  it('editing the objective a placement link was confirmed on drops it from both topics', () => {
    const edited = patch(placement(), A, { objectivesText: 'Add fractions\nClassify an angle by its size' })
    expect(topicsLinked(edited, A, B)).toBe(false)
    expect(ids(toSavedModules(edited, makeId))).toEqual([['Fractions', []], ['Decimals', []], ['Angles', []]])
  })

  it('deleting that objective drops it too', () => {
    const edited = patch(placement(), A, { objectivesText: 'Add fractions' })
    expect(ids(toSavedModules(edited, makeId))).toEqual([['Fractions', []], ['Decimals', []], ['Angles', []]])
  })

  it('renaming either sub-module drops the link from both', () => {
    for (const [p, title] of [[A, 'Fractions and ratios'], [B, 'Angles and lines']]) {
      const saved = toSavedModules(patch(related(), p, { title }), makeId)
      expect(saved.flatMap((m) => m.topics.map((t) => t.related_topic_ids))).toEqual([[], [], []])
    }
  })

  it('spacing-only changes do not count as edits', () => {
    const spaced = patch(placement(), A, { title: '  Fractions ', objectivesText: 'Add fractions\n  Classify  an angle ' })
    expect(topic(toSavedModules(spaced, makeId), A).related_topic_ids).toEqual(['t3'])
  })

  it('deleting either sub-module drops the link left on the other', () => {
    const noAngles = related().map((m, i) => (i === 1 ? { ...m, topics: [] } : m))
    expect(ids(toSavedModules(noAngles, makeId))).toEqual([['Fractions', []], ['Decimals', []]])
    const noFractions = related().map((m, i) => (i === 0 ? { ...m, topics: m.topics.slice(1) } : m))
    expect(ids(toSavedModules(noFractions, makeId))).toEqual([['Decimals', []], ['Angles', []]])
  })

  it('a bare id with no confirmation record is not trusted', () => {
    const forged = patch(editor(), A, { related_topic_ids: ['t3'] })
    expect(topic(toSavedModules(forged, makeId), A).related_topic_ids).toEqual([])
  })
})

describe('downstream reads only confirmed, still-valid links', () => {
  const saved = () => ({ modules: toSavedModules(placement(), makeId) })
  it('returns the linked topic with its objectives', () => {
    expect(confirmedRelatedTopics(saved(), 't1')).toEqual([{ id: 't3', title: 'Angles', objectives: ['Measure angles'] }])
  })
  it('ignores a link made stale by an edit saved by another client', () => {
    const syllabus = saved()
    syllabus.modules[0].topics[0].learning_objectives = ['Add fractions']
    expect(confirmedRelatedTopics(syllabus, 't1')).toEqual([])
    expect(confirmedRelatedTopics(syllabus, 't3')).toEqual([])
    expect(confirmedRelatedTopics(null, 't1')).toEqual([])
  })
})
