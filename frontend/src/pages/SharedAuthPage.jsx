import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Building2, KeyRound, Lock, Mail, Phone, User } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { getHubPortalUrl } from '../config/portal';

export function SharedAuthPage({ defaultRole = 'customer', allowRoleSwitch = true }) {
  const [tab, setTab] = useState('signin');
  const [role, setRole] = useState(defaultRole);
  const [mode, setMode] = useState('form');
  const [form, setForm] = useState({
    fullName: '',
    email: '',
    mobile: '',
    password: '',
    confirmPassword: '',
    inviteCode: '',
    hubId: '',
    otp: '',
  });
  const [purpose, setPurpose] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [hubs, setHubs] = useState([]);
  const { customerUser, hubUser, setCustomerSession, setHubSession } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    setRole(defaultRole);
    setMode('form');
  }, [defaultRole]);

  useEffect(() => {
    if (customerUser) navigate(location.state?.from || '/', { replace: true });
  }, [customerUser, navigate, location.state]);

  useEffect(() => {
    if (hubUser) navigate('/hub/dashboard', { replace: true });
  }, [hubUser, navigate]);

  useEffect(() => {
    if (role !== 'manager') return;
    apiRequest('/auth/hubs')
      .then((data) => setHubs(data.hubs || []))
      .catch(() => setHubs([]));
  }, [role]);

  const switchTab = (nextTab) => {
    setTab(nextTab);
    setMode('form');
    setError('');
    setInfo('');
  };

  const switchRole = (nextRole) => {
    setRole(nextRole);
    setMode('form');
    setError('');
    setInfo('');
  };

  const update = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  const submit = async (event) => {
    event.preventDefault();
    setLoading(true);
    setError('');
    setInfo('');
    try {
      if (tab === 'signin') {
        const data = await apiRequest('/auth/login', {
          method: 'POST',
          body: { role, email: form.email, password: form.password },
        });
        if (data.requiresOtp) {
          setPurpose(data.purpose || 'admin_signin');
          setMode('otp');
          setInfo(data.message);
        } else if (role === 'customer' && data.token) {
          setCustomerSession(data.token, data.user);
          navigate(location.state?.from || '/', { replace: true });
        }
      } else {
        if (form.password !== form.confirmPassword) throw new Error('Passwords do not match.');
        const data = await apiRequest('/auth/register', {
          method: 'POST',
          body: {
            role,
            fullName: form.fullName,
            email: form.email,
            mobile: form.mobile,
            password: form.password,
            confirmPassword: form.confirmPassword,
            inviteCode: form.inviteCode,
            hubId: form.hubId ? Number(form.hubId) : undefined,
          },
        });
        setPurpose(data.purpose || 'signup');
        setMode('otp');
        setInfo(data.message);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const verifyOtp = async (event) => {
    event.preventDefault();
    setLoading(true);
    setError('');
    try {
      const data = await apiRequest('/auth/verify-otp', {
        method: 'POST',
        body: { role, email: form.email, otp: form.otp, purpose },
      });
      if (role === 'manager') {
        setHubSession(data.token, data.user);
        navigate('/hub/dashboard', { replace: true });
      } else {
        setCustomerSession(data.token, data.user);
        navigate(location.state?.from || '/', { replace: true });
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950 px-4 py-10 text-white">
      <div className="w-full max-w-md rounded-3xl border border-slate-700 bg-slate-900 p-7 shadow-2xl">
        <div className="text-center">
          {role === 'manager' ? <Building2 className="mx-auto h-12 w-12 text-teal-400" /> : <User className="mx-auto h-12 w-12 text-orange-400" />}
          <h1 className="mt-3 text-2xl font-extrabold">FoodExpress {role === 'manager' ? 'Hub Manager' : 'Account'}</h1>
        </div>

        {allowRoleSwitch && (
          <div className="mt-6 grid grid-cols-2 gap-1 rounded-xl bg-slate-800 p-1">
            {['customer', 'manager'].map((item) => (
              <button key={item} type="button" onClick={() => switchRole(item)} className={`rounded-lg py-2 text-xs font-bold ${role === item ? 'bg-teal-500 text-white' : 'text-slate-300'}`}>
                {item === 'customer' ? 'Customer (User)' : 'Hub Manager'}
              </button>
            ))}
          </div>
        )}

        {mode !== 'otp' && (
          <div className="mt-4 grid grid-cols-2 gap-1 rounded-xl bg-slate-800 p-1">
            <button type="button" onClick={() => switchTab('signin')} className={`rounded-lg py-2 text-xs font-bold ${tab === 'signin' ? 'bg-white text-slate-900' : 'text-slate-300'}`}>Sign In</button>
            <button type="button" onClick={() => switchTab('signup')} className={`rounded-lg py-2 text-xs font-bold ${tab === 'signup' ? 'bg-white text-slate-900' : 'text-slate-300'}`}>Create Account</button>
          </div>
        )}

        {error && <div className="mt-4 rounded-xl border border-rose-700 bg-rose-950 p-3 text-xs text-rose-200">{error}</div>}
        {info && <div className="mt-4 rounded-xl border border-emerald-700 bg-emerald-950 p-3 text-xs text-emerald-200">{info}</div>}

        {mode === 'otp' ? (
          <form onSubmit={verifyOtp} className="mt-5 space-y-4">
            <label className="block text-xs font-semibold">6-Digit Email OTP
              <div className="relative mt-1.5">
                <KeyRound className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
                <input required maxLength={6} value={form.otp} onChange={update('otp')} className="w-full rounded-xl border border-slate-600 bg-slate-800 py-2.5 pl-10 pr-3 text-sm tracking-[0.35em]" />
              </div>
            </label>
            <button disabled={loading} className="w-full rounded-xl bg-teal-500 py-3 text-sm font-bold">{loading ? 'Verifying...' : 'Verify & Continue'}</button>
          </form>
        ) : (
          <form onSubmit={submit} className="mt-5 space-y-4">
            {tab === 'signup' && (
              <label className="block text-xs font-semibold">Full Name
                <input required value={form.fullName} onChange={update('fullName')} className="mt-1.5 w-full rounded-xl border border-slate-600 bg-slate-800 px-3 py-2.5 text-sm" />
              </label>
            )}
            <label className="block text-xs font-semibold">Email
              <div className="relative mt-1.5">
                <Mail className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
                <input required type="email" value={form.email} onChange={update('email')} className="w-full rounded-xl border border-slate-600 bg-slate-800 py-2.5 pl-10 pr-3 text-sm" />
              </div>
            </label>
            {tab === 'signup' && role === 'customer' && (
              <label className="block text-xs font-semibold">Mobile
                <div className="relative mt-1.5">
                  <Phone className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
                  <input required value={form.mobile} onChange={update('mobile')} className="w-full rounded-xl border border-slate-600 bg-slate-800 py-2.5 pl-10 pr-3 text-sm" />
                </div>
              </label>
            )}
            {tab === 'signup' && role === 'manager' && (
              <>
                <label className="block text-xs font-semibold">Hub Invite Code
                  <input required value={form.inviteCode} onChange={update('inviteCode')} className="mt-1.5 w-full rounded-xl border border-slate-600 bg-slate-800 px-3 py-2.5 text-sm" />
                </label>
                <label className="block text-xs font-semibold">Central Hub
                  <select required value={form.hubId} onChange={update('hubId')} className="mt-1.5 w-full rounded-xl border border-slate-600 bg-slate-800 px-3 py-2.5 text-sm">
                    <option value="">Select hub</option>
                    {hubs.map((hub) => <option key={hub.id} value={hub.id}>{hub.name}</option>)}
                  </select>
                </label>
              </>
            )}
            <label className="block text-xs font-semibold">Password
              <div className="relative mt-1.5">
                <Lock className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
                <input required type="password" value={form.password} onChange={update('password')} className="w-full rounded-xl border border-slate-600 bg-slate-800 py-2.5 pl-10 pr-3 text-sm" />
              </div>
            </label>
            {tab === 'signup' && (
              <label className="block text-xs font-semibold">Confirm Password
                <input required type="password" value={form.confirmPassword} onChange={update('confirmPassword')} className="mt-1.5 w-full rounded-xl border border-slate-600 bg-slate-800 px-3 py-2.5 text-sm" />
              </label>
            )}
            <button disabled={loading} className="w-full rounded-xl bg-teal-500 py-3 text-sm font-bold">{loading ? 'Please wait...' : tab === 'signin' ? 'Sign In' : 'Create Account'}</button>
          </form>
        )}
        <div className="mt-5 text-center">
          {role === 'manager' ? <Link to="/" className="text-xs text-slate-400 hover:text-white">Return to storefront</Link> : allowRoleSwitch ? <Link to="/hub/login" className="text-xs text-slate-400 hover:text-white">Hub Manager Login</Link> : <a href={getHubPortalUrl('/login')} className="text-xs text-slate-400 hover:text-white">Hub Manager Login</a>}
        </div>
      </div>
    </div>
  );
}
