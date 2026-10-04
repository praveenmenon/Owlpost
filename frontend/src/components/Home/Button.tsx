import React from 'react';
import { Link } from 'react-router-dom';
import { cn } from '../../lib/cn';

type Variant = 'primary' | 'secondary' | 'tertiary';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  as?: 'button' | 'a' | typeof Link;
  href?: string;
  to?: string;
  prefetch?: boolean; // future use
}

export const Button: React.FC<ButtonProps> = ({ variant = 'primary', as = 'button', className, children, href, to, ...rest }) => {
  const base = 'inline-flex items-center justify-center rounded-md px-panel py-row text-sm font-medium focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent/50 transition-colors';
  const variants: Record<Variant, string> = {
    primary: 'bg-accent text-accent-contrast hover:bg-accent/90',
    secondary: 'bg-transparent text-fg ring-1 ring-border hover:bg-card/60',
    tertiary: 'bg-transparent text-accent hover:underline px-0 py-0',
  };

  const classes = cn(base, variants[variant], className);

  if (as === 'a' && href) {
    return (
      <a href={href} className={classes} {...(rest as any)}>
        {children}
      </a>
    );
  }

  if (as === Link && to) {
    return (
      <Link to={to} className={classes} {...(rest as any)}>
        {children}
      </Link>
    );
  }

  return (
    <button className={classes} {...rest}>
      {children}
    </button>
  );
};