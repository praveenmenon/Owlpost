import React, { useEffect, useMemo, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  User,
  Shield,
  AppWindow,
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
import { logoutViaBackend } from '../lib/auth';
import { useScrollLock } from '../lib/useScrollLock';

type ProfileTab = 'account' | 'security' | 'app' | 'data';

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

export const ProfileModal: React.FC<{ isOpen: boolean; onClose: () => void }> = ({ isOpen, onClose }) => {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [meData, setMeData] = useState<MeResponse | null>(null);
  const [activeTab, setActiveTab] = useState<ProfileTab>('account');
  
  // Change password state
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [passwordCooldown, setPasswordCooldown] = useState(0);
  const [passwordMessage, setPasswordMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  
  // Copy state
  const [copiedField, setCopiedField] = useState<string | null>(null);
  
  // App section state
  const [appVersion, setAppVersion] = useState<string>('');
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [updateCheckResult, setUpdateCheckResult] = useState<'none' | 'available' | 'error' | null>(null);

  // Delete account state
  const [showDeleteAccountConfirm, setShowDeleteAccountConfirm] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [deleteAccountMessage, setDeleteAccountMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  useScrollLock(isOpen, 'ProfileModal');

  // Fetch user data
  useEffect(() => {
    if (!isOpen) return;
    setLoading(true);
    setPasswordMessage(null);
    (async () => {
      try {
        const { crossFetch } = await import('../platform/transport');
        const { getApiBase } = await import('../lib/config');
        const base = getApiBase();
        const resp = await crossFetch(`${base}/me`, { credentials: 'include' });
        const data = (await resp.json()) as MeResponse;
        setMeData(data);
      } catch {
        setMeData(null);
      } finally {
        setLoading(false);
      }
    })();
  }, [isOpen]);

  // Fetch app version (desktop only)
  useEffect(() => {
    if (!isOpen) return;
    (async () => {
      if (window.dh?.getAppVersion) {
        const version = await window.dh.getAppVersion();
        setAppVersion(version);
      }
    })();
  }, [isOpen]);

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
        setPasswordMessage({ type: 'success', text: data.message || 'Password reset email sent!' });
        setPasswordCooldown(30); // 30 second cooldown
      } else {
        setPasswordMessage({ type: 'error', text: data.message || data.error || 'Failed to send reset email' });
      }
    } catch {
      setPasswordMessage({ type: 'error', text: 'Failed to contact server' });
    } finally {
      setIsChangingPassword(false);
    }
  }, [isChangingPassword, passwordCooldown]);

  const handleCheckForUpdates = useCallback(async () => {
    if (!window.dh?.checkForUpdates || isCheckingUpdate) return;
    
    setIsCheckingUpdate(true);
    setUpdateCheckResult(null);
    
    try {
      await window.dh.checkForUpdates();
      setTimeout(() => {
        setIsCheckingUpdate(false);
        setUpdateCheckResult((prev) => {
          // Only set to 'none' if no result has been set yet (still null)
          return prev === null ? 'none' : prev;
        });
      }, 10000);
    } catch {
      setUpdateCheckResult('error');
      setIsCheckingUpdate(false);
    }
  }, [isCheckingUpdate]);

  const handleCopySystemInfo = useCallback(async () => {
    const info = [
      `DataHopper ${appVersion || 'web'}`,
      `Platform: ${window.dh?.platform === 'desktop' ? 'Desktop' : 'Web'}`,
      `OS: ${navigator.platform}`,
      `User Agent: ${navigator.userAgent}`,
      `User ID: ${userInfo?.sub || 'Not authenticated'}`,
    ].join('\n');
    
    await copyToClipboard(info, 'systemInfo');
  }, [appVersion, userInfo, copyToClipboard]);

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
      return;
    }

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

  const isDesktop = !!window.dh?.platform;

  return (
    <div
      className="fixed inset-0 bg-backdrop-blur backdrop-blur-sm flex items-center justify-center z-50"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="bg-[var(--modal-bg)] border border-border text-fg rounded-lg shadow-[var(--modal-shadow)] max-w-4xl w-full mx-4 min-h-[50vh] max-h-[85vh] flex flex-col overflow-hidden"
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
        ) : !userInfo ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 space-y-3">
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
          <div className="flex-1 min-h-0 grid grid-cols-12">
            {/* Sidebar */}
            <aside className="col-span-3 border-r border-border">
              <nav className="p-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('account')}
                  className={`w-full flex items-center gap-3 px-4 py-3 rounded-md text-sm text-left transition-colors ${
                    activeTab === 'account'
                      ? 'bg-accent/10 text-accent border-l-2 border-accent'
                      : 'text-fg hover:bg-accent/5'
                  }`}
                >
                  <User className="h-4 w-4" />
                  <span>Account</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('security')}
                  className={`w-full flex items-center gap-3 px-4 py-3 rounded-md text-sm text-left transition-colors ${
                    activeTab === 'security'
                      ? 'bg-accent/10 text-accent border-l-2 border-accent'
                      : 'text-fg hover:bg-accent/5'
                  }`}
                >
                  <Shield className="h-4 w-4" />
                  <span>Security</span>
                </button>
                {isDesktop && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('app')}
                    className={`w-full flex items-center gap-3 px-4 py-3 rounded-md text-sm text-left transition-colors ${
                      activeTab === 'app'
                        ? 'bg-accent/10 text-accent border-l-2 border-accent'
                        : 'text-fg hover:bg-accent/5'
                    }`}
                  >
                    <AppWindow className="h-4 w-4" />
                    <span>App</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveTab('data')}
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
              {activeTab === 'account' && (
                <div className="space-y-6">
                  <div>
                    <h3 className="text-base font-medium text-fg mb-1">Account Information</h3>
                    <p className="text-sm text-muted">Your profile and authentication details.</p>
                  </div>

                  {/* User Card */}
                  <div className="p-4 rounded-lg border border-border bg-card">
                    <div className="flex items-start gap-4">
                      {userInfo.picture ? (
                        <img src={userInfo.picture} alt={userInfo.name} className="w-16 h-16 rounded-full" />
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
              {activeTab === 'security' && (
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
                          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md bg-accent text-accent-contrast hover:bg-accent/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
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

              {/* App Tab (Desktop only) */}
              {activeTab === 'app' && isDesktop && (
                <div className="space-y-6">
                  <div>
                    <h3 className="text-base font-medium text-fg mb-1">App Information</h3>
                    <p className="text-sm text-muted">Version and update information for the desktop app.</p>
                  </div>

                  {/* Current Version */}
                  <div className="p-4 rounded-lg border border-border bg-card space-y-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-lg font-semibold text-fg">DataHopper {appVersion}</div>
                        <div className="text-xs text-muted">Desktop App</div>
                      </div>
                      <button
                        type="button"
                        onClick={handleCheckForUpdates}
                        disabled={isCheckingUpdate}
                        className="flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-md border border-border hover:bg-accent/5 disabled:opacity-50 transition-colors"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${isCheckingUpdate ? 'animate-spin' : ''}`} />
                        {isCheckingUpdate ? 'Checking...' : 'Check for Updates'}
                      </button>
                    </div>

                    {updateCheckResult === 'none' && (
                      <div className="flex items-center gap-2 text-sm text-success-fg">
                        <Check className="h-4 w-4" />
                        <span>You're on the latest version</span>
                      </div>
                    )}

                    {updateCheckResult === 'error' && (
                      <div className="flex items-center gap-2 text-sm text-danger-fg">
                        <AlertCircle className="h-4 w-4" />
                        <span>Failed to check for updates</span>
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
                    <p className="text-sm text-muted">Diagnostics and account actions.</p>
                  </div>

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
                        onClick={() => logoutViaBackend('/')}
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
                          Permanently delete your DataHopper data. This cannot be undone.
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
                    We will delete your DataHopper data (collections, requests, environments, preferences, and uploaded protos).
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

        {/* Footer */}
        <div className="px-6 py-4 border-t border-border flex-shrink-0 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium rounded-md bg-accent text-accent-contrast hover:bg-accent/90 transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
