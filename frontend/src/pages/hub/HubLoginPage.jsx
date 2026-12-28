import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Building2, KeyRound, Lock, Mail } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useAuth } from '../../context/AuthContext';

export function HubLoginPage() {
  const [mode, setMode] = useState('credentials');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const { loading: authLoading, hubUser, setHubSession } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!authLoading && hubUser) navigate('/hub/dashboard', { replace: true });
  }, [authLoading, hubUser, navigate]);

  const submitCredentials = async (event) => {
    event.preventDefault();
    setLoading(true);
    setError('');
    setInfo('');
    try {
      const data = await apiRequest('/auth/hub-manager/login', {
        method: 'POST',
        scope: 'hub',
        body: { email, password },
      });
      if (data.token && data.user) {
        setHubSession(data.token, data.user);
        return;
      }
      setInfo(data.message);
      setMode('otp');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const submitOtp = async (event) => {
    event.preventDefault();
    setLoading(true);
    setError('');
    try {
      const data = await apiRequest('/auth/hub-manager/verify-otp', {
        method: 'POST',
        scope: 'hub',
        body: { email, otp },
      });
      setHubSession(data.token, data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const resendOtp = async () => {
    setResending(true);
    setError('');
    try {
      const data = await apiRequest('/auth/hub-manager/resend-otp', {
        method: 'POST',
        scope: 'hub',
        body: { email },
      });
      setInfo(data.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center px-4">
      <div className="w-full max-w-md rounded-3xl border border-slate-700 bg-slate-900 p-8 space-y-5">
        <div className="text-center">
          <Building2 className="w-12 h-12 mx-auto text-teal-400" />
          <h1 className="text-2xl font-extrabold mt-3">Hub Manager Console</h1>
          <p className="text-xs text-slate-400 mt-1">Password + email OTP sign in</p>
        </div>
        {error && <div className="rounded-xl bg-rose-950 border border-rose-700 p-3 text-xs text-rose-200">{error}</div>}
        {info && <div className="rounded-xl bg-emerald-950 border border-emerald-700 p-3 text-xs text-emerald-200">{info}</div>}
        {mode === 'credentials' ? (
          <form onSubmit={submitCredentials} className="space-y-4">
            <label className="block text-xs font-semibold">Email
              <div className="relative mt-1.5">
                <Mail className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full rounded-xl border border-slate-600 bg-slate-800 py-2.5 pl-10 pr-3 text-sm" />
              </div>
            </label>
            <label className="block text-xs font-semibold">Password
              <div className="relative mt-1.5">
                <Lock className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                <input required type="password" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full rounded-xl border border-slate-600 bg-slate-800 py-2.5 pl-10 pr-3 text-sm" />
              </div>
            </label>
            <button disabled={loading} className="w-full rounded-xl bg-teal-500 py-3 text-sm font-bold">{loading ? 'Sending...' : 'Continue'}</button>
          </form>
        ) : (
          <form onSubmit={submitOtp} className="space-y-4">
            <label className="block text-xs font-semibold">6-Digit OTP
              <div className="relative mt-1.5">
                <KeyRound className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                <input required maxLength={6} inputMode="numeric" value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} className="w-full rounded-xl border border-slate-600 bg-slate-800 py-2.5 pl-10 pr-3 text-sm tracking-[0.35em]" />
              </div>
            </label>
            <button disabled={loading} className="w-full rounded-xl bg-teal-500 py-3 text-sm font-bold">{loading ? 'Verifying...' : 'Open Dashboard'}</button>
            <button
              type="button"
              disabled={resending}
              onClick={resendOtp}
              className="w-full rounded-xl border border-slate-600 py-2.5 text-xs font-bold text-slate-200 disabled:opacity-60"
            >
              {resending ? 'Resending...' : 'Resend OTP'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
