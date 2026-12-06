import { useState } from 'react'

export default function TooltipBtn({ tooltip, children, onMouseEnter, onMouseLeave, ...props }) {
  const [pos, setPos] = useState(null)

  const handleEnter = (e) => {
    const r = e.currentTarget.getBoundingClientRect()
    const above = r.top > 44
    setPos({
      top: above ? r.top - 8 : r.bottom + 8,
      right: Math.max(12, window.innerWidth - r.right),
      above,
    })
    if (onMouseEnter) onMouseEnter(e)
  }

  const handleLeave = (e) => {
    setPos(null)
    if (onMouseLeave) onMouseLeave(e)
  }

  return (
    <>
      <button
        type="button"
        aria-label={tooltip}
        onMouseEnter={handleEnter}
        onMouseLeave={handleLeave}
        onBlur={() => setPos(null)}
        {...props}
      >
        {children}
      </button>
      {pos && tooltip && (
        <div
          style={{
            position: 'fixed',
            top: pos.top,
            right: pos.right,
            transform: pos.above ? 'translateY(-100%)' : 'none',
            background: '#0b1020',
            color: '#f1f5f9',
            border: '1px solid var(--border)',
            borderRadius: 6,
            padding: '5px 10px',
            fontSize: 12,
            fontWeight: 500,
            whiteSpace: 'nowrap',
            pointerEvents: 'none',
            zIndex: 9999,
            boxShadow: '0 6px 20px rgba(0, 0, 0, 0.5)',
          }}
        >
          {tooltip}
        </div>
      )}
    </>
  )
}
