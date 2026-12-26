import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Clock, Leaf, MapPin, Minus, Plus, Search, Star } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useCart } from '../../context/CartContext';
import { useSocket } from '../../context/SocketContext';
import { useLocationContext } from '../../context/LocationContext';
import { FoodImage } from '../../components/common/FoodImage';

export function RestaurantPage() {
  const { id } = useParams();
  const [data, setData] = useState({ restaurant: null, menu: [] });
  const [loading, setLoading] = useState(true);
  const [vegOnly, setVegOnly] = useState(false);
  const [query, setQuery] = useState('');
  const { cart, addItem, updateQuantity } = useCart();
  const { pushToast } = useSocket();
  const { selectedLocation } = useLocationContext();
  const navigate = useNavigate();

  const lat = selectedLocation?.latitude;
  const lng = selectedLocation?.longitude;

  useEffect(() => {
    setLoading(true);
    const qs = lat != null && lng != null ? `?lat=${lat}&lng=${lng}` : '';
    apiRequest(`/catalog/restaurants/${id}${qs}`)
      .then((res) => setData(res))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [id, lat, lng]);

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto px-4 py-12">
        <div className="h-64 rounded-3xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
      </div>
    );
  }

  if (!data.restaurant) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-16 text-center">
        <p className="text-lg font-bold">Restaurant not found.</p>
      </div>
    );
  }

  const { restaurant, menu } = data;
  const filteredMenu = menu.filter((item) => {
    if (vegOnly && !item.is_veg) return false;
    if (query && !item.name.toLowerCase().includes(query.toLowerCase())) return false;
    return true;
  });

  const getCartQty = (foodId) => {
    const match = (cart.items || []).find((i) => i.food_item_id === foodId);
    return match ? match.quantity : 0;
  };

  const handleAdd = async (item) => {
    try {
      await addItem(item.id, 1);
      pushToast({ title: 'Added to Cart', message: `${item.name} added`, type: 'success' });
    } catch (err) {
      if (err.requiresLogin) navigate('/auth');
      else if (!err.data?.requiresCartSwitch) pushToast({ title: 'Notice', message: err.message, type: 'error' });
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      <button
        onClick={() => navigate(-1)}
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-orange-500"
      >
        <ArrowLeft className="w-4 h-4" /> Back to Restaurants
      </button>

      {/* Restaurant Header */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm grid md:grid-cols-12">
        <div className="md:col-span-5 h-60 md:h-auto">
          <FoodImage src={restaurant.image_url} alt={restaurant.name} className="w-full h-full object-cover" />
        </div>
        <div className="md:col-span-7 p-6 sm:p-8 flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                  restaurant.is_open ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
                }`}
              >
                {restaurant.is_open ? 'Open Now' : 'Closed'}
              </span>
              {restaurant.is_veg_only === 1 && (
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-600 text-white text-xs font-bold">Pure Veg</span>
              )}
              <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-xs font-bold flex items-center gap-1">
                <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" /> {restaurant.rating}
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold mt-3 text-slate-900 dark:text-white">{restaurant.name}</h1>
            <p className="text-sm font-semibold text-orange-600 dark:text-orange-400 mt-0.5">{restaurant.cuisine}</p>
            <p className="text-sm text-slate-600 dark:text-slate-300 mt-3">{restaurant.description}</p>
          </div>

          <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-5 text-xs text-slate-500 dark:text-slate-400">
            <span className="flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-orange-500" /> {restaurant.address}
            </span>
            <span className="flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-orange-500" /> ~{restaurant.estimatedDeliveryMinutes || restaurant.avg_prep_minutes} mins
            </span>
            {restaurant.distanceKm != null && (
              <span className={restaurant.withinServiceArea ? 'text-emerald-600 font-bold' : 'text-rose-600 font-bold'}>
                {restaurant.withinServiceArea
                  ? `${restaurant.distanceKm} km away • ₹${restaurant.estimatedDeliveryCharge} delivery`
                  : `${restaurant.distanceKm} km away (Outside ${restaurant.maxServiceRadiusKm} km service area)`}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Menu Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search in menu..."
            className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm outline-none focus:ring-2 focus:ring-orange-500"
          />
        </div>
        <button
          onClick={() => setVegOnly((v) => !v)}
          className={`px-4 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 ${
            vegOnly
              ? 'bg-emerald-600 text-white border-emerald-600'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
          }`}
        >
          <Leaf className="w-4 h-4" /> Veg Only
        </button>
      </div>

      {/* Menu Grid */}
      <div className="grid md:grid-cols-2 gap-5">
        {filteredMenu.map((item) => {
          const qty = getCartQty(item.id);
          return (
            <div
              key={item.id}
              className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex gap-4 shadow-sm"
            >
              <FoodImage src={item.image_url} alt={item.name} className="w-28 h-28 rounded-xl object-cover shrink-0" />
              <div className="flex-1 flex flex-col justify-between">
                <div>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      item.is_veg ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
                    }`}
                  >
                    {item.is_veg ? 'VEG' : 'NON-VEG'}
                  </span>
                  <h3 className="font-bold text-slate-900 dark:text-white mt-1">{item.name}</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">{item.description}</p>
                </div>
                <div className="mt-3 flex items-center justify-between">
                  <span className="text-base font-extrabold text-slate-900 dark:text-white">₹{item.price}</span>
                  {!item.is_available ? (
                    <span className="text-xs font-semibold text-rose-500">Unavailable</span>
                  ) : qty > 0 ? (
                    <div className="flex items-center gap-2 bg-orange-500 text-white rounded-xl px-2 py-1">
                      <button onClick={() => updateQuantity(item.id, qty - 1)} className="p-0.5 hover:bg-orange-600 rounded">
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="text-xs font-bold w-4 text-center">{qty}</span>
                      <button onClick={() => updateQuantity(item.id, qty + 1)} className="p-0.5 hover:bg-orange-600 rounded">
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => handleAdd(item)}
                      className="px-3.5 py-1.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
