import { useState, useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Store, LogIn, LogOut, Monitor, Package, Download, CheckCircle,
  Search, Shield, Clock, Loader, XCircle, RefreshCw, ArrowLeft
} from 'lucide-react'
import { fetchComputers } from './api'
import {
  getSavedUser, portalLogin, portalLogout, portalSetComputer,
  fetchCatalog, fetchMyComputerStatus, portalInstall, fetchPortalJobs
} from './portalApi'
import { useToast } from './Toast'

export default function ClientPortal({ onBackToAdmin }) {
  const toast = useToast()
  const qc = useQueryClient()
  const [user, setUser] = useState(() => getSavedUser())
  const [loginForm, setLoginForm] = useState({ username: '', password: '', computer_name: '' })
  const [loggingIn, setLoggingIn] = useState(false)

  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('Alle')
  const [installingPkg, setInstallingPkg] = useState(null)

  const { data: computers = [] } = useQuery({
    queryKey: ['computers'],
    queryFn: () => fetchComputers(),
  })

  const { data: catalog = [], isLoading: catLoading } = useQuery({
    queryKey: ['portal-catalog'],
    queryFn: () => fetchCatalog(false),
    enabled: !!user,
  })

  const activeComputer = user?.computer_name || ''

  const { data: myComp } = useQuery({
    queryKey: ['portal-my-comp', activeComputer],
    queryFn: () => fetchMyComputerStatus(activeComputer),
    enabled: !!user && !!activeComputer,
    refetchInterval: 20000,
  })

  const { data: jobs = [] } = useQuery({
    queryKey: ['portal-jobs', activeComputer],
    queryFn: () => fetchPortalJobs(activeComputer),
    enabled: !!user && !!activeComputer,
    refetchInterval: 4000,
  })

  const handleLogin = async (e) => {
    e.preventDefault()
    setLoggingIn(true)
    try {
      const data = await portalLogin(loginForm)
      setUser(data)
      toast(`Velkommen, ${data.display_name}!`, 'success')
    } catch (err) {
      toast(err.response?.data?.detail || 'Innlogging feilet', 'error')
    } finally {
      setLoggingIn(false)
    }
  }

  const handleLogout = async () => {
    await portalLogout()
    setUser(null)
    toast('Logget ut', 'info')
  }

  const handleChangeComputer = async (compName) => {
    try {
      await portalSetComputer(compName)
      setUser(u => ({ ...u, computer_name: compName }))
      qc.invalidateQueries(['portal-my-comp'])
      qc.invalidateQueries(['portal-jobs'])
      toast(`Valgt maskin: ${compName}`, 'info')
    } catch {
      toast('Kunne ikke bytte maskin', 'error')
    }
  }

  const handleInstall = async (pkg) => {
    if (!activeComputer) {
      toast('Velg hvilken datamaskin du sitter på øverst først', 'error')
      return
    }
    setInstallingPkg(pkg.package_id)
    try {
      const res = await portalInstall({ package_id: pkg.package_id, computer_name: activeComputer })
      toast(res.message, 'success')
      qc.invalidateQueries(['portal-jobs'])
    } catch (err) {
      toast(err.response?.data?.detail || 'Installasjon feilet', 'error')
    } finally {
      setInstallingPkg(null)
    }
  }

  // ── Innloggingsskjerm ───────────────────────────────────────────────────
  if (!user) {
    return (
      <div style={{
        minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'var(--bg-primary)', padding: 20, position: 'relative'
      }}>
        {onBackToAdmin && (
          <button
            className="btn btn-secondary btn-sm"
            style={{ position: 'absolute', top: 20, left: 20 }}
            onClick={onBackToAdmin}
          >
            <ArrowLeft size={14} /> Tilbake til Admin
          </button>
        )}

        <div className="card" style={{ width: '100%', maxWidth: 400, padding: 28 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
            <Store size={24} color="var(--accent)" />
            <h1 style={{ fontSize: 20, fontWeight: 700 }}>Programvareportal</h1>
          </div>
          <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 20 }}>
            Logg inn for å installere godkjente programmer på din datamaskin.
          </p>

          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Brukernavn
              <input
                className="input"
                style={{ display: 'block', width: '100%', marginTop: 4 }}
                placeholder="f.eks. bruker"
                value={loginForm.username}
                onChange={e => setLoginForm(f => ({ ...f, username: e.target.value }))}
                required
                autoFocus
              />
            </label>
            <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Passord
              <input
                type="password"
                className="input"
                style={{ display: 'block', width: '100%', marginTop: 4 }}
                placeholder="••••••••"
                value={loginForm.password}
                onChange={e => setLoginForm(f => ({ ...f, password: e.target.value }))}
                required
              />
            </label>
            <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Din datamaskin
              {computers.length > 0 ? (
                <select
                  className="input"
                  style={{ display: 'block', width: '100%', marginTop: 4 }}
                  value={loginForm.computer_name}
                  onChange={e => setLoginForm(f => ({ ...f, computer_name: e.target.value }))}
                >
                  <option value="">-- Velg maskin (eller bruk standard) --</option>
                  {computers.map(c => (
                    <option key={c.name} value={c.name}>{c.name} {c.online ? '🟢' : ''}</option>
                  ))}
                </select>
              ) : (
                <input
                  className="input"
                  style={{ display: 'block', width: '100%', marginTop: 4 }}
                  placeholder="f.eks. PC01"
                  value={loginForm.computer_name}
                  onChange={e => setLoginForm(f => ({ ...f, computer_name: e.target.value }))}
                />
              )}
            </label>

            <button
              type="submit"
              className="btn btn-primary"
              style={{ width: '100%', justifyContent: 'center', marginTop: 6, padding: '10px 14px' }}
              disabled={loggingIn}
            >
              {loggingIn ? <div className="spinner" style={{ width: 16, height: 16 }} /> : <LogIn size={16} />}
              Logg inn
            </button>
          </form>

          <div style={{
            marginTop: 18, padding: 10, borderRadius: 8,
            background: 'var(--bg-secondary)', fontSize: 11, color: 'var(--text-muted)'
          }}>
            Standard testbruker: <code>bruker</code> / <code>bruker</code>
          </div>
        </div>
      </div>
    )
  }

  // ── Innlogget klientportal ──────────────────────────────────────────────
  const categories = ['Alle', ...Array.from(new Set(catalog.map(c => c.category || 'Generelt')))]
  const installedList = myComp?.installed || []

  const isInstalled = (pkg) => {
    const pkgName = pkg.name.toLowerCase()
    const pkgIdLast = pkg.package_id.split('.').pop().toLowerCase()
    return installedList.some(sw => {
      const n = (sw.name || '').toLowerCase()
      return n.includes(pkgName) || pkgName.includes(n) || (pkgIdLast.length > 2 && n.includes(pkgIdLast))
    })
  }

  const getRunningJob = (pkgId) =>
    jobs.find(j => j.package_id === pkgId && (j.status === 'running' || j.status === 'pending'))

  const filtered = catalog.filter(item => {
    const matchCat = category === 'Alle' || item.category === category
    const q = search.trim().toLowerCase()
    const matchSearch = !q || item.name.toLowerCase().includes(q) || (item.description || '').toLowerCase().includes(q)
    return matchCat && matchSearch
  })

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg-primary)', display: 'flex', flexDirection: 'column' }}>
      {/* Topbar */}
      <header className="topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Store size={20} color="var(--accent)" />
          <div>
            <div style={{ fontSize: 16, fontWeight: 700 }}>Programvareportal</div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              Logget inn som <strong style={{ color: 'var(--text-secondary)' }}>{user.display_name}</strong>
            </div>
          </div>
        </div>

        <div className="topbar-actions">
          {/* Maskinvelger */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Monitor size={14} color="var(--text-muted)" />
            <select
              className="input"
              style={{ padding: '5px 10px', fontSize: 12 }}
              value={activeComputer}
              onChange={e => handleChangeComputer(e.target.value)}
            >
              <option value="">Velg din maskin...</option>
              {computers.map(c => (
                <option key={c.name} value={c.name}>{c.name} {c.online ? '🟢' : ''}</option>
              ))}
            </select>
          </div>

          {onBackToAdmin && user.role === 'admin' && (
            <button className="btn btn-secondary btn-sm" onClick={onBackToAdmin}>
              <Shield size={14} /> Admin-modus
            </button>
          )}
          <button className="btn btn-secondary btn-sm" onClick={handleLogout}>
            <LogOut size={14} /> Logg ut
          </button>
        </div>
      </header>

      <div className="page-content" style={{ maxWidth: 1200, width: '100%', margin: '0 auto' }}>
        {/* Søk + kategorier */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
          <div style={{ position: 'relative', flex: '1 1 260px', maxWidth: 380 }}>
            <input
              className="input"
              style={{ width: '100%', paddingLeft: 34 }}
              placeholder="Søk etter programvare..."
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
            <Search size={15} color="var(--text-muted)" style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)' }} />
          </div>

          <div className="chip-row" style={{ marginBottom: 0 }}>
            {categories.map(cat => (
              <button
                key={cat}
                className={`chip ${category === cat ? 'active' : ''}`}
                onClick={() => setCategory(cat)}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {/* App-kort */}
        {catLoading ? (
          <div className="loading"><div className="spinner" /> Laster tilgjengelig programvare...</div>
        ) : filtered.length === 0 ? (
          <div className="card">
            <div className="empty" style={{ padding: 50 }}>
              <Package size={36} color="var(--text-muted)" />
              <div style={{ fontSize: 15, fontWeight: 600, marginTop: 8 }}>Ingen programmer funnet</div>
              <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                {catalog.length === 0
                  ? 'IT-admin har ikke publisert noen programmer ennå.'
                  : 'Prøv et annet søkeord eller kategori.'}
              </div>
            </div>
          </div>
        ) : (
          <div className="grid-3">
            {filtered.map(pkg => {
              const installed = activeComputer && isInstalled(pkg)
              const runningJob = getRunningJob(pkg.package_id)
              const isBusy = !!runningJob || installingPkg === pkg.package_id

              return (
                <div key={pkg.id} className="card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <div style={{
                          width: 38, height: 38, borderRadius: 9,
                          background: 'rgba(79,142,247,0.12)',
                          display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0
                        }}>
                          <Package size={20} color="var(--accent)" />
                        </div>
                        <div>
                          <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-primary)' }}>{pkg.name}</div>
                          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                            {pkg.publisher || pkg.package_id} {pkg.version ? `• v${pkg.version}` : ''}
                          </div>
                        </div>
                      </div>
                      <span className="badge badge-blue">{pkg.category}</span>
                    </div>

                    {pkg.description && (
                      <p style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.45, marginTop: 8 }}>
                        {pkg.description}
                      </p>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 10, borderTop: '1px solid var(--border)' }}>
                    {installed ? (
                      <span className="badge badge-green"><CheckCircle size={12} /> Installert</span>
                    ) : isBusy ? (
                      <span className="badge badge-yellow"><Loader size={12} /> Installerer...</span>
                    ) : (
                      <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Klar til installasjon</span>
                    )}

                    <button
                      className={`btn btn-sm ${installed ? 'btn-secondary' : 'btn-primary'}`}
                      disabled={isBusy || !activeComputer}
                      onClick={() => handleInstall(pkg)}
                    >
                      {isBusy ? (
                        <><div className="spinner" style={{ width: 12, height: 12 }} /> Jobber...</>
                      ) : installed ? (
                        <><RefreshCw size={12} /> Reinstaller</>
                      ) : (
                        <><Download size={12} /> Installer</>
                      )}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {/* Aktivitet for brukerens maskin */}
        {activeComputer && jobs.length > 0 && (
          <div className="card" style={{ marginTop: 24 }}>
            <div className="card-title"><Clock size={14} /> Siste installasjoner på {activeComputer}</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {jobs.slice(0, 6).map(j => (
                <div key={j.id} style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  padding: '8px 12px', borderRadius: 7, background: 'var(--bg-secondary)', fontSize: 13
                }}>
                  <div>
                    <strong style={{ color: 'var(--text-primary)' }}>{j.package_name || j.package_id}</strong>
                    <span style={{ color: 'var(--text-muted)', fontSize: 11, marginLeft: 10 }}>
                      {j.created_at?.replace('T', ' ').slice(0, 16)}
                    </span>
                  </div>
                  <span className={`badge ${
                    j.status === 'completed' ? 'badge-green' :
                    j.status === 'failed' ? 'badge-red' : 'badge-blue'
                  }`}>
                    {j.status === 'completed' ? <><CheckCircle size={10} /> Fullført</> :
                     j.status === 'failed' ? <><XCircle size={10} /> Feilet</> :
                     <><Loader size={10} /> Pågår</>}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
