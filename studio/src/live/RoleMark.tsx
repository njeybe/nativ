import { Mark } from '../components/Mark'
import { roles } from '../data/models'
import { label } from './summary'

export function RoleMark({ role }: { role: string }) {
  const mark = roles.find((item) => item.toLowerCase() === label(role).toLowerCase())
  return <Mark role={mark ?? 'Worker'} />
}
