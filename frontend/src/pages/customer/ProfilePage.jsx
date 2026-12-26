import React, { useEffect, useState } from 'react';
import { MapPin, User } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { useLocationContext } from '../../context/LocationContext';
import { LocationPickerModal } from '../../components/customer/LocationPickerModal';

export function ProfilePage() {
  const { updateCustomerUser } = useAuth();
  const { pushToast } = useSocket();
  const { savedAddresses, refreshSavedAddresses } = useLocationContext();
  const [profile, setProfile] = useState({ full_name: '', email: '', mobile: '' });

  const loadData = async () => {
    const data = await apiRequest('/customer/profile', { scope: 'customer' });
    setProfile(data.user);
    await refreshSavedAddresses();
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    try {
      const res = await apiRequest('/customer/profile', {
        method: 'PUT',
        scope: 'customer',
        body: { full_name: profile.full_name, mobile: profile.mobile },
      });
      updateCustomerUser(res.user);
      pushToast({ title: 'Profile Saved', message: res.message, type: 'success' });
    } catch (err) {
      pushToast({ title: 'Error', message: err.message, type: 'error' });
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 grid md:grid-cols-12 gap-6">
      <div className="md:col-span-5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 h-fit">
        <h1 className="text-xl font-extrabold flex items-center gap-2 mb-4">
          <User className="w-5 h-5 text-orange-500" /> Customer Profile
        </h1>
        <form onSubmit={handleSaveProfile} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1">Full Name</label>
            <input
              type="text"
              required
              value={profile.full_name}
              onChange={(e) => setProfile({ ...profile, full_name: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Email (Verified)</label>
            <input
              type="email"
              disabled
              value={profile.email}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/50 text-sm text-slate-500"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Mobile Number</label>
            <input
              type="tel"
              required
              maxLength={10}
              value={profile.mobile}
              onChange={(e) => setProfile({ ...profile, mobile: e.target.value.replace(/\D/g, '') })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
            />
          </div>
          <button type="submit" className="w-full py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-sm font-bold">
            Update Profile
          </button>
        </form>
      </div>

      <div className="md:col-span-7 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-extrabold flex items-center gap-2">
            <MapPin className="w-5 h-5 text-orange-500" /> Manage Delivery Addresses ({savedAddresses.length})
          </h2>
        </div>
        <LocationPickerModal inlineMode isOpen />
      </div>
    </div>
  );
}
