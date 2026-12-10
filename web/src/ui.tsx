import React, { useEffect, useState } from 'react';

export const BTN = {
  primary:
    'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0 text-white rounded-lg bg-gradient-to-b from-sky-500 to-sky-600 hover:from-sky-600 hover:to-sky-700 active:scale-[0.985] shadow-[inset_0_1px_0_rgba(255,255,255,0.24),0_1px_2px_rgba(11,79,158,0.28),0_4px_10px_-2px_rgba(11,79,158,0.2)] transition-all duration-150 disabled:opacity-50 disabled:cursor-not-allowed',
  ghost:
    'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 bg-white border border-slate-200/95 text-slate-700 rounded-lg shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:bg-slate-50 hover:border-slate-300 hover:text-slate-900 active:scale-[0.985] transition-all duration-150 disabled:opacity-50',
  danger:
    'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0 text-white rounded-lg bg-gradient-to-b from-rose-500 to-rose-600 hover:from-rose-600 hover:to-rose-700 active:scale-[0.985] shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_1px_2px_rgba(190,18,60,0.26),0_4px_10px_-2px_rgba(190,18,60,0.18)] transition-all duration-150 disabled:opacity-50',
  success:
    'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0 text-white rounded-lg bg-gradient-to-b from-teal-600 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 active:scale-[0.985] shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_1px_2px_rgba(15,118,110,0.26),0_4px_10px_-2px_rgba(15,118,110,0.18)] transition-all duration-150 disabled:opacity-50',
  amber:
    'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0 text-white rounded-lg bg-gradient-to-b from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 active:scale-[0.985] shadow-[inset_0_1px_0_rgba(255,255,255,0.24),0_1px_2px_rgba(180,83,9,0.25)] transition-all duration-150 disabled:opacity-50',
  indigo:
    'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0 text-white rounded-lg bg-gradient-to-b from-indigo-500 to-indigo-600 hover:from-indigo-600 hover:to-indigo-700 active:scale-[0.985] shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_1px_2px_rgba(79,70,229,0.25)] transition-all duration-150 disabled:opacity-50',
  purple:
    'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0 text-white rounded-lg bg-gradient-to-b from-purple-500 to-purple-600 hover:from-purple-600 hover:to-purple-700 active:scale-[0.985] shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_1px_2px_rgba(147,51,234,0.25)] transition-all duration-150 disabled:opacity-50'
};

export const INPUT =
  'w-full px-3 py-2 text-xs border border-slate-200/95 rounded-lg bg-white text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-slate-300 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-100 placeholder:text-slate-400 transition';
export const LABEL = 'block text-xs font-semibold text-slate-700 mb-1.5 tracking-tight';
export const CARD =
  'bg-white rounded-2xl border border-slate-200/85 shadow-[0_1px_2px_rgba(15,23,42,0.03),0_8px_24px_-6px_rgba(15,23,42,0.055),inset_0_1px_0_rgba(255,255,255,0.9)] p-5';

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
      setTimeout(() => setList(prev => prev.filter(t => t.id !== id)), 3200);
    };
    return () => {
      pushToast = null;
    };
  }, []);

  const style: Record<ToastType, string> = {
    success: 'border-emerald-200/90 border-l-4 border-l-emerald-500 bg-white/95 text-slate-800',
    error: 'border-rose-200/90 border-l-4 border-l-rose-500 bg-white/95 text-slate-800',
    warning: 'border-amber-200/90 border-l-4 border-l-amber-500 bg-white/95 text-slate-800',
    info: 'border-sky-200/90 border-l-4 border-l-sky-600 bg-white/95 text-slate-800'
  };
  const badge: Record<ToastType, string> = {
    success: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80',
    error: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200/80',
    warning: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200/80',
    info: 'bg-sky-50 text-sky-700 ring-1 ring-sky-200/80'
  };
  const symbol: Record<ToastType, string> = {
    success: '✓',
    error: '!',
    warning: '⚠',
    info: 'i'
  };

  return (
    <div className="fixed top-5 right-5 z-50 flex flex-col gap-2.5 pointer-events-none">
      {list.map(t => (
        <div
          key={t.id}
          className={`pointer-events-auto min-w-[250px] max-w-sm px-3.5 py-2.5 rounded-xl border backdrop-blur-md shadow-[0_12px_32px_-4px_rgba(15,23,42,0.14),0_4px_10px_-2px_rgba(15,23,42,0.06)] text-xs font-medium flex items-center gap-2.5 animate-fade-in ${style[t.type]}`}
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
    <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[3px] flex items-center justify-center p-4" onClick={onClose}>
      <div
        className={`bg-white rounded-2xl border border-slate-200/90 ring-1 ring-slate-900/5 shadow-[0_24px_64px_-12px_rgba(15,23,42,0.28),0_8px_20px_-4px_rgba(15,23,42,0.1)] w-full ${wide ? 'max-w-2xl' : 'max-w-lg'} max-h-[88vh] flex flex-col overflow-hidden animate-fade-in`}
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 bg-gradient-to-b from-slate-50/90 to-white border-b border-slate-200/75">
          <div className="flex items-center gap-2">
            <span className="w-1 h-4 rounded-full bg-sky-600" />
            <h3 className="text-sm font-bold text-slate-900 tracking-tight">{title}</h3>
          </div>
          <button
            onClick={onClose}
            className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center text-base transition"
            aria-label="关闭"
          >
            ×
          </button>
        </div>
        <div className="px-5 py-4 text-xs text-slate-700 space-y-3.5 overflow-y-auto flex-1">{children}</div>
        <div className="px-5 py-3 bg-slate-50/95 border-t border-slate-200/75 flex justify-end gap-2">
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
  return (
    <div className="py-12 px-4 text-center border border-dashed border-slate-200/90 rounded-2xl bg-gradient-to-b from-slate-50/40 to-slate-100/40">
      <div className="w-11 h-11 mx-auto mb-3 rounded-2xl bg-white border border-slate-200/80 shadow-[0_2px_6px_rgba(15,23,42,0.04)] text-slate-400 flex items-center justify-center">
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.6}>
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4"
          />
        </svg>
      </div>
      <div className="text-xs font-medium text-slate-500">{text}</div>
    </div>
  );
}

// ---------- 通用徽标 ----------
export function Tag({ children, cls }: { children: React.ReactNode; cls: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md border text-[11px] font-semibold leading-tight whitespace-nowrap shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.65)] ${cls}`}
    >
      {children}
    </span>
  );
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
    <div className="grid gap-2.5 max-h-56 overflow-y-auto p-3 border border-slate-200/90 rounded-xl cn-inset">
      {campuses.map(c => {
        const allChecked = c.departments.length > 0 && c.departments.every(d => has(c.id, d.id));
        return (
          <div
            key={c.id}
            className="bg-white rounded-xl border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-2.5 space-y-1.5"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
              <span className="text-[11px] font-bold text-slate-800">{c.name}</span>
              {c.departments.length > 0 && (
                <button type="button" onClick={() => toggleCampus(c)} className="text-[11px] text-sky-600 hover:underline font-medium">
                  {allChecked ? '取消全选' : '全选本院区'}
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 pt-0.5">
              {c.departments.map(d => (
                <label
                  key={d.id}
                  className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer hover:text-sky-700 py-0.5 px-1 rounded hover:bg-slate-50 transition"
                >
                  <input
                    type="checkbox"
                    className="rounded border-slate-300 text-sky-600"
                    checked={has(c.id, d.id)}
                    onChange={() => toggle(c.id, d.id)}
                  />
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
