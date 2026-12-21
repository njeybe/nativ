export function Ribbons() {
  return (
    <svg className="ribbons" viewBox="0 0 420 194" preserveAspectRatio="none" fill="none" aria-hidden>
      {[0, 1].map((i) => (
        <g key={i} stroke={i ? 'var(--blue)' : 'var(--violet)'} strokeWidth="2.2">
          {Array.from({ length: 22 }, (_, n) => {
            const x = i ? -30 : -106,
              y = i ? 225 : 165,
              dx = n * 6,
              bend = i ? 168 : 230
            return (
              <path
                key={n}
                d={`M${x - dx} ${y + dx * 0.25} C${x + 190 - dx} ${y - bend},${x + 310 + dx * 0.4} ${y + 90 - dx},${x + 610} ${y - 120 - dx * 0.5}`}
              />
            )
          })}
        </g>
      ))}
    </svg>
  )
}
