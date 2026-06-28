import { app } from "electron";
import os from "node:os";
import path from "node:path";
import { getSidecarBinaryPath } from "./sidecar-spawn.js";

export type McpClientId =
  | "cursor"
  | "claude_desktop"
  | "vscode"
  | "claude_code"
  | "codex"
  | "kiro"
  | "copilot_cli";

export type McpCopyKind = "json" | "shell";

export type McpMergeObjectKey = "mcpServers" | "servers" | null;

export interface McpClientSetup {
  id: McpClientId;
  label: string;
  configPath: string;
  copyKind: McpCopyKind;
  copyText: string;
  mergeObjectKey: McpMergeObjectKey;
  reloadHint: string;
}

export interface McpServerLaunch {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export interface McpSetupResult {
  sidecarPath: string | null;
  sidecarAvailable: boolean;
  owlPostHome: string;
  clients: McpClientSetup[];
  errorMessage?: string;
}

export interface BuildMcpSetupInput {
  sidecarPath: string | null;
  owlPostHome: string;
  isPackaged: boolean;
}

const DEFAULT_OWLPOST_HOME = path.join(os.homedir(), "OwlPost");

const MCP_CLIENT_META: Array<{
  id: McpClientId;
  label: string;
  configPath: () => string;
  copyKind: McpCopyKind;
  mergeObjectKey: McpMergeObjectKey;
  reloadHint: string;
}> = [
  {
    id: "cursor",
    label: "Cursor",
    configPath: () => path.join(os.homedir(), ".cursor", "mcp.json"),
    copyKind: "json",
    mergeObjectKey: "mcpServers",
    reloadHint: "Reload MCP in Cursor (Settings → Tools & MCP)",
  },
  {
    id: "claude_desktop",
    label: "Claude Desktop",
    configPath: claudeDesktopConfigPath,
    copyKind: "json",
    mergeObjectKey: "mcpServers",
    reloadHint: "Restart Claude Desktop",
  },
  {
    id: "vscode",
    label: "VS Code",
    configPath: vscodeUserMcpConfigPath,
    copyKind: "json",
    mergeObjectKey: "servers",
    reloadHint: "Reload MCP in VS Code (Command Palette → MCP: List Servers)",
  },
  {
    id: "claude_code",
    label: "Claude Code",
    configPath: claudeCodeConfigPath,
    copyKind: "shell",
    mergeObjectKey: null,
    reloadHint: "Run the command in a terminal, then use /mcp in Claude Code to verify",
  },
  {
    id: "codex",
    label: "Codex",
    configPath: codexConfigPath,
    copyKind: "shell",
    mergeObjectKey: null,
    reloadHint: "Run the command in a terminal, then use /mcp in Codex to verify",
  },
  {
    id: "kiro",
    label: "Kiro",
    configPath: kiroMcpConfigPath,
    copyKind: "json",
    mergeObjectKey: "mcpServers",
    reloadHint: "Restart Kiro or reload MCP servers in Settings",
  },
  {
    id: "copilot_cli",
    label: "Copilot CLI",
    configPath: copilotCliMcpConfigPath,
    copyKind: "json",
    mergeObjectKey: "mcpServers",
    reloadHint: "Restart Copilot CLI or run /mcp to verify the server",
  },
];

function defaultOwlPostHome(): string {
  const fromEnv = String(process.env.OWLPOST_HOME || "").trim();
  return fromEnv || DEFAULT_OWLPOST_HOME;
}

function sidecarUnavailableMessage(isPackaged: boolean): string {
  if (isPackaged) {
    return "Owlpost sidecar not found. Try reinstalling the OwlPost desktop app.";
  }
  return "Owlpost sidecar not found. Run make build-sidecar from the repo, then restart the desktop app.";
}

function claudeDesktopConfigPath(): string {
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "Claude", "claude_desktop_config.json");
  }
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "Claude", "claude_desktop_config.json");
  }
  return path.join(os.homedir(), ".config", "Claude", "claude_desktop_config.json");
}

function vscodeUserMcpConfigPath(): string {
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "Code", "User", "mcp.json");
  }
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "Code", "User", "mcp.json");
  }
  return path.join(os.homedir(), ".config", "Code", "User", "mcp.json");
}

function claudeCodeConfigPath(): string {
  return path.join(os.homedir(), ".claude.json");
}

function codexConfigPath(): string {
  return path.join(os.homedir(), ".codex", "config.toml");
}

function kiroMcpConfigPath(): string {
  return path.join(os.homedir(), ".kiro", "settings", "mcp.json");
}

function copilotCliMcpConfigPath(): string {
  return path.join(os.homedir(), ".copilot", "mcp-config.json");
}

/** Shared sidecar launch params for all MCP clients. */
export function buildMcpServerLaunch(sidecarPath: string, owlPostHome: string): McpServerLaunch {
  const launch: McpServerLaunch = {
    command: sidecarPath,
    args: ["--mcp-stdio"],
  };
  const defaultHome = DEFAULT_OWLPOST_HOME;
  const envHome = String(process.env.OWLPOST_HOME || "").trim();
  if (envHome && envHome !== defaultHome) {
    launch.env = { OWLPOST_HOME: owlPostHome };
  } else if (path.resolve(owlPostHome) !== path.resolve(defaultHome)) {
    launch.env = { OWLPOST_HOME: owlPostHome };
  }
  return launch;
}

function buildMcpServersJson(launch: McpServerLaunch): string {
  const server: Record<string, unknown> = {
    command: launch.command,
    args: launch.args,
  };
  if (launch.env) {
    server.env = launch.env;
  }
  return JSON.stringify({ mcpServers: { owlpost: server } }, null, 2);
}

function buildVsCodeServersJson(launch: McpServerLaunch): string {
  const server: Record<string, unknown> = {
    type: "stdio",
    command: launch.command,
    args: launch.args,
  };
  if (launch.env) {
    server.env = launch.env;
  }
  return JSON.stringify({ servers: { owlpost: server } }, null, 2);
}

function buildCopilotCliJson(launch: McpServerLaunch): string {
  const server: Record<string, unknown> = {
    type: "stdio",
    command: launch.command,
    args: launch.args,
    tools: ["*"],
  };
  if (launch.env) {
    server.env = launch.env;
  }
  return JSON.stringify({ mcpServers: { owlpost: server } }, null, 2);
}

function shellQuote(arg: string): string {
  if (/[\s"'\\$`!#&*;<>?[\]|]/.test(arg)) {
    return `"${arg.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return arg;
}

function buildEnvFlags(launch: McpServerLaunch): string {
  if (!launch.env) return "";
  return Object.entries(launch.env)
    .map(([key, value]) => `--env ${key}=${shellQuote(value)}`)
    .join(" ");
}

function buildClaudeCodeShellCommand(launch: McpServerLaunch): string {
  const envFlags = buildEnvFlags(launch);
  const envPart = envFlags ? `${envFlags} ` : "";
  if (process.platform === "win32") {
    const sidecarQuoted = shellQuote(launch.command);
    return `claude mcp add --transport stdio --scope user owlpost ${envPart}-- cmd /c ${sidecarQuoted} --mcp-stdio`.trim();
  }
  const sidecarQuoted = shellQuote(launch.command);
  return `claude mcp add --transport stdio --scope user owlpost ${envPart}-- ${sidecarQuoted} --mcp-stdio`.trim();
}

function buildCodexShellCommand(launch: McpServerLaunch): string {
  const envFlags = buildEnvFlags(launch);
  const envPart = envFlags ? `${envFlags} ` : "";
  const sidecarQuoted = shellQuote(launch.command);
  return `codex mcp add owlpost ${envPart}-- ${sidecarQuoted} --mcp-stdio`.trim();
}

function copyTextForClient(id: McpClientId, launch: McpServerLaunch): string {
  switch (id) {
    case "cursor":
    case "claude_desktop":
    case "kiro":
      return buildMcpServersJson(launch);
    case "vscode":
      return buildVsCodeServersJson(launch);
    case "copilot_cli":
      return buildCopilotCliJson(launch);
    case "claude_code":
      return buildClaudeCodeShellCommand(launch);
    case "codex":
      return buildCodexShellCommand(launch);
    default:
      return buildMcpServersJson(launch);
  }
}

/** Build per-client MCP setup entries (extensible — add new clients here). */
export function buildMcpClientSetups(input: {
  sidecarPath: string;
  owlPostHome: string;
}): McpClientSetup[] {
  const launch = buildMcpServerLaunch(input.sidecarPath, input.owlPostHome);
  return MCP_CLIENT_META.map((meta) => ({
    id: meta.id,
    label: meta.label,
    configPath: meta.configPath(),
    copyKind: meta.copyKind,
    copyText: copyTextForClient(meta.id, launch),
    mergeObjectKey: meta.mergeObjectKey,
    reloadHint: meta.reloadHint,
  }));
}

function emptyClients(): McpClientSetup[] {
  return MCP_CLIENT_META.map((meta) => ({
    id: meta.id,
    label: meta.label,
    configPath: meta.configPath(),
    copyKind: meta.copyKind,
    copyText: "",
    mergeObjectKey: meta.mergeObjectKey,
    reloadHint: meta.reloadHint,
  }));
}

/** Build MCP setup payload for Settings copy-to-clipboard (testable with injected paths). */
export function buildMcpSetup(input: BuildMcpSetupInput): McpSetupResult {
  const sidecarPath = input.sidecarPath;
  const owlPostHome = input.owlPostHome;

  if (!sidecarPath) {
    return {
      sidecarPath: null,
      sidecarAvailable: false,
      owlPostHome,
      clients: emptyClients(),
      errorMessage: sidecarUnavailableMessage(input.isPackaged),
    };
  }

  return {
    sidecarPath,
    sidecarAvailable: true,
    owlPostHome,
    clients: buildMcpClientSetups({ sidecarPath, owlPostHome }),
  };
}

/** Resolve live paths from the running desktop app. */
export function getMcpSetup(): McpSetupResult {
  return buildMcpSetup({
    sidecarPath: getSidecarBinaryPath(),
    owlPostHome: defaultOwlPostHome(),
    isPackaged: app.isPackaged,
  });
}
