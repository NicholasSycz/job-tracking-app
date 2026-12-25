import React, { useState, useEffect } from "react";
import { Mail, Lock, Loader2, ArrowRight, User, Eye, EyeOff } from "lucide-react";
import Brand from "./layout/Brand";
import Flight from "./layout/Flight";
import { AuthUser } from "../types";
import { API_BASE_URL } from "../config";

interface Props {
  onLogin: (user: AuthUser) => void;
  inviteToken?: string | null;
  initialResetToken?: string | null;
}

type AuthMode = "login" | "signup" | "forgot-password" | "reset-password";

const LoginView: React.FC<Props> = ({ onLogin, inviteToken, initialResetToken }) => {
  const [mode, setMode] = useState<AuthMode>(initialResetToken ? "reset-password" : inviteToken ? "signup" : "login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [password, setPassword] = useState("");
  const [resetToken, setResetToken] = useState(initialResetToken ?? "");
  const [isLoading, setIsLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [googleConfigured, setGoogleConfigured] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);

  // Check if Google OAuth is configured
  useEffect(() => {
    fetch(`${API_BASE_URL}/auth/google/status`)
      .then((res) => res.json())
      .then((data) => setGoogleConfigured(data.configured))
      .catch(() => setGoogleConfigured(false));
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);
    setSuccessMessage(null);

    try {
      let endpoint = "";
      let body: Record<string, unknown> = {};

      switch (mode) {
        case "login":
          endpoint = "/auth/login";
          body = { email, password };
          break;
        case "signup":
          endpoint = "/auth/signup";
          body = { name, email, password, ...(inviteToken ? { inviteToken } : {}) };
          break;
        case "forgot-password":
          endpoint = "/auth/forgot-password";
          body = { email };
          break;
        case "reset-password":
          endpoint = "/auth/reset-password";
          body = { token: resetToken, password };
          break;
      }

      const res = await fetch(`${API_BASE_URL}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setError(data?.error ?? "Operation failed");
        return;
      }

      // Handle different response types
      if (mode === "forgot-password") {
        setSuccessMessage(data.message || "Check your email for a password reset link.");
        return;
      }

      if (mode === "reset-password") {
        setSuccessMessage(data.message || "Password reset successfully. You can now log in.");
        setMode("login");
        setPassword("");
        setResetToken("");
        return;
      }

      // Login or signup success
      localStorage.setItem("auth_token", data.token);
      if (data.tenantId) {
        localStorage.setItem("tenant_id", data.tenantId);
      }

      // Merge tenant role onto the user; backend returns it alongside the user object.
      onLogin({ ...(data.user as AuthUser), role: data.role ?? null });
    } catch (err) {
      console.error(err);
      setError("Network error. Is the backend running?");
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleLogin = () => {
    if (!googleConfigured) {
      setError("Google OAuth is not configured. Please use email login.");
      return;
    }
    setIsGoogleLoading(true);
    // Redirect to Google OAuth endpoint
    window.location.href = `${API_BASE_URL}/auth/google`;
  };

  return (
    <div className="auth-layout">
      <Flight />
      <div className="auth-content">
        <h1><Brand /></h1>
        <div className="auth-form">
          <h2>
            {mode === "login" && "Welcome back"}
            {mode === "signup" && "Create your account"}
            {mode === "forgot-password" && "Forgot your password?"}
            {mode === "reset-password" && "Set a new password"}
          </h2>
          <p className="auth-intro">
            {mode === "login" && "Sign in to your JobJourney account."}
            {mode === "signup" && (inviteToken
              ? "Create an account to join the workspace you were invited to."
              : "Keep your applications, interviews and follow-ups together.")}
            {mode === "forgot-password" && "Enter your email to receive a reset link."}
            {mode === "reset-password" && "Choose a password with at least six characters."}
          </p>

          {/* Google Login Button - only show for login/signup */}
          {googleConfigured && (mode === "login" || mode === "signup") && (
          <button
            onClick={handleGoogleLogin}
            disabled={isLoading || isGoogleLoading}
            className="google-signin"
          >
            {isGoogleLoading ? (
              <Loader2 size={20} className="animate-spin text-emerald-500" />
            ) : (
              <svg className="w-5 h-5" viewBox="0 0 24 24">
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                />
              </svg>
            )}
            <span>
              {mode === "login"
                ? "Continue with Google"
                : "Sign up with Google"}
            </span>
          </button>
          )}

          {googleConfigured && (mode === "login" || mode === "signup") && (
          <div className="relative flex items-center mb-6">
            <div className="flex-grow border-t border-slate-100 dark:border-slate-800"></div>
            <span className="flex-shrink mx-4 text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-600">
              {mode === "login" ? "or use email" : "or create account"}
            </span>
            <div className="flex-grow border-t border-slate-100 dark:border-slate-800"></div>
          </div>
          )}

          {error && (
            <div role="alert" className="mb-4 text-xs font-semibold text-red-600 bg-red-50 dark:bg-red-900/30 dark:text-red-300 px-3 py-2 rounded-xl">
              {error}
            </div>
          )}

          {successMessage && (
            <div className="mb-4 text-xs font-semibold text-emerald-600 bg-emerald-50 dark:bg-emerald-900/30 dark:text-emerald-300 px-3 py-2 rounded-xl">
              {successMessage}
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            className="space-y-5 animate-in fade-in slide-in-from-bottom-2 duration-300"
          >
            {mode === "signup" && (
              <div className="space-y-1.5 animate-in zoom-in-95 duration-200">
                <label htmlFor="auth-name">Full name
                </label>
                <div className="relative">
                  <User
                    className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
                    size={18}
                  />
                  <input
                    id="auth-name" autoComplete="name" type="text"
                    required={mode === "signup"}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Alex Explorer"
                    className="auth-input"
                  />
                </div>
              </div>
            )}

            {(mode === "login" || mode === "signup" || mode === "forgot-password") && (
              <div className="space-y-1.5">
                <label htmlFor="auth-email">Email address
                </label>
                <div className="relative">
                  <Mail
                    className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
                    size={18}
                  />
                  <input
                    id="auth-email" autoComplete="email" type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@company.com"
                    className="auth-input"
                  />
                </div>
              </div>
            )}

            {(mode === "login" || mode === "signup" || mode === "reset-password") && (
              <div className="space-y-1.5">
                <div className="flex justify-between items-center">
                  <label htmlFor="auth-password">
                    {mode === "reset-password" ? "New Password" : "Password"}
                  </label>
                  {mode === "login" && (
                    <button
                      type="button"
                      onClick={() => {
                        setPasswordVisible(false);
                        setMode("forgot-password");
                        setError(null);
                        setSuccessMessage(null);
                      }}
                      className="auth-link"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock
                    className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
                    size={18}
                  />
                  <input
                    id="auth-password"
                    type={passwordVisible ? "text" : "password"}
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    minLength={6}
                    className="auth-input"
                  />
                  <button type="button" className="password-toggle"
                    aria-label={passwordVisible ? "Hide password" : "Show password"}
                    onClick={() => setPasswordVisible(visible => !visible)}>
                    {passwordVisible ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={isLoading || isGoogleLoading}
              className="auth-submit group"
            >
              {isLoading ? (
                <Loader2 size={20} className="animate-spin" />
              ) : (
                <>
                  <span>
                    {mode === "login" && "Sign In"}
                    {mode === "signup" && "Create Account"}
                    {mode === "forgot-password" && "Send Reset Link"}
                    {mode === "reset-password" && "Reset Password"}
                  </span>
                  <ArrowRight
                    size={18}
                    className="group-hover:translate-x-1 transition-transform"
                  />
                </>
              )}
            </button>
          </form>

          <div className="auth-switch">
            {(mode === "login" || mode === "signup") && (
              <>
                <p>
                  {mode === "login"
                    ? "New to JobJourney?"
                    : "Already have an account?"}
                </p>
                <button
                  onClick={() => {
                    setPasswordVisible(false);
                    setMode(mode === "login" ? "signup" : "login");
                    setError(null);
                    setSuccessMessage(null);
                  }}
                  className="text-emerald-600 dark:text-emerald-400 font-bold text-sm hover:underline transition-colors"
                >
                  {mode === "login" ? "Create an account" : "Sign In instead"}
                </button>
              </>
            )}
            {(mode === "forgot-password" || mode === "reset-password") && (
              <button
                onClick={() => {
                  setMode("login");
                  setError(null);
                  setSuccessMessage(null);
                }}
                className="text-emerald-600 dark:text-emerald-400 font-bold text-sm hover:underline transition-colors"
              >
                Back to Sign In
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default LoginView;
