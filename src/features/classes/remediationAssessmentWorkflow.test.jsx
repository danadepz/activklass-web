import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import AssessmentReviewError from './AssessmentReviewError'
import { enqueueRemediationMaterialSave } from './remediationMaterialAutosave'
import { runSingleFlight } from './singleFlight'
import {
  generateWithoutRepeats,
  leaveRemediationEditor,
  remediationGenerationContext,
  remediationLeaveTarget,
  runReviewedAssessmentRegeneration,
} from './remediationAssessmentWorkflow'

const fallback = {
  topic: 'Fractions',
  objectives: ['Default objective'],
  bloomsLevels: ['apply'],
  bloomAllocation: { remember: 0, understand: 0, apply: 10, analyze: 0, evaluate: 0, create: 0 },
}

describe('remediation assessment and editor workflows', () => {
  it('passes edited regeneration metadata and legacy exclusions through the production request builder', () => {
    const review = { stage: 'legacy', questions: [
      { blooms_level: 'analyze', topic_label: 'Cells', objective: 'Compare cells' },
      { blooms_level: 'evaluate', topic_label: 'Genetics', objective: 'Evaluate inheritance' },
    ] }
    const existingStems = ['What structures form the cell membrane?']
    const request = remediationGenerationContext({
      review,
      fallback,
      plan: { id: 'plan-1' },
      stage: 'legacy',
      existingQuestionTexts: existingStems,
      evidenceInstructions: 'Use recorded class evidence.',
    })

    expect(request.generationInputs).toMatchObject({
      topic: 'Cells; Genetics',
      objectives: ['Compare cells', 'Evaluate inheritance'],
      bloomsLevels: ['analyze', 'evaluate'],
      bloomAllocation: { analyze: 1, evaluate: 1 },
      bloomIssue: null,
    })
    expect(request.instructions).toContain(existingStems[0])
    expect(request.instructions).toContain('Use recorded class evidence.')
    expect(remediationGenerationContext({ review: null, fallback, plan: null, stage: 'legacy', existingQuestionTexts: existingStems }).instructions).toBe('')
  })

  it('sends the reviewed assessment to one regeneration request and surfaces its actionable failure in the modal alert without replacing the applied assessment', async () => {
    const appliedStage = { id: 'applied-quiz-1' }
    const visibleErrors = []
    const review = { stage: 'reassessment', questions: [{ blooms_level: 'create', topic_label: 'Cells', objective: 'Model cell division' }] }
    const onSuccess = vi.fn((generated) => { appliedStage.id = generated.id })
    const generate = vi.fn(async (_stage, _evidence, passedReview) => {
      expect(passedReview).toBe(review)
      throw new Error('The generated assessment repeated an existing question. The draft was not saved; review the existing questions before trying again.')
    })

    await runReviewedAssessmentRegeneration({
      stage: 'reassessment',
      review,
      targetedEvidence: { hasScoredEvidence: true },
      generate,
      onSuccess,
      onError: (message) => visibleErrors.push(message),
      onFinally: vi.fn(),
    })

    const modal = renderToStaticMarkup(<AssessmentReviewError message={visibleErrors[0]} />)
    expect(generate).toHaveBeenCalledTimes(1)
    expect(onSuccess).not.toHaveBeenCalled()
    expect(modal).toContain('role="alert"')
    expect(modal).toContain('repeated an existing question')
    expect(appliedStage.id).toBe('applied-quiz-1')
  })

  it('asks the AI again when a draft repeats an existing question, and gives up after three drafts', async () => {
    const repeats = (draft) => draft === 'repeat'
    const drafts = ['repeat', 'repeat', 'fresh']
    const generate = vi.fn(async () => drafts.shift())
    await expect(generateWithoutRepeats(generate, repeats, 'gave up')).resolves.toBe('fresh')
    expect(generate).toHaveBeenCalledTimes(3)

    const always = vi.fn(async () => 'repeat')
    await expect(generateWithoutRepeats(always, repeats, 'gave up')).rejects.toThrow('gave up')
    expect(always).toHaveBeenCalledTimes(3)

    const first = vi.fn(async () => 'fresh')
    await expect(generateWithoutRepeats(first, repeats, 'gave up')).resolves.toBe('fresh')
    expect(first).toHaveBeenCalledTimes(1)
  })

  it('does not make a regeneration request when reviewed Bloom metadata is incomplete', () => {
    const review = { questions: [{ blooms_level: '', topic_label: 'Cells', objective: 'Compare cells' }] }
    const request = remediationGenerationContext({ review, fallback, plan: { id: 'plan-1' }, stage: 'legacy', existingQuestionTexts: [] })
    const generate = vi.fn()

    if (!request.generationInputs.bloomIssue) generate(request)
    expect(request.generationInputs.bloomIssue).toMatch(/Choose a Bloom level/)
    expect(generate).not.toHaveBeenCalled()
  })

  it('prevents duplicate Apply writes in the editor workflow', async () => {
    const inFlight = { current: new Map() }
    const appliedPlan = { assessmentId: 'existing-assessment' }
    let release
    const pending = new Promise((resolve) => { release = resolve })
    const persist = vi.fn(async () => {
      await pending
      appliedPlan.assessmentId = 'new-assessment'
    })
    const apply = () => runSingleFlight(inFlight, 'plan-1:legacy', persist)

    const first = apply()
    const duplicate = apply()
    expect(first).toBe(duplicate)
    await Promise.resolve()
    expect(persist).toHaveBeenCalledTimes(1)
    expect(appliedPlan.assessmentId).toBe('existing-assessment')
    release()
    await first
    expect(appliedPlan.assessmentId).toBe('new-assessment')
  })

  it('waits for pending autosave writes and the latest draft flush before closing', async () => {
    const queue = { current: Promise.resolve() }
    const saved = { current: 'initial' }
    let releaseOlder
    const olderWrite = new Promise((resolve) => { releaseOlder = resolve })
    const writes = []
    const save = async (value) => {
      writes.push(value)
      if (value === 'older') await olderWrite
    }
    const queued = enqueueRemediationMaterialSave(queue, 'older', 'older-signature', saved, save)
    const close = vi.fn()
    const leaving = leaveRemediationEditor({
      persist: () => enqueueRemediationMaterialSave(queue, 'latest', 'latest-signature', saved, save).then(() => true),
      hasUnsavedMetadata: false,
      confirm: vi.fn(),
      leave: close,
    })

    await Promise.resolve()
    expect(close).not.toHaveBeenCalled()
    releaseOlder()
    await Promise.all([queued, leaving])
    expect(writes).toEqual(['older', 'latest'])
    expect(saved.current).toBe('latest-signature')
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('keeps the editor open when the private draft flush fails', async () => {
    const close = vi.fn()
    const result = await leaveRemediationEditor({
      persist: async () => false,
      hasUnsavedMetadata: true,
      confirm: vi.fn(),
      leave: close,
    })
    expect(result).toBe(false)
    expect(close).not.toHaveBeenCalled()
  })

  it('guards ordinary internal route links while allowing same-page, external, modified and download links', () => {
    const target = (href, overrides = {}) => ({
      getAttribute: () => href,
      hasAttribute: (name) => name === 'download' && !!overrides.download,
      target: overrides.target,
    })
    const event = (anchor, overrides = {}) => ({
      defaultPrevented: false, button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false,
      target: { closest: () => anchor }, ...overrides,
    })

    expect(remediationLeaveTarget({ hasUnsavedChanges: true, event: event(target('/teacher/classes')), currentPathname: '/teacher/scaffolds' })).toBe('/teacher/classes')
    expect(remediationLeaveTarget({ hasUnsavedChanges: true, event: event(target('/teacher/scaffolds')), currentPathname: '/teacher/scaffolds' })).toBeNull()
    expect(remediationLeaveTarget({ hasUnsavedChanges: true, event: event(target('//outside.test')), currentPathname: '/teacher/scaffolds' })).toBeNull()
    expect(remediationLeaveTarget({ hasUnsavedChanges: true, event: event(target('/download', { download: true })), currentPathname: '/teacher/scaffolds' })).toBeNull()
    expect(remediationLeaveTarget({ hasUnsavedChanges: true, event: event(target('/teacher/classes'), { ctrlKey: true }), currentPathname: '/teacher/scaffolds' })).toBeNull()
    expect(remediationLeaveTarget({ hasUnsavedChanges: false, event: event(target('/teacher/classes')), currentPathname: '/teacher/scaffolds' })).toBeNull()
  })
})
