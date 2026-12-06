"""
Winget-router for DomainAdmin
Håndterer pakke-søk, deploy og oppdateringer via PowerShell/WinRM
"""

import asyncio
import json
import uuid
from datetime import datetime
from pathlib import Path
from typing import Optional

import aiosqlite
from fastapi import APIRouter, BackgroundTasks, HTTPException
from pydantic import BaseModel

SCRIPTS = Path(__file__).parent / "scripts"
DB_PATH = Path(__file__).parent / "data" / "inventory.db"

router = APIRouter(prefix="/api/winget", tags=["winget"])

# ---------------------------------------------------------------------------
# DB setup – kjøres fra main.py startup
# ---------------------------------------------------------------------------
WINGET_TABLES = """
CREATE TABLE IF NOT EXISTS winget_jobs (
    id           TEXT PRIMARY KEY,
    type         TEXT NOT NULL,
    package_id   TEXT,
    package_name TEXT,
    computers    TEXT,
    status       TEXT DEFAULT 'pending',
    created_at   TEXT,
    finished_at  TEXT,
    results      TEXT
);

CREATE TABLE IF NOT EXISTS winget_upgradable (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    computer_id  INTEGER REFERENCES computers(id) ON DELETE CASCADE,
    package_id   TEXT,
    package_name TEXT,
    current_ver  TEXT,
    available_ver TEXT,
    scanned_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_wu_computer ON winget_upgradable(computer_id);
"""

async def init_winget_db():
    async with aiosqlite.connect(DB_PATH) as db:
        for stmt in WINGET_TABLES.strip().split(";"):
            if stmt.strip():
                await db.execute(stmt)
        await db.commit()


# ---------------------------------------------------------------------------
# PowerShell runner (lokal kopi for isolasjon)
# ---------------------------------------------------------------------------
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
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        raise RuntimeError(f"JSON-feil fra {script}: {raw[:300]}")


# ---------------------------------------------------------------------------
# Pydantic-modeller
# ---------------------------------------------------------------------------
class DeployRequest(BaseModel):
    package_id:   str
    package_name: Optional[str] = None
    computers:    list[str]
    version:      Optional[str] = None
    silent:       bool = True
    all_users:    bool = True          # scope=machine


class UpgradeRequest(BaseModel):
    computers:  list[str]
    package_id: Optional[str] = None  # tom = oppgrader ALT
    upgrade_all: bool = False


class CheckUpdatesRequest(BaseModel):
    computers: list[str]


# ---------------------------------------------------------------------------
# Background jobs
# ---------------------------------------------------------------------------
async def _do_deploy(job_id: str, req: DeployRequest):
    """Kjører i bakgrunnen – installerer pakke på alle valgte maskiner."""
    args = ["-PackageId", req.package_id,
            "-ComputerNames"] + req.computers
    if req.version:
        args += ["-Version", req.version]
    if req.silent:
        args += ["-Silent"]
    if req.all_users:
        args += ["-AllUsers"]

    try:
        result = await _run_ps("Invoke-WingetInstall.ps1", args)
        if isinstance(result, dict):
            result = [result]
        status = "completed"
    except Exception as e:
        result = [{"Error": str(e)}]
        status = "failed"

    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("""
            UPDATE winget_jobs SET status=?, finished_at=?, results=? WHERE id=?
        """, (status, datetime.utcnow().isoformat(), json.dumps(result), job_id))
        await db.commit()


async def _do_upgrade(job_id: str, req: UpgradeRequest):
    """Kjører i bakgrunnen – oppdaterer pakker på maskiner."""
    args = ["-ComputerNames"] + req.computers
    if req.package_id:
        args += ["-PackageId", req.package_id]
    if req.upgrade_all:
        args += ["-All"]

    try:
        result = await _run_ps("Invoke-WingetUpgrade.ps1", args)
        if isinstance(result, dict):
            result = [result]
        status = "completed"
    except Exception as e:
        result = [{"Error": str(e)}]
        status = "failed"

    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("""
            UPDATE winget_jobs SET status=?, finished_at=?, results=? WHERE id=?
        """, (status, datetime.utcnow().isoformat(), json.dumps(result), job_id))
        await db.commit()


async def _do_check_updates(job_id: str, computers: list[str]):
    """Sjekker oppdateringstilgjengelighet og lagrer i DB."""
    args = ["-ComputerNames"] + computers
    try:
        result = await _run_ps("Get-WingetUpgradable.ps1", args)
        if isinstance(result, dict):
            result = [result]

        async with aiosqlite.connect(DB_PATH) as db:
            db.row_factory = aiosqlite.Row
            for entry in result:
                name = entry.get("ComputerName") or entry.get("PSComputerName")
                if not name:
                    continue
                async with db.execute("SELECT id FROM computers WHERE name=?", (name,)) as cur:
                    row = await cur.fetchone()
                if not row:
                    continue
                cid = row["id"]
                await db.execute("DELETE FROM winget_upgradable WHERE computer_id=?", (cid,))
                for pkg in (entry.get("Updates") or []):
                    await db.execute("""
                        INSERT INTO winget_upgradable
                            (computer_id, package_id, package_name, current_ver, available_ver, scanned_at)
                        VALUES (?,?,?,?,?,?)
                    """, (cid, pkg.get("id"), pkg.get("name"),
                          pkg.get("current"), pkg.get("available"),
                          datetime.utcnow().isoformat()))
            await db.execute("""
                UPDATE winget_jobs SET status='completed', finished_at=?, results=? WHERE id=?
            """, (datetime.utcnow().isoformat(), json.dumps(result), job_id))
            await db.commit()
    except Exception as e:
        async with aiosqlite.connect(DB_PATH) as db:
            await db.execute("""
                UPDATE winget_jobs SET status='failed', finished_at=?, results=? WHERE id=?
            """, (datetime.utcnow().isoformat(), json.dumps([{"Error": str(e)}]), job_id))
            await db.commit()


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

@router.get("/search")
async def winget_search(q: str, max: int = 40):
    """Søk i winget-katalogen (kjøres lokalt på serveren)."""
    if not q or len(q.strip()) < 2:
        raise HTTPException(400, "Søketekst må være minst 2 tegn")
    try:
        data = await _run_ps("Invoke-WingetSearch.ps1", ["-Query", q.strip(), "-MaxResults", str(max)])
        return data
    except Exception as e:
        raise HTTPException(500, f"Winget-søk feilet: {e}")


@router.post("/deploy")
async def deploy_package(req: DeployRequest, background_tasks: BackgroundTasks):
    """Installer en pakke på valgte maskiner."""
    if not req.computers:
        raise HTTPException(400, "Ingen maskiner valgt")

    job_id = str(uuid.uuid4())
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("""
            INSERT INTO winget_jobs (id, type, package_id, package_name, computers, status, created_at)
            VALUES (?,?,?,?,?,?,?)
        """, (job_id, "install", req.package_id, req.package_name,
              ",".join(req.computers), "running", datetime.utcnow().isoformat()))
        await db.commit()

    background_tasks.add_task(_do_deploy, job_id, req)
    return {"job_id": job_id, "message": f"Installerer {req.package_id} på {len(req.computers)} maskin(er)"}


@router.post("/upgrade")
async def upgrade_packages(req: UpgradeRequest, background_tasks: BackgroundTasks):
    """Oppdater pakke(r) på valgte maskiner."""
    if not req.computers:
        raise HTTPException(400, "Ingen maskiner valgt")

    job_id = str(uuid.uuid4())
    pkg_id = req.package_id or "__ALL__"
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("""
            INSERT INTO winget_jobs (id, type, package_id, computers, status, created_at)
            VALUES (?,?,?,?,?,?)
        """, (job_id, "upgrade", pkg_id, ",".join(req.computers),
              "running", datetime.utcnow().isoformat()))
        await db.commit()

    background_tasks.add_task(_do_upgrade, job_id, req)
    return {"job_id": job_id, "message": f"Oppdaterer på {len(req.computers)} maskin(er)"}


@router.post("/check-updates")
async def check_updates(req: CheckUpdatesRequest, background_tasks: BackgroundTasks):
    """Sjekk hvilke pakker som kan oppdateres på klienter."""
    if not req.computers:
        raise HTTPException(400, "Ingen maskiner valgt")

    job_id = str(uuid.uuid4())
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("""
            INSERT INTO winget_jobs (id, type, computers, status, created_at)
            VALUES (?,?,?,?,?)
        """, (job_id, "check_updates", ",".join(req.computers),
              "running", datetime.utcnow().isoformat()))
        await db.commit()

    background_tasks.add_task(_do_check_updates, job_id, req.computers)
    return {"job_id": job_id, "message": f"Sjekker oppdateringer på {len(req.computers)} maskin(er)"}


@router.get("/upgradable")
async def get_upgradable(computer: Optional[str] = None):
    """Hent listen over pakker som kan oppgraderes (fra siste sjekk)."""
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        if computer:
            async with db.execute("""
                SELECT wu.*, c.name AS computer_name
                FROM winget_upgradable wu
                JOIN computers c ON wu.computer_id = c.id
                WHERE c.name = ?
                ORDER BY wu.package_name
            """, (computer,)) as cur:
                rows = await cur.fetchall()
        else:
            async with db.execute("""
                SELECT wu.*, c.name AS computer_name
                FROM winget_upgradable wu
                JOIN computers c ON wu.computer_id = c.id
                ORDER BY c.name, wu.package_name
            """) as cur:
                rows = await cur.fetchall()
    return [dict(r) for r in rows]


@router.get("/upgradable/stats")
async def upgradable_stats():
    """Statistikk: hvor mange oppdateringer er tilgjengelig totalt."""
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute("SELECT COUNT(*) FROM winget_upgradable") as cur:
            total = (await cur.fetchone())[0]
        async with db.execute(
            "SELECT COUNT(DISTINCT computer_id) FROM winget_upgradable"
        ) as cur:
            computers_with_updates = (await cur.fetchone())[0]
        async with db.execute("""
            SELECT wu.package_name, COUNT(DISTINCT wu.computer_id) AS cnt
            FROM winget_upgradable wu
            GROUP BY wu.package_id
            ORDER BY cnt DESC LIMIT 10
        """) as cur:
            top = [dict(r) for r in await cur.fetchall()]
    return {
        "total_updates": total,
        "computers_with_updates": computers_with_updates,
        "top_pending": top,
    }


@router.get("/jobs")
async def list_jobs(limit: int = 30):
    """Hent liste over alle Winget-jobber."""
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute(
            "SELECT * FROM winget_jobs ORDER BY created_at DESC LIMIT ?", (limit,)
        ) as cur:
            rows = await cur.fetchall()
    jobs = []
    for r in rows:
        d = dict(r)
        if d.get("results"):
            try:
                d["results"] = json.loads(d["results"])
            except Exception:
                pass
        jobs.append(d)
    return jobs


@router.get("/jobs/{job_id}")
async def get_job(job_id: str):
    """Hent status og resultat for en spesifikk jobb."""
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute("SELECT * FROM winget_jobs WHERE id=?", (job_id,)) as cur:
            row = await cur.fetchone()
    if not row:
        raise HTTPException(404, "Jobb ikke funnet")
    d = dict(row)
    if d.get("results"):
        try:
            d["results"] = json.loads(d["results"])
        except Exception:
            pass
    return d
