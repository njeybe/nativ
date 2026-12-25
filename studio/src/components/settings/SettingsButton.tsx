import { Settings } from 'lucide-react'
import { IconButton } from '../ui/IconButton'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/shadcn/Tooltip'

interface Props {
  open: boolean
  toggle: () => void
  mobile?: boolean
}

export function SettingsButton({ open, toggle, mobile }: Props) {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <IconButton
            className="settings-entry"
            label="Settings"
            onClick={toggle}
            variant={mobile ? 'glass' : 'plain'}
            aria-current={open ? 'page' : undefined}
            aria-keyshortcuts="Control+, Meta+,"
          >
            <Settings size={19} />
          </IconButton>
        </TooltipTrigger>
        <TooltipContent side={mobile ? 'bottom' : 'right'}>Settings</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
