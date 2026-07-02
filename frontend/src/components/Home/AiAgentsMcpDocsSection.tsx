import React from 'react';
import {
  DocsProseSection,
  DocsTroubleItem,
  DocsTroubleSection,
} from './DocsSectionShells';
import { MCP_AGENT_NAV_ITEMS, McpAgentSetupSections } from './McpAgentSetupSections';

interface AiAgentsMcpDocsSectionProps {
  isDesktop?: boolean;
}

export const MCP_SECTION_IDS = {
  overview: 'mcp-overview',
  toolsReference: 'mcp-tools-reference',
  discoverSearch: 'mcp-discover-search',
  examplePrompts: 'mcp-example-prompts',
  readingRunResults: 'mcp-reading-run-results',
  environments: 'mcp-environments',
  troubleshooting: 'mcp-troubleshooting',
} as const;

/** Nav entries for DocsPage sidebar (nested under AI agents). */
export const MCP_NAV_ITEMS = [
  { id: MCP_SECTION_IDS.overview, label: 'Overview' },
  ...MCP_AGENT_NAV_ITEMS,
  { id: MCP_SECTION_IDS.toolsReference, label: 'Tools reference' },
  { id: MCP_SECTION_IDS.discoverSearch, label: 'Discover & search' },
  { id: MCP_SECTION_IDS.examplePrompts, label: 'Example prompts' },
  { id: MCP_SECTION_IDS.readingRunResults, label: 'Reading run results' },
  { id: MCP_SECTION_IDS.environments, label: 'Environments & env bridge' },
  { id: MCP_SECTION_IDS.troubleshooting, label: 'Troubleshooting' },
] as const;

const LIST_REQUESTS_EXAMPLE = `{
  "collectionName": "Sample Collection"
}`;

const RUN_EXAMPLE = `{
  "collectionName": "Sample Collection",
  "requestName": "Get User (Decoded Response)",
  "variables": {}
}`;

const EXAMPLE_PROMPTS = [
  'List my OwlPost collections.',
  'List requests in Sample Collection.',
  'Which requests in Sample Collection are gRPC?',
  'Run Get User (Decoded Response) from Sample Collection.',
  'Smoke-run all requests in Sample Collection and summarize failures.',
];

const TOOLS_ROWS = [
  {
    tool: 'owlpost_list_collections',
    description: 'List local collections with summary metadata.',
    input: 'none',
    output: 'collections[] — name, description, requestCount, httpRequestCount, rpcMethodCount, protosReady, isSample',
    notes: '',
  },
  {
    tool: 'owlpost_list_requests',
    description: 'List saved requests in one collection, including transport and variable state.',
    input: 'collectionName (display name)',
    output:
      'collectionName, requests[] — name, transport, httpMethod, methodType, grpcMethod, url, protoMessage, invocable, invocableReason, requiredVariables[], resolvedVariableNames',
    notes: 'invocable: false for streaming gRPC — those requests cannot be run via MCP.',
  },
  {
    tool: 'owlpost_run_saved_request',
    description: 'Execute one saved request and return a structured run result.',
    input: 'collectionName, requestName, optional variables map (only for names still in requiredVariables)',
    output: 'ok, transport, status, decoded (success only), errorMessage, grpcStatus / grpcStatusName for gRPC',
    notes: '',
  },
  {
    tool: 'owlpost_run_collection',
    description: 'Smoke-run all invocable requests in a collection sequentially.',
    input: 'collectionName, optional shared variables map',
    output: 'results[] per request — requestName, ok, error, nested result',
    notes: 'Use case: collection smoke test after switching environments.',
  },
];

const TROUBLESHOOTING_ITEMS = [
  {
    problem: "Tools don't appear",
    fix: 'Follow the reload hint in Settings → AI agent for your client. Claude Desktop needs a full app restart; Cursor uses Settings → Tools & MCP.',
  },
  {
    problem: 'VS Code: config pasted but server missing',
    fix: 'Make sure you copied the VS Code config from Settings (uses servers, not mcpServers). If MCP sandboxing is enabled, allow filesystem access so the sidecar can run.',
  },
  {
    problem: 'CLI clients (Claude Code, Codex, Copilot CLI)',
    fix: 'Verify with claude mcp list, codex mcp list, or /mcp inside Copilot CLI. If owlpost was registered before, remove it and run the Settings command again.',
  },
  {
    problem: 'Missing variable error',
    fix: 'Keep OwlPost open; call owlpost_list_requests and compare requiredVariables vs resolvedVariableNames.',
  },
  {
    problem: 'gRPC UNAVAILABLE',
    fix: 'Target server or tunnel may be down; check environment values.',
  },
];

export const AiAgentsMcpDocsSection: React.FC<AiAgentsMcpDocsSectionProps> = ({ isDesktop }) => {
  return (
    <section id="ai-agents-mcp" className="scroll-mt-24 mb-14">
      <h2 className="text-2xl font-semibold mb-6">AI agents (MCP)</h2>

      <DocsProseSection id={MCP_SECTION_IDS.overview} title="Overview">
        <p className="text-muted">
          OwlPost desktop exposes a stdio MCP server via the bundled sidecar binary. Agents can list and run saved
          requests from your local workspace (<span className="font-mono text-sm text-fg">~/OwlPost</span>). No API key
          is required — while OwlPost is open, the env bridge supplies environment variables to the sidecar.
        </p>
        <p className="text-muted mt-3">
          Supported clients: Cursor, Claude Desktop, VS Code, Claude Code, Codex, Kiro, and Copilot CLI.
        </p>
      </DocsProseSection>

      <McpAgentSetupSections isDesktop={isDesktop} />

      <DocsProseSection id={MCP_SECTION_IDS.toolsReference} title="Tools reference">
        <p className="text-sm text-muted mb-4">
          All tools use <strong className="text-fg">display names</strong> from the OwlPost UI (not internal ids).
          There is no cross-collection search tool — discover collections and requests with the list tools, then filter
          in your agent chat.
        </p>
        <div className="overflow-x-auto mb-4">
          <table className="w-full text-sm text-left border-collapse">
            <thead>
              <tr className="border-b border-border">
                <th className="py-2 pr-3 font-medium text-fg align-top">Tool</th>
                <th className="py-2 pr-3 font-medium text-fg align-top">Description</th>
                <th className="py-2 pr-3 font-medium text-fg align-top">Input</th>
                <th className="py-2 pr-3 font-medium text-fg align-top">Output</th>
                <th className="py-2 font-medium text-fg align-top">Notes</th>
              </tr>
            </thead>
            <tbody className="text-muted">
              {TOOLS_ROWS.map((row) => (
                <tr key={row.tool} className="border-b border-border/50">
                  <td className="py-3 pr-3 font-mono text-xs text-fg align-top whitespace-nowrap">{row.tool}</td>
                  <td className="py-3 pr-3 align-top">{row.description}</td>
                  <td className="py-3 pr-3 align-top font-mono text-xs">{row.input}</td>
                  <td className="py-3 pr-3 align-top font-mono text-xs">{row.output}</td>
                  <td className="py-3 align-top text-sm">{row.notes || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <p className="text-sm text-muted mb-2">Example owlpost_list_requests input:</p>
            <pre className="p-4 rounded-lg border border-border bg-card text-xs text-fg overflow-x-auto">
              {LIST_REQUESTS_EXAMPLE}
            </pre>
          </div>
          <div>
            <p className="text-sm text-muted mb-2">Example owlpost_run_saved_request input:</p>
            <pre className="p-4 rounded-lg border border-border bg-card text-xs text-fg overflow-x-auto">
              {RUN_EXAMPLE}
            </pre>
          </div>
        </div>
      </DocsProseSection>

      <DocsProseSection id={MCP_SECTION_IDS.discoverSearch} title="Discover & search">
        <p className="text-sm text-muted mb-3">
          OwlPost does not expose full-text search across all collections in one call. Discovery is{' '}
          <strong className="text-fg">list, then filter</strong> in your agent chat.
        </p>
        <ol className="list-decimal pl-5 space-y-3 text-muted">
          <li>
            Ask your agent to call owlpost_list_collections (or &quot;list my OwlPost collections&quot;).
          </li>
          <li>
            Pick a collection by name, or ask the agent to match description / protosReady.
          </li>
          <li>Call owlpost_list_requests with that collectionName.</li>
          <li>
            <strong className="text-fg">Search in chat</strong> — e.g. &quot;show gRPC requests&quot;, &quot;which ones
            use {'{{baseUrl}}'}&quot;, &quot;find Get User&quot; — the agent filters the requests array using:
            <code className="block mt-2 text-xs font-mono text-fg bg-card border border-border rounded-md px-3 py-2">
              name, transport, url, grpcMethod
            </code>
          </li>
          <li>
            Before running, compare requiredVariables vs resolvedVariableNames; pass only missing names in variables.
          </li>
        </ol>
      </DocsProseSection>

      <DocsProseSection id={MCP_SECTION_IDS.examplePrompts} title="Example prompts">
        <p className="text-sm text-muted mb-3">
          Natural-language prompts your agent can turn into tool calls:
        </p>
        <ul className="list-disc pl-5 space-y-1 text-muted">
          {EXAMPLE_PROMPTS.map((prompt) => (
            <li key={prompt} className="text-sm">
              &quot;{prompt}&quot;
            </li>
          ))}
        </ul>
      </DocsProseSection>

      <DocsProseSection id={MCP_SECTION_IDS.readingRunResults} title="Reading run results">
        <ul className="space-y-3 text-muted text-sm">
          <li>
            Prefer ok on run results. On failure, read errorMessage — decoded is empty.
            <code className="block mt-1.5 text-xs font-mono text-fg bg-card border border-border rounded-md px-3 py-2">
              ok, errorMessage, decoded
            </code>
          </li>
          <li>
            For gRPC, use grpcStatus / grpcStatusName. status: 503 means UNAVAILABLE (tunnel or server down), not an HTTP
            response.
            <code className="block mt-1.5 text-xs font-mono text-fg bg-card border border-border rounded-md px-3 py-2">
              grpcStatus, grpcStatusName, status: 503
            </code>
          </li>
          <li>
            If baseUrl (or other vars) appear under resolvedVariableNames from list_requests, you can run with
            &quot;variables&quot;: {'{}'} — the env bridge supplied them.
            <code className="block mt-1.5 text-xs font-mono text-fg bg-card border border-border rounded-md px-3 py-2">
              resolvedVariableNames, list_requests, &quot;variables&quot;: {'{}'}
            </code>
          </li>
          <li>
            Full run-result field reference lives in the repo docs (docs/mcp-claude-desktop.md).
          </li>
        </ul>
      </DocsProseSection>

      <DocsProseSection id={MCP_SECTION_IDS.environments} title="Environments & env bridge">
        <p className="text-muted mb-3">
          The desktop app syncs your <strong className="text-fg">active environment</strong> to disk so the headless MCP
          sidecar resolves variables the same way the UI does when you click Send.
        </p>
        <ol className="list-decimal pl-5 space-y-2 text-muted mb-3">
          <li>
            OwlPost writes a pointer (<span className="font-mono text-xs">~/OwlPost/mcp-bridge.json</span>) and a
            secrets snapshot under your local user data directory.
          </li>
          <li>The MCP sidecar reads the pointer on each tool call and loads the snapshot.</li>
          <li>
            <strong className="text-fg">Keep OwlPost open</strong> while using MCP so the active env stays in sync.
            Re-open OwlPost after editing environments.
          </li>
        </ol>
      </DocsProseSection>

      <DocsTroubleSection id={MCP_SECTION_IDS.troubleshooting} title="Troubleshooting">
        {TROUBLESHOOTING_ITEMS.map((item) => (
          <DocsTroubleItem key={item.problem} problem={item.problem} fix={item.fix} />
        ))}
      </DocsTroubleSection>
    </section>
  );
};
