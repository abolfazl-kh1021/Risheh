import hmac
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, File, Header, HTTPException, UploadFile
from fastapi.responses import Response
from starlette.concurrency import run_in_threadpool

from processor import MAX_UPLOAD_BYTES, process_product_image, warm_up_model


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Load/download U2Net before accepting jobs so the first seller upload
    # does not pay the model initialization and download cost.
    await run_in_threadpool(warm_up_model)
    yield


app = FastAPI(title="Risheh Image Studio", version="1.0.0", lifespan=lifespan)
TOKEN = os.getenv("IMAGE_STUDIO_TOKEN", "")
ALLOWED_TYPES = {"image/jpeg", "image/png", "image/webp"}


@app.get("/health")
async def health():
    return {"ok": True, "service": "risheh-image-studio"}


@app.post("/v1/process")
async def process_image(
    file: UploadFile = File(...),
    x_image_studio_token: str | None = Header(default=None),
):
    if not TOKEN:
        raise HTTPException(status_code=503, detail="Image Studio token is not configured.")
    if not x_image_studio_token or not hmac.compare_digest(x_image_studio_token, TOKEN):
        raise HTTPException(status_code=401, detail="Unauthorized.")
    if file.content_type not in ALLOWED_TYPES:
        raise HTTPException(status_code=415, detail="Unsupported image type.")

    raw = await file.read(MAX_UPLOAD_BYTES + 1)
    if not raw:
        raise HTTPException(status_code=400, detail="Empty image.")
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Image exceeds the 15 MB limit.")

    try:
        output = await run_in_threadpool(process_product_image, raw)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        print(f"[image-studio] processing failed: {type(exc).__name__}: {exc}", flush=True)
        raise HTTPException(status_code=422, detail="Image processing failed.") from exc

    return Response(
        content=output,
        media_type="image/webp",
        headers={"Cache-Control": "no-store", "X-Image-Studio": "risheh-studio-v1"},
    )
