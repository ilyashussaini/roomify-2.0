import { useState } from 'react'
import { ChevronsLeftRight } from 'lucide-react'

export type Frame = { src: string; label: string; alt: string }

export function ImageCompare({
  before,
  after,
  sideBySide = false,
}: {
  before: Frame
  after: Frame
  sideBySide?: boolean
}) {
  const [split, setSplit] = useState(50)
  if (sideBySide)
    return (
      <div className="pair">
        {[before, after].map((frame) => (
          <figure key={frame.src}>
            <img src={frame.src} alt={frame.alt} />
            <figcaption>{frame.label}</figcaption>
          </figure>
        ))}
      </div>
    )
  return (
    <div className="swipe">
      <img src={after.src} alt={after.alt} />
      <div className="swipe-before" style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}>
        <img src={before.src} alt={before.alt} />
      </div>
      <span className="image-label left">{before.label}</span>
      <span className="image-label right">{after.label}</span>
      <div className="swipe-line" style={{ left: split + '%' }}>
        <span>
          <ChevronsLeftRight size={18} />
        </span>
      </div>
      <input
        type="range"
        min={0}
        max={100}
        value={split}
        aria-label="Before and after comparison"
        aria-valuetext={split + '% ' + before.label}
        onChange={(e) => setSplit(Number(e.target.value))}
      />
    </div>
  )
}
