import React from 'react';
import { Bell, CheckCircle2, AlertTriangle, XCircle, X } from 'lucide-react';
import { useSocket } from '../../context/SocketContext';
import { useCart } from '../../context/CartContext';

export function ToastContainer() {
  const { toasts, dismissToast } = useSocket();
  const { switchPrompt, cancelSwitchPrompt, confirmSwitchCart } = useCart();

  return (
    <>
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0">
        {toasts.map((t) => {
          const Icon =
            t.type === 'success'
              ? CheckCircle2
              : t.type === 'error'
              ? XCircle
              : t.type === 'warning'
              ? AlertTriangle
              : Bell;
          const border =
            t.type === 'success'
              ? 'border-emerald-500/40'
              : t.type === 'error'
              ? 'border-rose-500/40'
              : t.type === 'warning'
              ? 'border-amber-500/40'
              : 'border-orange-500/40';

          return (
            <div
              key={t.id}
              className={`pointer-events-auto animate-fade-in bg-white dark:bg-slate-900 border ${border} shadow-xl rounded-xl p-3.5 flex items-start gap-3`}
            >
              <Icon className="w-5 h-5 text-orange-500 shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                {t.title && <p className="text-sm font-semibold text-slate-900 dark:text-white">{t.title}</p>}
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{t.message}</p>
              </div>
              <button
                onClick={() => dismissToast(t.id)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          );
        })}
      </div>

      {/* Replace Cart Restaurant Confirmation Modal */}
      {switchPrompt && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">Replace Cart Items?</h3>
            <p className="text-sm text-slate-600 dark:text-slate-300 mt-2">{switchPrompt.message}</p>
            <div className="mt-5 flex justify-end gap-3">
              <button
                onClick={cancelSwitchPrompt}
                className="px-4 py-2 rounded-xl text-sm font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Keep Current Cart
              </button>
              <button
                onClick={confirmSwitchCart}
                className="px-4 py-2 rounded-xl text-sm font-semibold bg-orange-500 text-white hover:bg-orange-600"
              >
                Start Fresh Cart
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
