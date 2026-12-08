import React, { useEffect, useState } from 'react';

export const BTN = {
  primary: 'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-sky-600 hover:bg-sky-700 active:scale-[0.99] text-white rounded-lg shadow-[0_1px_2px_rgba(11,79,158,0.22)] transition disabled:opacity-50 disabled:cursor-not-allowed',
  ghost: 'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white border border-slate-200/90 text-slate-700 rounded-lg hover:bg-slate-50 hover:border-slate-300 active:scale-[0.99] transition disabled:opacity-50',
  danger: 'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-rose-600 hover:bg-rose-700 active:scale-[0.99] text-white rounded-lg shadow-[0_1px_2px_rgba(190,18,60,0.2)] transition disabled:opacity-50',
  success: 'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white rounded-lg shadow-[0_1px_2px_rgba(15,118,110,0.2)] transition disabled:opacity-50',
  amber: 'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-amber-600 hover:bg-amber-700 active:scale-[0.99] text-white rounded-lg transition disabled:opacity-50',
  indigo: 'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 active:scale-[0.99] text-white rounded-lg transition disabled:opacity-50',
  purple: 'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-purple-600 hover:bg-purple-700 active:scale-[0.99] text-white rounded-lg transition disabled:opacity-50'
};

export const INPUT = 'w-full px-3 py-2 text-xs border border-slate-200/90 rounded-lg focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-100 bg-white placeholder:text-slate-400 transition';
export const LABEL = 'block text-xs font-semibold text-slate-700 mb-1.5';
export const CARD = 'bg-white rounded-xl border border-slate-200/80 shadow-[0_1px_3px_rgba(15,23,42,0.04)] p-5';

// ---------- Toast ----------
type ToastType = 'success' | 'error' | 'warning' | 'info';
interface ToastItem { id: number; msg: string; type: ToastType; }

let pushToast: ((msg: string, type?: ToastType) => void) | null = null;
export function toast(msg: string, type: ToastType = 'info') { pushToast?.(msg, type); }

export function ToastHost() {
  const [list, setList] = useState<ToastItem[]>([]);
  useEffect(() => {
    pushToast = (msg, type = 'info') => {
      const id = Date.now() + Math.random();
      setList(prev => [...prev, { id, msg, type }]);
      setTimeout(() => setList(prev => prev.filter(t => t.id !== id)), 3200);
    };
    return () => { pushToast = null; };
  }, []);

  const style: Record<ToastType, string> = {
    success: 'border-emerald-200 bg-white text-slate-800',
    error: 'border-rose-200 bg-white text-slate-800',
    warning: 'border-amber-200 bg-white text-slate-800',
    info: 'border-sky-200 bg-white text-slate-800'
  };
  const badge: Record<ToastType, string> = {
    success: 'bg-emerald-50 text-emerald-700',
    error: 'bg-rose-50 text-rose-700',
    warning: 'bg-amber-50 text-amber-700',
    info: 'bg-sky-50 text-sky-700'
  };
  const symbol: Record<ToastType, string> = {
    success: '✓', error: '!', warning: '⚠', info: 'i'
  };

  return (
    <div className="fixed top-5 right-5 z-50 flex flex-col gap-2.5 pointer-events-none">
      {list.map(t => (
        <div
          key={t.id}
          className={`pointer-events-auto min-w-[240px] max-w-sm px-3.5 py-2.5 rounded-xl border shadow-[0_8px_24px_rgba(15,23,42,0.12)] text-xs font-medium flex items-center gap-2.5 animate-fade-in ${style[t.type]}`}
        >
          <span className={`w-5 h-5 rounded-full shrink-0 flex items-center justify-center text-[11px] font-bold ${badge[t.type]}`}>
            {symbol[t.type]}
          </span>
          <span className="leading-relaxed">{t.msg}</span>
        </div>
      ))}
    </div>
  );
}

// ---------- Modal ----------
export function Modal({ title, children, onClose, footer, wide }: {
  title: string; children: React.ReactNode; onClose: () => void; footer?: React.ReactNode; wide?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4" onClick={onClose}>
      <div
        className={`bg-white rounded-2xl border border-slate-200/80 shadow-[0_20px_50px_rgba(15,23,42,0.2)] w-full ${wide ? 'max-w-2xl' : 'max-w-lg'} max-h-[88vh] flex flex-col overflow-hidden animate-fade-in`}
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100">
          <h3 className="text-sm font-bold text-slate-900">{title}</h3>
          <button
            onClick={onClose}
            className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center text-base transition"
            aria-label="关闭"
          >
            ×
          </button>
        </div>
        <div className="px-5 py-4 text-xs text-slate-700 space-y-3.5 overflow-y-auto flex-1">{children}</div>
        <div className="px-5 py-3 bg-slate-50/80 border-t border-slate-100 flex justify-end gap-2">
          {footer ?? <button onClick={onClose} className={BTN.ghost}>关闭</button>}
        </div>
      </div>
    </div>
  );
}

// ---------- 空状态 ----------
export function Empty({ text }: { text: string }) {
  return (
    <div className="py-12 px-4 text-center border border-dashed border-slate-200 rounded-xl bg-slate-50/40">
      <div className="w-10 h-10 mx-auto mb-2.5 rounded-xl bg-slate-100 text-slate-400 flex items-center justify-center">
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.6}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
        </svg>
      </div>
      <div className="text-xs text-slate-500">{text}</div>
    </div>
  );
}

// ---------- 通用徽标 ----------
export function Tag({ children, cls }: { children: React.ReactNode; cls: string }) {
  return <span className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold leading-tight ${cls}`}>{children}</span>;
}

// ---------- 范围勾选（院区·病区） ----------
export function ScopePicker({ campuses, value, onChange }: {
  campuses: { id: string; name: string; departments: { id: string; name: string }[] }[];
  value: { campusId: string; departmentId: string }[];
  onChange: (next: { campusId: string; departmentId: string }[]) => void;
}) {
  const has = (c: string, d: string) => value.some(v => v.campusId === c && v.departmentId === d);
  const toggle = (c: string, d: string) => {
    if (has(c, d)) onChange(value.filter(v => !(v.campusId === c && v.departmentId === d)));
    else onChange([...value, { campusId: c, departmentId: d }]);
  };
  const toggleCampus = (c: { id: string; departments: { id: string }[] }) => {
    const allChecked = c.departments.length > 0 && c.departments.every(d => has(c.id, d.id));
    if (allChecked) {
      onChange(value.filter(v => v.campusId !== c.id));
    } else {
      const rest = value.filter(v => v.campusId !== c.id);
      onChange([...rest, ...c.departments.map(d => ({ campusId: c.id, departmentId: d.id }))]);
    }
  };
  return (
    <div className="grid gap-2.5 max-h-56 overflow-y-auto p-3 border border-slate-200 rounded-xl bg-slate-50/40">
      {campuses.map(c => {
        const allChecked = c.departments.length > 0 && c.departments.every(d => has(c.id, d.id));
        return (
          <div key={c.id} className="bg-white rounded-lg border border-slate-200/70 p-2.5 space-y-1.5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
              <span className="text-[11px] font-bold text-slate-700">{c.name}</span>
              {c.departments.length > 0 && (
                <button
                  type="button"
                  onClick={() => toggleCampus(c)}
                  className="text-[11px] text-sky-600 hover:underline font-medium"
                >
                  {allChecked ? '取消全选' : '全选本院区'}
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 pt-0.5">
              {c.departments.map(d => (
                <label key={d.id} className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer hover:text-sky-700 py-0.5">
                  <input type="checkbox" className="rounded border-slate-300 text-sky-600" checked={has(c.id, d.id)} onChange={() => toggle(c.id, d.id)} />
                  <span className="truncate">{d.name}</span>
                </label>
              ))}
            </div>
          </div>
        );
      })}
      {campuses.length === 0 && <div className="text-[11px] text-slate-400 text-center py-3">该租户暂无院区病区</div>}
    </div>
  );
}
