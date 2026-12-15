import { useEffect, useState } from 'react'

type WindowTime = 'day' | 'dusk' | 'night'

const ORDER: WindowTime[] = ['day', 'dusk', 'night']

const PHOTOS: Record<WindowTime, { src: string; alt: string }> = {
  day: {
    src: '/window/day.jpg',
    alt: 'Daylight sky and clouds outside the aircraft cabin window',
  },
  dusk: {
    src: '/window/dusk.jpg',
    alt: 'Twilight horizon and jet wing outside the aircraft cabin window',
  },
  night: {
    src: '/window/night.jpg',
    alt: 'Starlit midnight flight and city lights below the clouds',
  },
}

function getLocalWindowTime(): WindowTime {
  const hr = new Date().getHours()
  if (hr >= 6 && hr <= 15) return 'day'
  if (hr >= 16 && hr <= 18) return 'dusk'
  return 'night'
}

interface AircraftWindowProps {
  variant: 'web' | 'phone'
}

export function AircraftWindow({ variant }: AircraftWindowProps) {
  const [activeTime, setActiveTime] = useState<WindowTime>(() => getLocalWindowTime())
  const [locked, setLocked] = useState(false)

  useEffect(() => {
    if (locked) return
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return
    }
    const timer = window.setInterval(() => {
      setActiveTime((cur) => ORDER[(ORDER.indexOf(cur) + 1) % ORDER.length])
    }, 6000)
    return () => window.clearInterval(timer)
  }, [locked])

  function handleSelect(tod: WindowTime) {
    setLocked(true)
    setActiveTime(tod)
  }

  const pillControls = (
    <div
      role="group"
      aria-label="Window time of day"
      className="absolute bottom-3 left-1/2 z-10 inline-flex -translate-x-1/2 items-center rounded-full bg-[#020F3A]/75 p-1 backdrop-blur-md min-[900px]:bottom-6"
    >
      {ORDER.map((tod) => {
        const active = activeTime === tod
        const label = tod === 'day' ? 'Day' : tod === 'dusk' ? 'Dusk' : 'Night'
        return (
          <button
            key={tod}
            type="button"
            onClick={() => handleSelect(tod)}
            aria-pressed={active}
            className={`min-h-[44px] cursor-pointer rounded-full px-4 text-xs font-medium transition-colors ${
              active
                ? 'bg-white text-[#03195B]'
                : 'text-[#CBE9FD] hover:text-white'
            }`}
          >
            {label}
          </button>
        )
      })}
    </div>
  )

  if (variant === 'phone') {
    return (
      <div
        className="mx-auto w-full max-w-[342px] overflow-hidden rounded-full border-[5px] border-[#CBE9FD] bg-[#0B2CB1] shadow-lg"
        style={{ height: '164px' }}
      >
        <div className="relative h-full w-full">
          {ORDER.map((tod) => (
            <img
              key={tod}
              src={PHOTOS[tod].src}
              alt={PHOTOS[tod].alt}
              style={{ objectPosition: '50% 49%' }}
              className={`soar-window-img absolute inset-0 h-full w-full object-cover ${
                activeTime === tod ? 'opacity-100' : 'opacity-0'
              }`}
            />
          ))}
          {pillControls}
        </div>
      </div>
    )
  }

  // Desktop tall pill (520 x 720 max) with exact 3 nested rings: #0B1F66 (20px), #CBE9FD (14px), #6F8FC9 (10px)
  return (
    <div className="mx-auto w-full max-w-[520px] rounded-full bg-[#0B1F66] p-[20px] shadow-2xl">
      <div className="rounded-full bg-[#CBE9FD] p-[14px]">
        <div className="relative aspect-[520/700] max-h-[652px] w-full overflow-hidden rounded-full border-[10px] border-[#6F8FC9] bg-[#0B2CB1]">
          {ORDER.map((tod) => (
            <img
              key={tod}
              src={PHOTOS[tod].src}
              alt={PHOTOS[tod].alt}
              className={`soar-window-img absolute inset-0 h-full w-full object-cover object-center ${
                activeTime === tod ? 'opacity-100' : 'opacity-0'
              }`}
            />
          ))}
          {pillControls}
        </div>
      </div>
    </div>
  )
}
