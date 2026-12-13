import { useEffect, useState } from 'react';
import {
  Check,
  Cpu,
  Eye,
  EyeOff,
  Loader2,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import {
  loginUserAccount,
  logoutUserAccount,
  recoverUserAccountPassword,
  registerUserAccount,
  updateServerUserProfile,
} from '../services/apiClient';
import type {
  AuthUserSummary,
  LanguageConfig,
  NavView,
  ProficiencyLevel,
  UserProfile,
  UserProvidersSnapshot,
} from '../types';

const LEVELS: ProficiencyLevel[] = [
  'Beginner',
  'Elementary',
  'Intermediate',
  'Upper Intermediate',
  'Advanced',
];

interface ProfileViewProps {
  profile: UserProfile;
  isSignedIn: boolean;
  authUser: AuthUserSummary | null;
  nativeLang: LanguageConfig;
  targetLang: LanguageConfig;
  onUpdateProfile: (patch: Partial<UserProfile>) => void;
  onAuthSessionChanged: (
    user: AuthUserSummary | null,
    snapshot: UserProvidersSnapshot
  ) => void;
  onOpenNativePicker: () => void;
  onOpenTargetPicker: () => void;
  onNavigate?: (view: NavView) => void;
}

export function ProfileView({
  profile,
  isSignedIn,
  authUser,
  nativeLang,
  targetLang,
  onUpdateProfile,
  onAuthSessionChanged,
  onOpenNativePicker,
  onOpenTargetPicker,
  onNavigate,
}: ProfileViewProps) {
  const [authTab, setAuthTab] = useState<'login' | 'register' | 'recover'>('login');
  const [name, setName] = useState(profile.name);
  const [bio, setBio] = useState(profile.bio);
  const [goal, setGoal] = useState(profile.dailyGoalMinutes);
  const [savingProfile, setSavingProfile] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  // Auth form fields
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [showAuthPassword, setShowAuthPassword] = useState(false);
  const [recoveryInput, setRecoveryInput] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authMsg, setAuthMsg] = useState<{ type: 'error' | 'ok'; text: string } | null>(null);
  const [issuedRecoveryCode, setIssuedRecoveryCode] = useState<string | null>(null);

  useEffect(() => {
    setName(profile.name);
    setBio(profile.bio);
    setGoal(profile.dailyGoalMinutes);
  }, [profile.name, profile.bio, profile.dailyGoalMinutes]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) return;
    setSavingProfile(true);
    try {
      onUpdateProfile({
        name: trimmedName,
        bio: bio.trim(),
        dailyGoalMinutes: Math.max(5, Math.min(180, Number(goal) || 15)),
      });
      if (isSignedIn) {
        await updateServerUserProfile({
          name: trimmedName,
          nativeLangCode: profile.nativeLangCode,
          targetLangCode: profile.targetLangCode,
          level: profile.level,
        });
      }
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2200);
    } catch {
      // Local profile updated even if offline
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2200);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthMsg(null);
    const cleanEmail = authEmail.trim().toLowerCase();
    const cleanName = authName.trim();
    if (!cleanName || !cleanEmail || authPassword.length < 6) {
      setAuthMsg({
        type: 'error',
        text: 'Enter your full name, a valid email, and a password of at least 6 characters.',
      });
      return;
    }

    setAuthBusy(true);
    try {
      const res = await registerUserAccount({
        name: cleanName,
        email: cleanEmail,
        password: authPassword,
        nativeLangCode: profile.nativeLangCode,
        targetLangCode: profile.targetLangCode,
        level: profile.level,
      });
      if (res.user) {
        onAuthSessionChanged(res.user, res.snapshot);
        setName(res.user.name);
      }
      if (res.recoveryCode) {
        setIssuedRecoveryCode(res.recoveryCode);
      }
      setAuthPassword('');
      setAuthMsg({
        type: 'ok',
        text: 'Account created and signed in. You can now add your own API key in AI Provider Settings.',
      });
    } catch (err) {
      setAuthMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not create account.',
      });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthMsg(null);
    const cleanEmail = authEmail.trim().toLowerCase();
    if (!cleanEmail || !authPassword) {
      setAuthMsg({ type: 'error', text: 'Enter both your email and password.' });
      return;
    }

    setAuthBusy(true);
    try {
      const res = await loginUserAccount({
        email: cleanEmail,
        password: authPassword,
      });
      if (res.user) {
        onAuthSessionChanged(res.user, res.snapshot);
        setName(res.user.name);
      }
      setAuthPassword('');
      setIssuedRecoveryCode(null);
      setAuthMsg({ type: 'ok', text: `Signed in as ${res.user?.name || cleanEmail}.` });
    } catch (err) {
      setAuthMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Invalid email or password.',
      });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleRecover = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthMsg(null);
    const cleanEmail = authEmail.trim().toLowerCase();
    if (!cleanEmail || !recoveryInput.trim() || newPassword.length < 6) {
      setAuthMsg({
        type: 'error',
        text: 'Enter your email, recovery code, and a new password (min 6 chars).',
      });
      return;
    }

    setAuthBusy(true);
    try {
      const res = await recoverUserAccountPassword({
        email: cleanEmail,
        recoveryCode: recoveryInput.trim().toUpperCase(),
        newPassword,
      });
      if (res.newRecoveryCode) {
        setIssuedRecoveryCode(res.newRecoveryCode);
      }
      setNewPassword('');
      setRecoveryInput('');
      setAuthTab('login');
      setAuthMsg({ type: 'ok', text: 'Password updated. Sign in with your new password.' });
    } catch (err) {
      setAuthMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Email or recovery code did not match.',
      });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthBusy(true);
    try {
      const res = await logoutUserAccount();
      onAuthSessionChanged(null, res.snapshot);
      setIssuedRecoveryCode(null);
      setAuthMsg({ type: 'ok', text: 'Signed out cleanly.' });
    } finally {
      setAuthBusy(false);
    }
  };

  return (
    <div data-testid="profile-page" className="mx-auto max-w-4xl space-y-6 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
            Profile &amp; Account
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Manage your learning profile and personal encrypted account session.
          </p>
        </div>
        {isSignedIn && (
          <button
            type="button"
            data-testid="profile-signout-btn"
            disabled={authBusy}
            onClick={() => void handleSignOut()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign out</span>
          </button>
        )}
      </div>

      {/* Security & Per-User Isolation Notice */}
      <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-300">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-blue-700 dark:text-blue-400" />
        <p>
          Accounts use salted scrypt password hashing and HTTP-only cookies. Each account maintains
          its own isolated encrypted API key vault—no API keys are shared between users.
        </p>
      </div>

      {issuedRecoveryCode && (
        <div
          data-testid="issued-recovery-code"
          className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/35 dark:text-emerald-200"
        >
          Save your password recovery code safely:{' '}
          <strong className="font-mono">{issuedRecoveryCode}</strong>
        </div>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-12">
        {/* Profile Preferences Editor */}
        <form
          onSubmit={(e) => void handleSaveProfile(e)}
          className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-7 dark:border-slate-800 dark:bg-[#111827]"
        >
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Learner profile</h2>

          <div className="space-y-1.5">
            <label
              htmlFor="profile-name"
              className="text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              Display name
            </label>
            <input
              id="profile-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="profile-bio"
              className="text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              Learning goal or note
            </label>
            <textarea
              id="profile-bio"
              rows={2}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="e.g. Preparing for travel, university interview, or daily speaking confidence..."
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={onOpenNativePicker}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-left hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900"
            >
              <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                Native language
              </span>
              <span className="text-sm font-semibold text-slate-900 dark:text-white">
                {nativeLang.name}
              </span>
            </button>
            <button
              type="button"
              onClick={onOpenTargetPicker}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-left hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900"
            >
              <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                Target language
              </span>
              <span className="text-sm font-semibold text-slate-900 dark:text-white">
                {targetLang.name}
              </span>
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="profile-level"
                className="text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                Proficiency level
              </label>
              <select
                id="profile-level"
                value={profile.level}
                onChange={(e) => onUpdateProfile({ level: e.target.value as ProficiencyLevel })}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              >
                {LEVELS.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="profile-goal"
                className="text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                Daily goal (minutes)
              </label>
              <input
                id="profile-goal"
                type="number"
                min={5}
                max={180}
                value={goal}
                onChange={(e) => setGoal(parseInt(e.target.value, 10) || 15)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="flex items-center gap-3 pt-2">
            <button
              type="submit"
              disabled={savingProfile}
              className="rounded-xl bg-blue-700 px-5 py-2.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              {savingProfile ? 'Saving...' : 'Save profile'}
            </button>
            {savedNotice && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                <Check className="h-3.5 w-3.5" />
                Saved
              </span>
            )}
          </div>
        </form>

        {/* Server Account Authentication Card */}
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-5 dark:border-slate-800 dark:bg-[#111827]">
          {isSignedIn && authUser ? (
            <div data-testid="active-account-card" className="space-y-4">
              <div className="space-y-1">
                <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  Signed in
                </p>
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  {authUser.name}
                </h2>
                <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                  {authUser.email}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Member since {new Date(authUser.createdAt).toLocaleDateString()}
                </p>
              </div>

              {onNavigate && (
                <button
                  type="button"
                  data-testid="goto-ai-providers-from-profile"
                  onClick={() => onNavigate('ai-providers')}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Manage Your AI Provider Keys</span>
                </button>
              )}
            </div>
          ) : (
            <>
              <div
                className="flex gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900"
                role="tablist"
              >
                {[
                  { id: 'login' as const, label: 'Sign in' },
                  { id: 'register' as const, label: 'Create account' },
                  { id: 'recover' as const, label: 'Recover' },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    data-testid={`auth-tab-${t.id}`}
                    aria-selected={authTab === t.id}
                    onClick={() => {
                      setAuthTab(t.id);
                      setAuthMsg(null);
                    }}
                    className={`flex-1 rounded-lg py-1.5 text-xs font-medium transition-colors ${
                      authTab === t.id
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {authMsg && (
                <p
                  role="alert"
                  data-testid="auth-status-message"
                  className={`rounded-lg px-3 py-2 text-xs ${
                    authMsg.type === 'error'
                      ? 'bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-300'
                      : 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                  }`}
                >
                  {authMsg.text}
                </p>
              )}

              {authTab === 'login' && (
                <form onSubmit={(e) => void handleLogin(e)} className="space-y-3">
                  <div>
                    <label
                      htmlFor="login-email"
                      className="text-xs font-medium text-slate-700 dark:text-slate-200"
                    >
                      Email
                    </label>
                    <input
                      id="login-email"
                      data-testid="login-email-input"
                      type="email"
                      required
                      value={authEmail}
                      onChange={(e) => setAuthEmail(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="login-pass"
                      className="text-xs font-medium text-slate-700 dark:text-slate-200"
                    >
                      Password
                    </label>
                    <div className="relative mt-1 flex items-center">
                      <input
                        id="login-pass"
                        data-testid="login-password-input"
                        type={showAuthPassword ? 'text' : 'password'}
                        required
                        value={authPassword}
                        onChange={(e) => setAuthPassword(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white py-2 pr-10 pl-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        aria-label={showAuthPassword ? 'Hide password' : 'Show password'}
                        onClick={() => setShowAuthPassword((v) => !v)}
                        className="absolute right-2 flex h-7 w-7 items-center justify-center rounded text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                      >
                        {showAuthPassword ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                  <button
                    type="submit"
                    data-testid="login-submit-btn"
                    disabled={authBusy}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
                  >
                    {authBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                    <span>Sign in</span>
                  </button>
                </form>
              )}

              {authTab === 'register' && (
                <form onSubmit={(e) => void handleRegister(e)} className="space-y-3">
                  <div>
                    <label
                      htmlFor="reg-name"
                      className="text-xs font-medium text-slate-700 dark:text-slate-200"
                    >
                      Full name
                    </label>
                    <input
                      id="reg-name"
                      data-testid="register-name-input"
                      type="text"
                      required
                      value={authName}
                      onChange={(e) => setAuthName(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="reg-email"
                      className="text-xs font-medium text-slate-700 dark:text-slate-200"
                    >
                      Email
                    </label>
                    <input
                      id="reg-email"
                      data-testid="register-email-input"
                      type="email"
                      required
                      value={authEmail}
                      onChange={(e) => setAuthEmail(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="reg-pass"
                      className="text-xs font-medium text-slate-700 dark:text-slate-200"
                    >
                      Password (min 6 chars)
                    </label>
                    <div className="relative mt-1 flex items-center">
                      <input
                        id="reg-pass"
                        data-testid="register-password-input"
                        type={showAuthPassword ? 'text' : 'password'}
                        minLength={6}
                        required
                        value={authPassword}
                        onChange={(e) => setAuthPassword(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white py-2 pr-10 pl-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        aria-label={showAuthPassword ? 'Hide password' : 'Show password'}
                        onClick={() => setShowAuthPassword((v) => !v)}
                        className="absolute right-2 flex h-7 w-7 items-center justify-center rounded text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                      >
                        {showAuthPassword ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                  <button
                    type="submit"
                    data-testid="register-submit-btn"
                    disabled={authBusy}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-blue-700 py-2.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
                  >
                    {authBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                    <span>Create free account</span>
                  </button>
                </form>
              )}

              {authTab === 'recover' && (
                <form onSubmit={(e) => void handleRecover(e)} className="space-y-3">
                  <div>
                    <label
                      htmlFor="rec-email"
                      className="text-xs font-medium text-slate-700 dark:text-slate-200"
                    >
                      Account email
                    </label>
                    <input
                      id="rec-email"
                      type="email"
                      required
                      value={authEmail}
                      onChange={(e) => setAuthEmail(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="rec-code"
                      className="text-xs font-medium text-slate-700 dark:text-slate-200"
                    >
                      Recovery code (e.g. LW-XXXX-XXXX)
                    </label>
                    <input
                      id="rec-code"
                      type="text"
                      required
                      value={recoveryInput}
                      onChange={(e) => setRecoveryInput(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="rec-pass"
                      className="text-xs font-medium text-slate-700 dark:text-slate-200"
                    >
                      New password
                    </label>
                    <input
                      id="rec-pass"
                      type="password"
                      minLength={6}
                      required
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
                  >
                    {authBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                    <span>Reset password</span>
                  </button>
                </form>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
