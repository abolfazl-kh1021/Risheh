from __future__ import annotations

import json
import os
import uuid
from pathlib import Path
from typing import Any

SERVICE_NAME = "RishehImageStudio"
TOKEN_USERNAME = "image-studio-agent"
HF_TOKEN_USERNAME = "huggingface-stable-fast-3d"
VERCEL_BYPASS_USERNAME = "vercel-preview-protection-bypass"


def app_data_dir() -> Path:
    base = os.environ.get("APPDATA")
    root = Path(base) if base else Path.home() / ".config"
    folder = root / SERVICE_NAME
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def _config_path() -> Path:
    return app_data_dir() / "config.json"


def load_config() -> dict[str, Any]:
    path = _config_path()
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                data.setdefault("api_base_url", "")
                data.setdefault("agent_id", uuid.uuid4().hex)
                return data
        except (OSError, json.JSONDecodeError):
            pass
    return {"api_base_url": "", "agent_id": uuid.uuid4().hex}


def save_config(api_base_url: str, agent_id: str) -> None:
    data = {"api_base_url": api_base_url.rstrip("/"), "agent_id": agent_id}
    _config_path().write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def load_agent_token() -> str:
    try:
        import keyring
        return keyring.get_password(SERVICE_NAME, TOKEN_USERNAME) or ""
    except Exception:
        return ""


def save_agent_token(token: str) -> None:
    try:
        import keyring
        keyring.set_password(SERVICE_NAME, TOKEN_USERNAME, token)
    except Exception as exc:
        raise RuntimeError(
            "ذخیره امن توکن در Windows Credential Manager ناموفق بود. "
            "برنامه را با دسترسی معمول ویندوز اجرا کنید و دوباره تلاش کنید."
        ) from exc


def load_hf_token() -> str:
    try:
        import keyring
        return keyring.get_password(SERVICE_NAME, HF_TOKEN_USERNAME) or ""
    except Exception:
        return ""


def save_hf_token(token: str) -> None:
    try:
        import keyring
        if token.strip():
            keyring.set_password(SERVICE_NAME, HF_TOKEN_USERNAME, token.strip())
        else:
            try:
                keyring.delete_password(SERVICE_NAME, HF_TOKEN_USERNAME)
            except keyring.errors.PasswordDeleteError:
                pass
    except Exception as exc:
        raise RuntimeError(
            "ذخیره امن توکن Hugging Face در Windows Credential Manager ناموفق بود."
        ) from exc


def load_vercel_bypass_token() -> str:
    try:
        import keyring
        return keyring.get_password(SERVICE_NAME, VERCEL_BYPASS_USERNAME) or ""
    except Exception:
        return ""


def save_vercel_bypass_token(token: str) -> None:
    try:
        import keyring
        if token.strip():
            keyring.set_password(SERVICE_NAME, VERCEL_BYPASS_USERNAME, token.strip())
        else:
            try:
                keyring.delete_password(SERVICE_NAME, VERCEL_BYPASS_USERNAME)
            except keyring.errors.PasswordDeleteError:
                pass
    except Exception as exc:
        raise RuntimeError("ذخیره امن توکن دسترسی Preview در Windows Credential Manager ناموفق بود.") from exc
