import { timingSafeEqual } from "node:crypto";
import { NextRequest } from "next/server";

export function authenticateImageStudioAgent(req: NextRequest): string | null {
  const expected = process.env.IMAGE_STUDIO_AGENT_TOKEN || "";
  const authorization = req.headers.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  const received = match?.[1] || "";
  if (!expected || !received) return null;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  const agentId = req.headers.get("x-image-studio-agent") || "";
  if (!/^[A-Za-z0-9._-]{8,100}$/.test(agentId)) return null;
  return agentId;
}
