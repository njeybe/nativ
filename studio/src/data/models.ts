export const agents = [
  'Worker',
  'Architect',
  'Project manager',
  'Verifier',
  'Explorer',
  'Researcher',
  'Documenter',
  'Triage',
] as const
export const specialties = [
  'Frontend',
  'Backend',
  'QA',
  'Security',
  'Database',
  'DevOps',
  'Flutter',
  'DB migration',
] as const
export const roles = [...agents, ...specialties] as const
export type Role = (typeof roles)[number]
export const models = [
  { name: 'GPT-5.2', provider: 'OpenAI' },
  { name: 'GPT-5 mini', provider: 'OpenAI' },
  { name: 'Sonnet 4.5', provider: 'Anthropic' },
  { name: 'Opus 4.5', provider: 'Anthropic' },
  { name: 'Haiku 4.5', provider: 'Anthropic' },
  { name: 'Gemini Pro', provider: 'Google' },
  { name: 'Gemini Flash', provider: 'Google' },
] as const
export const efforts = ['Low', 'Medium', 'High', 'Max'] as const
export type Model = (typeof models)[number]['name']
export type Effort = (typeof efforts)[number]
export type Choice = { model: Model; effort: Effort }
export type Assignments = Record<Role, Choice | null>
export const initial: Assignments = {
  Worker: { model: 'GPT-5.2', effort: 'High' },
  Architect: { model: 'Opus 4.5', effort: 'High' },
  'Project manager': { model: 'Sonnet 4.5', effort: 'High' },
  Verifier: { model: 'GPT-5.2', effort: 'High' },
  Explorer: { model: 'GPT-5 mini', effort: 'Medium' },
  Researcher: { model: 'Gemini Pro', effort: 'Medium' },
  Documenter: { model: 'Haiku 4.5', effort: 'Medium' },
  Triage: { model: 'GPT-5 mini', effort: 'Medium' },
  Frontend: { model: 'Sonnet 4.5', effort: 'High' },
  Backend: null,
  QA: { model: 'Gemini Flash', effort: 'Medium' },
  Security: null,
  Database: null,
  DevOps: null,
  Flutter: null,
  'DB migration': null,
}
export function isSubagent(role: Role) {
  return specialties.some((r) => r === role)
}

export function assignment(role: Role, choices: Assignments): Choice {
  const result = choices[role] ?? choices.Worker
  if (!result) throw new Error('Worker must have its own model')
  return result
}

export function parseChoices(value: string): Assignments {
  const stored = JSON.parse(value)
  for (const role of roles) {
    const row = stored?.[role]
    if (isSubagent(role) && row === null) continue
    if (!row || !models.some((m) => m.name === row.model) || !efforts.includes(row.effort)) {
      throw new Error('Invalid saved preferences for ' + role)
    }
  }
  return stored
}
