import { useEffect, useState } from 'react';
import { api, money } from '../api';
import { Coupon } from '../types';
import { BTN, CARD, Empty, INPUT, LABEL, Modal, Tag, toast } from '../ui';

/** 简版营销：满减 + 优惠券，不做拼团 / 秒杀 / 抽奖（P2-2） */
export default function Coupons({ tick, refresh }: { user: { role: string }; config: unknown; tick: number; refresh: () => void }) {
  const [list, setList] = useState<Coupon[]>([]);
  const [form, setForm] = useState(false);
  const [f, setF] = useState({ name: '', type: 'full_reduce', threshold: '50', amount: '5', total: '100', validTo: '2027-12-31' });
  const load = () => api<Coupon[]>('/coupons').then(j => j.code === 0 && setList(j.data));
  useEffect(() => {
    load();
  }, [tick]);

  const create = async () => {
    if (!f.name.trim()) {
      toast('请填写优惠券名称', 'error');
      return;
    }
    const j = await api('/coupons', {
      method: 'POST',
      body: {
        name: f.name.trim(),
        type: f.type,
        threshold: Number(f.threshold),
        amount: Number(f.amount),
        total: Number(f.total),
        validFrom: '2026-01-01',
        validTo: f.validTo
      }
    });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast('优惠券已创建', 'success');
    setForm(false);
    refresh();
    load();
  };
  const toggle = async (c: Coupon) => {
    const j = await api(`/coupons/${c.id}`, { method: 'PATCH', body: { status: c.status === 'active' ? 'off' : 'active' } });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast('状态已更新', 'success');
    refresh();
    load();
  };

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">优惠券与满减营销</h2>
          <p className="text-xs text-slate-500 mt-0.5">本期只做简版满减与优惠券；拼团、秒杀、抽奖、积分商城均不做</p>
        </div>
        <button onClick={() => setForm(true)} className={BTN.primary}>
          + 新建优惠券
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {list.map(c => (
          <div key={c.id} className={CARD + ' space-y-2'}>
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-slate-900">{c.name}</span>
              <Tag
                cls={
                  c.status === 'active'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-slate-100 text-slate-600 border-slate-200'
                }
              >
                {c.status === 'active' ? '进行中' : '已停用'}
              </Tag>
            </div>
            <div className="text-xl font-bold text-sky-700 tabular-nums">
              {c.type === 'full_reduce' ? money(c.amount) : (c.amount * 10).toFixed(1) + ' 折'}
            </div>
            <div className="text-[11px] text-slate-500">
              满 {money(c.threshold)} 可用 · 有效期 {c.validFrom || '-'} 至 {c.validTo || '-'}
            </div>
            <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 rounded-lg p-2 text-[11px]">
              <div>
                <div className="text-slate-400">发放</div>
                <div className="font-bold text-slate-800 tabular-nums">{c.claimed}</div>
              </div>
              <div>
                <div className="text-slate-400">已用</div>
                <div className="font-bold text-slate-800 tabular-nums">{c.used}</div>
              </div>
              <div>
                <div className="text-slate-400">总量</div>
                <div className="font-bold text-slate-800 tabular-nums">{c.total}</div>
              </div>
            </div>
            <button onClick={() => toggle(c)} className={BTN.ghost}>
              {c.status === 'active' ? '停用' : '重新启用'}
            </button>
          </div>
        ))}
      </div>
      {list.length === 0 && <Empty text="暂无优惠券" />}

      {form && (
        <Modal
          title="新建优惠券"
          onClose={() => setForm(false)}
          footer={
            <>
              <button onClick={() => setForm(false)} className={BTN.ghost}>
                取消
              </button>
              <button onClick={create} className={BTN.primary}>
                创建优惠券
              </button>
            </>
          }
        >
          <div>
            <label className={LABEL}>优惠券名称</label>
            <input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} className={INPUT} placeholder="如 满 80 减 10" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={LABEL}>类型</label>
              <select value={f.type} onChange={e => setF({ ...f, type: e.target.value })} className={INPUT}>
                <option value="full_reduce">满减（固定金额）</option>
                <option value="discount">折扣（按比例）</option>
              </select>
            </div>
            <div>
              <label className={LABEL}>使用门槛（元）</label>
              <input
                type="number"
                min="0"
                value={f.threshold}
                onChange={e => setF({ ...f, threshold: e.target.value })}
                className={INPUT}
              />
            </div>
            <div>
              <label className={LABEL}>优惠金额（元）/ 折扣率</label>
              <input
                type="number"
                min="0"
                step="0.1"
                value={f.amount}
                onChange={e => setF({ ...f, amount: e.target.value })}
                className={INPUT}
              />
            </div>
            <div>
              <label className={LABEL}>发放总量</label>
              <input type="number" min="1" value={f.total} onChange={e => setF({ ...f, total: e.target.value })} className={INPUT} />
            </div>
          </div>
          <div>
            <label className={LABEL}>有效期至</label>
            <input type="date" value={f.validTo} onChange={e => setF({ ...f, validTo: e.target.value })} className={INPUT} />
          </div>
        </Modal>
      )}
    </div>
  );
}
