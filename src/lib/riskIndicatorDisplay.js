/** Format a prediction input for teachers without changing the raw model value. */
export function formatRiskIndicator(key, value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'Not enough recorded data'
  if (key === 'attendance_rate' || key === 'missing_work_rate') return `${(value * 100).toFixed(2)}%`
  if (key === 'attendance_trend') {
    const points = value * 100
    return `${points >= 0 ? '+' : ''}${points.toFixed(2)} pp`
  }
  if (key === 'quiz_trend') return `${value >= 0 ? '+' : ''}${value.toFixed(2)} pp`
  return String(value)
}
