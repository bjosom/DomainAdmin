# DomainAdmin 🛡️

Et modulbasert domenadministrasjonsverktøy for IT-admins. Henter informasjon fra AD-klienter via PowerShell og presenterer alt i en moderne webapp.

## Funksjoner

- **Dashboard** – Tilpassbart widget-basert dashboard med statistikk og oversikter
- **Programvareoversikt** – Se hva som er installert på alle maskiner i nettverket
- **Datamaskiner** – Oversikt over alle domene-PCer med online/offline-status
- **Utbredelsesanalyse** – Se hvilke maskiner som har en spesifikk app installert

## Forutsetninger

- Windows med domenemedlemskap (for AD-synkronisering)
- WinRM aktivert på klientene (`Enable-PSRemoting -Force`)
- Python 3.11+
- Node.js 18+

## Kom i gang

### 1. Start alt med én kommando
```
start.bat
```

Dette starter:
- Backend API på `http://localhost:8000`
- Frontend på `http://localhost:5173`
- Åpner nettleseren automatisk

### 2. Manuell oppstart

**Backend:**
```powershell
cd backend
pip install -r requirements.txt
python main.py
```

**Frontend:**
```powershell
cd frontend
npm install
npm run dev
```

## PowerShell-scripts

| Script | Beskrivelse |
|--------|-------------|
| `Get-SoftwareInventory.ps1` | Henter installert programvare fra klienter |
| `Get-DomainComputers.ps1` | Henter alle Windows-maskiner fra AD |
| `Get-SystemInfo.ps1` | Henter CPU, RAM, disk og OS-info |

### Bruk direkte
```powershell
# Hent programvare fra en maskin
.\backend\scripts\Get-SoftwareInventory.ps1 -ComputerNames "PC01" -OutputJson

# Alle domene-datamaskiner
.\backend\scripts\Get-DomainComputers.ps1 -OutputJson -OnlineOnly

# Skann én maskin lokalt
.\backend\scripts\Get-SoftwareInventory.ps1 -ComputerNames $env:COMPUTERNAME -OutputJson
```

## API-endepunkter

| Metode | URL | Beskrivelse |
|--------|-----|-------------|
| GET | `/api/computers` | Liste over maskiner |
| POST | `/api/computers/scan` | Synkroniser fra AD |
| GET | `/api/software` | Programvare (søk, filtrering, paginering) |
| GET | `/api/software/stats` | Statistikk |
| POST | `/api/software/scan` | Start programvareskanning |
| GET | `/api/software/spread/{name}` | Utbredelse av en app |
| GET | `/api/scans` | Skannelogg |

Interaktiv API-dokumentasjon: `http://localhost:8000/docs`

## Lisens

Prosjektet er lisensiert under MIT-lisensen. Se [LICENSE](LICENSE).

## Krav for WinRM på klienter

```powershell
# Kjør som admin på klientene (eller via GPO):
Enable-PSRemoting -Force
Set-Item WSMan:\localhost\Client\TrustedHosts -Value "DIN-ADMIN-PC" -Force
```

## Prosjektstruktur

```
DomainAdmin/
├── backend/
│   ├── main.py              # FastAPI backend
│   ├── requirements.txt
│   ├── data/                # SQLite-database
│   └── scripts/
│       ├── Get-SoftwareInventory.ps1
│       ├── Get-DomainComputers.ps1
│       └── Get-SystemInfo.ps1
├── frontend/
│   └── src/
│       ├── App.jsx           # Routing og layout
│       ├── Dashboard.jsx     # Widget-dashboard
│       ├── Widgets.jsx       # Dashboard-widgets
│       ├── Computers.jsx     # Datamaskin-oversikt
│       ├── Software.jsx      # Programvareoversikt
│       └── api.js            # API-klient
├── start.bat                 # Starter alt
└── README.md
```
