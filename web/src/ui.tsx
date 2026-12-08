import React, { useEffect, useState } from 'react';

export const BTN = {
  primary:
    'px-3.5 py-1.5 text-xs font-semibold bg-sky-600 hover:bg-sky-700 text-white rounded-lg transition disabled:opacity-50 disabled:cursor-not-allowed',
  ghost:
    'px-3.5 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 transition disabled:opacity-50',
  danger: 'px-3.5 py-1.5 text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white rounded-lg transition disabled:opacity-50',
  success: 'px-3.5 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg transition disabled:opacity-50',
  amber: 'px-3.5 py-1.5 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-lg transition disabled:opacity-50',
  indigo: 'px-3.5 py-1.5 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg transition disabled:opacity-50',
  purple: 'px-3.5 py-1.5 text-xs font-semibold bg-purple-600 hover:bg-purple-700 text-white rounded-lg transition disabled:opacity-50'
};

export const INPUT = 'w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-sky-500 bg-white';
export const LABEL = 'block text-xs font-medium text-slate-700 mb-1';
export const CARD = 'bg-white rounded-xl border border-slate-200 p-4';

// ---------- Toast ----------
type ToastType = 'success' | 'error' | 'warning' | 'info';
interface ToastItem {
  id: number;
  msg: string;
  type: ToastType;
}

let pushToast: ((msg: string, type?: ToastType) => void) | null = null;
export function toast(msg: string, type: ToastType = 'info') {
  pushToast?.(msg, type);
}

export function ToastHost() {
  const [list, setList] = useState<ToastItem[]>([]);
  useEffect(() => {
    pushToast = (msg, type = 'info') => {
      const id = Date.now() + Math.random();
      setList(prev => [...prev, { id, msg, type }]);
      setTimeout(() => setList(prev => prev.filter(t => t.id !== id)), 3000);
    };
    return () => {
      pushToast = null;
    };
  }, []);

  const style: Record<ToastType, string> = {
    success: 'border-emerald-300 text-emerald-800',
    error: 'border-rose-300 text-rose-800',
    warning: 'border-amber-300 text-amber-800',
    info: 'border-sky-300 text-slate-800'
  };
  const dot: Record<ToastType, string> = {
    success: 'bg-emerald-500',
    error: 'bg-rose-500',
    warning: 'bg-amber-500',
    info: 'bg-sky-600'
  };

  return (
    <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 pointer-events-none">
      {list.map(t => (
        <div
          key={t.id}
          className={`pointer-events-auto px-4 py-2.5 rounded-xl border bg-white shadow-lg text-xs font-medium flex items-center gap-2 animate-fade-in ${style[t.type]}`}
        >
          <span className={`w-2 h-2 rounded-full ${dot[t.type]}`} />
          <span>{t.msg}</span>
        </div>
      ))}
    </div>
  );
}

// ---------- Modal ----------
export function Modal({
  title,
  children,
  onClose,
  footer,
  wide
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
  footer?: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-40 bg-slate-900/45 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className={`bg-white rounded-2xl border border-slate-200 shadow-xl w-full ${wide ? 'max-w-2xl' : 'max-w-lg'} max-h-[88vh] overflow-y-auto p-5`}
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-bold text-slate-900">{title}</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 text-sm font-bold">
            ×
          </button>
        </div>
        <div className="text-xs text-slate-700 space-y-3">{children}</div>
        <div className="mt-4 flex justify-end gap-2">
          {footer ?? (
            <button onClick={onClose} className={BTN.ghost}>
              关闭
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------- 空状态 ----------
export function Empty({ text }: { text: string }) {
  return <div className="py-10 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl bg-white">{text}</div>;
}

// ---------- 通用徽标 ----------
export function Tag({ children, cls }: { children: React.ReactNode; cls: string }) {
  return <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${cls}`}>{children}</span>;
}

// ---------- 范围勾选（院区·病区） ----------
export function ScopePicker({
  campuses,
  value,
  onChange
}: {
  campuses: { id: string; name: string; departments: { id: string; name: string }[] }[];
  value: { campusId: string; departmentId: string }[];
  onChange: (next: { campusId: string; departmentId: string }[]) => void;
}) {
  const has = (c: string, d: string) => value.some(v => v.campusId === c && v.departmentId === d);
  const toggle = (c: string, d: string) => {
    if (has(c, d)) onChange(value.filter(v => !(v.campusId === c && v.departmentId === d)));
    else onChange([...value, { campusId: c, departmentId: d }]);
  };
  return (
    <div className="grid gap-1 max-h-52 overflow-y-auto p-2.5 border border-slate-200 rounded-lg bg-white">
      {campuses.map(c => (
        <div key={c.id} className="space-y-1">
          <div className="text-[11px] font-bold text-slate-600">{c.name}</div>
          {c.departments.map(d => (
            <label key={d.id} className="flex items-center gap-1.5 text-[11px] text-slate-700 pl-2 cursor-pointer">
              <input type="checkbox" checked={has(c.id, d.id)} onChange={() => toggle(c.id, d.id)} />
              <span>{d.name}</span>
            </label>
          ))}
        </div>
      ))}
      {campuses.length === 0 && <div className="text-[11px] text-slate-400">该租户暂无院区病区</div>}
    </div>
  );
}
