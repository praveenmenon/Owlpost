import React from 'react';
import { homeSectionClass } from './homeSection';
import { CollectionsProtoAnimation } from './CollectionsProtoAnimation';
import { MoreDetailsLink } from './MoreDetailsLink';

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

const MethodTypeIcon: React.FC<{ methodType: GrpcMethodType; size?: number }> = ({ methodType, size = 24 }) => {
  const wrapperClass = `inline-flex flex-shrink-0 items-center justify-center ${getGrpcMethodTypeIconColorClass(methodType)}`;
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

export const GrpcSidebarSection: React.FC = () => {
  return (
    <section
      id="features"
      className={`scroll-mt-[88px] px-8 py-24 ${homeSectionClass('left')}`}
    >
      <div className="mx-auto max-w-[1200px]">
        <div className="grid grid-cols-1 items-center gap-12 md:grid-cols-[1fr_1.2fr]">
          {/* Left column — copy */}
          <div>
            <h2 className="mb-4">
              Your gRPC methods. Right there.
            </h2>
            <p className="text-[1.15rem] text-[#a1a1aa] mb-2 leading-relaxed">
              Upload a .proto and every gRPC service method appears in the sidebar automatically. Each method is labeled with its type so you always know what you're calling. Click any to run it instantly, no configuration needed.
            </p>
            <MoreDetailsLink />
            <div className="mt-6 space-y-3">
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

          {/* Right column — collections/proto discovery animation */}
          <CollectionsProtoAnimation />
        </div>
      </div>
    </section>
  );
};
