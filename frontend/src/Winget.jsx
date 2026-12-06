import { useState, useEffect, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Package, Search, Download, RefreshCw, ArrowUpCircle,
  CheckCircle, XCircle, Clock, ChevronDown, ChevronUp,
  AlertTriangle, Loader, Monitor, Zap, List, Store
} from 'lucide-react'
import { fetchComputers } from './api'
import {
  wingetSearch, wingetDeploy, wingetUpgrade,
  wingetCheckUpdates, wingetGetUpgradable,
  wingetUpgradableStats, wingetJobs, wingetJob
} from './wingetApi'
import { addToCatalog } from './portalApi'
import { useToast } from './Toast'

// ─── Felles: maskin-velger ────────────────────────────────────────────────
function ComputerPicker({ selected, onChange }) {
  const [filter, setFilter] = useState('')
  const { data: computers = [] } = useQuery({
    queryKey: ['computers'],
    queryFn: () => fetchComputers(),
  })
  const filtered = computers.filter(c => {
    const q = filter.trim().toLowerCase()
    if (!q) return true
    return c.name.toLowerCase().includes(q)
      || (c.os || '').toLowerCase().includes(q)
      || (c.ip || '').toLowerCase().includes(q)
  })
  const visibleNames = filtered.map(c => c.name)
  const allVisibleSelected = visibleNames.length > 0 && visibleNames.every(n => selected.includes(n))
  const toggleAll = () => {
    if (allVisibleSelected) {
      onChange(selected.filter(n => !visibleNames.includes(n)))
    } else {
      onChange(Array.from(new Set([...selected, ...visibleNames])))
    }
  }
  const toggle = (name) => onChange(
    selected.includes(name) ? selected.filter(n => n !== name) : [...selected, name]
  )

  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden' }}>
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '8px 12px', background: 'var(--bg-secondary)',
        borderBottom: '1px solid var(--border)',
        fontSize: 12,
      }}>
        <span style={{ color: 'var(--text-secondary)' }}>
          {selected.length} / {computers.length} maskiner valgt
        </span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={toggleAll}>
          {allVisibleSelected ? 'Fjern alle' : 'Velg alle'}
        </button>
      </div>
      {computers.length > 0 && (
        <div style={{ padding: '6px 8px', borderBottom: '1px solid var(--border)', background: 'var(--bg-secondary)' }}>
          <input
            className="input"
            style={{ width: '100%', fontSize: 12, padding: '5px 8px' }}
            placeholder="🔍 Søk etter maskin, OS eller IP..."
            value={filter}
            onChange={e => setFilter(e.target.value)}
          />
        </div>
      )}
      <div style={{ maxHeight: 240, overflowY: 'auto' }}>
        {computers.length === 0
          ? <div style={{ padding: 12, fontSize: 12, color: 'var(--text-muted)', textAlign: 'center' }}>
              Ingen maskiner i databasen. Legg til under "Datamaskiner".
            </div>
          : filtered.length === 0
          ? <div style={{ padding: 12, fontSize: 12, color: 'var(--text-muted)', textAlign: 'center' }}>
              Ingen treff på «{filter}»
            </div>
          : filtered.map(c => (
            <label key={c.name} style={{
              display: 'flex', alignItems: 'center', gap: 8,
              padding: '7px 12px', cursor: 'pointer', fontSize: 13,
              borderBottom: '1px solid rgba(45,50,82,0.4)',
              background: selected.includes(c.name) ? 'rgba(79,142,247,0.07)' : 'transparent',
              transition: 'background 0.1s',
            }}>
              <input type="checkbox" checked={selected.includes(c.name)}
                onChange={() => toggle(c.name)} style={{ accentColor: 'var(--accent)' }} />
              <div style={{ width: 7, height: 7, borderRadius: '50%', flexShrink: 0,
                background: c.online ? 'var(--accent-green)' : '#374151' }} />
              <span style={{ flex: 1, color: 'var(--text-primary)', fontWeight: 500 }}>{c.name}</span>
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {c.os?.replace('Microsoft Windows ', 'Win') || c.ip || ''}
              </span>
            </label>
          ))
        }
      </div>
    </div>
  )
}

// ─── Job status badge ─────────────────────────────────────────────────────
function JobBadge({ status }) {
  const map = {
    pending:   ['badge-yellow', <Clock size={10} />,     'Venter'],
    running:   ['badge-blue',   <Loader size={10} className="spin-icon" />, 'Kjører'],
    completed: ['badge-green',  <CheckCircle size={10} />, 'Fullført'],
    failed:    ['badge-red',    <XCircle size={10} />,    'Feilet'],
  }
  const [cls, icon, label] = map[status] || ['badge-gray', null, status]
  return <span className={`badge ${cls}`}>{icon} {label}</span>
}

// ─── Live jobb-panel ─────────────────────────────────────────────────────
function JobPanel({ jobId, onClose }) {
  const [job, setJob] = useState(null)
  const intervalRef = useRef(null)

  useEffect(() => {
    const poll = async () => {
      try {
        const j = await wingetJob(jobId)
        setJob(j)
        if (j.status === 'completed' || j.status === 'failed') {
          clearInterval(intervalRef.current)
        }
      } catch {}
    }
    poll()
    intervalRef.current = setInterval(poll, 2500)
    return () => clearInterval(intervalRef.current)
  }, [jobId])

  if (!job) return <div className="loading"><div className="spinner" /> Henter jobbstatus...</div>

  const results = Array.isArray(job.results) ? job.results : []

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
        <JobBadge status={job.status} />
        <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
          {job.type === 'install' ? `Installerer ${job.package_id}` :
           job.type === 'upgrade' ? `Oppdaterer ${job.package_id === '__ALL__' ? 'alle pakker' : job.package_id}` :
           'Sjekker oppdateringer'}
        </span>
        {(job.status === 'running' || job.status === 'pending') &&
          <div className="spinner" style={{ width: 14, height: 14 }} />}
      </div>

      {results.length > 0 && (
        <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th style={{ textAlign: 'left', padding: '6px 8px', color: 'var(--text-muted)', borderBottom: '1px solid var(--border)' }}>Maskin</th>
              <th style={{ textAlign: 'left', padding: '6px 8px', color: 'var(--text-muted)', borderBottom: '1px solid var(--border)' }}>Status</th>
              <th style={{ textAlign: 'left', padding: '6px 8px', color: 'var(--text-muted)', borderBottom: '1px solid var(--border)' }}>Detaljer</th>
            </tr>
          </thead>
          <tbody>
            {results.map((r, i) => {
              const statusColor = {
                Installed: 'var(--accent-green)', AlreadyInstalled: 'var(--accent-yellow)',
                Updated: 'var(--accent-green)', Failed: 'var(--accent-red)',
                Error: 'var(--accent-red)', Unreachable: 'var(--text-muted)',
              }[r.Status] || 'var(--text-secondary)'
              return (
                <tr key={i} style={{ borderBottom: '1px solid rgba(45,50,82,0.4)' }}>
                  <td style={{ padding: '6px 8px', color: 'var(--text-primary)', fontWeight: 500 }}>
                    {r.ComputerName || r.computer_name || '—'}
                  </td>
                  <td style={{ padding: '6px 8px', color: statusColor, fontWeight: 600 }}>
                    {r.Status}
                  </td>
                  <td style={{ padding: '6px 8px', color: 'var(--text-muted)', maxWidth: 280,
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {r.Error || r.Output?.slice(0, 120) || '—'}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}

      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
        <button className="btn btn-secondary btn-sm" onClick={onClose}>Lukk</button>
      </div>
    </div>
  )
}


// ════════════════════════════════════════════════════════════════════════════
// FANE 1 – Søk og installer
// ════════════════════════════════════════════════════════════════════════════
function SearchTab() {
  const toast = useToast()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState(null)
  const [loading, setLoading] = useState(false)
  const [selected, setSelected] = useState(null) // valgt pakke
  const [computers, setComputers] = useState([])
  const [silent, setSilent] = useState(true)
  const [allUsers, setAllUsers] = useState(true)
  const [deploying, setDeploying] = useState(false)
  const [activeJob, setActiveJob] = useState(null)
  const [publishOpen, setPublishOpen] = useState(false)
  const [pubCategory, setPubCategory] = useState('Generelt')
  const [pubDesc, setPubDesc] = useState('')
  const qc = useQueryClient()

  const handlePublish = async (e) => {
    e.preventDefault()
    if (!selected) return
    try {
      await addToCatalog({
        package_id: selected.id,
        name: selected.name,
        version: selected.version,
        category: pubCategory,
        description: pubDesc,
        silent,
        all_users: allUsers,
        enabled: true,
      })
      toast(`${selected.name} er nå tilgjengelig i klientportalen!`, 'success')
      setPublishOpen(false)
      setPubDesc('')
      qc.invalidateQueries(['portal-catalog-admin'])
    } catch (err) {
      toast('Feil: ' + (err.response?.data?.detail || err.message), 'error')
    }
  }

  const handleSearch = async (e) => {
    e?.preventDefault()
    if (!query.trim()) return
    setLoading(true)
    setResults(null)
    setSelected(null)
    try {
      const data = await wingetSearch(query)
      setResults(data)
    } catch (e) {
      toast('Søkefeil: ' + (e.response?.data?.detail || e.message), 'error')
    } finally {
      setLoading(false)
    }
  }

  const handleDeploy = async () => {
    if (!selected || computers.length === 0) return
    setDeploying(true)
    try {
      const { job_id } = await wingetDeploy({
        package_id:   selected.id,
        package_name: selected.name,
        computers,
        silent,
        all_users: allUsers,
      })
      toast(`Installasjon startet for ${computers.length} maskin(er)`, 'success')
      setActiveJob(job_id)
    } catch (e) {
      toast('Feil: ' + (e.response?.data?.detail || e.message), 'error')
    } finally {
      setDeploying(false)
    }
  }

  return (
    <div style={{ display: 'flex', gap: 16, flex: 1, overflow: 'hidden' }}>
      {/* Søk + resultater */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 12, overflowY: 'auto' }}>
        <form onSubmit={handleSearch} style={{ display: 'flex', gap: 8 }}>
          <input
            className="input"
            style={{ flex: 1, fontSize: 14 }}
            placeholder="Søk etter pakke, f.eks. 'VLC', '7-zip', 'Google Chrome'..."
            value={query}
            onChange={e => setQuery(e.target.value)}
            autoFocus
          />
          <button type="submit" className="btn btn-primary" disabled={loading}>
            {loading ? <div className="spinner" style={{ width: 16, height: 16 }} /> : <Search size={15} />}
            Søk
          </button>
        </form>

        {/* Resultater */}
        {results && (
          <div className="card" style={{ padding: 0, flex: 1, overflow: 'hidden' }}>
            <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)', fontSize: 12, color: 'var(--text-secondary)' }}>
              {results.count} resultater for «{results.query}»
              {results.error && <span style={{ color: 'var(--accent-red)', marginLeft: 8 }}>⚠ {results.error}</span>}
            </div>
            <div style={{ overflowY: 'auto', maxHeight: 480 }}>
              {(results.results || []).map((pkg, i) => (
                <div
                  key={i}
                  onClick={() => setSelected(pkg)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 12,
                    padding: '10px 14px', borderBottom: '1px solid rgba(45,50,82,0.5)',
                    cursor: 'pointer',
                    background: selected?.id === pkg.id ? 'rgba(79,142,247,0.1)' : 'transparent',
                    transition: 'background 0.1s',
                  }}
                >
                  <Package size={16} color={selected?.id === pkg.id ? 'var(--accent)' : 'var(--text-muted)'} style={{ flexShrink: 0 }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {pkg.name}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                      {pkg.id}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{pkg.version || '—'}</div>
                    <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{pkg.source}</div>
                  </div>
                  {selected?.id === pkg.id && (
                    <CheckCircle size={16} color="var(--accent)" />
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {!results && !loading && (
          <div className="card">
            <div className="empty" style={{ padding: 48 }}>
              <Package size={40} color="var(--text-muted)" />
              <div style={{ fontSize: 15, fontWeight: 600, marginTop: 8 }}>Søk etter pakker</div>
              <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                Søker i winget-katalogen (msstore + winget-kilde)
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Deploy-panel */}
      <div style={{ width: 320, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 12, overflowY: 'auto', minHeight: 0, paddingRight: 4 }}>
        {/* Valgt pakke */}
        <div className="card">
          <div className="card-title"><Download size={14} /> Deploy til maskiner</div>
          {selected ? (
            <>
              <div style={{ background: 'var(--bg-secondary)', borderRadius: 8, padding: 12, marginBottom: 12 }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 4 }}>{selected.name}</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'monospace' }}>{selected.id}</div>
                {selected.version && <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 4 }}>v{selected.version}</div>}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12, fontSize: 13 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', color: 'var(--text-secondary)' }}>
                  <input type="checkbox" checked={silent} onChange={e => setSilent(e.target.checked)} style={{ accentColor: 'var(--accent)' }} />
                  Stille installasjon (--silent)
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', color: 'var(--text-secondary)' }}>
                  <input type="checkbox" checked={allUsers} onChange={e => setAllUsers(e.target.checked)} style={{ accentColor: 'var(--accent)' }} />
                  Alle brukere (--scope machine)
                </label>
              </div>

              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 6 }}>Velg målmaskiner:</div>
              <ComputerPicker selected={computers} onChange={setComputers} />

              <button
                className="btn btn-primary"
                style={{ width: '100%', marginTop: 12, justifyContent: 'center' }}
                disabled={computers.length === 0 || deploying}
                onClick={handleDeploy}
              >
                {deploying
                  ? <><div className="spinner" style={{ width: 14, height: 14 }} /> Starter...</>
                  : <><Download size={14} /> Installer på {computers.length} maskin{computers.length !== 1 ? 'er' : ''}</>
                }
              </button>

              <button
                className="btn btn-secondary"
                style={{ width: '100%', marginTop: 8, justifyContent: 'center' }}
                onClick={() => setPublishOpen(true)}
              >
                <Store size={14} /> Gjør tilgjengelig for brukere
              </button>
            </>
          ) : (
            <div style={{ color: 'var(--text-muted)', fontSize: 13, textAlign: 'center', padding: '20px 0' }}>
              Søk og klikk på en pakke for å velge den
            </div>
          )}
        </div>

        {/* Modal: Publiser til klientportal */}
        {publishOpen && selected && (
          <div className="modal-overlay" onClick={() => setPublishOpen(false)}>
            <div className="modal" onClick={e => e.stopPropagation()}>
              <div className="modal-title">
                Gjør tilgjengelig i klientportalen
                <button className="btn btn-secondary btn-sm" onClick={() => setPublishOpen(false)}>✕</button>
              </div>
              <form onSubmit={handlePublish} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ background: 'var(--bg-secondary)', padding: 10, borderRadius: 8 }}>
                  <div style={{ fontWeight: 600 }}>{selected.name}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'monospace' }}>{selected.id}</div>
                </div>
                <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  Kategori
                  <select className="input" style={{ display: 'block', width: '100%', marginTop: 4 }}
                    value={pubCategory} onChange={e => setPubCategory(e.target.value)}>
                    {['Generelt', 'Nettleser', 'Kontor', 'Media', 'Verktøy', 'Kommunikasjon', 'Utvikling', 'Sikkerhet'].map(c => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  Beskrivelse for ansatte
                  <input className="input" style={{ display: 'block', width: '100%', marginTop: 4 }}
                    placeholder="Kort forklaring av programmet..."
                    value={pubDesc} onChange={e => setPubDesc(e.target.value)} />
                </label>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                  <button type="button" className="btn btn-secondary" onClick={() => setPublishOpen(false)}>Avbryt</button>
                  <button type="submit" className="btn btn-primary"><Store size={14} /> Publiser</button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Aktiv jobb */}
        {activeJob && (
          <div className="card">
            <div className="card-title"><Zap size={14} /> Pågående jobb</div>
            <JobPanel jobId={activeJob} onClose={() => setActiveJob(null)} />
          </div>
        )}
      </div>
    </div>
  )
}


// ════════════════════════════════════════════════════════════════════════════
// FANE 2 – Oppdateringer
// ════════════════════════════════════════════════════════════════════════════
function UpdatesTab() {
  const toast = useToast()
  const qc = useQueryClient()
  const [computers, setComputers] = useState([])
  const [checking, setChecking] = useState(false)
  const [checkJob, setCheckJob] = useState(null)
  const [upgradeJob, setUpgradeJob] = useState(null)
  const [selectedForUpgrade, setSelectedForUpgrade] = useState([]) // {computer, package_id}
  const [upgradeComputers, setUpgradeComputers] = useState([])
  const [expandedComputer, setExpandedComputer] = useState(null)

  const { data: stats } = useQuery({
    queryKey: ['winget-upgrade-stats'],
    queryFn: wingetUpgradableStats,
    refetchInterval: 15000,
  })

  const { data: upgradable = [], isLoading } = useQuery({
    queryKey: ['winget-upgradable'],
    queryFn: () => wingetGetUpgradable(),
    refetchInterval: 15000,
  })

  // Grupper per maskin
  const byComputer = {}
  for (const pkg of upgradable) {
    if (!byComputer[pkg.computer_name]) byComputer[pkg.computer_name] = []
    byComputer[pkg.computer_name].push(pkg)
  }

  const handleCheckUpdates = async () => {
    if (!computers.length) { toast('Velg minst én maskin', 'info'); return }
    setChecking(true)
    try {
      const { job_id } = await wingetCheckUpdates(computers)
      setCheckJob(job_id)
      toast(`Sjekker oppdateringer på ${computers.length} maskin(er)...`, 'info')
      // Poll til ferdig, så oppdater
      const poll = async () => {
        const j = await wingetJob(job_id)
        if (j.status === 'running' || j.status === 'pending') {
          setTimeout(poll, 3000)
        } else {
          qc.invalidateQueries(['winget-upgradable'])
          qc.invalidateQueries(['winget-upgrade-stats'])
          setChecking(false)
          toast('Oppdateringssjekk ferdig!', 'success')
        }
      }
      setTimeout(poll, 3000)
    } catch (e) {
      toast('Feil: ' + e.message, 'error')
      setChecking(false)
    }
  }

  const handleUpgradeAll = async () => {
    if (!upgradeComputers.length) { toast('Velg minst én maskin', 'info'); return }
    try {
      const { job_id } = await wingetUpgrade({ computers: upgradeComputers, upgrade_all: true })
      setUpgradeJob(job_id)
      toast(`Oppdaterer alle pakker på ${upgradeComputers.length} maskin(er)`, 'success')
    } catch (e) {
      toast('Feil: ' + e.message, 'error')
    }
  }

  const handleUpgradePkg = async (computer, packageId) => {
    try {
      const { job_id } = await wingetUpgrade({ computers: [computer], package_id: packageId })
      setUpgradeJob(job_id)
      toast(`Oppdaterer ${packageId} på ${computer}`, 'info')
    } catch (e) {
      toast('Feil: ' + e.message, 'error')
    }
  }

  return (
    <div style={{ display: 'flex', gap: 16, flex: 1, overflow: 'hidden' }}>
      {/* Venstre: kontroller + statistikk */}
      <div style={{ width: 280, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
        {/* Stats */}
        <div className="card">
          <div className="card-title"><AlertTriangle size={14} /> Oppdateringsstatus</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Ventende oppdateringer</div>
              <div style={{ fontSize: 28, fontWeight: 700, color: stats?.total_updates ? 'var(--accent-yellow)' : 'var(--accent-green)' }}>
                {stats?.total_updates ?? '—'}
              </div>
            </div>
            <div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Maskiner med oppdateringer</div>
              <div style={{ fontSize: 20, fontWeight: 600, color: 'var(--text-primary)' }}>
                {stats?.computers_with_updates ?? '—'}
              </div>
            </div>
          </div>
        </div>

        {/* Sjekk-knapp */}
        <div className="card">
          <div className="card-title"><Search size={14} /> Sjekk oppdateringer</div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8 }}>
            Velg maskiner å sjekke:
          </div>
          <ComputerPicker selected={computers} onChange={setComputers} />
          <button
            className="btn btn-primary"
            style={{ width: '100%', marginTop: 10, justifyContent: 'center' }}
            disabled={checking || !computers.length}
            onClick={handleCheckUpdates}
          >
            {checking
              ? <><div className="spinner" style={{ width: 14, height: 14 }} /> Sjekker...</>
              : <><Search size={14} /> Sjekk nå</>
            }
          </button>
        </div>

        {/* Oppgrader alle */}
        <div className="card">
          <div className="card-title"><ArrowUpCircle size={14} /> Oppgrader alt</div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8 }}>
            Kjør «winget upgrade --all» på maskiner:
          </div>
          <ComputerPicker selected={upgradeComputers} onChange={setUpgradeComputers} />
          <button
            className="btn btn-primary"
            style={{ width: '100%', marginTop: 10, justifyContent: 'center', background: 'var(--accent-yellow)', borderColor: 'var(--accent-yellow)' }}
            disabled={!upgradeComputers.length}
            onClick={handleUpgradeAll}
          >
            <ArrowUpCircle size={14} /> Oppgrader alle pakker
          </button>
        </div>
      </div>

      {/* Høyre: oppdateringsliste */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 12, overflowY: 'auto' }}>
        {/* Aktiv jobb */}
        {upgradeJob && (
          <div className="card">
            <div className="card-title"><Zap size={14} /> Pågående oppgradering</div>
            <JobPanel jobId={upgradeJob} onClose={() => setUpgradeJob(null)} />
          </div>
        )}

        {isLoading && <div className="loading"><div className="spinner" /> Henter oppdateringsdata...</div>}

        {!isLoading && Object.keys(byComputer).length === 0 && (
          <div className="card">
            <div className="empty" style={{ padding: 48 }}>
              <CheckCircle size={40} color="var(--accent-green)" />
              <div style={{ fontSize: 15, fontWeight: 600, marginTop: 8 }}>Ingen ventende oppdateringer</div>
              <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                Bruk "Sjekk oppdateringer" til venstre for å sjekke klientene
              </div>
            </div>
          </div>
        )}

        {Object.entries(byComputer).map(([comp, pkgs]) => (
          <div key={comp} className="card" style={{ padding: 0, overflow: 'hidden' }}>
            {/* Maskin-header */}
            <div
              style={{
                display: 'flex', alignItems: 'center', gap: 10,
                padding: '12px 16px', background: 'var(--bg-secondary)',
                borderBottom: expandedComputer === comp ? '1px solid var(--border)' : 'none',
                cursor: 'pointer',
              }}
              onClick={() => setExpandedComputer(expandedComputer === comp ? null : comp)}
            >
              <Monitor size={15} color="var(--accent)" />
              <span style={{ fontWeight: 600, color: 'var(--text-primary)', flex: 1 }}>{comp}</span>
              <span className="badge badge-yellow">{pkgs.length} oppdatering{pkgs.length !== 1 ? 'er' : ''}</span>
              <button
                className="btn btn-secondary btn-sm"
                onClick={e => { e.stopPropagation(); handleUpgradePkg(comp, null); /* winget upgrade --all on this machine */ wingetUpgrade({ computers: [comp], upgrade_all: true }).then(r => setUpgradeJob(r.job_id)).catch(() => {}) }}
                title="Oppdater alle på denne maskinen"
              >
                <ArrowUpCircle size={12} /> Oppdater alle
              </button>
              {expandedComputer === comp ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </div>

            {expandedComputer === comp && (
              <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <th style={{ padding: '7px 14px', textAlign: 'left', color: 'var(--text-muted)', borderBottom: '1px solid var(--border)' }}>Pakkenavn</th>
                    <th style={{ padding: '7px 14px', textAlign: 'left', color: 'var(--text-muted)', borderBottom: '1px solid var(--border)' }}>Nåværende</th>
                    <th style={{ padding: '7px 14px', textAlign: 'left', color: 'var(--text-muted)', borderBottom: '1px solid var(--border)' }}>Tilgjengelig</th>
                    <th style={{ padding: '7px 14px', textAlign: 'left', color: 'var(--text-muted)', borderBottom: '1px solid var(--border)' }}></th>
                  </tr>
                </thead>
                <tbody>
                  {pkgs.map((p, i) => (
                    <tr key={i} style={{ borderBottom: '1px solid rgba(45,50,82,0.4)' }}>
                      <td style={{ padding: '8px 14px', color: 'var(--text-primary)', fontWeight: 500 }}>{p.package_name}</td>
                      <td style={{ padding: '8px 14px', color: 'var(--text-muted)', fontFamily: 'monospace' }}>{p.current_ver}</td>
                      <td style={{ padding: '8px 14px', fontFamily: 'monospace' }}>
                        <span className="badge badge-yellow">{p.available_ver}</span>
                      </td>
                      <td style={{ padding: '8px 14px' }}>
                        <button className="btn btn-primary btn-sm"
                          onClick={() => handleUpgradePkg(comp, p.package_id).then(r => setUpgradeJob(r?.job_id))}>
                          <ArrowUpCircle size={11} /> Oppdater
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}


// ════════════════════════════════════════════════════════════════════════════
// FANE 3 – Jobblogg
// ════════════════════════════════════════════════════════════════════════════
function JobsTab() {
  const [activeJob, setActiveJob] = useState(null)
  const { data: jobs = [], isLoading, refetch } = useQuery({
    queryKey: ['winget-jobs'],
    queryFn: () => wingetJobs(),
    refetchInterval: 5000,
  })

  return (
    <div style={{ flex: 1, overflowY: 'auto' }}>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 10 }}>
        <button className="btn btn-secondary btn-sm" onClick={() => refetch()}>
          <RefreshCw size={13} /> Oppdater
        </button>
      </div>

      {isLoading && <div className="loading"><div className="spinner" /></div>}
      {!isLoading && jobs.length === 0 && (
        <div className="empty"><List size={32} color="var(--text-muted)" /><div>Ingen jobber ennå</div></div>
      )}

      <div className="card" style={{ padding: 0 }}>
        <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              {['Type', 'Pakke', 'Maskiner', 'Status', 'Startet', 'Ferdig', ''].map(h => (
                <th key={h} style={{ padding: '9px 12px', textAlign: 'left', color: 'var(--text-muted)', borderBottom: '1px solid var(--border)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {jobs.map(j => (
              <tr key={j.id} style={{ borderBottom: '1px solid rgba(45,50,82,0.4)' }}>
                <td style={{ padding: '9px 12px', color: 'var(--text-primary)', fontWeight: 500 }}>
                  {j.type === 'install' ? '📦 Installer' : j.type === 'upgrade' ? '⬆️ Oppgrader' : '🔍 Sjekk'}
                </td>
                <td style={{ padding: '9px 12px', color: 'var(--text-secondary)', fontFamily: 'monospace' }}>
                  {j.package_id === '__ALL__' ? '(alle)' : j.package_id || '—'}
                </td>
                <td style={{ padding: '9px 12px', color: 'var(--text-muted)' }}>
                  {j.computers ? j.computers.split(',').length + ' maskiner' : '—'}
                </td>
                <td style={{ padding: '9px 12px' }}><JobBadge status={j.status} /></td>
                <td style={{ padding: '9px 12px', color: 'var(--text-muted)' }}>{j.created_at?.replace('T', ' ').slice(0, 16) || '—'}</td>
                <td style={{ padding: '9px 12px', color: 'var(--text-muted)' }}>{j.finished_at?.replace('T', ' ').slice(0, 16) || '—'}</td>
                <td style={{ padding: '9px 12px' }}>
                  <button className="btn btn-secondary btn-sm" onClick={() => setActiveJob(activeJob === j.id ? null : j.id)}>
                    {activeJob === j.id ? 'Skjul' : 'Detaljer'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {activeJob && (
        <div className="modal-overlay" onClick={() => setActiveJob(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-title">Jobbdetaljer <button className="btn btn-secondary btn-sm" onClick={() => setActiveJob(null)}>✕</button></div>
            <JobPanel jobId={activeJob} onClose={() => setActiveJob(null)} />
          </div>
        </div>
      )}
    </div>
  )
}


// ════════════════════════════════════════════════════════════════════════════
// HOVED-KOMPONENT
// ════════════════════════════════════════════════════════════════════════════
export default function Winget() {
  const [tab, setTab] = useState('search')

  const tabs = [
    { id: 'search',  label: '🔍 Søk og installer', icon: Search },
    { id: 'updates', label: '⬆️ Oppdateringer',    icon: ArrowUpCircle },
    { id: 'jobs',    label: '📋 Jobblogg',          icon: List },
  ]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="topbar">
        <div className="topbar-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Package size={18} color="var(--accent)" />
          Winget – Pakkebehandling
        </div>
      </div>

      {/* Tab-navigasjon */}
      <div style={{ display: 'flex', gap: 2, padding: '10px 24px 0', borderBottom: '1px solid var(--border)', background: 'var(--bg-secondary)', flexShrink: 0 }}>
        {tabs.map(t => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            style={{
              padding: '8px 18px', border: 'none', background: 'none', cursor: 'pointer',
              fontSize: 13, fontWeight: 500, fontFamily: 'inherit',
              color: tab === t.id ? 'var(--accent)' : 'var(--text-secondary)',
              borderBottom: tab === t.id ? '2px solid var(--accent)' : '2px solid transparent',
              marginBottom: -1,
              transition: 'all 0.15s',
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="page-content" style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
        {tab === 'search'  && <SearchTab />}
        {tab === 'updates' && <UpdatesTab />}
        {tab === 'jobs'    && <JobsTab />}
      </div>
    </div>
  )
}
