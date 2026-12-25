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
