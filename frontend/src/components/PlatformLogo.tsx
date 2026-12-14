import { useEffect, useState } from 'react'
import { AirlineLogo } from './AirlineLogo'

interface PlatformLogoProps {
  name: string
  domain?: string | null
  isAirlineDirect?: boolean
  airlineCode?: string
  size?: 'sm' | 'md'
  className?: string
}

/**
 * Verified favicon domains known to return HTTP 200 PNG/JPEG on Google's favicon service,
 * avoiding 404 console errors for regional subdomains like gl.travomint.ae or bare mytrip.com.
 */
const KNOWN_VENDOR_DOMAINS: Record<string, string> = {
  mytrip: 'www.mytrip.com',
  travomint: 'travomint.ae',
  easemytrip: 'easemytrip.com',
  wego: 'wego.com',
  skyscanner: 'skyscanner.com',
  kayak: 'kayak.com',
  momondo: 'momondo.com',
  makemytrip: 'makemytrip.com',
  'trip.com': 'trip.com',
  trip: 'trip.com',
  'booking.com': 'booking.com',
  expedia: 'expedia.com',
  cleartrip: 'cleartrip.com',
  goibibo: 'goibibo.com',
  'kiwi.com': 'kiwi.com',
  kiwi: 'kiwi.com',
  gotogate: 'www.gotogate.com',
  agoda: 'agoda.com',
}

const MONOGRAM_PALETTES = [
  'bg-indigo-100 text-indigo-700 border-indigo-200',
  'bg-sky-100 text-sky-700 border-sky-200',
  'bg-emerald-100 text-emerald-700 border-emerald-200',
  'bg-amber-100 text-amber-800 border-amber-200',
  'bg-rose-100 text-rose-700 border-rose-200',
]

function resolveVendorDomain(name: string, domain?: string | null): string | null {
  const key = name.trim().toLowerCase()
  if (KNOWN_VENDOR_DOMAINS[key]) return KNOWN_VENDOR_DOMAINS[key]
  for (const [k, v] of Object.entries(KNOWN_VENDOR_DOMAINS)) {
    if (key.includes(k)) return v
  }
  const cleanDomain = (domain || '').trim().toLowerCase()
  if (!cleanDomain) return null
  if (cleanDomain === 'gl.travomint.ae') return 'travomint.ae'
  if (cleanDomain === 'mytrip.com') return 'www.mytrip.com'
  return cleanDomain
}

function getMonogram(name: string): string {
  const words = name.trim().split(/[\s.]+/).filter(Boolean)
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase()
  }
  return name.trim().slice(0, 2).toUpperCase() || 'AG'
}

export function PlatformLogo({
  name,
  domain,
  isAirlineDirect = false,
  airlineCode = '',
  size = 'md',
  className = '',
}: PlatformLogoProps) {
  const resolvedDomain = resolveVendorDomain(name, domain)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setFailed(false)
  }, [resolvedDomain, name])

  if (isAirlineDirect && airlineCode) {
    return (
      <AirlineLogo
        code={airlineCode}
        name={name}
        size={size === 'sm' ? 'sm' : 'md'}
        className={size === 'md' ? `!h-8 !w-8 !rounded-xl ${className}` : className}
      />
    )
  }

  const boxSize =
    size === 'sm' ? 'h-5 w-5 rounded-lg p-0.5' : 'h-8 w-8 rounded-xl p-1'
  const textSize = size === 'sm' ? 'text-[9px]' : 'text-[11px]'
  const paletteIdx =
    Array.from(name).reduce((sum, ch) => sum + ch.charCodeAt(0), 0) %
    MONOGRAM_PALETTES.length

  if (!resolvedDomain || failed) {
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center border font-medium ${boxSize} ${textSize} ${MONOGRAM_PALETTES[paletteIdx]} ${className}`}
        title={name}
      >
        {getMonogram(name)}
      </span>
    )
  }

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden border border-[var(--border-subtle)] bg-white shadow-2xs ${boxSize} ${className}`}
      title={name}
    >
      <img
        src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(resolvedDomain)}&sz=64`}
        alt={`${name} logo`}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="h-full w-full rounded-sm object-contain"
      />
    </span>
  )
}
