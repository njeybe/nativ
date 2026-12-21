import {
  BadgeCheck,
  BookOpen,
  Bot,
  ClipboardList,
  CloudCog,
  Database,
  DatabaseZap,
  DraftingCompass,
  FileText,
  FlaskConical,
  ListFilter,
  PanelsTopLeft,
  ScanSearch,
  Server,
  ShieldCheck,
  Smartphone,
  type LucideIcon,
} from 'lucide-react'
import type { Role } from '../data/models'

type Tone = 'violet' | 'blue' | 'clay' | 'green' | 'amber'

const marks = {
  Worker: [Bot, 'violet'],
  Architect: [DraftingCompass, 'blue'],
  'Project manager': [ClipboardList, 'clay'],
  Verifier: [BadgeCheck, 'green'],
  Explorer: [ScanSearch, 'amber'],
  Researcher: [BookOpen, 'blue'],
  Documenter: [FileText, 'violet'],
  Triage: [ListFilter, 'green'],
  Frontend: [PanelsTopLeft, 'violet'],
  Backend: [Server, 'blue'],
  QA: [FlaskConical, 'clay'],
  Security: [ShieldCheck, 'green'],
  Database: [Database, 'blue'],
  DevOps: [CloudCog, 'amber'],
  Flutter: [Smartphone, 'violet'],
  'DB migration': [DatabaseZap, 'green'],
} satisfies Record<Role, [LucideIcon, Tone]>

export function Mark({ role }: { role: Role }) {
  const [Icon, tone] = marks[role]
  return (
    <span className={'mark ' + tone} aria-hidden="true">
      <Icon strokeWidth={1.85} />
    </span>
  )
}
