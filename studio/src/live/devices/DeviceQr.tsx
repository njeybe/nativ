import { renderSVG } from 'uqr'

// Black on white in both themes so phone cameras read it.
export function DeviceQr({ link, label }: { link: string; label: string }) {
  return (
    <div
      className="device-qr"
      role="img"
      aria-label={label}
      dangerouslySetInnerHTML={{
        __html: renderSVG(link, { pixelSize: 6, whiteColor: '#ffffff', blackColor: '#000000' }),
      }}
    />
  )
}
