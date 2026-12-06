import { useState, useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Settings, Clock, Shield, FileText, Save, RefreshCw } from 'lucide-react'
import { fetchSchedule, saveSchedule, fetchAuditLog, fetchWUMethod, saveWUMethod } from './opsApi'
import { fetchADConfig, saveADConfig, testADLogin } from './portalApi'
import { useToast } from './Toast'

export default function SettingsPage() {
  const toast = useToast()
  const qc = useQueryClient()
  const [sched, setSched] = useState({
    enabled: false, scan_time: '02:00',
    scan_software: true, scan_health: true, scan_security: true, auto_upgrade_all: false
  })
  const [ad, setAd] = useState({ enabled: false, domain: '', admin_group: 'Domain Admins' })
  const [adTest, setAdTest] = useState({ username: '', password: '' })
  const [adTestResult, setAdTestResult] = useState(null)
  const [testingAd, setTestingAd] = useState(false)
  const [wuMethod, setWuMethod] = useState('COMApi')

  const { data: schedData } = useQuery({ queryKey: ['ops-schedule'], queryFn: fetchSchedule })
  const { data: adData } = useQuery({ queryKey: ['portal-ad'], queryFn: fetchADConfig })
  const { data: audit = [] } = useQuery({ queryKey: ['ops-audit'], queryFn: () => fetchAuditLog(50), refetchInterval: 15000 })
  const { data: wuMethodData } = useQuery({ queryKey: ['wu-method'], queryFn: fetchWUMethod })

  useEffect(() => { if (schedData) setSched(schedData) }, [schedData])
  useEffect(() => { if (adData) setAd(adData) }, [adData])
  useEffect(() => { if (wuMethodData) setWuMethod(wuMethodData.method) }, [wuMethodData])

  const handleSaveSched = async (e) => {
    e.preventDefault()
    try {
      await saveSchedule(sched)
      toast('Planlagt skanning lagret', 'success')
      qc.invalidateQueries(['ops-schedule'])
    } catch (e) {
      toast('Feil: ' + e.message, 'error')
    }
  }

  const handleSaveAD = async (e) => {
    e.preventDefault()
    try {
      await saveADConfig(ad)
      toast('Active Directory-innstillinger lagret', 'success')
      qc.invalidateQueries(['portal-ad'])
    } catch (e) {
      toast('Feil: ' + e.message, 'error')
    }
  }

  const handleTestAD = async () => {
    if (!adTest.username || !adTest.password) {
      toast('Skriv inn brukernavn og passord for å teste AD', 'info')
      return
    }
    setTestingAd(true)
    setAdTestResult(null)
    try {
      const res = await testADLogin({
        username: adTest.username,
        password: adTest.password,
        domain: ad.domain,
        admin_group: ad.admin_group,
      })
      setAdTestResult(res)
    } catch (e) {
      setAdTestResult({ valid: false, error: e.message })
    } finally {
      setTestingAd(false)
    }
  }

  const handleSaveWUMethod = async () => {
    try {
      await saveWUMethod(wuMethod)
      toast('Windows Update-metode lagret', 'success')
      qc.invalidateQueries(['wu-method'])
    } catch (e) {
      toast('Feil: ' + e.message, 'error')
    }
  }

  const radioStyle = (selected) => ({
    display: 'flex', gap: 12, padding: '12px 14px',
    border: `1px solid ${selected ? 'var(--accent)' : 'var(--border)'}`,
    borderRadius: 8, cursor: 'pointer', marginBottom: 8,
    background: selected ? 'rgba(79,142,247,0.07)' : 'transparent',
    transition: 'border-color 0.15s, background 0.15s',
  })

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="topbar">
        <div className="topbar-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Settings size={18} color="var(--accent)" />
          Innstillinger, Planlegger &amp; Audit-logg
        </div>
      </div>

      <div className="page-content" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="grid-2">
          {/* Planlagt skanning */}
          <div className="card">
            <div className="card-title"><Clock size={14} /> Planlagt skanning &amp; Auto-patch</div>
            <form onSubmit={handleSaveSched} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                <input type="checkbox" checked={sched.enabled} onChange={e => setSched(s => ({ ...s, enabled: e.target.checked }))} />
                <strong>Aktiver daglig automatisk kjøring</strong>
              </label>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Klokkeslett (24t)
                <input type="time" className="input" style={{ display: 'block', marginTop: 4 }}
                  value={sched.scan_time} onChange={e => setSched(s => ({ ...s, scan_time: e.target.value }))} />
              </label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, marginTop: 4 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input type="checkbox" checked={sched.scan_software} onChange={e => setSched(s => ({ ...s, scan_software: e.target.checked }))} />
                  Skann installert programvare
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input type="checkbox" checked={sched.scan_health} onChange={e => setSched(s => ({ ...s, scan_health: e.target.checked }))} />
                  Skann maskinhelse (CPU, RAM, Disk)
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input type="checkbox" checked={sched.scan_security} onChange={e => setSched(s => ({ ...s, scan_security: e.target.checked }))} />
                  Skann sikkerhet &amp; Windows Update
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', color: 'var(--accent-yellow)' }}>
                  <input type="checkbox" checked={sched.auto_upgrade_all} onChange={e => setSched(s => ({ ...s, auto_upgrade_all: e.target.checked }))} />
                  Kjør automatisk «winget upgrade --all» på alle maskiner
                </label>
              </div>
              {sched.last_run_date && (
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Sist kjørt: {sched.last_run_date}</div>
              )}
              <button type="submit" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start', marginTop: 6 }}>
                <Save size={14} /> Lagre planlegger
              </button>
            </form>
          </div>

          {/* Active Directory-auth */}
          <div className="card">
            <div className="card-title"><Shield size={14} /> Active Directory-innlogging</div>
            <form onSubmit={handleSaveAD} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                <input type="checkbox" checked={ad.enabled} onChange={e => setAd(a => ({ ...a, enabled: e.target.checked }))} />
                <strong>Valider innlogging mot Active Directory</strong>
              </label>
              <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Når aktivert, valideres brukernavn og passord mot domenet via PowerShell. Lokale brukere brukes fortsatt som fallback.
              </p>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Domene (la stå tom for gjeldende domene)
                <input className="input" style={{ display: 'block', width: '100%', marginTop: 4 }}
                  placeholder="f.eks. firma.local" value={ad.domain} onChange={e => setAd(a => ({ ...a, domain: e.target.value }))} />
              </label>
              <label style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                AD-gruppe som gir Admin-tilgang
                <input className="input" style={{ display: 'block', width: '100%', marginTop: 4 }}
                  value={ad.admin_group} onChange={e => setAd(a => ({ ...a, admin_group: e.target.value }))} />
              </label>
              <button type="submit" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start', marginTop: 6 }}>
                <Save size={14} /> Lagre AD-innstillinger
              </button>
            </form>

            <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 8 }}>
                Test AD-innlogging nå
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input className="input" style={{ flex: 1, minWidth: 120 }} placeholder="AD-brukernavn"
                  value={adTest.username} onChange={e => setAdTest(t => ({ ...t, username: e.target.value }))} />
                <input type="password" className="input" style={{ flex: 1, minWidth: 120 }} placeholder="Passord"
                  value={adTest.password} onChange={e => setAdTest(t => ({ ...t, password: e.target.value }))} />
                <button type="button" className="btn btn-secondary btn-sm" onClick={handleTestAD} disabled={testingAd}>
                  {testingAd ? 'Tester...' : 'Test AD'}
                </button>
              </div>
              {adTestResult && (
                <div style={{
                  marginTop: 10, padding: '8px 12px', borderRadius: 7, fontSize: 12,
                  background: adTestResult.valid ? 'rgba(34,197,94,0.12)' : 'rgba(239,68,68,0.12)',
                  color: adTestResult.valid ? 'var(--accent-green)' : 'var(--accent-red)',
                }}>
                  {adTestResult.valid
                    ? `✅ OK! ${adTestResult.display_name} (${adTestResult.role}) via ${adTestResult.method}`
                    : `❌ Feilet: ${adTestResult.error}`}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Windows Update-metode */}
        <div className="card">
          <div className="card-title"><RefreshCw size={14} /> Windows Update-metode</div>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 14 }}>
            Velg hvilken metode som brukes til å sjekke og installere Windows-oppdateringer på klientene via WinRM.
            Innstillingen gjelder for Windows Update-siden i menyen.
          </p>

          <label style={radioStyle(wuMethod === 'COMApi')} onClick={() => setWuMethod('COMApi')}>
            <input type="radio" name="wuMethod" value="COMApi"
              checked={wuMethod === 'COMApi'} onChange={() => setWuMethod('COMApi')} style={{ marginTop: 2 }} />
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                <strong>Windows Update Agent COM API</strong>
                <span className="badge badge-green">Anbefalt</span>
              </div>
              <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: 0 }}>
                Bruker Windows' innebygde COM-grensesnitt (Microsoft.Update.Session) direkte på klienten via WinRM.
                Krever ingen ekstra programmer eller moduler – fungerer på alle Windows-maskiner med WinRM aktivert.
                Raskere oppsett og null avhengigheter, men gir noe mindre detaljert rapportering enn PSWindowsUpdate.
              </p>
            </div>
          </label>

          <label style={{ ...radioStyle(wuMethod === 'PSWindowsUpdate'), marginBottom: 14 }} onClick={() => setWuMethod('PSWindowsUpdate')}>
            <input type="radio" name="wuMethod" value="PSWindowsUpdate"
              checked={wuMethod === 'PSWindowsUpdate'} onChange={() => setWuMethod('PSWindowsUpdate')} style={{ marginTop: 2 }} />
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                <strong>PSWindowsUpdate (PowerShell-modul)</strong>
                <span className="badge badge-blue">Avansert</span>
              </div>
              <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: 0 }}>
                Bruker den populære tredjepartsmodulen PSWindowsUpdate fra PowerShell Gallery. Gir mer detaljert
                informasjon, fleksibel filtrering og bedre støtte for WSUS-miljøer. Modulen installeres automatisk
                på klientene første gang den brukes (krever internettilgang fra klientene til gallery.technet.microsoft.com).
                Første kjøring kan ta lenger tid pga. nedlasting.
              </p>
            </div>
          </label>

          <button className="btn btn-primary btn-sm" onClick={handleSaveWUMethod} style={{ alignSelf: 'flex-start' }}>
            <Save size={14} /> Lagre metodevalg
          </button>
        </div>

        {/* Audit-logg */}
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '14px 20px', borderBottom: '1px solid var(--border)' }}>
            <div className="card-title" style={{ marginBottom: 0 }}><FileText size={14} /> Audit-logg</div>
          </div>
          <div className="table-wrap" style={{ maxHeight: 320, overflowY: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Tidspunkt</th>
                  <th>Aktør</th>
                  <th>Handling</th>
                  <th>Mål</th>
                  <th>Detaljer</th>
                </tr>
              </thead>
              <tbody>
                {audit.length === 0 ? (
                  <tr><td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 24 }}>Ingen hendelser logget ennå</td></tr>
                ) : audit.map(a => (
                  <tr key={a.id}>
                    <td style={{ fontSize: 12, color: 'var(--text-muted)' }}>{a.created_at?.replace('T', ' ').slice(0, 19)}</td>
                    <td><span className="badge badge-blue">{a.actor}</span></td>
                    <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{a.action}</td>
                    <td style={{ fontSize: 12 }}>{a.target || '—'}</td>
                    <td style={{ fontSize: 12, color: 'var(--text-muted)' }}>{a.details || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  )
}
