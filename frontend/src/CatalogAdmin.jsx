import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Store, Plus, Trash2, Users, Package, CheckCircle, XCircle,
  ExternalLink, RefreshCw, Shield
} from 'lucide-react'
import {
  fetchCatalog, addToCatalog, updateCatalogItem, deleteCatalogItem,
  fetchPortalUsers, createPortalUser, deletePortalUser
} from './portalApi'
import { fetchComputers } from './api'
import { useToast } from './Toast'
import TooltipBtn from './TooltipBtn'

const CATEGORIES = ['Generelt', 'Nettleser', 'Kontor', 'Media', 'Verktøy', 'Kommunikasjon', 'Utvikling', 'Sikkerhet']

export default function CatalogAdmin({ onOpenPortal }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [tab, setTab] = useState('catalog') // 'catalog' | 'users'
  const [addOpen, setAddOpen] = useState(false)
  const [userOpen, setUserOpen] = useState(false)

  const [form, setForm] = useState({
    package_id: '', name: '', publisher: '', version: '',
    category: 'Generelt', description: '', silent: true, all_users: true,
  })
  const [userForm, setUserForm] = useState({
    username: '', display_name: '', password: '', role: 'user', default_computer: '',
  })

  const { data: catalog = [], isLoading } = useQuery({
    queryKey: ['portal-catalog-admin'],
    queryFn: () => fetchCatalog(true),
  })

  const { data: users = [] } = useQuery({
    queryKey: ['portal-users'],
    queryFn: fetchPortalUsers,
  })

  const { data: computers = [] } = useQuery({
    queryKey: ['computers'],
    queryFn: () => fetchComputers(),
  })

  const handleAddApp = async (e) => {
    e.preventDefault()
    try {
      await addToCatalog(form)
      toast(`${form.name} lagt til i app-katalogen`, 'success')
      setAddOpen(false)
      setForm({ package_id: '', name: '', publisher: '', version: '', category: 'Generelt', description: '', silent: true, all_users: true })
      qc.invalidateQueries(['portal-catalog-admin'])
    } catch (e) {
      toast('Feil: ' + (e.response?.data?.detail || e.message), 'error')
    }
  }

  const toggleEnabled = async (item) => {
    try {
      await updateCatalogItem(item.id, { enabled: !item.enabled })
      toast(item.enabled ? `${item.name} skjult for brukere` : `${item.name} publisert for brukere`, 'info')
      qc.invalidateQueries(['portal-catalog-admin'])
    } catch (e) {
      toast('Feil ved oppdatering', 'error')
    }
  }

  const handleDeleteApp = async (item) => {
    if (!confirm(`Fjerne ${item.name} fra katalogen?`)) return
    try {
      await deleteCatalogItem(item.id)
      toast(`${item.name} fjernet`, 'success')
      qc.invalidateQueries(['portal-catalog-admin'])
    } catch {
      toast('Feil ved sletting', 'error')
    }
  }

  const handleCreateUser = async (e) => {
    e.preventDefault()
    try {
      await createPortalUser(userForm)
      toast(`Bruker ${userForm.username} opprettet`, 'success')
      setUserOpen(false)
      setUserForm({ username: '', display_name: '', password: '', role: 'user', default_computer: '' })
      qc.invalidateQueries(['portal-users'])
    } catch (e) {
      toast('Feil: ' + (e.response?.data?.detail || e.message), 'error')
    }
  }

  const handleDeleteUser = async (username) => {
    if (!confirm(`Slette bruker ${username}?`)) return
    try {
      await deletePortalUser(username)
      toast(`Bruker ${username} slettet`, 'success')
      qc.invalidateQueries(['portal-users'])
    } catch (e) {
      toast('Feil: ' + (e.response?.data?.detail || e.message), 'error')
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="topbar">
        <div className="topbar-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Store size={18} color="var(--accent)" />
          App-katalog (Selvbetjening)
          <span className="badge badge-blue">{catalog.filter(c => c.enabled).length} aktive</span>
        </div>
        <div className="topbar-actions">
          <button className="btn btn-secondary btn-sm" onClick={onOpenPortal}>
            <ExternalLink size={14} /> Åpne klientportal
          </button>
          <button className="btn btn-secondary btn-sm" onClick={() => qc.invalidateQueries()}>
            <RefreshCw size={14} />
          </button>
          {tab === 'catalog' ? (
            <button className="btn btn-primary btn-sm" onClick={() => setAddOpen(true)}>
              <Plus size={14} /> Legg til app
            </button>
          ) : (
            <button className="btn btn-primary btn-sm" onClick={() => setUserOpen(true)}>
              <Plus size={14} /> Ny bruker
            </button>
          )}
        </div>
      </div>

      {/* Faner */}
      <div style={{ display: 'flex', gap: 2, padding: '10px 24px 0', borderBottom: '1px solid var(--border)', background: 'var(--bg-secondary)', flexShrink: 0 }}>
        {[
          { id: 'catalog', label: '📦 Godkjent programvare' },
          { id: 'users',   label: '👥 Portalbrukere' },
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
        {tab === 'catalog' && (
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            {isLoading && <div className="loading"><div className="spinner" /> Laster katalog...</div>}
            {!isLoading && catalog.length === 0 && (
              <div className="empty" style={{ padding: 50 }}>
                <Store size={36} color="var(--text-muted)" />
                <div style={{ fontSize: 15, fontWeight: 600, marginTop: 8 }}>Katalogen er tom</div>
                <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                  Søk etter pakker under «Winget / Deploy» og marker dem som tilgjengelige, eller legg til manuelt her.
                </div>
              </div>
            )}
            {catalog.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Program</th>
                      <th>Winget ID</th>
                      <th>Kategori</th>
                      <th>Beskrivelse</th>
                      <th>Status</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {catalog.map(item => (
                      <tr key={item.id}>
                        <td>
                          <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{item.name}</div>
                          {item.publisher && <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{item.publisher}</div>}
                        </td>
                        <td style={{ fontFamily: 'monospace', fontSize: 12, color: 'var(--text-secondary)' }}>{item.package_id}</td>
                        <td><span className="badge badge-blue">{item.category}</span></td>
                        <td style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text-muted)' }}>
                          {item.description || '—'}
                        </td>
                        <td>
                          <button
                            className={`badge ${item.enabled ? 'badge-green' : 'badge-gray'}`}
                            style={{ border: 'none', cursor: 'pointer' }}
                            onClick={() => toggleEnabled(item)}
                            title="Klikk for å aktivere/deaktivere"
                          >
                            {item.enabled ? <><CheckCircle size={10} /> Publisert</> : <><XCircle size={10} /> Skjult</>}
                          </button>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <TooltipBtn
                            className="btn btn-danger btn-sm btn-icon"
                            tooltip={`Fjern "${item.name}" fra app-katalogen`}
                            onClick={() => handleDeleteApp(item)}
                          >
                            <Trash2 size={13} />
                          </TooltipBtn>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {tab === 'users' && (
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Brukernavn</th>
                    <th>Navn</th>
                    <th>Rolle</th>
                    <th>Standardmaskin</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {users.map(u => (
                    <tr key={u.id}>
                      <td style={{ fontWeight: 600 }}>{u.username}</td>
                      <td>{u.display_name || '—'}</td>
                      <td>
                        <span className={`badge ${u.role === 'admin' ? 'badge-yellow' : 'badge-blue'}`}>
                          {u.role === 'admin' ? <><Shield size={10} /> Admin</> : <><Users size={10} /> Bruker</>}
                        </span>
                      </td>
                      <td>{u.default_computer || 'Velges ved innlogging'}</td>
                      <td style={{ textAlign: 'right' }}>
                        {u.username !== 'admin' && (
                          <TooltipBtn
                            className="btn btn-danger btn-sm btn-icon"
                            tooltip={`Slett lokal portalbruker "${u.username}"`}
                            onClick={() => handleDeleteUser(u.username)}
                          >
                            <Trash2 size={13} />
                          </TooltipBtn>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Modal: Legg til app manuelt */}
      {addOpen && (
        <div className="modal-overlay" onClick={() => setAddOpen(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-title">
              Legg til program i selvbetjeningskatalog
              <button className="btn btn-secondary btn-sm" onClick={() => setAddOpen(false)}>✕</button>
            </div>
            <form onSubmit={handleAddApp} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Winget Pakke-ID *
                <input className="input" style={{ display: 'block', width: '100%', marginTop: 4 }}
                  placeholder="f.eks. VideoLAN.VLC" value={form.package_id}
                  onChange={e => setForm(f => ({ ...f, package_id: e.target.value }))} required />
              </label>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Visningsnavn *
                <input className="input" style={{ display: 'block', width: '100%', marginTop: 4 }}
                  placeholder="f.eks. VLC Media Player" value={form.name}
                  onChange={e => setForm(f => ({ ...f, name: e.target.value }))} required />
              </label>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Kategori
                <select className="input" style={{ display: 'block', width: '100%', marginTop: 4 }}
                  value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value }))}>
                  {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Beskrivelse for brukere
                <input className="input" style={{ display: 'block', width: '100%', marginTop: 4 }}
                  placeholder="Kort forklaring av hva programmet gjør..." value={form.description}
                  onChange={e => setForm(f => ({ ...f, description: e.target.value }))} />
              </label>
              <div style={{ display: 'flex', gap: 16, fontSize: 13, marginTop: 4 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', color: 'var(--text-secondary)' }}>
                  <input type="checkbox" checked={form.silent} onChange={e => setForm(f => ({ ...f, silent: e.target.checked }))} />
                  Stille installasjon
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', color: 'var(--text-secondary)' }}>
                  <input type="checkbox" checked={form.all_users} onChange={e => setForm(f => ({ ...f, all_users: e.target.checked }))} />
                  For alle brukere på PC
                </label>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setAddOpen(false)}>Avbryt</button>
                <button type="submit" className="btn btn-primary">Publiser</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Ny portalbruker */}
      {userOpen && (
        <div className="modal-overlay" onClick={() => setUserOpen(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-title">
              Opprett portalbruker
              <button className="btn btn-secondary btn-sm" onClick={() => setUserOpen(false)}>✕</button>
            </div>
            <form onSubmit={handleCreateUser} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Brukernavn *
                <input className="input" style={{ display: 'block', width: '100%', marginTop: 4 }}
                  value={userForm.username} onChange={e => setUserForm(f => ({ ...f, username: e.target.value }))} required />
              </label>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Fullt navn
                <input className="input" style={{ display: 'block', width: '100%', marginTop: 4 }}
                  value={userForm.display_name} onChange={e => setUserForm(f => ({ ...f, display_name: e.target.value }))} />
              </label>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Passord * (minst 4 tegn)
                <input type="password" className="input" style={{ display: 'block', width: '100%', marginTop: 4 }}
                  value={userForm.password} onChange={e => setUserForm(f => ({ ...f, password: e.target.value }))} required />
              </label>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Rolle
                <select className="input" style={{ display: 'block', width: '100%', marginTop: 4 }}
                  value={userForm.role} onChange={e => setUserForm(f => ({ ...f, role: e.target.value }))}>
                  <option value="user">Vanlig bruker</option>
                  <option value="admin">Administrator</option>
                </select>
              </label>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Standardmaskin (valgfritt)
                <select className="input" style={{ display: 'block', width: '100%', marginTop: 4 }}
                  value={userForm.default_computer} onChange={e => setUserForm(f => ({ ...f, default_computer: e.target.value }))}>
                  <option value="">-- Velges ved innlogging --</option>
                  {computers.map(c => <option key={c.name} value={c.name}>{c.name}</option>)}
                </select>
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setUserOpen(false)}>Avbryt</button>
                <button type="submit" className="btn btn-primary">Opprett</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
