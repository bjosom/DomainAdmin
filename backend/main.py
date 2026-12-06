"""
DomainAdmin Backend – FastAPI
Henter data fra PowerShell-scripts og cacher i SQLite
"""

import asyncio
import json
import subprocess
import sys
from datetime import datetime, timedelta
from pathlib import Path
from typing import Optional

import aiosqlite
from fastapi import FastAPI, HTTPException, BackgroundTasks, Query, Depends
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from winget_router import router as winget_router, init_winget_db
from portal_router import router as portal_router, init_portal_db, require_admin
from ops_router import router as ops_router, init_ops_db, scheduler_loop
from ad_users_router import router as ad_users_router, init_ad_users_db, ad_lifecycle_loop

BASE_DIR   = Path(__file__).parent
SCRIPTS    = BASE_DIR / "scripts"
DATA_DIR   = BASE_DIR / "data"
DB_PATH    = DATA_DIR / "inventory.db"

DATA_DIR.mkdir(exist_ok=True)

app = FastAPI(title="DomainAdmin API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------------------------------------------------------------------------
# Database setup
# ---------------------------------------------------------------------------

CREATE_SQL = """
CREATE TABLE IF NOT EXISTS computers (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT UNIQUE NOT NULL,
    dns_hostname TEXT,
    ip          TEXT,
    os          TEXT,
    os_version  TEXT,
    last_logon  TEXT,
    enabled     INTEGER,
    online      INTEGER DEFAULT 0,
    description TEXT,
    category    TEXT DEFAULT 'client',
    updated_at  TEXT
);

CREATE TABLE IF NOT EXISTS software (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    computer_id      INTEGER REFERENCES computers(id) ON DELETE CASCADE,
    name             TEXT NOT NULL,
    version          TEXT,
    publisher        TEXT,
    install_date     TEXT,
    install_location TEXT,
    size_mb          REAL,
    architecture     TEXT,
    scanned_at       TEXT
);
CREATE INDEX IF NOT EXISTS idx_software_computer ON software(computer_id);
CREATE INDEX IF NOT EXISTS idx_software_name ON software(name);

CREATE TABLE IF NOT EXISTS scan_history (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    scan_type    TEXT,
    target       TEXT,
    status       TEXT,
    items_found  INTEGER,
    started_at   TEXT,
    finished_at  TEXT,
    error        TEXT
);

CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT
);
"""


async def get_db():
    return await aiosqlite.connect(DB_PATH)


async def init_db():
    async with aiosqlite.connect(DB_PATH) as db:
        for stmt in CREATE_SQL.strip().split(";"):
            if stmt.strip():
                await db.execute(stmt)
        try:
            await db.execute("ALTER TABLE computers ADD COLUMN category TEXT DEFAULT 'client'")
        except Exception:
            pass
        await db.execute("""
            UPDATE computers
            SET category = CASE WHEN LOWER(COALESCE(os, '')) LIKE '%server%' THEN 'server' ELSE 'client' END
            WHERE category IS NULL OR category = ''
        """)
        await db.commit()


async def _safe_startup_scan():
    """Kjør automatisk domeneskanning i bakgrunnen ved oppstart uten å krasje serveren."""
    try:
        await _scan_computers()
    except Exception:
        pass


@app.on_event("startup")
async def startup():
    await init_db()
    await init_winget_db()
    await init_portal_db()
    await init_ops_db()
    await init_ad_users_db()
    asyncio.create_task(_safe_startup_scan())
    asyncio.create_task(scheduler_loop())
    asyncio.create_task(ad_lifecycle_loop())


app.include_router(winget_router, dependencies=[Depends(require_admin)])
app.include_router(portal_router)
app.include_router(ops_router, dependencies=[Depends(require_admin)])
app.include_router(ad_users_router, dependencies=[Depends(require_admin)])


# ---------------------------------------------------------------------------
# PowerShell runner
# ---------------------------------------------------------------------------

async def run_ps(script: str, args: list[str] = None) -> dict:
    """Run a PowerShell script and return parsed JSON output."""
    cmd = [
        "powershell.exe", "-NoProfile", "-NonInteractive",
        "-ExecutionPolicy", "Bypass",
        "-File", str(SCRIPTS / script),
        "-OutputJson",
    ]
    if args:
        cmd += args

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
        raise RuntimeError(f"No output from {script}: {err}")

    try:
        return json.loads(raw)
    except json.JSONDecodeError as e:
        raise RuntimeError(f"JSON parse error from {script}: {e}\nOutput: {raw[:500]}")


# ---------------------------------------------------------------------------
# Background tasks
# ---------------------------------------------------------------------------

async def _scan_computers():
    """Synkroniser datamaskin-liste fra AD/nettverk."""
    start = datetime.utcnow().isoformat()
    try:
        data = await run_ps("Get-DomainComputers.ps1")
        if isinstance(data, dict):
            data = [data]
        if len(data) == 1 and isinstance(data[0], dict) and "error" in data[0]:
            raise RuntimeError(data[0]["error"])

        async with aiosqlite.connect(DB_PATH) as db:
            for c in data:
                if "error" in c:
                    continue
                auto_cat = "server" if "server" in (c.get("os") or "").lower() else "client"
                await db.execute("""
                    INSERT INTO computers (name, dns_hostname, ip, os, os_version, last_logon,
                                          enabled, online, description, category, updated_at)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?)
                    ON CONFLICT(name) DO UPDATE SET
                        dns_hostname=excluded.dns_hostname, ip=excluded.ip,
                        os=excluded.os, os_version=excluded.os_version,
                        last_logon=excluded.last_logon, enabled=excluded.enabled,
                        online=excluded.online, description=excluded.description,
                        category=COALESCE(NULLIF(computers.category, ''), excluded.category),
                        updated_at=excluded.updated_at
                """, (
                    c.get("name"), c.get("dns_hostname"), c.get("ip"),
                    c.get("os"), c.get("os_version"), c.get("last_logon"),
                    1 if c.get("enabled") else 0,
                    1 if c.get("online") else 0,
                    c.get("description"), auto_cat, datetime.utcnow().isoformat()
                ))
            await db.execute("""
                INSERT INTO scan_history (scan_type, target, status, items_found, started_at, finished_at)
                VALUES ('computers', 'domain', 'ok', ?, ?, ?)
            """, (len(data), start, datetime.utcnow().isoformat()))
            await db.commit()
    except Exception as e:
        async with aiosqlite.connect(DB_PATH) as db:
            await db.execute("""
                INSERT INTO scan_history (scan_type, target, status, started_at, finished_at, error)
                VALUES ('computers', 'domain', 'error', ?, ?, ?)
            """, (start, datetime.utcnow().isoformat(), str(e)))
            await db.commit()
        raise


async def _scan_software(computer_names: list[str]):
    """Skanner programvare på gitte klienter."""
    start = datetime.utcnow().isoformat()
    total = 0
    errors = []

    for name in computer_names:
        try:
            data = await run_ps("Get-SoftwareInventory.ps1", ["-ComputerNames", name])
            if isinstance(data, dict):
                data = [data]

            async with aiosqlite.connect(DB_PATH) as db:
                db.row_factory = aiosqlite.Row

                # Get or create computer
                async with db.execute("SELECT id FROM computers WHERE name=?", (name,)) as cur:
                    row = await cur.fetchone()

                if not row:
                    await db.execute(
                        "INSERT INTO computers (name, updated_at) VALUES (?,?)",
                        (name, datetime.utcnow().isoformat())
                    )
                    async with db.execute("SELECT last_insert_rowid()") as cur:
                        computer_id = (await cur.fetchone())[0]
                else:
                    computer_id = row["id"]

                for entry in data:
                    if entry.get("Status") != "OK":
                        errors.append(f"{name}: {entry.get('Error')}")
                        continue

                    # Clear old entries for this computer
                    await db.execute("DELETE FROM software WHERE computer_id=?", (computer_id,))

                    scanned = datetime.utcnow().isoformat()
                    sw_list = entry.get("Software", [])
                    for sw in sw_list:
                        await db.execute("""
                            INSERT INTO software (computer_id, name, version, publisher,
                                install_date, install_location, size_mb, architecture, scanned_at)
                            VALUES (?,?,?,?,?,?,?,?,?)
                        """, (
                            computer_id,
                            sw.get("name"), sw.get("version"), sw.get("publisher"),
                            sw.get("install_date"), sw.get("install_location"),
                            sw.get("size_mb"), sw.get("architecture"), scanned
                        ))
                    total += len(sw_list)

                    # Update computer OS info & mark online
                    await db.execute("""
                        UPDATE computers SET os=?, online=1, updated_at=? WHERE id=?
                    """, (entry.get("OS"), datetime.utcnow().isoformat(), computer_id))

                await db.commit()

        except Exception as e:
            errors.append(f"{name}: {e}")

    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("""
            INSERT INTO scan_history (scan_type, target, status, items_found, started_at, finished_at, error)
            VALUES ('software', ?, ?, ?, ?, ?, ?)
        """, (
            ",".join(computer_names),
            "error" if errors else "ok",
            total, start,
            datetime.utcnow().isoformat(),
            "; ".join(errors) if errors else None
        ))
        await db.commit()
    return {"total": total, "errors": errors}


# ---------------------------------------------------------------------------
# API – Computers
# ---------------------------------------------------------------------------

@app.get("/api/computers")
async def list_computers(online_only: bool = False, category: Optional[str] = None):
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        clauses = []
        params = []
        if online_only:
            clauses.append("online=1")
        if category in ("server", "client"):
            clauses.append("COALESCE(category, 'client')=?")
            params.append(category)
        q = "SELECT * FROM computers"
        if clauses:
            q += " WHERE " + " AND ".join(clauses)
        q += " ORDER BY name"
        async with db.execute(q, params) as cur:
            rows = await cur.fetchall()
    return [dict(r) for r in rows]


@app.post("/api/computers/scan")
async def scan_computers(background_tasks: BackgroundTasks):
    background_tasks.add_task(_scan_computers)
    return {"message": "Skanning av domene-datamaskiner startet"}


def _ping_one_sync(targets: list[str]) -> bool:
    for t in targets:
        if not t:
            continue
        try:
            r = subprocess.run(
                ["ping", "-n", "1", "-w", "800", t],
                capture_output=True,
                timeout=3,
            )
            if r.returncode == 0:
                return True
        except Exception:
            pass
    return False


@app.post("/api/computers/ping")
async def ping_computers():
    """Pinger alle registrerte maskiner parallelt og oppdaterer online-status."""
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute("SELECT id, name, dns_hostname, ip FROM computers") as cur:
            rows = [dict(r) for r in await cur.fetchall()]

    if not rows:
        return {"online": 0, "total": 0}

    results = await asyncio.gather(*(
        asyncio.to_thread(_ping_one_sync, [r["dns_hostname"], r["name"], r["ip"]])
        for r in rows
    ))

    now = datetime.utcnow().isoformat()
    online_count = 0
    async with aiosqlite.connect(DB_PATH) as db:
        for r, is_up in zip(rows, results):
            if is_up:
                online_count += 1
            await db.execute(
                "UPDATE computers SET online=?, updated_at=? WHERE id=?",
                (1 if is_up else 0, now, r["id"]),
            )
        await db.commit()

    return {"online": online_count, "total": len(rows)}


@app.get("/api/computers/{name}")
async def get_computer(name: str):
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute("SELECT * FROM computers WHERE name=?", (name,)) as cur:
            row = await cur.fetchone()
    if not row:
        raise HTTPException(404, "Datamaskin ikke funnet")
    return dict(row)


# ---------------------------------------------------------------------------
# API – Software
# ---------------------------------------------------------------------------

@app.get("/api/software")
async def list_software(
    search: Optional[str] = None,
    publisher: Optional[str] = None,
    computer: Optional[str] = None,
    grouped: bool = False,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=500),
):
    offset = (page - 1) * page_size
    where_clauses = []
    params = []

    if search:
        where_clauses.append("s.name LIKE ?")
        params.append(f"%{search}%")
    if publisher:
        where_clauses.append("s.publisher LIKE ?")
        params.append(f"%{publisher}%")
    if computer:
        where_clauses.append("c.name LIKE ?")
        params.append(f"%{computer}%")

    where_sql = ("WHERE " + " AND ".join(where_clauses)) if where_clauses else ""

    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row

        if grouped:
            count_q = f"SELECT COUNT(DISTINCT s.name) FROM software s JOIN computers c ON s.computer_id=c.id {where_sql}"
            async with db.execute(count_q, params) as cur:
                total = (await cur.fetchone())[0]

            data_q = f"""
                SELECT
                    s.name AS name,
                    MAX(s.version) AS version,
                    COUNT(DISTINCT s.version) AS version_count,
                    MAX(s.publisher) AS publisher,
                    COUNT(DISTINCT c.id) AS computer_count,
                    MAX(s.size_mb) AS size_mb,
                    MAX(s.architecture) AS architecture
                FROM software s
                JOIN computers c ON s.computer_id = c.id
                {where_sql}
                GROUP BY s.name
                ORDER BY computer_count DESC, s.name
                LIMIT ? OFFSET ?
            """
        else:
            count_q = f"SELECT COUNT(*) FROM software s JOIN computers c ON s.computer_id=c.id {where_sql}"
            async with db.execute(count_q, params) as cur:
                total = (await cur.fetchone())[0]

            data_q = f"""
                SELECT s.*, c.name AS computer_name
                FROM software s
                JOIN computers c ON s.computer_id = c.id
                {where_sql}
                ORDER BY s.name, c.name
                LIMIT ? OFFSET ?
            """

        async with db.execute(data_q, params + [page_size, offset]) as cur:
            rows = await cur.fetchall()

    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "grouped": grouped,
        "items": [dict(r) for r in rows],
    }


@app.get("/api/software/stats")
async def software_stats():
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row

        async with db.execute("SELECT COUNT(DISTINCT name) FROM software") as cur:
            unique_apps = (await cur.fetchone())[0]

        async with db.execute("SELECT COUNT(*) FROM software") as cur:
            total_installs = (await cur.fetchone())[0]

        async with db.execute(
            "SELECT name, COUNT(*) AS cnt FROM software GROUP BY name ORDER BY cnt DESC LIMIT 10"
        ) as cur:
            top_apps = [dict(r) for r in await cur.fetchall()]

        async with db.execute(
            "SELECT publisher, COUNT(*) AS cnt FROM software WHERE publisher IS NOT NULL AND publisher != '' GROUP BY publisher ORDER BY cnt DESC LIMIT 10"
        ) as cur:
            top_publishers = [dict(r) for r in await cur.fetchall()]

        async with db.execute("SELECT COUNT(*) FROM computers") as cur:
            total_computers = (await cur.fetchone())[0]

        async with db.execute("SELECT COUNT(*) FROM computers WHERE online=1") as cur:
            online_computers = (await cur.fetchone())[0]

    return {
        "unique_apps": unique_apps,
        "total_installs": total_installs,
        "total_computers": total_computers,
        "online_computers": online_computers,
        "top_apps": top_apps,
        "top_publishers": top_publishers,
    }


@app.post("/api/software/scan")
async def scan_software(
    background_tasks: BackgroundTasks,
    computers: Optional[list[str]] = None,
    all_domain: bool = False,
    wait: bool = False,
):
    if all_domain:
        # Hent liste fra DB
        async with aiosqlite.connect(DB_PATH) as db:
            async with db.execute("SELECT name FROM computers WHERE enabled=1") as cur:
                computers = [r[0] for r in await cur.fetchall()]

    if not computers:
        raise HTTPException(400, "Ingen datamaskiner spesifisert")

    if wait:
        res = await _scan_software(computers)
        return {
            "message": f"Programvareskanning fullført ({res['total']} programmer funnet)",
            "computers": computers,
            "total": res["total"],
            "errors": res["errors"],
        }

    background_tasks.add_task(_scan_software, computers)
    return {"message": f"Programvareskanning startet for {len(computers)} maskiner", "computers": computers}


@app.get("/api/software/by-computer/{computer_name}")
async def software_by_computer(computer_name: str):
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute("""
            SELECT s.* FROM software s
            JOIN computers c ON s.computer_id = c.id
            WHERE c.name = ?
            ORDER BY s.name
        """, (computer_name,)) as cur:
            rows = await cur.fetchall()
    return [dict(r) for r in rows]


@app.get("/api/software/spread/{software_name}")
async def software_spread(software_name: str):
    """Hvilke maskiner har en gitt programvare installert?"""
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute("""
            SELECT c.name AS computer, c.online, s.version, s.install_date, s.scanned_at
            FROM software s
            JOIN computers c ON s.computer_id = c.id
            WHERE s.name LIKE ?
            ORDER BY c.name
        """, (f"%{software_name}%",)) as cur:
            rows = await cur.fetchall()
    return [dict(r) for r in rows]


# ---------------------------------------------------------------------------
# API – Scan history & settings
# ---------------------------------------------------------------------------

@app.get("/api/scans")
async def scan_history(limit: int = 20):
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute(
            "SELECT * FROM scan_history ORDER BY started_at DESC LIMIT ?", (limit,)
        ) as cur:
            rows = await cur.fetchall()
    return [dict(r) for r in rows]


# ---------------------------------------------------------------------------
# Manual computer management
# ---------------------------------------------------------------------------

class ComputerAdd(BaseModel):
    name: str
    dns_hostname: Optional[str] = None
    ip: Optional[str] = None
    description: Optional[str] = None
    category: str = "client"


class CategoryUpdate(BaseModel):
    category: str


@app.post("/api/computers")
async def add_computer(body: ComputerAdd):
    cat = body.category if body.category in ("server", "client") else "client"
    async with aiosqlite.connect(DB_PATH) as db:
        try:
            await db.execute("""
                INSERT INTO computers (name, dns_hostname, ip, description, category, enabled, updated_at)
                VALUES (?,?,?,?,?,1,?)
            """, (body.name, body.dns_hostname, body.ip, body.description, cat, datetime.utcnow().isoformat()))
            await db.commit()
        except Exception as e:
            raise HTTPException(400, str(e))
    return {"message": "Datamaskin lagt til"}


@app.patch("/api/computers/{name}/category")
async def update_computer_category(name: str, body: CategoryUpdate):
    if body.category not in ("server", "client"):
        raise HTTPException(400, "Kategori må være 'server' eller 'client'")
    async with aiosqlite.connect(DB_PATH) as db:
        cur = await db.execute(
            "UPDATE computers SET category=?, updated_at=? WHERE name=?",
            (body.category, datetime.utcnow().isoformat(), name),
        )
        await db.commit()
        if cur.rowcount == 0:
            raise HTTPException(404, "Datamaskin ikke funnet")
    return {"name": name, "category": body.category}


@app.delete("/api/computers/{name}")
async def delete_computer(name: str):
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("DELETE FROM computers WHERE name=?", (name,))
        await db.commit()
    return {"message": "Slettet"}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
