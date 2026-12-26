import React, { useEffect, useState } from 'react';
import { Users } from 'lucide-react';
import { apiRequest } from '../../services/api';

export function AdminCustomersTab({ onNotify }) {
  const [customers, setCustomers] = useState([]);

  const loadCustomers = async () => {
    const res = await apiRequest('/admin/customers', { scope: 'admin' });
    setCustomers(res.customers || []);
  };

  useEffect(() => {
    loadCustomers();
  }, []);

  const handleToggleCustomer = async (id) => {
    const res = await apiRequest(`/admin/customers/${id}/toggle-active`, { method: 'PUT', scope: 'admin' });
    onNotify(res.message, 'info');
    loadCustomers();
  };

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
      <div className="p-4 border-b border-slate-100 dark:border-slate-800 font-extrabold text-sm flex items-center gap-2">
        <Users className="w-4 h-4 text-orange-500" /> Registered Customers ({customers.length})
      </div>
      {customers.length === 0 ? (
        <p className="p-8 text-center text-xs text-slate-500">No registered customers yet.</p>
      ) : (
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 dark:bg-slate-800/70 text-[10px] uppercase text-slate-500">
            <tr>
              <th className="p-3.5">Customer Name</th>
              <th className="p-3.5">Email & Mobile</th>
              <th className="p-3.5">Verified</th>
              <th className="p-3.5">Orders</th>
              <th className="p-3.5">Total Spent</th>
              <th className="p-3.5">Account Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {customers.map((c) => (
              <tr key={c.id}>
                <td className="p-3.5 font-bold">{c.full_name}</td>
                <td className="p-3.5">
                  <p>{c.email}</p>
                  <p className="text-[11px] text-slate-500">{c.mobile}</p>
                </td>
                <td className="p-3.5">{c.is_verified ? 'Verified' : 'Pending'}</td>
                <td className="p-3.5">{c.order_count}</td>
                <td className="p-3.5 font-bold">₹{c.total_spent}</td>
                <td className="p-3.5">
                  <button
                    onClick={() => handleToggleCustomer(c.id)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                      c.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
                    }`}
                  >
                    {c.is_active ? 'Active' : 'Suspended'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
