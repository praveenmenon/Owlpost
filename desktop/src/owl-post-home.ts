import os from "node:os";
import path from "node:path";

/** Desktop local workspace root (collections, protos, mcp-bridge.json). */
export const DEFAULT_OWLPOST_HOME = path.join(os.homedir(), "OwlPost");
