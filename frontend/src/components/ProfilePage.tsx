import React, { useEffect, useMemo, useState } from 'react';

type SessionProfile = {
  authenticated: boolean;
  user?: {
    sub?: string;
    name?: string;
    email?: string;
    lastLogin?: number;
  };
};

export const ProfilePage: React.FC = () => {
  const [profile, setProfile] = useState<SessionProfile | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const resp = await fetch('/me', { credentials: 'include' });
        const data = await resp.json();
        setProfile(data);
      } catch {
        setProfile({ authenticated: false });
      }
    })();
  }, []);

  const logout = () => {
    window.location.href = '/logout?returnTo=' + encodeURIComponent(window.location.origin);
  };

  const formatLastLogin = (ts?: number) => {
    if (!ts) return undefined;
    try {
      return new Date(ts * 1000).toLocaleString();
    } catch {
      return undefined;
    }
  };

  // Compute derived values via hooks BEFORE any early returns to keep hook order stable
  const user = profile?.user;
  const initials = useMemo(() => {
    const source = user?.name || user?.email || '';
    const parts = source.trim().split(/\s+/).slice(0, 2);
    const chars = parts.map((p) => p.charAt(0).toUpperCase()).join('');
    return chars || 'U';
  }, [user?.name, user?.email]);

  if (!profile) {
    return (
      <div className="fixed inset-0 bg-backdrop-blur backdrop-blur-sm flex items-center justify-center z-50">
        <div className="bg-card border border-border rounded-lg p-6 text-fg w-[520px]">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-accent" />
        </div>
      </div>
    );
  }

  if (!profile.authenticated) {
    return (
      <div className="fixed inset-0 bg-backdrop-blur backdrop-blur-sm flex items-center justify-center z-50">
        <div className="bg-card border border-border rounded-lg p-6 text-fg w-[520px]">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold">Profile</h2>
            <button className="text-muted hover:text-fg" onClick={() => { window.location.hash = ''; }} aria-label="Close">
              ✕
            </button>
          </div>
          <p className="text-sm text-muted">You are not signed in.</p>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 bg-backdrop-blur backdrop-blur-sm flex items-center justify-center z-50"
      onClick={() => { window.location.hash = ''; }}
    >
      <div
        className="w-full max-w-2xl mx-4 bg-[var(--modal-bg)] border border-border text-fg rounded-lg shadow-[var(--modal-shadow)]"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <div className="flex items-center justify-between p-5 border-b border-border">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-full bg-accent text-accent-contrast flex items-center justify-center text-sm font-medium select-none">
              {initials}
            </div>
            <div>
              <h2 className="text-lg font-semibold">Profile</h2>
              <p className="text-xs text-muted">Your account details</p>
            </div>
          </div>
          <button className="text-muted hover:text-fg" onClick={() => { window.location.hash = ''; }} aria-label="Close">✕</button>
        </div>
        <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-3">
            {user?.name && (
              <div>
                <div className="text-xs text-muted">Name</div>
                <div className="text-sm">{user.name}</div>
              </div>
            )}
            {user?.email && (
              <div>
                <div className="text-xs text-muted">Email</div>
                <div className="text-sm">{user.email}</div>
              </div>
            )}
            {user?.lastLogin && (
              <div>
                <div className="text-xs text-muted">Last login</div>
                <div className="text-sm">{formatLastLogin(user.lastLogin)}</div>
              </div>
            )}
          </div>
          <div className="space-y-3">
            {user?.sub && (
              <div>
                <div className="text-xs text-muted">Auth0 ID (sub)</div>
                <div className="text-[11px] md:text-xs font-mono break-words">{user.sub}</div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};


