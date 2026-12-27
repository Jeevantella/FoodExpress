import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  CreditCard,
  Info,
  Loader2,
  MapPin,
  Minus,
  Plus,
  ShoppingBag,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useCart } from '../../context/CartContext';
import { useSocket } from '../../context/SocketContext';
import { useLocationContext } from '../../context/LocationContext';
import { FoodImage } from '../../components/common/FoodImage';
import { LocationPickerModal } from '../../components/customer/LocationPickerModal';

export function CartCheckoutPage() {
  const { customerUser, customerToken } = useAuth();
  const { cart, fetchCart, updateQuantity, removeItem } = useCart();
  const { pushToast } = useSocket();
  const {
    selectedLocation,
    setSelectedLocation,
    savedAddresses,
    refreshSavedAddresses,
  } = useLocationContext();
  const navigate = useNavigate();

  const [paymentMethod, setPaymentMethod] = useState('online'); // 'online' | 'cod'
  const [specialInstructions, setSpecialInstructions] = useState('');
  const [placing, setPlacing] = useState(false);
  const [paymentStage, setPaymentStage] = useState(null); // null | 'processing' | 'success'
  const [successInfo, setSuccessInfo] = useState(null);
  const [error, setError] = useState('');
  const [showLocationEditor, setShowLocationEditor] = useState(false);
  const [hubMessages, setHubMessages] = useState([]);
  const [hubMessage, setHubMessage] = useState('');

  // Unique idempotency key per cart session prevents duplicate orders on rapid/multiple clicks
  const idempotencyKey = useMemo(
    () => `ord-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    [cart.cartId, cart.items?.length]
  );

  useEffect(() => {
    refreshSavedAddresses();
  }, [refreshSavedAddresses]);

  useEffect(() => {
    if (selectedLocation?.id) {
      fetchCart(selectedLocation.id);
    }
  }, [selectedLocation?.id, fetchCart]);

  useEffect(() => {
    if (!successInfo?.orderId) return;
    apiRequest(`/customer/orders/${successInfo.orderId}/messages`, { scope: 'customer' })
      .then((data) => setHubMessages(data.messages || []))
      .catch(() => {});
  }, [successInfo?.orderId]);

  const sendHubMessage = async (event) => {
    event.preventDefault();
    if (!successInfo?.orderId || !hubMessage.trim()) return;
    await apiRequest(`/customer/orders/${successInfo.orderId}/messages`, {
      method: 'POST',
      scope: 'customer',
      body: { message: hubMessage.trim() },
    });
    setHubMessage('');
    const data = await apiRequest(`/customer/orders/${successInfo.orderId}/messages`, { scope: 'customer' });
    setHubMessages(data.messages || []);
  };

  const items = cart.items || [];
  const quote = cart.quote;
  const restaurants = cart.restaurants?.length
    ? cart.restaurants
    : cart.restaurant
    ? [cart.restaurant]
    : [];

  const activeSavedAddress = useMemo(() => {
    if (!savedAddresses.length) return null;
    if (selectedLocation?.id) {
      return savedAddresses.find((a) => a.id === selectedLocation.id) || null;
    }
    return savedAddresses.find((a) => a.is_default) || savedAddresses[0] || null;
  }, [savedAddresses, selectedLocation]);

  const disabledReason = useMemo(() => {
    if (!customerToken || !customerUser) return 'Please sign in to place your order.';
    if (items.length === 0) return 'Add at least one food item to your cart.';
    if (!activeSavedAddress) {
      return selectedLocation?.latitude != null
        ? 'Please save your detected location as a delivery address below to continue.'
        : 'Please detect your GPS location or add a delivery address.';
    }
    if (!quote?.withinServiceArea) {
      return quote?.hasLocation
        ? restaurants.length > 1
          ? `Selected address is ${quote.distanceKm} km from the Central Hub, outside its ${quote.maxServiceRadiusKm} km delivery radius.`
          : `Selected address is ${quote.distanceKm} km away, outside the restaurant's ${quote.maxServiceRadiusKm} km delivery radius.`
        : 'Please select a delivery address with valid coordinates.';
    }
    if (!paymentMethod) return 'Please choose Online Payment or Cash on Delivery.';
    return null;
  }, [customerToken, customerUser, items.length, activeSavedAddress, selectedLocation, quote, paymentMethod, restaurants.length]);

  const handlePlaceOrder = async () => {
    if (placing) return;
    if (disabledReason) {
      setError(disabledReason);
      return;
    }
    setError('');
    setPlacing(true);

    try {
      if (paymentMethod === 'online') {
        setPaymentStage('processing');
        // Short visual payment processing animation before backend simulated confirmation
        await new Promise((r) => setTimeout(r, 750));
      }

      const res = await apiRequest('/customer/orders', {
        method: 'POST',
        scope: 'customer',
        body: {
          addressId: activeSavedAddress.id,
          paymentMethod,
          specialInstructions,
          idempotencyKey,
        },
      });

      if (paymentMethod === 'online') {
        setPaymentStage('success');
        setSuccessInfo({
          orderId: res.order.id,
          orderNumber: res.order.order_number,
          transactionRef: res.transactionRef,
          totalAmount: res.order.total_amount,
        });
        pushToast({
          title: 'Payment Successful',
          message: `Order #${res.order.order_number} placed (${res.transactionRef}).`,
          type: 'success',
        });
        await fetchCart();
        setTimeout(() => {
          navigate(`/orders/${res.order.id}/track`);
        }, 900);
      } else {
        await fetchCart();
        pushToast({
          title: 'Order Placed Successfully',
          message: `Order #${res.order.order_number} placed (Cash on Delivery — Pending Collection).`,
          type: 'success',
        });
        navigate(`/orders/${res.order.id}/track`);
      }
    } catch (err) {
      setPaymentStage(null);
      setError(err.message);
      setPlacing(false);
    }
  };

  if (paymentStage === 'processing' || paymentStage === 'success') {
    return (
      <div className="max-w-lg mx-auto px-4 py-20 text-center space-y-4">
        {paymentStage === 'processing' ? (
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-10 shadow-xl space-y-4">
            <Loader2 className="w-12 h-12 text-orange-500 animate-spin mx-auto" />
            <h2 className="text-xl font-extrabold">Payment Processing...</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Simulating online payment authorization. No real money is deducted.
            </p>
          </div>
        ) : (
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-emerald-200 dark:border-emerald-800 p-10 shadow-xl space-y-4">
            <CheckCircle2 className="w-14 h-14 text-emerald-500 mx-auto" />
            <h2 className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400">
              Payment Successful
            </h2>
            <p className="text-base font-bold text-slate-900 dark:text-white">
              Order Placed Successfully!
            </p>
            {successInfo && (
              <div className="text-xs text-slate-500 dark:text-slate-400 space-y-1 bg-slate-50 dark:bg-slate-800/60 p-3.5 rounded-xl">
                <p>
                  Order ID: <strong className="font-mono text-slate-800 dark:text-slate-200">#{successInfo.orderNumber}</strong>
                </p>
                <p>
                  Transaction ID: <strong className="font-mono text-slate-800 dark:text-slate-200">{successInfo.transactionRef}</strong>
                </p>
                <p>Amount Paid (Simulated): <strong>₹{successInfo.totalAmount}</strong></p>
              </div>
            )}
            {successInfo && cart.centralHub && (
              <div className="text-left rounded-xl border border-teal-200 dark:border-teal-800 p-3.5 space-y-2">
                <p className="text-xs font-extrabold">Hub Manager: {cart.centralHub.manager?.name || cart.centralHub.name}</p>
                {cart.centralHub.manager?.mobile && <a className="block text-xs text-teal-600" href={`tel:${cart.centralHub.manager.mobile}`}>{cart.centralHub.manager.mobile}</a>}
                <div className="max-h-24 overflow-y-auto space-y-1">
                  {hubMessages.map((item) => <p key={item.id} className="text-[11px] rounded bg-slate-100 dark:bg-slate-800 p-2">{item.message}</p>)}
                </div>
                <form onSubmit={sendHubMessage} className="flex gap-2">
                  <input value={hubMessage} onChange={(e) => setHubMessage(e.target.value)} placeholder="Message hub manager" className="min-w-0 flex-1 rounded-lg border px-2 py-1.5 text-xs" />
                  <button className="rounded-lg bg-teal-600 px-2 text-white text-xs">Send</button>
                </form>
              </div>
            )}
            <p className="text-xs text-slate-400">Redirecting to live order tracking...</p>
          </div>
        )}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-20 text-center space-y-4">
        <div className="w-16 h-16 rounded-2xl bg-orange-100 dark:bg-orange-950/50 text-orange-500 flex items-center justify-center mx-auto">
          <ShoppingBag className="w-8 h-8" />
        </div>
        <h1 className="text-2xl font-extrabold">Your Cart is Empty</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Add dishes from a restaurant to review your order and checkout.
        </p>
        <Link
          to="/"
          className="inline-block px-6 py-3 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-sm font-bold"
        >
          Browse Restaurants
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
      <h1 className="text-2xl font-extrabold mb-6">Cart & Checkout</h1>

      {error && (
        <div className="mb-5 p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {quote?.isPeakActive && (
        <div className="mb-6 p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="text-xs sm:text-sm text-amber-900 dark:text-amber-200">
            <p className="font-bold">Peak-Time Surcharge Notice</p>
            <p className="mt-0.5">
              High demand right now ({quote.peakReasons?.join(', ') || 'Peak hours'}). A peak-time surcharge of{' '}
              <strong>₹{quote.peakCharge}</strong> applies and estimated delivery is{' '}
              <strong>~{quote.estimatedDeliveryMinutes} mins</strong>.
            </p>
          </div>
        </div>
      )}

      <div className="grid lg:grid-cols-12 gap-7">
        {/* Left: Items, Instructions, Delivery Address, Payment */}
        <div className="lg:col-span-7 space-y-6">
          {/* Cart Items */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <p className="text-xs text-slate-500">Ordering from {restaurants.length} restaurant{restaurants.length === 1 ? '' : 's'}</p>
                <h2 className="text-lg font-extrabold">
                  {restaurants.length === 1 ? restaurants[0].name : 'Multi-Restaurant Order'}
                </h2>
              </div>
              <Link to="/" className="text-xs font-semibold text-orange-500 hover:underline">
                + Add more
              </Link>
            </div>

            {restaurants.map((restaurant) => (
              <div key={restaurant.id} className="border-b border-slate-100 dark:border-slate-800 last:border-0">
                <div className="flex items-center justify-between pt-4">
                  <h3 className="text-sm font-bold">{restaurant.name}</h3>
                  <Link to={`/restaurant/${restaurant.id}`} className="text-[11px] font-semibold text-orange-500 hover:underline">
                    Add items
                  </Link>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {items.filter((item) => item.restaurant_id === restaurant.id).map((item) => (
                    <div key={item.food_item_id} className="py-4 flex items-center gap-4">
                      <FoodImage src={item.image_url} alt={item.name} className="w-16 h-16 rounded-xl object-cover shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="font-bold text-sm truncate">{item.name}</p>
                        <p className="text-xs text-slate-500">₹{item.price} each</p>
                      </div>
                      <div className="flex items-center gap-2 bg-slate-100 dark:bg-slate-800 rounded-xl px-2 py-1">
                        <button onClick={() => updateQuantity(item.food_item_id, item.quantity - 1)} className="p-1">
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="text-xs font-bold w-5 text-center">{item.quantity}</span>
                        <button onClick={() => updateQuantity(item.food_item_id, item.quantity + 1)} className="p-1">
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <span className="font-bold text-sm w-16 text-right">₹{(item.price * item.quantity).toFixed(0)}</span>
                      <button
                        onClick={() => removeItem(item.food_item_id)}
                        className="p-1.5 text-slate-400 hover:text-rose-500"
                        title="Remove item"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ))}

            {cart.centralHub && (
              <div className="mt-4 p-3.5 rounded-xl bg-orange-50 dark:bg-orange-950/30 border border-orange-200 dark:border-orange-900">
                <div className="flex items-start gap-2.5">
                  <MapPin className="w-4 h-4 text-orange-600 mt-0.5 shrink-0" />
                  <div>
                    <p className="text-xs font-extrabold">Central Hub: {cart.centralHub.name}</p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                      Consolidation status: Preparing. Restaurant orders meet here before one final delivery.
                    </p>
                    {cart.centralHub.manager && (
                      <p className="text-[11px] font-bold text-orange-700 dark:text-orange-300 mt-1">
                        Hub Manager: {cart.centralHub.manager.name}
                        {cart.centralHub.manager.mobile ? ` · ${cart.centralHub.manager.mobile}` : ''}
                      </p>
                    )}
                    <p className="text-[10px] text-slate-500 mt-1">In-app order thread becomes available after placing your order.</p>
                  </div>
                </div>
              </div>
            )}

            <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800">
              <label className="block text-xs font-semibold mb-1.5">Food Preparation Instructions</label>
              <input
                type="text"
                value={specialInstructions}
                onChange={(e) => setSpecialInstructions(e.target.value)}
                placeholder="E.g. Less spicy, no onions, extra chutney..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs outline-none focus:ring-2 focus:ring-orange-500"
              />
            </div>
          </div>

          {/* Synchronized Delivery Address + Interactive GPS / Map */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold flex items-center gap-2">
                <MapPin className="w-4 h-4 text-orange-500" /> Delivery Address
              </h2>
              <button
                type="button"
                onClick={() => setShowLocationEditor((v) => !v)}
                className="text-xs font-bold text-orange-600 hover:underline"
              >
                {showLocationEditor ? 'Hide GPS & Address Form' : 'Detect GPS / Add or Edit Address'}
              </button>
            </div>

            {savedAddresses.length > 0 && !showLocationEditor && (
              <div className="grid sm:grid-cols-2 gap-3">
                {savedAddresses.map((addr) => {
                  const isSelected = activeSavedAddress?.id === addr.id;
                  return (
                    <button
                      key={addr.id}
                      type="button"
                      onClick={() => setSelectedLocation(addr)}
                      className={`text-left p-3.5 rounded-xl border transition-all ${
                        isSelected
                          ? 'border-orange-500 bg-orange-50/60 dark:bg-orange-950/30 ring-1 ring-orange-500'
                          : 'border-slate-200 dark:border-slate-800 hover:border-orange-300'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-extrabold uppercase text-orange-600">{addr.label}</span>
                        {isSelected && <CheckCircle2 className="w-4 h-4 text-orange-500" />}
                      </div>
                      <p className="text-xs font-semibold mt-1">{addr.address_line}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {addr.city}
                        {addr.state ? `, ${addr.state}` : ''} - {addr.pincode}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}

            {(showLocationEditor || savedAddresses.length === 0) && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                <LocationPickerModal
                  inlineMode
                  isOpen
                  onClose={() => setShowLocationEditor(false)}
                />
              </div>
            )}
          </div>

          {/* Two Simple Payment Methods Only */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <h2 className="text-base font-extrabold">Payment Method</h2>
            <div className="grid sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setPaymentMethod('online')}
                className={`p-3.5 rounded-xl border text-left flex items-center gap-3 ${
                  paymentMethod === 'online'
                    ? 'border-orange-500 bg-orange-50/60 dark:bg-orange-950/30 ring-1 ring-orange-500'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <CreditCard className="w-5 h-5 text-orange-500 shrink-0" />
                <div>
                  <p className="text-xs font-bold">Online Payment (Simulated)</p>
                  <p className="text-[11px] text-slate-500">Instant simulated confirmation</p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => setPaymentMethod('cod')}
                className={`p-3.5 rounded-xl border text-left flex items-center gap-3 ${
                  paymentMethod === 'cod'
                    ? 'border-orange-500 bg-orange-50/60 dark:bg-orange-950/30 ring-1 ring-orange-500'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <Banknote className="w-5 h-5 text-emerald-500 shrink-0" />
                <div>
                  <p className="text-xs font-bold">Cash on Delivery</p>
                  <p className="text-[11px] text-slate-500">Pay on delivery (Pending Collection)</p>
                </div>
              </button>
            </div>
            {paymentMethod === 'online' && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Simulated Payment Notice: This is a simulated online payment — no real money is deducted and no card or UPI details are required.
              </p>
            )}
          </div>
        </div>

        {/* Right: Bill Summary */}
        <div className="lg:col-span-5">
          {quote && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 sticky top-20">
              <h3 className="text-base font-extrabold">Bill Summary</h3>
              <div className="space-y-2 text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                <div className="flex justify-between">
                  <span>Item Subtotal</span>
                  <span>₹{quote.subtotal.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span>
                    Delivery Charge{quote.distanceKm != null ? ` (${quote.distanceKm} km)` : ''}
                  </span>
                  <span>{quote.deliveryCharge === 0 ? 'FREE' : `₹${quote.deliveryCharge.toFixed(2)}`}</span>
                </div>
                {quote.peakCharge > 0 && (
                  <div className="flex justify-between text-amber-600 dark:text-amber-400 font-semibold">
                    <span>Peak-Time Surcharge</span>
                    <span>₹{quote.peakCharge.toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>Taxes ({quote.taxRatePercent}% GST)</span>
                  <span>₹{quote.taxAmount.toFixed(2)}</span>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex justify-between items-center">
                <div>
                  <span className="text-base font-extrabold">Grand Total</span>
                  <p className="text-[11px] text-slate-500">Est. delivery in ~{quote.estimatedDeliveryMinutes} mins</p>
                </div>
                <span className="text-2xl font-extrabold text-orange-600">₹{quote.totalAmount.toFixed(2)}</span>
              </div>

              {disabledReason && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
                  <Info className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{disabledReason}</span>
                </div>
              )}

              <button
                type="button"
                disabled={placing}
                onClick={handlePlaceOrder}
                className="w-full py-3.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-extrabold text-sm shadow-lg shadow-orange-500/25 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {placing
                  ? 'Placing Order...'
                  : paymentMethod === 'online'
                  ? `Pay ₹${quote.totalAmount.toFixed(2)} & Place Order`
                  : 'Place Order'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
