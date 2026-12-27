import React from 'react';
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

function AppLayout() {
  const location = useLocation();
  const isAdminRoute = location.pathname.startsWith('/admin');
  const isHubRoute = location.pathname.startsWith('/hub');

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {!isAdminRoute && !isHubRoute && <Navbar />}
      <div className="flex-1">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/restaurant/:id" element={<RestaurantPage />} />
          <Route path="/auth" element={<SharedAuthPage defaultRole="customer" />} />
          <Route path="/login" element={<SharedAuthPage defaultRole="customer" />} />
          <Route
            path="/cart"
            element={
              <CustomerProtectedRoute>
                <CartCheckoutPage />
              </CustomerProtectedRoute>
            }
          />
          <Route
            path="/orders"
            element={
              <CustomerProtectedRoute>
                <OrdersPage />
              </CustomerProtectedRoute>
            }
          />
          <Route
            path="/orders/:id/track"
            element={
              <TrackingProtectedRoute>
                <OrderTrackingPage />
              </TrackingProtectedRoute>
            }
          />
          <Route
            path="/profile"
            element={
              <CustomerProtectedRoute>
                <ProfilePage />
              </CustomerProtectedRoute>
            }
          />

          <Route path="/admin/login" element={<AdminLoginPage />} />
          <Route
            path="/admin"
            element={
              <AdminProtectedRoute>
                <AdminDashboardPage />
              </AdminProtectedRoute>
            }
          />
          <Route path="/hub/login" element={<HubLoginPage />} />
          <Route
            path="/hub/dashboard"
            element={
              <HubProtectedRoute>
                <HubDashboardPage />
              </HubProtectedRoute>
            }
          />
          <Route
            path="/hub/*"
            element={
              <HubProtectedRoute>
                <Navigate to="/hub/dashboard" replace />
              </HubProtectedRoute>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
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
