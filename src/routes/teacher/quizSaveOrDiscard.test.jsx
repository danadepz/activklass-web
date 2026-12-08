/**
 * The Save as Draft / Discard popup for a quiz that was just created (owner
 * request 2026-12-07), and the wiring that makes each way of creating a quiz
 * arm it. The wiring checks read the source, as the other editor tests do:
 * the editor's listeners cannot be fired without a DOM library.
 */
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import SaveOrDiscardQuizDialog from './SaveOrDiscardQuizDialog'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const editor = read('./quizzes.$quizId.jsx')
const list = read('./quizzes.jsx')
const scaffolds = read('./classes/$classId/scaffolds.jsx')

const noop = () => {}

describe('the popup', () => {
  const html = renderToStaticMarkup(
    <SaveOrDiscardQuizDialog open onSave={noop} onDiscard={noop} onStay={noop} />,
  )

  it('asks to save the quiz as a draft or discard it', () => {
    expect(html).toContain('Save This Quiz?')
    expect(html).toContain('Save as Draft')
    expect(html).toContain('Discard')
    expect(html).toContain('Keep Editing')
  })

  it('says what each choice does', () => {
    expect(html).toMatch(/not in your drafts yet/i)
    expect(html).toMatch(/Discard deletes it/i)
  })

  it('names no AI vendor', () => {
    expect(html).not.toMatch(/anthropic|claude|openai|gpt|gemini/i)
  })

  it('locks the buttons while a choice is being carried out', () => {
    const busy = renderToStaticMarkup(
      <SaveOrDiscardQuizDialog open busy="discard" onSave={noop} onDiscard={noop} onStay={noop} />,
    )
    expect(busy).toContain('Discarding…')
    expect((busy.match(/disabled=""/g) ?? []).length).toBe(3)
  })

  it('renders nothing when closed', () => {
    expect(renderToStaticMarkup(
      <SaveOrDiscardQuizDialog open={false} onSave={noop} onDiscard={noop} onStay={noop} />,
    )).toBe('')
  })
})

describe('every way of creating a quiz arms it', () => {
  it('Generate Quiz with AI opens the editor as a new quiz and defers the bank save', () => {
    expect(list).toMatch(/navigate\(`\/teacher\/quizzes\/\$\{quizId\}`, \{ state: newQuizState\(bank\) \}\)/)
    // The bank copy waits for the teacher to keep the quiz, so Discard leaves
    // nothing behind in the Quiz Bank.
    expect(list).not.toContain('sourceQuizId: quizId')
  })

  it('Create Quiz opens the editor as a new quiz', () => {
    expect(list).toMatch(/navigate\(`\/teacher\/quizzes\/\$\{quizId\}`, \{ state: newQuizState\(\) \}\)/)
  })

  // Scaffolds is not a third door: its only buildPack caller passes a plan,
  // and a plan's assessments go to the server's remediation workflow, not to
  // `quizzes`. Opening one of those in the editor must not ask Save or Discard.
  it('Scaffolds opens existing quizzes, never as new ones', () => {
    expect(scaffolds).not.toContain('newQuizState')
  })
})

describe('the editor', () => {
  it('arms both leave guards for a new quiz as well as for unsaved edits', () => {
    expect(editor).toContain('leaveGuardMode({ dirty, unconfirmed })')
    expect(editor).toContain("if (guardMode === 'save-or-discard')")
    expect(editor).toContain('<SaveOrDiscardQuizDialog')
  })

  it('keeps the quiz once the teacher saves or publishes it', () => {
    const saveFn = editor.slice(editor.indexOf('async function save()'), editor.indexOf('function refusePublish'))
    expect(saveFn).toContain('confirmNewQuiz(')
    const publishFn = editor.slice(editor.indexOf('async function handleConfirmPublish'), editor.indexOf('const [removeDraft'))
    expect(publishFn).toContain('confirmNewQuiz(')
  })

  it('Discard deletes the quiz and its answer key', () => {
    const discardFn = editor.slice(editor.indexOf('async function discardAndLeave'), editor.indexOf('async function discardAndLeave') + 800)
    expect(discardFn).toContain('deleteQuizWithKey(quiz.id)')
  })
})
