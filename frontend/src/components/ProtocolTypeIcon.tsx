import clsx from 'clsx';
import type { RequestTransport } from '../lib/types';

type ProtocolTypeIconProps = {
  transport: RequestTransport;
  className?: string;
};

/** Read-only protocol label for saved or catalog-locked requests (not interactive). */
export function ProtocolTypeIcon({ transport, className }: ProtocolTypeIconProps) {
  const isGrpc = transport === 'grpc';
  const label = isGrpc ? 'gRPC request' : 'HTTP request';

  return (
    <span
      className={clsx(
        'inline-flex items-center text-sm font-semibold tracking-wide select-none',
        isGrpc ? 'text-grpc' : 'text-info',
        className,
      )}
      role="img"
      aria-label={label}
    >
      {isGrpc ? 'gRPC' : 'HTTP'}
    </span>
  );
}
