"""
AD Brukeradministrasjon & Livssyklus-router for DomainAdmin:
1. Toveis synkronisering av brukere, OU-er og grupper mot Active Directory
2. Oppretting, redigering, aktivering/deaktivering, opplåsing og passord-reset i AD
3. Automatisk oppstartsdato (onboarding) og sluttdato (offboarding) via bakgrunnsjobb
4. Brukermaler og server/AD preflight-sjekk
"""

import asyncio
import base64
import ctypes
import ctypes.wintypes
import json
import os
import subprocess
from datetime import datetime
from pathlib import Path
from typing import Optional

import aiosqlite
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from ops_router import log_audit

SCRIPTS = Path(__file__).parent / "scripts"
DB_PATH = Path(__file__).parent / "data" / "inventory.db"

router = APIRouter(prefix="/api/ad-users", tags=["ad-users"])

AD_USER_TABLES = """
CREATE TABLE IF NOT EXISTS ad_users (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    sam_account_name      TEXT UNIQUE NOT NULL,
    user_principal_name   TEXT,
    display_name          TEXT NOT NULL,
    given_name            TEXT,
    surname               TEXT,
    email                 TEXT,
    title                 TEXT,
    department            TEXT,
    phone                 TEXT,
    description           TEXT,
    ou_dn                 TEXT,
    groups_json           TEXT DEFAULT '[]',
    enabled               INTEGER DEFAULT 1,
    locked_out            INTEGER DEFAULT 0,
    start_date            TEXT,
    end_date              TEXT,
    disable_on_end        INTEGER DEFAULT 1,
    move_ou_on_end        TEXT,
    remove_groups_on_end  INTEGER DEFAULT 0,
    lifecycle_state       TEXT DEFAULT 'active',
    distinguished_name    TEXT,
    when_created          TEXT,
    last_logon            TEXT,
    ad_synced_at          TEXT,
    sync_status           TEXT DEFAULT 'synced',
    sync_error            TEXT,
    created_at            TEXT,
    updated_at            TEXT
);

CREATE TABLE IF NOT EXISTS ad_user_templates (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT UNIQUE NOT NULL,
    department  TEXT,
    title       TEXT,
    ou_dn       TEXT,
    groups_json TEXT DEFAULT '[]',
    description TEXT,
    created_at  TEXT
);
"""


# ---------------------------------------------------------------------------
# DPAPI-beskyttelse for valgfri AD-tjenestekonto (Windows)
# ---------------------------------------------------------------------------

class _DATA_BLOB(ctypes.Structure):
    _fields_ = [
        ("cbData", ctypes.wintypes.DWORD),
        ("pbData", ctypes.POINTER(ctypes.c_char)),
    ]


def _dpapi_encrypt(plaintext: str) -> str:
    if not plaintext:
        return ""
    try:
        crypt32 = ctypes.windll.crypt32
        kernel32 = ctypes.windll.kernel32
        raw = plaintext.encode("utf-8")
        in_blob = _DATA_BLOB(len(raw), ctypes.create_string_buffer(raw, len(raw)))
        out_blob = _DATA_BLOB()
        if crypt32.CryptProtectData(ctypes.byref(in_blob), "DomainAdmin", None, None, None, 0, ctypes.byref(out_blob)):
            try:
                enc = ctypes.string_at(out_blob.pbData, out_blob.cbData)
                return "dpapi:" + base64.b64encode(enc).decode("ascii")
            finally:
                kernel32.LocalFree(out_blob.pbData)
    except Exception:
        pass
    return "b64:" + base64.b64encode(plaintext.encode("utf-8")).decode("ascii")


def _dpapi_decrypt(stored: str) -> str:
    if not stored:
        return ""
    if stored.startswith("dpapi:"):
        try:
            crypt32 = ctypes.windll.crypt32
            kernel32 = ctypes.windll.kernel32
            raw = base64.b64decode(stored[6:])
            in_blob = _DATA_BLOB(len(raw), ctypes.create_string_buffer(raw, len(raw)))
            out_blob = _DATA_BLOB()
            if crypt32.CryptUnprotectData(ctypes.byref(in_blob), None, None, None, None, 0, ctypes.byref(out_blob)):
                try:
                    return ctypes.string_at(out_blob.pbData, out_blob.cbData).decode("utf-8")
                finally:
                    kernel32.LocalFree(out_blob.pbData)
        except Exception:
            return ""
    if stored.startswith("b64:"):
        try:
            return base64.b64decode(stored[4:]).decode("utf-8")
        except Exception:
            return ""
    return stored


async def init_ad_users_db():
    async with aiosqlite.connect(DB_PATH) as db:
        for stmt in AD_USER_TABLES.strip().split(";"):
            if stmt.strip():
                await db.execute(stmt)
        await db.execute(
            "INSERT OR IGNORE INTO settings (key, value) VALUES ('ad_lifecycle_cfg', ?)",
            (json.dumps({
                "auto_lifecycle_enabled": True,
                "lifecycle_time": "00:00",
                "last_run_date": None,
                "disabled_ou_dn": "",
                "remove_groups_on_end_default": False,
                "use_custom_creds": False,
                "svc_username": "",
                "svc_password_enc": "",
                "last_lifecycle_run": None,
            }),),
        )
        await db.execute(
            "INSERT OR IGNORE INTO settings (key, value) VALUES ('ad_org_metadata', ?)",
            (json.dumps({
                "domain": "",
                "domain_dn": "",
                "has_rsat": None,
                "ous": [],
                "groups": [],
                "synced_at": None,
            }),),
        )
        await db.commit()


# ---------------------------------------------------------------------------
# Hjelpere
# ---------------------------------------------------------------------------

async def _get_lifecycle_cfg() -> dict:
    async with aiosqlite.connect(DB_PATH) as db:
        async with db.execute("SELECT value FROM settings WHERE key='ad_lifecycle_cfg'") as cur:
            row = await cur.fetchone()
    if not row:
        return {
            "auto_lifecycle_enabled": True,
            "lifecycle_time": "00:00",
            "last_run_date": None,
            "disabled_ou_dn": "",
            "remove_groups_on_end_default": False,
            "use_custom_creds": False,
            "svc_username": "",
            "svc_password_enc": "",
            "last_lifecycle_run": None,
        }
    return json.loads(row[0])


async def _get_org_meta() -> dict:
    async with aiosqlite.connect(DB_PATH) as db:
        async with db.execute("SELECT value FROM settings WHERE key='ad_org_metadata'") as cur:
            row = await cur.fetchone()
    if not row:
        return {"domain": "", "domain_dn": "", "has_rsat": None, "ous": [], "groups": [], "synced_at": None}
    return json.loads(row[0])


async def _run_ad_ps(script: str, args: list[str] = None, extra_env: dict = None) -> dict:
    cmd = [
        "powershell.exe", "-NoProfile", "-NonInteractive",
        "-ExecutionPolicy", "Bypass",
        "-File", str(SCRIPTS / script),
        "-OutputJson",
    ]
    if args:
        cmd += args

    env = os.environ.copy()
    cfg = await _get_lifecycle_cfg()
    if cfg.get("use_custom_creds") and cfg.get("svc_username") and cfg.get("svc_password_enc"):
        env["DA_SVC_USER"] = cfg["svc_username"]
        env["DA_SVC_PASS"] = _dpapi_decrypt(cfg["svc_password_enc"])
    if extra_env:
        env.update(extra_env)

    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            env=env,
        )
        stdout, stderr = await proc.communicate()
    except NotImplementedError:
        res = await asyncio.to_thread(subprocess.run, cmd, capture_output=True, env=env)
        stdout, stderr = res.stdout, res.stderr

    raw = stdout.decode("utf-8", errors="replace").strip()
    if not raw:
        err = stderr.decode("utf-8", errors="replace")
        raise RuntimeError(f"Ingen output fra {script}: {err[:400]}")
    try:
        return json.loads(raw)
    except json.JSONDecodeError as e:
        raise RuntimeError(f"JSON-feil fra {script}: {e} | Output: {raw[:400]}")


def _compute_lifecycle_state(enabled: bool, start_date: Optional[str], end_date: Optional[str]) -> str:
    today = datetime.now().strftime("%Y-%m-%d")
    if end_date and end_date < today:
        return "expired"
    if start_date and start_date > today and not enabled:
        return "pending_start"
    return "active" if enabled else "disabled"


def _row_to_user_dict(r) -> dict:
    d = dict(r)
    try:
        d["groups"] = json.loads(d.get("groups_json") or "[]")
    except Exception:
        d["groups"] = []
    d["enabled"] = bool(d.get("enabled"))
    d["locked_out"] = bool(d.get("locked_out"))
    d["disable_on_end"] = bool(d.get("disable_on_end", 1))
    d["remove_groups_on_end"] = bool(d.get("remove_groups_on_end", 0))
    return d


# ---------------------------------------------------------------------------
# Pydantic-modeller
# ---------------------------------------------------------------------------

class ADUserCreate(BaseModel):
    sam_account_name: str
    given_name: str = ""
    surname: str = ""
    display_name: str = ""
    user_principal_name: str = ""
    email: str = ""
    title: str = ""
    department: str = ""
    phone: str = ""
    description: str = ""
    ou_dn: str = ""
    groups: list[str] = []
    password: str
    must_change_password: bool = True
    enabled: bool = True
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    disable_on_end: bool = True
    move_ou_on_end: str = ""
    remove_groups_on_end: bool = False


class ADUserUpdate(BaseModel):
    given_name: str = ""
    surname: str = ""
    display_name: str = ""
    user_principal_name: str = ""
    email: str = ""
    title: str = ""
    department: str = ""
    phone: str = ""
    description: str = ""
    ou_dn: str = ""
    groups: list[str] = []
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    disable_on_end: bool = True
    move_ou_on_end: str = ""
    remove_groups_on_end: bool = False


class ADUserActionBody(BaseModel):
    action: str  # enable | disable | unlock | reset_password
    password: Optional[str] = None
    must_change_password: bool = True


class LifecycleConfigUpdate(BaseModel):
    auto_lifecycle_enabled: bool = True
    lifecycle_time: str = "00:00"
    disabled_ou_dn: str = ""
    remove_groups_on_end_default: bool = False
    use_custom_creds: bool = False
    svc_username: str = ""
    svc_password: Optional[str] = None  # None = behold eksisterende


class TemplateCreate(BaseModel):
    name: str
    department: str = ""
    title: str = ""
    ou_dn: str = ""
    groups: list[str] = []
    description: str = ""


# ---------------------------------------------------------------------------
# API-endepunkter
# ---------------------------------------------------------------------------

@router.get("")
async def list_ad_users():
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute("SELECT * FROM ad_users ORDER BY display_name, sam_account_name") as cur:
            rows = await cur.fetchall()
    org = await _get_org_meta()
    cfg = await _get_lifecycle_cfg()
    safe_cfg = {k: v for k, v in cfg.items() if k != "svc_password_enc"}
    safe_cfg["has_svc_password"] = bool(cfg.get("svc_password_enc"))
    return {
        "users": [_row_to_user_dict(r) for r in rows],
        "org": org,
        "config": safe_cfg,
    }


@router.get("/preflight")
async def preflight_check():
    """Sjekker om server, RSAT og brukerrettigheter er klare for AD brukeradministrasjon."""
    try:
        return await _run_ad_ps("Test-ADUserPreflight.ps1")
    except Exception as e:
        return {
            "process_user": "Ukjent",
            "effective_user": "Ukjent",
            "part_of_domain": False,
            "has_rsat": False,
            "ad_reachable": False,
            "ready_for_write": False,
            "ad_error": str(e),
        }


@router.post("/sync")
async def sync_from_ad():
    """Henter brukere, OU-er og grupper fra AD og lagrer lokalt (bevarer oppstart/sluttdatoer)."""
    res = await _run_ad_ps("Get-ADUsersAndOrg.ps1")
    if not res.get("ok"):
        raise HTTPException(500, res.get("error") or "Kunne ikke lese brukere fra AD")

    now = datetime.utcnow().isoformat()
    org_meta = {
        "domain": res.get("domain") or "",
        "domain_dn": res.get("domain_dn") or "",
        "has_rsat": bool(res.get("has_rsat")),
        "ous": res.get("ous") or [],
        "groups": res.get("groups") or [],
        "synced_at": now,
    }

    ad_users = res.get("users") or []
    seen_sams = set()

    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        await db.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES ('ad_org_metadata', ?)",
            (json.dumps(org_meta),),
        )

        for u in ad_users:
            sam = u.get("sam_account_name")
            if not sam:
                continue
            seen_sams.add(sam.lower())

            async with db.execute(
                "SELECT start_date, end_date, disable_on_end, move_ou_on_end, remove_groups_on_end FROM ad_users WHERE sam_account_name=?",
                (sam,),
            ) as cur:
                existing = await cur.fetchone()

            start_date = existing["start_date"] if existing else None
            # Hvis AD har AccountExpirationDate og lokal end_date ikke er satt, bruk AD sin
            end_date = existing["end_date"] if (existing and existing["end_date"]) else u.get("account_expiration")
            disable_on_end = existing["disable_on_end"] if existing else 1
            move_ou_on_end = existing["move_ou_on_end"] if existing else ""
            remove_groups_on_end = existing["remove_groups_on_end"] if existing else 0

            enabled = bool(u.get("enabled"))
            lstate = _compute_lifecycle_state(enabled, start_date, end_date)
            groups_json = json.dumps(u.get("groups") or [])

            await db.execute("""
                INSERT INTO ad_users (
                    sam_account_name, user_principal_name, display_name, given_name, surname,
                    email, title, department, phone, description, ou_dn, groups_json,
                    enabled, locked_out, start_date, end_date, disable_on_end,
                    move_ou_on_end, remove_groups_on_end, lifecycle_state,
                    distinguished_name, when_created, last_logon, ad_synced_at,
                    sync_status, sync_error, created_at, updated_at
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT(sam_account_name) DO UPDATE SET
                    user_principal_name=excluded.user_principal_name,
                    display_name=excluded.display_name,
                    given_name=excluded.given_name,
                    surname=excluded.surname,
                    email=excluded.email,
                    title=excluded.title,
                    department=excluded.department,
                    phone=excluded.phone,
                    description=excluded.description,
                    ou_dn=excluded.ou_dn,
                    groups_json=excluded.groups_json,
                    enabled=excluded.enabled,
                    locked_out=excluded.locked_out,
                    end_date=COALESCE(NULLIF(ad_users.end_date, ''), excluded.end_date),
                    lifecycle_state=excluded.lifecycle_state,
                    distinguished_name=excluded.distinguished_name,
                    when_created=excluded.when_created,
                    last_logon=excluded.last_logon,
                    ad_synced_at=excluded.ad_synced_at,
                    sync_status='synced',
                    sync_error=NULL,
                    updated_at=excluded.updated_at
            """, (
                sam, u.get("user_principal_name"), u.get("display_name") or sam,
                u.get("given_name"), u.get("surname"), u.get("email"), u.get("title"),
                u.get("department"), u.get("phone"), u.get("description"), u.get("ou_dn"),
                groups_json, 1 if enabled else 0, 1 if u.get("locked_out") else 0,
                start_date, end_date, disable_on_end, move_ou_on_end, remove_groups_on_end,
                lstate, u.get("distinguished_name"), u.get("when_created"), u.get("last_logon"),
                now, "synced", None, now, now
            ))
        await db.commit()

    await log_audit("admin", "ad_users_sync", org_meta["domain"], f"{len(ad_users)} brukere synket")
    return {
        "message": f"Synkroniserte {len(ad_users)} brukere, {len(org_meta['ous'])} OU-er og {len(org_meta['groups'])} grupper fra AD",
        "count": len(ad_users),
        "has_rsat": org_meta["has_rsat"],
    }


@router.post("")
async def create_ad_user(body: ADUserCreate):
    sam = body.sam_account_name.strip()
    if not sam:
        raise HTTPException(400, "Brukernavn (sAMAccountName) er påkrevd")
    if not body.password:
        raise HTTPException(400, "Startpassord er påkrevd")

    today = datetime.now().strftime("%Y-%m-%d")
    start_date = (body.start_date or "").strip() or None
    end_date = (body.end_date or "").strip() or None

    # Hvis oppstartsdato er frem i tid, opprett kontoen som deaktivert i AD frem til oppstartsdatoen
    initial_enabled = body.enabled
    if start_date and start_date > today:
        initial_enabled = False
    if end_date and end_date < today:
        initial_enabled = False

    display = body.display_name.strip() or f"{body.given_name} {body.surname}".strip() or sam

    args = [
        "-Action", "create",
        "-SamAccountName", sam,
        "-DisplayName", display,
    ]
    if body.given_name:
        args += ["-GivenName", body.given_name.strip()]
    if body.surname:
        args += ["-Surname", body.surname.strip()]
    if body.user_principal_name:
        args += ["-UserPrincipalName", body.user_principal_name.strip()]
    if body.email:
        args += ["-Email", body.email.strip()]
    if body.title:
        args += ["-Title", body.title.strip()]
    if body.department:
        args += ["-Department", body.department.strip()]
    if body.phone:
        args += ["-Phone", body.phone.strip()]
    if body.description:
        args += ["-Description", body.description.strip()]
    if body.ou_dn:
        args += ["-OuDn", body.ou_dn.strip()]
    if body.groups:
        args += ["-Groups", ",".join(body.groups)]
    if end_date:
        args += ["-EndDate", end_date]
    if initial_enabled:
        args.append("-Enabled")
    if body.must_change_password:
        args.append("-MustChangePassword")

    res = await _run_ad_ps("Sync-ADUser.ps1", args, extra_env={"DA_USER_PASS": body.password})
    if not res.get("ok"):
        raise HTTPException(400, res.get("error") or "Kunne ikke opprette bruker i AD")

    now = datetime.utcnow().isoformat()
    lstate = _compute_lifecycle_state(initial_enabled, start_date, end_date)
    dn = res.get("distinguished_name") or ""
    ou_dn = body.ou_dn.strip()
    if not ou_dn and "," in dn:
        ou_dn = dn.split(",", 1)[1]

    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("""
            INSERT INTO ad_users (
                sam_account_name, user_principal_name, display_name, given_name, surname,
                email, title, department, phone, description, ou_dn, groups_json,
                enabled, locked_out, start_date, end_date, disable_on_end,
                move_ou_on_end, remove_groups_on_end, lifecycle_state,
                distinguished_name, ad_synced_at, sync_status, created_at, updated_at
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(sam_account_name) DO UPDATE SET
                display_name=excluded.display_name, given_name=excluded.given_name,
                surname=excluded.surname, email=excluded.email, title=excluded.title,
                department=excluded.department, phone=excluded.phone, description=excluded.description,
                ou_dn=excluded.ou_dn, groups_json=excluded.groups_json, enabled=excluded.enabled,
                start_date=excluded.start_date, end_date=excluded.end_date,
                disable_on_end=excluded.disable_on_end, move_ou_on_end=excluded.move_ou_on_end,
                remove_groups_on_end=excluded.remove_groups_on_end, lifecycle_state=excluded.lifecycle_state,
                distinguished_name=excluded.distinguished_name, ad_synced_at=excluded.ad_synced_at,
                sync_status='synced', sync_error=NULL, updated_at=excluded.updated_at
        """, (
            sam, body.user_principal_name.strip() or None, display,
            body.given_name.strip() or None, body.surname.strip() or None,
            body.email.strip() or None, body.title.strip() or None,
            body.department.strip() or None, body.phone.strip() or None,
            body.description.strip() or None, ou_dn or None,
            json.dumps(body.groups), 1 if initial_enabled else 0, 0,
            start_date, end_date, 1 if body.disable_on_end else 0,
            body.move_ou_on_end.strip() or None, 1 if body.remove_groups_on_end else 0,
            lstate, dn, now, "synced", now, now
        ))
        await db.commit()

    await log_audit("admin", "ad_user_created", sam, f"start={start_date or '-'}, end={end_date or '-'}")
    return {"message": res.get("message") or f"Bruker {sam} opprettet", "distinguished_name": dn}


@router.put("/{sam}")
async def update_ad_user(sam: str, body: ADUserUpdate):
    start_date = (body.start_date or "").strip() or None
    end_date = (body.end_date or "").strip() or None
    display = body.display_name.strip() or f"{body.given_name} {body.surname}".strip() or sam

    args = [
        "-Action", "update",
        "-SamAccountName", sam,
        "-DisplayName", display,
        "-GivenName", body.given_name.strip(),
        "-Surname", body.surname.strip(),
        "-Email", body.email.strip(),
        "-Title", body.title.strip(),
        "-Department", body.department.strip(),
        "-Phone", body.phone.strip(),
        "-Description", body.description.strip(),
    ]
    if body.user_principal_name:
        args += ["-UserPrincipalName", body.user_principal_name.strip()]
    if body.ou_dn:
        args += ["-OuDn", body.ou_dn.strip()]
    if body.groups:
        args += ["-Groups", ",".join(body.groups)]
    if end_date:
        args += ["-EndDate", end_date]
    else:
        args.append("-ClearEndDate")

    res = await _run_ad_ps("Sync-ADUser.ps1", args)
    if not res.get("ok"):
        raise HTTPException(400, res.get("error") or "Kunne ikke oppdatere bruker i AD")

    now = datetime.utcnow().isoformat()
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute("SELECT enabled FROM ad_users WHERE sam_account_name=?", (sam,)) as cur:
            row = await cur.fetchone()
        enabled = bool(row["enabled"]) if row else True
        lstate = _compute_lifecycle_state(enabled, start_date, end_date)
        dn = res.get("distinguished_name") or ""
        ou_dn = body.ou_dn.strip()
        if not ou_dn and "," in dn:
            ou_dn = dn.split(",", 1)[1]

        await db.execute("""
            UPDATE ad_users SET
                user_principal_name=COALESCE(NULLIF(?, ''), user_principal_name),
                display_name=?, given_name=?, surname=?, email=?, title=?, department=?,
                phone=?, description=?, ou_dn=?, groups_json=?,
                start_date=?, end_date=?, disable_on_end=?, move_ou_on_end=?,
                remove_groups_on_end=?, lifecycle_state=?, distinguished_name=?,
                ad_synced_at=?, sync_status='synced', sync_error=NULL, updated_at=?
            WHERE sam_account_name=?
        """, (
            body.user_principal_name.strip(), display, body.given_name.strip(), body.surname.strip(),
            body.email.strip(), body.title.strip(), body.department.strip(), body.phone.strip(),
            body.description.strip(), ou_dn, json.dumps(body.groups),
            start_date, end_date, 1 if body.disable_on_end else 0,
            body.move_ou_on_end.strip(), 1 if body.remove_groups_on_end else 0,
            lstate, dn, now, now, sam
        ))
        await db.commit()

    await log_audit("admin", "ad_user_updated", sam, f"start={start_date or '-'}, end={end_date or '-'}")
    return {"message": res.get("message") or f"Bruker {sam} oppdatert"}


@router.post("/{sam}/action")
async def user_action(sam: str, body: ADUserActionBody):
    if body.action not in ("enable", "disable", "unlock", "reset_password"):
        raise HTTPException(400, "Ugyldig handling")

    args = ["-Action", body.action, "-SamAccountName", sam]
    extra_env = {}
    if body.action == "reset_password":
        if not body.password:
            raise HTTPException(400, "Oppgi nytt passord")
        extra_env["DA_USER_PASS"] = body.password
        if body.must_change_password:
            args.append("-MustChangePassword")

    res = await _run_ad_ps("Sync-ADUser.ps1", args, extra_env=extra_env)
    if not res.get("ok"):
        raise HTTPException(400, res.get("error") or "AD-handling feilet")

    now = datetime.utcnow().isoformat()
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute("SELECT enabled, start_date, end_date FROM ad_users WHERE sam_account_name=?", (sam,)) as cur:
            row = await cur.fetchone()
        if row:
            enabled = bool(row["enabled"])
            if body.action == "enable":
                enabled = True
            elif body.action == "disable":
                enabled = False
            locked_update = ", locked_out=0" if body.action == "unlock" else ""
            lstate = _compute_lifecycle_state(enabled, row["start_date"], row["end_date"])
            await db.execute(
                f"UPDATE ad_users SET enabled=?, lifecycle_state=?, ad_synced_at=?, updated_at=?{locked_update} WHERE sam_account_name=?",
                (1 if enabled else 0, lstate, now, now, sam),
            )
            await db.commit()

    await log_audit("admin", f"ad_user_{body.action}", sam)
    return {"message": res.get("message")}


# ---------------------------------------------------------------------------
# Livssyklus-motor (oppstartsdato & sluttdato)
# ---------------------------------------------------------------------------

async def run_ad_lifecycle_check(actor: str = "ad-lifecycle") -> dict:
    """Sjekker brukere med oppstarts- eller sluttdato og utfører aktivering/deaktivering i AD."""
    cfg = await _get_lifecycle_cfg()
    today = datetime.now().strftime("%Y-%m-%d")
    now = datetime.utcnow().isoformat()
    activated = []
    disabled = []
    errors = []

    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute("""
            SELECT * FROM ad_users
            WHERE (start_date IS NOT NULL AND start_date != '')
               OR (end_date IS NOT NULL AND end_date != '')
        """) as cur:
            users = [dict(r) for r in await cur.fetchall()]

    for u in users:
        sam = u["sam_account_name"]
        start_date = (u.get("start_date") or "").strip()
        end_date = (u.get("end_date") or "").strip()
        enabled = bool(u.get("enabled"))
        lstate = u.get("lifecycle_state") or ""

        # 1. Sluttdato passert -> deaktiver dagen etter sluttdato
        if end_date and end_date < today and u.get("disable_on_end", 1):
            if enabled or lstate != "expired":
                args = ["-Action", "disable", "-SamAccountName", sam]
                move_ou = (u.get("move_ou_on_end") or cfg.get("disabled_ou_dn") or "").strip()
                if move_ou:
                    args += ["-MoveToOuDn", move_ou]
                if u.get("remove_groups_on_end") or cfg.get("remove_groups_on_end_default"):
                    args.append("-ClearGroups")
                try:
                    res = await _run_ad_ps("Sync-ADUser.ps1", args)
                    if res.get("ok"):
                        async with aiosqlite.connect(DB_PATH) as db:
                            await db.execute("""
                                UPDATE ad_users SET
                                    enabled=0, lifecycle_state='expired',
                                    ou_dn=COALESCE(NULLIF(?, ''), ou_dn),
                                    distinguished_name=COALESCE(NULLIF(?, ''), distinguished_name),
                                    sync_status='synced', sync_error=NULL, ad_synced_at=?, updated_at=?
                                WHERE sam_account_name=?
                            """, (move_ou, res.get("distinguished_name") or "", now, now, sam))
                            await db.commit()
                        disabled.append(sam)
                        await log_audit(actor, "ad_user_auto_disabled", sam, f"sluttdato={end_date}")
                    else:
                        err = res.get("error") or "Ukjent feil"
                        errors.append(f"{sam} (disable): {err}")
                        async with aiosqlite.connect(DB_PATH) as db:
                            await db.execute(
                                "UPDATE ad_users SET sync_status='error', sync_error=? WHERE sam_account_name=?",
                                (err, sam),
                            )
                            await db.commit()
                except Exception as e:
                    errors.append(f"{sam} (disable): {e}")
            continue

        # 2. Oppstartsdato nådd -> aktiver bruker hvis den venter på oppstart
        if start_date and start_date <= today and (not end_date or end_date >= today):
            if not enabled and lstate == "pending_start":
                try:
                    res = await _run_ad_ps("Sync-ADUser.ps1", ["-Action", "enable", "-SamAccountName", sam])
                    if res.get("ok"):
                        async with aiosqlite.connect(DB_PATH) as db:
                            await db.execute("""
                                UPDATE ad_users SET
                                    enabled=1, lifecycle_state='active',
                                    sync_status='synced', sync_error=NULL, ad_synced_at=?, updated_at=?
                                WHERE sam_account_name=?
                            """, (now, now, sam))
                            await db.commit()
                        activated.append(sam)
                        await log_audit(actor, "ad_user_auto_enabled", sam, f"oppstartsdato={start_date}")
                    else:
                        err = res.get("error") or "Ukjent feil"
                        errors.append(f"{sam} (enable): {err}")
                        async with aiosqlite.connect(DB_PATH) as db:
                            await db.execute(
                                "UPDATE ad_users SET sync_status='error', sync_error=? WHERE sam_account_name=?",
                                (err, sam),
                            )
                            await db.commit()
                except Exception as e:
                    errors.append(f"{sam} (enable): {e}")

    # Lagre siste kjøretidspunkt
    cfg["last_lifecycle_run"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    cfg["last_run_date"] = today
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES ('ad_lifecycle_cfg', ?)",
            (json.dumps(cfg),),
        )
        await db.commit()

    return {
        "activated": activated,
        "disabled": disabled,
        "errors": errors,
        "checked": len(users),
        "ran_at": cfg["last_lifecycle_run"],
    }


@router.post("/lifecycle/run")
async def trigger_lifecycle_run():
    return await run_ad_lifecycle_check(actor="admin")


@router.get("/lifecycle/config")
async def get_lifecycle_config():
    cfg = await _get_lifecycle_cfg()
    safe = {k: v for k, v in cfg.items() if k != "svc_password_enc"}
    safe["has_svc_password"] = bool(cfg.get("svc_password_enc"))
    return safe


@router.put("/lifecycle/config")
async def update_lifecycle_config(body: LifecycleConfigUpdate):
    current = await _get_lifecycle_cfg()
    updated = {
        **current,
        "auto_lifecycle_enabled": body.auto_lifecycle_enabled,
        "lifecycle_time": (body.lifecycle_time or "00:00").strip(),
        "disabled_ou_dn": body.disabled_ou_dn.strip(),
        "remove_groups_on_end_default": body.remove_groups_on_end_default,
        "use_custom_creds": body.use_custom_creds,
        "svc_username": body.svc_username.strip(),
    }
    if body.svc_password is not None:
        if body.svc_password == "":
            updated["svc_password_enc"] = ""
        else:
            updated["svc_password_enc"] = _dpapi_encrypt(body.svc_password)

    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES ('ad_lifecycle_cfg', ?)",
            (json.dumps(updated),),
        )
        await db.commit()

    await log_audit("admin", "ad_lifecycle_cfg_updated", f"auto={body.auto_lifecycle_enabled}")
    safe = {k: v for k, v in updated.items() if k != "svc_password_enc"}
    safe["has_svc_password"] = bool(updated.get("svc_password_enc"))
    return safe


async def ad_lifecycle_loop():
    """Kjører automatisk én gang i døgnet ved valgt klokkeslett (standard 00:00 midnatt)."""
    await asyncio.sleep(20)
    while True:
        try:
            cfg = await _get_lifecycle_cfg()
            if cfg.get("auto_lifecycle_enabled", True):
                now = datetime.now()
                today_str = now.strftime("%Y-%m-%d")
                hhmm = now.strftime("%H:%M")
                run_time = (cfg.get("lifecycle_time") or "00:00").strip()
                if hhmm >= run_time and cfg.get("last_run_date") != today_str:
                    await run_ad_lifecycle_check(actor="ad-lifecycle")
        except Exception:
            pass
        await asyncio.sleep(60)


# ---------------------------------------------------------------------------
# Brukermaler (Templates)
# ---------------------------------------------------------------------------

@router.get("/templates")
async def list_templates():
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        async with db.execute("SELECT * FROM ad_user_templates ORDER BY name") as cur:
            rows = await cur.fetchall()
    out = []
    for r in rows:
        d = dict(r)
        try:
            d["groups"] = json.loads(d.get("groups_json") or "[]")
        except Exception:
            d["groups"] = []
        out.append(d)
    return out


@router.post("/templates")
async def create_template(body: TemplateCreate):
    if not body.name.strip():
        raise HTTPException(400, "Malnavn er påkrevd")
    async with aiosqlite.connect(DB_PATH) as db:
        try:
            await db.execute("""
                INSERT INTO ad_user_templates (name, department, title, ou_dn, groups_json, description, created_at)
                VALUES (?,?,?,?,?,?,?)
            """, (
                body.name.strip(), body.department.strip(), body.title.strip(),
                body.ou_dn.strip(), json.dumps(body.groups), body.description.strip(),
                datetime.utcnow().isoformat()
            ))
            await db.commit()
        except aiosqlite.IntegrityError:
            raise HTTPException(400, "En mal med dette navnet finnes allerede")
    return {"message": f"Mal «{body.name.strip()}» opprettet"}


@router.delete("/templates/{tid}")
async def delete_template(tid: int):
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("DELETE FROM ad_user_templates WHERE id=?", (tid,))
        await db.commit()
    return {"message": "Mal slettet"}
