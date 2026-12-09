import { useEffect, useRef, useState } from 'react';
import { api, getToken, money } from '../api';
import { OrderNotificationItem } from '../types';

const EVENT_STYLE: Record<string, { border: string; badge: string; dot: string; tag: string }> = {
  order_created: {
    border: 'border-l-amber-500',
    badge: 'bg-amber-50 text-amber-700 border-amber-200',
    dot: 'bg-amber-500',
    tag: '新订单'
  },
  order_paid: {
    border: 'border-l-sky-600',
    badge: 'bg-sky-50 text-sky-700 border-sky-200',
    dot: 'bg-sky-600',
    tag: '已支付'
  },
  order_printed: {
    border: 'border-l-indigo-500',
    badge: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    dot: 'bg-indigo-500',
    tag: '已打单'
  },
  order_prepared: {
    border: 'border-l-violet-500',
    badge: 'bg-violet-50 text-violet-700 border-violet-200',
    dot: 'bg-violet-500',
    tag: '待指派'
  },
  order_assigned: {
    border: 'border-l-cyan-600',
    badge: 'bg-cyan-50 text-cyan-700 border-cyan-200',
    dot: 'bg-cyan-600',
    tag: '已指派'
  },
  order_rejected: {
    border: 'border-l-rose-600',
    badge: 'bg-rose-50 text-rose-700 border-rose-200',
    dot: 'bg-rose-600',
    tag: '拒单预警'
  },
  order_delivering: {
    border: 'border-l-blue-600',
    badge: 'bg-blue-50 text-blue-700 border-blue-200',
    dot: 'bg-blue-600',
    tag: '配送中'
  },
  order_delivered: {
    border: 'border-l-teal-600',
    badge: 'bg-teal-50 text-teal-700 border-teal-200',
    dot: 'bg-teal-600',
    tag: '已送达'
  },
  order_completed: {
    border: 'border-l-emerald-600',
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dot: 'bg-emerald-600',
    tag: '已完成'
  },
  order_cancelled: {
    border: 'border-l-slate-500',
    badge: 'bg-slate-100 text-slate-600 border-slate-200',
    dot: 'bg-slate-500',
    tag: '已取消'
  },
  order_refund_approved: {
    border: 'border-l-orange-500',
    badge: 'bg-orange-50 text-orange-700 border-orange-200',
    dot: 'bg-orange-500',
    tag: '退款中'
  },
  order_refunded: {
    border: 'border-l-rose-500',
    badge: 'bg-rose-50 text-rose-700 border-rose-200',
    dot: 'bg-rose-500',
    tag: '已退款'
  },
  order_invoice_requested: {
    border: 'border-l-sky-500',
    badge: 'bg-sky-50 text-sky-700 border-sky-200',
    dot: 'bg-sky-500',
    tag: '申请开票'
  },
  order_invoice_issued: {
    border: 'border-l-emerald-500',
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dot: 'bg-emerald-500',
    tag: '已开票'
  },
  order_invoice_rejected: {
    border: 'border-l-rose-500',
    badge: 'bg-rose-50 text-rose-700 border-rose-200',
    dot: 'bg-rose-500',
    tag: '开票驳回'
  },
  order_reviewed: {
    border: 'border-l-amber-500',
    badge: 'bg-amber-50 text-amber-700 border-amber-200',
    dot: 'bg-amber-500',
    tag: '新评价'
  }
};

function playChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1175, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.26);
    setTimeout(() => {
      try {
        ctx.close();
      } catch {}
    }, 400);
  } catch {}
}

export default function OrderFulfillmentNotifier({
  enabled,
  tid,
  notifyEnabled,
  onToggleNotify,
  soundEnabled,
  onToggleSound,
  onOpenOrder,
  onNewEvent
}: {
  enabled: boolean;
  tid: string;
  notifyEnabled: boolean;
  onToggleNotify: (next: boolean) => void;
  soundEnabled: boolean;
  onToggleSound: (next: boolean) => void;
  onOpenOrder: (orderId: string) => void;
  onNewEvent?: () => void;
}) {
  const [history, setHistory] = useState<OrderNotificationItem[]>([]);
  const [popups, setPopups] = useState<OrderNotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [connected, setConnected] = useState(false);

  const seenIdsRef = useRef<Set<number>>(new Set());
  const latestIdRef = useRef<number>(0);
  const soundEnabledRef = useRef(soundEnabled);
  const onNewEventRef = useRef(onNewEvent);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    onNewEventRef.current = onNewEvent;
  }, [onNewEvent]);

  const dismissPopup = (id: number) => {
    setPopups(prev => prev.filter(p => p.id !== id));
  };

  const pushIncoming = (item: OrderNotificationItem) => {
    if (!item || !item.id || seenIdsRef.current.has(item.id)) return;
    seenIdsRef.current.add(item.id);
    if (item.id > latestIdRef.current) latestIdRef.current = item.id;
    setHistory(prev => [item, ...prev].slice(0, 60));
    setUnread(u => u + 1);
    setPopups(prev => [item, ...prev].slice(0, 4));
    setTimeout(() => {
      setPopups(prev => prev.filter(p => p.id !== item.id));
    }, 10000);
    if (soundEnabledRef.current) playChime();
    onNewEventRef.current?.();
  };

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    seenIdsRef.current = new Set();
    latestIdRef.current = 0;
    setPopups([]);
    setUnread(0);
    setConnected(false);

    // 1. 拉取近期历史通知作为基线（即使关闭实时弹窗也可在通知抽屉查看历史记录）
    (async () => {
      const j = await api<{ items: OrderNotificationItem[]; latestId: number }>('/orders/notifications?limit=30');
      if (!alive || j.code !== 0) return;
      const items = j.data?.items || [];
      items.forEach(it => seenIdsRef.current.add(it.id));
      latestIdRef.current = j.data?.latestId || (items[0]?.id ?? 0);
      setHistory(items);
    })();

    // 用户关闭实时弹窗通知时，不建立 SSE 长连接也不轮询打扰
    if (!notifyEnabled) {
      return () => {
        alive = false;
      };
    }

    // 2. 建立 SSE 实时通知长连接
    const token = getToken();
    const qs = new URLSearchParams();
    if (token) qs.set('token', token);
    if (tid) qs.set('tenantId', tid);
    const es = new EventSource(`/api/v1/orders/notifications/stream?${qs.toString()}`);

    es.addEventListener('ready', () => {
      if (alive) setConnected(true);
    });
    es.addEventListener('order_notification', (ev: MessageEvent) => {
      if (!alive) return;
      try {
        const item = JSON.parse(ev.data) as OrderNotificationItem;
        pushIncoming(item);
      } catch {}
    });
    es.onerror = () => {
      if (alive) setConnected(false);
    };

    // 3. 轻量增量轮询兜底（断线或重连期间确保零遗漏）
    const timer = window.setInterval(async () => {
      if (!alive) return;
      const after = latestIdRef.current;
      const j = await api<{ items: OrderNotificationItem[]; latestId: number }>(
        `/orders/notifications?afterId=${after}&limit=20`
      );
      if (!alive || j.code !== 0) return;
      const fresh = [...(j.data?.items || [])].reverse();
      fresh.forEach(pushIncoming);
    }, 6000);

    return () => {
      alive = false;
      es.close();
      window.clearInterval(timer);
    };
  }, [enabled, tid, notifyEnabled]);

  if (!enabled) return null;

  return (
    <>
      {/* 顶栏履约通知铃铛与历史抽屉 */}
      <div className="relative">
        <button
          type="button"
          onClick={() => {
            setOpen(o => !o);
            if (!open) setUnread(0);
          }}
          title={
            !notifyEnabled
              ? '订单履约实时弹窗通知（已关闭，点击可重新开启）'
              : connected
                ? '订单履约实时通知（已连接）'
                : '订单履约通知（轮询同步中）'
          }
          className={`relative p-1.5 rounded-lg border transition ${
            notifyEnabled
              ? 'border-slate-200/90 bg-white text-slate-600 hover:bg-slate-50 hover:text-sky-700'
              : 'border-slate-200/80 bg-slate-100 text-slate-400 hover:text-slate-600'
          }`}
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0"
            />
          </svg>
          <span
            className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-white ${
              !notifyEnabled ? 'bg-slate-400' : connected ? 'bg-emerald-500' : 'bg-amber-400'
            }`}
          />
          {notifyEnabled && unread > 0 && (
            <span className="absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center shadow">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </button>

        {open && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
            <div className="absolute right-0 mt-2 w-96 max-w-[92vw] bg-white rounded-xl border border-slate-200 shadow-2xl z-50 overflow-hidden">
              <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-900">订单履约实时通知</span>
                  <span
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium ${
                      !notifyEnabled
                        ? 'bg-slate-200 text-slate-600'
                        : connected
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-amber-50 text-amber-700'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        !notifyEnabled ? 'bg-slate-400' : connected ? 'bg-emerald-500' : 'bg-amber-500'
                      }`}
                    />
                    {!notifyEnabled ? '已关闭' : connected ? '实时推送' : '同步中'}
                  </span>
                </div>
                <div className="flex items-center gap-2.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => onToggleNotify(!notifyEnabled)}
                    className="flex items-center gap-1.5 text-slate-700 font-medium"
                  >
                    <span>实时弹窗</span>
                    <span
                      className={`w-8 h-4 rounded-full p-0.5 transition flex items-center ${
                        notifyEnabled ? 'bg-sky-600 justify-end' : 'bg-slate-300 justify-start'
                      }`}
                    >
                      <span className="w-3 h-3 rounded-full bg-white shadow" />
                    </span>
                  </button>
                  {notifyEnabled && (
                    <label className="flex items-center gap-1 text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={soundEnabled}
                        onChange={e => onToggleSound(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      提示音
                    </label>
                  )}
                </div>
              </div>

              {!notifyEnabled && (
                <div className="px-3.5 py-2 bg-amber-50/80 border-b border-amber-100 flex items-center justify-between gap-2 text-[11px] text-amber-800">
                  <span>实时弹窗通知已关闭，新订单与状态流转将不再弹窗提醒</span>
                  <button
                    type="button"
                    onClick={() => onToggleNotify(true)}
                    className="px-2 py-0.5 rounded bg-sky-600 text-white font-medium hover:bg-sky-700 shrink-0"
                  >
                    开启
                  </button>
                </div>
              )}

              <div className="max-h-96 overflow-y-auto divide-y divide-slate-100">
                {history.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-400">暂无订单履约通知，新订单及状态变更将实时推送</div>
                ) : (
                  history.map(item => {
                    const st = EVENT_STYLE[item.eventType] || EVENT_STYLE.order_created;
                    return (
                      <div
                        key={item.id}
                        onClick={() => {
                          setOpen(false);
                          onOpenOrder(item.orderId);
                        }}
                        className="px-3.5 py-2.5 hover:bg-sky-50/50 cursor-pointer transition space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold shrink-0 ${st.badge}`}>
                              {st.tag}
                            </span>
                            <span className="text-xs font-semibold text-slate-900 truncate">{item.title}</span>
                          </div>
                          <span className="text-[10px] text-slate-400 tabular-nums shrink-0">{item.createdAt.slice(5)}</span>
                        </div>
                        <p className="text-[11px] text-slate-600 leading-relaxed">{item.message}</p>
                        <div className="flex items-center justify-between text-[10px] text-slate-400">
                          <span className="font-mono text-slate-500">{item.orderId}</span>
                          <span>
                            {item.patientName || '-'} {item.bedNo ? `· ${item.bedNo}` : ''} · {money(item.totalAmount)}
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {/* 全局右下角实时弹窗通知栈 */}
      {notifyEnabled && popups.length > 0 && (
        <div className="fixed bottom-5 right-5 z-50 w-96 max-w-[92vw] space-y-2.5 pointer-events-none">
          {popups.map(item => {
            const st = EVENT_STYLE[item.eventType] || EVENT_STYLE.order_created;
            return (
              <div
                key={item.id}
                className={`pointer-events-auto bg-white rounded-xl border border-slate-200 border-l-4 ${st.border} shadow-xl p-3.5 animate-fade-in`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${st.dot}`} />
                    <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold shrink-0 ${st.badge}`}>
                      {st.tag}
                    </span>
                    <h4 className="text-xs font-bold text-slate-900 truncate">{item.title}</h4>
                  </div>
                  <button
                    type="button"
                    onClick={() => dismissPopup(item.id)}
                    className="text-slate-400 hover:text-slate-600 text-sm leading-none px-1"
                    aria-label="关闭通知"
                  >
                    ×
                  </button>
                </div>

                <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">{item.message}</p>

                <div className="mt-2 pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px]">
                  <div className="text-slate-500 truncate">
                    <span className="font-mono font-semibold text-slate-700">{item.orderId}</span>
                    {item.totalAmount > 0 && <span className="ml-1.5 text-sky-700 font-semibold">{money(item.totalAmount)}</span>}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onToggleNotify(false)}
                      className="text-[11px] text-slate-400 hover:text-slate-600 transition"
                      title="关闭订单履约实时弹窗通知"
                    >
                      不再弹窗
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        dismissPopup(item.id);
                        onOpenOrder(item.orderId);
                      }}
                      className="px-2.5 py-1 rounded-md bg-sky-600 text-white font-medium hover:bg-sky-700 transition"
                    >
                      查看订单
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
