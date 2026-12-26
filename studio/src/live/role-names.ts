import { label } from './summary.ts'

export interface Job {
  name: string
  purpose: string
}

// Plain job names and purposes, the same words on the Agents and Models pages.
const jobs: Record<string, Job> = {
  architect: { name: 'Architect', purpose: 'Designs the contracts the work must follow.' },
  pm: { name: 'Project manager', purpose: 'Plans the order of work and checks progress.' },
  main: { name: 'Project manager', purpose: 'Plans the order of work and checks progress.' },
  worker: { name: 'Builder', purpose: 'Makes the changes for one task.' },
  frontend: { name: 'Designer', purpose: 'Builds the screens and what people see.' },
  backend: { name: 'Developer', purpose: 'Builds the data and server work.' },
  verifier: { name: 'Checker', purpose: 'Checks finished work against its criteria.' },
  qa: { name: 'Tester', purpose: 'Tries the work as a customer would.' },
  'qa-tester': { name: 'Tester', purpose: 'Tries the work as a customer would.' },
  explorer: { name: 'Explorer', purpose: 'Reports what already exists in the project.' },
  researcher: { name: 'Researcher', purpose: 'Looks up information and reports what it finds.' },
  documenter: { name: 'Writer', purpose: 'Updates the written guides after a milestone passes.' },
}

const unwritten = 'The team has not written this in plain words yet.'

export function jobOf(role: string): Job {
  return jobs[role] ?? { name: label(role), purpose: unwritten }
}
