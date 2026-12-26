import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Package,
  Sliders,
  Store,
  Sun,
  Truck,
  Users,
  Utensils,
  X,
} from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { useSocket } from '../../context/SocketContext';
import { AdminOverviewTab } from '../../components/admin/AdminOverviewTab';
import { AdminOrdersTab } from '../../components/admin/AdminOrdersTab';
import { AdminPeakMonitorTab } from '../../components/admin/AdminPeakMonitorTab';
import { AdminFleetTab } from '../../components/admin/AdminFleetTab';
import { AdminCatalogTab } from '../../components/admin/AdminCatalogTab';
import { AdminRequirementsTab } from '../../components/admin/AdminRequirementsTab';
import { AdminCustomersTab } from '../../components/admin/AdminCustomersTab';

const TABS = [
  { id: 'overview', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'orders', label: 'Incoming Orders', icon: Package },
  { id: 'catalog', label: 'Restaurants & Menu', icon: Store },
  { id: 'fleet', label: 'Delivery Management', icon: Truck },
  { id: 'peak', label: 'Peak-Time Monitor', icon: Activity },
  { id: 'requirements', label: 'Dynamic Requirements', icon: Sliders },
  { id: 'customers', label: 'Customer Management', icon: Users },
];

export function AdminDashboardPage() {
  const [activeTab, setActiveTab] = useState('overview');
  const [dashboard, setDashboard] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { adminUser, logoutAdmin } = useAuth();
  const { dark, toggleTheme } = useTheme();
  const { adminSocket, pushToast } = useSocket();
  const navigate = useNavigate();

  const loadDashboard = useCallback(async () => {
    try {
      const res = await apiRequest('/admin/dashboard', { scope: 'admin' });
      setDashboard(res);
    } catch (err) {
      pushToast({ title: 'Admin Error', message: err.message, type: 'error' });
    }
  }, [pushToast]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    if (!adminSocket) return;
    const onNewOrder = (p) => {
      pushToast({
        title: 'New Order Received',
        message: `#${p.orderNumber} from ${p.restaurantName} (₹${p.totalAmount})`,
        type: 'info',
      });
      loadDashboard();
    };
    const onUpdate = () => loadDashboard();
    adminSocket.on('admin:new_order', onNewOrder);
    adminSocket.on('admin:order_updated', onUpdate);
    adminSocket.on('admin:peak_metrics', onUpdate);
    return () => {
      adminSocket.off('admin:new_order', onNewOrder);
      adminSocket.off('admin:order_updated', onUpdate);
      adminSocket.off('admin:peak_metrics', onUpdate);
    };
  }, [adminSocket, loadDashboard, pushToast]);

  const notify = (message, type = 'info') => {
    pushToast({ title: 'Admin Console', message, type });
    loadDashboard();
  };

  const handleLogout = async () => {
    await logoutAdmin();
    navigate('/admin/login');
  };

  return (
    <div className="min-h-screen bg-slate-100 dark:bg-slate-950 flex">
      {/* Sidebar with Exact 8 Sections */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-slate-900 text-slate-200 flex flex-col transition-transform lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-orange-500 flex items-center justify-center text-white">
              <Utensils className="w-4 h-4" />
            </div>
            <div>
              <p className="font-extrabold text-sm text-white">FoodExpress</p>
              <p className="text-[10px] text-orange-400 font-semibold">ADMIN PORTAL</p>
            </div>
          </div>
          <button onClick={() => setSidebarOpen(false)} className="lg:hidden text-slate-400">
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => {
                  setActiveTab(tab.id);
                  setSidebarOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-bold transition-colors ${
                  active ? 'bg-orange-500 text-white shadow-lg shadow-orange-500/20' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-3 text-xs">
          <div className="px-2">
            <p className="font-bold text-white truncate">{adminUser?.full_name}</p>
            <p className="text-[11px] text-slate-400 truncate">{adminUser?.email}</p>
          </div>
          <button
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-rose-600/20 text-rose-300 hover:bg-rose-600 hover:text-white font-bold transition-colors"
          >
            <LogOut className="w-4 h-4" /> Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button onClick={() => setSidebarOpen(true)} className="lg:hidden p-2 rounded-xl border border-slate-200 dark:border-slate-700">
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-base sm:text-lg font-extrabold">
              {TABS.find((t) => t.id === activeTab)?.label}
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={toggleTheme}
              className="p-2 rounded-xl border border-slate-200 dark:border-slate-700"
              aria-label="Toggle theme"
            >
              {dark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 overflow-y-auto">
          {activeTab === 'overview' && <AdminOverviewTab dashboard={dashboard} />}
          {activeTab === 'orders' && <AdminOrdersTab onNotify={notify} />}
          {activeTab === 'catalog' && <AdminCatalogTab onNotify={notify} />}
          {activeTab === 'fleet' && <AdminFleetTab onNotify={notify} />}
          {activeTab === 'peak' && <AdminPeakMonitorTab onNotify={notify} />}
          {activeTab === 'requirements' && <AdminRequirementsTab onNotify={notify} />}
          {activeTab === 'customers' && <AdminCustomersTab onNotify={notify} />}
        </main>
      </div>
    </div>
  );
}
