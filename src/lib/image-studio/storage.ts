import { createHash, createHmac } from "node:crypto";

type R2Config = {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
};

function config(): R2Config {
  const accountId = process.env.R2_ACCOUNT_ID;
  const endpoint = process.env.R2_ENDPOINT_URL || (accountId ? "https://" + accountId + ".r2.cloudflarestorage.com" : "");
  const bucket = process.env.R2_BUCKET_NAME;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error("Cloudflare R2 is not configured. Set R2_ACCOUNT_ID, R2_BUCKET_NAME, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY.");
  }
  return { endpoint: endpoint.replace(/\/+$/, ""), bucket, accessKeyId, secretAccessKey, region: "auto" };
}

function awsEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

function hmac(key: Buffer | string, value: string): Buffer {
  return createHmac("sha256", key).update(value, "utf8").digest();
}

export function presignR2Url(method: "GET" | "PUT" | "HEAD", key: string, expiresSeconds = 900, contentType?: string): string {
  const cfg = config();
  const endpoint = new URL(cfg.endpoint);
  const now = new Date();
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const date = iso.slice(0, 8);
  const scope = date + "/" + cfg.region + "/s3/aws4_request";
  const credential = cfg.accessKeyId + "/" + scope;
  const canonicalUri = "/" + awsEncode(cfg.bucket) + "/" + key.split("/").map(awsEncode).join("/");
  const params: Array<[string, string]> = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", credential],
    ["X-Amz-Date", iso],
    ["X-Amz-Expires", String(expiresSeconds)],
    ["X-Amz-SignedHeaders", contentType ? "content-type;host" : "host"],
  ];
  const canonicalQuery = params
    .map(([k, v]) => [awsEncode(k), awsEncode(v)] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([k, v]) => k + "=" + v)
    .join("&");
  const signedHeaders = contentType ? "content-type;host" : "host";
  const canonicalHeaders = contentType
    ? "content-type:" + contentType + "\nhost:" + endpoint.host
    : "host:" + endpoint.host;
  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    iso,
    scope,
    createHash("sha256").update(canonicalRequest, "utf8").digest("hex"),
  ].join("\n");
  const dateKey = hmac("AWS4" + cfg.secretAccessKey, date);
  const regionKey = hmac(dateKey, cfg.region);
  const serviceKey = hmac(regionKey, "s3");
  const signingKey = hmac(serviceKey, "aws4_request");
  const signature = createHmac("sha256", signingKey).update(stringToSign, "utf8").digest("hex");
  const url = new URL(cfg.endpoint);
  url.pathname = canonicalUri;
  url.search = canonicalQuery + "&X-Amz-Signature=" + signature;
  return url.toString();
}

export function createImageObjectKeys(userId: string, assetId: string, extension: string) {
  return {
    originalKey: "original/" + userId + "/" + assetId + "." + extension,
    processedKey: "processed/" + userId + "/" + assetId + ".webp",
  };
}
