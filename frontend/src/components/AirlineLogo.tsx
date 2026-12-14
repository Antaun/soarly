import { useEffect, useState } from 'react'

interface AirlineLogoProps {
  code: string
  name?: string
  size?: 'sm' | 'md' | 'lg'
  className?: string
}

export function AirlineLogo({
  code,
  name,
  size = 'md',
  className = '',
}: AirlineLogoProps) {
  const cleanCode = code.trim().toUpperCase()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setFailed(false)
  }, [cleanCode])

  const boxSize =
    size === 'sm'
      ? 'h-6 w-6 rounded-lg p-0.5'
      : size === 'lg'
        ? 'h-12 w-12 rounded-2xl p-1.5'
        : 'h-9 w-9 rounded-xl p-1'
  const textSize =
    size === 'sm' ? 'text-[10px]' : size === 'lg' ? 'text-xs' : 'text-[11px]'

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden border border-[var(--border-subtle)] bg-white ${boxSize} ${className}`}
      title={name || cleanCode}
    >
      {cleanCode && !failed ? (
        <img
          src={`https://www.gstatic.com/flights/airline_logos/70px/${encodeURIComponent(cleanCode)}.png`}
          alt={name ? `${name} logo` : `${cleanCode} logo`}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-contain"
        />
      ) : (
        <span className={`font-medium text-[var(--ink-secondary)] tabular-nums ${textSize}`}>
          {cleanCode || 'AIR'}
        </span>
      )}
    </span>
  )
}

interface AirlineLogoGroupProps {
  codes: string[]
  names?: string[]
  size?: 'sm' | 'md' | 'lg'
  className?: string
}

export function AirlineLogoGroup({
  codes,
  names = [],
  size = 'md',
  className = '',
}: AirlineLogoGroupProps) {
  const uniqueCodes = Array.from(
    new Set(codes.map((c) => c.trim().toUpperCase()).filter(Boolean)),
  ).slice(0, 2)

  if (uniqueCodes.length === 0) {
    return <AirlineLogo code="" name={names[0]} size={size} className={className} />
  }

  if (uniqueCodes.length === 1) {
    return <AirlineLogo code={uniqueCodes[0]} name={names[0]} size={size} className={className} />
  }

  return (
    <span className="inline-flex shrink-0 items-center -space-x-2">
      {uniqueCodes.map((code, idx) => (
        <AirlineLogo
          key={code}
          code={code}
          name={names[idx]}
          size={size}
          className={`ring-2 ring-white ${className}`}
        />
      ))}
    </span>
  )
}
