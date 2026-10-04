import React, { useState } from 'react';
import { Copy, Check } from 'lucide-react';
import clsx from 'clsx';

interface CopyValueButtonProps {
  value: any;
  className?: string;
}

export const CopyValueButton: React.FC<CopyValueButtonProps> = ({ value, className }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    
    try {
      let textToCopy: string;
      if (typeof value === 'object' && value !== null) {
        textToCopy = JSON.stringify(value, null, 2);
      } else {
        textToCopy = String(value);
      }
      
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy to clipboard:', err);
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={clsx(
        'opacity-0 group-hover:opacity-100 transition-opacity ml-2 p-1 rounded-sm hover:bg-accent/10 text-muted hover:text-fg',
        className
      )}
      aria-label="Copy value"
      title={copied ? 'Copied!' : 'Copy value'}
    >
      {copied ? (
        <Check className="h-3 w-3 text-success-fg" />
      ) : (
        <Copy className="h-3 w-3" />
      )}
    </button>
  );
};
