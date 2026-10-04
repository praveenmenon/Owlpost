import React from 'react';
import { cn } from '../../lib/cn';
import type { HttpBodyMode } from '../../lib/types';
import { requestBodyToolbarButtonClass } from './requestBodyToolbarButtonClass';

const OPTIONS: { value: HttpBodyMode; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'json', label: 'JSON' },
  { value: 'protobuf', label: 'Protobuf' },
];

type HttpBodyModeSelectorProps = {
  value: HttpBodyMode;
  onChange: (mode: HttpBodyMode) => void;
  disabled?: boolean;
};

export const HttpBodyModeSelector: React.FC<HttpBodyModeSelectorProps> = ({
  value,
  onChange,
  disabled = false,
}) => (
  <div
    className="inline-flex items-center gap-1 rounded-md border border-border bg-bg/20 p-0.5 flex-shrink-0"
    role="radiogroup"
    aria-label="Request body mode"
  >
    {OPTIONS.map((opt) => {
      const selected = value === opt.value;
      return (
        <button
          key={opt.value}
          type="button"
          role="radio"
          aria-checked={selected}
          disabled={disabled}
          onClick={() => onChange(opt.value)}
          className={cn(
            requestBodyToolbarButtonClass(selected ? 'active' : 'default'),
            'border-0 shadow-none px-2.5 py-1 font-medium',
            !selected && 'bg-transparent hover:bg-accent/5',
            disabled && 'opacity-50 cursor-not-allowed',
          )}
        >
          {opt.label}
        </button>
      );
    })}
  </div>
);
