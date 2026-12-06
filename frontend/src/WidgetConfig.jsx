import { useState, useCallback } from 'react'
import { LayoutDashboard, Monitor, Package, History, Settings, Plus, X, ArrowUpCircle, ShieldAlert } from 'lucide-react'

const ALL_WIDGETS = [
  { id: 'stats',               label: 'Statistikk-oversikt',       icon: LayoutDashboard, span: 4 },
  { id: 'top-apps',            label: 'Topp programvare',           icon: Package,         span: 2 },
  { id: 'computers',           label: 'Datamaskiner online',        icon: Monitor,         span: 2 },
  { id: 'winget-updates',      label: 'Winget-oppdateringer',       icon: ArrowUpCircle,   span: 2 },
  { id: 'security-compliance', label: 'Drift, Sikkerhet & Compliance', icon: ShieldAlert,  span: 2 },
  { id: 'scan-history',        label: 'Skannelogg',                 icon: History,         span: 2 },
]

export default function WidgetConfig({ activeWidgets, onChange }) {
  const [open, setOpen] = useState(false)

  const toggle = (id) => {
    if (activeWidgets.includes(id)) {
      onChange(activeWidgets.filter(w => w !== id))
    } else {
      onChange([...activeWidgets, id])
    }
  }

  return (
    <>
      <button className="btn btn-secondary btn-sm" onClick={() => setOpen(true)}>
        <Settings size={14} /> Tilpass dashboard
      </button>

      {open && (
        <div className="modal-overlay" onClick={() => setOpen(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-title">
              Velg widgets
              <button className="btn btn-secondary btn-icon" onClick={() => setOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {ALL_WIDGETS.map(w => {
                const active = activeWidgets.includes(w.id)
                return (
                  <div
                    key={w.id}
                    onClick={() => toggle(w.id)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 12,
                      padding: '12px 14px', borderRadius: 8, cursor: 'pointer',
                      background: active ? 'rgba(79,142,247,0.1)' : 'var(--bg-secondary)',
                      border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                      transition: 'all 0.15s',
                    }}
                  >
                    <w.icon size={18} color={active ? 'var(--accent)' : 'var(--text-muted)'} />
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 14, fontWeight: 500, color: active ? 'var(--accent)' : 'var(--text-primary)' }}>
                        {w.label}
                      </div>
                    </div>
                    <div style={{
                      width: 18, height: 18, borderRadius: '50%',
                      border: `2px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                      background: active ? 'var(--accent)' : 'transparent',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>
                      {active && <div style={{ width: 8, height: 8, borderRadius: '50%', background: 'white' }} />}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
