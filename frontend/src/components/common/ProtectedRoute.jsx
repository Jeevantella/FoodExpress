import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { getHubPortalUrl, getPortal } from '../../config/portal';

export function CustomerProtectedRoute({ children }) {
  const { loading, customerUser, customerToken } = useAuth();
  const location = useLocation();
  const portal = getPortal();

  if (portal === 'hub') return <Navigate to="/login" replace />;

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
  const portal = getPortal();

  if (portal === 'hub') return <Navigate to="/login" replace />;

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

export function HubProtectedRoute({ children }) {
  const { loading, hubUser, hubToken } = useAuth();
  const location = useLocation();
  const portal = getPortal();

  if (portal === 'customer') {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center px-4">
        <div className="max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-8 text-center space-y-4">
          <h1 className="text-xl font-extrabold">Hub Manager portal</h1>
          <p className="text-sm text-slate-300">Hub Manager login is available on the dedicated hub portal.</p>
          <a href={getHubPortalUrl(location.pathname)} className="inline-flex rounded-xl bg-teal-500 px-5 py-3 text-sm font-bold text-white">Continue to Hub Manager Portal</a>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-white">
        <div className="w-8 h-8 border-4 border-teal-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!hubToken || !hubUser || hubUser.role !== 'hub_manager') {
    return <Navigate to="/login" replace />;
  }

  return children;
}
