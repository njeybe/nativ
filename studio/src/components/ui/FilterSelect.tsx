import { ChevronDown, ListFilter } from 'lucide-react'
import type { ComponentProps } from 'react'
import { Select } from './Select'

export function FilterSelect(props: Omit<ComponentProps<typeof Select>, 'layout'>) {
  return (
    <div className="dashboard-filter">
      <ListFilter size={17} />
      <Select layout="hiddenLabel" {...props} />
      <ChevronDown size={15} />
    </div>
  )
}
