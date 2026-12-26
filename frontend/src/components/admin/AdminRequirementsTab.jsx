import React, { useEffect, useState } from 'react';
import { History, Save, Sliders } from 'lucide-react';
import { apiRequest } from '../../services/api';

export function AdminRequirementsTab({ onNotify }) {
  const [settings, setSettings] = useState([]);
  const [draftValues, setDraftValues] = useState({});
  const [reason, setReason] = useState('Requirement update by administrator');
  const [logs, setLogs] = useState([]);

  const loadData = async () => {
    const [setRes, logRes] = await Promise.all([
      apiRequest('/admin/settings', { scope: 'admin' }),
      apiRequest('/admin/requirement-logs', { scope: 'admin' }),
    ]);
    setSettings(setRes.settings || []);
    const map = {};
    for (const s of setRes.settings || []) map[s.key] = s.value;
    setDraftValues(map);
    setLogs(logRes.logs || []);
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleSaveSetting = async (key) => {
    try {
      await apiRequest('/admin/settings', {
        method: 'PUT',
        scope: 'admin',
        body: { key, value: draftValues[key], reason },
      });
      onNotify(`Requirement "${key}" updated and recorded in change history.`, 'success');
      loadData();
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Dynamic Requirements Configuration */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold flex items-center gap-2">
              <Sliders className="w-4 h-4 text-orange-500" /> Dynamic Requirements Configuration
            </h2>
            <p className="text-xs text-slate-500">
              Update delivery charges, delivery radius, estimated delivery times, order capacity, cancellation policies, and peak-hour rules without editing code.
            </p>
          </div>
          <div className="w-full sm:w-80">
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Reason for requirement change..."
              className="w-full px-3 py-2 rounded-xl border border-orange-300 dark:border-orange-800 bg-orange-50/40 dark:bg-orange-950/20 text-xs font-medium"
            />
          </div>
        </div>

        <div className="grid md:grid-cols-2 gap-4">
          {settings.map((s) => (
            <div key={s.key} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold">{s.label}</span>
                  <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-500">
                    {s.category}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">{s.description}</p>
              </div>
              <div className="flex items-center gap-2">
                {s.value_type === 'boolean' ? (
                  <select
                    value={draftValues[s.key] ?? 'false'}
                    onChange={(e) => setDraftValues({ ...draftValues, [s.key]: e.target.value })}
                    className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold"
                  >
                    <option value="true">ENABLED (true)</option>
                    <option value="false">DISABLED (false)</option>
                  </select>
                ) : s.key === 'allow_cancel_before_status' ? (
                  <select
                    value={draftValues[s.key] ?? 'Preparing Food'}
                    onChange={(e) => setDraftValues({ ...draftValues, [s.key]: e.target.value })}
                    className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold"
                  >
                    <option value="Order Confirmed">Before Order Confirmed</option>
                    <option value="Preparing Food">Before Preparing Food</option>
                    <option value="Ready for Pickup">Before Ready for Pickup</option>
                  </select>
                ) : (
                  <input
                    type={s.value_type === 'number' ? 'number' : 'text'}
                    value={draftValues[s.key] ?? ''}
                    onChange={(e) => setDraftValues({ ...draftValues, [s.key]: e.target.value })}
                    className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono"
                  />
                )}
                <button
                  onClick={() => handleSaveSetting(s.key)}
                  className="px-3.5 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold flex items-center gap-1"
                >
                  <Save className="w-3.5 h-3.5" /> Save
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Requirement Change History */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 font-extrabold text-sm flex items-center gap-2">
          <History className="w-4 h-4 text-orange-500" /> Requirement Change History ({logs.length})
        </div>
        {logs.length === 0 ? (
          <p className="p-8 text-center text-xs text-slate-500">No requirement changes recorded yet.</p>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/70 text-[10px] uppercase text-slate-500">
              <tr>
                <th className="p-3">Timestamp</th>
                <th className="p-3">Requirement / Item</th>
                <th className="p-3">Previous Value</th>
                <th className="p-3">New Value</th>
                <th className="p-3">Changed By</th>
                <th className="p-3">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="p-3 text-[11px] text-slate-500">{new Date(l.created_at + 'Z').toLocaleString()}</td>
                  <td className="p-3">
                    <span className="font-bold">{l.entity_type}</span>: {l.entity_id} ({l.field_name})
                  </td>
                  <td className="p-3 text-rose-600 font-mono">{l.previous_value}</td>
                  <td className="p-3 text-emerald-600 font-mono font-bold">{l.updated_value}</td>
                  <td className="p-3">{l.changed_by_name}</td>
                  <td className="p-3 text-slate-600 dark:text-slate-300">{l.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
