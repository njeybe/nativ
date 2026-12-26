import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Moon, Search } from 'lucide-react'
import { Card } from '../src/components/ui/Card'
import { Input } from '../src/components/ui/Input'
import { Select } from '../src/components/ui/Select'
import { Switch } from '../src/components/ui/Switch'

// Sample options for the form fields; they are not the app's model list.
const models = [
  { name: 'GPT-5.2', provider: 'OpenAI' },
  { name: 'GPT-5 mini', provider: 'OpenAI' },
  { name: 'Sonnet 4.5', provider: 'Anthropic' },
  { name: 'Opus 4.5', provider: 'Anthropic' },
  { name: 'Haiku 4.5', provider: 'Anthropic' },
  { name: 'Gemini Pro', provider: 'Google' },
]

const meta = { title: 'Controls/Form fields' } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

export const InputAndSelect: Story = {
  render: () => (
    <Card className="example-stack">
      <Input
        label="Find a task or agent"
        type="search"
        icon={<Search size={18} />}
        help="Search by number, title or role."
        placeholder="Task or agent"
      />
      <Select label="Provider and model" help="Changes apply to future runs.">
        {models.map(({ provider, name }) => (
          <option key={name}>
            {provider} · {name}
          </option>
        ))}
      </Select>
      <Select label="Timeline duration" layout="inline">
        <option>15 min</option>
        <option>30 min</option>
      </Select>
    </Card>
  ),
}

export const Switches: Story = {
  parameters: {
    guide:
      'Tap the label or use Space while the switch has focus. The model follows the Worker default until you turn inheritance off.',
  },
  render: function Switches() {
    const [dark, setDark] = useState(true)
    const [inherit, setInherit] = useState(false)
    return (
      <Card className="example-stack">
        <Switch label="Dark mode" icon={<Moon size={18} />} checked={dark} onChange={setDark} />
        <Switch
          label="Use Worker default"
          help="GPT-5.2 · High effort"
          checked={inherit}
          onChange={setInherit}
        />
        <Select
          label="Model"
          disabled={inherit}
          key={String(inherit)}
          defaultValue={inherit ? 'GPT-5.2' : 'Sonnet 4.5'}
        >
          <option>GPT-5.2</option>
          <option>Sonnet 4.5</option>
        </Select>
      </Card>
    )
  },
}

export const ReadOnlyAndDisabled: Story = {
  render: () => (
    <Card className="example-stack">
      <Input
        label="This run"
        value="GPT-5.2"
        readOnly
        help="You can still select and copy this value."
      />
      <Select label="Next run" disabled>
        <option>GPT-5.2</option>
      </Select>
      <Switch
        label="Use Worker default"
        checked
        disabled
        onChange={() => {}}
        help="Read-only. To change models, run nativ studio in a terminal."
      />
    </Card>
  ),
}

export const ValidationErrors: Story = {
  parameters: { guide: 'Fill in the task number and select a model to clear the field errors.' },
  render: function Validation() {
    const [task, setTask] = useState('')
    const [model, setModel] = useState('')
    return (
      <Card className="example-stack">
        <Input
          label="Task number"
          value={task}
          onChange={(e) => setTask(e.target.value)}
          help="Use the digits after the number sign."
          error={/^\d+$/.test(task) ? undefined : 'Enter a task number using digits only.'}
        />
        <Select
          label="Model"
          value={model}
          onChange={(e) => setModel(e.target.value)}
          error={model ? undefined : 'Choose a model for the next run.'}
        >
          <option value="">Choose a model</option>
          {models.map(({ name }) => (
            <option key={name}>{name}</option>
          ))}
        </Select>
      </Card>
    )
  },
}
