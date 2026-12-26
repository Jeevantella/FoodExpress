import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Navigation, Package, RefreshCw, Truck, X } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { StatusBadge } from '../common/StatusBadge';

const ORDER_STATUSES = [
  'Order Placed',
  'Order Confirmed',
  'Preparing Food',
  'Ready for Pickup',
  'Delivery Partner Assigned',
  'Picked Up',
  'Out for Delivery',
  'Delivered',
];

export function AdminOrdersTab({ onNotify }) {
  const [orders, setOrders] = useState([]);
  const [partners, setPartners] = useState([]);
  const [filterStatus, setFilterStatus] = useState('');
  const [search, setSearch] = useState('');
  const [assignModal, setAssignModal] = useState(null);
  const [selectedPartnerId, setSelectedPartnerId] = useState('');

  const loadOrders = async () => {
    const qs = new URLSearchParams({ type: 'real', limit: '50' });
    if (filterStatus) qs.set('status', filterStatus);
    if (search) qs.set('q', search);
    const [ordRes, partRes] = await Promise.all([
      apiRequest(`/admin/orders?${qs.toString()}`, { scope: 'admin' }),
      apiRequest('/admin/delivery-partners', { scope: 'admin' }),
    ]);
    setOrders(ordRes.orders || []);
    setPartners(partRes.partners || []);
  };

  useEffect(() => {
    loadOrders();
  }, [filterStatus]);

  const handleAccept = async (id) => {
    try {
      await apiRequest(`/admin/orders/${id}/accept`, { method: 'POST', scope: 'admin' });
      onNotify('Order accepted and confirmed.', 'success');
      loadOrders();
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  const handleReject = async (id) => {
    const reason = window.prompt('Enter rejection reason:', 'Item unavailable');
    if (!reason) return;
    try {
      await apiRequest(`/admin/orders/${id}/reject`, { method: 'POST', scope: 'admin', body: { reason } });
      onNotify('Order rejected.', 'warning');
      loadOrders();
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  const handleStatusChange = async (id, status) => {
    try {
      await apiRequest(`/admin/orders/${id}/status`, { method: 'PUT', scope: 'admin', body: { status } });
      onNotify(`Order status updated to ${status}`, 'success');
      loadOrders();
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  const handleAssign = async (orderId, partnerId = null) => {
    try {
      const res = await apiRequest(`/admin/orders/${orderId}/assign`, {
        method: 'POST',
        scope: 'admin',
        body: partnerId ? { partnerId: Number(partnerId) } : {},
      });
      onNotify(res.message, 'success');
      setAssignModal(null);
      loadOrders();
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center gap-3">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && loadOrders()}
          placeholder="Search order ID, customer, or restaurant..."
          className="flex-1 min-w-[200px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
        />
        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
          className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold"
        >
          <option value="">All Statuses</option>
          {[...ORDER_STATUSES, 'Cancelled', 'Rejected'].map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <button onClick={loadOrders} className="px-3.5 py-2 rounded-xl bg-orange-500 text-white text-xs font-bold flex items-center gap-1">
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      {orders.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center space-y-2">
          <Package className="w-10 h-10 text-slate-400 mx-auto" />
          <p className="text-sm font-bold text-slate-700 dark:text-slate-300">No orders yet.</p>
          <p className="text-xs text-slate-500">New customer orders will appear here automatically in real time.</p>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-500 uppercase text-[10px]">
              <tr>
                <th className="p-3.5">Order ID</th>
                <th className="p-3.5">Customer</th>
                <th className="p-3.5">Restaurant</th>
                <th className="p-3.5">Amount & Payment</th>
                <th className="p-3.5">Order Status</th>
                <th className="p-3.5">Assigned Delivery Partner</th>
                <th className="p-3.5">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {orders.map((ord) => {
                const isTerminal = ['Delivered', 'Cancelled', 'Rejected'].includes(ord.status);
                return (
                  <tr key={ord.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="p-3.5">
                      <span className="font-mono font-extrabold text-orange-600">#{ord.order_number}</span>
                      <p className="text-[10px] text-slate-400 mt-0.5">{new Date(ord.created_at + 'Z').toLocaleString()}</p>
                    </td>
                    <td className="p-3.5 font-bold">{ord.customer_name}</td>
                    <td className="p-3.5">
                      <p className="font-semibold">{ord.restaurant_name}</p>
                      <p className="text-[10px] text-slate-400 truncate max-w-[180px]">
                        {ord.items.map((i) => `${i.quantity}× ${i.item_name}`).join(', ')}
                      </p>
                    </td>
                    <td className="p-3.5">
                      <p className="font-extrabold">₹{ord.total_amount}</p>
                      <p className="text-[10px] text-slate-500 uppercase">
                        {ord.payment_method === 'cod' ? 'Cash on Delivery' : 'Online'} ({ord.payment_status})
                      </p>
                    </td>
                    <td className="p-3.5 space-y-1.5">
                      <StatusBadge status={ord.status} />
                      {!isTerminal && (() => {
                        const idx = ORDER_STATUSES.indexOf(ord.status);
                        const nextStage = idx >= 0 && idx + 1 < ORDER_STATUSES.length ? ORDER_STATUSES[idx + 1] : null;
                        if (!nextStage) return null;
                        return (
                          <button
                            type="button"
                            onClick={() => handleStatusChange(ord.id, nextStage)}
                            className="block mt-1 px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-orange-500 hover:opacity-90 text-white text-[11px] font-bold"
                          >
                            Next: {nextStage}
                          </button>
                        );
                      })()}
                    </td>
                    <td className="p-3.5">
                      {ord.assignment ? (
                        <div>
                          <p className="font-bold">{ord.assignment.partner_name}</p>
                          <p className="text-[10px] text-slate-500">
                            {ord.assignment.vehicle_type} ({ord.assignment.assignment_mode})
                          </p>
                        </div>
                      ) : (
                        <span className="text-[11px] text-amber-600 font-semibold">
                          {ord.queue_status === 'queued' ? `Pending Queue (#${ord.queue_position || '-'})` : 'Unassigned'}
                        </span>
                      )}
                    </td>
                    <td className="p-3.5">
                      <div className="flex flex-wrap gap-1.5">
                        {ord.status === 'Order Placed' && (
                          <>
                            <button
                              onClick={() => handleAccept(ord.id)}
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold flex items-center gap-1"
                            >
                              <Check className="w-3 h-3" /> Accept
                            </button>
                            <button
                              onClick={() => handleReject(ord.id)}
                              className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold flex items-center gap-1"
                            >
                              <X className="w-3 h-3" /> Reject
                            </button>
                          </>
                        )}
                        {!isTerminal && (
                          <>
                            <button
                              onClick={() => handleAssign(ord.id, null)}
                              className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-bold flex items-center gap-1"
                            >
                              <Truck className="w-3 h-3" /> Auto-Assign
                            </button>
                            <button
                              onClick={() => {
                                setAssignModal(ord);
                                setSelectedPartnerId('');
                              }}
                              className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-bold"
                            >
                              Assign
                            </button>
                          </>
                        )}
                        <Link
                          to={`/orders/${ord.id}/track`}
                          className="px-2.5 py-1 rounded-lg border border-orange-400 text-orange-600 font-bold flex items-center gap-1"
                        >
                          <Navigation className="w-3 h-3" /> Track
                        </Link>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Manual Assignment Modal */}
      {assignModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 border border-slate-200 dark:border-slate-800 space-y-4">
            <h3 className="text-base font-extrabold">Assign Delivery Partner to #{assignModal.order_number}</h3>
            <select
              value={selectedPartnerId}
              onChange={(e) => setSelectedPartnerId(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
            >
              <option value="">Select delivery partner...</option>
              {partners.map((p) => (
                <option
                  key={p.id}
                  value={p.id}
                  disabled={p.availability_status === 'offline' || p.active_orders_count >= p.max_capacity}
                >
                  {p.name} ({p.vehicle_type}) — {p.availability_status} [{p.active_orders_count}/{p.max_capacity}]
                </option>
              ))}
            </select>
            <div className="flex justify-end gap-2">
              <button onClick={() => setAssignModal(null)} className="px-4 py-2 rounded-xl border text-xs font-semibold">
                Cancel
              </button>
              <button
                disabled={!selectedPartnerId}
                onClick={() => handleAssign(assignModal.id, selectedPartnerId)}
                className="px-4 py-2 rounded-xl bg-orange-500 text-white text-xs font-bold disabled:opacity-50"
              >
                Assign Partner
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
