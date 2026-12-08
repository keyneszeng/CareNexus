import { useEffect, useState } from 'react';
import { api, money } from '../api';
import { BillingRecord, Plan, Subscription } from '../types';
import { BTN, CARD, Empty, Tag, toast } from '../ui';

/** 租户自助开通、套餐订阅、账单与到期提醒（P2-4） */
export default function Billing({ user, tick, refresh }: { user: { role: string }; config: unknown; tick: number; refresh: () => void }) {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [sub, setSub] = useState<Subscription | null>(null);
  const [bills, setBills] = useState<BillingRecord[]>([]);
  const load = () => {
    api<Plan[]>('/plans').then(j => j.code === 0 && setPlans(j.data));
    api<Subscription>('/subscription').then(j => j.code === 0 && setSub(j.data));
    api<BillingRecord[]>('/billing-records').then(j => j.code === 0 && setBills(j.data));
  };
  useEffect(load, [tick]);

  const subscribe = async (planId: string) => {
    const j = await api<{ expireAt: string }>('/subscription/subscribe', { method: 'POST', body: { planId } });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`已订阅至 ${j.data.expireAt}`, 'success');
    refresh();
    load();
  };

  return (
    <div className="space-y-5 animate-fade-in">
      <div>
        <h2 className="text-base font-bold text-slate-900">租户套餐与计费</h2>
        <p className="text-xs text-slate-500 mt-0.5">自助开通、套餐订阅、账单记录与到期提醒</p>
      </div>

      {sub?.expiring && (
        <div className="p-3 rounded-xl border border-amber-300 bg-amber-50 text-xs text-amber-800">
          <strong>到期提醒：</strong>当前套餐「{sub.planName}」将于 {sub.expireAt} 到期，剩余 {sub.daysLeft} 天。请及时续费或升级套餐。
        </div>
      )}

      <div className={CARD}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-800">当前订阅</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {sub ? `${sub.planName} · 到期 ${sub.expireAt} · 剩余 ${sub.daysLeft} 天` : '尚未订阅套餐'}
            </p>
          </div>
          {sub && (
            <Tag
              cls={sub.daysLeft <= 30 ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}
            >
              {sub.daysLeft <= 30 ? '即将到期' : '服务正常'}
            </Tag>
          )}
        </div>
        {sub && (
          <div className="flex flex-wrap gap-1.5 mt-3">
            {(sub.features || []).map(f => (
              <span key={f} className="px-2 py-1 rounded-md bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
                {f}
              </span>
            ))}
          </div>
        )}
      </div>

      <div>
        <h3 className="text-sm font-bold text-slate-800 mb-3">可选套餐</h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {plans.map(p => (
            <div key={p.id} className={CARD + ' space-y-3 flex flex-col'}>
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-slate-900">{p.name}</span>
                {sub?.planId === p.id && <Tag cls="bg-sky-50 text-sky-700 border-sky-200">当前套餐</Tag>}
              </div>
              <div className="text-2xl font-bold text-sky-700 tabular-nums">
                {money(p.priceMonthly)}
                <span className="text-xs font-normal text-slate-400"> / 月</span>
              </div>
              <div className="text-[11px] text-slate-500">
                支持 {p.maxDepartments} 个病区 · {p.maxProducts} 个商品
              </div>
              <div className="flex-1 space-y-1">
                {(p.features || []).map(f => (
                  <div key={f} className="text-[11px] text-slate-600">
                    ✓ {f}
                  </div>
                ))}
              </div>
              <button
                onClick={() => subscribe(p.id)}
                className={sub?.planId === p.id ? BTN.ghost : BTN.primary}
                disabled={user.role === 'ops_admin'}
              >
                {sub?.planId === p.id ? '续订一年' : '订阅此套餐'}
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className={CARD + ' overflow-x-auto'}>
        <h3 className="text-sm font-bold text-slate-800 mb-3">账单记录</h3>
        <table className="w-full text-xs min-w-[640px]">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              {['账期', '金额', '状态', '支付时间'].map(h => (
                <th key={h} className="text-left px-3 py-2 border-b border-slate-200">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {bills.map(b => (
              <tr key={b.id}>
                <td className="px-3 py-2 border-b border-slate-100 font-mono">{b.period}</td>
                <td className="px-3 py-2 border-b border-slate-100 font-bold tabular-nums">{money(b.amount)}</td>
                <td className="px-3 py-2 border-b border-slate-100">
                  <Tag cls="bg-emerald-50 text-emerald-700 border-emerald-200">已支付</Tag>
                </td>
                <td className="px-3 py-2 border-b border-slate-100">{b.paidAt}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {bills.length === 0 && <Empty text="暂无账单记录" />}
      </div>
    </div>
  );
}
