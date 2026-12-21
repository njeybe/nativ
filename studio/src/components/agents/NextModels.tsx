import { ArrowRight } from 'lucide-react'
import { assignment, type Role } from '../../data/models'
import type { Studio } from '../../studio'
import { Mark } from '../Mark'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { ListRow } from '../ui/ListRow'

export function NextModels({ roles, studio }: { roles: Role[]; studio: Studio }) {
  const listedRoles: Role[] = roles.length ? roles : ['Worker']
  return (
    <Card className="next-models">
      <header>
        <h2>Next run models</h2>
        <Button variant="link" onClick={() => studio.navigate('Models')}>
          {studio.locked ? 'View all' : 'Manage'} <ArrowRight size={16} />
        </Button>
      </header>
      {listedRoles.map((role) => (
        <ListRow
          key={role}
          leading={<Mark role={role} />}
          trailing={
            <small>
              {!studio.choices[role] && <span className="inherited">Inherited</span>}
              {assignment(role, studio.choices).model}
            </small>
          }
          onClick={() => studio.edit(role)}
        >
          <b>{role}</b>
        </ListRow>
      ))}
      {!roles.length && (
        <p>Subagents without a custom model use the Worker default on their next run.</p>
      )}
    </Card>
  )
}
