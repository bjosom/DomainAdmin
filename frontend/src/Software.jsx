import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Package, Search, ChevronLeft, ChevronRight, ExternalLink, RefreshCw, Trash2, Layers } from 'lucide-react'
import { fetchSoftware, fetchSoftwareSpread } from './api'
import { uninstallSoftware } from './opsApi'
import { useToast } from './Toast'

export default function Software() {
  const qc = useQueryClient()
  const toast = useToast()
  const [search, setSearch] = useState('')
  const [publisher, setPublisher] = useState('')
  const [computer, setComputer] = useState('')
  const [grouped, setGrouped] = useState(true)
  const [page, setPage] = useState(1)
  const [spread, setSpread] = useState(null) // { name, loading, data }

  const { data, isLoading } = useQuery({
    queryKey: ['software', search, publisher, computer, grouped, page],
    queryFn: () => fetchSoftware({ search, publisher, computer, grouped, page, page_size: 50 }),
    keepPreviousData: true,
  })

  const totalPages = data ? Math.ceil(data.total / 50) : 1

  const handleSearch = (e) => {
    e.preventDefault()
    setPage(1)
    qc.invalidateQueries(['software'])
  }

  const showSpread = async (name) => {
    setSpread({ name, loading: true, data: null })
    try {
      const d = await fetchSoftwareSpread(name)
      setSpread({ name, loading: false, data: d })
    } catch (e) {
      toast('Kunne ikke hente utbredelse: ' + e.message, 'error')
      setSpread(null)
    }
  }

  const handleUninstall = async (sw) => {
    if (!confirm(`Avinstallere "${sw.name}" fra ${sw.computer_name}?`)) return
    toast(`Starter avinstallasjon av ${sw.name} på ${sw.computer_name}...`, 'info')
    try {
      const res = await uninstallSoftware({ computers: [sw.computer_name], package_name: sw.name })
      const first = res[0]
      if (first?.Status === 'Uninstalled') {
        toast(`${sw.name} avinstallert fra ${sw.computer_name}`, 'success')
      } else {
        toast(`${sw.computer_name}: ${first?.Error || first?.Status}`, 'error')
      }
    } catch (e) {
      toast('Feil: ' + (e.response?.data?.detail || e.message), 'error')
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="topbar">
        <div className="topbar-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Package size={18} color="var(--accent)" />
          Programvareoversikt
          {data && <span className="badge badge-blue">{data.total} {grouped ? 'programmer' : 'poster'}</span>}
        </div>
        <div className="topbar-actions">
          <button
            className={`btn btn-sm ${grouped ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => { setGrouped(g => !g); setPage(1) }}
            title="Bytt mellom gruppert per program og alle rader"
          >
            <Layers size={14} /> {grouped ? 'Gruppert' : 'Alle rader'}
          </button>
          <button className="btn btn-secondary btn-sm" onClick={() => qc.invalidateQueries(['software'])}>
            <RefreshCw size={14} /> Oppdater
          </button>
        </div>
      </div>

      <div className="page-content">
        {/* Search bar */}
        <form onSubmit={handleSearch} className="search-row">
          <input
            className="input input-search"
            placeholder="🔍 Søk på programnavn..."
            value={search}
            onChange={e => { setSearch(e.target.value); setPage(1) }}
          />
          <input
            className="input"
            style={{ width: 200 }}
            placeholder="Utgiver..."
            value={publisher}
            onChange={e => { setPublisher(e.target.value); setPage(1) }}
          />
          <input
            className="input"
            style={{ width: 160 }}
            placeholder="Maskin..."
            value={computer}
            onChange={e => { setComputer(e.target.value); setPage(1) }}
          />
          <button type="submit" className="btn btn-primary"><Search size={14} /> Søk</button>
        </form>

        {/* Table */}
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Programnavn</th>
                  <th>Versjon</th>
                  <th>Utgiver</th>
                  <th>{grouped ? 'Maskiner' : 'Maskin'}</th>
                  {!grouped && <th>Installert</th>}
                  <th>Størrelse</th>
                  <th>Ark.</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {isLoading && (
                  <tr><td colSpan={grouped ? 7 : 8} style={{ textAlign: 'center', padding: 40 }}>
                    <div className="loading"><div className="spinner" /> Henter programvare...</div>
                  </td></tr>
                )}
                {!isLoading && data?.items?.length === 0 && (
                  <tr><td colSpan={grouped ? 7 : 8}>
                    <div className="empty">Ingen resultater. Kjør en skanning fra dashboardet.</div>
                  </td></tr>
                )}
                {data?.items?.map((sw, i) => (
                  <tr
                    key={i}
                    onClick={grouped ? () => showSpread(sw.name) : undefined}
                    style={grouped ? { cursor: 'pointer' } : undefined}
                    title={grouped ? 'Klikk for å se hvilke maskiner som har dette programmet' : undefined}
                  >
                    <td style={{ maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: grouped ? 600 : 400 }}>
                      {sw.name}
                    </td>
                    <td style={{ color: 'var(--text-muted)', fontFamily: 'monospace', fontSize: 12 }}>
                      {grouped && sw.version_count > 1
                        ? <span className="badge badge-yellow">{sw.version_count} versjoner</span>
                        : (sw.version || '—')}
                    </td>
                    <td style={{ maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>
                      {sw.publisher || '—'}
                    </td>
                    <td>
                      {grouped ? (
                        <span className="badge badge-blue">
                          {sw.computer_count} {sw.computer_count === 1 ? 'maskin' : 'maskiner'}
                        </span>
                      ) : (
                        <span className="badge badge-blue">{sw.computer_name}</span>
                      )}
                    </td>
                    {!grouped && (
                      <td style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                        {sw.install_date ? sw.install_date.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3') : '—'}
                      </td>
                    )}
                    <td style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                      {sw.size_mb ? `${sw.size_mb} MB` : '—'}
                    </td>
                    <td>
                      <span className={`badge badge-${sw.architecture === 'x64' ? 'blue' : 'gray'}`}>
                        {sw.architecture || '—'}
                      </span>
                    </td>
                    <td onClick={e => e.stopPropagation()}>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          className="btn btn-secondary btn-sm"
                          title="Se utbredelse på nettverket"
                          onClick={() => showSpread(sw.name)}
                        >
                          <ExternalLink size={12} />
                        </button>
                        {!grouped && (
                          <button
                            className="btn btn-danger btn-sm"
                            title={`Avinstaller fra ${sw.computer_name}`}
                            onClick={() => handleUninstall(sw)}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="pagination">
            <button className="btn btn-secondary btn-sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>
              <ChevronLeft size={14} />
            </button>
            <span>Side {page} av {totalPages}</span>
            <button className="btn btn-secondary btn-sm" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}>
              <ChevronRight size={14} />
            </button>
          </div>
        )}
      </div>

      {/* Spread modal */}
      {spread && (
        <div className="modal-overlay" onClick={() => setSpread(null)}>
          <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 640 }}>
            <div className="modal-title">
              <span>🔍 Utbredelse: {spread.name}</span>
              <button className="btn btn-secondary btn-sm" onClick={() => setSpread(null)}>✕</button>
            </div>
            {spread.loading
              ? <div className="loading"><div className="spinner" /></div>
              : spread.data?.length === 0
              ? <div className="empty">Ikke installert på noen maskiner i databasen</div>
              : (
                <div>
                  <p style={{ color: 'var(--text-secondary)', fontSize: 13, marginBottom: 12 }}>
                    Installert på <strong style={{ color: 'var(--accent)' }}>{spread.data.length}</strong> maskiner
                  </p>
                  <table>
                    <thead>
                      <tr><th>Maskin</th><th>Status</th><th>Versjon</th><th>Installert</th><th></th></tr>
                    </thead>
                    <tbody>
                      {spread.data.map((r, i) => (
                        <tr key={i}>
                          <td>{r.computer}</td>
                          <td><span className={`badge badge-${r.online ? 'green' : 'gray'}`}>{r.online ? 'Online' : 'Offline'}</span></td>
                          <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{r.version || '—'}</td>
                          <td style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            {r.install_date ? r.install_date.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3') : '—'}
                          </td>
                          <td>
                            <button
                              className="btn btn-danger btn-sm"
                              title={`Avinstaller fra ${r.computer}`}
                              onClick={() => handleUninstall({ name: spread.name, computer_name: r.computer })}
                            >
                              <Trash2 size={12} />
                            </button>
                          </td>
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
  )
}
