import { efforts, type Effort } from '../../data/models'

export function EffortLevel({ effort }: { effort: Effort }) {
  const level = efforts.indexOf(effort)
  return (
    <span className="effort-level">
      <span aria-hidden="true">
        {efforts.map((item, index) => (
          <i key={item} data-filled={index <= level} />
        ))}
      </span>
      {effort}
    </span>
  )
}
