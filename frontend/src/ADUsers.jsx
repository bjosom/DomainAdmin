import { useState, useMemo, useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Users, RefreshCw, UserPlus, Search, Edit3, Lock, Unlock,
  Power, Key, Calendar, CheckCircle, AlertTriangle, Clock,
  Layers, Settings, Trash2, Play, ShieldCheck, X, Eye, EyeOff, Copy, Wand2
} from 'lucide-react'
import {
  fetchADUsers, syncADUsers, fetchADPreflight, createADUser, updateADUser,
  runADUserAction, runADLifecycleNow, saveLifecycleConfig,
  fetchADTemplates, createADTemplate, deleteADTemplate
} from './adUsersApi'
import { useToast } from './Toast'
import TooltipBtn from './TooltipBtn'

const STATE_BADGE = {
  active:        { cls: 'badge-green',  label: 'Aktiv' },
  pending_start: { cls: 'badge-blue',   label: 'Venter oppstart' },
  expired:       { cls: 'badge-red',    label: 'Utløpt' },
  disabled:      { cls: 'badge-gray',   label: 'Deaktivert' },
}

function slugifySam(first, last) {
  const clean = (s) => (s || '')
    .toLowerCase()
    .replace(/æ/g, 'ae').replace(/ø/g, 'o').replace(/å/g, 'a')
    .replace(/[^a-z0-9]/g, '')
  const f = clean(first)
  const l = clean(last)
  if (!f && !l) return ''
  return `${f}${l ? '.' + l : ''}`.slice(0, 20)
}

function shortOu(dn) {
  if (!dn) return '—'
  const parts = dn.split(',').filter(p => !p.startsWith('DC='))
  return parts.map(p => p.replace(/^(OU|CN)=/, '')).reverse().join(' / ') || dn
}

function generateStrongPassword(length = 14) {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
  const lower = 'abcdefghijkmnpqrstuvwxyz'
  const digits = '23456789'
  const special = '!@#$%&*?-_+'
  const all = upper + lower + digits + special

  const randIndex = (max) => {
    const arr = new Uint32Array(1)
    window.crypto.getRandomValues(arr)
    return arr[0] % max
  }

  const chars = [
    upper[randIndex(upper.length)],
    upper[randIndex(upper.length)],
    lower[randIndex(lower.length)],
    lower[randIndex(lower.length)],
    digits[randIndex(digits.length)],
    digits[randIndex(digits.length)],
    special[randIndex(special.length)],
    special[randIndex(special.length)],
  ]
  while (chars.length < length) {
    chars.push(all[randIndex(all.length)])
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randIndex(i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('')
}

function PasswordField({ label, value, onChange, required = false, autoFocus = false }) {
  const toast = useToast()
  const [show, setShow] = useState(true)

  const handleCopy = async () => {
    if (!value) return
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(value)
      } else {
        const ta = document.createElement('textarea')
        ta.value = value
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        document.body.removeChild(ta)
      }
      toast('Passord kopiert til utklippstavlen', 'success')
    } catch {
      toast('Kunne ikke kopiere automatisk – merk og kopier manuelt', 'info')
    }
  }

  return (
    <div>
      <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>{label}</div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <input
          type={show ? 'text' : 'password'}
          className="input"
          style={{ flex: 1, fontFamily: show ? 'monospace' : 'inherit' }}
          required={required}
          autoFocus={autoFocus}
          value={value}
          onChange={e => onChange(e.target.value)}
        />
        <TooltipBtn
          className="btn btn-secondary btn-sm btn-icon"
          tooltip={show ? 'Skjul passord' : 'Vis passord'}
          onClick={() => setShow(s => !s)}
        >
          {show ? <EyeOff size={14} /> : <Eye size={14} />}
        </TooltipBtn>
        <TooltipBtn
          className="btn btn-secondary btn-sm btn-icon"
          tooltip="Foreslå nytt sterkt passord (oppfyller Microsoft AD-krav)"
          onClick={() => { onChange(generateStrongPassword()); setShow(true) }}
        >
          <Wand2 size={14} />
        </TooltipBtn>
        <TooltipBtn
          className="btn btn-secondary btn-sm btn-icon"
          tooltip="Kopier passord til utklippstavlen"
          onClick={handleCopy}
          disabled={!value}
        >
          <Copy size={14} />
        </TooltipBtn>
      </div>
      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
        Foreslått 14-tegns passord med store/små bokstaver, tall og spesialtegn (Microsoft AD-krav).
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Bruker-modal (Opprett / Rediger)
// ---------------------------------------------------------------------------

function UserModal({ mode, user, org, templates, defaultCfg, onClose, onSaved }) {
  const toast = useToast()
  const isCreate = mode === 'create'
  const domain = org?.domain || ''
  const ous = org?.ous || []
  const groups = org?.groups || []

  const [samManual, setSamManual] = useState(!isCreate)
  const [groupFilter, setGroupFilter] = useState('')
  const [saving, setSaving] = useState(false)

  const [form, setForm] = useState(() => {
    if (!isCreate && user) {
      return {
        sam_account_name: user.sam_account_name,
        given_name: user.given_name || '',
        surname: user.surname || '',
        display_name: user.display_name || '',
        user_principal_name: user.user_principal_name || '',
        email: user.email || '',
        title: user.title || '',
        department: user.department || '',
        phone: user.phone || '',
        description: user.description || '',
        ou_dn: user.ou_dn || (ous[0]?.dn || ''),
        groups: user.groups || [],
        password: '',
        must_change_password: true,
        enabled: user.enabled ?? true,
        start_date: user.start_date || '',
        end_date: user.end_date || '',
        disable_on_end: user.disable_on_end ?? true,
        move_ou_on_end: user.move_ou_on_end || '',
        remove_groups_on_end: user.remove_groups_on_end ?? false,
      }
    }
    return {
      sam_account_name: '',
      given_name: '',
      surname: '',
      display_name: '',
      user_principal_name: '',
      email: '',
      title: '',
      department: '',
      phone: '',
      description: '',
      ou_dn: ous[0]?.dn || '',
      groups: [],
      password: generateStrongPassword(),
      must_change_password: true,
      enabled: true,
      start_date: '',
      end_date: '',
      disable_on_end: true,
      move_ou_on_end: defaultCfg?.disabled_ou_dn || '',
      remove_groups_on_end: defaultCfg?.remove_groups_on_end_default || false,
    }
  })

  const updateName = (field, val) => {
    setForm(prev => {
      const next = { ...prev, [field]: val }
      if (isCreate) {
        const g = field === 'given_name' ? val : prev.given_name
        const s = field === 'surname' ? val : prev.surname
        next.display_name = `${g} ${s}`.trim()
        if (!samManual) {
          const sam = slugifySam(g, s)
          next.sam_account_name = sam
          if (domain && sam) {
            next.user_principal_name = `${sam}@${domain}`
            next.email = `${sam}@${domain}`
          }
        }
      }
      return next
    })
  }

  const applyTemplate = (tplId) => {
    const tpl = templates.find(t => String(t.id) === String(tplId))
    if (!tpl) return
    setForm(prev => ({
      ...prev,
      department: tpl.department || prev.department,
      title: tpl.title || prev.title,
      ou_dn: tpl.ou_dn || prev.ou_dn,
      groups: tpl.groups?.length ? [...tpl.groups] : prev.groups,
      description: tpl.description || prev.description,
    }))
    toast(`Mal «${tpl.name}» brukt`, 'info')
  }

  const toggleGroup = (name) => {
    setForm(prev => {
      const has = prev.groups.includes(name)
      return {
        ...prev,
        groups: has ? prev.groups.filter(g => g !== name) : [...prev.groups, name]
      }
    })
  }

  const filteredGroups = useMemo(() => {
    const q = groupFilter.toLowerCase().trim()
    return groups.filter(g => !q || g.name.toLowerCase().includes(q))
  }, [groups, groupFilter])

  const todayStr = new Date().toISOString().slice(0, 10)
  const isFutureStart = form.start_date && form.start_date > todayStr

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!form.sam_account_name.trim()) {
      toast('Brukernavn er påkrevd', 'error')
      return
    }
    if (isCreate && !form.password) {
      toast('Startpassord er påkrevd', 'error')
      return
    }
    setSaving(true)
    try {
      if (isCreate) {
        await createADUser(form)
        toast(`Bruker ${form.sam_account_name} opprettet i AD`, 'success')
      } else {
        await updateADUser(form.sam_account_name, form)
        toast(`Bruker ${form.sam_account_name} oppdatert`, 'success')
      }
      onSaved()
    } catch (err) {
      toast(err.response?.data?.detail || err.message, 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 680 }} onClick={e => e.stopPropagation()}>
        <div className="modal-title">
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {isCreate ? <UserPlus size={18} color="var(--accent)" /> : <Edit3 size={18} color="var(--accent)" />}
            {isCreate ? 'Ny AD-bruker' : `Rediger bruker: ${form.sam_account_name}`}
          </span>
          <button className="btn btn-secondary btn-icon" onClick={onClose}><X size={16} /></button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {isCreate && templates.length > 0 && (
            <div style={{ padding: '10px 12px', borderRadius: 8, background: 'rgba(79,142,247,0.08)', border: '1px solid rgba(79,142,247,0.25)' }}>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 10 }}>
                <Layers size={14} color="var(--accent)" />
                <span>Fyll ut fra brukermal:</span>
                <select className="input" style={{ flex: 1, padding: '5px 10px' }} defaultValue="" onChange={e => applyTemplate(e.target.value)}>
                  <option value="">— Velg mal (valgfritt) —</option>
                  {templates.map(t => (
                    <option key={t.id} value={t.id}>{t.name} ({t.department || 'uten avdeling'})</option>
                  ))}
                </select>
              </label>
            </div>
          )}

          <div className="grid-2" style={{ gap: 10 }}>
            <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Fornavn
              <input className="input" style={{ width: '100%', marginTop: 4 }}
                value={form.given_name} onChange={e => updateName('given_name', e.target.value)} />
            </label>
            <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Etternavn
              <input className="input" style={{ width: '100%', marginTop: 4 }}
                value={form.surname} onChange={e => updateName('surname', e.target.value)} />
            </label>
            <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Visningsnavn *
              <input className="input" style={{ width: '100%', marginTop: 4 }} required
                value={form.display_name} onChange={e => setForm(f => ({ ...f, display_name: e.target.value }))} />
            </label>
            <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Brukernavn (sAMAccountName) *
              <input className="input" style={{ width: '100%', marginTop: 4 }} required disabled={!isCreate}
                value={form.sam_account_name}
                onChange={e => { setSamManual(true); setForm(f => ({ ...f, sam_account_name: e.target.value })) }} />
            </label>
            <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              E-post
              <input type="email" className="input" style={{ width: '100%', marginTop: 4 }}
                value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} />
            </label>
            <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              UPN (innloggingsnavn)
              <input className="input" style={{ width: '100%', marginTop: 4 }} placeholder={domain ? `bruker@${domain}` : ''}
                value={form.user_principal_name} onChange={e => setForm(f => ({ ...f, user_principal_name: e.target.value }))} />
            </label>
            <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Avdeling
              <input className="input" style={{ width: '100%', marginTop: 4 }}
                value={form.department} onChange={e => setForm(f => ({ ...f, department: e.target.value }))} />
            </label>
            <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Stilling / Tittel
              <input className="input" style={{ width: '100%', marginTop: 4 }}
                value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} />
            </label>
            <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Telefon
              <input className="input" style={{ width: '100%', marginTop: 4 }}
                value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} />
            </label>
            <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Beskrivelse
              <input className="input" style={{ width: '100%', marginTop: 4 }}
                value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} />
            </label>
          </div>

          <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
            Organisasjonsenhet (OU)
            <select className="input" style={{ width: '100%', marginTop: 4 }}
              value={form.ou_dn} onChange={e => setForm(f => ({ ...f, ou_dn: e.target.value }))}>
              <option value="">— Standard Users-container —</option>
              {ous.map(o => (
                <option key={o.dn} value={o.dn}>{shortOu(o.dn)} ({o.dn})</option>
              ))}
            </select>
          </label>

          {isCreate && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <PasswordField
                label="Startpassord *"
                value={form.password}
                onChange={val => setForm(f => ({ ...f, password: val }))}
                required
              />
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                <input type="checkbox" checked={form.must_change_password}
                  onChange={e => setForm(f => ({ ...f, must_change_password: e.target.checked }))} />
                Krev passordbytte ved første pålogging
              </label>
            </div>
          )}

          {/* Livssyklus: Oppstartsdato og Sluttdato */}
          <div style={{ padding: 12, borderRadius: 8, background: 'var(--bg-secondary)', border: '1px solid var(--border)' }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--accent)', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
              <Calendar size={14} /> Automatisk oppstart- og sluttdato
            </div>
            <div className="grid-2" style={{ gap: 10 }}>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Oppstartsdato (valgfritt)
                <input type="date" className="input" style={{ width: '100%', marginTop: 4 }}
                  value={form.start_date} onChange={e => setForm(f => ({ ...f, start_date: e.target.value }))} />
              </label>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Sluttdato / siste arbeidsdag (valgfritt)
                <input type="date" className="input" style={{ width: '100%', marginTop: 4 }}
                  value={form.end_date} onChange={e => setForm(f => ({ ...f, end_date: e.target.value }))} />
              </label>
            </div>

            {isCreate && isFutureStart && (
              <div style={{ marginTop: 8, fontSize: 12, color: 'var(--accent)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <Clock size={13} />
                Oppstartsdato er frem i tid: kontoen opprettes som deaktivert i AD og aktiveres automatisk {form.start_date}.
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10, fontSize: 12 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input type="checkbox" checked={form.disable_on_end}
                  onChange={e => setForm(f => ({ ...f, disable_on_end: e.target.checked }))} />
                Deaktiver konto automatisk dagen etter sluttdato (setter også AD AccountExpirationDate)
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input type="checkbox" checked={form.remove_groups_on_end}
                  onChange={e => setForm(f => ({ ...f, remove_groups_on_end: e.target.checked }))} />
                Fjern alle AD-grupper ved sluttdato
              </label>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
                Flytt til OU ved sluttdato (valgfritt)
                <select className="input" style={{ width: '100%', marginTop: 4 }}
                  value={form.move_ou_on_end} onChange={e => setForm(f => ({ ...f, move_ou_on_end: e.target.value }))}>
                  <option value="">— Ikke flytt OU —</option>
                  {ous.map(o => (
                    <option key={o.dn} value={o.dn}>{shortOu(o.dn)}</option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {/* AD-grupper */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                AD-grupper ({form.groups.length} valgt)
              </span>
              <input className="input" style={{ padding: '4px 8px', fontSize: 12, width: 180 }}
                placeholder="Filtrer grupper..." value={groupFilter} onChange={e => setGroupFilter(e.target.value)} />
            </div>
            <div style={{
              maxHeight: 140, overflowY: 'auto', border: '1px solid var(--border)',
              borderRadius: 7, padding: 8, background: 'var(--bg-secondary)',
              display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4
            }}>
              {filteredGroups.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--text-muted)', gridColumn: 'span 2' }}>
                  Ingen grupper funnet (kjør «Synk fra AD» først)
                </div>
              ) : filteredGroups.map(g => (
                <label key={g.dn} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer', padding: '2px 4px' }}>
                  <input type="checkbox" checked={form.groups.includes(g.name)} onChange={() => toggleGroup(g.name)} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.name}</span>
                </label>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>Avbryt</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? <div className="spinner" style={{ width: 14, height: 14 }} /> : <CheckCircle size={14} />}
              {isCreate ? 'Opprett i AD' : 'Lagre og synk til AD'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Passord-reset modal
// ---------------------------------------------------------------------------

function PasswordModal({ user, onClose, onDone }) {
  const toast = useToast()
  const [password, setPassword] = useState(() => generateStrongPassword())
  const [mustChange, setMustChange] = useState(true)
  const [saving, setSaving] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await runADUserAction(user.sam_account_name, {
        action: 'reset_password',
        password,
        must_change_password: mustChange,
      })
      toast(`Passord oppdatert for ${user.sam_account_name}`, 'success')
      onDone()
    } catch (err) {
      toast(err.response?.data?.detail || err.message, 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 460 }} onClick={e => e.stopPropagation()}>
        <div className="modal-title">
          <span><Key size={16} /> Tilbakestill passord: {user.sam_account_name}</span>
          <button className="btn btn-secondary btn-icon" onClick={onClose}><X size={16} /></button>
        </div>
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <PasswordField
            label="Nytt passord"
            value={password}
            onChange={setPassword}
            required
            autoFocus
          />
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
            <input type="checkbox" checked={mustChange} onChange={e => setMustChange(e.target.checked)} />
            Bruker må bytte passord ved neste pålogging
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>Avbryt</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Lagrer...' : 'Sett passord'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Hovedside
// ---------------------------------------------------------------------------

export default function ADUsers() {
  const toast = useToast()
  const qc = useQueryClient()

  const [tab, setTab] = useState('users') // users | templates | settings
  const [search, setSearch] = useState('')
  const [stateFilter, setStateFilter] = useState('all')
  const [ouFilter, setOuFilter] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [runningLifecycle, setRunningLifecycle] = useState(false)
  const [modal, setModal] = useState(null) // { mode: 'create'|'edit', user? }
  const [pwUser, setPwUser] = useState(null)

  const { data, isLoading } = useQuery({
    queryKey: ['ad-users'],
    queryFn: fetchADUsers,
    refetchInterval: 60000,
  })
  const { data: templates = [] } = useQuery({
    queryKey: ['ad-templates'],
    queryFn: fetchADTemplates,
  })
  const { data: preflight, refetch: refetchPreflight } = useQuery({
    queryKey: ['ad-preflight'],
    queryFn: fetchADPreflight,
  })

  const users = data?.users || []
  const org = data?.org || { ous: [], groups: [], domain: '', has_rsat: null }
  const config = data?.config || {}

  // Innstillinger state
  const [cfgForm, setCfgForm] = useState({
    auto_lifecycle_enabled: true,
    lifecycle_time: '00:00',
    disabled_ou_dn: '',
    remove_groups_on_end_default: false,
    use_custom_creds: false,
    svc_username: '',
    svc_password: '',
  })
  useEffect(() => {
    if (data?.config) {
      setCfgForm(prev => ({
        ...prev,
        auto_lifecycle_enabled: data.config.auto_lifecycle_enabled ?? true,
        lifecycle_time: data.config.lifecycle_time || '00:00',
        disabled_ou_dn: data.config.disabled_ou_dn || '',
        remove_groups_on_end_default: data.config.remove_groups_on_end_default ?? false,
        use_custom_creds: data.config.use_custom_creds ?? false,
        svc_username: data.config.svc_username || '',
        svc_password: '',
      }))
    }
  }, [data?.config])

  // Mal-skjema
  const [tplForm, setTplForm] = useState({ name: '', department: '', title: '', ou_dn: '', groups: [], description: '' })

  const counts = useMemo(() => ({
    all: users.length,
    active: users.filter(u => u.lifecycle_state === 'active').length,
    pending_start: users.filter(u => u.lifecycle_state === 'pending_start').length,
    scheduled_end: users.filter(u => Boolean(u.end_date)).length,
    disabled: users.filter(u => !u.enabled).length,
  }), [users])

  const filteredUsers = useMemo(() => {
    const q = search.toLowerCase().trim()
    return users.filter(u => {
      if (stateFilter === 'active' && u.lifecycle_state !== 'active') return false
      if (stateFilter === 'pending_start' && u.lifecycle_state !== 'pending_start') return false
      if (stateFilter === 'scheduled_end' && !u.end_date) return false
      if (stateFilter === 'disabled' && u.enabled) return false
      if (ouFilter && u.ou_dn !== ouFilter) return false
      if (q) {
        const hay = `${u.display_name} ${u.sam_account_name} ${u.email || ''} ${u.department || ''} ${u.title || ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [users, search, stateFilter, ouFilter])

  const handleSync = async () => {
    setSyncing(true)
    try {
      const res = await syncADUsers()
      toast(res.message, 'success')
      await qc.invalidateQueries(['ad-users'])
      refetchPreflight()
    } catch (err) {
      toast(err.response?.data?.detail || err.message, 'error')
    } finally {
      setSyncing(false)
    }
  }

  const handleLifecycleNow = async () => {
    setRunningLifecycle(true)
    try {
      const res = await runADLifecycleNow()
      const act = res.activated?.length || 0
      const dis = res.disabled?.length || 0
      const errCnt = res.errors?.length || 0
      toast(`Livssyklus kjørt: ${act} aktivert, ${dis} deaktivert${errCnt ? `, ${errCnt} feil` : ''}`, errCnt ? 'error' : 'success')
      await qc.invalidateQueries(['ad-users'])
    } catch (err) {
      toast(err.response?.data?.detail || err.message, 'error')
    } finally {
      setRunningLifecycle(false)
    }
  }

  const handleQuickAction = async (user, action) => {
    if (action === 'disable') {
      if (!confirm(`Deaktivere bruker "${user.sam_account_name}" i Active Directory?\n(Kontoen slettes ikke, men brukeren mister tilgang til å logge inn.)`)) return
    } else if (action === 'enable') {
      if (!confirm(`Aktivere bruker "${user.sam_account_name}" i Active Directory?`)) return
    }
    try {
      const res = await runADUserAction(user.sam_account_name, { action })
      toast(res.message, 'success')
      qc.invalidateQueries(['ad-users'])
    } catch (err) {
      toast(err.response?.data?.detail || err.message, 'error')
    }
  }

  const handleSaveCfg = async (e) => {
    e.preventDefault()
    try {
      const payload = { ...cfgForm }
      if (!payload.svc_password) delete payload.svc_password
      await saveLifecycleConfig(payload)
      toast('Innstillinger lagret', 'success')
      qc.invalidateQueries(['ad-users'])
      refetchPreflight()
    } catch (err) {
      toast(err.response?.data?.detail || err.message, 'error')
    }
  }

  const handleCreateTemplate = async (e) => {
    e.preventDefault()
    try {
      await createADTemplate(tplForm)
      toast('Brukermal opprettet', 'success')
      setTplForm({ name: '', department: '', title: '', ou_dn: '', groups: [], description: '' })
      qc.invalidateQueries(['ad-templates'])
    } catch (err) {
      toast(err.response?.data?.detail || err.message, 'error')
    }
  }

  const handleDeleteTemplate = async (t) => {
    if (!confirm(`Er du sikker på at du vil slette brukermalen "${t.name}"?`)) return
    try {
      await deleteADTemplate(t.id)
      toast('Mal slettet', 'info')
      qc.invalidateQueries(['ad-templates'])
    } catch (err) {
      toast(err.message, 'error')
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="topbar">
        <div className="topbar-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Users size={18} color="var(--accent)" />
          Brukere &amp; AD-synk
          {org.domain && <span className="badge badge-blue">{org.domain}</span>}
        </div>
        <div className="topbar-actions">
          <button className="btn btn-secondary btn-sm" onClick={handleLifecycleNow} disabled={runningLifecycle}>
            {runningLifecycle ? <div className="spinner" style={{ width: 13, height: 13 }} /> : <Play size={13} />}
            Kjør oppstart/slutt nå
          </button>
          <button className="btn btn-secondary btn-sm" onClick={handleSync} disabled={syncing}>
            {syncing ? <div className="spinner" style={{ width: 13, height: 13 }} /> : <RefreshCw size={13} />}
            Synk fra AD
          </button>
          <button className="btn btn-primary btn-sm" onClick={() => setModal({ mode: 'create' })}>
            <UserPlus size={14} /> Ny bruker
          </button>
        </div>
      </div>

      <div className="page-content">
        {/* Advarsel hvis RSAT mangler */}
        {preflight && !preflight.ready_for_write && (
          <div className="card" style={{
            marginBottom: 16, padding: '12px 16px',
            borderColor: 'var(--accent-yellow)', background: 'rgba(245,158,11,0.08)',
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
              <AlertTriangle size={18} color="var(--accent-yellow)" />
              <div>
                <strong>Server ikke ferdig klargjort for AD-skriving:</strong>{' '}
                {!preflight.part_of_domain && 'Serveren er ikke medlem av et domene. '}
                {preflight.part_of_domain && !preflight.has_rsat && 'PowerShell-modulen «ActiveDirectory» (RSAT-AD-PowerShell) mangler. '}
                {preflight.ad_error && `(${preflight.ad_error})`}
              </div>
            </div>
            <button className="btn btn-secondary btn-sm" onClick={() => setTab('settings')}>Se server-sjekk</button>
          </div>
        )}

        {/* Faner */}
        <div className="chip-row" style={{ marginBottom: 16 }}>
          <button className={`chip${tab === 'users' ? ' active' : ''}`} onClick={() => setTab('users')}>
            <Users size={13} /> Brukere ({users.length})
          </button>
          <button className={`chip${tab === 'templates' ? ' active' : ''}`} onClick={() => setTab('templates')}>
            <Layers size={13} /> Brukermaler ({templates.length})
          </button>
          <button className={`chip${tab === 'settings' ? ' active' : ''}`} onClick={() => setTab('settings')}>
            <Settings size={13} /> Automatisering &amp; Server-sjekk
          </button>
        </div>

        {/* FANE 1: BRUKERE */}
        {tab === 'users' && (
          <>
            <div className="stat-grid" style={{ marginBottom: 16 }}>
              <div className="stat-card" style={{ cursor: 'pointer' }} onClick={() => setStateFilter('all')}>
                <div className="stat-label">Totalt i AD</div>
                <div className="stat-value">{counts.all}</div>
              </div>
              <div className="stat-card" style={{ cursor: 'pointer' }} onClick={() => setStateFilter('active')}>
                <div className="stat-label">Aktive</div>
                <div className="stat-value" style={{ color: 'var(--accent-green)' }}>{counts.active}</div>
              </div>
              <div className="stat-card" style={{ cursor: 'pointer' }} onClick={() => setStateFilter('pending_start')}>
                <div className="stat-label">Venter oppstart</div>
                <div className="stat-value" style={{ color: 'var(--accent)' }}>{counts.pending_start}</div>
              </div>
              <div className="stat-card" style={{ cursor: 'pointer' }} onClick={() => setStateFilter('scheduled_end')}>
                <div className="stat-label">Har sluttdato</div>
                <div className="stat-value" style={{ color: 'var(--accent-yellow)' }}>{counts.scheduled_end}</div>
              </div>
              <div className="stat-card" style={{ cursor: 'pointer' }} onClick={() => setStateFilter('disabled')}>
                <div className="stat-label">Deaktivert</div>
                <div className="stat-value" style={{ color: 'var(--text-muted)' }}>{counts.disabled}</div>
              </div>
            </div>

            <div className="search-row">
              <div style={{ position: 'relative' }}>
                <Search size={14} style={{ position: 'absolute', left: 10, top: 11, color: 'var(--text-muted)' }} />
                <input className="input input-search" style={{ paddingLeft: 32 }}
                  placeholder="Søk navn, brukernavn, avdeling..." value={search} onChange={e => setSearch(e.target.value)} />
              </div>
              <select className="input" value={stateFilter} onChange={e => setStateFilter(e.target.value)}>
                <option value="all">Alle statuser</option>
                <option value="active">Aktive</option>
                <option value="pending_start">Venter oppstart</option>
                <option value="scheduled_end">Har sluttdato</option>
                <option value="disabled">Deaktivert</option>
              </select>
              <select className="input" value={ouFilter} onChange={e => setOuFilter(e.target.value)}>
                <option value="">Alle OU-er</option>
                {(org.ous || []).map(o => (
                  <option key={o.dn} value={o.dn}>{shortOu(o.dn)}</option>
                ))}
              </select>
              {config.last_lifecycle_run && (
                <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--text-muted)', alignSelf: 'center' }}>
                  Siste livssyklus-sjekk: {config.last_lifecycle_run}
                </span>
              )}
            </div>

            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              {isLoading ? (
                <div className="loading"><div className="spinner" /> Laster brukere...</div>
              ) : filteredUsers.length === 0 ? (
                <div className="empty">
                  <Users size={28} />
                  <span>{users.length === 0 ? 'Ingen brukere synkronisert ennå. Klikk «Synk fra AD».' : 'Ingen brukere matcher filteret.'}</span>
                </div>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Navn / Brukernavn</th>
                        <th>Avdeling / Stilling</th>
                        <th>OU</th>
                        <th>Status</th>
                        <th>Oppstart</th>
                        <th>Sluttdato</th>
                        <th>Grupper</th>
                        <th style={{ textAlign: 'right' }}>Handlinger</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredUsers.map(u => {
                        const st = STATE_BADGE[u.lifecycle_state] || STATE_BADGE.disabled
                        return (
                          <tr key={u.sam_account_name}>
                            <td>
                              <div>{u.display_name}</div>
                              <div style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                                {u.sam_account_name}{u.email ? ` • ${u.email}` : ''}
                              </div>
                            </td>
                            <td style={{ fontSize: 12 }}>
                              <div>{u.department || '—'}</div>
                              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{u.title || ''}</div>
                            </td>
                            <td style={{ fontSize: 12, maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={u.ou_dn}>
                              {shortOu(u.ou_dn)}
                            </td>
                            <td>
                              <span className={`badge ${st.cls}`}>{st.label}</span>
                              {u.locked_out && <span className="badge badge-red" style={{ marginLeft: 4 }}>Låst</span>}
                            </td>
                            <td style={{ fontSize: 12, fontFamily: 'monospace' }}>{u.start_date || '—'}</td>
                            <td style={{ fontSize: 12, fontFamily: 'monospace' }}>{u.end_date || '—'}</td>
                            <td style={{ fontSize: 12 }}>
                              {u.groups?.length ? (
                                <span className="badge badge-gray" title={u.groups.join(', ')}>
                                  {u.groups.length} gruppe{u.groups.length > 1 ? 'r' : ''}
                                </span>
                              ) : '—'}
                            </td>
                            <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                              <div style={{ display: 'inline-flex', gap: 4 }}>
                                <TooltipBtn
                                  className="btn btn-secondary btn-sm"
                                  tooltip="Rediger brukerinfo, grupper og datoer"
                                  onClick={() => setModal({ mode: 'edit', user: u })}
                                >
                                  <Edit3 size={12} />
                                </TooltipBtn>
                                <TooltipBtn
                                  className="btn btn-secondary btn-sm"
                                  tooltip="Tilbakestill AD-passord"
                                  onClick={() => setPwUser(u)}
                                >
                                  <Key size={12} />
                                </TooltipBtn>
                                {u.locked_out && (
                                  <TooltipBtn
                                    className="btn btn-secondary btn-sm"
                                    tooltip="Lås opp låst AD-konto"
                                    onClick={() => handleQuickAction(u, 'unlock')}
                                  >
                                    <Unlock size={12} />
                                  </TooltipBtn>
                                )}
                                <TooltipBtn
                                  className={`btn btn-sm ${u.enabled ? 'btn-danger' : 'btn-primary'}`}
                                  tooltip={u.enabled ? 'Deaktiver bruker i AD (sletter ikke kontoen)' : 'Aktiver bruker i AD'}
                                  onClick={() => handleQuickAction(u, u.enabled ? 'disable' : 'enable')}
                                >
                                  <Power size={12} />
                                </TooltipBtn>
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}

        {/* FANE 2: BRUKERMALER */}
        {tab === 'templates' && (
          <div className="grid-2">
            <div className="card">
              <div className="card-title"><Layers size={14} /> Opprett brukermal</div>
              <form onSubmit={handleCreateTemplate} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  Malnavn *
                  <input className="input" style={{ width: '100%', marginTop: 4 }} placeholder="f.eks. Standard Salg" required
                    value={tplForm.name} onChange={e => setTplForm(f => ({ ...f, name: e.target.value }))} />
                </label>
                <div className="grid-2" style={{ gap: 8 }}>
                  <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    Avdeling
                    <input className="input" style={{ width: '100%', marginTop: 4 }}
                      value={tplForm.department} onChange={e => setTplForm(f => ({ ...f, department: e.target.value }))} />
                  </label>
                  <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    Stilling
                    <input className="input" style={{ width: '100%', marginTop: 4 }}
                      value={tplForm.title} onChange={e => setTplForm(f => ({ ...f, title: e.target.value }))} />
                  </label>
                </div>
                <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  Standard OU
                  <select className="input" style={{ width: '100%', marginTop: 4 }}
                    value={tplForm.ou_dn} onChange={e => setTplForm(f => ({ ...f, ou_dn: e.target.value }))}>
                    <option value="">— Velg OU —</option>
                    {(org.ous || []).map(o => <option key={o.dn} value={o.dn}>{shortOu(o.dn)}</option>)}
                  </select>
                </label>
                <div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>Standard AD-grupper</div>
                  <div style={{ maxHeight: 140, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 7, padding: 8, background: 'var(--bg-secondary)' }}>
                    {(org.groups || []).map(g => (
                      <label key={g.dn} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, padding: '2px 0', cursor: 'pointer' }}>
                        <input type="checkbox" checked={tplForm.groups.includes(g.name)}
                          onChange={() => setTplForm(f => ({
                            ...f,
                            groups: f.groups.includes(g.name) ? f.groups.filter(x => x !== g.name) : [...f.groups, g.name]
                          }))} />
                        {g.name}
                      </label>
                    ))}
                  </div>
                </div>
                <button type="submit" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start' }}>
                  Lagre mal
                </button>
              </form>
            </div>

            <div className="card">
              <div className="card-title"><Layers size={14} /> Lagrede maler</div>
              {templates.length === 0 ? (
                <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>Ingen maler opprettet ennå.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {templates.map(t => (
                    <div key={t.id} style={{ padding: 12, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg-secondary)', display: 'flex', justifyContent: 'space-between', alignItems: 'start' }}>
                      <div>
                        <strong>{t.name}</strong>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                          {[t.department, t.title, shortOu(t.ou_dn)].filter(x => x && x !== '—').join(' • ') || 'Ingen detaljer'}
                        </div>
                        {t.groups?.length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
                            {t.groups.map(g => <span key={g} className="badge badge-blue">{g}</span>)}
                          </div>
                        )}
                      </div>
                      <TooltipBtn
                        className="btn btn-danger btn-sm"
                        tooltip={`Slett brukermal "${t.name}"`}
                        onClick={() => handleDeleteTemplate(t)}
                      >
                        <Trash2 size={12} />
                      </TooltipBtn>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* FANE 3: AUTOMATISERING & SERVER-SJEKK */}
        {tab === 'settings' && (
          <div className="grid-2">
            <div className="card">
              <div className="card-title"><ShieldCheck size={14} /> Server- og AD-status (Preflight)</div>
              {!preflight ? (
                <div className="loading"><div className="spinner" /> Sjekker...</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Server i domene:</span>
                    <span className={`badge ${preflight.part_of_domain ? 'badge-green' : 'badge-red'}`}>
                      {preflight.part_of_domain ? `Ja (${preflight.domain})` : 'Nei'}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>RSAT ActiveDirectory-modul:</span>
                    <span className={`badge ${preflight.has_rsat ? 'badge-green' : 'badge-red'}`}>
                      {preflight.has_rsat ? 'Installert' : 'Mangler'}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>AD-tilkobling:</span>
                    <span className={`badge ${preflight.ad_reachable ? 'badge-green' : 'badge-red'}`}>
                      {preflight.ad_reachable ? 'OK' : 'Feilet'}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Prosess kjører som:</span>
                    <code style={{ fontSize: 12 }}>{preflight.process_user}</code>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Aktiv AD-identitet:</span>
                    <code style={{ fontSize: 12 }}>{preflight.effective_user}</code>
                  </div>
                  {preflight.ad_error && (
                    <div style={{ padding: 10, borderRadius: 7, background: 'rgba(239,68,68,0.1)', color: 'var(--accent-red)', fontSize: 12 }}>
                      {preflight.ad_error}
                    </div>
                  )}
                  <button className="btn btn-secondary btn-sm" style={{ alignSelf: 'flex-start', marginTop: 4 }} onClick={() => refetchPreflight()}>
                    <RefreshCw size={13} /> Kjør sjekk på nytt
                  </button>
                </div>
              )}
            </div>

            <div className="card">
              <div className="card-title"><Calendar size={14} /> Livssyklus &amp; AD-pålogging</div>
              <form onSubmit={handleSaveCfg} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                  <input type="checkbox" checked={cfgForm.auto_lifecycle_enabled}
                    onChange={e => setCfgForm(c => ({ ...c, auto_lifecycle_enabled: e.target.checked }))} />
                  <strong>Kjør automatisk sjekk for oppstart- og sluttdato daglig</strong>
                </label>

                {cfgForm.auto_lifecycle_enabled && (
                  <label style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span>Tidspunkt (standard 00:00 ved midnatt):</span>
                    <input type="time" className="input" style={{ width: 120 }}
                      value={cfgForm.lifecycle_time}
                      onChange={e => setCfgForm(c => ({ ...c, lifecycle_time: e.target.value || '00:00' }))} />
                  </label>
                )}

                <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  Standard OU for deaktiverte brukere (valgfritt)
                  <select className="input" style={{ width: '100%', marginTop: 4 }}
                    value={cfgForm.disabled_ou_dn} onChange={e => setCfgForm(c => ({ ...c, disabled_ou_dn: e.target.value }))}>
                    <option value="">— Ikke flytt OU automatisk —</option>
                    {(org.ous || []).map(o => <option key={o.dn} value={o.dn}>{shortOu(o.dn)}</option>)}
                  </select>
                </label>

                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                  <input type="checkbox" checked={cfgForm.remove_groups_on_end_default}
                    onChange={e => setCfgForm(c => ({ ...c, remove_groups_on_end_default: e.target.checked }))} />
                  Fjern AD-grupper automatisk ved sluttdato (standardvalg)
                </label>

                <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12, marginTop: 4 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer', marginBottom: 8 }}>
                    <input type="checkbox" checked={cfgForm.use_custom_creds}
                      onChange={e => setCfgForm(c => ({ ...c, use_custom_creds: e.target.checked }))} />
                    <strong>Bruk egen AD-tjenestekonto (valgfritt)</strong>
                  </label>
                  <p style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8 }}>
                    La stå avkrysset av hvis DomainAdmin allerede kjøres som en domenekonto med AD-tilgang.
                    Aktiver bare hvis backenden kjører som SYSTEM eller lokal bruker.
                  </p>
                  {cfgForm.use_custom_creds && (
                    <div className="grid-2" style={{ gap: 8 }}>
                      <input className="input" placeholder="DOMENE\svc-domainadmin"
                        value={cfgForm.svc_username} onChange={e => setCfgForm(c => ({ ...c, svc_username: e.target.value }))} />
                      <input type="password" className="input"
                        placeholder={config.has_svc_password ? '•••••••• (behold eksisterende)' : 'Passord'}
                        value={cfgForm.svc_password} onChange={e => setCfgForm(c => ({ ...c, svc_password: e.target.value }))} />
                    </div>
                  )}
                </div>

                <button type="submit" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start' }}>
                  Lagre innstillinger
                </button>
              </form>
            </div>
          </div>
        )}
      </div>

      {modal && (
        <UserModal
          mode={modal.mode}
          user={modal.user}
          org={org}
          templates={templates}
          defaultCfg={config}
          onClose={() => setModal(null)}
          onSaved={() => { setModal(null); qc.invalidateQueries(['ad-users']) }}
        />
      )}

      {pwUser && (
        <PasswordModal
          user={pwUser}
          onClose={() => setPwUser(null)}
          onDone={() => setPwUser(null)}
        />
      )}
    </div>
  )
}
