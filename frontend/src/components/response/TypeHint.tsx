import React from 'react';
import clsx from 'clsx';
import type { FieldSchemaMeta } from '../../lib/types';

interface TypeHintProps {
  protoField?: FieldSchemaMeta;
  protoType?: string;
  className?: string;
}

export const TypeHint: React.FC<TypeHintProps> = ({ protoField, protoType, className }) => {
  if (!protoField && !protoType) return null;

  const isMessage = !!protoField?.messageFqmn;
  const isEnum = !!protoField?.enum;
  const isPrimitive = !isMessage && !isEnum;

  // Determine display type - prioritize protoType (which may have been processed)
  // then check for message/enum, then fall back to kind
  let displayType = protoType || protoField?.kind || '';
  
  if (isMessage && protoField?.messageFqmn) {
    // Extract short name from FQMN
    const parts = protoField.messageFqmn.split('.');
    displayType = parts[parts.length - 1] || protoField.messageFqmn;
  } else if (isEnum && protoField?.enum?.name) {
    displayType = protoField.enum.name;
  } else if (!displayType && protoField?.kind) {
    // Fallback to kind if protoType wasn't set
    displayType = protoField.kind;
  }

  return (
    <span
      className={clsx(
        'text-xs ml-3 px-1.5 py-0.5 rounded-sm font-mono',
        isMessage && 'text-json-oneof bg-json-oneof/10',
        isEnum && 'text-info bg-info/10',
        isPrimitive && 'text-muted bg-card/50',
        className
      )}
    >
      {displayType}
    </span>
  );
};
