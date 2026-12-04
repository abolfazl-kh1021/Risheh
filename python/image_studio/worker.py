from __future__ import annotations

import json
import os
import socket
import time
import traceback
import uuid
from typing import Any

import boto3
import redis
import requests
from redis.exceptions import ResponseError

STREAM_KEY = os.getenv("IMAGE_STUDIO_QUEUE_KEY", "risheh:image-studio:jobs")
GROUP_NAME = os.getenv("IMAGE_STUDIO_QUEUE_GROUP", "risheh-image-workers")
MAX_ATTEMPTS = int(os.getenv("IMAGE_STUDIO_MAX_ATTEMPTS", "3"))
RECLAIM_IDLE_MS = int(os.getenv("IMAGE_STUDIO_RECLAIM_IDLE_MS", "1800000"))
MAX_BYTES = 15 * 1024 * 1024
CONSUMER_NAME = os.getenv("RAILWAY_REPLICA_ID") or f"{socket.gethostname()}-{uuid.uuid4().hex[:8]}"


def required(name: str) -> str:
    value = os.getenv(name)
    if not value:
        raise RuntimeError(f"Missing required environment variable: {name}")
    return value


def callback(asset_id: str, status: str, **fields: Any) -> None:
    base = required("APP_BASE_URL").rstrip("/")
    response = requests.post(
        f"{base}/api/internal/image-studio/assets/{asset_id}",
        headers={"X-Image-Studio-Token": required("IMAGE_STUDIO_TOKEN")},
        json={"status": status, **fields},
        timeout=(10, 30),
    )
    response.raise_for_status()


def make_s3_client():
    endpoint = os.getenv("R2_ENDPOINT_URL") or (
        "https://" + required("R2_ACCOUNT_ID") + ".r2.cloudflarestorage.com"
    )
    return boto3.client(
        "s3",
        endpoint_url=endpoint,
        region_name="auto",
        aws_access_key_id=required("R2_ACCESS_KEY_ID"),
        aws_secret_access_key=required("R2_SECRET_ACCESS_KEY"),
    )


def process_job(job: dict[str, Any], s3, bucket: str) -> None:
    asset_id = str(job.get("assetId") or "")
    original_key = str(job.get("originalKey") or "")
    processed_key = str(job.get("processedKey") or "")
    content_type = str(job.get("contentType") or "application/octet-stream")
    if not asset_id or not original_key or not processed_key:
        raise ValueError("Job is missing the asset ID or object keys.")

    callback(asset_id, "PROCESSING")
    obj = s3.get_object(Bucket=bucket, Key=original_key)
    with obj["Body"] as body:
        raw = body.read(MAX_BYTES + 1)
    if not raw or len(raw) > MAX_BYTES:
        raise ValueError("Source image is empty or larger than 15 MB.")

    studio_url = required("IMAGE_STUDIO_URL").rstrip("/")
    response = requests.post(
        studio_url + "/v1/process",
        headers={"X-Image-Studio-Token": required("IMAGE_STUDIO_TOKEN")},
        files={"file": ("product-image", raw, content_type)},
        timeout=(15, 360),
    )
    response.raise_for_status()
    if "image/webp" not in response.headers.get("content-type", ""):
        raise ValueError("Image Studio did not return WebP.")
    result = response.content
    if not result or len(result) > MAX_BYTES:
        raise ValueError("Processed image is empty or exceeds 15 MB.")

    s3.put_object(
        Bucket=bucket,
        Key=processed_key,
        Body=result,
        ContentType="image/webp",
        CacheControl="private, max-age=300",
    )
    callback(
        asset_id,
        "READY_FOR_REVIEW",
        processedKey=processed_key,
        processedBytes=len(result),
    )


def ensure_consumer_group(client: redis.Redis) -> None:
    try:
        client.xgroup_create(STREAM_KEY, GROUP_NAME, id="0", mkstream=True)
    except ResponseError as exc:
        if "BUSYGROUP" not in str(exc):
            raise


def next_message(client: redis.Redis):
    # Reclaim abandoned work only after the configured visibility timeout.
    claimed = client.xautoclaim(
        STREAM_KEY,
        GROUP_NAME,
        CONSUMER_NAME,
        min_idle_time=RECLAIM_IDLE_MS,
        start_id="0-0",
        count=1,
    )
    messages = claimed[1] if claimed and len(claimed) > 1 else []
    if messages:
        return messages[0]

    batches = client.xreadgroup(
        GROUP_NAME,
        CONSUMER_NAME,
        {STREAM_KEY: ">"},
        count=1,
        block=5000,
    )
    if not batches:
        return None
    _, rows = batches[0]
    return rows[0] if rows else None


def main() -> None:
    client = redis.Redis.from_url(required("REDIS_URL"), decode_responses=True, socket_timeout=None)
    client.ping()
    ensure_consumer_group(client)
    bucket = required("R2_BUCKET_NAME")
    s3 = make_s3_client()
    print(f"[image-worker] consumer={CONSUMER_NAME} stream={STREAM_KEY} group={GROUP_NAME}", flush=True)

    while True:
        message = next_message(client)
        if not message:
            continue
        message_id, fields = message
        raw_payload = fields.get("payload")
        try:
            if not raw_payload:
                raise ValueError("Stream entry is missing its payload field.")
            job = json.loads(raw_payload)
            process_job(job, s3, bucket)
            client.xack(STREAM_KEY, GROUP_NAME, message_id)
            client.xdel(STREAM_KEY, message_id)
            print("[image-worker] completed asset " + str(job.get("assetId")), flush=True)
        except Exception as exc:
            print("[image-worker] job failed: " + repr(exc), flush=True)
            print(traceback.format_exc(), flush=True)
            try:
                job = json.loads(raw_payload) if raw_payload else {}
                asset_id = str(job.get("assetId") or "")
                attempts = int(job.get("attempts", 0)) + 1
                if attempts < MAX_ATTEMPTS:
                    job["attempts"] = attempts
                    client.xadd(STREAM_KEY, {"payload": json.dumps(job)})
                    print("[image-worker] requeued asset " + asset_id + " attempt " + str(attempts), flush=True)
                elif asset_id:
                    callback(asset_id, "FAILED", errorMessage=str(exc)[:900])
                client.xack(STREAM_KEY, GROUP_NAME, message_id)
                client.xdel(STREAM_KEY, message_id)
            except Exception:
                # Leave the entry pending; another worker can reclaim it after the visibility timeout.
                print("[image-worker] could not settle failed stream entry; it remains pending", flush=True)
                time.sleep(2)


if __name__ == "__main__":
    main()
