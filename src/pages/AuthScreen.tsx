import { Capacitor } from '@capacitor/core';
import { useState } from 'react';
import { ArrowLeft, Eye, EyeOff, Lock, Mail, Martini, UserRound } from 'lucide-react';
import type { useAuth } from '../hooks/useAuth';
import { Card } from '../components/Card';

type Mode = 'signin' | 'signup' | 'reset';

export function AuthScreen({ auth }: { auth: ReturnType<typeof useAuth> }) {
  const [mode, setMode] = useState<Mode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<string | null>(null);

  const switchMode = (m: Mode) => {
    setMode(m);
    setInfo(null);
    auth.clearError();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setInfo(null);
    try {
      if (mode === 'signin') {
        await auth.signIn(email, password);
      } else if (mode === 'signup') {
        await auth.signUp(email, password, name);
      } else {
        const res = await auth.resetPassword(email);
        if (res !== null) setInfo('Password reset email sent. Check your inbox.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-5 py-10">
      <div className="mb-6 flex flex-col items-center text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-400/10 text-sky-400">
          <Martini className="h-7 w-7" strokeWidth={2.2} />
        </div>
        <h1 className="mt-3 text-[28px] font-extrabold tracking-tight">Smart Bartender</h1>
        <p className="mt-1 text-[13px] text-text-muted">
          {mode === 'signin'
            ? 'Sign in to sync your recipes, shelves and device profiles.'
            : mode === 'signup'
              ? 'Create your account to get started.'
              : 'Enter your email and we will send a reset link.'}
        </p>
      </div>

      <Card className="!p-5">
        {mode === 'reset' && (
          <button
            type="button"
            onClick={() => switchMode('signin')}
            className="mb-3 flex items-center gap-1.5 text-[12px] font-bold text-sky-300"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to sign in
          </button>
        )}

        <form onSubmit={(e) => void submit(e)} className="space-y-3">
          {mode === 'signup' && (
            <Field icon={<UserRound className="h-4 w-4" />} label="Name">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
                autoComplete="name"
                className="h-12 w-full bg-transparent text-[15px] outline-none"
              />
            </Field>
          )}

          <Field icon={<Mail className="h-4 w-4" />} label="Email">
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              className="h-12 w-full bg-transparent text-[15px] outline-none"
            />
          </Field>

          {mode !== 'reset' && (
            <Field
              icon={<Lock className="h-4 w-4" />}
              label="Password"
              right={
                <button
                  type="button"
                  onClick={() => setShowPw((v) => !v)}
                  aria-label={showPw ? 'Hide password' : 'Show password'}
                  className="p-1 text-text-muted"
                >
                  {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              }
            >
              <input
                type={showPw ? 'text' : 'password'}
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                className="h-12 w-full bg-transparent text-[15px] outline-none"
              />
            </Field>
          )}

          {auth.error && (
            <p className="rounded-xl border border-rose-400/40 bg-rose-500/10 px-3 py-2.5 text-[12px] text-rose-200">
              {auth.error}
            </p>
          )}
          {info && (
            <p className="rounded-xl border border-sky-400/40 bg-sky-400/10 px-3 py-2.5 text-[12px] text-sky-200">
              {info}
            </p>
          )}

          <button type="submit" disabled={busy} className="btn-primary h-12 w-full text-[15px]">
            {busy
              ? 'Please wait…'
              : mode === 'signin'
                ? 'Sign in'
                : mode === 'signup'
                  ? 'Create account'
                  : 'Send reset email'}
          </button>
        </form>

        {/* Apple's sign-in window cannot open inside the phone apps. */}
        {mode !== 'reset' && !Capacitor.isNativePlatform() && (
          <>
            <div className="my-4 flex items-center gap-3">
              <span className="h-px flex-1 bg-outline-soft" />
              <span className="text-[11px] font-semibold text-text-muted">or</span>
              <span className="h-px flex-1 bg-outline-soft" />
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void auth.signInApple()}
              className="btn-secondary h-12 w-full text-[14px]"
            >
               Sign in with Apple
            </button>
          </>
        )}

        <div className="mt-4 flex items-center justify-between text-[12px] font-semibold">
          {mode === 'signin' ? (
            <>
              <button type="button" onClick={() => switchMode('signup')} className="text-sky-300">
                Create account
              </button>
              <button type="button" onClick={() => switchMode('reset')} className="text-text-muted">
                Forgot password?
              </button>
            </>
          ) : mode === 'signup' ? (
            <button type="button" onClick={() => switchMode('signin')} className="mx-auto text-sky-300">
              Already have an account? Sign in
            </button>
          ) : null}
        </div>
      </Card>

      <p className="mt-4 text-center text-[11px] text-text-muted">
        Your personal recipes, ingredients, photos and device profiles are private to your account.
      </p>
    </div>
  );
}

function Field({
  icon,
  label,
  right,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-[12px] font-semibold text-text-muted">{label}</span>
      <span className="flex items-center gap-2 rounded-xl border border-outline bg-surface-2 px-3 text-text-muted focus-within:border-sky-400/60">
        {icon}
        {children}
        {right}
      </span>
    </label>
  );
}
