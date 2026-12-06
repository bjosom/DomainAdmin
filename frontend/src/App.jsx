import { useState } from 'react'
import { BrowserRouter, Routes, Route, useNavigate, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  LayoutDashboard, Monitor, Package, Shield, ArrowUpCircle,
  Store, Users, Activity, Settings, LogIn, LogOut, RefreshCw, UserCog
} from 'lucide-react'
import { ToastProvider, useToast } from './Toast'
import Dashboard from './Dashboard'
import Computers from './Computers'
import Software from './Software'
import Winget from './Winget'
import CatalogAdmin from './CatalogAdmin'
import ClientPortal from './ClientPortal'
import Operations from './Operations'
import SettingsPage from './SettingsPage'
import WindowsUpdate from './WindowsUpdate'
import ADUsers from './ADUsers'
import { getSavedUser, portalLogin, portalLogout } from './portalApi'

const qc = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 30000 } }
})

function AdminLoginScreen({ onSuccess, onGoPortal }) {
  const toast = useToast()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    setLoading(true)
    try {
      const data = await portalLogin({ username, password })
      if (data.role !== 'admin') {
        toast('Logget inn som vanlig bruker – åpner klientportalen', 'info')
        onGoPortal()
        return
      }
      toast(`Velkommen, ${data.display_name}!`, 'success')
      onSuccess(data)
    } catch (err) {
      toast(err.response?.data?.detail || 'Feil brukernavn eller passord', 'error')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-primary)', padding: 20 }}>
      <div className="card" style={{ width: '100%', maxWidth: 380, padding: 28 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
          <Shield size={24} color="var(--accent)" />
          <h1 style={{ fontSize: 20, fontWeight: 700 }}>DomainAdmin</h1>
        </div>
        <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 20 }}>
          Logg inn som administrator for å styre domenet.
        </p>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
            Brukernavn
            <input className="input" style={{ display: 'block', width: '100%', marginTop: 4 }}
              value={username} onChange={e => setUsername(e.target.value)} placeholder="admin" required autoFocus />
          </label>
          <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
            Passord
            <input type="password" className="input" style={{ display: 'block', width: '100%', marginTop: 4 }}
              value={password} onChange={e => setPassword(e.target.value)} placeholder="••••••••" required />
          </label>
          <button type="submit" className="btn btn-primary" style={{ justifyContent: 'center', marginTop: 6 }} disabled={loading}>
            {loading ? <div className="spinner" style={{ width: 16, height: 16 }} /> : <LogIn size={16} />}
            Logg inn
          </button>
        </form>

        <div style={{ marginTop: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
          <span style={{ color: 'var(--text-muted)' }}>Standard: <code>admin</code> / <code>admin</code></span>
          <button className="btn btn-secondary btn-sm" onClick={onGoPortal}>
            <Users size={13} /> Klientportal
          </button>
        </div>
      </div>
    </div>
  )
}

function AppLayout() {
  const navigate = useNavigate()
  const location = useLocation()
  const [user, setUser] = useState(() => getSavedUser())

  if (location.pathname === '/portal') {
    return <ClientPortal onBackToAdmin={() => { setUser(getSavedUser()); navigate('/') }} />
  }

  if (!user || user.role !== 'admin') {
    return (
      <AdminLoginScreen
        onSuccess={(u) => setUser(u)}
        onGoPortal={() => navigate('/portal')}
      />
    )
  }

  const nav = [
    { path: '/',           label: 'Dashboard',         icon: LayoutDashboard },
    { path: '/computers',  label: 'Datamaskiner',      icon: Monitor },
    { path: '/users',      label: 'Brukere & AD',      icon: UserCog },
    { path: '/software',   label: 'Programvare',       icon: Package },
    { path: '/winget',     label: 'Winget / Deploy',   icon: ArrowUpCircle },
    { path: '/catalog',    label: 'App-katalog',       icon: Store },
    { path: '/operations', label: 'Drift & Sikkerhet', icon: Activity },
    { path: '/windows-update', label: 'Windows Update',   icon: RefreshCw },
    { path: '/settings',   label: 'Innstillinger',     icon: Settings },
  ]

  const handleLogout = async () => {
    await portalLogout()
    setUser(null)
  }

  return (
    <div className="app-layout">
      <aside className="sidebar">
        <div className="sidebar-logo">
          <Shield size={22} />
          DomainAdmin
        </div>
        <nav className="sidebar-nav">
          {nav.map(({ path, label, icon: Icon }) => (
            <button
              key={path}
              className={`nav-item${location.pathname === path ? ' active' : ''}`}
              onClick={() => navigate(path)}
            >
              <Icon size={17} />
              {label}
            </button>
          ))}
        </nav>
        <div className="sidebar-footer">
          <button
            className="nav-item"
            onClick={() => navigate('/portal')}
            style={{ marginBottom: 4, color: 'var(--accent)' }}
          >
            <Users size={17} />
            Klientportal
          </button>
          <button
            className="nav-item"
            onClick={handleLogout}
            style={{ marginBottom: 4, color: 'var(--text-muted)' }}
          >
            <LogOut size={17} />
            Logg ut ({user.username})
          </button>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', padding: '4px 12px' }}>
            DomainAdmin v1.1
          </div>
        </div>
      </aside>

      <main className="main-content">
        <Routes>
          <Route path="/"           element={<Dashboard onNavigate={(p) => navigate('/' + p)} />} />
          <Route path="/computers"  element={<Computers />} />
          <Route path="/users"      element={<ADUsers />} />
          <Route path="/software"   element={<Software />} />
          <Route path="/winget"     element={<Winget />} />
          <Route path="/catalog"    element={<CatalogAdmin onOpenPortal={() => navigate('/portal')} />} />
          <Route path="/operations" element={<Operations />} />
          <Route path="/windows-update" element={<WindowsUpdate />} />
          <Route path="/settings"   element={<SettingsPage />} />
        </Routes>
      </main>
    </div>
  )
}

export default function App() {
  return (
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <BrowserRouter>
          <AppLayout />
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  )
}
