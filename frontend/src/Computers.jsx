import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Monitor, Server, Plus, Trash2, Scan, RefreshCw, Wifi, ChevronRight, Package } from 'lucide-react'
import { fetchComputers, triggerComputerScan, pingComputers, triggerSoftwareScan, fetchSoftwareByComputer, updateComputerCategory } from './api'
import api from './api'
import { useToast } from './Toast'
import TooltipBtn from './TooltipBtn'

export default function Computers() {
  const qc = useQueryClient()
  const toast = useToast()
  const [addOpen, setAddOpen] = useState(false)
  const [form, setForm] = useState({ name: '', dns_hostname: '', ip: '', description: '', category: 'client' })
  const [selected, setSelected] = useState(null)
  const [selectedSW, setSelectedSW] = useState([])
  const [swLoading, setSwLoading] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [pinging, setPinging] = useState(false)
  const [scanningSw, setScanningSw] = useState(false)
  const [categoryFilter, setCategoryFilter] = useState('all')

  const { data: computers = [], isLoading } = useQuery({
    queryKey: ['computers'],
    queryFn: () => fetchComputers(),
    refetchInterval: 30000,
  })

  const handleAdd = async (e) => {
    e.preventDefault()
    try {
      await api.post('/computers', form)
      toast('Datamaskin lagt til', 'success')
      setAddOpen(false)
      setForm({ name: '', dns_hostname: '', ip: '', description: '', category: 'client' })
      qc.invalidateQueries(['computers'])
    } catch (e) {
      toast('Feil: ' + (e.response?.data?.detail || e.message), 'error')
    }
  }

  const handleDelete = async (name) => {
    if (!confirm(`Slett ${name} og all tilhørende data?`)) return
    try {
      await api.delete(`/computers/${name}`)
      toast(`${name} slettet`, 'success')
      if (selected?.name === name) setSelected(null)
      qc.invalidateQueries(['computers'])
    } catch (e) {
      toast('Feil ved sletting', 'error')
    }
  }

  const handleScanAll = async () => {
    setScanning(true)
    try {
      await triggerComputerScan()
      toast('Synkroniserer maskiner fra AD...', 'info')
      setTimeout(() => qc.invalidateQueries(['computers']), 5000)
    } catch (e) {
      toast('Feil: ' + e.message, 'error')
    } finally {
      setScanning(false)
    }
  }

  const handleRefresh = async () => {
    setPinging(true)
    try {
      const res = await pingComputers()
      const updated = await qc.fetchQuery({ queryKey: ['computers'], queryFn: () => fetchComputers() })
      if (selected) {
        const fresh = updated.find(c => c.name === selected.name)
        if (fresh) setSelected(fresh)
      }
      toast(`Status oppdatert: ${res.online} av ${res.total} online`, 'success')
    } catch (e) {
      toast('Feil ved oppdatering: ' + (e.response?.data?.detail || e.message), 'error')
    } finally {
      setPinging(false)
    }
  }

  const handleScanSoftware = async (names, wait = false) => {
    if (wait) setScanningSw(true)
    try {
      const res = await triggerSoftwareScan(names, wait)
      if (wait) {
        if (res.errors?.length) {
          toast(res.errors[0], 'error')
        } else {
          toast(res.message || 'Programvareskanning fullført', 'success')
        }
        const updated = await qc.fetchQuery({ queryKey: ['computers'], queryFn: () => fetchComputers() })
        if (selected && names.includes(selected.name)) {
          const fresh = updated.find(c => c.name === selected.name)
          if (fresh) setSelected(fresh)
          const sw = await fetchSoftwareByComputer(selected.name)
          setSelectedSW(sw)
        }
      } else {
        toast(`Skanner programvare på ${names.length} maskiner...`, 'info')
      }
    } catch (e) {
      toast('Feil: ' + (e.response?.data?.detail || e.message), 'error')
    } finally {
      if (wait) setScanningSw(false)
    }
  }

  const selectComputer = async (c) => {
    setSelected(c)
    setSwLoading(true)
    try {
      const sw = await fetchSoftwareByComputer(c.name)
      setSelectedSW(sw)
    } catch {
      setSelectedSW([])
    } finally {
      setSwLoading(false)
    }
  }

  const handleCategoryChange = async (name, category) => {
    try {
      await updateComputerCategory(name, category)
      setSelected(s => (s?.name === name ? { ...s, category } : s))
      qc.invalidateQueries(['computers'])
      toast(`${name} satt som ${category === 'server' ? 'Server' : 'Klient'}`, 'success')
    } catch (e) {
      toast('Feil: ' + (e.response?.data?.detail || e.message), 'error')
    }
  }

  const online = computers.filter(c => c.online)
  const offline = computers.filter(c => !c.online)
  const clientCount = computers.filter(c => (c.category || 'client') === 'client').length
  const serverCount = computers.filter(c => c.category === 'server').length
  const filteredComputers = computers.filter(c => {
    const cat = c.category || 'client'
    return categoryFilter === 'all' || cat === categoryFilter
  })

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="topbar">
        <div className="topbar-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Monitor size={18} color="var(--accent)" />
          Datamaskiner
          <span className="badge badge-green"><Wifi size={10} /> {online.length} online</span>
          <span className="badge badge-gray">{offline.length} offline</span>
        </div>
        <div className="topbar-actions">
          <button className="btn btn-secondary btn-sm" onClick={handleRefresh} disabled={pinging} title="Oppdater online-status (ping)">
            <RefreshCw size={14} className={pinging ? 'spin-icon' : ''} /> {pinging ? 'Pinger...' : 'Oppdater'}
          </button>
          <button className="btn btn-secondary btn-sm" onClick={handleScanAll} disabled={scanning}>
            {scanning ? <><div className="spinner" style={{ width: 14, height: 14 }} /> Synker...</> : <><Scan size={14} /> Synk AD</>}
          </button>
          <button className="btn btn-primary btn-sm" onClick={() => setAddOpen(true)}>
            <Plus size={14} /> Legg til
          </button>
          {computers.length > 0 && (
            <button className="btn btn-primary btn-sm" onClick={() => handleScanSoftware(computers.map(c => c.name))}>
              <Scan size={14} /> Skann alle
            </button>
          )}
        </div>
      </div>

      <div className="page-content" style={{ display: 'flex', gap: 16, flex: 1, overflow: 'hidden' }}>
        {/* Computer list */}
        <div style={{ width: 320, flexShrink: 0, overflowY: 'auto' }}>
          <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
            {[
              { id: 'all', label: `Alle (${computers.length})` },
              { id: 'client', label: `Klienter (${clientCount})` },
              { id: 'server', label: `Servere (${serverCount})` },
            ].map(tab => (
              <button
                key={tab.id}
                className={`btn btn-sm ${categoryFilter === tab.id ? 'btn-primary' : 'btn-secondary'}`}
                style={{ flex: 1, fontSize: 11, padding: '6px 8px' }}
                onClick={() => setCategoryFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="card" style={{ padding: 0 }}>
            {isLoading && <div className="loading"><div className="spinner" /></div>}
            {!isLoading && filteredComputers.length === 0 && (
              <div className="empty">
                <Monitor size={32} color="var(--text-muted)" />
                <div>Ingen maskiner i denne kategorien</div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Legg til manuelt eller synkroniser med AD</div>
              </div>
            )}
            {filteredComputers.map(c => {
              const isServer = c.category === 'server'
              return (
              <div
                key={c.name}
                onClick={() => selectComputer(c)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 10,
                  padding: '12px 14px', borderBottom: '1px solid var(--border)',
                  cursor: 'pointer',
                  background: selected?.name === c.name ? 'rgba(79,142,247,0.1)' : 'transparent',
                  transition: 'background 0.1s',
                }}
              >
                <div style={{
                  width: 8, height: 8, borderRadius: '50%', flexShrink: 0,
                  background: c.online ? 'var(--accent-green)' : '#374151'
                }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</span>
                    <span className={`badge ${isServer ? 'badge-blue' : 'badge-gray'}`} style={{ fontSize: 10, padding: '1px 6px', flexShrink: 0 }}>
                      {isServer ? 'Server' : 'Klient'}
                    </span>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {c.os?.replace('Microsoft ', '') || c.ip || '—'}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                  <TooltipBtn
                    className="btn btn-secondary btn-sm btn-icon"
                    tooltip={`Skann installert programvare på ${c.name}`}
                    onClick={e => { e.stopPropagation(); handleScanSoftware([c.name]) }}
                  >
                    <Scan size={12} />
                  </TooltipBtn>
                  <TooltipBtn
                    className="btn btn-danger btn-sm btn-icon"
                    tooltip={`Fjern ${c.name} fra DomainAdmin-oversikten`}
                    onClick={e => { e.stopPropagation(); handleDelete(c.name) }}
                  >
                    <Trash2 size={12} />
                  </TooltipBtn>
                </div>
              </div>
              )
            })}
          </div>
        </div>

        {/* Detail panel */}
        <div style={{ flex: 1, overflowY: 'auto' }}>
          {!selected ? (
            <div className="card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 300 }}>
              <div className="empty">
                <ChevronRight size={32} color="var(--text-muted)" />
                <div>Velg en datamaskin for å se detaljer</div>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {/* Info card */}
              <div className="card">
                <div className="card-title" style={{ justifyContent: 'space-between' }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {selected.category === 'server' ? <Server size={14} /> : <Monitor size={14} />}
                    {selected.name}
                  </span>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      className={`btn btn-sm ${(selected.category || 'client') === 'client' ? 'btn-primary' : 'btn-secondary'}`}
                      onClick={() => handleCategoryChange(selected.name, 'client')}
                    >
                      Klient
                    </button>
                    <button
                      className={`btn btn-sm ${selected.category === 'server' ? 'btn-primary' : 'btn-secondary'}`}
                      onClick={() => handleCategoryChange(selected.name, 'server')}
                    >
                      Server
                    </button>
                  </div>
                </div>
                <div className="grid-2">
                  <InfoRow label="Status" value={<span className={`badge badge-${selected.online ? 'green' : 'gray'}`}>{selected.online ? '🟢 Online' : '⚫ Offline'}</span>} />
                  <InfoRow label="Kategori" value={<span className={`badge ${selected.category === 'server' ? 'badge-blue' : 'badge-gray'}`}>{selected.category === 'server' ? 'Server' : 'Klient'}</span>} />
                  <InfoRow label="IP-adresse" value={selected.ip || '—'} />
                  <InfoRow label="Operativsystem" value={selected.os || '—'} />
                  <InfoRow label="OS-versjon" value={selected.os_version || '—'} />
                  <InfoRow label="DNS" value={selected.dns_hostname || '—'} />
                  <InfoRow label="Sist logget inn" value={selected.last_logon ? selected.last_logon.replace('T', ' ') : '—'} />
                  <InfoRow label="Beskrivelse" value={selected.description || '—'} />
                  <InfoRow label="Aktiv i AD" value={selected.enabled ? 'Ja' : 'Nei'} />
                </div>
              </div>

              {/* Software list */}
              <div className="card" style={{ padding: 0 }}>
                <div style={{ padding: '14px 20px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div className="card-title" style={{ marginBottom: 0 }}>
                    <Package size={14} /> Installert programvare
                    {!swLoading && <span className="badge badge-blue">{selectedSW.length}</span>}
                  </div>
                  <button className="btn btn-secondary btn-sm" onClick={() => handleScanSoftware([selected.name], true)} disabled={scanningSw}>
                    <Scan size={12} /> {scanningSw ? 'Skanner...' : 'Skann nå'}
                  </button>
                </div>
                {swLoading
                  ? <div className="loading"><div className="spinner" /> Henter programvare...</div>
                  : selectedSW.length === 0
                  ? <div className="empty" style={{ padding: 30 }}>Ingen programvaredata. Kjør en skanning.</div>
                  : (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Programnavn</th>
                            <th>Versjon</th>
                            <th>Utgiver</th>
                            <th>Installert</th>
                            <th>Ark.</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selectedSW.map((sw, i) => (
                            <tr key={i}>
                              <td style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sw.name}</td>
                              <td style={{ fontFamily: 'monospace', fontSize: 12, color: 'var(--text-muted)' }}>{sw.version || '—'}</td>
                              <td style={{ color: 'var(--text-secondary)', maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sw.publisher || '—'}</td>
                              <td style={{ fontSize: 12, color: 'var(--text-muted)' }}>{sw.install_date ? sw.install_date.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3') : '—'}</td>
                              <td><span className={`badge badge-${sw.architecture === 'x64' ? 'blue' : 'gray'}`}>{sw.architecture || '—'}</span></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )
                }
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Add computer modal */}
      {addOpen && (
        <div className="modal-overlay" onClick={() => setAddOpen(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-title">
              Legg til datamaskin manuelt
              <button className="btn btn-secondary btn-sm" onClick={() => setAddOpen(false)}>✕</button>
            </div>
            <form onSubmit={handleAdd} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Maskinnavn *
                <input className="input" style={{ display: 'block', width: '100%', marginTop: 4 }}
                  value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} required />
              </label>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                DNS / hostname
                <input className="input" style={{ display: 'block', width: '100%', marginTop: 4 }}
                  value={form.dns_hostname} onChange={e => setForm(f => ({ ...f, dns_hostname: e.target.value }))} />
              </label>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                IP-adresse
                <input className="input" style={{ display: 'block', width: '100%', marginTop: 4 }}
                  value={form.ip} onChange={e => setForm(f => ({ ...f, ip: e.target.value }))} />
              </label>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Beskrivelse
                <input className="input" style={{ display: 'block', width: '100%', marginTop: 4 }}
                  value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} />
              </label>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Kategori
                <select className="input" style={{ display: 'block', width: '100%', marginTop: 4 }}
                  value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value }))}>
                  <option value="client">Klient</option>
                  <option value="server">Server</option>
                </select>
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setAddOpen(false)}>Avbryt</button>
                <button type="submit" className="btn btn-primary">Legg til</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

function InfoRow({ label, value }) {
  return (
    <div style={{ padding: '6px 0' }}>
      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: 13, color: 'var(--text-primary)' }}>{value}</div>
    </div>
  )
}
