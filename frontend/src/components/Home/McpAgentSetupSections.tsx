import React from 'react';
import { AlertCircle } from 'lucide-react';
import { DocsProseSection } from './DocsSectionShells';

export const MCP_AGENT_SETUP_IDS = {
  intro: 'mcp-agent-setup',
  cursor: 'mcp-setup-cursor',
  claudeDesktop: 'mcp-setup-claude-desktop',
  vscode: 'mcp-setup-vscode',
  claudeCode: 'mcp-setup-claude-code',
  codex: 'mcp-setup-codex',
  kiro: 'mcp-setup-kiro',
  copilotCli: 'mcp-setup-copilot-cli',
} as const;

/** Single nav entry — per-client anchors stay for deep links. */
export const MCP_AGENT_NAV_ITEMS = [{ id: MCP_AGENT_SETUP_IDS.intro, label: 'Agent setup' }] as const;

type AgentGuide = {
  id: string;
  name: string;
  copyKind: 'json' | 'shell';
  steps: string[];
  note?: string;
};

const AGENT_GUIDES: AgentGuide[] = [
  {
    id: MCP_AGENT_SETUP_IDS.cursor,
    name: 'Cursor',
    copyKind: 'json',
    steps: [
      'Settings → AI agent → Cursor → copy config.',
      'Paste into the config file path shown in Settings (merge if you already have other MCP servers).',
      'Reload MCP in Cursor (Settings → Tools & MCP) and enable owlpost.',
    ],
  },
  {
    id: MCP_AGENT_SETUP_IDS.claudeDesktop,
    name: 'Claude Desktop',
    copyKind: 'json',
    steps: [
      'Settings → AI agent → Claude Desktop → copy config.',
      'Paste into the config file path shown in Settings (merge into existing mcpServers).',
      'Quit and restart Claude Desktop completely.',
    ],
    note: 'Unlike Cursor, a full app restart is usually required — reload alone may not pick up new servers.',
  },
  {
    id: MCP_AGENT_SETUP_IDS.vscode,
    name: 'VS Code',
    copyKind: 'json',
    steps: [
      'Settings → AI agent → VS Code → copy config.',
      'Paste into the config file path shown in Settings (merge under servers, not mcpServers).',
      'Reload MCP (Command Palette → MCP: List Servers) or restart VS Code.',
    ],
    note: 'Always copy the VS Code config from Settings — Cursor/Claude JSON uses a different top-level key and will not work.',
  },
  {
    id: MCP_AGENT_SETUP_IDS.claudeCode,
    name: 'Claude Code',
    copyKind: 'shell',
    steps: [
      'Settings → AI agent → Claude Code → copy command.',
      'Run the command in your terminal.',
      'Verify with claude mcp list or /mcp inside a Claude Code session.',
    ],
  },
  {
    id: MCP_AGENT_SETUP_IDS.codex,
    name: 'Codex',
    copyKind: 'shell',
    steps: [
      'Settings → AI agent → Codex → copy command.',
      'Run the command in your terminal.',
      'Verify with codex mcp list or /mcp in the Codex TUI.',
    ],
  },
  {
    id: MCP_AGENT_SETUP_IDS.kiro,
    name: 'Kiro',
    copyKind: 'json',
    steps: [
      'Settings → AI agent → Kiro → copy config.',
      'Paste into the config file path shown in Settings (merge if needed).',
      'Enable MCP in Kiro Settings if needed, then reload servers or restart Kiro.',
    ],
  },
  {
    id: MCP_AGENT_SETUP_IDS.copilotCli,
    name: 'Copilot CLI',
    copyKind: 'json',
    steps: [
      'Settings → AI agent → Copilot CLI → copy config.',
      'Paste into the config file path shown in Settings (merge under mcpServers).',
      'Start or restart a copilot session and run /mcp to confirm owlpost is connected.',
    ],
    note: 'Use the Settings-generated JSON as-is — it includes the fields Copilot CLI needs to expose all owlpost tools.',
  },
];

function AgentBlock({ guide }: { guide: AgentGuide }) {
  return (
    <div id={guide.id} className="scroll-mt-24 pt-6 first:pt-0 border-t border-border/50 first:border-0">
      <h4 className="text-base font-semibold text-fg mb-2">{guide.name}</h4>
      <ol className="list-decimal pl-5 space-y-1.5 text-sm text-muted">
        {guide.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      {guide.note && <p className="text-sm text-muted mt-2">{guide.note}</p>}
    </div>
  );
}

interface McpAgentSetupSectionsProps {
  isDesktop?: boolean;
}

export const McpAgentSetupSections: React.FC<McpAgentSetupSectionsProps> = ({ isDesktop }) => {
  return (
    <DocsProseSection id={MCP_AGENT_SETUP_IDS.intro} title="Agent setup">
      {isDesktop ? (
        <p className="text-muted mb-4">
          Everything you need is in <strong className="text-fg">Settings → AI agent</strong>: pick your agent, copy
          the config or command, and follow the three steps shown there. The copy includes your machine&apos;s sidecar
          path and config file location — you don&apos;t need to edit paths manually.
        </p>
      ) : (
        <p className="text-muted mb-4">
          Install and open <strong className="text-fg">OwlPost desktop</strong>, then go to{' '}
          <strong className="text-fg">Settings → AI agent</strong> to copy a ready-to-paste config or command for your
          agent.
        </p>
      )}

      <p className="text-sm font-medium text-fg mb-2">Every agent — same flow</p>
      <ol className="list-decimal pl-5 space-y-1.5 text-sm text-muted mb-4">
        <li>
          <strong className="text-fg">Copy</strong> from Settings → AI agent (select your agent from the dropdown).
        </li>
        <li>
          <strong className="text-fg">Paste or run</strong> — JSON clients: paste into the file path shown in Settings;
          CLI clients: run the copied command in a terminal.
        </li>
        <li>
          <strong className="text-fg">Reload</strong> using the hint shown in Settings (e.g. restart app, reload MCP
          panel, or run /mcp).
        </li>
      </ol>

      <div className="flex gap-3 p-3 rounded-lg border border-warning/30 bg-warning/10 text-sm text-fg mb-4">
        <AlertCircle className="h-4 w-4 text-warning-fg flex-shrink-0 mt-0.5" />
        <p>
          Already use other MCP servers? Merge the <code className="text-xs font-mono">owlpost</code> entry into your
          existing config — don&apos;t replace the whole file. Settings shows which object to merge into.
        </p>
      </div>

      <p className="text-sm text-muted mb-6">
        Keep <strong className="text-fg">OwlPost open</strong> while using MCP so the env bridge can resolve{' '}
        <code className="text-xs font-mono">{'{{variables}}'}</code>. No API key is required.
      </p>

      <p className="text-sm font-medium text-fg mb-1">By agent</p>
      <p className="text-sm text-muted mb-2">
        Pick the section for your client. Each repeats the Settings flow with any client-specific note.
      </p>

      <div className="space-y-0">
        {AGENT_GUIDES.map((guide) => (
          <AgentBlock key={guide.id} guide={guide} />
        ))}
      </div>
    </DocsProseSection>
  );
};
