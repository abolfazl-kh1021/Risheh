import net from "node:net";
import tls from "node:tls";

const STREAM_KEY = process.env.IMAGE_STUDIO_QUEUE_KEY || "risheh:image-studio:jobs";

function encodeCommand(args: string[]): string {
  return "*" + args.length + "\r\n" + args.map((arg) => "$" + Buffer.byteLength(arg) + "\r\n" + arg + "\r\n").join("");
}

function redisCommand(socket: net.Socket, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    let output = "";
    const onData = (chunk: Buffer) => {
      output += chunk.toString("utf8");
      if (output.includes("\r\n")) {
        cleanup();
        if (output.startsWith("-")) reject(new Error(output.slice(1).trim()));
        else resolve(output.trim());
      }
    };
    const onError = (error: Error) => { cleanup(); reject(error); };
    const cleanup = () => {
      socket.off("data", onData);
      socket.off("error", onError);
    };
    socket.on("data", onData);
    socket.on("error", onError);
    socket.write(encodeCommand(args));
  });
}

async function pushWithTcpRedis(payload: string): Promise<void> {
  const rawUrl = process.env.REDIS_URL;
  if (!rawUrl) throw new Error("Set REDIS_REST_URL/REDIS_REST_TOKEN or REDIS_URL.");
  const url = new URL(rawUrl);
  const secure = url.protocol === "rediss:";
  const socket = secure
    ? tls.connect({ host: url.hostname, port: Number(url.port || 6379), servername: url.hostname })
    : net.connect({ host: url.hostname, port: Number(url.port || 6379) });
  socket.setTimeout(8000, () => socket.destroy(new Error("Redis connection timed out.")));
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once(secure ? "secureConnect" : "connect", resolve);
      socket.once("error", reject);
    });
    if (url.password) {
      const username = decodeURIComponent(url.username || "");
      const password = decodeURIComponent(url.password);
      if (username) await redisCommand(socket, ["AUTH", username, password]);
      else await redisCommand(socket, ["AUTH", password]);
    }
    const database = url.pathname.replace("/", "");
    if (database && database !== "0") await redisCommand(socket, ["SELECT", database]);
    await redisCommand(socket, ["XADD", STREAM_KEY, "*", "payload", payload]);
  } finally {
    socket.end();
  }
}

export async function enqueueImageProcessing(asset: { id: string; originalKey: string; processedKey: string; contentType: string }): Promise<void> {
  const payload = JSON.stringify({
    assetId: asset.id,
    originalKey: asset.originalKey,
    processedKey: asset.processedKey,
    contentType: asset.contentType,
    attempts: 0,
    queuedAt: new Date().toISOString(),
  });
  const restUrl = process.env.REDIS_REST_URL;
  const restToken = process.env.REDIS_REST_TOKEN;
  if (restUrl && restToken) {
    const response = await fetch(restUrl, {
      method: "POST",
      headers: { Authorization: "Bearer " + restToken, "Content-Type": "application/json" },
      body: JSON.stringify(["XADD", STREAM_KEY, "*", "payload", payload]),
      cache: "no-store",
    });
    if (!response.ok) throw new Error("Redis stream rejected the job (" + response.status + ").");
    const result = await response.json() as { result?: unknown; error?: string };
    if (result.error) throw new Error(result.error);
    return;
  }
  await pushWithTcpRedis(payload);
}
