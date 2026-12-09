from __future__ import annotations

from typing import Any
from urllib.parse import urljoin

import requests


class AgentApiError(RuntimeError):
    pass


class AgentApiClient:
    def __init__(
        self,
        base_url: str,
        token: str,
        agent_id: str,
        vercel_bypass_token: str | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/") + "/"
        self.session = requests.Session()
        self.session.headers.update({
            "Authorization": "Bearer " + token,
            "X-Image-Studio-Agent": agent_id,
            "Accept": "application/json",
        })
        if vercel_bypass_token and vercel_bypass_token.strip():
            # Preview deployments may have Vercel Authentication enabled.
            # This header only bypasses deployment protection; API routes
            # still enforce the separate IMAGE_STUDIO_AGENT_TOKEN.
            self.session.headers["x-vercel-protection-bypass"] = vercel_bypass_token.strip()

    def _url(self, path: str) -> str:
        return urljoin(self.base_url, path.lstrip("/"))

    @staticmethod
    def _json(response: requests.Response) -> dict[str, Any]:
        try:
            data = response.json()
        except ValueError as exc:
            raise AgentApiError(f"سرور پاسخ JSON معتبر برنگرداند (HTTP {response.status_code}).") from exc
        if not response.ok or not data.get("ok", False):
            raise AgentApiError(str(data.get("error") or f"خطای سرور (HTTP {response.status_code})."))
        return data

    def health(self) -> dict[str, Any]:
        response = self.session.get(self._url("/api/image-studio/agent/health"), timeout=(10, 20))
        return self._json(response)

    def claim_next(self) -> dict[str, Any] | None:
        response = self.session.post(self._url("/api/image-studio/agent/jobs/claim"), timeout=(10, 30))
        data = self._json(response)
        return data.get("job")

    def download_source(self, source_url: str, maximum_bytes: int = 15 * 1024 * 1024) -> bytes:
        from urllib.parse import urlparse
        target_host = urlparse(source_url).netloc.lower()
        base_host = urlparse(self.base_url).netloc.lower()
        requester = self.session if target_host == base_host else requests
        with requester.get(source_url, stream=True, timeout=(15, 120)) as response:
            response.raise_for_status()
            chunks: list[bytes] = []
            total = 0
            for chunk in response.iter_content(chunk_size=1024 * 256):
                if not chunk:
                    continue
                total += len(chunk)
                if total > maximum_bytes:
                    raise AgentApiError("حجم تصویر اصلی بیشتر از ۱۵ مگابایت است.")
                chunks.append(chunk)
        if not chunks:
            raise AgentApiError("فایل تصویر اصلی خالی است.")
        return b"".join(chunks)

    def heartbeat(self, asset_id: str) -> None:
        response = self.session.post(
            self._url(f"/api/image-studio/agent/jobs/{asset_id}/heartbeat"),
            timeout=(10, 20),
        )
        self._json(response)

    def get_output_upload_auth(self, asset_id: str) -> dict[str, Any]:
        response = self.session.post(
            self._url(f"/api/image-studio/agent/jobs/{asset_id}/upload-auth"),
            timeout=(10, 20),
        )
        return self._json(response)

    def upload_output(self, auth: dict[str, Any], image_bytes: bytes) -> str:
        data = {
            "fileName": auth["fileName"],
            "publicKey": auth["publicKey"],
            "token": auth["token"],
            "expire": str(auth["expire"]),
            "signature": auth["signature"],
            "folder": auth["folder"],
            "isPrivateFile": "true",
            "useUniqueFileName": "false",
        }
        files = {
            "file": (auth["fileName"], image_bytes, "image/webp"),
        }
        response = requests.post(
            auth["uploadUrl"],
            data=data,
            files=files,
            timeout=(30, 300),
        )
        try:
            result = response.json()
        except ValueError as exc:
            raise AgentApiError(f"ImageKit پاسخ معتبر برنگرداند (HTTP {response.status_code}).") from exc
        if not response.ok or not result.get("fileId"):
            error = result.get("message") or result.get("help") or result.get("error") or "آپلود خروجی به ImageKit ناموفق بود."
            raise AgentApiError(str(error))
        return str(result["fileId"])

    def complete(self, asset_id: str, file_id: str) -> None:
        response = self.session.post(
            self._url(f"/api/image-studio/agent/jobs/{asset_id}/complete"),
            json={"fileId": file_id},
            timeout=(15, 45),
        )
        self._json(response)

    def fail(self, asset_id: str, message: str) -> None:
        response = self.session.post(
            self._url(f"/api/image-studio/agent/jobs/{asset_id}/fail"),
            json={"error": message[:900]},
            timeout=(10, 30),
        )
        self._json(response)


    def claim_next_3d(self) -> dict[str, Any] | None:
        response = self.session.post(self._url("api/image-studio/agent/3d-jobs/claim"), timeout=(10, 30))
        return self._json(response).get("job")

    def heartbeat_3d(self, model_id: str) -> None:
        response = self.session.post(self._url(f"api/image-studio/agent/3d-jobs/{model_id}/heartbeat"), timeout=(10, 20))
        self._json(response)

    def update_3d_progress(self, model_id: str, progress: int, stage: str) -> None:
        response = self.session.post(
            self._url(f"api/image-studio/agent/3d-jobs/{model_id}/progress"),
            json={"progress": int(progress), "stage": str(stage)[:240]},
            timeout=(10, 20),
        )
        self._json(response)

    def get_3d_upload_auth(self, model_id: str) -> dict[str, Any]:
        response = self.session.post(
            self._url(f"api/image-studio/agent/3d-jobs/{model_id}/upload-auth"),
            timeout=(10, 20),
        )
        return self._json(response)

    def upload_glb(self, auth: dict[str, Any], glb_bytes: bytes) -> str:
        data = {
            "fileName": auth["fileName"],
            "publicKey": auth["publicKey"],
            "token": auth["token"],
            "expire": str(auth["expire"]),
            "signature": auth["signature"],
            "folder": auth["folder"],
            "isPrivateFile": "true",
            "useUniqueFileName": "false",
            "fileType": "non-image",
        }
        files = {"file": (auth["fileName"], glb_bytes, "model/gltf-binary")}
        response = requests.post(auth["uploadUrl"], data=data, files=files, timeout=(30, 300))
        try:
            result = response.json()
        except ValueError as exc:
            raise AgentApiError(f"ImageKit پاسخ معتبر برنگرداند (HTTP {response.status_code}).") from exc
        if not response.ok or not result.get("fileId"):
            message = result.get("message") or result.get("help") or result.get("error") or "آپلود GLB به ImageKit ناموفق بود."
            raise AgentApiError(str(message))
        return str(result["fileId"])

    def complete_3d(self, model_id: str, file_id: str, metadata: dict[str, Any]) -> None:
        response = self.session.post(
            self._url(f"api/image-studio/agent/3d-jobs/{model_id}/complete"),
            json={"fileId": file_id, "metadata": metadata},
            timeout=(15, 45),
        )
        self._json(response)

    def fail_3d(self, model_id: str, message: str) -> None:
        response = self.session.post(
            self._url(f"api/image-studio/agent/3d-jobs/{model_id}/fail"),
            json={"error": message[:900]},
            timeout=(10, 30),
        )
        self._json(response)
