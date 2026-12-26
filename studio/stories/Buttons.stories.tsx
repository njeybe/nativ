import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Check, Search, X } from 'lucide-react'
import { Button } from '../src/components/ui/Button'
import { Card } from '../src/components/ui/Card'
import { IconButton } from '../src/components/ui/IconButton'
import { ChoiceGroup } from '../src/components/ui/ChoiceGroup'

const efforts = ['Low', 'Medium', 'High', 'Max'] as const
type Effort = (typeof efforts)[number]

const meta = {
  title: 'Controls/Buttons',
  component: Button,
  argTypes: {
    variant: { control: 'select', options: ['plain', 'primary', 'secondary', 'link', 'glass'] },
    children: { control: 'text' },
    disabled: { control: 'boolean' },
    loading: { control: 'boolean' },
  },
  args: { variant: 'primary', children: 'Save for future runs', disabled: false, loading: false },
} satisfies Meta<typeof Button>
export default meta
type Story = StoryObj<typeof meta>

export const Primary: Story = {}
export const HoverAndKeyboardFocus: Story = {
  parameters: { guide: 'Hover over a control, then press Tab and Shift+Tab to compare its focus ring.' },
  render: () => (
    <>
      <Button variant="primary">
        Save for future runs <Check size={18} />
      </Button>
      <Button variant="secondary">Change model</Button>
      <div className="example-row">
        <Button variant="link">View runs</Button>
        <IconButton label="Search" variant="glass">
          <Search size={18} />
        </IconButton>
        <IconButton label="Close">
          <X size={18} />
        </IconButton>
      </div>
    </>
  ),
}
export const Disabled: Story = { args: { disabled: true } }
export const Loading: Story = { args: { loading: true, children: 'Saving choice' } }
export const ChoiceGroups: Story = {
  render: function Groups() {
    const [group, setGroup] = useState<'Agents' | 'Subagents'>('Agents')
    const [effort, setEffort] = useState<Effort>('Medium')
    return (
      <Card className="example-stack">
        <ChoiceGroup
          compact
          label="Role group"
          options={['Agents', 'Subagents'] as const}
          value={group}
          onChange={setGroup}
        />
        <ChoiceGroup label="Effort" options={efforts} value={effort} onChange={setEffort} />
        <ChoiceGroup
          label="Inherited effort"
          disabled
          options={efforts}
          value={effort}
          onChange={setEffort}
        />
      </Card>
    )
  },
}
