const roman = '(?:I|II|III|IV|V|VI|VII|VIII|IX|X)'
const positionDependentPattern = new RegExp(
  `\\b(?:all|none|both)\\s+of\\s+the\\s+above\\b|\\b(?:first|last|next|previous)\\s+(?:option|choice|answer)\\b|\\b(?:option|choice|answer)\\s+[A-Z1-9]\\b|\\b[A-D]\\s+and\\s+[A-D]\\b|\\b(?:statement|option|choice|answer)\\s+${roman}\\b|\\b${roman}(?:\\s*,\\s*${roman})*(?:\\s*,?\\s+(?:and|or)\\s+${roman})\\b`,
  'i',
)

export function shuffleGeneratedOptions(questionText, options, random = Math.random) {
  const result = [...(options ?? [])]
  if (result.length < 2 || positionDependentPattern.test(String(questionText ?? ''))) return result
  if (result.some((option) => positionDependentPattern.test(String(option?.text ?? '')))) return result
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1))
    ;[result[index], result[swapIndex]] = [result[swapIndex], result[index]]
  }
  return result
}
