import { useQuery } from '@tanstack/react-query'
import { Monitor, Package, Wifi, WifiOff, AlertCircle, TrendingUp, ArrowUpCircle, ShieldAlert } from 'lucide-react'
import { fetchSoftwareStats, fetchComputers, fetchScans } from './api'
import { wingetUpgradableStats } from './wingetApi'
import { fetchAllSecurity, fetchComplianceViolations, fetchAllHealth } from './opsApi'
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from 'recharts'

// --- Stat widget ---
export function StatsWidget() {
  const { data: stats, isLoading } = useQuery({
    queryKey: ['sw-stats'],
    queryFn: fetchSoftwareStats,
    refetchInterval: 60000,
  })

  if (isLoading) return <div className="card"><div className="loading"><div className="spinner" /> Laster...</div></div>
  if (!stats) return null

  const onlinePct = stats.total_computers
    ? Math.round((stats.online_computers / stats.total_computers) * 100)
    : 0

  return (
    <div className="stat-grid" style={{ marginBottom: 0 }}>
      <StatCard label="Datamaskiner" value={stats.total_computers} sub="Registrerte" icon={<Monitor size={20} />} />
      <StatCard label="Online nå" value={stats.online_computers} sub={`${onlinePct}% av totalen`} icon={<Wifi size={20} />} color="var(--accent-green)" />
      <StatCard label="Unike apper" value={stats.unique_apps} sub="Programtitler" icon={<Package size={20} />} />
      <StatCard label="Installasjoner" value={stats.total_installs} sub="Totalt på nettverket" icon={<TrendingUp size={20} />} color="var(--accent-yellow)" />
    </div>
  )
}

function StatCard({ label, value, sub, icon, color = 'var(--accent)' }) {
  return (
    <div className="stat-card">
      <div className="stat-icon" style={{ color }}>{icon}</div>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value ?? '—'}</div>
      <div className="stat-sub">{sub}</div>
    </div>
  )
}

// --- Top apps widget ---
export function TopAppsWidget() {
  const { data: stats, isLoading } = useQuery({
    queryKey: ['sw-stats'],
    queryFn: fetchSoftwareStats,
    refetchInterval: 60000,
  })

  if (isLoading) return <div className="card"><div className="loading"><div className="spinner" /></div></div>
  if (!stats?.top_apps?.length) return (
    <div className="card">
      <div className="card-title"><Package size={14} /> Topp programvare</div>
      <div className="empty">Ingen data ennå – kjør en skanning</div>
    </div>
  )

  return (
    <div className="card">
      <div className="card-title"><Package size={14} /> Mest utbredt programvare</div>
      <ResponsiveContainer width="100%" height={260}>
        <BarChart data={stats.top_apps} layout="vertical" margin={{ left: 10, right: 20 }}>
          <XAxis type="number" stroke="var(--text-muted)" tick={{ fontSize: 11 }} />
          <YAxis type="category" dataKey="name" width={160} tick={{ fontSize: 11, fill: 'var(--text-secondary)' }} />
          <Tooltip
            contentStyle={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12 }}
            labelStyle={{ color: 'var(--text-primary)' }}
            formatter={(v) => [v, 'Installasjoner']}
          />
          <Bar dataKey="cnt" radius={[0, 4, 4, 0]}>
            {stats.top_apps.map((_, i) => (
              <Cell key={i} fill={`hsl(${220 + i * 8}, 80%, ${60 - i * 2}%)`} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

// --- Computers online widget ---
export function ComputersWidget({ onNavigate }) {
  const { data: computers = [], isLoading } = useQuery({
    queryKey: ['computers'],
    queryFn: () => fetchComputers(),
    refetchInterval: 30000,
  })

  if (isLoading) return <div className="card"><div className="loading"><div className="spinner" /></div></div>

  const online = computers.filter(c => c.online)
  const offline = computers.filter(c => !c.online)

  return (
    <div className="card">
      <div className="card-title"><Monitor size={14} /> Datamaskiner</div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <span className="badge badge-green"><Wifi size={10} /> {online.length} online</span>
        <span className="badge badge-red"><WifiOff size={10} /> {offline.length} offline</span>
      </div>
      <div style={{ maxHeight: 220, overflowY: 'auto' }}>
        {computers.slice(0, 15).map(c => (
          <div key={c.name} style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            padding: '7px 0', borderBottom: '1px solid var(--border)', gap: 10
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div style={{ width: 7, height: 7, borderRadius: '50%', background: c.online ? 'var(--accent-green)' : 'var(--accent-red)', flexShrink: 0 }} />
              <span style={{ fontSize: 13, color: 'var(--text-primary)', fontWeight: 500 }}>{c.name}</span>
            </div>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{c.os?.replace('Microsoft ', '').replace('Windows ', 'Win ') ?? '—'}</span>
          </div>
        ))}
        {computers.length > 15 && (
          <div style={{ padding: '8px 0', fontSize: 12, color: 'var(--accent)', cursor: 'pointer' }} onClick={() => onNavigate?.('computers')}>
            + {computers.length - 15} til...
          </div>
        )}
      </div>
    </div>
  )
}

// --- Scan history widget ---
export function ScanHistoryWidget() {
  const { data: scans = [], isLoading } = useQuery({
    queryKey: ['scans'],
    queryFn: () => fetchScans(),
    refetchInterval: 15000,
  })

  if (isLoading) return <div className="card"><div className="loading"><div className="spinner" /></div></div>

  return (
    <div className="card">
      <div className="card-title"><AlertCircle size={14} /> Siste skanninger</div>
      {scans.length === 0
        ? <div className="empty" style={{ padding: '20px' }}>Ingen skanninger utført ennå</div>
        : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {scans.slice(0, 8).map(s => (
              <div key={s.id} style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                padding: '8px 10px', borderRadius: 7,
                background: 'var(--bg-secondary)',
                fontSize: 12,
              }}>
                <div>
                  <span style={{ color: 'var(--text-primary)', fontWeight: 500 }}>
                    {s.scan_type === 'software' ? '🔍 Programvare' : '🖥️ Maskiner'}
                  </span>
                  {s.target && <span style={{ color: 'var(--text-muted)', marginLeft: 6 }}>{s.target.split(',').length > 1 ? `${s.target.split(',').length} maskiner` : s.target}</span>}
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  {s.items_found != null && <span style={{ color: 'var(--text-secondary)' }}>{s.items_found} elementer</span>}
                  <span className={`badge badge-${s.status === 'ok' ? 'green' : 'red'}`}>{s.status}</span>
                </div>
              </div>
            ))}
          </div>
        )
      }
    </div>
  )
}

// --- Winget updates widget ---
export function WingetUpdatesWidget({ onNavigate }) {
  const { data: stats, isLoading } = useQuery({
    queryKey: ['winget-upgrade-stats'],
    queryFn: wingetUpgradableStats,
    refetchInterval: 30000,
  })

  if (isLoading) return <div className="card"><div className="loading"><div className="spinner" /></div></div>

  return (
    <div className="card">
      <div className="card-title" style={{ justifyContent: 'space-between' }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <ArrowUpCircle size={14} /> Winget-oppdateringer
        </span>
        {onNavigate && (
          <button className="btn btn-secondary btn-sm" onClick={() => onNavigate('winget')}>
            Åpne Winget
          </button>
        )}
      </div>
      <div style={{ display: 'flex', gap: 16, marginBottom: 14 }}>
        <div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Ventende oppdateringer</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: stats?.total_updates ? 'var(--accent-yellow)' : 'var(--accent-green)' }}>
            {stats?.total_updates ?? 0}
          </div>
        </div>
        <div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Maskiner berørt</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: 'var(--text-primary)' }}>
            {stats?.computers_with_updates ?? 0}
          </div>
        </div>
      </div>
      {stats?.top_pending?.length > 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {stats.top_pending.slice(0, 5).map((p, i) => (
            <div key={i} style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              padding: '6px 10px', borderRadius: 6, background: 'var(--bg-secondary)', fontSize: 12
            }}>
              <span style={{ color: 'var(--text-primary)', fontWeight: 500 }}>{p.package_name}</span>
              <span className="badge badge-yellow">{p.cnt} maskiner</span>
            </div>
          ))}
        </div>
      ) : (
        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          Ingen ventende oppdateringer registrert.
        </div>
      )}
    </div>
  )
}

// --- Security & Compliance widget ---
export function SecurityComplianceWidget({ onNavigate }) {
  const { data: violations = [] } = useQuery({ queryKey: ['ops-violations'], queryFn: fetchComplianceViolations, refetchInterval: 60000 })
  const { data: security = [] } = useQuery({ queryKey: ['ops-security'], queryFn: fetchAllSecurity, refetchInterval: 60000 })
  const { data: health = [] } = useQuery({ queryKey: ['ops-health'], queryFn: fetchAllHealth, refetchInterval: 60000 })

  const pendingWU = security.reduce((acc, s) => acc + (s.pending_updates || 0), 0)
  const fullDisks = health.filter(h => (h.max_disk_pct || 0) >= 85).length

  return (
    <div className="card">
      <div className="card-title" style={{ justifyContent: 'space-between' }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <ShieldAlert size={14} /> Drift, Sikkerhet & Compliance
        </span>
        {onNavigate && (
          <button className="btn btn-secondary btn-sm" onClick={() => onNavigate('operations')}>
            Åpne Drift
          </button>
        )}
      </div>
      <div className="grid-3" style={{ gap: 12 }}>
        <div style={{ background: 'var(--bg-secondary)', padding: 12, borderRadius: 8 }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Svarteliste-funn</div>
          <div style={{ fontSize: 22, fontWeight: 700, color: violations.length ? 'var(--accent-red)' : 'var(--accent-green)' }}>
            {violations.length}
          </div>
        </div>
        <div style={{ background: 'var(--bg-secondary)', padding: 12, borderRadius: 8 }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Ventende Windows Updates</div>
          <div style={{ fontSize: 22, fontWeight: 700, color: pendingWU ? 'var(--accent-yellow)' : 'var(--accent-green)' }}>
            {pendingWU}
          </div>
        </div>
        <div style={{ background: 'var(--bg-secondary)', padding: 12, borderRadius: 8 }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Disker &ge; 85% full</div>
          <div style={{ fontSize: 22, fontWeight: 700, color: fullDisks ? 'var(--accent-red)' : 'var(--accent-green)' }}>
            {fullDisks}
          </div>
        </div>
      </div>
    </div>
  )
}
