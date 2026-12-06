"""
Klientportal & Godkjent Programvarekatalog for DomainAdmin
- Admin kan markere Winget-pakker som tilgjengelige for vanlige brukere
- Vanlige brukere kan logge inn, se sin maskin og installere godkjent programvare
"""

import hashlib
import secrets
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from typing import Optional

import aiosqlite
from fastapi import APIRouter, BackgroundTasks, Header, HTTPException
from pydantic import BaseModel

from winget_router import DeployRequest, _do_deploy

DB_PATH = Path(__file__).parent / "data" / "inventory.db"

router = APIRouter(prefix="/api/portal", tags=["portal"])

PORTAL_TABLES = """
CREATE TABLE IF NOT EXISTS approved_software (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    package_id  TEXT UNIQUE NOT NULL,
    name        TEXT NOT NULL,
    publisher   TEXT,
    version     TEXT,
    category    TEXT DEFAULT 'Generelt',
    description TEXT,
    silent      INTEGER DEFAULT 1,
    all_users   INTEGER DEFAULT 1,
    enabled     INTEGER DEFAULT 1,
    added_by    TEXT,
    created_at  TEXT
);

CREATE TABLE IF NOT EXISTS portal_users (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    username         TEXT UNIQUE NOT NULL,
    display_name     TEXT,
    password_hash    TEXT NOT NULL,
    role             TEXT DEFAULT 'user',
    default_computer TEXT,
    created_at       TEXT
);

CREATE TABLE IF NOT EXISTS portal_sessions (
    token         TEXT PRIMARY KEY,
    username      TEXT NOT NULL,
    role          TEXT NOT NULL,
    computer_name TEXT,
    created_at    TEXT,
    expires_at    TEXT
);
"""


def _hash_password(password: str, salt: Optional[str] = None) -> str:
    if not salt:
        salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000)
    return f"{salt}${dk.hex()}"


def _verify_password(password: str, stored: str) -> bool:
    try:
        salt, _ = stored.split("$", 1)
        return secrets.compare_digest(_hash_password(password, salt), stored)
    except Exception:
        return False



async def init_portal_db():
    async with aiosqlite.connect(DB_PATH) as db:
        for stmt in PORTAL_TABLES.strip().split(";"):
            if stmt.strip():
                await db.execute(stmt)
        await db.execute("""
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
        """)

        # Opprett standardbrukere dersom tabellen er tom
        async with db.execute("SELECT COUNT(*) FROM portal_users") as cur:
            cnt = (await cur.fetchone())[0]
        if cnt == 0:
            now = datetime.utcnow().isoformat()
            await db.execute("""
                INSERT INTO portal_users (username, display_name, password_hash, role, created_at)
                VALUES (?,?,?,?,?)
            """, ("admin", "IT-Administrator", _hash_password("admin"), "admin", now))
            await db.execute("""
                INSERT INTO portal_users (username, display_name, password_hash, role, created_at)
                VALUES (?,?,?,?,?)
            """, ("bruker", "Standard Bruker", _hash_password("bruker"), "user", now))
        await db.commit()


async def _get_session(authorization: Optional[str]) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(401, "Ikke innlogget")
    token = authorization.split(" ", 1)[1].strip()
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute("""
            SELECT s.*, u.display_name, u.default_computer
            FROM portal_sessions s
            LEFT JOIN portal_users u ON s.username = u.username
            WHERE s.token = ?
        """, (token,)) as cur:
            row = await cur.fetchone()
    if not row:
        raise HTTPException(401, "Ugyldig eller utløpt sesjon")
    if row["expires_at"] < datetime.utcnow().isoformat():
        raise HTTPException(401, "Sesjonen har utløpt, logg inn på nytt")
    return dict(row)


# ---------------------------------------------------------------------------
# Pydantic-modeller
# ---------------------------------------------------------------------------

class LoginRequest(BaseModel):
    username: str
    password: str
    computer_name: Optional[str] = None


class UserCreate(BaseModel):
    username: str
    display_name: Optional[str] = None
    password: str
    role: str = "user"
    default_computer: Optional[str] = None


class CatalogItemCreate(BaseModel):
    package_id: str
    name: str
    publisher: Optional[str] = None
    version: Optional[str] = None
    category: str = "Generelt"
    description: Optional[str] = None
    silent: bool = True
    all_users: bool = True
    enabled: bool = True


class CatalogItemUpdate(BaseModel):
    name: Optional[str] = None
    category: Optional[str] = None
    description: Optional[str] = None
    silent: Optional[bool] = None
    all_users: Optional[bool] = None
    enabled: Optional[bool] = None


class PortalInstallRequest(BaseModel):
    package_id: str
    computer_name: Optional[str] = None


async def require_admin(authorization: Optional[str] = Header(None)) -> dict:
    session = await _get_session(authorization)
    if session.get("role") != "admin":
        raise HTTPException(403, "Krever administratortilgang")
    return session


# ---------------------------------------------------------------------------
# Auth & brukerstyring
# ---------------------------------------------------------------------------

async def _run_ad_script(username: str, password: str, domain: str = "", admin_group: str = "Domain Admins") -> dict:
    """Kjør Test-ADCredential.ps1 med passord i miljøvariabel."""
    import asyncio, json, os, subprocess
    script = Path(__file__).parent / "scripts" / "Test-ADCredential.ps1"
    cmd = [
        "powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
        "-File", str(script),
        "-Username", username,
        "-AdminGroup", admin_group or "Domain Admins",
    ]
    if domain:
        cmd += ["-Domain", domain]

    env = os.environ.copy()
    env["DA_AD_PASS"] = password
    try:
        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE, env=env
            )
            stdout, stderr = await proc.communicate()
        except NotImplementedError:
            res = await asyncio.to_thread(
                subprocess.run, cmd, capture_output=True, env=env
            )
            stdout, stderr = res.stdout, res.stderr
    except Exception as e:
        return {"valid": False, "error": f"Kunne ikke kjøre AD-script: {e}"}

    raw = stdout.decode("utf-8", errors="replace").strip()
    if not raw:
        err = stderr.decode("utf-8", errors="replace").strip()
        return {"valid": False, "error": f"Ingen output fra AD-script: {err[:300]}"}
    try:
        return json.loads(raw)
    except Exception:
        return {"valid": False, "error": f"Ugyldig svar fra AD-script: {raw[:300]}"}


async def _try_ad_login(username: str, password: str) -> tuple[Optional[dict], Optional[str]]:
    """Prøv Active Directory-autentisering dersom aktivert i settings."""
    import json
    async with aiosqlite.connect(DB_PATH) as db:
        async with db.execute("SELECT value FROM settings WHERE key='ad_auth'") as cur:
            row = await cur.fetchone()
    if not row:
        return None, None
    cfg = json.loads(row[0])
    if not cfg.get("enabled"):
        return None, None

    res = await _run_ad_script(
        username, password,
        domain=cfg.get("domain") or "",
        admin_group=cfg.get("admin_group") or "Domain Admins",
    )
    if res.get("valid"):
        return res, None
    return None, res.get("error")


@router.post("/login")
async def login(body: LoginRequest):
    username = body.username.strip()
    role = None
    display_name = username
    default_comp = None

    # 1. Prøv AD først hvis aktivert
    ad_res, ad_err = await _try_ad_login(username, body.password)
    if ad_res:
        role = ad_res.get("role", "user")
        display_name = ad_res.get("display_name") or username
        username = ad_res.get("username") or username
    else:
        # 2. Fallback til lokal brukerdatabase
        async with aiosqlite.connect(DB_PATH) as db:
            db.row_factory = aiosqlite.Row
            async with db.execute(
                "SELECT * FROM portal_users WHERE username = ?", (username,)
            ) as cur:
                user = await cur.fetchone()
        if not user or not _verify_password(body.password, user["password_hash"]):
            detail = f"Feil brukernavn eller passord ({ad_err})" if ad_err else "Feil brukernavn eller passord"
            raise HTTPException(401, detail)
        role = user["role"]
        display_name = user["display_name"] or username
        default_comp = user["default_computer"]

    computer = (body.computer_name or default_comp or "").strip() or None
    token = secrets.token_urlsafe(32)
    now = datetime.utcnow()
    expires = now + timedelta(hours=12)

    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("""
            INSERT INTO portal_sessions (token, username, role, computer_name, created_at, expires_at)
            VALUES (?,?,?,?,?,?)
        """, (token, username, role, computer, now.isoformat(), expires.isoformat()))
        await db.commit()

    return {
        "token": token,
        "username": username,
        "display_name": display_name,
        "role": role,
        "computer_name": computer,
    }


class ADConfig(BaseModel):
    enabled: bool = False
    domain: str = ""
    admin_group: str = "Domain Admins"


class ADTestRequest(BaseModel):
    username: str
    password: str
    domain: str = ""
    admin_group: str = "Domain Admins"


@router.post("/ad-test")
async def test_ad_connection(body: ADTestRequest):
    """Tester AD-innlogging direkte og returnerer resultat eller feilmelding."""
    return await _run_ad_script(body.username, body.password, body.domain, body.admin_group)


@router.get("/ad-config")
async def get_ad_config():
    import json
    async with aiosqlite.connect(DB_PATH) as db:
        async with db.execute("SELECT value FROM settings WHERE key='ad_auth'") as cur:
            row = await cur.fetchone()
    if not row:
        return ADConfig().model_dump()
    return json.loads(row[0])


@router.put("/ad-config")
async def save_ad_config(body: ADConfig):
    import json
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES ('ad_auth', ?)",
            (json.dumps(body.model_dump()),),
        )
        await db.commit()
    return body.model_dump()


@router.post("/logout")
async def logout(authorization: Optional[str] = Header(None)):
    if authorization and authorization.startswith("Bearer "):
        token = authorization.split(" ", 1)[1].strip()
        async with aiosqlite.connect(DB_PATH) as db:
            await db.execute("DELETE FROM portal_sessions WHERE token=?", (token,))
            await db.commit()
    return {"message": "Logget ut"}


@router.get("/me")
async def me(authorization: Optional[str] = Header(None)):
    return await _get_session(authorization)


@router.post("/session/computer")
async def update_session_computer(computer_name: str, authorization: Optional[str] = Header(None)):
    session = await _get_session(authorization)
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute(
            "UPDATE portal_sessions SET computer_name=? WHERE token=?",
            (computer_name.strip(), session["token"]),
        )
        await db.commit()
    return {"computer_name": computer_name.strip()}


@router.get("/users")
async def list_users():
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute(
            "SELECT id, username, display_name, role, default_computer, created_at FROM portal_users ORDER BY username"
        ) as cur:
            rows = await cur.fetchall()
    return [dict(r) for r in rows]


@router.post("/users")
async def create_user(body: UserCreate):
    if body.role not in ("user", "admin"):
        raise HTTPException(400, "Rolle må være 'user' eller 'admin'")
    if len(body.password) < 4:
        raise HTTPException(400, "Passord må være minst 4 tegn")
    async with aiosqlite.connect(DB_PATH) as db:
        try:
            await db.execute("""
                INSERT INTO portal_users (username, display_name, password_hash, role, default_computer, created_at)
                VALUES (?,?,?,?,?,?)
            """, (
                body.username.strip(),
                body.display_name or body.username.strip(),
                _hash_password(body.password),
                body.role,
                body.default_computer,
                datetime.utcnow().isoformat(),
            ))
            await db.commit()
        except aiosqlite.IntegrityError:
            raise HTTPException(400, f"Bruker '{body.username}' finnes allerede")
    return {"message": "Bruker opprettet"}


@router.delete("/users/{username}")
async def delete_user(username: str):
    if username == "admin":
        raise HTTPException(400, "Kan ikke slette standard admin-bruker")
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("DELETE FROM portal_users WHERE username=?", (username,))
        await db.commit()
    return {"message": "Bruker slettet"}


# ---------------------------------------------------------------------------
# Programvarekatalog (Admin + Klient)
# ---------------------------------------------------------------------------

@router.get("/catalog")
async def get_catalog(include_disabled: bool = False):
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        q = "SELECT * FROM approved_software"
        if not include_disabled:
            q += " WHERE enabled = 1"
        q += " ORDER BY category, name"
        async with db.execute(q) as cur:
            rows = await cur.fetchall()
    return [dict(r) for r in rows]


@router.post("/catalog")
async def add_to_catalog(body: CatalogItemCreate):
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("""
            INSERT INTO approved_software
                (package_id, name, publisher, version, category, description, silent, all_users, enabled, added_by, created_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(package_id) DO UPDATE SET
                name=excluded.name,
                publisher=COALESCE(excluded.publisher, approved_software.publisher),
                version=COALESCE(excluded.version, approved_software.version),
                category=excluded.category,
                description=excluded.description,
                silent=excluded.silent,
                all_users=excluded.all_users,
                enabled=excluded.enabled
        """, (
            body.package_id.strip(),
            body.name.strip(),
            body.publisher,
            body.version,
            body.category,
            body.description,
            1 if body.silent else 0,
            1 if body.all_users else 0,
            1 if body.enabled else 0,
            "admin",
            datetime.utcnow().isoformat(),
        ))
        await db.commit()
    return {"message": f"{body.name} er lagt til i katalogen"}


@router.patch("/catalog/{item_id}")
async def update_catalog_item(item_id: int, body: CatalogItemUpdate):
    fields = []
    values = []
    for col, val in body.model_dump(exclude_none=True).items():
        if isinstance(val, bool):
            val = 1 if val else 0
        fields.append(f"{col}=?")
        values.append(val)
    if not fields:
        return {"message": "Ingen endringer"}
    values.append(item_id)
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute(f"UPDATE approved_software SET {', '.join(fields)} WHERE id=?", values)
        await db.commit()
    return {"message": "Oppdatert"}


@router.delete("/catalog/{item_id}")
async def delete_catalog_item(item_id: int):
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("DELETE FROM approved_software WHERE id=?", (item_id,))
        await db.commit()
    return {"message": "Fjernet fra katalogen"}


# ---------------------------------------------------------------------------
# Klient-status & selvbetjent installasjon
# ---------------------------------------------------------------------------

@router.get("/my-computer/{computer_name}")
async def my_computer_status(computer_name: str):
    """Hent maskinstatus og installert programvare for å matche mot katalogen."""
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute("SELECT * FROM computers WHERE name=?", (computer_name,)) as cur:
            comp = await cur.fetchone()
        if not comp:
            return {"computer": None, "installed_names": []}

        async with db.execute(
            "SELECT name, version FROM software WHERE computer_id=?", (comp["id"],)
        ) as cur:
            sw_rows = await cur.fetchall()

    return {
        "computer": dict(comp),
        "installed": [dict(r) for r in sw_rows],
    }


@router.post("/install")
async def portal_install(
    body: PortalInstallRequest,
    background_tasks: BackgroundTasks,
    authorization: Optional[str] = Header(None),
):
    """Lar innlogget bruker installere en godkjent pakke på sin maskin."""
    session = await _get_session(authorization)
    computer = (body.computer_name or session.get("computer_name") or "").strip()
    if not computer:
        raise HTTPException(400, "Ingen datamaskin valgt for din sesjon")

    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute(
            "SELECT * FROM approved_software WHERE package_id=? AND enabled=1",
            (body.package_id,),
        ) as cur:
            pkg = await cur.fetchone()

        if not pkg:
            raise HTTPException(403, "Denne programvaren er ikke godkjent for selvbetjening")

        job_id = str(uuid.uuid4())
        await db.execute("""
            INSERT INTO winget_jobs (id, type, package_id, package_name, computers, status, created_at)
            VALUES (?,?,?,?,?,?,?)
        """, (
            job_id,
            "install",
            pkg["package_id"],
            pkg["name"],
            computer,
            "running",
            datetime.utcnow().isoformat(),
        ))
        await db.commit()

    req = DeployRequest(
        package_id=pkg["package_id"],
        package_name=pkg["name"],
        computers=[computer],
        silent=bool(pkg["silent"]),
        all_users=bool(pkg["all_users"]),
    )
    background_tasks.add_task(_do_deploy, job_id, req)
    return {
        "job_id": job_id,
        "message": f"Installerer {pkg['name']} på {computer}",
    }


@router.get("/jobs/{computer_name}")
async def portal_computer_jobs(computer_name: str, limit: int = 15):
    """Hent installasjonsjobber for en spesifikk maskin."""
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute("""
            SELECT * FROM winget_jobs
            WHERE computers = ? OR computers LIKE ? OR computers LIKE ? OR computers LIKE ?
            ORDER BY created_at DESC LIMIT ?
        """, (
            computer_name,
            f"{computer_name},%",
            f"%,{computer_name}",
            f"%,{computer_name},%",
            limit,
        )) as cur:
            rows = await cur.fetchall()
    return [dict(r) for r in rows]
