import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Bell,
  ChevronDown,
  LogOut,
  MapPin,
  Menu,
  Moon,
  Package,
  ShoppingBag,
  Sun,
  User,
  Utensils,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useCart } from '../../context/CartContext';
import { useTheme } from '../../context/ThemeContext';
import { useSocket } from '../../context/SocketContext';
import { useLocationContext } from '../../context/LocationContext';
import { LocationPickerModal } from '../customer/LocationPickerModal';

export function Navbar() {
  const { customerUser, logoutCustomer } = useAuth();
  const { itemCount } = useCart();
  const { dark, toggleTheme } = useTheme();
  const { notifications, unreadCount, markAllRead } = useSocket();
  const { selectedLocation, modalOpen, openLocationModal, closeLocationModal } = useLocationContext();
  const [notifOpen, setNotifOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const navigate = useNavigate();

  const handleLogout = async () => {
    await logoutCustomer();
    navigate('/');
  };

  const locationSummary = selectedLocation
    ? [selectedLocation.street_area || selectedLocation.address_line, selectedLocation.city]
        .filter(Boolean)
        .join(', ')
    : 'Select Delivery Location';

  return (
    <>
      <header className="sticky top-0 z-40 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
          {/* Brand + Delivery Location Selector */}
          <div className="flex items-center gap-3 sm:gap-5 min-w-0">
            <Link to="/" className="flex items-center gap-2.5 shrink-0">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-orange-500 to-amber-500 flex items-center justify-center text-white shadow-md shadow-orange-500/20">
                <Utensils className="w-5 h-5" />
              </div>
              <span className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                Food<span className="text-orange-500">Express</span>
              </span>
            </Link>

            <button
              type="button"
              onClick={openLocationModal}
              className="flex items-center gap-2 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-orange-400 bg-slate-50 dark:bg-slate-900 text-left max-w-[210px] sm:max-w-[270px] transition-colors"
            >
              <MapPin className="w-4 h-4 text-orange-500 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-orange-600 dark:text-orange-400">
                  {selectedLocation?.label || 'Deliver to'}
                </p>
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">{locationSummary}</p>
              </div>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            </button>
          </div>

          {/* Desktop Nav */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-semibold text-slate-600 dark:text-slate-300">
            {customerUser && (
              <>
                <Link to="/orders" className="hover:text-orange-500 transition-colors flex items-center gap-1.5">
                  <Package className="w-4 h-4" /> My Orders
                </Link>
                <Link to="/profile" className="hover:text-orange-500 transition-colors flex items-center gap-1.5">
                  <User className="w-4 h-4" /> Profile
                </Link>
              </>
            )}
          </nav>

          {/* Right Actions */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              onClick={toggleTheme}
              aria-label="Toggle dark mode"
              className="p-2 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
            >
              {dark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
            </button>

            {customerUser && (
              <div className="relative">
                <button
                  onClick={() => setNotifOpen((o) => !o)}
                  className="p-2 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 relative"
                >
                  <Bell className="w-4 h-4" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-orange-500 text-white text-[10px] font-bold flex items-center justify-center">
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </button>

                {notifOpen && (
                  <div className="absolute right-0 mt-2 w-80 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl p-3 z-50">
                    <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
                      <span className="text-sm font-bold">Notifications</span>
                      {unreadCount > 0 && (
                        <button onClick={markAllRead} className="text-xs text-orange-500 hover:underline">
                          Mark all read
                        </button>
                      )}
                    </div>
                    <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                      {notifications.length === 0 ? (
                        <p className="text-xs text-slate-500 py-6 text-center">No notifications yet.</p>
                      ) : (
                        notifications.slice(0, 8).map((n) => (
                          <div
                            key={n.id}
                            onClick={() => {
                              setNotifOpen(false);
                              if (n.order_id) navigate(`/orders/${n.order_id}/track`);
                            }}
                            className={`py-2.5 px-1 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 rounded-lg ${
                              !n.is_read ? 'bg-orange-50/50 dark:bg-orange-950/20' : ''
                            }`}
                          >
                            <p className="text-xs font-semibold text-slate-900 dark:text-white">{n.title}</p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{n.message}</p>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            <Link
              to="/cart"
              className="relative flex items-center gap-2 px-3 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold shadow-sm shadow-orange-500/20 transition-colors"
            >
              <ShoppingBag className="w-4 h-4" />
              <span className="hidden sm:inline">Cart</span>
              {itemCount > 0 && (
                <span className="px-1.5 py-0.5 text-[11px] rounded-full bg-white text-orange-600 font-extrabold">
                  {itemCount}
                </span>
              )}
            </Link>

            {customerUser ? (
              <div className="hidden sm:flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 max-w-[110px] truncate">
                  {customerUser.full_name.split(' ')[0]}
                </span>
                <button
                  onClick={handleLogout}
                  className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-semibold text-slate-600 hover:text-rose-600 dark:text-slate-300 flex items-center gap-1"
                >
                  <LogOut className="w-3.5 h-3.5" /> Sign Out
                </button>
              </div>
            ) : (
              <Link
                to="/auth"
                className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-orange-500 text-sm font-semibold text-slate-800 dark:text-slate-100"
              >
                Sign In
              </Link>
            )}

            <button
              onClick={() => setMobileOpen((m) => !m)}
              className="md:hidden p-2 rounded-xl border border-slate-200 dark:border-slate-800"
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileOpen && (
          <div className="md:hidden border-t border-slate-200 dark:border-slate-800 px-4 py-3 space-y-2 bg-white dark:bg-slate-950">
            <Link to="/" onClick={() => setMobileOpen(false)} className="block py-2 text-sm font-medium">
              Restaurants
            </Link>
            {customerUser ? (
              <>
                <Link to="/orders" onClick={() => setMobileOpen(false)} className="block py-2 text-sm font-medium">
                  My Orders
                </Link>
                <Link to="/profile" onClick={() => setMobileOpen(false)} className="block py-2 text-sm font-medium">
                  Profile
                </Link>
                <button onClick={handleLogout} className="block py-2 text-sm font-medium text-rose-500">
                  Sign Out ({customerUser.full_name})
                </button>
              </>
            ) : (
              <Link to="/auth" onClick={() => setMobileOpen(false)} className="block py-2 text-sm font-medium text-orange-500">
                Sign In / Sign Up
              </Link>
            )}
          </div>
        )}
      </header>

      <LocationPickerModal isOpen={modalOpen} onClose={closeLocationModal} />
    </>
  );
}
