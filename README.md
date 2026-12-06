# DomainAdmin 🛡️

Et modulbasert domenadministrasjonsverktøy for IT-admins. Henter informasjon fra AD-klienter via PowerShell og presenterer alt i en moderne webapp.

## Funksjoner

- **Dashboard** – Tilpassbart widget-basert dashboard med statistikk og oversikter
- **Programvareoversikt** – Se hva som er installert på alle maskiner i nettverket
- **Datamaskiner** – Oversikt over alle domene-PCer med online/offline-status
- **Utbredelsesanalyse** – Se hvilke maskiner som har en spesifikk app installert

## Forutsetninger

- Windows med domenetilgang for Active Directory- og klientfunksjoner
- Windows PowerShell 5.1 (`powershell.exe`), som følger med Windows
- RSAT-verktøyet Active Directory PowerShell-modul for AD-funksjoner
- En konto med nødvendige rettigheter i AD og på maskinene som skal administreres
- WinRM aktivert på maskinene som skal administreres
- Python 3.11+
- Node.js 20.19+ eller 22.12+

Appen oppretter en lokal SQLite-database automatisk. Ved oppstart prøver backend
også å starte en domeneskanning. Den krever at AD- og WinRM-forutsetningene over
er på plass; ellers kan appen starte, men domenedata og fjernadministrasjon vil
ikke fungere.

## Kom i gang

### 1. Installer frontend-avhengigheter (første gang)

Etter at prosjektet er klonet, åpne PowerShell i prosjektmappen og kjør:

```powershell
cd frontend
npm install
cd ..
```

Dette trengs én gang per klone. `start.bat` installerer Python-avhengighetene
for backend, men installerer ikke npm-pakkene.

### 2. Start alt

Kjør fra prosjektmappen:

```
start.bat
```

Dette starter:
- Backend API på `http://localhost:8000`
- Frontend på `http://localhost:5173`
- API-dokumentasjon på `http://localhost:8000/docs`
- Åpner nettleseren automatisk

Begge serverne må stå åpne mens appen brukes. Lukk de tilhørende terminalvinduene
for å stoppe dem.

### Manuell oppstart

**Backend:**
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python main.py
```

**Frontend** (i et eget PowerShell-vindu fra prosjektmappen):
```powershell
cd frontend
npm install
npm run dev
```

For senere oppstarter kan du hoppe over `npm install`. Backend oppretter
databasen i `backend\data\inventory.db` ved første oppstart.

> **Nettverkssikkerhet:** Utviklingsserverne lytter på nettverksgrensesnitt.
> Bruk dem bare på et betrodd nettverk, og ikke eksponer dem direkte mot
> internett. Appen kan utføre administrative handlinger på maskiner i domenet.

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

Kjør følgende som administrator på maskinene som skal administreres, eller
aktiver WinRM via gruppepolicy:

```powershell
Enable-PSRemoting -Force
```

På domenetilknyttede maskiner brukes normalt Kerberos for WinRM. Ikke sett
`TrustedHosts` bredt; det er vanligvis ikke nødvendig i et domene og endrer
hvilke verter maskinen stoler på. Følg organisasjonens sikkerhetsoppsett dersom
miljøet krever en særskilt WinRM-konfigurasjon.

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
