import { useState, useEffect } from 'react'
import { LayoutDashboard, RefreshCw, Scan } from 'lucide-react'
import { StatsWidget, TopAppsWidget, ComputersWidget, ScanHistoryWidget, WingetUpdatesWidget, SecurityComplianceWidget } from './Widgets'
import WidgetConfig from './WidgetConfig'
import { useToast } from './Toast'
import { triggerComputerScan, triggerSoftwareScan, fetchComputers } from './api'
import { useQueryClient } from '@tanstack/react-query'

const DEFAULT_WIDGETS = ['stats', 'top-apps', 'computers', 'winget-updates', 'security-compliance', 'scan-history']
const LS_KEY = 'domainadmin-widgets'

export default function Dashboard({ onNavigate }) {
  const toast = useToast()
  const qc = useQueryClient()
  const [activeWidgets, setActiveWidgets] = useState(() => {
    try { return JSON.parse(localStorage.getItem(LS_KEY)) || DEFAULT_WIDGETS }
    catch { return DEFAULT_WIDGETS }
  })
  const [scanning, setScanning] = useState(false)

  useEffect(() => {
    localStorage.setItem(LS_KEY, JSON.stringify(activeWidgets))
  }, [activeWidgets])

  const handleQuickScan = async () => {
    setScanning(true)
    try {
      toast('Starter skanning av domene-datamaskiner...', 'info')
      await triggerComputerScan()

      // Skann alle maskiner i db
      const computers = await fetchComputers()
      if (computers.length > 0) {
        await triggerSoftwareScan(computers.map(c => c.name))
        toast(`Programvareskanning startet for ${computers.length} maskiner`, 'success')
      } else {
        toast('Ingen maskiner funnet. Legg til maskiner manuelt eller synkroniser AD.', 'info')
      }

      setTimeout(() => qc.invalidateQueries(), 3000)
    } catch (e) {
      toast('Feil under skanning: ' + (e.response?.data?.detail || e.message), 'error')
    } finally {
      setScanning(false)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* Topbar */}
      <div className="topbar">
        <div className="topbar-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <LayoutDashboard size={18} color="var(--accent)" />
          Dashboard
        </div>
        <div className="topbar-actions">
          <button className="btn btn-secondary btn-sm" onClick={() => qc.invalidateQueries()}>
            <RefreshCw size={14} /> Oppdater
          </button>
          <WidgetConfig activeWidgets={activeWidgets} onChange={setActiveWidgets} />
          <button className="btn btn-primary btn-sm" onClick={handleQuickScan} disabled={scanning}>
            {scanning ? <><div className="spinner" style={{ width: 14, height: 14 }} /> Skanner...</> : <><Scan size={14} /> Skann nettverk</>}
          </button>
        </div>
      </div>

      <div className="page-content">
        <div className="widget-grid">
          {activeWidgets.includes('stats') && (
            <div className="widget-4">
              <StatsWidget />
            </div>
          )}
          {activeWidgets.includes('top-apps') && (
            <div className="widget-half">
              <TopAppsWidget />
            </div>
          )}
          {activeWidgets.includes('computers') && (
            <div className="widget-half">
              <ComputersWidget onNavigate={onNavigate} />
            </div>
          )}
          {activeWidgets.includes('winget-updates') && (
            <div className="widget-half">
              <WingetUpdatesWidget onNavigate={onNavigate} />
            </div>
          )}
          {activeWidgets.includes('security-compliance') && (
            <div className="widget-half">
              <SecurityComplianceWidget onNavigate={onNavigate} />
            </div>
          )}
          {activeWidgets.includes('scan-history') && (
            <div className="widget-half">
              <ScanHistoryWidget />
            </div>
          )}
          {activeWidgets.length === 0 && (
            <div className="widget-4">
              <div className="card">
                <div className="empty" style={{ padding: 60 }}>
                  <LayoutDashboard size={40} color="var(--text-muted)" />
                  <div style={{ fontSize: 16, fontWeight: 600, marginTop: 8 }}>Ingen widgets valgt</div>
                  <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Klikk på "Tilpass dashboard" for å legge til widgets</div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
