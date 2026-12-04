import { createHmac, randomUUID } from "node:crypto";

type UploadAuth = {
  token: string;
  expire: number;
  signature: string;
  publicKey: string;
};

function imageKitConfig() {
  const privateKey = process.env.IMAGEKIT_PRIVATE_KEY;
  const publicKey = process.env.IMAGEKIT_PUBLIC_KEY;
  const urlEndpoint = process.env.IMAGEKIT_URL_ENDPOINT?.replace(/\/+$/, "");
  if (!privateKey || !publicKey || !urlEndpoint) {
    throw new Error("ImageKit is not configured. Set IMAGEKIT_PRIVATE_KEY, IMAGEKIT_PUBLIC_KEY and IMAGEKIT_URL_ENDPOINT.");
  }
  return { privateKey, publicKey, urlEndpoint };
}

/** ImageKit's authenticated upload signature is HMAC-SHA1(token + expire). */
export function createImageKitUploadAuth(ttlSeconds = 600): UploadAuth {
  const { privateKey, publicKey } = imageKitConfig();
  const token = randomUUID();
  const expire = Math.floor(Date.now() / 1000) + ttlSeconds;
  const signature = createHmac("sha1", privateKey).update(token + expire).digest("hex");
  return { token, expire, signature, publicKey };
}

/** Creates short-lived delivery links for ImageKit private files. */
export function createImageKitSignedUrl(filePath: string, ttlSeconds = 3600): string {
  const { privateKey, urlEndpoint } = imageKitConfig();
  const normalizedPath = filePath.replace(/^\/+/, "");
  if (!normalizedPath || normalizedPath.includes("..")) {
    throw new Error("Invalid ImageKit file path.");
  }
  const expire = Math.floor(Date.now() / 1000) + ttlSeconds;
  const signature = createHmac("sha1", privateKey)
    .update(normalizedPath + expire)
    .digest("hex")
    .toLowerCase();
  return `${urlEndpoint}/${normalizedPath}?ik-t=${expire}&ik-s=${signature}`;
}

export async function fetchImageKitFileDetails(fileId: string): Promise<Record<string, unknown>> {
  const { privateKey } = imageKitConfig();
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(fileId)) {
    throw new Error("Invalid ImageKit file ID.");
  }
  const response = await fetch(
    `https://api.imagekit.io/v1/files/${encodeURIComponent(fileId)}/details`,
    {
      headers: {
        Authorization: "Basic " + Buffer.from(privateKey + ":").toString("base64"),
        Accept: "application/json",
      },
      cache: "no-store",
    }
  );
  if (!response.ok) {
    const message = await response.text().catch(() => "");
    throw new Error(`ImageKit could not verify the uploaded file (${response.status}): ${message.slice(0, 300)}`);
  }
  return await response.json() as Record<string, unknown>;
}

export function assertPrivateImageKitImage(
  details: Record<string, unknown>,
  expectedFolder: string,
  maximumBytes = 15 * 1024 * 1024
): { fileId: string; filePath: string; url: string; size: number } {
  const fileId = String(details.fileId || "");
  const filePath = String(details.filePath || "");
  const url = String(details.url || "");
  const size = Number(details.size || 0);
  const fileType = String(details.fileType || "").toLowerCase();
  const isPrivateFile = details.isPrivateFile;

  if (!fileId || !filePath.startsWith(expectedFolder.replace(/\/+$/, "") + "/")) {
    throw new Error("Uploaded file is not in the expected private ImageKit folder.");
  }
  if (!url.startsWith(imageKitConfig().urlEndpoint + "/")) {
    throw new Error("ImageKit returned an unexpected media URL.");
  }
  if (fileType !== "image" || !filePath.toLowerCase().endsWith(".webp") && filePath.includes("/processed/")) {
    throw new Error("The uploaded asset is not a supported image.");
  }
  if (isPrivateFile !== true) {
    throw new Error("ImageKit did not confirm that the uploaded file is private.");
  }
  if (!Number.isSafeInteger(size) || size <= 0 || size > maximumBytes) {
    throw new Error("ImageKit file size is invalid or exceeds 15 MB.");
  }
  return { fileId, filePath, url, size };
}
