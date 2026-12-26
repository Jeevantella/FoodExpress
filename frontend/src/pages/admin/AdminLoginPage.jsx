import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, KeyRound, Lock, Mail, RefreshCw, ShieldAlert } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useAuth } from '../../context/AuthContext';

export function AdminLoginPage() {
  const [mode, setMode] = useState('credentials'); // 'credentials' | 'otp' | 'forgot_email' | 'forgot_reset'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const { adminUser, setAdminSession } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (adminUser) navigate('/admin', { replace: true });
  }, [adminUser, navigate]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [cooldown]);

  const handleCredentialsSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setLoading(true);
    try {
      const data = await apiRequest('/auth/admin/login', {
        method: 'POST',
        scope: 'admin',
        body: { email, password },
      });
      setCooldown(data.resendCooldownSeconds || 60);
      setInfo(data.message);
      setMode('otp');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleOtpSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await apiRequest('/auth/admin/verify-otp', {
        method: 'POST',
        scope: 'admin',
        body: { email, otp },
      });
      setAdminSession(data.token, data.user);
      navigate('/admin', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleForgotEmail = async (e) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setLoading(true);
    try {
      const data = await apiRequest('/auth/admin/forgot-password', {
        method: 'POST',
        scope: 'admin',
        body: { email },
      });
      setCooldown(data.resendCooldownSeconds || 60);
      setInfo(data.message);
      setMode('forgot_reset');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e) => {
    e.preventDefault();
    setError('');
    if (newPassword !== confirmPassword) {
      setError('New password and confirm password do not match.');
      return;
    }
    setLoading(true);
    try {
      const data = await apiRequest('/auth/admin/reset-password', {
        method: 'POST',
        scope: 'admin',
        body: { email, otp, newPassword, confirmPassword },
      });
      setInfo(data.message);
      setMode('credentials');
      setPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setOtp('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (cooldown > 0) return;
    setError('');
    try {
      const purpose = mode === 'forgot_reset' ? 'password_reset' : 'admin_signin';
      const data = await apiRequest('/auth/admin/resend-otp', {
        method: 'POST',
        scope: 'admin',
        body: { email, purpose },
      });
      setCooldown(data.resendCooldownSeconds || 60);
      setInfo(data.message);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center px-4 py-10">
      <div className="max-w-md w-full bg-slate-900 border border-slate-700/80 rounded-3xl p-8 shadow-2xl space-y-6">
        <div className="text-center">
          <div className="w-12 h-12 rounded-2xl bg-orange-500/20 border border-orange-500/50 text-orange-400 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-extrabold mt-4 text-white">Admin Portal</h1>
          <p className="text-xs text-slate-300 mt-1">
            {mode === 'forgot_email' || mode === 'forgot_reset'
              ? 'Administrator Password Recovery'
              : 'Sign in with your administrator credentials and email OTP'}
          </p>
        </div>

        {error && (
          <div className="p-3.5 rounded-xl bg-rose-950/80 border border-rose-700 text-xs text-rose-200 font-medium">
            {error}
          </div>
        )}
        {info && (
          <div className="p-3.5 rounded-xl bg-emerald-950/80 border border-emerald-700 text-xs text-emerald-200 font-medium">
            {info}
          </div>
        )}

        {mode === 'credentials' && (
          <form onSubmit={handleCredentialsSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-200 mb-1.5">Email Address</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter your email"
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-800 border border-slate-600 text-sm text-white placeholder-slate-400 outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-200 mb-1.5">Password</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                <input
                  type={showPass ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="w-full pl-10 pr-10 py-2.5 rounded-xl bg-slate-800 border border-slate-600 text-sm text-white placeholder-slate-400 outline-none focus:ring-2 focus:ring-orange-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  aria-label="Toggle password visibility"
                  className="absolute right-3 top-2.5 text-slate-400 hover:text-white"
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <div className="flex justify-end mt-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setMode('forgot_email');
                    setError('');
                    setInfo('');
                  }}
                  className="text-xs font-semibold text-orange-400 hover:text-orange-300 hover:underline"
                >
                  Forgot Password?
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl bg-orange-500 hover:bg-orange-400 text-white font-bold text-sm shadow-lg shadow-orange-500/25 disabled:opacity-60 transition-colors"
            >
              {loading ? 'Sending Verification OTP...' : 'Sign In with Email OTP'}
            </button>

            <div className="pt-3 border-t border-slate-800 text-center text-xs">
              <Link to="/" className="text-slate-300 hover:text-orange-400 font-medium">
                ← Return to Customer Storefront
              </Link>
            </div>
          </form>
        )}

        {mode === 'otp' && (
          <form onSubmit={handleOtpSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-200 mb-1.5">6-Digit Security OTP</label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                  placeholder="Enter 6-digit OTP"
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-800 border border-slate-600 text-sm font-mono tracking-[0.35em] text-white placeholder-slate-400 outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl bg-orange-500 hover:bg-orange-400 text-white font-bold text-sm shadow-lg shadow-orange-500/25 disabled:opacity-60"
            >
              {loading ? 'Verifying...' : 'Verify & Open Dashboard'}
            </button>

            <div className="flex items-center justify-between text-xs">
              <button type="button" onClick={() => setMode('credentials')} className="text-slate-300 hover:text-white">
                ← Back
              </button>
              <button
                type="button"
                disabled={cooldown > 0}
                onClick={handleResend}
                className="flex items-center gap-1 text-orange-400 hover:text-orange-300 disabled:text-slate-500 font-semibold"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend OTP'}
              </button>
            </div>
          </form>
        )}

        {mode === 'forgot_email' && (
          <form onSubmit={handleForgotEmail} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-200 mb-1.5">Administrator Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Enter your email"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800 border border-slate-600 text-sm text-white placeholder-slate-400 outline-none focus:ring-2 focus:ring-orange-500"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl bg-orange-500 hover:bg-orange-400 text-white font-bold text-sm"
            >
              {loading ? 'Sending OTP...' : 'Send Reset OTP'}
            </button>
            <button
              type="button"
              onClick={() => setMode('credentials')}
              className="w-full text-xs text-slate-300 hover:text-white font-medium"
            >
              ← Back to Admin Sign In
            </button>
          </form>
        )}

        {mode === 'forgot_reset' && (
          <form onSubmit={handleResetPassword} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-200 mb-1.5">6-Digit OTP</label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                placeholder="Enter 6-digit OTP"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800 border border-slate-600 text-sm font-mono tracking-[0.35em] text-white outline-none focus:ring-2 focus:ring-orange-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-200 mb-1.5">New Password</label>
              <input
                type={showPass ? 'text' : 'password'}
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Enter new password"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800 border border-slate-600 text-sm text-white outline-none focus:ring-2 focus:ring-orange-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-200 mb-1.5">Confirm New Password</label>
              <input
                type={showPass ? 'text' : 'password'}
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Confirm password"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800 border border-slate-600 text-sm text-white outline-none focus:ring-2 focus:ring-orange-500"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl bg-orange-500 hover:bg-orange-400 text-white font-bold text-sm"
            >
              {loading ? 'Resetting...' : 'Reset Admin Password'}
            </button>
            <div className="flex items-center justify-between text-xs">
              <button type="button" onClick={() => setMode('credentials')} className="text-slate-300 hover:text-white">
                ← Cancel
              </button>
              <button
                type="button"
                disabled={cooldown > 0}
                onClick={handleResend}
                className="text-orange-400 disabled:text-slate-500 font-semibold"
              >
                {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend OTP'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
