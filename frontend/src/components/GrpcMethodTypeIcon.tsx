import React from 'react';
import { cn } from '../lib/cn';

const iconClass = 'flex-shrink-0 w-full h-full';

const ArrowRightLeftIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={iconClass} aria-hidden>
    <path d="m16 3 4 4-4 4" />
    <path d="M20 7H4" />
    <path d="m8 21-4-4 4-4" />
    <path d="M4 17h16" />
  </svg>
);
const FlatRightDottedLeftIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={iconClass} aria-hidden>
    <path d="M11 17H9" />
    <path d="M16 17h-2" />
    <path d="m16 3 4 4-4 4" />
    <path d="M20 17h-1.5" />
    <path d="M20 7H4" />
    <path d="M6 17H4" />
    <path d="m8 21-4-4 4-4" />
  </svg>
);
const DottedRightFlatLeftIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={iconClass} aria-hidden>
    <path d="M11 7H9" />
    <path d="m16 3 4 4-4 4" />
    <path d="M16 7h-2" />
    <path d="M20 7h-1.5" />
    <path d="M4 17h16" />
    <path d="M6 7H4" />
    <path d="m8 21-4-4 4-4" />
  </svg>
);
const DottedBidirectionalIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={iconClass} aria-hidden>
    <path d="M 11 17 L 9 17" />
    <path d="M 16 17 L 14 17" />
    <path d="M 20 17 L 18.5 17" />
    <path d="M 6 17 L 4 17" />
    <path d="M11 7H9" />
    <path d="m16 3 4 4-4 4" />
    <path d="M16 7h-2" />
    <path d="M20 7h-1.5" />
    <path d="M6 7H4" />
    <path d="m8 21-4-4 4-4" />
  </svg>
);

function colorClass(methodType: string): string {
  switch (methodType) {
    case 'UNARY':
      return 'text-grpc-unary';
    case 'SERVER_STREAMING':
      return 'text-grpc-server-stream';
    case 'CLIENT_STREAMING':
      return 'text-grpc-client-stream';
    case 'BIDI_STREAMING':
      return 'text-grpc-bidi';
    default:
      return 'text-fg';
  }
}

/** Call-type icon used in the sidebar and export preview. */
export const GrpcMethodTypeIcon: React.FC<{ methodType: string; size?: number; className?: string }> = ({
  methodType,
  size = 20,
  className,
}) => {
  const wrapperClass = cn(
    'inline-flex flex-shrink-0 items-center justify-center',
    colorClass(methodType),
    className,
  );
  const icon =
    methodType === 'UNARY' ? (
      <ArrowRightLeftIcon />
    ) : methodType === 'SERVER_STREAMING' ? (
      <FlatRightDottedLeftIcon />
    ) : methodType === 'CLIENT_STREAMING' ? (
      <DottedRightFlatLeftIcon />
    ) : methodType === 'BIDI_STREAMING' ? (
      <DottedBidirectionalIcon />
    ) : null;
  if (!icon) return null;
  return (
    <span className={wrapperClass} style={{ width: size, height: size }} aria-hidden>
      {icon}
    </span>
  );
};
