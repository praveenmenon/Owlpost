import React, { useEffect, useMemo, useState, useCallback } from 'react';
import {
  User,
  Shield,
  Database,
  Mail,
  Calendar,
  Copy,
  Check,
  LogOut,
  Key,
  RefreshCw,
  Trash2,
  X,
  AlertCircle,
  CheckCircle,
  Info,
} from 'lucide-react';
import { loginViaBackend, logoutViaBackend, signupViaBackend } from '../lib/auth';
import { isGuestLocalMode } from '../lib/config';
import { useScrollLock } from '../lib/useScrollLock';
import { trackProfileInteraction, trackPasswordChange, trackAccountDeletion, trackLogout } from '../analytics';

type ProfileTab = 'account' | 'security' | 'data';

interface MeResponse {
  authenticated: boolean;
  user?: {
    sub?: string;
    name?: string;
    nickname?: string;
    email?: string;
    picture?: string;
    updated_at?: string;
    email_verified?: boolean;
  };
  authProvider?: string;
  authProviderDisplay?: string;
  canChangePassword?: boolean;
}

const DEFAULT_OWLPOST_PATH = '~/OwlPost/';

export const ProfileModal: React.FC<{ isOpen: boolean; onClose: () => void }> = ({ isOpen, onClose }) => {
  const [loading, setLoading] = useState(true);
  const [meData, setMeData] = useState<MeResponse | null>(null);
  const [activeTab, setActiveTab] = useState<ProfileTab>('account');
  const [owlPostDir, setOwlPostDir] = useState<string | null>(null);
  const isDesktop = typeof window !== 'undefined' && window.dh?.platform === 'desktop';
  
  // Change password state
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [passwordCooldown, setPasswordCooldown] = useState(0);
  const [passwordMessage, setPasswordMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  
  // Copy state
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Delete account state
  const [showDeleteAccountConfirm, setShowDeleteAccountConfirm] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [deleteAccountMessage, setDeleteAccountMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [pictureLoadError, setPictureLoadError] = useState(false);

  useScrollLock(isOpen, 'ProfileModal');

  // Track profile modal open/close
  useEffect(() => {
    if (isOpen) {
      trackProfileInteraction('open');
    } else {
      trackProfileInteraction('close');
    }
  }, [isOpen]);

  // Fetch user data (on 429 rate limit: preserve previous meData or retry once after Retry-After)
  useEffect(() => {
    if (!isOpen) return;
    setLoading(true);
    setPasswordMessage(null);
    let cancelled = false;
    let retryTimeoutId: ReturnType<typeof setTimeout> | undefined;
    const fetchMe = async (retry = false) => {
      if (retry) setLoading(true);
      try {
        const { crossFetch } = await import('../platform/transport');
        const { getApiBase } = await import('../lib/config');
        const base = getApiBase();
        const resp = await crossFetch(`${base}/me`, { credentials: 'include' });
        if (cancelled) return;
        if (resp.status === 429) {
          if (!retry) {
            const retryAfter = Math.min(parseInt(resp.headers.get('Retry-After') || '2', 10) * 1000, 5000);
            retryTimeoutId = setTimeout(() => { if (!cancelled) fetchMe(true); }, retryAfter);
            return;
          }
          // Keep previous meData so UI doesn't clear when still rate-limited after retry
          setLoading(false);
          return;
        }
        const data = (await resp.json()) as MeResponse;
        setMeData(data);
      } catch {
        if (cancelled) return;
        setMeData(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    fetchMe();
    return () => {
      cancelled = true;
      if (retryTimeoutId !== undefined) clearTimeout(retryTimeoutId);
    };
  }, [isOpen]);

  // Resolve local workspace path on desktop (guest + signed-in)
  useEffect(() => {
    if (!isOpen || !isDesktop) {
      setOwlPostDir(null);
      return;
    }
    const dh = window.dh as { ensureGuestWorkspace?: () => Promise<{ owlPostDir?: string }> } | undefined;
    const ensureGuestWorkspace = dh?.ensureGuestWorkspace;
    if (!ensureGuestWorkspace) return;
    let cancelled = false;
    void ensureGuestWorkspace()
      .then((boot: { owlPostDir?: string }) => {
        if (!cancelled && boot?.owlPostDir) {
          setOwlPostDir(boot.owlPostDir);
        }
      })
      .catch(() => {
        if (!cancelled) setOwlPostDir(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, isDesktop]);

  // Password cooldown timer
  useEffect(() => {
    if (passwordCooldown <= 0) return;
    const timer = setTimeout(() => setPasswordCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [passwordCooldown]);

  const userInfo = useMemo(() => {
    if (!meData?.user) return null;
    const user = meData.user;
    return {
      name: user.name || user.nickname || 'Unknown',
      email: user.email || 'No email',
      picture: user.picture || null,
      sub: user.sub || 'Unknown',
      lastLogin: user.updated_at ? new Date(user.updated_at).toLocaleDateString() : 'Unknown',
      emailVerified: user.email_verified ?? false,
    };
  }, [meData]);

  const isGuestProfile = isGuestLocalMode() && !userInfo;

  useEffect(() => {
    if (isGuestProfile && activeTab === 'security') {
      setActiveTab('account');
    }
  }, [isGuestProfile, activeTab]);

  const localWorkspacePath = owlPostDir || DEFAULT_OWLPOST_PATH;

  // Reset picture load error when modal opens so we retry img load
  useEffect(() => {
    if (isOpen) setPictureLoadError(false);
  }, [isOpen]);

  const copyToClipboard = useCallback(async (text: string, fieldName: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(fieldName);
      setTimeout(() => setCopiedField(null), 2000);
    } catch {
      // Fallback for older browsers
      const textArea = document.createElement('textarea');
      textArea.value = text;
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand('copy');
      document.body.removeChild(textArea);
      setCopiedField(fieldName);
      setTimeout(() => setCopiedField(null), 2000);
    }
  }, []);

  const handleChangePassword = useCallback(async () => {
    if (isChangingPassword || passwordCooldown > 0) return;
    
    setIsChangingPassword(true);
    setPasswordMessage(null);
    
    try {
      const { crossFetch } = await import('../platform/transport');
      const { getApiBase } = await import('../lib/config');
      const base = getApiBase();
      const resp = await crossFetch(`${base}/me/change-password`, {
        method: 'POST',
        credentials: 'include',
      });
      const data = (await resp.json()) as { success?: boolean; message?: string; error?: string };
      
      if (resp.ok && data.success) {
        trackPasswordChange(true);
        setPasswordMessage({ type: 'success', text: data.message || 'Password reset email sent!' });
        setPasswordCooldown(30); // 30 second cooldown
      } else {
        trackPasswordChange(false, data.error || 'Failed to send reset email');
        setPasswordMessage({ type: 'error', text: data.message || data.error || 'Failed to send reset email' });
      }
    } catch {
      trackPasswordChange(false, 'Network error');
      setPasswordMessage({ type: 'error', text: 'Failed to contact server' });
    } finally {
      setIsChangingPassword(false);
    }
  }, [isChangingPassword, passwordCooldown]);

  const handleCopySystemInfo = useCallback(async () => {
    const info = [
      `Owlpost ${window.dh?.platform === 'desktop' ? 'Desktop' : 'Web'}`,
      `Platform: ${window.dh?.platform === 'desktop' ? 'Desktop' : 'Web'}`,
      `OS: ${navigator.platform}`,
      `User Agent: ${navigator.userAgent}`,
      `User ID: ${userInfo?.sub || 'Not authenticated'}`,
    ].join('\n');
    
    await copyToClipboard(info, 'systemInfo');
  }, [userInfo, copyToClipboard]);

  const handleOpenDeleteAccount = useCallback(() => {
    setDeleteAccountMessage(null);
    setDeleteConfirmText('');
    setShowDeleteAccountConfirm(true);
  }, []);

  const handleCloseDeleteAccount = useCallback(() => {
    if (isDeletingAccount) return;
    setShowDeleteAccountConfirm(false);
    setDeleteAccountMessage(null);
    setDeleteConfirmText('');
  }, [isDeletingAccount]);

  const handleDeleteAccount = useCallback(async () => {
    if (isDeletingAccount) return;
    if (deleteConfirmText.trim() !== 'DELETE') {
      setDeleteAccountMessage({ type: 'error', text: 'Type DELETE to confirm.' });
      trackAccountDeletion(false);
      return;
    }

    trackAccountDeletion(true);
    setIsDeletingAccount(true);
    setDeleteAccountMessage(null);

    try {
      const { crossFetch } = await import('../platform/transport');
      const { getApiBase } = await import('../lib/config');
      const base = getApiBase();
      const resp = await crossFetch(`${base}/me`, {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      const data = (await resp.json()) as { success?: boolean; error?: string };

      if (!resp.ok || !data.success) {
        setDeleteAccountMessage({ type: 'error', text: 'Account deletion failed. Please try again.' });
        return;
      }

      setDeleteAccountMessage({ type: 'success', text: 'Account deleted. Redirecting…' });

      // IMPORTANT: Treat a deleted-and-recreated login as a new user.
      // Clear user-scoped onboarding/first-run localStorage keys keyed by Auth0 sub.
      (() => {
        const sub = (meData?.user?.sub && typeof meData.user.sub === 'string') ? meData.user.sub : 'anon';
        const keys = [
          `onboarding_dismissed:${sub}`,
          `dh:firstRun:collapsed:${sub}`,
          `dh:firstRun:envSkipped:${sub}`,
          `dh:setupToastShown:${sub}`,
          `activeEnvironment:${sub}`,
          `lastCollectionId:${sub}`,
          // New onboarding tour keys
          `dh:hasCompletedOnboarding:${sub}`,
          `dh:onboardingTour:${sub}`,
        ];
        for (const k of keys) {
          try { localStorage.removeItem(k); } catch {}
        }
      })();

      // Clear local app state by full reload to /home (session already cleared server-side).
      window.location.href = '/home';
    } catch {
      setDeleteAccountMessage({ type: 'error', text: 'Account deletion failed. Please try again.' });
    } finally {
      setIsDeletingAccount(false);
    }
  }, [deleteConfirmText, isDeletingAccount, meData]);

  if (!isOpen) return null;

  return (
    <div
      data-profile-modal-backdrop
      className="fixed inset-0 bg-backdrop-blur backdrop-blur-sm flex items-center justify-center z-[100]"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="bg-[var(--modal-bg)] border border-border text-fg rounded-lg shadow-[var(--modal-shadow)] max-w-5xl w-full mx-4 min-h-[60vh] max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Profile & Account"
      >
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-border flex-shrink-0">
          <h2 className="text-lg font-semibold text-fg">Profile & Account</h2>
          <button onClick={onClose} className="text-muted hover:text-fg transition-colors" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Content */}
        {loading ? (
          <div className="flex-1 flex items-center justify-center py-10">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-accent"></div>
          </div>
        ) : (
          <div className="flex-1 min-h-0 grid grid-cols-12">
            {/* Sidebar */}
            <aside className="col-span-3 border-r border-border">
              <nav className="p-2">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('account');
                    trackProfileInteraction('tab_change', 'account');
                  }}
                  className={`w-full flex items-center gap-3 px-4 py-3 rounded-md text-sm text-left transition-colors ${
                    activeTab === 'account'
                      ? 'bg-accent/10 text-accent border-l-2 border-accent'
                      : 'text-fg hover:bg-accent/5'
                  }`}
                >
                  <User className="h-4 w-4" />
                  <span>Account</span>
                </button>
                {!isGuestProfile && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('security');
                      trackProfileInteraction('tab_change', 'security');
                    }}
                    className={`w-full flex items-center gap-3 px-4 py-3 rounded-md text-sm text-left transition-colors ${
                      activeTab === 'security'
                        ? 'bg-accent/10 text-accent border-l-2 border-accent'
                        : 'text-fg hover:bg-accent/5'
                    }`}
                  >
                    <Shield className="h-4 w-4" />
                    <span>Security</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('data');
                    trackProfileInteraction('tab_change', 'data');
                  }}
                  className={`w-full flex items-center gap-3 px-4 py-3 rounded-md text-sm text-left transition-colors ${
                    activeTab === 'data'
                      ? 'bg-accent/10 text-accent border-l-2 border-accent'
                      : 'text-fg hover:bg-accent/5'
                  }`}
                >
                  <Database className="h-4 w-4" />
                  <span>Data</span>
                </button>
              </nav>
            </aside>

            {/* Main Content */}
            <main className="col-span-9 overflow-y-auto p-6">
              {/* Account Tab */}
              {activeTab === 'account' && isGuestProfile && (
                <div className="space-y-6">
                  <div>
                    <h3 className="text-base font-medium text-fg mb-1">Working locally</h3>
                    <p className="text-sm text-muted">
                      Your protos and collections stay on this device. Nothing is uploaded to the cloud
                      unless you explicitly choose to sync in a future update.
                    </p>
                  </div>

                  <div className="p-4 rounded-lg border border-border bg-card space-y-4">
                    <div className="flex items-start gap-3">
                      <User className="w-5 h-5 text-accent mt-0.5 flex-shrink-0" />
                      <div className="space-y-1">
                        <h4 className="text-sm font-medium text-fg">Local-only mode</h4>
                        <p className="text-xs text-muted">
                          You can explore Owlpost, run requests, and register protos without an account.
                          Your workspace files are stored on this machine.
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="p-4 rounded-lg border border-border bg-accent/5 text-sm text-muted">
                    Signing in switches to your cloud workspace. Your local work stays saved on this device
                    at ~/OwlPost/ — you&apos;ll be able to sync it in a future update.
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => loginViaBackend('/app')}
                      className="px-4 py-2 text-sm font-medium rounded-md bg-accent text-accent-contrast hover:bg-accent/90 focus-visible:ring-2 focus-visible:ring-accent/50 transition-colors"
                    >
                      Sign in
                    </button>
                    <button
                      type="button"
                      onClick={() => signupViaBackend('/app')}
                      className="px-4 py-2 text-sm font-medium rounded-md border border-border hover:bg-accent/5 focus-visible:ring-2 focus-visible:ring-accent/50 transition-colors"
                    >
                      Create account
                    </button>
                  </div>
                </div>
              )}

              {activeTab === 'account' && userInfo && (
                <div className="space-y-6">
                  <div>
                    <h3 className="text-base font-medium text-fg mb-1">Account Information</h3>
                    <p className="text-sm text-muted">Your profile and authentication details.</p>
                  </div>

                  {/* User Card */}
                  <div className="p-4 rounded-lg border border-border bg-card">
                    <div className="flex items-start gap-4">
                      {userInfo.picture && !pictureLoadError ? (
                        <img
                          src={userInfo.picture}
                          alt={userInfo.name}
                          className="w-16 h-16 rounded-full"
                          referrerPolicy="no-referrer"
                          onError={() => setPictureLoadError(true)}
                        />
                      ) : (
                        <div className="w-16 h-16 rounded-full bg-accent/20 flex items-center justify-center">
                          <User className="w-8 h-8 text-accent" />
                        </div>
                      )}
                      <div className="flex-1 min-w-0 space-y-2">
                        <div>
                          <div className="text-lg font-medium text-fg">{userInfo.name}</div>
                          <div className="flex items-center gap-2 text-sm text-muted">
                            <Mail className="w-4 h-4" />
                            <span>{userInfo.email}</span>
                            {userInfo.emailVerified && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-xs rounded bg-success/15 text-success-fg">
                                <CheckCircle className="w-3 h-3" />
                                Verified
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Auth Provider Badge */}
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-muted">Signed in with:</span>
                          <span className="inline-flex items-center gap-1.5 px-2 py-1 text-xs font-medium rounded-full bg-accent/10 text-accent">
                            {meData?.authProviderDisplay || 'Email'}
                          </span>
                        </div>

                        {/* Last Login */}
                        <div className="flex items-center gap-2 text-sm text-muted">
                          <Calendar className="w-4 h-4" />
                          <span>Last login: {userInfo.lastLogin}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                </div>
              )}

              {/* Security Tab */}
              {activeTab === 'security' && userInfo && (
                <div className="space-y-6">
                  <div>
                    <h3 className="text-base font-medium text-fg mb-1">Security</h3>
                    <p className="text-sm text-muted">Manage your password and security settings.</p>
                  </div>

                  {/* Change Password Section */}
                  <div className="p-4 rounded-lg border border-border bg-card space-y-4">
                    <div className="flex items-start gap-3">
                      <Key className="w-5 h-5 text-muted mt-0.5" />
                      <div className="flex-1">
                        <h4 className="text-sm font-medium text-fg">Password</h4>
                        {meData?.canChangePassword ? (
                          <p className="text-xs text-muted mt-1">
                            Request a password reset email to change your password securely.
                          </p>
                        ) : (
                          <p className="text-xs text-muted mt-1">
                            Your password is managed by <strong>{meData?.authProviderDisplay || 'your identity provider'}</strong>.
                            Please change it there.
                          </p>
                        )}
                      </div>
                    </div>

                    {meData?.canChangePassword && (
                      <div className="space-y-3">
                        <button
                          type="button"
                          onClick={handleChangePassword}
                          disabled={isChangingPassword || passwordCooldown > 0}
                          className="inline-flex items-center gap-2 px-panel py-row text-sm font-medium rounded-md bg-accent text-accent-contrast hover:bg-accent/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                        >
                          {isChangingPassword ? (
                            <>
                              <RefreshCw className="w-4 h-4 animate-spin" />
                              Sending...
                            </>
                          ) : passwordCooldown > 0 ? (
                            <>Wait {passwordCooldown}s</>
                          ) : (
                            <>
                              <Key className="w-4 h-4" />
                              Change Password
                            </>
                          )}
                        </button>

                        {passwordMessage && (
                          <div
                            className={`flex items-center gap-2 p-3 rounded-md text-sm ${
                              passwordMessage.type === 'success'
                                ? 'bg-success/15 text-success-fg'
                                : 'bg-danger/15 text-danger-fg'
                            }`}
                          >
                            {passwordMessage.type === 'success' ? (
                              <CheckCircle className="w-4 h-4 flex-shrink-0" />
                            ) : (
                              <AlertCircle className="w-4 h-4 flex-shrink-0" />
                            )}
                            <span>{passwordMessage.text}</span>
                          </div>
                        )}
                      </div>
                    )}

                    {!meData?.canChangePassword && (
                      <div className="flex items-center gap-2 p-3 rounded-md bg-accent/5 text-sm text-muted">
                        <Info className="w-4 h-4 flex-shrink-0" />
                        <span>
                          To change your password, visit your {meData?.authProviderDisplay || 'identity provider'} account settings.
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Data Tab */}
              {activeTab === 'data' && (
                <div className="space-y-6">
                  <div>
                    <h3 className="text-base font-medium text-fg mb-1">Data & Privacy</h3>
                    <p className="text-sm text-muted">
                      {isGuestProfile
                        ? 'Where your local workspace is stored on this device.'
                        : 'Diagnostics, local workspace location, and account actions.'}
                    </p>
                  </div>

                  {isDesktop && (
                    <div className="p-4 rounded-lg border border-border bg-card">
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                          <h4 className="text-sm font-medium text-fg">Local workspace path</h4>
                          <p className="text-xs font-mono text-muted mt-2 break-all">{localWorkspacePath}</p>
                          <p className="text-xs text-muted mt-2">
                            {isGuestProfile
                              ? 'Protos and collections for local-only mode are stored here.'
                              : 'Local work from before sign-in remains here on disk.'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void copyToClipboard(localWorkspacePath, 'owlPostDir')}
                          className="flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-md border border-border hover:bg-accent/5 transition-colors flex-shrink-0"
                        >
                          {copiedField === 'owlPostDir' ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-success-fg" />
                              Copied!
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              Copy path
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                  {userInfo && (
                    <>
                  {/* Copy System Info */}
                  <div className="p-4 rounded-lg border border-border bg-card">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <h4 className="text-sm font-medium text-fg">System Information</h4>
                        <p className="text-xs text-muted mt-1">
                          Copy diagnostic information for support requests.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleCopySystemInfo}
                        className="flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-md border border-border hover:bg-accent/5 transition-colors"
                      >
                        {copiedField === 'systemInfo' ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-success-fg" />
                            Copied!
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            Copy System Info
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Sign Out */}
                  <div className="p-4 rounded-lg border border-border bg-card">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <h4 className="text-sm font-medium text-fg">Sign Out</h4>
                        <p className="text-xs text-muted mt-1">
                          Sign out of your account on this device.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          trackLogout('profile');
                          logoutViaBackend();
                        }}
                        className="flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-md border border-danger-fg/30 text-danger-fg hover:bg-danger/10 transition-colors"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        Sign Out
                      </button>
                    </div>
                  </div>

                  {/* Delete Account */}
                  <div className="p-4 rounded-lg border border-danger-fg/20 bg-card">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <h4 className="text-sm font-medium text-fg">Delete Account</h4>
                        <p className="text-xs text-muted mt-1">
                          Permanently delete your Owlpost data. This cannot be undone.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleOpenDeleteAccount}
                        className="flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-md border border-danger-fg/30 text-danger-fg hover:bg-danger/10 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete Account
                      </button>
                    </div>
                  </div>
                    </>
                  )}
                </div>
              )}
            </main>
          </div>
        )}

        {/* Delete account confirmation overlay */}
        {showDeleteAccountConfirm && (
          <div
            className="fixed inset-0 z-[60] bg-backdrop-blur backdrop-blur-sm flex items-center justify-center px-4"
            role="presentation"
            onClick={handleCloseDeleteAccount}
          >
            <div
              className="w-full max-w-lg bg-card border border-border rounded-lg shadow-[var(--modal-shadow)] p-6 text-fg"
              role="dialog"
              aria-modal="true"
              aria-label="Delete account confirmation"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-base font-semibold">Delete Account</h3>
                <button
                  type="button"
                  className="text-muted hover:text-fg transition-colors"
                  onClick={handleCloseDeleteAccount}
                  aria-label="Close"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="space-y-3">
                <div className="p-3 rounded-md bg-danger/10 border border-danger-fg/20 text-sm">
                  <div className="font-medium text-danger-fg">This action is permanent.</div>
                  <div className="text-xs text-muted mt-1">
                    We will delete your Owlpost data (collections, requests, environments, preferences, and uploaded protos).
                    Your Auth0 account will not be deleted.
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-sm font-medium text-fg" htmlFor="delete-confirm">
                    Type <span className="font-mono">DELETE</span> to confirm
                  </label>
                  <input
                    id="delete-confirm"
                    value={deleteConfirmText}
                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                    placeholder="DELETE"
                    className="w-full border border-border rounded-md px-3 py-2 text-sm bg-bg text-fg focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
                    autoFocus
                    disabled={isDeletingAccount}
                  />
                </div>

                {deleteAccountMessage && (
                  <div
                    className={`flex items-center gap-2 p-3 rounded-md text-sm ${
                      deleteAccountMessage.type === 'success'
                        ? 'bg-success/15 text-success-fg'
                        : 'bg-danger/15 text-danger-fg'
                    }`}
                  >
                    {deleteAccountMessage.type === 'success' ? (
                      <CheckCircle className="w-4 h-4 flex-shrink-0" />
                    ) : (
                      <AlertCircle className="w-4 h-4 flex-shrink-0" />
                    )}
                    <span>{deleteAccountMessage.text}</span>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={handleCloseDeleteAccount}
                    className="px-3 py-2 text-sm font-medium rounded-md border border-border hover:bg-accent/5 transition-colors"
                    disabled={isDeletingAccount}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteAccount}
                    className="px-3 py-2 text-sm font-medium rounded-md bg-danger text-white hover:bg-danger/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                    disabled={isDeletingAccount || deleteConfirmText.trim() !== 'DELETE'}
                  >
                    {isDeletingAccount ? 'Deleting…' : 'Delete'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Footer — signed-in only */}
        {userInfo && (
        <div className="px-6 py-4 border-t border-border flex-shrink-0 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-panel py-row text-sm font-medium rounded-md border border-border text-fg hover:bg-accent/5 transition-colors"
          >
            Close
          </button>
        </div>
        )}
      </div>
    </div>
  );
};
