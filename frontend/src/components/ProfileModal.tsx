import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Calendar, LogOut, Mail, User } from 'lucide-react';
import { logoutViaBackend } from '../lib/auth';
import { useScrollLock } from '../lib/useScrollLock';

export const ProfileModal: React.FC<{ isOpen: boolean; onClose: () => void }> = ({ isOpen, onClose }) => {
  const navigate = useNavigate();
  const [user, setUser] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useScrollLock(isOpen, 'ProfileModal');

  useEffect(() => {
    if (!isOpen) return;
    setLoading(true);
    (async () => {
      try {
        const { crossFetch } = await import('../platform/transport');
        const { getApiBase } = await import('../lib/config');
        const base = getApiBase();
        const resp = await crossFetch(`${base}/me`, { credentials: 'include' });
        const data = (await resp.json()) as any;
        setUser(data?.user ?? null);
      } catch {
        setUser(null);
      } finally {
        setLoading(false);
      }
    })();
  }, [isOpen]);

  const userInfo = useMemo(() => {
    if (!user) return null;
    return {
      name: user.name || user.nickname || 'Unknown',
      email: user.email || 'No email',
      picture: user.picture || null,
      sub: user.sub || 'Unknown',
      lastLogin: user.updated_at ? new Date(user.updated_at).toLocaleDateString() : 'Unknown',
    };
  }, [user]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 bg-backdrop-blur backdrop-blur-sm flex items-center justify-center z-50"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="bg-card border border-border rounded-lg p-6 text-fg w-[520px] max-h-[80vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Profile"
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold">Profile</h2>
          <button className="text-muted hover:text-fg" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-10">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-accent"></div>
          </div>
        ) : !userInfo ? (
          <div className="space-y-3">
            <p className="text-sm text-muted">You are not signed in.</p>
            <button
              type="button"
              className="px-3 py-2 rounded bg-accent text-accent-contrast focus-visible:ring-2 focus-visible:ring-accent/50"
              onClick={() => navigate('/app')}
            >
              Back to app
            </button>
          </div>
        ) : (
          <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                {userInfo.picture ? (
                  <img src={userInfo.picture} alt={userInfo.name} className="w-12 h-12 rounded-full" />
                ) : (
                  <div className="w-12 h-12 rounded-full bg-accent/20 flex items-center justify-center">
                    <User className="w-6 h-6 text-accent" />
                  </div>
                )}
                <div>
                  <div className="text-sm font-medium">{userInfo.name}</div>
                  <div className="text-xs text-muted">Active user</div>
                </div>
              </div>

              <div className="space-y-2 text-sm">
                <div className="flex items-center gap-2 text-muted">
                  <Mail className="w-4 h-4" />
                  <span className="text-fg">{userInfo.email}</span>
                </div>
                <div className="flex items-center gap-2 text-muted">
                  <Calendar className="w-4 h-4" />
                  <span className="text-fg">Last login: {userInfo.lastLogin}</span>
                </div>
              </div>

              <div className="text-xs text-muted">ID: {userInfo.sub}</div>
            </div>

            <div className="space-y-3">
              <div className="text-xs font-semibold text-muted uppercase tracking-wide">Account Actions</div>
              <button
                type="button"
                className="inline-flex items-center gap-2 text-danger-fg hover:underline"
                onClick={() => logoutViaBackend('/app')}
              >
                <LogOut className="w-4 h-4" />
                Sign Out
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

