'use client'

// Lightweight static CSS pill badge (WebGL2 60fps marquee disabled for performance).

export type GlassBadgeProps = {
  children: string
  /** Separator colour (CSS). Kept for prop compatibility. */
  dotColor?: string
  /** Loops per second at rest. Kept for prop compatibility. */
  speed?: number
  /** Opacity of the tint over the backdrop (0–1). Kept for prop compatibility. */
  tint?: number
  className?: string
}

export function GlassBadge({ children, className = '' }: GlassBadgeProps) {
  return (
    <span
      className={`pointer-events-none inline-flex h-[22px] items-center justify-center rounded-full bg-[#3291FF] px-2.5 text-xs leading-none font-semibold tracking-[-0.01em] [:where(&)]:text-white ${className}`}
    >
      {children}
    </span>
  )
}

export default GlassBadge
