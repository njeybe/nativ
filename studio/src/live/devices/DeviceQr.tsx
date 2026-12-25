import { encode } from 'uqr'

const quietZone = 4

// Black on white in both themes so phone cameras read it.
function modulePath(rows: boolean[][]) {
  return rows
    .flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : [])))
    .join('')
}

export function DeviceQr({ link, label }: { link: string; label: string }) {
  const { size, data } = encode(link)
  const view = size + quietZone * 2
  return (
    <div className="device-qr">
      <svg
        role="img"
        aria-label={label}
        viewBox={`${-quietZone} ${-quietZone} ${view} ${view}`}
        shapeRendering="crispEdges"
      >
        <rect x={-quietZone} y={-quietZone} width={view} height={view} fill="#ffffff" />
        <path d={modulePath(data)} fill="#000000" />
      </svg>
    </div>
  )
}
