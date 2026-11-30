import { describe, expect, it } from 'vitest'
import { shuffleGeneratedOptions } from './generatedOptionOrder'

describe('shuffleGeneratedOptions', () => {
  it('shuffles ordinary choices while keeping each answer marker attached to its choice', () => {
    const source = [
      { text: 'A', correct: true },
      { text: 'B', correct: false },
      { text: 'C', correct: false },
      { text: 'D', correct: false },
    ]
    const shuffled = shuffleGeneratedOptions('Which result is correct?', source, () => 0)

    expect(shuffled.map((option) => option.text)).not.toEqual(source.map((option) => option.text))
    expect(shuffled.filter((option) => option.correct).map((option) => option.text)).toEqual(['A'])
    expect(source.map((option) => option.text)).toEqual(['A', 'B', 'C', 'D'])
  })

  it.each([
    ['Which choice is both A and C?', [{ text: 'Option 1' }, { text: 'Option 2' }]],
    ['Which statement is true?', [{ text: 'All of the above' }, { text: 'Neither statement' }]],
    ['Which statements I and III are correct?', [{ text: 'Statement I only' }, { text: 'Statement II only' }]],
    ['Which answer is correct?', [{ text: 'I and III only' }, { text: 'II and IV only' }]],
    ['Which answer is correct?', [{ text: 'Option IV' }, { text: 'Option II' }]],
  ])('preserves the order of position-dependent wording', (text, options) => {
    expect(shuffleGeneratedOptions(text, options, () => 0)).toEqual(options)
  })

  it('leaves a single choice unchanged', () => {
    const only = [{ text: 'Only choice', correct: true }]
    expect(shuffleGeneratedOptions('Pick one', only, () => 0)).toEqual(only)
  })
})
