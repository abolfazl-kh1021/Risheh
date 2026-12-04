from __future__ import annotations

import json
import os
import time
import traceback
from typing import Any

import boto3
import redis
import requests

QUEUE_KEY = os.getenv("IMAGE_STUDIO_QUEUE_KEY", "risheh:image-studio:jobs")
MAX_ATTEMPTS = int(os.getenv("IMAGE_STUDIO_MAX_ATTEMPTS", "3"))
MAX_BYTES = 15 * 1024 * 1024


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


def process_job(job: dict[str, Any], redis_client: redis.Redis, s3, bucket: str) -> None:
    asset_id = str(job.get("assetId") or "")
    if not asset_id:
        raise ValueError("Job does not contain assetId.")

    original_key = str(job.get("originalKey") or "")
    processed_key = str(job.get("processedKey") or "")
    content_type = str(job.get("contentType") or "application/octet-stream")
    if not original_key or not processed_key:
        raise ValueError("Job is missing the object keys.")

    callback(asset_id, "PROCESSING")
    obj = s3.get_object(Bucket=bucket, Key=original_key)
    raw = obj["Body"].read(MAX_BYTES + 1)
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


def main() -> None:
    redis_client = redis.Redis.from_url(required("REDIS_URL"), decode_responses=True, socket_timeout=None)
    redis_client.ping()
    bucket = required("R2_BUCKET_NAME")
    s3 = make_s3_client()
    print("[image-worker] ready; waiting for jobs", flush=True)

    while True:
        item = redis_client.brpop(QUEUE_KEY, timeout=5)
        if not item:
            continue
        _, raw_job = item
        try:
            job = json.loads(raw_job)
            process_job(job, redis_client, s3, bucket)
            print("[image-worker] completed asset " + str(job.get("assetId")), flush=True)
        except Exception as exc:
            print("[image-worker] job failed: " + repr(exc), flush=True)
            print(traceback.format_exc(), flush=True)
            try:
                job = json.loads(raw_job)
                asset_id = str(job.get("assetId") or "")
                attempts = int(job.get("attempts", 0)) + 1
                if attempts < MAX_ATTEMPTS:
                    job["attempts"] = attempts
                    redis_client.lpush(QUEUE_KEY, json.dumps(job))
                    print("[image-worker] requeued asset " + asset_id + " attempt " + str(attempts), flush=True)
                else:
                    callback(asset_id, "FAILED", errorMessage=str(exc)[:900])
            except Exception:
                print("[image-worker] could not recover failed job", flush=True)
                time.sleep(2)


if __name__ == "__main__":
    main()
