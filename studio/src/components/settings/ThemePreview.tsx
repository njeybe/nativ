import { type Scheme } from './useAppearance'

export function ThemePreview({ scheme }: { scheme: Scheme }) {
  const variants = scheme === 'System' ? (['Dark', 'Light'] as const) : [scheme]
  return (
    <span className="theme-preview" aria-hidden="true">
      {variants.map((variant) => (
        <svg key={variant} className={'preview-' + variant} viewBox="0 0 160 102" fill="none">
          <rect width="160" height="102" fill="var(--preview-canvas)" />
          <g fill="var(--preview-panel)" stroke="var(--preview-edge)">
            <rect x="9" y="9" width="31" height="84" rx="7" />
            <rect x="48" y="27" width="62" height="66" rx="6" />
            <rect x="116" y="27" width="35" height="40" rx="6" />
            <rect x="116" y="73" width="35" height="20" rx="5" />
            <rect x="116" y="11" width="35" height="8" rx="4" />
          </g>
          <g fill="var(--preview-ink)">
            <rect x="16" y="16" width="16" height="3" rx="1.5" />
            <rect x="48" y="12" width="34" height="5" rx="2.5" />
            <rect x="55" y="34" width="25" height="3" rx="1.5" />
          </g>
          <rect x="13" y="26" width="23" height="9" rx="3" fill="var(--preview-line)" />
          <path d="M18 30.5h10" stroke="var(--blue)" strokeWidth="2.5" strokeLinecap="round" />
          <path
            d="M18 42h14M18 51h11M18 60h12M18 69h14M123 85h20"
            stroke="var(--preview-line)"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          <circle cx="17" cy="85" r="2" fill="var(--teal)" />
          <g strokeWidth="3.5">
            <circle cx="133.5" cy="47" r="10" stroke="var(--preview-line)" />
            <circle
              cx="133.5"
              cy="47"
              r="10"
              stroke="var(--teal)"
              strokeDasharray="38 63"
              transform="rotate(-90 133.5 47)"
            />
            <circle
              cx="133.5"
              cy="47"
              r="10"
              stroke="var(--blue)"
              strokeDasharray="9 63"
              transform="rotate(141 133.5 47)"
            />
          </g>
          <rect x="123" y="79" width="13" height="2.5" rx="1.25" fill="var(--gold)" />
          {['blue', 'violet', 'teal'].map((tone, index) => (
            <g key={tone} transform={'translate(0 ' + index * 15 + ')'}>
              <circle cx="58" cy="49" r="3" fill={'var(--' + tone + ')'} />
              <rect
                x="66"
                y="45.5"
                width={index === 1 ? 17 : 25}
                height="2.5"
                rx="1.25"
                fill="var(--preview-ink)"
              />
              <rect
                x="66"
                y="51"
                width={index === 1 ? 29 : 21}
                height="2.5"
                rx="1.25"
                fill="var(--preview-line)"
              />
            </g>
          ))}
        </svg>
      ))}
    </span>
  )
}
