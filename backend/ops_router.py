"""
Ops-router for DomainAdmin:
1. Planlagt skanning & automatisk oppdatering (scheduler)
2. Avinstallasjon & Svarteliste (Software Compliance)
3. Maskinhelse (CPU, RAM, Disk, Oppetid) + eksterne handlinger (Restart, GPUpdate)
4. Windows Update & Sikkerhetsstatus (Defender, Brannmur, BitLocker)
5. Audit-logg
"""

import asyncio
import json
from datetime import datetime
from pathlib import Path
from typing import Optional

import aiosqlite
from fastapi import APIRouter, BackgroundTasks, HTTPException
from pydantic import BaseModel

SCRIPTS = Path(__file__).parent / "scripts"
DB_PATH = Path(__file__).parent / "data" / "inventory.db"

router = APIRouter(prefix="/api/ops", tags=["ops"])

OPS_TABLES = """
CREATE TABLE IF NOT EXISTS computer_health (
    computer_id     INTEGER PRIMARY KEY REFERENCES computers(id) ON DELETE CASCADE,
    cpu_name        TEXT,
    cpu_cores       INTEGER,
    cpu_load        REAL,
    total_ram_gb    REAL,
    free_ram_gb     REAL,
    disks_json      TEXT,
    max_disk_pct    REAL DEFAULT 0,
    last_boot       TEXT,
    logged_in_users TEXT,
    manufacturer    TEXT,
    model           TEXT,
    scanned_at      TEXT
);

CREATE TABLE IF NOT EXISTS computer_security (
    computer_id      INTEGER PRIMARY KEY REFERENCES computers(id) ON DELETE CASCADE,
    defender_enabled INTEGER,
    defender_updated TEXT,
    firewall_enabled INTEGER,
    bitlocker_status TEXT,
    pending_updates  INTEGER DEFAULT 0,
    updates_json     TEXT,
    scanned_at       TEXT
);

CREATE TABLE IF NOT EXISTS software_blacklist (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    pattern     TEXT UNIQUE NOT NULL,
    reason      TEXT,
    severity    TEXT DEFAULT 'warning',
    created_at  TEXT
);

CREATE TABLE IF NOT EXISTS audit_log (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    actor      TEXT NOT NULL,
    action     TEXT NOT NULL,
    target     TEXT,
    details    TEXT,
    created_at TEXT
);
"""


async def init_ops_db():
    async with aiosqlite.connect(DB_PATH) as db:
        for stmt in OPS_TABLES.strip().split(";"):
            if stmt.strip():
                await db.execute(stmt)
        # Standard scheduler-konfigurasjon hvis ikke satt
        await db.execute("""
            INSERT OR IGNORE INTO settings (key, value) VALUES ('scheduler', ?)
        """, (json.dumps({
            "enabled": False,
            "scan_time": "02:00",
            "scan_software": True,
            "scan_health": True,
            "scan_security": True,
            "auto_upgrade_all": False,
            "last_run_date": None,
        }),))
        # Standard Windows Update-metode
        await db.execute(
            "INSERT OR IGNORE INTO settings (key, value) VALUES ('wu_method', '\"COMApi\"')"
        )
        await db.commit()


async def log_audit(actor: str, action: str, target: str = "", details: str = ""):
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("""
            INSERT INTO audit_log (actor, action, target, details, created_at)
            VALUES (?,?,?,?,?)
        """, (actor, action, target, details, datetime.utcnow().isoformat()))
        await db.commit()


async def _run_ps(script: str, args: list[str] = None) -> dict | list:
    cmd = [
        "powershell.exe", "-NoProfile", "-NonInteractive",
        "-ExecutionPolicy", "Bypass",
        "-File", str(SCRIPTS / script),
    ]
    if args:
        cmd += args
    import subprocess
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, stderr = await proc.communicate()
    except NotImplementedError:
        res = await asyncio.to_thread(subprocess.run, cmd, capture_output=True)
        stdout, stderr = res.stdout, res.stderr
    raw = stdout.decode("utf-8", errors="replace").strip()
    if not raw:
        err = stderr.decode("utf-8", errors="replace")
        raise RuntimeError(f"Ingen output fra {script}: {err[:300]}")
    return json.loads(raw)


# ---------------------------------------------------------------------------
# 1. Maskinhelse & eksterne handlinger
# ---------------------------------------------------------------------------

async def _scan_health_task(computers: list[str]):
    try:
        data = await _run_ps("Get-SystemInfo.ps1", ["-OutputJson", "-ComputerNames"] + computers)
        if isinstance(data, dict):
            data = [data]
        async with aiosqlite.connect(DB_PATH) as db:
            db.row_factory = aiosqlite.Row
            for entry in data:
                if entry.get("Status") != "OK":
                    continue
                name = entry.get("ComputerName")
                async with db.execute("SELECT id FROM computers WHERE name=?", (name,)) as cur:
                    row = await cur.fetchone()
                if not row:
                    continue
                disks = entry.get("Disks") or []
                if isinstance(disks, dict):
                    disks = [disks]
                max_pct = max([d.get("UsedPct", 0) or 0 for d in disks], default=0)
                users = entry.get("LoggedInUsers") or []
                if isinstance(users, str):
                    users = [users]
                await db.execute("""
                    INSERT INTO computer_health
                        (computer_id, cpu_name, cpu_cores, cpu_load, total_ram_gb, free_ram_gb,
                         disks_json, max_disk_pct, last_boot, logged_in_users, manufacturer, model, scanned_at)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
                    ON CONFLICT(computer_id) DO UPDATE SET
                        cpu_name=excluded.cpu_name, cpu_cores=excluded.cpu_cores,
                        cpu_load=excluded.cpu_load, total_ram_gb=excluded.total_ram_gb,
                        free_ram_gb=excluded.free_ram_gb, disks_json=excluded.disks_json,
                        max_disk_pct=excluded.max_disk_pct, last_boot=excluded.last_boot,
                        logged_in_users=excluded.logged_in_users, manufacturer=excluded.manufacturer,
                        model=excluded.model, scanned_at=excluded.scanned_at
                """, (
                    row["id"], entry.get("CPU"), entry.get("CPUCores"), entry.get("CPULoad"),
                    entry.get("TotalRAMGB"), entry.get("FreeRAMGB"), json.dumps(disks), max_pct,
                    entry.get("LastBoot"), ", ".join(users), entry.get("Manufacturer"),
                    entry.get("Model"), datetime.utcnow().isoformat()
                ))
            await db.commit()
    except Exception:
        pass


class ComputersBody(BaseModel):
    computers: list[str]


class RemoteActionBody(BaseModel):
    computers: list[str]
    action: str  # "restart" | "gpupdate"


@router.get("/health")
async def get_all_health():
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute("""
            SELECT h.*, c.name AS computer_name, c.online
            FROM computer_health h
            JOIN computers c ON h.computer_id = c.id
            ORDER BY h.max_disk_pct DESC, c.name
        """) as cur:
            rows = await cur.fetchall()
    out = []
    for r in rows:
        d = dict(r)
        try:
            d["disks"] = json.loads(d["disks_json"] or "[]")
        except Exception:
            d["disks"] = []
        out.append(d)
    return out


@router.get("/health/{computer_name}")
async def get_computer_health(computer_name: str):
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute("""
            SELECT h.* FROM computer_health h
            JOIN computers c ON h.computer_id = c.id
            WHERE c.name=?
        """, (computer_name,)) as cur:
            row = await cur.fetchone()
    if not row:
        return None
    d = dict(row)
    try:
        d["disks"] = json.loads(d["disks_json"] or "[]")
    except Exception:
        d["disks"] = []
    return d


@router.post("/health/scan")
async def scan_health(body: ComputersBody, background_tasks: BackgroundTasks):
    if not body.computers:
        raise HTTPException(400, "Ingen maskiner valgt")
    background_tasks.add_task(_scan_health_task, body.computers)
    await log_audit("admin", "health_scan", ",".join(body.computers))
    return {"message": f"Helseskanning startet for {len(body.computers)} maskin(er)"}


@router.post("/action")
async def run_remote_action(body: RemoteActionBody):
    if body.action not in ("restart", "gpupdate"):
        raise HTTPException(400, "Ugyldig handling")
    if not body.computers:
        raise HTTPException(400, "Ingen maskiner valgt")
    res = await _run_ps("Invoke-RemoteAction.ps1", ["-Action", body.action, "-ComputerNames"] + body.computers)
    await log_audit("admin", f"remote_{body.action}", ",".join(body.computers))
    return res if isinstance(res, list) else [res]


# ---------------------------------------------------------------------------
# 2. Sikkerhet & Windows Update
# ---------------------------------------------------------------------------

async def _scan_security_task(computers: list[str]):
    try:
        data = await _run_ps("Get-SecurityAndUpdates.ps1", ["-ComputerNames"] + computers)
        if isinstance(data, dict):
            data = [data]
        async with aiosqlite.connect(DB_PATH) as db:
            db.row_factory = aiosqlite.Row
            for entry in data:
                if entry.get("Status") != "OK":
                    continue
                name = entry.get("ComputerName")
                async with db.execute("SELECT id FROM computers WHERE name=?", (name,)) as cur:
                    row = await cur.fetchone()
                if not row:
                    continue
                updates = entry.get("PendingUpdates") or []
                if isinstance(updates, dict):
                    updates = [updates]
                await db.execute("""
                    INSERT INTO computer_security
                        (computer_id, defender_enabled, defender_updated, firewall_enabled,
                         bitlocker_status, pending_updates, updates_json, scanned_at)
                    VALUES (?,?,?,?,?,?,?,?)
                    ON CONFLICT(computer_id) DO UPDATE SET
                        defender_enabled=excluded.defender_enabled,
                        defender_updated=excluded.defender_updated,
                        firewall_enabled=excluded.firewall_enabled,
                        bitlocker_status=excluded.bitlocker_status,
                        pending_updates=excluded.pending_updates,
                        updates_json=excluded.updates_json,
                        scanned_at=excluded.scanned_at
                """, (
                    row["id"],
                    1 if entry.get("DefenderEnabled") else 0,
                    entry.get("DefenderUpdated"),
                    1 if entry.get("FirewallEnabled") else 0,
                    entry.get("BitLockerStatus"),
                    len(updates),
                    json.dumps(updates),
                    datetime.utcnow().isoformat()
                ))
            await db.commit()
    except Exception:
        pass


@router.get("/security")
async def get_all_security():
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute("""
            SELECT s.*, c.name AS computer_name, c.online
            FROM computer_security s
            JOIN computers c ON s.computer_id = c.id
            ORDER BY s.pending_updates DESC, c.name
        """) as cur:
            rows = await cur.fetchall()
    out = []
    for r in rows:
        d = dict(r)
        try:
            d["updates"] = json.loads(d["updates_json"] or "[]")
        except Exception:
            d["updates"] = []
        out.append(d)
    return out


@router.post("/security/scan")
async def scan_security(body: ComputersBody, background_tasks: BackgroundTasks):
    if not body.computers:
        raise HTTPException(400, "Ingen maskiner valgt")
    background_tasks.add_task(_scan_security_task, body.computers)
    await log_audit("admin", "security_scan", ",".join(body.computers))
    return {"message": f"Sikkerhets- og Windows Update-skann startet for {len(body.computers)} maskin(er)"}


# ---------------------------------------------------------------------------
# 3. Avinstallasjon & Svarteliste (Software Compliance)
# ---------------------------------------------------------------------------

class UninstallBody(BaseModel):
    computers: list[str]
    package_name: str = ""
    package_id: str = ""


class BlacklistCreate(BaseModel):
    pattern: str
    reason: Optional[str] = None
    severity: str = "warning"


@router.post("/software/uninstall")
async def uninstall_software(body: UninstallBody):
    if not body.computers:
        raise HTTPException(400, "Ingen maskiner valgt")
    if not body.package_name and not body.package_id:
        raise HTTPException(400, "Oppgi programnavn eller pakke-ID")
    args = ["-ComputerNames"] + body.computers
    if body.package_name:
        args += ["-PackageName", body.package_name]
    if body.package_id:
        args += ["-PackageId", body.package_id]
    res = await _run_ps("Invoke-SoftwareUninstall.ps1", args)
    await log_audit("admin", "software_uninstall", ",".join(body.computers), body.package_name or body.package_id)
    return res if isinstance(res, list) else [res]


@router.get("/blacklist")
async def list_blacklist():
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute("SELECT * FROM software_blacklist ORDER BY pattern") as cur:
            rows = await cur.fetchall()
    return [dict(r) for r in rows]


@router.post("/blacklist")
async def add_blacklist(body: BlacklistCreate):
    async with aiosqlite.connect(DB_PATH) as db:
        try:
            await db.execute("""
                INSERT INTO software_blacklist (pattern, reason, severity, created_at)
                VALUES (?,?,?,?)
            """, (body.pattern.strip(), body.reason, body.severity, datetime.utcnow().isoformat()))
            await db.commit()
        except aiosqlite.IntegrityError:
            raise HTTPException(400, "Regel finnes allerede")
    await log_audit("admin", "blacklist_add", body.pattern, body.reason or "")
    return {"message": "Lagt til i svarteliste"}


@router.delete("/blacklist/{item_id}")
async def delete_blacklist(item_id: int):
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("DELETE FROM software_blacklist WHERE id=?", (item_id,))
        await db.commit()
    return {"message": "Slettet"}


@router.get("/compliance/violations")
async def compliance_violations():
    """Finner alle installasjoner på nettverket som matcher svartelisten."""
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute("SELECT * FROM software_blacklist") as cur:
            rules = [dict(r) for r in await cur.fetchall()]
        if not rules:
            return []
        violations = []
        for rule in rules:
            async with db.execute("""
                SELECT s.name AS software_name, s.version, c.name AS computer_name, c.online
                FROM software s
                JOIN computers c ON s.computer_id = c.id
                WHERE s.name LIKE ?
                ORDER BY c.name, s.name
            """, (f"%{rule['pattern']}%",)) as cur:
                matches = await cur.fetchall()
            for m in matches:
                violations.append({
                    "rule_id": rule["id"],
                    "pattern": rule["pattern"],
                    "reason": rule["reason"],
                    "severity": rule["severity"],
                    "software_name": m["software_name"],
                    "version": m["version"],
                    "computer_name": m["computer_name"],
                    "online": m["online"],
                })
    return violations


# ---------------------------------------------------------------------------
# 3b. Windows Update – sjekk og installer
# ---------------------------------------------------------------------------

class WUCheckRequest(BaseModel):
    computers: list[str]


class WUInstallRequest(BaseModel):
    computers: list[str]
    kb_filter: str = ""  # tom = alle oppdateringer


async def _get_wu_method() -> str:
    async with aiosqlite.connect(DB_PATH) as db:
        async with db.execute("SELECT value FROM settings WHERE key='wu_method'") as cur:
            row = await cur.fetchone()
    if row:
        try:
            return json.loads(row[0])
        except Exception:
            return "COMApi"
    return "COMApi"


@router.get("/wu-method")
async def get_wu_method():
    method = await _get_wu_method()
    return {"method": method}


@router.put("/wu-method")
async def set_wu_method(body: dict):
    method = body.get("method", "COMApi")
    if method not in ("COMApi", "PSWindowsUpdate"):
        raise HTTPException(400, "Ugyldig metode – velg COMApi eller PSWindowsUpdate")
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES ('wu_method', ?)",
            (json.dumps(method),),
        )
        await db.commit()
    await log_audit("admin", "wu_method_changed", method)
    return {"method": method}


@router.post("/wu-check")
async def wu_check(body: WUCheckRequest):
    """Sjekker ventende Windows-oppdateringer på valgte maskiner (synkront)."""
    if not body.computers:
        raise HTTPException(400, "Ingen maskiner valgt")
    method = await _get_wu_method()
    args = ["-ComputerNames"] + body.computers + ["-Method", method]
    try:
        data = await _run_ps("Get-WindowsUpdates.ps1", args)
    except RuntimeError as e:
        raise HTTPException(500, str(e))
    if isinstance(data, dict):
        data = [data]

    # Lagre resultater i computer_security-tabellen
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        for entry in data:
            name = entry.get("ComputerName")
            async with db.execute("SELECT id FROM computers WHERE name=?", (name,)) as cur:
                row = await cur.fetchone()
            if not row:
                continue
            updates = entry.get("Updates") or []
            if isinstance(updates, dict):
                updates = [updates]
            await db.execute("""
                INSERT INTO computer_security
                    (computer_id, defender_enabled, defender_updated, firewall_enabled,
                     bitlocker_status, pending_updates, updates_json, scanned_at)
                VALUES (?,
                    COALESCE((SELECT defender_enabled FROM computer_security WHERE computer_id=?), 0),
                    COALESCE((SELECT defender_updated FROM computer_security WHERE computer_id=?), ''),
                    COALESCE((SELECT firewall_enabled FROM computer_security WHERE computer_id=?), 0),
                    COALESCE((SELECT bitlocker_status FROM computer_security WHERE computer_id=?), ''),
                    ?,?,?)
                ON CONFLICT(computer_id) DO UPDATE SET
                    pending_updates=excluded.pending_updates,
                    updates_json=excluded.updates_json,
                    scanned_at=excluded.scanned_at
            """, (
                row["id"], row["id"], row["id"], row["id"], row["id"],
                len(updates), json.dumps(updates), datetime.utcnow().isoformat()
            ))
        await db.commit()

    await log_audit("admin", "wu_check", ",".join(body.computers), f"method={method}")
    return data


async def _wu_install_task(computers: list[str], kb_filter: str, method: str):
    args = ["-ComputerNames"] + computers + ["-Method", method]
    if kb_filter:
        args += ["-KBFilter", kb_filter]
    try:
        data = await _run_ps("Invoke-WindowsUpdate.ps1", args)
        if isinstance(data, dict):
            data = [data]
        # Oppdater ventende oppdateringer etter installasjon
        async with aiosqlite.connect(DB_PATH) as db:
            db.row_factory = aiosqlite.Row
            for entry in data:
                if entry.get("Status") != "OK":
                    continue
                name = entry.get("ComputerName")
                async with db.execute("SELECT id FROM computers WHERE name=?", (name,)) as cur:
                    row = await cur.fetchone()
                if not row:
                    continue
                await db.execute("""
                    UPDATE computer_security SET pending_updates=0, updates_json='[]', scanned_at=?
                    WHERE computer_id=?
                """, (datetime.utcnow().isoformat(), row["id"]))
            await db.commit()
    except Exception:
        pass


@router.post("/wu-install")
async def wu_install(body: WUInstallRequest, background_tasks: BackgroundTasks):
    """Installerer Windows-oppdateringer på valgte maskiner (bakgrunnsjobb)."""
    if not body.computers:
        raise HTTPException(400, "Ingen maskiner valgt")
    method = await _get_wu_method()
    background_tasks.add_task(_wu_install_task, body.computers, body.kb_filter, method)
    await log_audit("admin", "wu_install", ",".join(body.computers), f"method={method}, kb={body.kb_filter or 'alle'}")
    return {
        "message": f"Windows Update startet for {len(body.computers)} maskin(er) via {method}. Dette kan ta flere minutter.",
        "computers": body.computers,
        "method": method,
    }


@router.get("/wu-status")
async def wu_status():
    """Returnerer antall ventende oppdateringer og oppdateringsdetaljer per maskin."""
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute("""
            SELECT s.pending_updates, s.updates_json, s.scanned_at,
                   c.name AS computer_name, c.online
            FROM computer_security s
            JOIN computers c ON s.computer_id = c.id
            ORDER BY s.pending_updates DESC, c.name
        """) as cur:
            rows = await cur.fetchall()
    out = []
    for r in rows:
        d = dict(r)
        try:
            d["updates"] = json.loads(d["updates_json"] or "[]")
        except Exception:
            d["updates"] = []
        out.append(d)
    return out


# ---------------------------------------------------------------------------
# 4. Planlegger (Scheduler) & Audit-logg
# ---------------------------------------------------------------------------

class ScheduleConfig(BaseModel):
    enabled: bool = False
    scan_time: str = "02:00"
    scan_software: bool = True
    scan_health: bool = True
    scan_security: bool = True
    auto_upgrade_all: bool = False


@router.get("/schedule")
async def get_schedule():
    async with aiosqlite.connect(DB_PATH) as db:
        async with db.execute("SELECT value FROM settings WHERE key='scheduler'") as cur:
            row = await cur.fetchone()
    if not row:
        return ScheduleConfig().model_dump()
    return json.loads(row[0])


@router.put("/schedule")
async def update_schedule(body: ScheduleConfig):
    current = await get_schedule()
    updated = {**current, **body.model_dump()}
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES ('scheduler', ?)",
            (json.dumps(updated),),
        )
        await db.commit()
    await log_audit("admin", "schedule_update", body.scan_time, f"enabled={body.enabled}")
    return updated


@router.get("/audit")
async def get_audit_log(limit: int = 50):
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute(
            "SELECT * FROM audit_log ORDER BY created_at DESC LIMIT ?", (limit,)
        ) as cur:
            rows = await cur.fetchall()
    return [dict(r) for r in rows]


# ---------------------------------------------------------------------------
# Bakgrunns-scheduler loop
# ---------------------------------------------------------------------------

async def scheduler_loop():
    """Kjører i bakgrunnen og utfører planlagt skann/auto-patch på angitt klokkeslett."""
    from main import _scan_computers, _scan_software
    from winget_router import UpgradeRequest, _do_upgrade
    import uuid

    while True:
        await asyncio.sleep(45)
        try:
            cfg = await get_schedule()
            if not cfg.get("enabled"):
                continue
            now = datetime.now()
            today_str = now.strftime("%Y-%m-%d")
            hhmm = now.strftime("%H:%M")
            if hhmm != cfg.get("scan_time") or cfg.get("last_run_date") == today_str:
                continue

            # Marker som kjørt i dag
            cfg["last_run_date"] = today_str
            async with aiosqlite.connect(DB_PATH) as db:
                await db.execute(
                    "INSERT OR REPLACE INTO settings (key, value) VALUES ('scheduler', ?)",
                    (json.dumps(cfg),),
                )
                async with db.execute("SELECT name FROM computers WHERE enabled=1") as cur:
                    computers = [r[0] for r in await cur.fetchall()]
                await db.commit()

            await log_audit("scheduler", "scheduled_run_start", f"{len(computers)} maskiner")
            try:
                await _scan_computers()
            except Exception:
                pass

            if computers:
                if cfg.get("scan_software"):
                    await _scan_software(computers)
                if cfg.get("scan_health"):
                    await _scan_health_task(computers)
                if cfg.get("scan_security"):
                    await _scan_security_task(computers)
                if cfg.get("auto_upgrade_all"):
                    job_id = str(uuid.uuid4())
                    async with aiosqlite.connect(DB_PATH) as db:
                        await db.execute("""
                            INSERT INTO winget_jobs (id, type, package_id, computers, status, created_at)
                            VALUES (?,?,?,?,?,?)
                        """, (job_id, "upgrade", "__ALL__", ",".join(computers), "running", datetime.utcnow().isoformat()))
                        await db.commit()
                    await _do_upgrade(job_id, UpgradeRequest(computers=computers, upgrade_all=True))

            await log_audit("scheduler", "scheduled_run_done", f"{len(computers)} maskiner")
        except Exception:
            await asyncio.sleep(15)
