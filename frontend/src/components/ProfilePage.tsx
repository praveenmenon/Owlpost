import { useEffect, useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { User, Mail, Calendar, LogOut } from 'lucide-react';
import { logoutViaBackend } from '../lib/auth'; // ⬅️ add this
import { useScrollLock } from '../lib/useScrollLock';
import { trackLogout } from '../analytics';

export const ProfilePage: React.FC = () => {
  const navigate = useNavigate();
  const [user, setUser] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  // Profile page is rendered as a fullscreen overlay route; lock background scroll.
  useScrollLock(true, 'ProfilePage');

  useEffect(() => {
    const loadUser = async () => {
      try {
        // Build absolute URL using configured API base (desktop-safe)
        const { crossFetch } = await import('../platform/transport');
        const { getApiBase } = await import('../lib/config');
        const base = getApiBase();
        const resp = await crossFetch(`${base}/me`, { credentials: 'include' });
        const data = await resp.json() as any;
        setUser(data?.user ?? null);
      } catch {
        setUser(null);
      } finally {
        setLoading(false);
      }
    };
    loadUser();
  }, []);

  const userInfo = useMemo(() => {
    if (!user) return null;

    return {
      name: user.name || user.nickname || 'Unknown',
      email: user.email || 'No email',
      picture: user.picture || null,
      sub: user.sub || 'Unknown',
      lastLogin: user.updated_at ? new Date(user.updated_at).toLocaleDateString() : 'Unknown'
    };
  }, [user]);

  if (loading) {
    return (
      <div className="fixed inset-0 bg-backdrop-blur backdrop-blur-xs flex items-center justify-center z-50">
        <div className="bg-card border border-border rounded-lg p-6 text-fg w-[520px]">
          <div className="flex items-center justify-center">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-accent"></div>
          </div>
        </div>
      </div>
    );
  }

  if (!userInfo) {
    return (
      <div className="fixed inset-0 bg-backdrop-blur backdrop-blur-xs flex items-center justify-center z-50">
        <div className="bg-card border border-border rounded-lg p-6 text-fg w-[520px]">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold">Profile</h2>
            <button className="text-muted hover:text-fg" onClick={() => navigate('/app')} aria-label="Close">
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
      className="fixed inset-0 bg-backdrop-blur backdrop-blur-xs flex items-center justify-center z-50"
      onClick={() => navigate('/app')}
    >
      <div
        className="bg-card border border-border rounded-lg p-6 text-fg w-[520px] max-h-[80vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold">Profile</h2>
          <button className="text-muted hover:text-fg" onClick={() => navigate('/app')} aria-label="Close">✕</button>
        </div>

        <div className="p-panel grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              {userInfo.picture ? (
                <img
                  src={userInfo.picture}
                  alt={userInfo.name}
                  className="w-12 h-12 rounded-full"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-12 h-12 rounded-full bg-accent/20 flex items-center justify-center">
                  <User className="h-6 w-6 text-accent" />
                </div>
              )}
              <div>
                <h3 className="font-medium">{userInfo.name}</h3>
                <p className="text-sm text-muted">Active user</p>
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center gap-2 text-sm">
                <Mail className="h-4 w-4 text-muted" />
                <span>{userInfo.email}</span>
              </div>

              <div className="flex items-center gap-2 text-sm">
                <Calendar className="h-4 w-4 text-muted" />
                <span>Last login: {userInfo.lastLogin}</span>
              </div>

              <div className="text-xs text-muted font-mono bg-card p-2 rounded-sm">
                ID: {userInfo.sub}
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <h4 className="font-medium text-sm mb-2">Account Actions</h4>
              <div className="space-y-2">
                <button
                  onClick={async () => {
                    trackLogout('profile_page');
                    await logoutViaBackend('/');
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-sm text-danger hover:bg-danger/10 rounded-md transition-colors"
                >
                  <LogOut className="h-4 w-4" />
                  Sign Out
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
