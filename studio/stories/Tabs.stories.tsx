import type { Meta, StoryObj } from '@storybook/react-vite'
import { Card } from '../src/components/ui/Card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../src/components/ui/shadcn/Tabs'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '../src/components/ui/shadcn/Tooltip'

const meta = {
  title: 'Controls/Tabs and tooltips',
  parameters: {
    guide: 'Focus a tab for its description. Use the left and right arrows to change panels.',
  },
} satisfies Meta
export default meta

function Example({ variant }: { variant: 'default' | 'line' }) {
  return (
    <Card>
      <Tabs defaultValue="activity">
        <TooltipProvider>
          <TabsList variant={variant} aria-label="Project updates">
            <Tooltip>
              <TooltipTrigger asChild>
                <TabsTrigger value="activity">Recent activity</TabsTrigger>
              </TooltipTrigger>
              <TooltipContent>Latest run events</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <TabsTrigger value="queue">Up next</TabsTrigger>
              </TooltipTrigger>
              <TooltipContent>Tasks waiting to start</TooltipContent>
            </Tooltip>
          </TabsList>
        </TooltipProvider>
        <TabsContent value="activity">
          <p>Backend started worktree tests.</p>
        </TabsContent>
        <TabsContent value="queue">
          <p>Three tasks are waiting to start.</p>
        </TabsContent>
      </Tabs>
    </Card>
  )
}

type Story = StoryObj<typeof meta>
export const Underline: Story = { render: () => <Example variant="line" /> }
export const Inset: Story = { render: () => <Example variant="default" /> }
