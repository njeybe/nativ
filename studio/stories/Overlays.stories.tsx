import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Button } from '../src/components/ui/Button'
import { Dialog } from '../src/components/ui/Dialog'
import { Sheet } from '../src/components/ui/Sheet'

const meta = { title: 'Overlays/Focus and dismissal' } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

export const PreferencesDialog: Story = {
  parameters: {
    guide: 'Open the dialog, then press Escape or select Done. Focus returns to the button.',
  },
  render: function Preferences() {
    const [open, setOpen] = useState(false)
    const close = () => setOpen(false)
    return (
      <>
        <Button variant="secondary" onClick={() => setOpen(true)}>
          Open dialog
        </Button>
        {open && (
          <Dialog labelledBy="preferences-heading" onClose={close}>
            <div className="example-dialog">
              <h2 id="preferences-heading">Studio preferences</h2>
              <p>Demo settings stay on this device.</p>
              <Button variant="primary" onClick={close}>
                Done
              </Button>
            </div>
          </Dialog>
        )}
      </>
    )
  },
}

export const MobileSheet: Story = {
  parameters: {
    guide: 'Try a viewport up to 680 pixels wide. Swipe right to return, or use Back or Escape.',
  },
  render: function Details() {
    const [open, setOpen] = useState(false)
    const close = () => setOpen(false)
    return (
      <>
        <Button variant="secondary" onClick={() => setOpen(true)}>
          Open sheet
        </Button>
        {open && (
          <Sheet labelledBy="sheet-heading" backLabel="Back" onBack={close} onClose={close}>
            <div className="detail">
              <h2 id="sheet-heading">Model assignment</h2>
              <p>The current run keeps its recorded model.</p>
            </div>
          </Sheet>
        )}
      </>
    )
  },
}
