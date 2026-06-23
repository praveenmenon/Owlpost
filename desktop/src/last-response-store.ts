import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const MAX_LAST_RESPONSE_BYTES = 1 * 1024 * 1024;

function hashOwnerSub(ownerSub: string): string {
  return crypto.createHash("sha256").update(String(ownerSub || "").trim()).digest("hex").slice(0, 16);
}

function lastResponsesRoot(userDataDir: string): string {
  return path.join(userDataDir, "last-responses");
}

function lastResponsePath(userDataDir: string, ownerSub: string, requestId: string): string {
  const hash = hashOwnerSub(ownerSub);
  const safeId = String(requestId || "").trim();
  if (!safeId || safeId.includes("/") || safeId.includes("\\") || safeId.includes("..")) {
    throw new Error("invalid request id");
  }
  return path.join(lastResponsesRoot(userDataDir), hash, `${safeId}.json`);
}

export function getLastResponse(
  userDataDir: string,
  ownerSub: string,
  requestId: string,
): Record<string, unknown> | null {
  if (!String(ownerSub || "").trim()) return null;
  try {
    const filePath = lastResponsePath(userDataDir, ownerSub, requestId);
    if (!fs.existsSync(filePath)) return null;
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as {
      response?: Record<string, unknown>;
    };
    return parsed?.response && typeof parsed.response === "object" ? parsed.response : null;
  } catch {
    return null;
  }
}

export function saveLastResponse(
  userDataDir: string,
  ownerSub: string,
  requestId: string,
  response: Record<string, unknown>,
): void {
  if (!String(ownerSub || "").trim()) {
    throw new Error("ownerSub is required");
  }
  let payload = response || {};
  let serialized = JSON.stringify(payload);
  if (serialized.length > MAX_LAST_RESPONSE_BYTES) {
    payload = { ...payload, raw: "[Response too large to persist]" };
    serialized = JSON.stringify(payload);
  }
  const filePath = lastResponsePath(userDataDir, ownerSub, requestId);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const envelope = { response: payload, savedAt: new Date().toISOString() };
  fs.writeFileSync(filePath, JSON.stringify(envelope, null, 2), { encoding: "utf8", mode: 0o600 });
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // best-effort
  }
}

export function deleteLastResponse(userDataDir: string, ownerSub: string, requestId: string): void {
  try {
    const filePath = lastResponsePath(userDataDir, ownerSub, requestId);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore
  }
}
