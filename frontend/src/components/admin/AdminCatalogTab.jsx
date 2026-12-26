import React, { useEffect, useState } from 'react';
import { Crosshair, Edit2, MapPin, Plus, Store, Trash2, UtensilsCrossed, X } from 'lucide-react';
import { apiRequest } from '../../services/api';

export function AdminCatalogTab({ onNotify }) {
  const [restaurants, setRestaurants] = useState([]);
  const [categories, setCategories] = useState([]);
  const [items, setItems] = useState([]);
  const [selectedRestId, setSelectedRestId] = useState('');

  const [newRest, setNewRest] = useState({
    name: '',
    cuisine: '',
    address: '',
    latitude: '',
    longitude: '',
    service_radius_km: 15,
    avg_prep_minutes: 20,
    max_active_orders: 15,
    is_veg_only: false,
  });
  const [editingRest, setEditingRest] = useState(null);
  const [newCatName, setNewCatName] = useState('');
  const [newItem, setNewItem] = useState({
    restaurant_id: '',
    category_id: '',
    name: '',
    description: '',
    price: 199,
    is_veg: true,
    is_popular: false,
  });

  const loadAll = async () => {
    const [restRes, itemRes] = await Promise.all([
      apiRequest('/admin/restaurants', { scope: 'admin' }),
      apiRequest(`/admin/food-items${selectedRestId ? `?restaurantId=${selectedRestId}` : ''}`, { scope: 'admin' }),
    ]);
    setRestaurants(restRes.restaurants || []);
    setCategories(restRes.categories || []);
    setItems(itemRes.items || []);
    if (!newItem.restaurant_id && restRes.restaurants?.length) {
      setNewItem((prev) => ({
        ...prev,
        restaurant_id: restRes.restaurants[0].id,
        category_id: restRes.categories[0]?.id || '',
      }));
    }
  };

  useEffect(() => {
    loadAll();
  }, [selectedRestId]);

  const fillNewRestGps = () => {
    if (!navigator.geolocation) {
      onNotify('Browser geolocation is unavailable. Enter latitude and longitude manually.', 'warning');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setNewRest((r) => ({
          ...r,
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6)),
        }));
        onNotify('GPS coordinates populated for new restaurant.', 'info');
      },
      () => onNotify('Could not read GPS location. Enter latitude and longitude manually.', 'warning')
    );
  };

  const handleAddRestaurant = async (e) => {
    e.preventDefault();
    try {
      await apiRequest('/admin/restaurants', { method: 'POST', scope: 'admin', body: newRest });
      setNewRest({
        name: '',
        cuisine: '',
        address: '',
        latitude: '',
        longitude: '',
        service_radius_km: 15,
        avg_prep_minutes: 20,
        max_active_orders: 15,
        is_veg_only: false,
      });
      onNotify('Restaurant added with location & service radius.', 'success');
      loadAll();
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  const handleSaveRestLocation = async (e) => {
    e.preventDefault();
    if (!editingRest) return;
    try {
      await apiRequest(`/admin/restaurants/${editingRest.id}`, {
        method: 'PUT',
        scope: 'admin',
        body: {
          name: editingRest.name,
          cuisine: editingRest.cuisine,
          address: editingRest.address,
          latitude: Number(editingRest.latitude),
          longitude: Number(editingRest.longitude),
          service_radius_km: Number(editingRest.service_radius_km),
          avg_prep_minutes: Number(editingRest.avg_prep_minutes),
          max_active_orders: Number(editingRest.max_active_orders),
          reason: editingRest.reason || 'Admin updated restaurant location and service radius',
        },
      });
      onNotify(`Updated location & service radius for ${editingRest.name}`, 'success');
      setEditingRest(null);
      loadAll();
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  const handleToggleRestOpen = async (r) => {
    await apiRequest(`/admin/restaurants/${r.id}`, {
      method: 'PUT',
      scope: 'admin',
      body: { is_open: !r.is_open },
    });
    loadAll();
  };

  const handleUpdateRestRadius = async (r, radiusKm) => {
    const val = Number(radiusKm);
    if (!Number.isFinite(val) || val <= 0 || val === Number(r.service_radius_km ?? 15)) return;
    try {
      await apiRequest(`/admin/restaurants/${r.id}`, {
        method: 'PUT',
        scope: 'admin',
        body: { service_radius_km: val, reason: 'Admin adjusted restaurant delivery service radius' },
      });
      onNotify(`Updated service radius for ${r.name} to ${val} km`, 'success');
      loadAll();
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  const handleUpdateRestCap = async (r, maxActive) => {
    await apiRequest(`/admin/restaurants/${r.id}`, {
      method: 'PUT',
      scope: 'admin',
      body: { max_active_orders: Number(maxActive), reason: 'Admin adjusted restaurant capacity' },
    });
    onNotify(`Updated capacity for ${r.name}`, 'success');
    loadAll();
  };

  const handleDeleteRest = async (id) => {
    const res = await apiRequest(`/admin/restaurants/${id}`, { method: 'DELETE', scope: 'admin' });
    onNotify(res.message, 'info');
    loadAll();
  };

  const handleAddCategory = async (e) => {
    e.preventDefault();
    if (!newCatName.trim()) return;
    await apiRequest('/admin/categories', { method: 'POST', scope: 'admin', body: { name: newCatName } });
    setNewCatName('');
    onNotify('Food category added.', 'success');
    loadAll();
  };

  const handleAddItem = async (e) => {
    e.preventDefault();
    try {
      await apiRequest('/admin/food-items', { method: 'POST', scope: 'admin', body: newItem });
      setNewItem((p) => ({ ...p, name: '', description: '', price: 199 }));
      onNotify('Food item added.', 'success');
      loadAll();
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  const handlePriceUpdate = async (item, newPrice) => {
    if (Number(newPrice) === Number(item.price)) return;
    await apiRequest(`/admin/food-items/${item.id}`, {
      method: 'PUT',
      scope: 'admin',
      body: { price: Number(newPrice), reason: 'Menu price updated via Admin Catalog' },
    });
    onNotify(`Updated price of ${item.name} to ₹${newPrice} (logged to Requirement History).`, 'success');
    loadAll();
  };

  const handleToggleItemAvail = async (item) => {
    await apiRequest(`/admin/food-items/${item.id}`, {
      method: 'PUT',
      scope: 'admin',
      body: { is_available: !item.is_available },
    });
    loadAll();
  };

  const handleDeleteItem = async (id) => {
    const res = await apiRequest(`/admin/food-items/${id}`, { method: 'DELETE', scope: 'admin' });
    onNotify(res.message, 'info');
    loadAll();
  };

  return (
    <div className="space-y-6">
      {/* Add Restaurant & Add Category */}
      <div className="grid lg:grid-cols-12 gap-5">
        <form
          onSubmit={handleAddRestaurant}
          className="lg:col-span-8 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold flex items-center gap-2">
              <Store className="w-4 h-4 text-orange-500" /> Add Restaurant
            </h3>
            <button
              type="button"
              onClick={fillNewRestGps}
              className="text-xs font-bold text-orange-600 hover:underline flex items-center gap-1"
            >
              <Crosshair className="w-3.5 h-3.5" /> Detect Current Coordinates
            </button>
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            <input
              type="text"
              required
              placeholder="Restaurant Name"
              value={newRest.name}
              onChange={(e) => setNewRest({ ...newRest, name: e.target.value })}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
            />
            <input
              type="text"
              required
              placeholder="Cuisine (e.g. Italian, Biryani)"
              value={newRest.cuisine}
              onChange={(e) => setNewRest({ ...newRest, cuisine: e.target.value })}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
            />
            <input
              type="text"
              required
              placeholder="Street Address, City"
              value={newRest.address}
              onChange={(e) => setNewRest({ ...newRest, address: e.target.value })}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
            />
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            <input
              type="number"
              step="any"
              required
              placeholder="Latitude (e.g. 12.9716)"
              value={newRest.latitude}
              onChange={(e) => setNewRest({ ...newRest, latitude: e.target.value })}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono"
            />
            <input
              type="number"
              step="any"
              required
              placeholder="Longitude (e.g. 77.5946)"
              value={newRest.longitude}
              onChange={(e) => setNewRest({ ...newRest, longitude: e.target.value })}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono"
            />
            <input
              type="number"
              step="0.5"
              min="0.5"
              max="200"
              required
              placeholder="Service Radius (km)"
              value={newRest.service_radius_km}
              onChange={(e) => setNewRest({ ...newRest, service_radius_km: Number(e.target.value) })}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-xs flex items-center gap-1.5">
              Prep (mins):
              <input
                type="number"
                value={newRest.avg_prep_minutes}
                onChange={(e) => setNewRest({ ...newRest, avg_prep_minutes: Number(e.target.value) })}
                className="w-16 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
              />
            </label>
            <label className="text-xs flex items-center gap-1.5">
              Max Active Orders:
              <input
                type="number"
                value={newRest.max_active_orders}
                onChange={(e) => setNewRest({ ...newRest, max_active_orders: Number(e.target.value) })}
                className="w-16 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
              />
            </label>
            <label className="text-xs flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={newRest.is_veg_only}
                onChange={(e) => setNewRest({ ...newRest, is_veg_only: e.target.checked })}
              />
              Pure Veg
            </label>
            <button type="submit" className="ml-auto px-4 py-2 rounded-xl bg-orange-500 text-white text-xs font-bold flex items-center gap-1">
              <Plus className="w-3.5 h-3.5" /> Add Restaurant
            </button>
          </div>
        </form>

        <form
          onSubmit={handleAddCategory}
          className="lg:col-span-4 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3"
        >
          <h3 className="text-sm font-extrabold">Add Food Category</h3>
          <input
            type="text"
            required
            placeholder="e.g. Street Chaat"
            value={newCatName}
            onChange={(e) => setNewCatName(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
          />
          <button type="submit" className="w-full py-2 rounded-xl bg-slate-900 dark:bg-orange-500 text-white text-xs font-bold">
            Create Category
          </button>
          <p className="text-[11px] text-slate-500">Total Categories: {categories.length}</p>
        </form>
      </div>

      {/* Restaurants List */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 font-extrabold text-sm">
          Restaurants & Service Coverage ({restaurants.length})
        </div>
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 dark:bg-slate-800/70 text-[10px] uppercase text-slate-500">
            <tr>
              <th className="p-3">Restaurant</th>
              <th className="p-3">Location (Lat, Lng)</th>
              <th className="p-3">Radius (km)</th>
              <th className="p-3">Active / Max Cap</th>
              <th className="p-3">Status</th>
              <th className="p-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {restaurants.map((r) => (
              <tr key={r.id}>
                <td className="p-3">
                  <p className="font-bold">{r.name}</p>
                  <p className="text-[11px] text-slate-500">{r.cuisine}</p>
                </td>
                <td className="p-3">
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate max-w-[200px]">{r.address}</p>
                  <p className="font-mono text-[10px] text-slate-400 flex items-center gap-1">
                    <MapPin className="w-3 h-3 text-orange-500" />
                    {Number(r.latitude).toFixed(4)}, {Number(r.longitude).toFixed(4)}
                  </p>
                </td>
                <td className="p-3">
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    max="200"
                    defaultValue={r.service_radius_km ?? 15}
                    onBlur={(e) => handleUpdateRestRadius(r, e.target.value)}
                    className="w-16 px-1.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-center font-bold"
                  />
                </td>
                <td className="p-3">
                  {r.active_order_count} /{' '}
                  <input
                    type="number"
                    min={1}
                    defaultValue={r.max_active_orders}
                    onBlur={(e) => handleUpdateRestCap(r, e.target.value)}
                    className="w-14 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-center"
                  />
                </td>
                <td className="p-3">
                  <button
                    onClick={() => handleToggleRestOpen(r)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                      r.is_open ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
                    }`}
                  >
                    {r.is_open ? 'Open' : 'Closed'}
                  </button>
                </td>
                <td className="p-3">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setEditingRest({ ...r, reason: '' })}
                      className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-orange-500 text-[11px] font-bold flex items-center gap-1"
                    >
                      <Edit2 className="w-3 h-3" /> Edit
                    </button>
                    <button onClick={() => handleDeleteRest(r.id)} className="text-slate-400 hover:text-rose-500">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Add Food Item */}
      <form
        onSubmit={handleAddItem}
        className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3"
      >
        <h3 className="text-sm font-extrabold flex items-center gap-2">
          <UtensilsCrossed className="w-4 h-4 text-orange-500" /> Add Food Item
        </h3>
        <div className="grid sm:grid-cols-4 gap-3">
          <select
            value={newItem.restaurant_id}
            onChange={(e) => setNewItem({ ...newItem, restaurant_id: Number(e.target.value) })}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
          >
            {restaurants.map((r) => (
              <option key={r.id} value={r.id}>{r.name}</option>
            ))}
          </select>
          <select
            value={newItem.category_id}
            onChange={(e) => setNewItem({ ...newItem, category_id: Number(e.target.value) })}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
          >
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <input
            type="text"
            required
            placeholder="Dish Name"
            value={newItem.name}
            onChange={(e) => setNewItem({ ...newItem, name: e.target.value })}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
          />
          <input
            type="number"
            required
            min={1}
            placeholder="Price (₹)"
            value={newItem.price}
            onChange={(e) => setNewItem({ ...newItem, price: Number(e.target.value) })}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="text"
            placeholder="Short description"
            value={newItem.description}
            onChange={(e) => setNewItem({ ...newItem, description: e.target.value })}
            className="flex-1 min-w-[200px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
          />
          <label className="text-xs flex items-center gap-1.5">
            <input type="checkbox" checked={newItem.is_veg} onChange={(e) => setNewItem({ ...newItem, is_veg: e.target.checked })} />
            Veg
          </label>
          <button type="submit" className="px-4 py-2 rounded-xl bg-orange-500 text-white text-xs font-bold">
            + Add Dish
          </button>
        </div>
      </form>

      {/* Food Items Table */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
          <span className="font-extrabold text-sm">Menu Items ({items.length})</span>
          <select
            value={selectedRestId}
            onChange={(e) => setSelectedRestId(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
          >
            <option value="">All Restaurants</option>
            {restaurants.map((r) => (
              <option key={r.id} value={r.id}>{r.name}</option>
            ))}
          </select>
        </div>
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 dark:bg-slate-800/70 text-[10px] uppercase text-slate-500">
            <tr>
              <th className="p-3">Dish</th>
              <th className="p-3">Restaurant</th>
              <th className="p-3">Price (₹)</th>
              <th className="p-3">Availability</th>
              <th className="p-3">Delete</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {items.map((it) => (
              <tr key={it.id}>
                <td className="p-3">
                  <span className={`inline-block w-2 h-2 rounded-full mr-1.5 ${it.is_veg ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                  <span className="font-bold">{it.name}</span>
                </td>
                <td className="p-3 text-slate-500">{it.restaurant_name}</td>
                <td className="p-3">
                  <input
                    type="number"
                    defaultValue={it.price}
                    onBlur={(e) => handlePriceUpdate(it, e.target.value)}
                    className="w-20 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                  />
                </td>
                <td className="p-3">
                  <button
                    onClick={() => handleToggleItemAvail(it)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                      it.is_available ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
                    }`}
                  >
                    {it.is_available ? 'Available' : 'Out of Stock'}
                  </button>
                </td>
                <td className="p-3">
                  <button onClick={() => handleDeleteItem(it.id)} className="text-slate-400 hover:text-rose-500">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Edit Restaurant Location & Service Radius Modal */}
      {editingRest && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveRestLocation}
            className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full p-6 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold">Configure Restaurant Location & Radius</h3>
              <button type="button" onClick={() => setEditingRest(null)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div className="grid sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Name</label>
                <input
                  type="text"
                  required
                  value={editingRest.name}
                  onChange={(e) => setEditingRest({ ...editingRest, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Cuisine</label>
                <input
                  type="text"
                  required
                  value={editingRest.cuisine}
                  onChange={(e) => setEditingRest({ ...editingRest, cuisine: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Address</label>
                <input
                  type="text"
                  required
                  value={editingRest.address}
                  onChange={(e) => setEditingRest({ ...editingRest, address: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Latitude</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={editingRest.latitude}
                  onChange={(e) => setEditingRest({ ...editingRest, latitude: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Longitude</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={editingRest.longitude}
                  onChange={(e) => setEditingRest({ ...editingRest, longitude: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Delivery Service Radius (km)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="200"
                  required
                  value={editingRest.service_radius_km ?? 15}
                  onChange={(e) => setEditingRest({ ...editingRest, service_radius_km: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Avg Prep Time (mins)</label>
                <input
                  type="number"
                  min="5"
                  required
                  value={editingRest.avg_prep_minutes}
                  onChange={(e) => setEditingRest({ ...editingRest, avg_prep_minutes: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Reason for Change (Logged)</label>
                <input
                  type="text"
                  value={editingRest.reason}
                  onChange={(e) => setEditingRest({ ...editingRest, reason: e.target.value })}
                  placeholder="Optional reason for requirement history"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingRest(null)} className="px-4 py-2 rounded-xl border text-xs font-semibold">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-orange-500 text-white text-xs font-bold">
                Save Location & Radius
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
