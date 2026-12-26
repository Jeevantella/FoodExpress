import React, { useEffect, useState } from 'react';
import { Activity, Flame, Play, RefreshCw, Trash2, Zap } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { StatusBadge } from '../common/StatusBadge';

export function AdminPeakMonitorTab({ onNotify }) {
  const [data, setData] = useState({ metrics: null, queuedOrders: [] });
  const [simulating, setSimulating] = useState(false);
  const [lastSimSummary, setLastSimSummary] = useState(null);

  const loadMonitor = async () => {
    const res = await apiRequest('/admin/peak-monitor', { scope: 'admin' });
    setData(res);
  };

  useEffect(() => {
    loadMonitor();
    const timer = setInterval(loadMonitor, 8000);
    return () => clearInterval(timer);
  }, []);

  const handleSimulate = async (count) => {
    setSimulating(true);
    try {
      const res = await apiRequest('/admin/peak-monitor/simulate', {
        method: 'POST',
        scope: 'admin',
        body: { count },
      });
      setLastSimSummary(res);
      onNotify(
        `Simulated ${res.simulatedCount} test orders: ${res.assignedImmediately} auto-assigned, ${res.queuedInFcfs} queued in FCFS.`,
        'success'
      );
      loadMonitor();
    } catch (err) {
      onNotify(err.message, 'error');
    } finally {
      setSimulating(false);
    }
  };

  const handleProcessQueue = async () => {
    const res = await apiRequest('/admin/peak-monitor/process-queue', { method: 'POST', scope: 'admin' });
    onNotify(`FCFS queue processed: ${res.processed} queued orders assigned.`, 'success');
    loadMonitor();
  };

  const handleClearSimulated = async () => {
    await apiRequest('/admin/peak-monitor/simulated', { method: 'DELETE', scope: 'admin' });
    setLastSimSummary(null);
    onNotify('All simulation records cleared and capacities restored.', 'info');
    loadMonitor();
  };

  const m = data.metrics;
  if (!m) return <div className="text-sm">Loading peak-time monitor...</div>;

  return (
    <div className="space-y-6">
      {/* Peak Mode Status & Simulation Controls */}
      <div className="bg-slate-900 text-white rounded-3xl p-6 space-y-5 shadow-xl border border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Flame className="w-5 h-5 text-orange-400" />
              <h2 className="text-lg font-extrabold">Peak-Time Load Monitor & Traffic Simulator</h2>
            </div>
            <p className="text-xs text-slate-300 mt-1">
              {m.peakReasons.length ? `Active triggers: ${m.peakReasons.join(' • ')}` : 'Normal operating load'}
            </p>
          </div>
          <span
            className={`px-4 py-1.5 rounded-full text-xs font-extrabold ${
              m.peakModeActive ? 'bg-rose-500 text-white' : 'bg-emerald-500 text-slate-950'
            }`}
          >
            PEAK MODE: {m.peakModeActive ? 'ON' : 'OFF'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs font-bold text-orange-300 flex items-center gap-1">
            <Zap className="w-4 h-4" /> Simulate Peak-Time Traffic:
          </span>
          {[10, 50, 100].map((cnt) => (
            <button
              key={cnt}
              disabled={simulating}
              onClick={() => handleSimulate(cnt)}
              className="px-4 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-extrabold disabled:opacity-50"
            >
              {simulating ? 'Generating...' : `${cnt} Test Orders`}
            </button>
          ))}
          <button
            onClick={handleProcessQueue}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold flex items-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5" /> Process FCFS Queue
          </button>
          {m.simulatedActiveOrders > 0 && (
            <button
              onClick={handleClearSimulated}
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-bold flex items-center gap-1.5 ml-auto"
            >
              <Trash2 className="w-3.5 h-3.5" /> Clean Up Simulation ({m.simulatedActiveOrders})
            </button>
          )}
        </div>

        {lastSimSummary && (
          <div className="p-3.5 rounded-2xl bg-slate-800 border border-slate-700 text-xs">
            Generated <strong>{lastSimSummary.simulatedCount}</strong> isolated test orders →{' '}
            <strong>{lastSimSummary.assignedImmediately}</strong> auto-assigned immediately,{' '}
            <strong>{lastSimSummary.queuedInFcfs}</strong> placed in FCFS pending queue. Real customer revenue and orders remain isolated.
          </div>
        )}
      </div>

      {/* Exact 5 Requested Peak-Time Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        {[
          ['Current Active Orders', `${m.totalActiveOrders} / ${m.maxSystemActiveOrders}`],
          ['Pending Orders (Queue)', m.pendingOrders],
          ['Available Delivery Partners', `${m.availableDeliveryPartners} (${m.freeDeliverySlots} slots)`],
          ['Average Waiting Time', `~${m.averageWaitingTimeMinutes} mins`],
          ['Peak Mode', m.peakModeActive ? `ON (₹${m.peakSurcharge} surcharge)` : 'OFF'],
        ].map(([label, val]) => (
          <div key={label} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4">
            <p className="text-[11px] text-slate-500 font-semibold">{label}</p>
            <p className="text-lg font-extrabold mt-1 flex items-center gap-1.5">
              <Activity className="w-4 h-4 text-orange-500 shrink-0" /> {val}
            </p>
          </div>
        ))}
      </div>

      {/* Live FCFS Queue Table */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-extrabold">First-Come, First-Served (FCFS) Order Queue</h3>
          <button onClick={loadMonitor} className="text-xs font-semibold text-orange-600 flex items-center gap-1">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
        {data.queuedOrders.length === 0 ? (
          <p className="p-8 text-center text-xs text-slate-500">Queue is currently empty.</p>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/70 text-[10px] text-slate-500 uppercase">
              <tr>
                <th className="p-3">FCFS #</th>
                <th className="p-3">Order</th>
                <th className="p-3">Source</th>
                <th className="p-3">Restaurant</th>
                <th className="p-3">Status</th>
                <th className="p-3">Queue State</th>
                <th className="p-3">ETA</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.queuedOrders.map((o) => (
                <tr key={o.id}>
                  <td className="p-3 font-mono font-bold">{o.queue_position ? `#${o.queue_position}` : '—'}</td>
                  <td className="p-3 font-mono font-bold text-orange-600">#{o.order_number}</td>
                  <td className="p-3">
                    {o.is_simulated ? (
                      <span className="px-2 py-0.5 rounded bg-purple-100 text-purple-700 text-[10px] font-bold">SIMULATION</span>
                    ) : (
                      <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[10px] font-bold">CUSTOMER</span>
                    )}
                  </td>
                  <td className="p-3">{o.restaurant_name}</td>
                  <td className="p-3"><StatusBadge status={o.status} /></td>
                  <td className="p-3 font-semibold uppercase text-[11px]">{o.queue_status}</td>
                  <td className="p-3">~{o.estimated_delivery_minutes}m</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
