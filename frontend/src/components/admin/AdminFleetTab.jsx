import React, { useEffect, useState } from 'react';
import { MapPin, Navigation, Plus, Star, Trash2, Truck } from 'lucide-react';
import { apiRequest } from '../../services/api';

export function AdminFleetTab({ onNotify }) {
  const [partners, setPartners] = useState([]);
  const [form, setForm] = useState({ name: '', mobile: '', vehicle_type: 'Bike', max_capacity: 3 });

  const loadPartners = async () => {
    const res = await apiRequest('/admin/delivery-partners', { scope: 'admin' });
    setPartners(res.partners || []);
  };

  useEffect(() => {
    loadPartners();
  }, []);

  const handleAdd = async (e) => {
    e.preventDefault();
    try {
      await apiRequest('/admin/delivery-partners', { method: 'POST', scope: 'admin', body: form });
      setForm({ name: '', mobile: '', vehicle_type: 'Bike', max_capacity: 3 });
      onNotify('Delivery partner added.', 'success');
      loadPartners();
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  const handleAvailability = async (partner, nextStatus) => {
    try {
      const res = await apiRequest(`/admin/delivery-partners/${partner.id}`, {
        method: 'PUT',
        scope: 'admin',
        body: { availability_status: nextStatus },
      });
      if (res.reassigned?.length) {
        onNotify(`${partner.name} marked offline. Automatically reassigned ${res.reassigned.length} active order(s).`, 'warning');
      } else {
        onNotify(`${partner.name} is now ${nextStatus}.`, 'success');
      }
      loadPartners();
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  const handleCapacity = async (partner, maxCap) => {
    await apiRequest(`/admin/delivery-partners/${partner.id}`, {
      method: 'PUT',
      scope: 'admin',
      body: { max_capacity: Number(maxCap) },
    });
    loadPartners();
  };

  const handleSimulateMove = async (partner) => {
    await apiRequest(`/admin/delivery-partners/${partner.id}/simulate-move`, {
      method: 'POST',
      scope: 'admin',
      body: {},
    });
    onNotify(`Updated simulated GPS for ${partner.name}`, 'info');
    loadPartners();
  };

  const handleDelete = async (partner) => {
    try {
      await apiRequest(`/admin/delivery-partners/${partner.id}`, { method: 'DELETE', scope: 'admin' });
      onNotify('Partner removed.', 'info');
      loadPartners();
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Add Partner Form */}
      <form
        onSubmit={handleAdd}
        className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 flex flex-wrap items-end gap-3"
      >
        <div className="flex-1 min-w-[160px]">
          <label className="block text-xs font-semibold mb-1">Partner Name</label>
          <input
            type="text"
            required
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="Full Name"
            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
          />
        </div>
        <div className="w-36">
          <label className="block text-xs font-semibold mb-1">Mobile (10d)</label>
          <input
            type="tel"
            required
            maxLength={10}
            value={form.mobile}
            onChange={(e) => setForm({ ...form, mobile: e.target.value.replace(/\D/g, '') })}
            placeholder="9800112299"
            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
          />
        </div>
        <div className="w-36">
          <label className="block text-xs font-semibold mb-1">Vehicle</label>
          <select
            value={form.vehicle_type}
            onChange={(e) => setForm({ ...form, vehicle_type: e.target.value })}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
          >
            <option>Bike</option>
            <option>Scooter</option>
            <option>EV Scooter</option>
            <option>Bicycle</option>
          </select>
        </div>
        <div className="w-28">
          <label className="block text-xs font-semibold mb-1">Max Capacity</label>
          <input
            type="number"
            min={1}
            max={10}
            value={form.max_capacity}
            onChange={(e) => setForm({ ...form, max_capacity: Number(e.target.value) })}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
          />
        </div>
        <button type="submit" className="px-4 py-2 rounded-xl bg-orange-500 text-white text-xs font-bold flex items-center gap-1">
          <Plus className="w-4 h-4" /> Add Partner
        </button>
      </form>

      {/* Delivery Fleet & Simulation Panel */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-extrabold flex items-center gap-2">
              <Truck className="w-4 h-4 text-orange-500" /> Delivery Partners & Live Simulation Panel
            </h3>
            <p className="text-[11px] text-slate-500">
              Setting a partner to "offline" automatically triggers order reassignment to nearest available partners.
            </p>
          </div>
        </div>

        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 dark:bg-slate-800/70 text-[10px] text-slate-500 uppercase">
            <tr>
              <th className="p-3.5">Partner</th>
              <th className="p-3.5">Vehicle & Rating</th>
              <th className="p-3.5">GPS Location (Simulated)</th>
              <th className="p-3.5">Workload / Max Cap</th>
              <th className="p-3.5">Availability</th>
              <th className="p-3.5">Simulation Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {partners.map((p) => (
              <tr key={p.id}>
                <td className="p-3.5">
                  <span className="font-mono font-bold text-orange-600">{p.partner_code}</span>
                  <p className="font-bold">{p.name}</p>
                  <p className="text-[11px] text-slate-500">{p.mobile}</p>
                </td>
                <td className="p-3.5">
                  <p className="font-semibold">{p.vehicle_type}</p>
                  <p className="text-[11px] text-amber-500 flex items-center gap-1">
                    <Star className="w-3 h-3 fill-amber-400" /> {p.rating} ({p.completed_deliveries} done)
                  </p>
                </td>
                <td className="p-3.5 font-mono text-[11px]">
                  <span className="flex items-center gap-1">
                    <MapPin className="w-3 h-3 text-orange-500" /> {p.current_lat.toFixed(4)}, {p.current_lng.toFixed(4)}
                  </span>
                </td>
                <td className="p-3.5">
                  <div className="flex items-center gap-2">
                    <span className="font-bold">
                      {p.active_orders_count} /
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      defaultValue={p.max_capacity}
                      onBlur={(e) => handleCapacity(p, e.target.value)}
                      className="w-12 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-center"
                    />
                  </div>
                </td>
                <td className="p-3.5">
                  <select
                    value={p.availability_status}
                    onChange={(e) => handleAvailability(p, e.target.value)}
                    className={`px-2.5 py-1 rounded-lg font-bold text-[11px] border ${
                      p.availability_status === 'available'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : p.availability_status === 'busy'
                        ? 'bg-amber-50 text-amber-700 border-amber-200'
                        : 'bg-rose-50 text-rose-700 border-rose-200'
                    }`}
                  >
                    <option value="available">available</option>
                    <option value="busy">busy</option>
                    <option value="offline">offline</option>
                  </select>
                </td>
                <td className="p-3.5">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleSimulateMove(p)}
                      className="px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-orange-500 text-white font-bold flex items-center gap-1"
                    >
                      <Navigation className="w-3 h-3" /> Move GPS
                    </button>
                    <button
                      onClick={() => handleDelete(p)}
                      className="p-1.5 text-slate-400 hover:text-rose-500"
                      title="Delete Partner"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
