import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Search, Settings2 } from 'lucide-react'
import { GlassContainer } from '../src/components/ui/GlassContainer'
import { Card } from '../src/components/ui/Card'
import { ListRow } from '../src/components/ui/ListRow'
import { IconButton } from '../src/components/ui/IconButton'
import { Mark } from '../src/components/Mark'
import { Status } from '../src/components/Status'
import { roles } from '../src/data/models'
import { states } from '../src/data/tasks'

const meta = { title: 'Foundations/Surfaces' } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

export const Palette: Story = {
  parameters: { guide: 'Switch themes in the toolbar to compare the same tokens.' },
  render: () => (
    <Card className="example-grid">
      {[
        'canvas',
        'surface',
        'ink',
        'soft',
        'line',
        'accent',
        'blue',
        'teal',
        'coral',
        'gold',
        'violet',
        'selected',
      ].map((token) => (
        <div className="flex" key={token}>
          <span className="swatch" style={{ background: 'var(--' + token + ')' }} />
          <code>--{token}</code>
        </div>
      ))}
    </Card>
  ),
}

export const CardAndGlassContainer: Story = {
  parameters: { guide: 'Change glass to solid in the toolbar. Only the controls change material.' },
  render: () => (
    <>
      <GlassContainer className="example-bar example-row">
        <IconButton label="Find a task">
          <Search size={19} />
        </IconButton>
        <b>Studio</b>
        <IconButton label="Appearance">
          <Settings2 size={19} />
        </IconButton>
      </GlassContainer>
      <Card>
        <header>
          <h2>Release 3.6.1</h2>
          <Status state="Running" />
        </header>
        <p>Two agents are working. One task needs attention.</p>
      </Card>
    </>
  ),
}

export const ListRows: Story = {
  parameters: { guide: 'Select a role to inspect its model. The last row is disabled.' },
  render: function Rows() {
    const [role, setRole] = useState('Backend')
    return (
      <Card>
        <h2>{role} model</h2>
        <p>{role === 'Backend' ? 'GPT-5.2' : 'Sonnet 4.5'}</p>
        <ListRow
          onClick={() => setRole('Backend')}
          description="Validate worktree IDs"
          leading={<Mark role="Backend" />}
          trailing={<Status state="Running" />}
        >
          Backend
        </ListRow>
        <ListRow
          onClick={() => setRole('Frontend')}
          description="Show escalation notes"
          leading={<Mark role="Frontend" />}
        >
          Frontend
        </ListRow>
        <ListRow disabled onClick={() => setRole('QA')} leading={<Mark role="QA" />}>
          QA
        </ListRow>
      </Card>
    )
  },
}

export const AgentMarksAndStatus: Story = {
  render: () => (
    <>
      <Card className="example-row">
        {states.map((state) => (
          <Status key={state} state={state} />
        ))}
      </Card>
      <Card className="example-grid">
        {roles.map((role) => (
          <span key={role} className="flex">
            <Mark role={role} />
            {role}
          </span>
        ))}
      </Card>
    </>
  ),
}
