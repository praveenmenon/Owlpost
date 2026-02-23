import React from 'react';
import { ChevronDown, Folder, Check } from 'lucide-react';
import { cn } from '../../lib/cn';

// Same gRPC method type SVG icons as in Sidebar.tsx (app)
const iconClass = 'flex-shrink-0 w-6 h-6';
const ArrowRightLeftIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={iconClass} aria-hidden><path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/></svg>
);
const FlatRightDottedLeftIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={iconClass} aria-hidden><path d="M11 17H9"/><path d="M16 17h-2"/><path d="m16 3 4 4-4 4"/><path d="M20 17h-1.5"/><path d="M20 7H4"/><path d="M6 17H4"/><path d="m8 21-4-4 4-4"/></svg>
);
const DottedRightFlatLeftIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={iconClass} aria-hidden><path d="M11 7H9"/><path d="m16 3 4 4-4 4"/><path d="M16 7h-2"/><path d="M20 7h-1.5"/><path d="M4 17h16"/><path d="M6 7H4"/><path d="m8 21-4-4 4-4"/></svg>
);
const DottedBidirectionalIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={iconClass} aria-hidden><path d="M 11 17 L 9 17"/><path d="M 16 17 L 14 17"/><path d="M 20 17 L 18.5 17"/><path d="M 6 17 L 4 17"/><path d="M11 7H9"/><path d="m16 3 4 4-4 4"/><path d="M16 7h-2"/><path d="M20 7h-1.5"/><path d="M6 7H4"/><path d="m8 21-4-4 4-4"/></svg>
);

type GrpcMethodType = 'UNARY' | 'SERVER_STREAMING' | 'CLIENT_STREAMING' | 'BIDI_STREAMING';

function getGrpcMethodTypeIconColorClass(methodType: GrpcMethodType): string {
  switch (methodType) {
    case 'UNARY': return 'text-grpc-unary';
    case 'SERVER_STREAMING': return 'text-grpc-server-stream';
    case 'CLIENT_STREAMING': return 'text-grpc-client-stream';
    case 'BIDI_STREAMING': return 'text-grpc-bidi';
    default: return 'text-fg';
  }
}

const MethodTypeIcon: React.FC<{ methodType: GrpcMethodType; className?: string; size?: number }> = ({ methodType, className, size = 24 }) => {
  const wrapperClass = cn('inline-flex flex-shrink-0 items-center justify-center', getGrpcMethodTypeIconColorClass(methodType), className);
  switch (methodType) {
    case 'UNARY':
      return <span className={wrapperClass} style={{ width: size, height: size }}><ArrowRightLeftIcon /></span>;
    case 'SERVER_STREAMING':
      return <span className={wrapperClass} style={{ width: size, height: size }}><FlatRightDottedLeftIcon /></span>;
    case 'CLIENT_STREAMING':
      return <span className={wrapperClass} style={{ width: size, height: size }}><DottedRightFlatLeftIcon /></span>;
    case 'BIDI_STREAMING':
      return <span className={wrapperClass} style={{ width: size, height: size }}><DottedBidirectionalIcon /></span>;
    default:
      return null;
  }
};

const grpcMethods: { name: string; methodType: GrpcMethodType }[] = [
  { name: 'UnaryEcho', methodType: 'UNARY' },
  { name: 'ServerStreamEcho', methodType: 'SERVER_STREAMING' },
  { name: 'ClientStreamEcho', methodType: 'CLIENT_STREAMING' },
  { name: 'BidiStreamEcho', methodType: 'BIDI_STREAMING' },
  { name: 'BidiStreamPaymentMethod', methodType: 'BIDI_STREAMING' },
  { name: 'ResultDemo', methodType: 'UNARY' },
];

const activeIndex = 3; // BidiStreamEcho selected

const httpRequests = [
  { method: 'GET', name: 'Get User' },
  { method: 'POST', name: 'Create Item' },
];

function getHttpPillClass(method: string) {
  const m = method.toUpperCase();
  if (m === 'GET') return 'bg-success/15 text-success-fg border border-success/15';
  if (m === 'POST') return 'bg-info/15 text-info-fg border border-info/15';
  return 'bg-card text-muted border border-border';
}

export const GrpcSidebarSection: React.FC = () => {
  return (
    <section id="grpc-sidebar" className="py-24 px-8" style={{ background: '#111113', borderTop: '1px solid #27272a' }}>
      <div className="mx-auto max-w-[1200px]">
        <div className="grid grid-cols-1 md:grid-cols-[1fr_1.2fr] gap-12 items-center">
          {/* Left column — copy */}
          <div>
            <h2
              className="text-[2.75rem] font-extrabold mb-4 tracking-[-0.02em]"
              style={{ fontSize: 'clamp(2rem, 5vw, 2.75rem)' }}
            >
              Your gRPC methods. Right there.
            </h2>
            <p className="text-[1.15rem] text-[#a1a1aa] mb-8 leading-relaxed">
              Upload a .proto and every gRPC service method appears in the sidebar automatically. Each method is labeled with its type so you always know what you're calling. Click any to run it instantly, no configuration needed.
            </p>
            <div className="space-y-3">
              <p className="text-[0.9rem] font-semibold text-[#a1a1aa] mb-2">Type indicators</p>
              <ul className="space-y-2 text-[0.95rem] text-[#a1a1aa]">
                <li className="flex items-center gap-2">
                  <MethodTypeIcon methodType="UNARY" size={22} />
                  <span>Unary</span>
                </li>
                <li className="flex items-center gap-2">
                  <MethodTypeIcon methodType="SERVER_STREAMING" size={22} />
                  <span>Server Streaming</span>
                </li>
                <li className="flex items-center gap-2">
                  <MethodTypeIcon methodType="CLIENT_STREAMING" size={22} />
                  <span>Client Streaming</span>
                </li>
                <li className="flex items-center gap-2">
                  <MethodTypeIcon methodType="BIDI_STREAMING" size={22} />
                  <span>Bidirectional</span>
                </li>
              </ul>
            </div>
          </div>

          {/* Right column — UI illustration */}
          <div
            className="rounded-xl overflow-hidden border border-[#27272a]"
            style={{ background: '#1c1c1f' }}
          >
            {/* Window title bar with traffic lights */}
            <div className="flex items-center gap-2 px-3 py-2 border-b border-[#27272a]" style={{ background: '#161618' }}>
              <div className="flex gap-1.5">
                <span className="w-3 h-3 rounded-full border border-[#27272a]" style={{ background: '#3f3f46' }} />
                <span className="w-3 h-3 rounded-full border border-[#27272a]" style={{ background: '#3f3f46' }} />
                <span className="w-3 h-3 rounded-full border border-[#27272a]" style={{ background: '#3f3f46' }} />
              </div>
            </div>

            {/* Proto compiled status bar */}
            <div className="flex items-center gap-2 px-3 py-2 border-b border-[#27272a]" style={{ background: '#161618' }}>
              <Check className="w-4 h-4 flex-shrink-0" style={{ color: '#22c55e' }} />
              <span className="text-[0.8rem] text-[#a1a1aa]">1 .proto compiled and registered</span>
            </div>

            {/* Sidebar content */}
            <div className="p-2" style={{ background: '#161618' }}>
              {/* Collection header */}
              <div className="flex items-center gap-2 p-2 rounded-md border border-[#27272a]" style={{ background: 'rgba(34, 167, 242, 0.06)' }}>
                <ChevronDown className="h-4 w-4 text-[#a1a1aa] flex-shrink-0" />
                <Folder className="h-4 w-4 text-[#a1a1aa] flex-shrink-0" />
                <span className="text-sm font-medium truncate min-w-0">RPC Collection</span>
                <span className="text-xs text-[#a1a1aa] px-2 py-1 rounded-full border border-[#27272a] flex-shrink-0">6</span>
              </div>

              {/* gRPC methods list */}
              <div className="ml-4 mt-1 space-y-0">
                {grpcMethods.map((rpc, idx) => (
                  <div
                    key={rpc.name}
                    className={cn(
                      'flex items-center gap-2 rounded-md py-1.5 pr-2 min-h-[32px]',
                      idx === activeIndex ? 'bg-accent/10' : ''
                    )}
                  >
                    <div className="relative w-4 shrink-0">
                      <div className={cn('absolute left-1/2 top-0 w-px bg-[#27272a]', idx === grpcMethods.length - 1 ? 'bottom-1/2' : 'bottom-0')} />
                      <div className="absolute left-1/2 top-1/2 w-2 h-px bg-[#27272a] -translate-x-1/2 -translate-y-1/2" />
                    </div>
                    <div className="flex items-center justify-between gap-2 flex-1 min-w-0">
                      <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                        <span className="inline-flex items-center justify-center px-2 py-0.5 rounded text-[10px] font-semibold tracking-wide w-[50px] flex-shrink-0 bg-grpc/25 text-grpc border border-grpc/40">
                          gRPC
                        </span>
                        <span className={cn('text-sm truncate min-w-0', idx === activeIndex ? 'text-fg' : 'text-[#a1a1aa]')}>
                          {rpc.name}
                        </span>
                      </div>
                      <MethodTypeIcon methodType={rpc.methodType} className="flex-shrink-0" />
                    </div>
                  </div>
                ))}
              </div>

              {/* Divider */}
              <div className="my-2 mx-4 border-t border-[#27272a]" />

              {/* HTTP requests — de-emphasized */}
              <div className="ml-4 space-y-0">
                {httpRequests.map((req) => (
                  <div key={req.name} className="flex items-center gap-2 rounded-md py-1.5 pr-2 min-h-[32px]">
                    <div className="relative w-4 shrink-0">
                      <div className="absolute left-1/2 top-1/2 w-2 h-px bg-[#27272a] -translate-x-1/2 -translate-y-1/2" />
                    </div>
                    <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                      <span className={cn('inline-flex items-center justify-center px-2 py-0.5 rounded text-[10px] font-semibold w-[50px] flex-shrink-0', getHttpPillClass(req.method))}>
                        {req.method}
                      </span>
                      <span className="text-sm truncate min-w-0 text-[#71717a]">{req.name}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
