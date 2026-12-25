import type { ComponentProps } from 'react'

type Props = ComponentProps<'div'> & { as?: 'aside' | 'div' }

export function GlassContainer({ as: Element = 'div', className = '', ...props }: Props) {
  return <Element {...props} className={('glass ' + className).trim()} />
}
