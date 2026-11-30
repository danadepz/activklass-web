/** Question text linked to a remediation, including the stage being regenerated. */
export function remediationAssessmentStems(plan, quizzes = []) {
  if (!plan) return []
  const ids = new Set([
    plan.guided_practice_quiz_id,
    plan.independent_practice_quiz_id,
    plan.recommended_quiz_id,
  ].filter(Boolean))
  return [...ids].flatMap((id) => {
    const quiz = quizzes.find((item) => item.id === id)
    return (quiz?.questions ?? [])
      .map((question) => String(question.text ?? '').trim())
      .filter(Boolean)
  })
}
