import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Search } from 'lucide-react'
import type { AppSettings, SearchHistoryEntry } from '../types'
import { addDaysISO, formatMoney, todayLocalISO } from '../utils/format'

interface HomeFlightStoryProps {
  hero: ReactNode
  history: SearchHistoryEntry[]
  settings: AppSettings | null
  onApplyPreset: (origin: string, destination: string, dep: string, ret: string) => void
  onLoadHistory: (entry: SearchHistoryEntry) => void
  onScrollToSearch: () => void
}

interface Point {
  x: number
  y: number
}

interface MeasuredBox {
  left: number
  top: number
  width: number
  height: number
}

const PLANE_SVG_PATH =
  'M18 0L2 -5-4 -18-9 -18-6 -5-15 -4-19 -10-22 -10-20 0-22 10-19 10-15 4-6 5-9 18-4 18 2 5Z'

const SAMPLE_DUBAI_ROUTES = [
  { origin: 'DXB', destination: 'BOM', city: 'Mumbai', fare: 890, currency: 'AED' },
  { origin: 'DXB', destination: 'COK', city: 'Kochi', fare: 960, currency: 'AED' },
  { origin: 'DXB', destination: 'IST', city: 'Istanbul', fare: 1340, currency: 'AED' },
  { origin: 'DXB', destination: 'LHR', city: 'London', fare: 2150, currency: 'AED' },
]

/** Measure element's layout box relative to `container`, ignoring CSS transforms (such as translateY(36px)). */
function measureRelativeToContainer(el: HTMLElement, container: HTMLElement): MeasuredBox {
  let left = 0
  let top = 0
  let cur: HTMLElement | null = el

  while (cur && cur !== container) {
    left += cur.offsetLeft
    top += cur.offsetTop
    cur = cur.offsetParent as HTMLElement | null
  }

  return {
    left,
    top,
    width: el.offsetWidth,
    height: el.offsetHeight,
  }
}

function buildCubicPath(points: Point[]): string {
  if (points.length < 2) return ''
  const parts: string[] = [`M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`]
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i]
    const p1 = points[i + 1]
    const midY = (p0.y + p1.y) / 2
    parts.push(
      `C ${p0.x.toFixed(1)} ${midY.toFixed(1)}, ${p1.x.toFixed(1)} ${midY.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`,
    )
  }
  return parts.join(' ')
}

export function HomeFlightStory({
  hero,
  history,
  settings,
  onApplyPreset,
  onLoadHistory,
  onScrollToSearch,
}: HomeFlightStoryProps) {
  const pageRef = useRef<HTMLDivElement | null>(null)
  const heroRef = useRef<HTMLElement | null>(null)
  const cardRefs = useRef<Array<HTMLElement | null>>([null, null, null, null, null])
  const maskPathRef = useRef<SVGPathElement | null>(null)
  const planeGroupRef = useRef<SVGGElement | null>(null)

  const [svgState, setSvgState] = useState<{
    width: number
    height: number
    pathD: string
    startY: number
    endY: number
    cardTops: number[]
  }>({
    width: 0,
    height: 0,
    pathD: '',
    startY: 0,
    endY: 0,
    cardTops: [],
  })

  // Animation state kept in refs so rAF never triggers React re-renders
  const animRef = useRef({
    currentLen: 0,
    targetLen: 0,
    totalLength: 0,
    rafId: 0 as number | 0,
    initialized: false,
    reducedMotion: false,
  })

  const today = todayLocalISO()
  const sampleDep = addDaysISO(today, 21)
  const sampleRet = addDaysISO(today, 28)

  // Card 4: Popular from Dubai — pull from saved live history if available, else labelled sample fares
  const popularRoutes = useMemo(() => {
    const uaeOrigins = new Set(['DXB', 'SHJ', 'DWC', 'AUH'])
    const validHistory = history.filter(
      (h) => h.best_true_total !== null && h.best_true_total > 0,
    )
    const prioritized = [
      ...validHistory.filter((h) => uaeOrigins.has(h.origin.toUpperCase())),
      ...validHistory.filter((h) => !uaeOrigins.has(h.origin.toUpperCase())),
    ]

    const seen = new Set<string>()
    const deduped: SearchHistoryEntry[] = []
    for (const item of prioritized) {
      const key = `${item.origin.toUpperCase()}-${item.destination.toUpperCase()}`
      if (!seen.has(key)) {
        seen.add(key)
        deduped.push(item)
      }
      if (deduped.length >= 4) break
    }
    return deduped
  }, [history])

  // Measure layout and rebuild the SVG cubic path
  const measureAndBuild = useRef<() => void>(() => {})

  measureAndBuild.current = () => {
    const container = pageRef.current
    const heroEl = heroRef.current
    const cards = cardRefs.current
    if (!container || !heroEl || cards.some((c) => !c)) return

    const width = container.clientWidth
    const height = container.scrollHeight
    if (width <= 0 || height <= 0) return

    const isPhone = width <= 820
    if (isPhone) {
      container.removeAttribute('data-flight-motion')
      setSvgState((prev) =>
        prev.pathD === ''
          ? prev
          : { width: 0, height: 0, pathD: '', startY: 0, endY: 0, cardTops: [] },
      )
      return
    }
    const heroBox = measureRelativeToContainer(heroEl, container)
    const cardBoxes = cards.map((c) => measureRelativeToContainer(c!, container))

    const startPoint: Point = {
      x: width * 0.62,
      y: Math.max(24, heroBox.top + heroBox.height - 80),
    }

    const middlePoints: Point[] = cardBoxes.slice(0, 4).map((box, idx) => {
      const cy = box.top + box.height / 2
      // Web: cards 0 & 2 are left-aligned (inner edge = right); cards 1 & 3 are right-aligned (inner edge = left)
      const rawX = idx % 2 === 0 ? box.left + box.width + 110 : box.left - 110
      const clampedX = Math.max(40, Math.min(width - 40, rawX))
      return { x: clampedX, y: cy }
    })

    const card5Box = cardBoxes[4]
    const endPoint: Point = {
      x: card5Box.left + card5Box.width / 2,
      y: card5Box.top - 22,
    }

    const allPoints = [startPoint, ...middlePoints, endPoint]
    const pathD = buildCubicPath(allPoints)
    const cardTops = cardBoxes.map((b) => b.top)

    setSvgState((prev) => {
      if (
        prev.width === width &&
        prev.height === height &&
        prev.pathD === pathD &&
        prev.cardTops.length === cardTops.length &&
        prev.cardTops.every((t, i) => Math.abs(t - cardTops[i]) < 0.5)
      ) {
        return prev
      }
      return {
        width,
        height,
        pathD,
        startY: startPoint.y,
        endY: endPoint.y,
        cardTops,
      }
    })
  }

  // Re-measure on mount, resize, ResizeObserver, and font load
  useEffect(() => {
    const container = pageRef.current
    const heroEl = heroRef.current
    if (!container) return

    measureAndBuild.current()

    const handleResize = () => measureAndBuild.current()
    window.addEventListener('resize', handleResize, { passive: true })

    let ro: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => measureAndBuild.current())
      ro.observe(container)
      if (heroEl) ro.observe(heroEl)
    }

    let cancelled = false
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (!cancelled) measureAndBuild.current()
      })
    }

    return () => {
      cancelled = true
      window.removeEventListener('resize', handleResize)
      ro?.disconnect()
    }
  }, [popularRoutes.length, settings?.defaults.origin])

  // Drive SVG mask reveal, plane position/rotation, and card entrance
  useLayoutEffect(() => {
    const container = pageRef.current
    const maskPath = maskPathRef.current
    const planeGroup = planeGroupRef.current
    if (!container || !maskPath || !planeGroup || !svgState.pathD) return

    const totalLength = maskPath.getTotalLength()
    if (!Number.isFinite(totalLength) || totalLength <= 0) return

    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    const reducedMotion = mediaQuery.matches

    const anim = animRef.current
    anim.totalLength = totalLength
    anim.reducedMotion = reducedMotion

    maskPath.setAttribute('stroke-dasharray', `${totalLength}`)

    function placePlaneAndMask(len: number) {
      const clamped = Math.max(0, Math.min(totalLength, len))
      maskPath!.setAttribute('stroke-dashoffset', `${Math.max(0, totalLength - clamped)}`)

      const pt = maskPath!.getPointAtLength(clamped)
      const prevPt = maskPath!.getPointAtLength(Math.max(0, clamped - 2))
      const nextPt = maskPath!.getPointAtLength(Math.min(totalLength, clamped + 2))
      const angle =
        Math.atan2(nextPt.y - prevPt.y, nextPt.x - prevPt.x) * (180 / Math.PI)

      const planeScale = svgState.width <= 820 ? 0.8 : 1
      planeGroup!.setAttribute(
        'transform',
        `translate(${pt.x.toFixed(1)}, ${pt.y.toFixed(1)}) rotate(${angle.toFixed(1)}) scale(${planeScale})`,
      )
      return pt.y
    }

    function revealCardsNear(planeY: number) {
      svgState.cardTops.forEach((cardTop, idx) => {
        const el = cardRefs.current[idx]
        if (el && planeY >= cardTop - 60) {
          if (el.getAttribute('data-revealed') !== 'true') {
            el.setAttribute('data-revealed', 'true')
          }
        }
      })
    }

    function findLengthForTargetY(targetY: number): number {
      if (targetY <= svgState.startY) return 0
      if (targetY >= svgState.endY) return totalLength

      let lo = 0
      let hi = totalLength
      for (let i = 0; i < 18; i += 1) {
        const mid = (lo + hi) * 0.5
        if (maskPath!.getPointAtLength(mid).y < targetY) {
          lo = mid
        } else {
          hi = mid
        }
      }
      return (lo + hi) * 0.5
    }

    function computeTargetLength(): number {
      const docHeight = document.documentElement.scrollHeight
      const atBottom = window.scrollY + window.innerHeight >= docHeight - 4
      if (atBottom) return totalLength

      const containerDocTop = container!.getBoundingClientRect().top + window.scrollY
      const viewportTargetY = window.scrollY + window.innerHeight * 0.66 - containerDocTop
      return findLengthForTargetY(viewportTargetY)
    }

    // Reduced motion: complete path, rest plane at end, show all cards immediately without movement
    if (reducedMotion) {
      container.removeAttribute('data-flight-motion')
      cardRefs.current.forEach((el) => el?.setAttribute('data-revealed', 'true'))
      placePlaneAndMask(totalLength)
      return
    }

    // Enable progressive card reveal only when motion script is active
    container.setAttribute('data-flight-motion', 'ready')

    anim.targetLen = computeTargetLength()
    if (!anim.initialized) {
      anim.currentLen = anim.targetLen
      anim.initialized = true
    } else {
      anim.currentLen = Math.min(anim.currentLen, totalLength)
    }

    const initialPlaneY = placePlaneAndMask(anim.currentLen)
    revealCardsNear(initialPlaneY)

    function tick() {
      anim.rafId = 0
      const diff = anim.targetLen - anim.currentLen
      if (Math.abs(diff) < 0.35) {
        anim.currentLen = anim.targetLen
      } else {
        anim.currentLen += diff * 0.12
      }

      const planeY = placePlaneAndMask(anim.currentLen)
      revealCardsNear(planeY)

      if (Math.abs(anim.targetLen - anim.currentLen) >= 0.35) {
        anim.rafId = window.requestAnimationFrame(tick)
      }
    }

    function scheduleTick() {
      anim.targetLen = computeTargetLength()
      if (!anim.rafId) {
        anim.rafId = window.requestAnimationFrame(tick)
      }
    }

    const handleMotionChange = () => {
      measureAndBuild.current()
    }

    window.addEventListener('scroll', scheduleTick, { passive: true })
    mediaQuery.addEventListener?.('change', handleMotionChange)

    if (Math.abs(anim.targetLen - anim.currentLen) >= 0.35) {
      anim.rafId = window.requestAnimationFrame(tick)
    }

    return () => {
      window.removeEventListener('scroll', scheduleTick)
      mediaQuery.removeEventListener?.('change', handleMotionChange)
      if (anim.rafId) {
        window.cancelAnimationFrame(anim.rafId)
        anim.rafId = 0
      }
    }
  }, [svgState])

  const cardBaseCls =
    'soar-story-card w-full max-w-[420px] rounded-[20px] bg-white p-6 text-[#03195B] shadow-[0_18px_50px_#020F3A26] sm:p-7'

  return (
    <div ref={pageRef} className="soar-home-page-gradient relative overflow-x-clip">
      {/* Scroll-driven SVG flight path & plane behind all cards */}
      {svgState.width > 0 && svgState.height > 0 && svgState.pathD && (
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${svgState.width} ${svgState.height}`}
          width={svgState.width}
          height={svgState.height}
          className="pointer-events-none absolute inset-0 z-0 hidden h-full w-full min-[821px]:block"
        >
          <defs>
            <mask
              id="soar-flight-path-mask"
              maskUnits="userSpaceOnUse"
              x="0"
              y="0"
              width={svgState.width}
              height={svgState.height}
            >
              <path
                ref={maskPathRef}
                d={svgState.pathD}
                fill="none"
                stroke="#FFFFFF"
                strokeWidth="8"
                strokeLinecap="round"
              />
            </mask>
          </defs>

          <path
            d={svgState.pathD}
            fill="none"
            stroke="#FFA45C"
            strokeWidth="3"
            strokeDasharray="3 11"
            strokeLinecap="round"
            mask="url(#soar-flight-path-mask)"
          />

          <g ref={planeGroupRef}>
            <path
              d={PLANE_SVG_PATH}
              fill="#FFA45C"
              stroke="#FFFFFF"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
          </g>
        </svg>
      )}

      {/* Hero Section (search works without scrolling; no static flight path) */}
      <section ref={heroRef} className="relative z-10 pb-6 min-[821px]:pb-16">
        {hero}
      </section>

      {/* Below-Hero Section: Desktop keeps the 5-card scroll flight story; mobile shows centered Popular Routes only */}
      <section
        aria-label="Popular routes and overview"
        className="relative z-10 mx-auto flex max-w-[1000px] flex-col px-4 pb-28 pt-1 min-[821px]:gap-[30vh] min-[821px]:px-6 min-[821px]:pb-24 min-[821px]:pt-[20vh]"
      >
        {/* Card 1 — Left on web (hidden on mobile) */}
        <article
          ref={(el) => {
            cardRefs.current[0] = el
          }}
          className={`${cardBaseCls} hidden min-[821px]:block min-[821px]:self-start`}
        >
          <h2 className="text-xl font-semibold text-[#03195B]">1. Search</h2>
          <p className="mt-2 text-sm leading-relaxed text-[#52679B]">
            Say where and when. One screen and one button.
          </p>
        </article>

        {/* Card 2 — Right on web (hidden on mobile) */}
        <article
          ref={(el) => {
            cardRefs.current[1] = el
          }}
          className={`${cardBaseCls} hidden min-[821px]:block min-[821px]:self-end`}
        >
          <h2 className="text-xl font-semibold text-[#03195B]">
            2. Pick your flights
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[#52679B]">
            Compare times, stops and price side by side.
          </p>
        </article>

        {/* Card 3 — Left on web (hidden on mobile) */}
        <article
          ref={(el) => {
            cardRefs.current[2] = el
          }}
          className={`${cardBaseCls} hidden min-[821px]:block min-[821px]:self-start`}
        >
          <h2 className="text-xl font-semibold text-[#03195B]">
            3. Add your details
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[#52679B]">
            Passengers and baggage, then you are ready to pay.
          </p>
        </article>

        {/* Card 4 — Centered on mobile, Right on web: Popular from Dubai */}
        <article
          ref={(el) => {
            cardRefs.current[3] = el
          }}
          className={`${cardBaseCls} mx-auto max-w-[440px] min-[821px]:mx-0 min-[821px]:max-w-[420px] min-[821px]:self-end`}
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xl font-semibold text-[#03195B]">
              Popular from Dubai
            </h2>
            <span className="shrink-0 whitespace-nowrap font-mono text-xs text-[#52679B]">
              {popularRoutes.length > 0 ? 'Saved live fares' : 'Sample fares'}
            </span>
          </div>

          <ul className="mt-4 divide-y divide-[#03195B]/10">
            {popularRoutes.length > 0
              ? popularRoutes.map((entry) => (
                  <li key={entry.search_id}>
                    <button
                      type="button"
                      onClick={() => onLoadHistory(entry)}
                      className="flex min-h-[48px] w-full cursor-pointer items-center justify-between gap-3 py-2.5 text-left transition-colors hover:text-[#1951FC]"
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-sm font-medium text-[#03195B] tabular-nums">
                          {entry.origin} → {entry.destination}
                        </div>
                        <div className="truncate text-xs text-[#52679B]">
                          {entry.best_airline || entry.departure_date}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2 font-mono text-sm font-semibold text-[#03195B] tabular-nums">
                        <span>{formatMoney(entry.best_true_total, entry.currency)}</span>
                        <ArrowRight className="h-4 w-4 text-[#52679B]" strokeWidth={1.5} />
                      </div>
                    </button>
                  </li>
                ))
              : SAMPLE_DUBAI_ROUTES.map((route) => (
                  <li key={route.destination}>
                    <button
                      type="button"
                      onClick={() => {
                        onApplyPreset(route.origin, route.destination, sampleDep, sampleRet)
                        onScrollToSearch()
                      }}
                      className="flex min-h-[48px] w-full cursor-pointer items-center justify-between gap-3 py-2.5 text-left transition-colors hover:text-[#1951FC]"
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-sm font-medium text-[#03195B] tabular-nums">
                          {route.origin} → {route.destination}
                        </div>
                        <div className="text-xs text-[#52679B]">{route.city} · Sample fares</div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2 font-mono text-sm font-semibold text-[#03195B] tabular-nums">
                        <span>from {formatMoney(route.fare, route.currency)}</span>
                        <ArrowRight className="h-4 w-4 text-[#52679B]" strokeWidth={1.5} />
                      </div>
                    </button>
                  </li>
                ))}
          </ul>
        </article>

        {/* Card 5 — Centred on web (hidden on mobile) */}
        <article
          ref={(el) => {
            cardRefs.current[4] = el
          }}
          className={`${cardBaseCls} hidden text-center min-[821px]:block min-[821px]:self-center`}
        >
          <h2 className="text-2xl font-semibold text-[#03195B]">Where to next?</h2>
          <p className="mt-2 text-sm text-[#52679B]">
            Compare live door-to-door totals without surprise fees
          </p>
          <button
            type="button"
            onClick={onScrollToSearch}
            className="soar-apricot-btn mt-5 inline-flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-2 rounded-[12px] px-6 text-sm font-semibold text-[#03195B]"
          >
            <Search className="h-4 w-4" strokeWidth={1.5} />
            <span>Search flights</span>
          </button>
        </article>
      </section>
    </div>
  )
}
