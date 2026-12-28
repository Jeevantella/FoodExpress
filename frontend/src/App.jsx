import React, { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { AuthProvider } from './context/AuthContext';
import { LocationProvider } from './context/LocationContext';
import { CartProvider } from './context/CartContext';
import { SocketProvider } from './context/SocketContext';
import { Navbar } from './components/common/Navbar';
import { ToastContainer } from './components/common/ToastContainer';
import { AdminProtectedRoute, CustomerProtectedRoute, HubProtectedRoute, TrackingProtectedRoute } from './components/common/ProtectedRoute';

import { HomePage } from './pages/customer/HomePage';
import { RestaurantPage } from './pages/customer/RestaurantPage';
import { CartCheckoutPage } from './pages/customer/CartCheckoutPage';
import { OrdersPage } from './pages/customer/OrdersPage';
import { OrderTrackingPage } from './pages/customer/OrderTrackingPage';
import { ProfilePage } from './pages/customer/ProfilePage';
import { AdminLoginPage } from './pages/admin/AdminLoginPage';
import { AdminDashboardPage } from './pages/admin/AdminDashboardPage';
import { HubDashboardPage } from './pages/hub/HubDashboardPage';
import { HubLoginPage } from './pages/hub/HubLoginPage';
import { SharedAuthPage } from './pages/SharedAuthPage';
import { getHubPortalUrl, getPortal } from './config/portal';

function HubPortalHandoff() {
  const location = useLocation();

  useEffect(() => {
    window.location.assign(getHubPortalUrl(`${location.pathname}${location.search}${location.hash}`));
  }, [location]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950 text-white">
      <div className="rounded-2xl border border-slate-700 bg-slate-900 p-8 text-center">
        <p className="font-bold">Opening the Hub Manager portal...</p>
        <a className="mt-4 inline-block text-teal-400 underline" href={getHubPortalUrl(`${location.pathname}${location.search}${location.hash}`)}>Continue to hub portal</a>
      </div>
    </div>
  );
}

function AppLayout() {
  const location = useLocation();
  const isAdminRoute = location.pathname.startsWith('/admin');
  const isHubRoute = location.pathname.startsWith('/hub');
  const portal = getPortal();

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {portal !== 'hub' && !isAdminRoute && !isHubRoute && <Navbar />}
      <div className="flex-1">
        {portal === 'hub' ? (
          <Routes>
            <Route path="/" element={<HubLoginPage />} />
            <Route path="/login" element={<HubLoginPage />} />
            <Route path="/hub/login" element={<HubLoginPage />} />
            <Route
              path="/hub/dashboard"
              element={
                <HubProtectedRoute>
                  <HubDashboardPage />
                </HubProtectedRoute>
              }
            />
            <Route path="/hub/*" element={<Navigate to="/hub/dashboard" replace />} />
            <Route path="*" element={<Navigate to="/login" replace />} />
          </Routes>
        ) : (
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/restaurant/:id" element={<RestaurantPage />} />
            <Route path="/auth" element={<SharedAuthPage defaultRole="customer" allowRoleSwitch={false} />} />
            <Route path="/login" element={<SharedAuthPage defaultRole="customer" allowRoleSwitch={false} />} />
            <Route path="/cart" element={<CustomerProtectedRoute><CartCheckoutPage /></CustomerProtectedRoute>} />
            <Route path="/orders" element={<CustomerProtectedRoute><OrdersPage /></CustomerProtectedRoute>} />
            <Route path="/orders/:id/track" element={<TrackingProtectedRoute><OrderTrackingPage /></TrackingProtectedRoute>} />
            <Route path="/profile" element={<CustomerProtectedRoute><ProfilePage /></CustomerProtectedRoute>} />

            <Route path="/admin/login" element={<AdminLoginPage />} />
            <Route path="/admin" element={<AdminProtectedRoute><AdminDashboardPage /></AdminProtectedRoute>} />
            <Route path="/hub/*" element={<HubPortalHandoff />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        )}
      </div>
      <ToastContainer />
    </div>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <LocationProvider>
          <CartProvider>
            <SocketProvider>
              <BrowserRouter>
                <AppLayout />
              </BrowserRouter>
            </SocketProvider>
          </CartProvider>
        </LocationProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}
