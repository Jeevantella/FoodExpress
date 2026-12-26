import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Clock, Crosshair, Flame, Leaf, MapPin, Navigation, Plus, Search, Star } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useCart } from '../../context/CartContext';
import { useSocket } from '../../context/SocketContext';
import { reverseGeocodeNominatim, useLocationContext } from '../../context/LocationContext';
import { FoodImage } from '../../components/common/FoodImage';

export function HomePage() {
  const [homeData, setHomeData] = useState({
    locationRequired: true,
    categories: [],
    restaurants: [],
    popularDishes: [],
  });
  const [searchResults, setSearchResults] = useState(null);
  const [filters, setFilters] = useState({
    q: '',
    category: '',
    isVeg: '',
  });
  const [loading, setLoading] = useState(true);
  const [detectingGps, setDetectingGps] = useState(false);

  const { addItem } = useCart();
  const { pushToast } = useSocket();
  const { selectedLocation, setSelectedLocation, openLocationModal } = useLocationContext();
  const navigate = useNavigate();

  const lat = selectedLocation?.latitude;
  const lng = selectedLocation?.longitude;
  const hasLocation = lat != null && lng != null && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng));

  useEffect(() => {
    setLoading(true);
    const qs = hasLocation ? `?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}` : '';
    apiRequest(`/catalog/home${qs}`)
      .then((data) => setHomeData(data))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [hasLocation, lat, lng]);

  const hasActiveFilters = Boolean(filters.q || filters.category || filters.isVeg !== '');

  useEffect(() => {
    if (!hasActiveFilters || !hasLocation) {
      setSearchResults(null);
      return;
    }

    const params = new URLSearchParams();
    if (filters.q) params.set('q', filters.q);
    if (filters.category) params.set('category', filters.category);
    if (filters.isVeg !== '') params.set('isVeg', filters.isVeg);
    params.set('lat', lat);
    params.set('lng', lng);

    const timer = setTimeout(() => {
      apiRequest(`/catalog/search?${params.toString()}`)
        .then((data) => setSearchResults(data))
        .catch(() => {});
    }, 200);

    return () => clearTimeout(timer);
  }, [filters, hasActiveFilters, hasLocation, lat, lng]);

  const handleQuickGps = () => {
    if (!navigator.geolocation) {
      openLocationModal();
      return;
    }
    setDetectingGps(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude, accuracy } = pos.coords;
        try {
          const geo = await reverseGeocodeNominatim(latitude, longitude);
          setSelectedLocation({
            label: 'Home',
            house_number: geo.house_number || '',
            street_area: geo.street_area || geo.display_name || 'Current Location',
            address_line: [geo.house_number, geo.street_area].filter(Boolean).join(', ') || geo.display_name,
            city: geo.city || '',
            state: geo.state || '',
            pincode: geo.pincode || '',
            latitude: Number(latitude.toFixed(6)),
            longitude: Number(longitude.toFixed(6)),
            accuracyMeters: accuracy,
          });
          pushToast({
            title: 'Location Updated',
            message:
              accuracy > 150
                ? `Detected approximate location (~${Math.round(accuracy)}m). Tap the location bar to refine.`
                : 'Nearby restaurants updated for your current location.',
            type: 'success',
          });
        } catch {
          setSelectedLocation({
            label: 'Home',
            street_area: `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`,
            address_line: `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`,
            latitude: Number(latitude.toFixed(6)),
            longitude: Number(longitude.toFixed(6)),
            accuracyMeters: accuracy,
          });
        } finally {
          setDetectingGps(false);
        }
      },
      () => {
        setDetectingGps(false);
        openLocationModal();
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleQuickAdd = async (item) => {
    try {
      await addItem(item.id, 1);
      pushToast({ title: 'Added to Cart', message: `${item.name} (₹${item.price}) added.`, type: 'success' });
    } catch (err) {
      if (err.requiresLogin) {
        navigate('/auth');
      } else if (!err.data?.requiresCartSwitch) {
        pushToast({ title: 'Cart Error', message: err.message, type: 'error' });
      }
    }
  };

  const displayedRestaurants = searchResults ? searchResults.restaurants : homeData.restaurants;
  const displayedDishes = searchResults ? searchResults.items : homeData.popularDishes;

  const formattedAddress = selectedLocation
    ? [
        selectedLocation.house_number,
        selectedLocation.street_area || selectedLocation.address_line,
        selectedLocation.city,
        selectedLocation.pincode,
      ]
        .filter(Boolean)
        .join(', ')
    : '';

  return (
    <div className="min-h-screen pb-16">
      {/* Food Delivery Hero */}
      <section className="bg-gradient-to-br from-orange-500 via-orange-500 to-amber-500 text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14 space-y-6">
          <div className="max-w-2xl space-y-3">
            <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight leading-tight">
              Great food, delivered fresh to your doorstep.
            </h1>
            <p className="text-orange-50 text-sm sm:text-base">
              Discover restaurants that deliver to your exact location, ranked nearest first with real-time delivery tracking.
            </p>
          </div>

          {/* Search & Location Action Row */}
          <div className="flex flex-col md:flex-row gap-3 max-w-3xl">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
              <input
                type="text"
                value={filters.q}
                onChange={(e) => setFilters({ ...filters, q: e.target.value })}
                placeholder="Search for restaurants or dishes near you..."
                className="w-full pl-10 pr-4 py-3 rounded-2xl bg-white text-slate-900 text-sm outline-none focus:ring-2 focus:ring-amber-300 shadow-lg"
              />
            </div>

            <button
              type="button"
              disabled={detectingGps}
              onClick={handleQuickGps}
              className="px-4 py-3 rounded-2xl bg-slate-900/90 hover:bg-slate-900 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 shadow-lg shrink-0"
            >
              <Crosshair className={`w-4 h-4 text-orange-400 ${detectingGps ? 'animate-spin' : ''}`} />
              {detectingGps ? 'Detecting Location...' : 'Use My Current Location'}
            </button>
          </div>

          {hasLocation ? (
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/15 backdrop-blur text-xs font-medium">
              <MapPin className="w-3.5 h-3.5 shrink-0" />
              <span>
                Delivering to: <strong>{formattedAddress || `${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)}`}</strong>
              </span>
              <button onClick={openLocationModal} className="underline font-bold ml-1">
                Change
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={openLocationModal}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/20 hover:bg-white/30 text-xs font-bold transition-colors"
            >
              <MapPin className="w-3.5 h-3.5" /> Select or Enter Delivery Address
            </button>
          )}
        </div>
      </section>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-8 space-y-10">
        {/* Location Required State (when user has not set GPS or selected an address yet) */}
        {!hasLocation ? (
          <section className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-8 sm:p-12 text-center space-y-4 shadow-sm">
            <div className="w-14 h-14 rounded-2xl bg-orange-100 dark:bg-orange-950/60 text-orange-500 flex items-center justify-center mx-auto">
              <Navigation className="w-7 h-7" />
            </div>
            <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white">
              Set your delivery location to see nearby restaurants
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
              We match restaurants using your confirmed GPS coordinates or saved delivery address and show only kitchens that deliver within their service radius.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                disabled={detectingGps}
                onClick={handleQuickGps}
                className="px-5 py-3 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs sm:text-sm font-bold flex items-center gap-2 shadow-md shadow-orange-500/20"
              >
                <Crosshair className={`w-4 h-4 ${detectingGps ? 'animate-spin' : ''}`} />
                {detectingGps ? 'Detecting GPS...' : 'Use My Current Location'}
              </button>
              <button
                type="button"
                onClick={openLocationModal}
                className="px-5 py-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-orange-500 text-xs sm:text-sm font-bold flex items-center gap-2"
              >
                <MapPin className="w-4 h-4 text-orange-500" />
                Enter Delivery Address / Pin on Map
              </button>
            </div>
          </section>
        ) : (
          <>
            {/* Categories */}
            <section>
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white mb-3">What are you craving?</h2>
              <div className="flex gap-3 overflow-x-auto pb-2">
                <button
                  onClick={() => setFilters({ ...filters, category: '' })}
                  className={`shrink-0 px-4 py-2.5 rounded-2xl border text-xs font-bold transition-all ${
                    filters.category === ''
                      ? 'bg-orange-500 text-white border-orange-500 shadow-md shadow-orange-500/20'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-orange-400'
                  }`}
                >
                  All Categories
                </button>
                {homeData.categories.map((cat) => (
                  <button
                    key={cat.id}
                    onClick={() => setFilters({ ...filters, category: filters.category === cat.slug ? '' : cat.slug })}
                    className={`shrink-0 flex items-center gap-2.5 pr-4 pl-1.5 py-1.5 rounded-2xl border text-xs font-bold transition-all ${
                      filters.category === cat.slug
                        ? 'bg-orange-500 text-white border-orange-500 shadow-md shadow-orange-500/20'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-orange-400'
                    }`}
                  >
                    <FoodImage src={cat.image_url} alt={cat.name} className="w-8 h-8 rounded-xl object-cover" />
                    <span>{cat.name}</span>
                  </button>
                ))}
              </div>
            </section>

            {/* Veg / Non-Veg Filters */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setFilters({ ...filters, isVeg: '' })}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold border ${
                    filters.isVeg === ''
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 border-transparent'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  All Food
                </button>
                <button
                  onClick={() => setFilters({ ...filters, isVeg: filters.isVeg === 'true' ? '' : 'true' })}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold border flex items-center gap-1.5 ${
                    filters.isVeg === 'true'
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <Leaf className="w-3.5 h-3.5" /> Vegetarian
                </button>
                <button
                  onClick={() => setFilters({ ...filters, isVeg: filters.isVeg === 'false' ? '' : 'false' })}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold border flex items-center gap-1.5 ${
                    filters.isVeg === 'false'
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <Flame className="w-3.5 h-3.5" /> Non-Vegetarian
                </button>
              </div>
              {hasActiveFilters && (
                <button
                  onClick={() => setFilters({ q: '', category: '', isVeg: '' })}
                  className="text-xs font-bold text-orange-600 hover:underline"
                >
                  Reset Filters
                </button>
              )}
            </div>

            {/* Restaurants Delivering to Selected Location */}
            <section>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
                  Restaurants Delivering Near You ({displayedRestaurants.length})
                </h2>
                <span className="text-xs text-slate-500 dark:text-slate-400">Sorted by nearest distance</span>
              </div>

              {loading ? (
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
                  {[...Array(3)].map((_, idx) => (
                    <div key={idx} className="h-64 rounded-2xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
                  ))}
                </div>
              ) : displayedRestaurants.length === 0 ? (
                <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-10 text-center space-y-3">
                  <MapPin className="w-10 h-10 text-orange-500 mx-auto" />
                  <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                    No restaurants deliver to this location
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                    {hasActiveFilters
                      ? 'No restaurants matching your current search or filter deliver to your selected address.'
                      : 'No partner restaurants are currently within delivery range of your selected location.'}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                    <button
                      type="button"
                      onClick={openLocationModal}
                      className="px-5 py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold"
                    >
                      Change Delivery Location
                    </button>
                    {hasActiveFilters && (
                      <button
                        type="button"
                        onClick={() => setFilters({ q: '', category: '', isVeg: '' })}
                        className="px-5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
                      >
                        Clear Search & Filters
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
                  {displayedRestaurants.map((rest) => (
                    <Link
                      key={rest.id}
                      to={`/restaurant/${rest.id}`}
                      className="group bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 overflow-hidden shadow-sm hover:shadow-xl transition-all"
                    >
                      <div className="relative h-48 overflow-hidden">
                        <FoodImage
                          src={rest.image_url}
                          alt={rest.name}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                        {!rest.is_open && (
                          <div className="absolute inset-0 bg-slate-950/65 flex items-center justify-center">
                            <span className="px-3 py-1 rounded-full bg-rose-600 text-white text-xs font-bold">
                              Currently Closed
                            </span>
                          </div>
                        )}
                        {rest.is_veg_only === 1 && (
                          <span className="absolute top-3 left-3 px-2.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold">
                            Pure Veg
                          </span>
                        )}
                        <span className="absolute bottom-3 right-3 px-2.5 py-1 rounded-xl bg-white/95 dark:bg-slate-900/95 text-xs font-bold flex items-center gap-1 shadow">
                          <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" /> {rest.rating}
                        </span>
                      </div>
                      <div className="p-5">
                        <h3 className="text-lg font-extrabold text-slate-900 dark:text-white group-hover:text-orange-500 transition-colors">
                          {rest.name}
                        </h3>
                        <p className="text-xs font-medium text-orange-600 dark:text-orange-400 mt-0.5">{rest.cuisine}</p>
                        <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                          <span className="flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-200">
                            <Clock className="w-3.5 h-3.5 text-orange-500" /> ~{rest.estimatedDeliveryMinutes} mins
                          </span>
                          <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                            {rest.distanceKm} km away • ₹{rest.estimatedDeliveryCharge} delivery
                          </span>
                        </div>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </section>

            {/* Food Items from Nearby Restaurants */}
            {displayedDishes.length > 0 && (
              <section>
                <h2 className="text-xl font-extrabold text-slate-900 dark:text-white mb-4">
                  {hasActiveFilters ? `Dishes Near You (${displayedDishes.length})` : 'Popular Dishes Near You'}
                </h2>

                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
                  {displayedDishes.map((item) => (
                    <div
                      key={item.id}
                      className="group bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 overflow-hidden shadow-sm hover:shadow-xl transition-all flex flex-col"
                    >
                      <div className="relative h-44 overflow-hidden">
                        <FoodImage
                          src={item.image_url}
                          alt={item.name}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                        <span
                          className={`absolute top-3 left-3 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                            item.is_veg ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
                          }`}
                        >
                          {item.is_veg ? 'Veg' : 'Non-Veg'}
                        </span>
                      </div>
                      <div className="p-4 flex-1 flex flex-col">
                        <Link
                          to={`/restaurant/${item.restaurant_id}`}
                          className="text-[11px] font-semibold text-orange-600 dark:text-orange-400 hover:underline"
                        >
                          {item.restaurant_name} • {item.distanceKm} km
                        </Link>
                        <h3 className="font-bold text-slate-900 dark:text-white mt-0.5 line-clamp-1">{item.name}</h3>
                        <div className="mt-auto pt-4 flex items-center justify-between">
                          <span className="text-lg font-extrabold text-slate-900 dark:text-white">₹{item.price}</span>
                          <button
                            onClick={() => handleQuickAdd(item)}
                            className="px-3 py-1.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold flex items-center gap-1 shadow-sm"
                          >
                            <Plus className="w-3.5 h-3.5" /> Add to Cart
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
