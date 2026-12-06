import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Activity, ShieldAlert, ShieldCheck, HardDrive, Cpu, RotateCw,
  RefreshCw, Trash2, Plus, AlertTriangle, CheckCircle, XCircle, Terminal
} from 'lucide-react'
import { fetchComputers } from './api'
import {
  fetchAllHealth, scanHealth, runRemoteAction,
  fetchAllSecurity, scanSecurity,
  fetchBlacklist, addBlacklist, deleteBlacklist,
  fetchComplianceViolations, uninstallSoftware
} from './opsApi'
import { useToast } from './Toast'

export default function Operations() {
  const qc = useQueryClient()
  const toast = useToast()
  const [tab, setTab] = useState('health') // 'health' | 'security' | 'compliance'
  const [scanning, setScanning] = useState(false)
  const [expandedSec, setExpandedSec] = useState(null)
  const [ruleForm, setRuleForm] = useState({ pattern: '', reason: '', severity: 'warning' })

  const { data: computers = [] } = useQuery({ queryKey: ['computers'], queryFn: () => fetchComputers() })
  const { data: health = [], isLoading: healthLoading } = useQuery({ queryKey: ['ops-health'], queryFn: fetchAllHealth })
  const { data: security = [], isLoading: secLoading } = useQuery({ queryKey: ['ops-security'], queryFn: fetchAllSecurity })
  const { data: blacklist = [] } = useQuery({ queryKey: ['ops-blacklist'], queryFn: fetchBlacklist })
  const { data: violations = [] } = useQuery({ queryKey: ['ops-violations'], queryFn: fetchComplianceViolations })

  const allNames = computers.map(c => c.name)

  const handleScanHealth = async () => {
    if (!allNames.length) { toast('Ingen maskiner registrert', 'info'); return }
    setScanning(true)
    try {
      const res = await scanHealth(allNames)
      toast(res.message, 'info')
      setTimeout(() => qc.invalidateQueries(['ops-health']), 5000)
    } catch (e) {
      toast('Feil: ' + (e.response?.data?.detail || e.message), 'error')
    } finally {
      setScanning(false)
    }
  }

  const handleScanSecurity = async () => {
    if (!allNames.length) { toast('Ingen maskiner registrert', 'info'); return }
    setScanning(true)
    try {
      const res = await scanSecurity(allNames)
      toast(res.message, 'info')
      setTimeout(() => qc.invalidateQueries(['ops-security']), 6000)
    } catch (e) {
      toast('Feil: ' + (e.response?.data?.detail || e.message), 'error')
    } finally {
      setScanning(false)
    }
  }

  const handleAction = async (compName, action) => {
    const label = action === 'restart' ? 'starte om' : 'kjøre gpupdate /force på'
    if (!confirm(`Er du sikker på at du vil ${label} ${compName}?`)) return
    try {
      const res = await runRemoteAction([compName], action)
      const first = res[0]
      if (first?.Status === 'OK') {
        toast(`${action} på ${compName}: ${first.Output || 'OK'}`, 'success')
      } else {
        toast(`${compName}: ${first?.Error || first?.Status}`, 'error')
      }
    } catch (e) {
      toast('Feil: ' + (e.response?.data?.detail || e.message), 'error')
    }
  }

  const handleAddRule = async (e) => {
    e.preventDefault()
    try {
      await addBlacklist(ruleForm)
      toast(`La til "${ruleForm.pattern}" i svartelisten`, 'success')
      setRuleForm({ pattern: '', reason: '', severity: 'warning' })
      qc.invalidateQueries(['ops-blacklist'])
      qc.invalidateQueries(['ops-violations'])
    } catch (e) {
      toast('Feil: ' + (e.response?.data?.detail || e.message), 'error')
    }
  }

  const handleUninstall = async (comp, swName) => {
    if (!confirm(`Avinstallere "${swName}" fra ${comp}?`)) return
    toast(`Avinstallerer ${swName} på ${comp}...`, 'info')
    try {
      const res = await uninstallSoftware({ computers: [comp], package_name: swName })
      const first = res[0]
      if (first?.Status === 'Uninstalled') {
        toast(`${swName} avinstallert fra ${comp}`, 'success')
      } else {
        toast(`${comp}: ${first?.Error || first?.Status}`, 'error')
      }
    } catch (e) {
      toast('Feil: ' + (e.response?.data?.detail || e.message), 'error')
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="topbar">
        <div className="topbar-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Activity size={18} color="var(--accent)" />
          Drift, Sikkerhet & Compliance
        </div>
        <div className="topbar-actions">
          {tab === 'health' && (
            <button className="btn btn-primary btn-sm" onClick={handleScanHealth} disabled={scanning}>
              <RefreshCw size={14} /> Skann maskinhelse
            </button>
          )}
          {tab === 'security' && (
            <button className="btn btn-primary btn-sm" onClick={handleScanSecurity} disabled={scanning}>
              <ShieldCheck size={14} /> Skann sikkerhet & WU
            </button>
          )}
        </div>
      </div>

      {/* Faner */}
      <div style={{ display: 'flex', gap: 2, padding: '10px 24px 0', borderBottom: '1px solid var(--border)', background: 'var(--bg-secondary)', flexShrink: 0 }}>
        {[
          { id: 'health',     label: '💻 Maskinhelse & Handlinger' },
          { id: 'security',   label: '🛡️ Sikkerhet & Windows Update' },
          { id: 'compliance', label: `⚠️ Svarteliste & Compliance (${violations.length})` },
        ].map(t => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            style={{
              padding: '8px 18px', border: 'none', background: 'none', cursor: 'pointer',
              fontSize: 13, fontWeight: 500, fontFamily: 'inherit',
              color: tab === t.id ? 'var(--accent)' : 'var(--text-secondary)',
              borderBottom: tab === t.id ? '2px solid var(--accent)' : '2px solid transparent',
              marginBottom: -1,
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="page-content">
        {/* FANE 1: Maskinhelse */}
        {tab === 'health' && (
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            {healthLoading && <div className="loading"><div className="spinner" /> Laster...</div>}
            {!healthLoading && health.length === 0 && (
              <div className="empty" style={{ padding: 50 }}>
                <Cpu size={36} color="var(--text-muted)" />
                <div>Ingen helsedata ennå. Klikk «Skann maskinhelse» øverst.</div>
              </div>
            )}
            {health.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Maskin</th>
                      <th>CPU</th>
                      <th>RAM</th>
                      <th>Disker</th>
                      <th>Siste omstart</th>
                      <th>Innlogget</th>
                      <th>Handlinger</th>
                    </tr>
                  </thead>
                  <tbody>
                    {health.map(h => (
                      <tr key={h.computer_id}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{h.computer_name}</div>
                          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{h.manufacturer} {h.model}</div>
                        </td>
                        <td style={{ fontSize: 12 }}>
                          <div>{h.cpu_cores ? `${h.cpu_cores} kjerner` : '—'}</div>
                          {h.cpu_load != null && <span className="badge badge-blue">{h.cpu_load}% last</span>}
                        </td>
                        <td style={{ fontSize: 12 }}>
                          {h.total_ram_gb ? `${h.free_ram_gb ?? '?'} / ${h.total_ram_gb} GB fri` : '—'}
                        </td>
                        <td style={{ minWidth: 160 }}>
                          {(h.disks || []).map((d, i) => {
                            const pct = d.UsedPct || 0
                            const cls = pct >= 90 ? 'red' : pct >= 75 ? 'yellow' : 'green'
                            return (
                              <div key={i} style={{ marginBottom: 4 }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 2 }}>
                                  <span><HardDrive size={10} /> {d.DeviceID}</span>
                                  <span>{d.FreeGB} GB fri ({pct}%)</span>
                                </div>
                                <div className="progress-bar">
                                  <div className={`progress-fill ${cls}`} style={{ width: `${pct}%` }} />
                                </div>
                              </div>
                            )
                          })}
                        </td>
                        <td style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          {h.last_boot ? h.last_boot.replace('T', ' ') : '—'}
                        </td>
                        <td style={{ fontSize: 12 }}>{h.logged_in_users || '—'}</td>
                        <td>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button className="btn btn-secondary btn-sm" onClick={() => handleAction(h.computer_name, 'gpupdate')} title="Kjør gpupdate /force">
                              <Terminal size={12} /> GPUpdate
                            </button>
                            <button className="btn btn-danger btn-sm" onClick={() => handleAction(h.computer_name, 'restart')} title="Start om maskinen">
                              <RotateCw size={12} /> Restart
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* FANE 2: Sikkerhet & Windows Update */}
        {tab === 'security' && (
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            {secLoading && <div className="loading"><div className="spinner" /> Laster...</div>}
            {!secLoading && security.length === 0 && (
              <div className="empty" style={{ padding: 50 }}>
                <ShieldCheck size={36} color="var(--text-muted)" />
                <div>Ingen sikkerhetsdata ennå. Klikk «Skann sikkerhet & WU» øverst.</div>
              </div>
            )}
            {security.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Maskin</th>
                      <th>Defender</th>
                      <th>Brannmur</th>
                      <th>BitLocker (C:)</th>
                      <th>Ventende Windows Updates</th>
                    </tr>
                  </thead>
                  <tbody>
                    {security.map(s => (
                      <>
                        <tr key={s.computer_id} style={{ cursor: s.pending_updates > 0 ? 'pointer' : 'default' }}
                            onClick={() => s.pending_updates > 0 && setExpandedSec(expandedSec === s.computer_id ? null : s.computer_id)}>
                          <td style={{ fontWeight: 600 }}>{s.computer_name}</td>
                          <td>
                            <span className={`badge ${s.defender_enabled ? 'badge-green' : 'badge-red'}`}>
                              {s.defender_enabled ? <><CheckCircle size={10} /> Aktiv</> : <><XCircle size={10} /> Av</>}
                            </span>
                          </td>
                          <td>
                            <span className={`badge ${s.firewall_enabled ? 'badge-green' : 'badge-red'}`}>
                              {s.firewall_enabled ? <><CheckCircle size={10} /> På</> : <><XCircle size={10} /> Av</>}
                            </span>
                          </td>
                          <td style={{ fontSize: 12 }}>{s.bitlocker_status || '—'}</td>
                          <td>
                            <span className={`badge ${s.pending_updates > 0 ? 'badge-yellow' : 'badge-green'}`}>
                              {s.pending_updates} ventende
                            </span>
                          </td>
                        </tr>
                        {expandedSec === s.computer_id && s.updates?.length > 0 && (
                          <tr key={`${s.computer_id}-details`}>
                            <td colSpan={5} style={{ background: 'var(--bg-secondary)', padding: 12 }}>
                              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Ventende oppdateringer:</div>
                              {s.updates.map((u, idx) => (
                                <div key={idx} style={{ fontSize: 12, padding: '4px 0', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between' }}>
                                  <span>{u.title}</span>
                                  <span style={{ color: 'var(--text-muted)' }}>{u.kb} • {u.severity}</span>
                                </div>
                              ))}
                            </td>
                          </tr>
                        )}
                      </>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* FANE 3: Compliance & Svarteliste */}
        {tab === 'compliance' && (
          <div className="grid-2" style={{ alignItems: 'start' }}>
            {/* Venstre: Svarteliste-regler */}
            <div className="card">
              <div className="card-title"><ShieldAlert size={14} /> Uønsket programvare (Svarteliste)</div>
              <form onSubmit={handleAddRule} style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input className="input" style={{ flex: 1 }} placeholder="Programnavn / søkeord (f.eks. TeamViewer)"
                    value={ruleForm.pattern} onChange={e => setRuleForm(f => ({ ...f, pattern: e.target.value }))} required />
                  <select className="input" value={ruleForm.severity} onChange={e => setRuleForm(f => ({ ...f, severity: e.target.value }))}>
                    <option value="warning">Advarsel</option>
                    <option value="critical">Kritisk</option>
                  </select>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input className="input" style={{ flex: 1 }} placeholder="Begrunnelse (valgfritt)"
                    value={ruleForm.reason} onChange={e => setRuleForm(f => ({ ...f, reason: e.target.value }))} />
                  <button type="submit" className="btn btn-primary btn-sm"><Plus size={14} /> Legg til</button>
                </div>
              </form>

              {blacklist.length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Ingen regler lagt til ennå.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {blacklist.map(r => (
                    <div key={r.id} style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      padding: '8px 12px', borderRadius: 7, background: 'var(--bg-secondary)'
                    }}>
                      <div>
                        <span className={`badge ${r.severity === 'critical' ? 'badge-red' : 'badge-yellow'}`} style={{ marginRight: 8 }}>
                          {r.severity}
                        </span>
                        <strong style={{ fontSize: 13 }}>{r.pattern}</strong>
                        {r.reason && <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>{r.reason}</div>}
                      </div>
                      <button className="btn btn-danger btn-sm btn-icon" onClick={() => deleteBlacklist(r.id).then(() => { qc.invalidateQueries(['ops-blacklist']); qc.invalidateQueries(['ops-violations']) })}>
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Høyre: Funn / brudd */}
            <div className="card">
              <div className="card-title"><AlertTriangle size={14} /> Funn på nettverket ({violations.length})</div>
              {violations.length === 0 ? (
                <div className="empty" style={{ padding: 30 }}>
                  <CheckCircle size={32} color="var(--accent-green)" />
                  <div>Ingen brudd funnet mot svartelisten!</div>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {violations.map((v, i) => (
                    <div key={i} style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
                      padding: '10px 12px', borderRadius: 8, background: 'var(--bg-secondary)',
                      borderLeft: `3px solid ${v.severity === 'critical' ? 'var(--accent-red)' : 'var(--accent-yellow)'}`
                    }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>{v.software_name}</div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          Maskin: <strong style={{ color: 'var(--accent)' }}>{v.computer_name}</strong> • v{v.version || '?'}
                        </div>
                      </div>
                      <button className="btn btn-danger btn-sm" onClick={() => handleUninstall(v.computer_name, v.software_name)}>
                        <Trash2 size={12} /> Avinstaller
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
