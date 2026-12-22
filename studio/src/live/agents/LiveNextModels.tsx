import { ArrowRight } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { ListRow } from '../../components/ui/ListRow'
import { RoleMark } from '../RoleMark'
import { inheritedRoles, label, settingFor } from '../summary'
import type { View } from '../view'

// Shows only the assignments future runs will use, never a model from a past or current run.
export function LiveNextModels({ view, canEdit }: { view: View; canEdit: boolean }) {
  const { data, navigate, open } = view
  const worker = settingFor('worker', data.roles)
  const inherited = inheritedRoles(data)
  return (
    <Card className="next-models">
      <header>
        <h2>Next run models</h2>
        {canEdit && (
          <Button variant="link" onClick={() => navigate('Models')}>
            Manage <ArrowRight size={16} />
          </Button>
        )}
      </header>
      {data.roles.map((setting) => (
        <ListRow
          key={setting.role}
          leading={<RoleMark role={setting.role} />}
          trailing={<small>{setting.model ?? 'Provider default'}</small>}
          onClick={() => open({ kind: 'model', role: setting.role })}
        >
          <b>{label(setting.role)}</b>
        </ListRow>
      ))}
      {inherited.map((role) => (
        <ListRow
          key={role}
          leading={<RoleMark role={role} />}
          trailing={
            <small>
              <span className="inherited">Inherited</span>
              {worker?.model ?? 'Provider default'}
            </small>
          }
          onClick={() => open({ kind: 'model', role: 'worker' })}
        >
          <b>{label(role)}</b>
        </ListRow>
      ))}
    </Card>
  )
}
