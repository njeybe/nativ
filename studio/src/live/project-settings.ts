export type ProjectSetting = {
  key: string
  label: string
  min: number
  max: number
  step: number
  unit: string
  help: string
}

// Ranges match the Core settings schema, so a value that passes here is accepted by Core.
export const PROJECT_SETTINGS: readonly ProjectSetting[] = [
  { key: 'queue.concurrency', label: 'Parallel tasks', min: 1, max: 8, step: 1, unit: 'tasks',
    help: 'How many tasks the plan runs at the same time.' },
  { key: 'checks.timeoutSeconds', label: 'Check timeout', min: 10, max: 3600, step: 10,
    unit: 'seconds', help: 'How long one check command may run before it fails.' },
  { key: 'checks.fullSuiteGateSeconds', label: 'Full suite gate', min: 10, max: 3600, step: 10,
    unit: 'seconds', help: 'The longest a full test suite may take at the task gate.' },
  { key: 'checks.archiveSuiteMinutes', label: 'Archive suite limit', min: 1, max: 240, step: 1,
    unit: 'minutes', help: 'The longest the suite may run when a milestone is archived.' },
  { key: 'review.timeoutSeconds', label: 'Review timeout', min: 10, max: 3600, step: 10,
    unit: 'seconds', help: 'How long one review may run before it is stopped.' },
  { key: 'benchmarks.minRate', label: 'Benchmark minimum rate', min: 1, max: 1000, step: 1,
    unit: 'percent', help: 'The lowest rate a benchmark may reach before it is flagged.' },
  { key: 'benchmarks.fewTasks', label: 'Few tasks cutoff', min: 1, max: 1000, step: 1,
    unit: 'tasks', help: 'Below this many tasks a benchmark is shown as too small to trust.' },
  { key: 'activity.retainDays', label: 'Keep activity', min: 1, max: 3650, step: 1, unit: 'days',
    help: 'How long the activity log is kept.' },
  { key: 'activity.retainMegabytes', label: 'Activity size limit', min: 1, max: 100000, step: 1,
    unit: 'MB', help: 'The most disk space the activity log may use.' },
]

export function projectSetting(key: string) {
  return PROJECT_SETTINGS.find((setting) => setting.key === key)
}

/** Returns an error message for a value outside its definition, or null when it is valid. */
export function settingError(setting: ProjectSetting, value: unknown) {
  const whole = Number.isInteger(value)
  if (whole && (value as number) >= setting.min && (value as number) <= setting.max) return null
  return setting.label + ' must be a whole number from ' + setting.min + ' to ' + setting.max + '.'
}
