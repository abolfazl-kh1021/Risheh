import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { db } from "@/lib/db";

export type AiStudioKind = "IMAGE" | "THREE_D" | "KNOCKOUT";
export type AiStudioProtocol = "OPENAI_IMAGES_EDIT" | "CLOUDFLARE_WORKERS_AI" | "PHOTOROOM_IMAGE_EDIT" | "CUSTOM_3D_JSON" | "KNOCKOUT_REPLACE_BG";

type ProviderRecord = {
  id: string;
  studio: string;
  providerName: string;
  baseUrl: string;
  model: string;
  apiKeyEncrypted: string;
  testPath: string;
  generatePath: string;
  protocol: string;
  lastTestedAt: Date | null;
  lastTestStatus: string | null;
  lastTestMessage: string | null;
};

export function encryptionKey(): Buffer {
  const secret = process.env.AI_PROVIDER_ENCRYPTION_KEY || process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("برای رمزنگاری کلیدهای API، مقدار AI_PROVIDER_ENCRYPTION_KEY یا AUTH_SECRET با حداقل ۳۲ نویسه لازم است.");
  }
  return createHash("sha256").update(secret, "utf8").digest();
}

/**
 * Accept either a raw API token or a pasted HTTP authorization value.
 * Admins frequently copy "Bearer <token>" or the complete
 * "Authorization: Bearer <token>" header from provider documentation.
 * Persist and send only the credential itself to avoid "Bearer Bearer ...".
 */
export function normalizeApiCredential(value: string): string {
  let normalized = value.trim();
  normalized = normalized.replace(/^authorization\s*:\s*/i, "");
  normalized = normalized.replace(/^bearer\s+/i, "");
  normalized = normalized.trim();
  if (
    normalized.length >= 2 &&
    ((normalized.startsWith('"') && normalized.endsWith('"')) ||
      (normalized.startsWith("'") && normalized.endsWith("'")))
  ) {
    normalized = normalized.slice(1, -1).trim();
  }
  if (/[\r\n\0]/.test(normalized)) {
    throw new Error("کلید API شامل کاراکتر خط جدید یا کنترلی است؛ فقط خود Token را در فیلد API Key قرار دهید.");
  }
  if (!normalized) throw new Error("کلید API خالی است.");
  return normalized;
}

export function encryptApiKey(value: string): string {
  const normalized = normalizeApiCredential(value);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(normalized, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), encrypted.toString("base64url")].join(".");
}

export function decryptApiKey(value: string): string {
  const [version, ivText, tagText, encryptedText] = value.split(".");
  if (version !== "v1" || !ivText || !tagText || !encryptedText) {
    throw new Error("فرمت کلید رمزنگاری‌شده معتبر نیست.");
  }
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivText, "base64url"));
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encryptedText, "base64url")),
    decipher.final(),
  ]).toString("utf8");
  // Normalize old rows at read time too, so no database migration or manual
  // re-entry is needed for keys saved with a pasted Bearer header.
  return normalizeApiCredential(decrypted);
}

export function isCloudflareGlobalApiKey(value: string): boolean {
  // New Global API Keys use cfk_; older Global API Keys are 37–45 lowercase
  // hexadecimal characters. Neither format is a Bearer API Token.
  return value.startsWith("cfk_") || /^[a-f0-9]{37,45}$/.test(value);
}

function isPrivateIpv4(host: string): boolean {
  const parts = host.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b] = parts;
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

function isPrivateIpv6(host: string): boolean {
  const normalized = host.toLowerCase().replace(/^\[|\]$/g, "");
  return normalized === "::1" || normalized === "::" ||
    normalized.startsWith("fc") || normalized.startsWith("fd") ||
    normalized.startsWith("fe8") || normalized.startsWith("fe9") ||
    normalized.startsWith("fea") || normalized.startsWith("feb") ||
    normalized.startsWith("::ffff:127.") || normalized.startsWith("::ffff:10.") ||
    normalized.startsWith("::ffff:192.168.");
}

export function assertSafeProviderBaseUrl(value: string): string {
  let parsed: URL;
  try { parsed = new URL(value.trim()); }
  catch { throw new Error("نشانی پایه API معتبر نیست."); }
  const localHost = parsed.hostname === "localhost" || parsed.hostname.endsWith(".localhost");
  if (parsed.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && parsed.protocol === "http:" && localHost)) {
    throw new Error("نشانی API باید HTTPS باشد.");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("نشانی پایه نباید شامل اطلاعات ورود، Query یا Fragment باشد.");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    localHost || host.endsWith(".local") || host.endsWith(".internal") ||
    host === "metadata.google.internal" || host === "169.254.169.254"
  ) throw new Error("نشانی شبکه داخلی یا سرویس Metadata مجاز نیست.");
  const ipVersion = isIP(host);
  if ((ipVersion === 4 && isPrivateIpv4(host)) || (ipVersion === 6 && isPrivateIpv6(host))) {
    throw new Error("استفاده از IP خصوصی یا رزروشده برای API مجاز نیست.");
  }
  return parsed.toString().replace(/\/$/, "");
}

export function providerEndpoint(baseUrl: string, endpointPath: string): string {
  if (!endpointPath.startsWith("/") || endpointPath.startsWith("//")) {
    throw new Error("مسیر Endpoint باید با / شروع شود و نباید نشانی کامل باشد.");
  }
  const base = baseUrl.endsWith("/") ? baseUrl : baseUrl + "/";
  const result = new URL(endpointPath.replace(/^\/+/, ""), base);
  if (result.origin !== new URL(baseUrl).origin) throw new Error("Endpoint خارج از میزبان تنظیم‌شده است.");
  return result.toString();
}

export async function assertSafeDownloadUrl(value: string): Promise<string> {
  const parsed = new URL(value);
  if (parsed.protocol !== "https:") throw new Error("نشانی خروجی باید HTTPS باشد.");
  assertSafeProviderBaseUrl(parsed.origin);
  return parsed.toString();
}

/**
 * Normalize older Cloudflare records that were saved before the native
 * Workers AI protocol was selected. This is intentionally read-time only:
 * existing encrypted API keys remain untouched and no database migration is
 * needed. It also repairs stale /v1/models and /v1/images/edits paths.
 */
function normalizeStoredProvider(provider: ProviderRecord | null): ProviderRecord | null {
  if (!provider || provider.studio !== "IMAGE") return provider;

  let parsed: URL;
  try {
    parsed = new URL(provider.baseUrl);
  } catch {
    return provider;
  }

  // Photoroom's native API is not OpenAI-compatible. Normalize old/manual
  // entries to the official v2 account/test and edit endpoints.
  if (parsed.hostname.toLowerCase() === "image-api.photoroom.com") {
    const allowedPath = ["", "/", "/v2/edit", "/v2/account"].includes(parsed.pathname);
    if (!allowedPath) return provider;
    return {
      ...provider,
      providerName: "Photoroom Sandbox",
      baseUrl: "https://image-api.photoroom.com",
      model: "photoroom-image-edit-v2",
      testPath: "/v2/account",
      generatePath: "/v2/edit",
      protocol: "PHOTOROOM_IMAGE_EDIT",
    };
  }

  if (parsed.hostname.toLowerCase() !== "api.cloudflare.com") return provider;

  const match = /^\/client\/v4\/accounts\/([A-Za-z0-9_-]{16,64})(?:\/ai\/run(?:\/(.+))?)?\/?$/.exec(parsed.pathname);
  const model = provider.model.trim();
  if (!match || !/^@cf\/[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(model) || model.includes("..") || model.includes("//")) {
    return provider;
  }

  let embeddedModel = "";
  if (match[2]) {
    try {
      embeddedModel = decodeURIComponent(match[2]);
    } catch {
      return provider;
    }
  }
  if (embeddedModel && embeddedModel !== model) return provider;

  return {
    ...provider,
    baseUrl: "https://api.cloudflare.com/client/v4/accounts/" + match[1],
    testPath: "/ai/models/schema?model=" + encodeURIComponent(model),
    generatePath: "/ai/run/" + model,
    protocol: "CLOUDFLARE_WORKERS_AI",
  };
}

export async function getAiStudioProvider(studio: AiStudioKind): Promise<ProviderRecord | null> {
  const provider = await db.aiStudioProvider.findUnique({ where: { studio } }) as ProviderRecord | null;
  return normalizeStoredProvider(provider);
}

export function publicProvider(provider: ProviderRecord | null) {
  if (!provider) return null;
  return {
    studio: provider.studio,
    providerName: provider.providerName,
    baseUrl: provider.baseUrl,
    model: provider.model,
    testPath: provider.testPath,
    generatePath: provider.generatePath,
    protocol: provider.protocol,
    hasApiKey: Boolean(provider.apiKeyEncrypted),
    lastTestedAt: provider.lastTestedAt?.toISOString() ?? null,
    lastTestStatus: provider.lastTestStatus,
    lastTestMessage: provider.lastTestMessage,
  };
}
