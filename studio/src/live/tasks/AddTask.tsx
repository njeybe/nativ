import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'

const command = 'nativ task add "Task title"'

export function AddTask() {
  const [open, setOpen] = useState(false)
  const [feedback, setFeedback] = useState('')

  async function copy() {
    try {
      await navigator.clipboard.writeText(command)
      setFeedback('Command copied.')
    } catch {
      setFeedback('Select the command above and copy it manually.')
    }
  }

  function show() {
    setFeedback('')
    setOpen(true)
  }

  return (
    <>
      <Button variant="secondary" className="add-task" onClick={show}>
        <Plus size={17} />
        Add task
      </Button>
      {open && (
        <Dialog label="Add task" onClose={() => setOpen(false)}>
          <div className="card" style={{ maxWidth: '26rem' }}>
            <h2>Add task</h2>
            <p>
              Ask the architect to plan the task, or run this command in the terminal. Replace the
              title first.
            </p>
            <p>
              <code style={{ userSelect: 'all' }}>{command}</code>
            </p>
            <div className="flex" style={{ flexWrap: 'wrap' }}>
              <Button variant="secondary" onClick={copy}>
                Copy command
              </Button>
              <Button onClick={() => setOpen(false)}>Done</Button>
            </div>
            <small role="status">{feedback}</small>
          </div>
        </Dialog>
      )}
    </>
  )
}
