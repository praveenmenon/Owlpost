import React from 'react';
import {
  MonitorPlay,
  ArrowUpRight,
  ArrowDownLeft,
  MonitorX,
  Copy,
  ChevronRight,
} from 'lucide-react';

export const GrpcStreamingSection: React.FC = () => {
  return (
    <section id="grpc-streaming" className="py-24 px-8">
      <div className="mx-auto max-w-[1200px]">
        <div className="grid grid-cols-1 md:grid-cols-[1fr_1.2fr] gap-12 items-center">
          {/* Left column — copy */}
          <div>
            <h2
              className="text-[2.75rem] font-extrabold mb-4 tracking-[-0.02em]"
              style={{ fontSize: 'clamp(2rem, 5vw, 2.75rem)' }}
            >
              Watch your stream live.
            </h2>
            <p className="text-[1.15rem] text-[#a1a1aa] leading-relaxed">
              Sent and received messages appear in a unified timeline as they happen. gRPC status, timestamps, and raw proto bytes are all in one place. No switching tabs to correlate request and response.
            </p>
          </div>

          {/* Right column — streaming timeline UI illustration */}
          <div
            className="rounded-xl overflow-hidden border border-[#27272a]"
            style={{ background: '#1c1c1f' }}
          >
            {/* Window title bar */}
            <div
              className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[#27272a]"
              style={{ background: '#161618' }}
            >
              <div className="flex items-center gap-2 min-w-0">
                <div className="flex gap-1.5 flex-shrink-0">
                  <span className="w-3 h-3 rounded-full border border-[#27272a]" style={{ background: '#3f3f46' }} />
                  <span className="w-3 h-3 rounded-full border border-[#27272a]" style={{ background: '#3f3f46' }} />
                  <span className="w-3 h-3 rounded-full border border-[#27272a]" style={{ background: '#3f3f46' }} />
                </div>
                <span className="text-sm font-medium truncate min-w-0">BidiStreamEcho</span>
                <span className="text-xs text-[#71717a] truncate min-w-0">rpctest.EchoService/BidiStreamEcho</span>
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                <span className="w-2 h-2 rounded-full animate-pulse" style={{ background: '#22c55e' }} />
                <span className="text-xs font-medium text-[#a1a1aa]">Streaming</span>
              </div>
            </div>

            {/* Breadcrumb bar */}
            <div className="flex items-center gap-1.5 px-3 py-2 border-b border-[#27272a] flex-wrap" style={{ background: '#161618' }}>
              <span className="text-xs text-[#a1a1aa]">echo.proto</span>
              <ChevronRight className="w-3.5 h-3.5 text-[#71717a]" />
              <span className="text-xs text-[#a1a1aa]">EchoService</span>
              <ChevronRight className="w-3.5 h-3.5 text-[#71717a]" />
              <span className="text-xs text-[#a1a1aa]">BidiStreamEcho</span>
              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-semibold bg-grpc-bidi/25 text-grpc-bidi-fg border border-grpc-bidi/40 ml-1">
                BIDI STREAMING
              </span>
            </div>

            {/* Timeline */}
            <div className="p-3 space-y-1" style={{ background: '#1c1c1f' }}>
              {/* Stream opened */}
              <div className="flex items-start gap-2 rounded-md px-3 py-2 bg-[#161618] border border-[#27272a]">
                <MonitorPlay className="w-4 h-4 text-[#a1a1aa] flex-shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-fg">Stream opened</p>
                  <p className="text-xs text-[#71717a] mt-0.5">Stream ID: bidi-1771802579209-3</p>
                </div>
                <span className="text-xs text-[#71717a] tabular-nums flex-shrink-0">15:22:59</span>
              </div>

              {/* Message sent */}
              <div className="flex items-start gap-2 rounded-md px-3 py-2 bg-[#161618] border border-[#27272a]">
                <ArrowUpRight className="w-4 h-4 text-[#22c55e] flex-shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-fg mb-row">Message sent</p>
                  <pre className="text-[11px] font-mono text-[#a1a1aa] bg-[#0a0a0b] rounded border border-[#27272a] p-2 overflow-x-auto">
{`1 rpctest.EchoRequest {
2   "payload": "tests",
3   "message_id": "3425467",
4   "correlation_id": "correlation_3425467"
5 }`}
                  </pre>
                </div>
                <div className="flex flex-col items-end gap-1 flex-shrink-0">
                  <span className="text-xs text-[#71717a] tabular-nums">15:23:13</span>
                  <button type="button" className="p-1 rounded text-[#71717a] hover:text-fg hover:bg-[#27272a] transition-colors" aria-label="Copy">
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Message received */}
              <div className="flex items-start gap-2 rounded-md px-3 py-2 bg-[#161618] border border-[#27272a]">
                <ArrowDownLeft className="w-4 h-4 text-[#f97316] flex-shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-fg mb-row">Message received</p>
                  <pre className="text-[11px] font-mono text-[#a1a1aa] bg-[#0a0a0b] rounded border border-[#27272a] p-2 overflow-x-auto">
{`1 rpctest.EchoResponse {
2   "messageId": "3425467",
3   "payload": "tests",
4   "correlationId": "correlation_3425467"
5 }`}
                  </pre>
                </div>
                <div className="flex flex-col items-end gap-1 flex-shrink-0">
                  <span className="text-xs text-[#71717a] tabular-nums">15:23:13</span>
                  <button type="button" className="p-1 rounded text-[#71717a] hover:text-fg hover:bg-[#27272a] transition-colors" aria-label="Copy">
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Faded pair — ongoing stream */}
              <div className="flex items-start gap-2 rounded-md px-3 py-2 bg-[#161618] border border-[#27272a] opacity-60">
                <ArrowUpRight className="w-4 h-4 text-[#22c55e] flex-shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-fg">Message sent</p>
                  <p className="text-xs text-[#71717a] truncate mt-0.5">{"{ \"payload\": \"…\" }"}</p>
                </div>
                <span className="text-xs text-[#71717a] tabular-nums flex-shrink-0">15:23:18</span>
              </div>
              <div className="flex items-start gap-2 rounded-md px-3 py-2 bg-[#161618] border border-[#27272a] opacity-60">
                <ArrowDownLeft className="w-4 h-4 text-[#f97316] flex-shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-fg">Message received</p>
                  <p className="text-xs text-[#71717a] truncate mt-0.5">{"{ \"messageId\": \"…\" }"}</p>
                </div>
                <span className="text-xs text-[#71717a] tabular-nums flex-shrink-0">15:23:18</span>
              </div>

              {/* Stream ended — collapsed */}
              <div className="flex items-center gap-2 rounded-md px-3 py-2 bg-[#161618] border border-[#27272a]">
                <ChevronRight className="w-4 h-4 text-[#71717a] flex-shrink-0" />
                <MonitorX className="w-4 h-4 text-[#71717a] flex-shrink-0" />
                <span className="text-sm text-[#a1a1aa]">Stream ended</span>
                <span className="text-xs text-[#71717a] tabular-nums ml-auto">15:23:22</span>
              </div>
            </div>

            {/* Bottom action bar */}
            <div className="flex items-center gap-2 px-3 py-2 border-t border-[#27272a]" style={{ background: '#161618' }}>
              <button
                type="button"
                aria-label="End current stream"
                className="inline-flex items-center justify-center px-3 py-1.5 text-sm font-medium rounded-md border border-[#27272a] text-fg hover:bg-[#27272a]/50 transition-colors"
              >
                End Stream
              </button>
              <button
                type="button"
                aria-label="Send message on current stream"
                className="inline-flex items-center justify-center px-3 py-1.5 text-sm font-medium rounded-md border border-[#27272a] text-fg hover:bg-[#27272a]/50 transition-colors"
              >
                Send Message
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
