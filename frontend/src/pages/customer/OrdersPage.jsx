import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Edit3, MapPin, Navigation, Package, Trash2, X, XCircle } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useSocket } from '../../context/SocketContext';
import { StatusBadge } from '../../components/common/StatusBadge';

export function OrdersPage() {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const { customerSocket, pushToast } = useSocket();

  const [modifyModal, setModifyModal] = useState(null);
  const [cancelModal, setCancelModal] = useState(null);

  const loadOrders = async () => {
    try {
      const data = await apiRequest('/customer/orders', { scope: 'customer' });
      setOrders(data.orders || []);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOrders();
  }, []);

  useEffect(() => {
    if (!customerSocket) return;
    const onUpdate = () => loadOrders();
    customerSocket.on('order:updated', onUpdate);
    return () => customerSocket.off('order:updated', onUpdate);
  }, [customerSocket]);

  const openModify = async (order) => {
    try {
      const [detail, addrData] = await Promise.all([
        apiRequest(`/customer/orders/${order.id}`, { scope: 'customer' }),
        apiRequest('/customer/addresses', { scope: 'customer' }),
      ]);
      setModifyModal({
        order: detail.order,
        items: detail.items.map((i) => ({
          foodItemId: i.food_item_id,
          name: i.item_name,
          price: i.unit_price,
          quantity: i.quantity,
        })),
        addresses: addrData.addresses || [],
        addressId: detail.order.address_id,
        specialInstructions: detail.order.special_instructions || '',
        approvalPrompt: null,
        error: '',
      });
    } catch (err) {
      pushToast({ title: 'Error', message: err.message, type: 'error' });
    }
  };

  const submitModify = async (approvePriceChange = false) => {
    if (!modifyModal) return;
    try {
      const canModifyItems = ['Order Placed', 'Order Confirmed'].includes(modifyModal.order.status);
      const body = {
        specialInstructions: modifyModal.specialInstructions,
        addressId: modifyModal.addressId,
        approvePriceChange,
      };
      if (canModifyItems) {
        body.items = modifyModal.items.map((i) => ({ foodItemId: i.foodItemId, quantity: i.quantity }));
      }
      const res = await apiRequest(`/customer/orders/${modifyModal.order.id}/modify`, {
        method: 'PUT',
        scope: 'customer',
        body,
      });
      pushToast({ title: 'Order Updated', message: res.message, type: 'success' });
      setModifyModal(null);
      loadOrders();
    } catch (err) {
      if (err.data?.requiresApproval) {
        setModifyModal((m) => ({ ...m, approvalPrompt: err.data, error: '' }));
      } else {
        setModifyModal((m) => ({ ...m, error: err.message }));
      }
    }
  };

  const submitCancel = async (e) => {
    e.preventDefault();
    try {
      const res = await apiRequest(`/customer/orders/${cancelModal.order.id}/cancel`, {
        method: 'POST',
        scope: 'customer',
        body: { reason: cancelModal.reason },
      });
      pushToast({ title: 'Order Cancelled', message: res.message, type: 'warning' });
      setCancelModal(null);
      loadOrders();
    } catch (err) {
      setCancelModal((c) => ({ ...c, error: err.message }));
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-extrabold">My Orders</h1>
          <p className="text-xs text-slate-500 mt-0.5">Live status updates, order modifications & order history</p>
        </div>
        <Link to="/" className="px-4 py-2 rounded-xl bg-orange-500 text-white text-xs font-bold">
          Order Food
        </Link>
      </div>

      {loading ? (
        <div className="space-y-4">
          {[...Array(2)].map((_, idx) => (
            <div key={idx} className="h-32 rounded-2xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
          ))}
        </div>
      ) : orders.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center space-y-3">
          <Package className="w-10 h-10 text-orange-500 mx-auto" />
          <p className="font-bold">You have not placed any orders yet</p>
          <Link to="/" className="inline-block text-xs font-bold text-orange-600 hover:underline">
            Browse restaurants →
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          {orders.map((ord) => {
            const isTerminal = ['Delivered', 'Cancelled', 'Rejected'].includes(ord.status);
            const canModify = ['Order Placed', 'Order Confirmed', 'Preparing Food', 'Ready for Pickup'].includes(ord.status);
            const canCancel = ['Order Placed', 'Order Confirmed'].includes(ord.status);
            return (
              <div
                key={ord.id}
                className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <span className="font-mono font-extrabold text-sm text-orange-600">#{ord.order_number}</span>
                      <StatusBadge status={ord.status} />
                      <span className="text-xs text-slate-400">{new Date(ord.created_at + 'Z').toLocaleString()}</span>
                    </div>
                    <h3 className="text-lg font-extrabold mt-1">{ord.restaurant_name}</h3>
                    <p className="text-xs text-slate-500">
                      {ord.items.map((it) => `${it.quantity}× ${it.item_name}`).join(', ')}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-lg font-extrabold">₹{ord.total_amount}</p>
                    <p className="text-[11px] text-slate-500 uppercase">
                      {ord.payment_method === 'cod' ? 'Cash on Delivery' : 'Online Payment'} • {ord.payment_status}
                    </p>
                  </div>
                </div>

                {ord.partner && ['Delivery Partner Assigned', 'Picked Up', 'Out for Delivery'].includes(ord.status) ? (
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between text-xs">
                    <span>
                      Delivery Partner: <strong>{ord.partner.name}</strong> ({ord.partner.vehicle_type})
                    </span>
                    {ord.partner.is_simulated_partner || !ord.partner.allow_call ? (
                      <span className="text-slate-500 font-semibold">Simulated Rider (Calls Disabled)</span>
                    ) : (
                      <a href={`tel:${ord.partner.mobile}`} className="text-orange-600 font-bold hover:underline">
                        Call {ord.partner.mobile}
                      </a>
                    )}
                  </div>
                ) : !isTerminal ? (
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500">
                    Awaiting delivery partner assignment.
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <Link
                    to={`/orders/${ord.id}/track`}
                    className="px-3.5 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold flex items-center gap-1.5"
                  >
                    <Navigation className="w-3.5 h-3.5" /> Track Order
                  </Link>
                  {canModify && (
                    <button
                      onClick={() => openModify(ord)}
                      className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-orange-500 text-xs font-bold flex items-center gap-1.5"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> Modify Order
                    </button>
                  )}
                  {canCancel && (
                    <button
                      onClick={() => setCancelModal({ order: ord, reason: 'Changed my mind', error: '' })}
                      className="px-3.5 py-2 rounded-xl border border-rose-200 dark:border-rose-800 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-bold flex items-center gap-1.5"
                    >
                      <XCircle className="w-3.5 h-3.5" /> Cancel
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modify Order Modal */}
      {modifyModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-extrabold">Modify Order #{modifyModal.order.order_number}</h3>
              <button onClick={() => setModifyModal(null)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Current Status: <strong>{modifyModal.order.status}</strong>. Items and quantities can be modified before preparation begins; delivery address can be updated before dispatch.
            </p>

            {modifyModal.error && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
                {modifyModal.error}
              </div>
            )}

            {modifyModal.approvalPrompt && (
              <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 space-y-2">
                <p className="text-xs font-bold text-amber-800 dark:text-amber-200">
                  Order Total Change Confirmation
                </p>
                <p className="text-xs">
                  Previous Total: <strong>₹{modifyModal.approvalPrompt.previousTotal}</strong> → New Total:{' '}
                  <strong>₹{modifyModal.approvalPrompt.newTotal}</strong>
                </p>
                <p className="text-xs text-amber-700 dark:text-amber-300">{modifyModal.approvalPrompt.message}</p>
                <button
                  onClick={() => submitModify(true)}
                  className="px-4 py-2 rounded-xl bg-orange-500 text-white text-xs font-bold"
                >
                  Approve & Save Modification
                </button>
              </div>
            )}

            {['Order Placed', 'Order Confirmed'].includes(modifyModal.order.status) && (
              <div className="space-y-2">
                <p className="text-xs font-bold">Food Quantities</p>
                {modifyModal.items.map((it, idx) => (
                  <div key={it.foodItemId} className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800">
                    <span className="text-xs font-semibold flex-1">{it.name} (₹{it.price})</span>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={it.quantity}
                      onChange={(e) => {
                        const next = [...modifyModal.items];
                        next[idx].quantity = Math.max(1, Number(e.target.value));
                        setModifyModal({ ...modifyModal, items: next });
                      }}
                      className="w-16 px-2 py-1 rounded-lg border text-xs text-center bg-white dark:bg-slate-900"
                    />
                    {modifyModal.items.length > 1 && (
                      <button
                        onClick={() =>
                          setModifyModal({
                            ...modifyModal,
                            items: modifyModal.items.filter((_, i) => i !== idx),
                          })
                        }
                        className="text-rose-500 p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div>
              <label className="block text-xs font-bold mb-1 flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-orange-500" /> Delivery Address
              </label>
              <select
                value={modifyModal.addressId || ''}
                onChange={(e) => setModifyModal({ ...modifyModal, addressId: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
              >
                {modifyModal.addresses.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}: {a.address_line} ({a.pincode})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold mb-1">Preparation Instructions</label>
              <input
                type="text"
                value={modifyModal.specialInstructions}
                onChange={(e) => setModifyModal({ ...modifyModal, specialInstructions: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setModifyModal(null)} className="px-4 py-2 rounded-xl border text-xs font-semibold">
                Close
              </button>
              <button
                onClick={() => submitModify(false)}
                className="px-4 py-2 rounded-xl bg-orange-500 text-white text-xs font-bold"
              >
                Save Modifications
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cancel Modal */}
      {cancelModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={submitCancel}
            className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 border border-slate-200 dark:border-slate-800 space-y-4"
          >
            <h3 className="text-lg font-extrabold">Cancel Order #{cancelModal.order.order_number}?</h3>
            {cancelModal.error && <p className="text-xs text-rose-600">{cancelModal.error}</p>}
            <p className="text-xs text-slate-500">
              {cancelModal.order.status === 'Order Placed'
                ? 'Free cancellation applies before restaurant confirmation.'
                : 'A post-confirmation cancellation fee may apply as per configured store policy.'}
            </p>
            <input
              type="text"
              required
              value={cancelModal.reason}
              onChange={(e) => setCancelModal({ ...cancelModal, reason: e.target.value })}
              placeholder="Reason for cancellation"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCancelModal(null)} className="px-4 py-2 rounded-xl border text-xs font-semibold">
                Keep Order
              </button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold">
                Confirm Cancel
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
