import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Search } from 'lucide-react'
import { Button } from '../src/components/ui/Button'
import { Card } from '../src/components/ui/Card'
import { EmptyState } from '../src/components/ui/EmptyState'
import { Notice } from '../src/components/ui/Notice'
import { Skeleton } from '../src/components/ui/Skeleton'

const meta = { title: 'Feedback/States' } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

export const Notices: Story = {
  render: function Notices() {
    const [visible, setVisible] = useState(true)
    return (
      <Card>
        {visible ? (
          <Notice onDismiss={() => setVisible(false)}>
            Backend will use Sonnet 4.5 on the next run.
          </Notice>
        ) : (
          <Button variant="link" onClick={() => setVisible(true)}>
            Show confirmation
          </Button>
        )}
        <Notice>Offline. Model changes are paused.</Notice>
        <Notice error>Could not save the choice. Allow local storage and try again.</Notice>
      </Card>
    )
  },
}

export const Empty: Story = {
  render: () => (
    <Card>
      <EmptyState title="No matching tasks" icon={<Search />}>
        <Button variant="link">Clear filters</Button>
      </EmptyState>
    </Card>
  ),
}

export const SkeletonRows: Story = {
  parameters: {
    guide: 'Reduced motion keeps the placeholder still. A single status describes all three rows.',
  },
  render: () => (
    <Card>
      <h2>Recent activity</h2>
      <Skeleton label="Loading recent activity" />
    </Card>
  ),
}
