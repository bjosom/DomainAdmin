import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { RefreshCw, Download, AlertTriangle, CheckCircle, Clock, Monitor } from 'lucide-react'
import { fetchWUStatus, checkWindowsUpdates, installWindowsUpdates, fetchWUMethod } from './opsApi'
import { useToast } from './Toast'

const SEVERITY_BADGE = {
  Critical:  { cls: 'badge-red',    label: 'Kritisk' },
  Important: { cls: 'badge-yellow', label: 'Viktig' },
  Moderate:  { cls: 'badge-blue',   label: 'Moderat' },
  Low:       { cls: 'badge-gray',   label: 'Lav' },
}

function SeverityBadge({ severity }) {
  const s = SEVERITY_BADGE[severity] || { cls: 'badge-gray', label: severity || 'Ukjent' }
  return <span className={`badge ${s.cls}`}>{s.label}</span>
}

export default function WindowsUpdate() {
  const toast = useToast()
  const qc = useQueryClient()

  const [expanded, setExpanded] = useState(null)       // computer_name expanded
  const [selected, setSelected] = useState({})          // { [computer]: Set<kb> }
  const [checking, setChecking] = useState(false)
  const [installing, setInstalling] = useState(null)    // computer_name being installed

  const { data: wuStatus = [], isLoading: loadingStatus } = useQuery({
    queryKey: ['wu-status'],
    queryFn: fetchWUStatus,
    refetchInterval: 60000,
  })

  const { data: wuMethodData } = useQuery({
    queryKey: ['wu-method'],
    queryFn: fetchWUMethod,
  })
  const method = wuMethodData?.method || 'COMApi'

  const allComputers = wuStatus.map(r => r.computer_name)

  const handleCheckAll = async () => {
    if (!allComputers.length) {
      toast('Ingen maskiner funnet i databasen', 'info')
      return
    }
    setChecking(true)
    try {
      await checkWindowsUpdates(allComputers)
      await qc.invalidateQueries(['wu-status'])
      toast('Oppdateringsstatus hentet for alle maskiner', 'success')
    } catch (e) {
      toast('Feil ved sjekk: ' + (e.response?.data?.detail || e.message), 'error')
    } finally {
      setChecking(false)
    }
  }

  const handleCheckOne = async (name) => {
    setChecking(true)
    try {
      await checkWindowsUpdates([name])
      await qc.invalidateQueries(['wu-status'])
      toast(`Oppdateringer sjekket for ${name}`, 'success')
    } catch (e) {
      toast('Feil: ' + (e.response?.data?.detail || e.message), 'error')
    } finally {
      setChecking(false)
    }
  }

  const handleInstall = async (name, kbFilter = '') => {
    setInstalling(name)
    try {
      await installWindowsUpdates([name], kbFilter)
      toast(`Windows Update startet på ${name}. Dette kan ta flere minutter.`, 'success')
    } catch (e) {
      toast('Feil: ' + (e.response?.data?.detail || e.message), 'error')
    } finally {
      setInstalling(null)
    }
  }

  const handleInstallSelected = async (name) => {
    const kbs = Array.from(selected[name] || [])
    if (!kbs.length) {
      toast('Ingen oppdateringer valgt', 'info')
      return
    }
    await handleInstall(name, kbs.join(','))
  }

  const toggleKb = (computer, kb) => {
    setSelected(prev => {
      const set = new Set(prev[computer] || [])
      if (set.has(kb)) set.delete(kb)
      else set.add(kb)
      return { ...prev, [computer]: set }
    })
  }

  const toggleAllKbs = (computer, updates) => {
    setSelected(prev => {
      const set = new Set(prev[computer] || [])
      const allKbs = updates.map(u => u.kb || u.title).filter(Boolean)
      const allSelected = allKbs.every(k => set.has(k))
      if (allSelected) allKbs.forEach(k => set.delete(k))
      else allKbs.forEach(k => set.add(k))
      return { ...prev, [computer]: set }
    })
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="topbar">
        <div className="topbar-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <RefreshCw size={18} color="var(--accent)" />
          Windows Update
        </div>
        <div className="topbar-actions">
          <span style={{ fontSize: 12, color: 'var(--text-muted)', marginRight: 8 }}>
            Metode: <strong>{method}</strong>
          </span>
          <button
            className="btn btn-primary btn-sm"
            onClick={handleCheckAll}
            disabled={checking || loadingStatus}
          >
            {checking
              ? <><div className="spinner" style={{ width: 14, height: 14 }} /> Sjekker...</>
              : <><RefreshCw size={14} /> Sjekk alle maskiner</>
            }
          </button>
        </div>
      </div>

      <div className="page-content">
        {loadingStatus ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 32, color: 'var(--text-muted)' }}>
            <div className="spinner" /> Laster oppdateringsstatus...
          </div>
        ) : wuStatus.length === 0 ? (
          <div className="card" style={{ textAlign: 'center', padding: 40 }}>
            <RefreshCw size={32} color="var(--text-muted)" style={{ margin: '0 auto 12px' }} />
            <p style={{ color: 'var(--text-muted)' }}>
              Ingen oppdateringsdata tilgjengelig ennå.<br />
              Klikk <strong>«Sjekk alle maskiner»</strong> for å hente status.
            </p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {wuStatus.map(row => {
              const isExpanded = expanded === row.computer_name
              const updates = row.updates || []
              const sel = selected[row.computer_name] || new Set()
              const allKbs = updates.map(u => u.kb || u.title).filter(Boolean)
              const allChecked = allKbs.length > 0 && allKbs.every(k => sel.has(k))

              return (
                <div key={row.computer_name} className="card" style={{ padding: 0, overflow: 'hidden' }}>
                  {/* Maskinrad – header */}
                  <div
                    style={{
                      display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px',
                      cursor: 'pointer', borderBottom: isExpanded ? '1px solid var(--border)' : 'none',
                      background: isExpanded ? 'rgba(79,142,247,0.04)' : 'transparent',
                    }}
                    onClick={() => setExpanded(isExpanded ? null : row.computer_name)}
                  >
                    <Monitor size={16} color="var(--text-secondary)" />
                    <strong style={{ flex: 1 }}>{row.computer_name}</strong>

                    {/* Status-badge */}
                    {row.pending_updates > 0 ? (
                      <span className="badge badge-yellow">
                        <AlertTriangle size={11} style={{ marginRight: 4 }} />
                        {row.pending_updates} ventende
                      </span>
                    ) : (
                      <span className="badge badge-green">
                        <CheckCircle size={11} style={{ marginRight: 4 }} />
                        Oppdatert
                      </span>
                    )}

                    {/* Online */}
                    <span style={{
                      width: 8, height: 8, borderRadius: '50%',
                      background: row.online ? 'var(--accent-green)' : 'var(--accent-red)',
                      flexShrink: 0,
                    }} title={row.online ? 'Online' : 'Offline'} />

                    {/* Sist sjekket */}
                    <span style={{ fontSize: 11, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                      <Clock size={11} />
                      {row.scanned_at ? row.scanned_at.replace('T', ' ').slice(0, 16) : 'Aldri sjekket'}
                    </span>

                    {/* Handlinger */}
                    <div style={{ display: 'flex', gap: 6 }} onClick={e => e.stopPropagation()}>
                      <button className="btn btn-secondary btn-sm" onClick={() => handleCheckOne(row.computer_name)} disabled={checking}>
                        <RefreshCw size={12} /> Sjekk
                      </button>
                      {updates.length > 0 && (
                        <button
                          className="btn btn-primary btn-sm"
                          onClick={() => handleInstall(row.computer_name)}
                          disabled={installing === row.computer_name}
                        >
                          {installing === row.computer_name
                            ? <><div className="spinner" style={{ width: 12, height: 12 }} /> Installerer...</>
                            : <><Download size={12} /> Installer alle</>
                          }
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Ekspandert oppdateringsliste */}
                  {isExpanded && (
                    <div>
                      {updates.length === 0 ? (
                        <div style={{ padding: '16px 20px', fontSize: 13, color: 'var(--text-muted)' }}>
                          Ingen ventende oppdateringer funnet.
                        </div>
                      ) : (
                        <>
                          <div style={{ padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 10, borderBottom: '1px solid var(--border)' }}>
                            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, cursor: 'pointer' }}>
                              <input type="checkbox" checked={allChecked} onChange={() => toggleAllKbs(row.computer_name, updates)} />
                              Velg alle
                            </label>
                            <div style={{ flex: 1 }} />
                            <button
                              className="btn btn-primary btn-sm"
                              onClick={() => handleInstallSelected(row.computer_name)}
                              disabled={sel.size === 0 || installing === row.computer_name}
                            >
                              <Download size={12} /> Installer valgte ({sel.size})
                            </button>
                          </div>
                          <div className="table-wrap">
                            <table>
                              <thead>
                                <tr>
                                  <th style={{ width: 32 }}></th>
                                  <th>Tittel</th>
                                  <th>KB</th>
                                  <th>Alvorlighet</th>
                                  <th>Størrelse</th>
                                  <th>Reboot</th>
                                </tr>
                              </thead>
                              <tbody>
                                {updates.map((u, i) => {
                                  const key = u.kb || u.title || String(i)
                                  return (
                                    <tr key={key}>
                                      <td>
                                        <input type="checkbox" checked={sel.has(key)} onChange={() => toggleKb(row.computer_name, key)} />
                                      </td>
                                      <td style={{ fontSize: 12 }}>{u.title || '—'}</td>
                                      <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{u.kb || '—'}</td>
                                      <td><SeverityBadge severity={u.severity} /></td>
                                      <td style={{ fontSize: 12 }}>{u.size_mb != null ? `${u.size_mb} MB` : '—'}</td>
                                      <td style={{ fontSize: 12 }}>
                                        {u.mandatory
                                          ? <span className="badge badge-red">Ja</span>
                                          : <span className="badge badge-gray">Nei</span>}
                                      </td>
                                    </tr>
                                  )
                                })}
                              </tbody>
                            </table>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
