import { Button, type ButtonProps } from './Button'

type Props = Omit<ButtonProps, 'aria-label'> & { label: string }

export function IconButton({ label, className = '', ...props }: Props) {
  return <Button {...props} className={'icon-button ' + className} aria-label={label} />
}
