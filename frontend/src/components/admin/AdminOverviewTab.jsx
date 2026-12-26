import React from 'react';
import {
  CheckCircle2,
  IndianRupee,
  Package,
  ShoppingBag,
  Truck,
  Users,
  XCircle,
} from 'lucide-react';

export function AdminOverviewTab({ dashboard }) {
  if (!dashboard?.kpis) return null;

  const { kpis } = dashboard;
  const cards = [
    { label: 'Total Orders', value: kpis.totalOrders, icon: ShoppingBag, color: 'text-orange-500 bg-orange-500/10' },
    { label: 'Active Orders', value: kpis.activeOrders, icon: Package, color: 'text-amber-500 bg-amber-500/10' },
    { label: 'Completed Orders', value: kpis.completedOrders, icon: CheckCircle2, color: 'text-emerald-500 bg-emerald-500/10' },
    { label: 'Cancelled Orders', value: kpis.cancelledOrders, icon: XCircle, color: 'text-rose-500 bg-rose-500/10' },
    {
      label: 'Total Revenue',
      value: `₹${Number(kpis.totalRevenue || 0).toLocaleString('en-IN')}`,
      icon: IndianRupee,
      color: 'text-emerald-600 bg-emerald-500/10',
    },
    { label: 'Registered Customers', value: kpis.registeredCustomers, icon: Users, color: 'text-blue-500 bg-blue-500/10' },
    {
      label: 'Available Delivery Partners',
      value: `${kpis.availablePartners} / ${kpis.totalPartners}`,
      icon: Truck,
      color: 'text-indigo-500 bg-indigo-500/10',
    },
  ];

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
      {cards.map((c) => {
        const Icon = c.icon;
        return (
          <div
            key={c.label}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 flex items-center gap-4 shadow-sm"
          >
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${c.color}`}>
              <Icon className="w-6 h-6" />
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-semibold">{c.label}</p>
              <p className="text-2xl font-extrabold mt-1 text-slate-900 dark:text-white">{c.value}</p>
            </div>
          </div>
        );
      })}
    </div>
  );
}
