import { Card } from '../components/ui/Card'
import { ListRow } from '../components/ui/ListRow'
import { EmptyState } from '../components/ui/EmptyState'
import { RoleMark } from './RoleMark'
import { describe, label, inheritedRoles } from './summary'
import type { View } from './view'

export function LiveModels({ view, canEdit }: { view: View; canEdit: boolean }) {
  const { data, open } = view
  if (!data.roles.length)
    return (
      <Card>
        <EmptyState title="Model settings unavailable">
          <p>Check the provider connection on the host.</p>
        </EmptyState>
      </Card>
    )
  const inherited = inheritedRoles(data)
  return (
    <Card className="models">
      <header>
        <h2>Future runs</h2>
        <small>{canEdit ? 'Owner' : 'View only'}</small>
      </header>
      <div className="model-list">
        {data.roles.map((role) => (
          <ListRow
            key={role.role}
            leading={<RoleMark role={role.role} />}
            description={describe(role)}
            onClick={() => open({ kind: 'model', role: role.role })}
          >
            <b>{label(role.role)}</b>
          </ListRow>
        ))}
      </div>
      {inherited.length > 0 && (
        <>
          <h3>Inherited assignments</h3>
          <p>Core routes these specialties through Worker. Changes apply to all of them.</p>
          <div className="model-list">
            {inherited.map((role) => (
              <ListRow
                key={role}
                leading={<RoleMark role={role} />}
                trailing={<small>Worker</small>}
                description={data.roles.find((s) => s.role === 'worker')?.model ?? 'Provider default'}
                onClick={() => open({ kind: 'model', role: 'worker' })}
              >
                <b>{label(role)}</b>
              </ListRow>
            ))}
          </div>
        </>
      )}
    </Card>
  )
}
