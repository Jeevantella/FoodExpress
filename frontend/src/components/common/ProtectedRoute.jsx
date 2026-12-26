import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';

export function CustomerProtectedRoute({ children }) {
  const { loading, customerUser, customerToken } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-orange-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!customerToken || !customerUser || customerUser.role !== 'customer') {
    return <Navigate to="/auth" state={{ from: location.pathname }} replace />;
  }

  return children;
}

export function AdminProtectedRoute({ children }) {
  const { loading, adminUser, adminToken } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-white">
        <div className="w-8 h-8 border-4 border-orange-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!adminToken || !adminUser || adminUser.role !== 'admin') {
    return <Navigate to="/admin/login" state={{ from: location.pathname }} replace />;
  }

  return children;
}

export function TrackingProtectedRoute({ children }) {
  const { loading, customerToken, adminToken } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-orange-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!customerToken && !adminToken) {
    return <Navigate to="/auth" state={{ from: location.pathname }} replace />;
  }

  return children;
}
