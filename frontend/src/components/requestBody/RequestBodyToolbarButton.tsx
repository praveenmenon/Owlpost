import React from 'react';
import { Tooltip } from '../Tooltip';
import {
  requestBodyToolbarButtonClass,
  type RequestBodyToolbarButtonVariant,
} from './requestBodyToolbarButtonClass';

type RequestBodyToolbarButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  tooltip?: string;
  variant?: RequestBodyToolbarButtonVariant;
};

export const RequestBodyToolbarButton: React.FC<RequestBodyToolbarButtonProps> = ({
  tooltip,
  variant = 'default',
  className,
  children,
  ...buttonProps
}) => {
  const button = (
    <button
      type="button"
      {...buttonProps}
      className={requestBodyToolbarButtonClass(variant, className)}
    >
      {children}
    </button>
  );

  return tooltip ? <Tooltip content={tooltip}>{button}</Tooltip> : button;
};
