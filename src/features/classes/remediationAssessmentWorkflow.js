import { assessmentRegenerationInputs } from './assessmentRegenerationInputs'

export function remediationGenerationContext({ review, fallback, plan, stage, existingQuestionTexts, evidenceInstructions }) {
  const generationInputs = assessmentRegenerationInputs(review, fallback)
  const stageInstructions = remediationStageInstructions(plan, stage, existingQuestionTexts)
  return {
    generationInputs,
    stageInstructions,
    instructions: [evidenceInstructions, stageInstructions].filter(Boolean).join('\n\n'),
  }
}

export function remediationStageInstructions(plan, stage, existingQuestionTexts) {
  if (!plan) return ''
  const label = stage === 'reassessment' ? 'Reassessment'
    : stage === 'guided_practice' ? 'Guided Practice'
      : stage === 'independent_practice' ? 'Independent Practice' : 'Practice'
  return `Create the ${label} assessment for a five-stage remediation. Use the same recorded learning objectives as the other stage assessments, but create distinct questions. Do not reuse or lightly reword these existing question stems: ${JSON.stringify(existingQuestionTexts)}.`
}

export const UNSAVED_REMEDIATION_LEAVE_PROMPT = {
  title: 'Leave this remediation editor?',
  message: 'Learning materials will be saved privately. Unsaved title or target changes will be discarded if you leave.',
  confirmLabel: 'Leave page',
  cancelLabel: 'Keep editing',
  tone: 'warning',
}

/** In-app same-origin links that can discard editor changes. */
export function remediationLeaveTarget({ hasUnsavedChanges, event, currentPathname }) {
  if (!hasUnsavedChanges) return null
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null
  const anchor = event.target?.closest?.('a[href]')
  if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return null
  const href = anchor.getAttribute('href')
  if (!href?.startsWith('/') || href.startsWith('//') || href === currentPathname) return null
  return href
}

/** Flush private materials before closing or leaving; refuse to leave on save failure. */
export async function leaveRemediationEditor({ persist, hasUnsavedMetadata, confirm, leave }) {
  if (!(await persist())) return false
  if (hasUnsavedMetadata && !(await confirm(UNSAVED_REMEDIATION_LEAVE_PROMPT))) return false
  await leave()
  return true
}

/**
 * Ask the AI again when a draft repeats an existing question, before giving up.
 * One near-duplicate out of ten used to discard the whole draft, and on a
 * formulaic topic (one kind of equation) that happened on most first tries.
 * Returns the first draft with no repeat; throws `failure` after `tries` drafts.
 */
export async function generateWithoutRepeats(generate, repeats, failure, tries = 3) {
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    const draft = await generate()
    if (!repeats(draft)) return draft
  }
  throw new Error(failure)
}

/** Run the editor's review → regenerate workflow and preserve the real failure message. */
export async function runReviewedAssessmentRegeneration({ stage, review, targetedEvidence, generate, onSuccess, onError, onFinally }) {
  try {
    const currentReview = review?.stage === stage ? review : null
    const generated = await generate(stage, targetedEvidence, currentReview)
    if (!generated?.questions?.length) {
      throw new Error('No assessment questions were returned. The current applied assessment is unchanged.')
    }
    await onSuccess(generated)
    return generated
  } catch (error) {
    onError(error.message || 'The assessment could not be generated. Try again when ready.')
    return null
  } finally {
    onFinally()
  }
}
