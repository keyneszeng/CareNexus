import { useEffect, useState } from 'react';
import { api, money } from '../api';
import { Merchant, SettlementBill } from '../types';
import { BTN, CARD, Empty, INPUT, LABEL, Modal, Tag, toast } from '../ui';

const BILL_STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: '待确认', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  confirmed: { label: '已确认 · 待打款', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  paid: { label: '已打款', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
};

/** 多商户与结算：自营 / 入驻店铺、店铺等级、分成账期、月结账单（评审文档 P1-1） */
export default function Merchants({ user, tick, refresh }: { user: { role: string }; config: unknown; tick: number; refresh: () => void }) {
  const [list, setList] = useState<Merchant[]>([]);
  const [bills, setBills] = useState<SettlementBill[]>([]);
  const [period, setPeriod] = useState(new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 7));
  const [form, setForm] = useState(false);
  const [name, setName] = useState('');
  const [type, setType] = useState('partner');
  const [rate, setRate] = useState('10');

  const load = () => {
    api<Merchant[]>('/merchants').then(j => j.code === 0 && setList(j.data));
    api<SettlementBill[]>('/settlements').then(j => j.code === 0 && setBills(j.data));
  };
  useEffect(load, [tick]);

  const act = async (path: string, method: string, body: unknown = {}, msg = '操作成功') => {
    const j = await api(path, { method, body });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(msg, 'success');
    refresh();
    load();
  };
  const create = async () => {
    if (!name.trim()) {
      toast('请填写店铺名称', 'error');
      return;
    }
    const j = await api('/merchants', {
      method: 'POST',
      body: { name: name.trim(), type, commissionRate: Number(rate), level: 'standard' }
    });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast('店铺已创建', 'success');
    setForm(false);
    setName('');
    refresh();
    load();
  };

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">多商户店铺与结算中心</h2>
          <p className="text-xs text-slate-500 mt-0.5">自营 / 入驻店铺、店铺等级与分成比例、结算账期与月结账单</p>
        </div>
        <button onClick={() => setForm(true)} className={BTN.primary} disabled={user.role === 'ops_admin'}>
          + 新增入驻店铺
        </button>
      </div>

      <div className={CARD + ' overflow-x-auto'}>
        <table className="w-full text-xs min-w-[880px]">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              {['店铺名称', '类型', '等级', '分成比例', '商品数', '订单数', '结算周期', '状态'].map(h => (
                <th key={h} className="text-left px-3 py-2 border-b border-slate-200">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map(m => (
              <tr key={m.id} className="hover:bg-slate-50">
                <td className="px-3 py-2 border-b border-slate-100 font-semibold">{m.name}</td>
                <td className="px-3 py-2 border-b border-slate-100">{m.type === 'self' ? '自营' : '入驻'}</td>
                <td className="px-3 py-2 border-b border-slate-100">{m.level}</td>
                <td className="px-3 py-2 border-b border-slate-100 tabular-nums">{m.commissionRate}%</td>
                <td className="px-3 py-2 border-b border-slate-100 tabular-nums">{m.productCount}</td>
                <td className="px-3 py-2 border-b border-slate-100 tabular-nums">{m.orderCount}</td>
                <td className="px-3 py-2 border-b border-slate-100">{m.settlementCycle === 'monthly' ? '月结' : '周结'}</td>
                <td className="px-3 py-2 border-b border-slate-100">
                  <Tag
                    cls={
                      m.status === 'active'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                    }
                  >
                    {m.status === 'active' ? '营业中' : '已停用'}
                  </Tag>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.length === 0 && <Empty text="暂无店铺" />}
      </div>

      <div className={CARD}>
        <div className="flex flex-wrap items-end justify-between gap-3 mb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-800">结算账单</h3>
            <p className="text-xs text-slate-500 mt-0.5">结算金额 = 商品实付 − 退款 − 平台分成；自营店分成比例为 0</p>
          </div>
          <div className="flex items-end gap-2">
            <div>
              <label className={LABEL}>账期</label>
              <input type="month" value={period} onChange={e => setPeriod(e.target.value)} className={INPUT} />
            </div>
            <button
              onClick={() => act('/settlements/generate', 'POST', { period }, `${period} 结算单已生成`)}
              className={BTN.primary}
              disabled={user.role === 'ops_admin'}
            >
              生成月结账单
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs min-w-[940px]">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                {['账期', '店铺', '订单数', '销售额', '退款额', '平台分成', '结算金额', '状态', '操作'].map(h => (
                  <th key={h} className="text-left px-3 py-2 border-b border-slate-200">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bills.map(b => {
                const st = BILL_STATUS[b.status] || BILL_STATUS.pending;
                return (
                  <tr key={b.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2 border-b border-slate-100 font-mono">{b.period}</td>
                    <td className="px-3 py-2 border-b border-slate-100">{list.find(m => m.id === b.merchantId)?.name || b.merchantId}</td>
                    <td className="px-3 py-2 border-b border-slate-100 tabular-nums">{b.orderCnt}</td>
                    <td className="px-3 py-2 border-b border-slate-100 tabular-nums">{money(b.gmv)}</td>
                    <td className="px-3 py-2 border-b border-slate-100 tabular-nums text-rose-600">{money(b.refundAmt)}</td>
                    <td className="px-3 py-2 border-b border-slate-100 tabular-nums">{money(b.commission)}</td>
                    <td className="px-3 py-2 border-b border-slate-100 font-bold tabular-nums">{money(b.settlementAmount)}</td>
                    <td className="px-3 py-2 border-b border-slate-100">
                      <Tag cls={st.cls}>{st.label}</Tag>
                    </td>
                    <td className="px-3 py-2 border-b border-slate-100">
                      {b.status === 'pending' && (
                        <button onClick={() => act(`/settlements/${b.id}/confirm`, 'PATCH', {}, '结算单已确认')} className={BTN.primary}>
                          确认
                        </button>
                      )}
                      {b.status === 'confirmed' && (
                        <button onClick={() => act(`/settlements/${b.id}/pay`, 'PATCH', {}, '已标记打款')} className={BTN.success}>
                          标记打款
                        </button>
                      )}
                      {b.status === 'paid' && <span className="text-slate-400">已归档</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {bills.length === 0 && <Empty text="暂无结算单，请先生成月结账单" />}
        </div>
      </div>

      {form && (
        <Modal
          title="新增入驻店铺"
          onClose={() => setForm(false)}
          footer={
            <>
              <button onClick={() => setForm(false)} className={BTN.ghost}>
                取消
              </button>
              <button onClick={create} className={BTN.primary}>
                创建店铺
              </button>
            </>
          }
        >
          <div>
            <label className={LABEL}>店铺名称</label>
            <input value={name} onChange={e => setName(e.target.value)} className={INPUT} />
          </div>
          <div>
            <label className={LABEL}>店铺类型</label>
            <select value={type} onChange={e => setType(e.target.value)} className={INPUT}>
              <option value="partner">入驻店铺</option>
              <option value="self">自营店铺（每租户限一个）</option>
            </select>
          </div>
          <div>
            <label className={LABEL}>平台分成比例（%）</label>
            <input type="number" min="0" max="100" value={rate} onChange={e => setRate(e.target.value)} className={INPUT} />
          </div>
          <div className="text-[11px] text-slate-500">店铺等级、结算周期可在创建后由医院管理员调整；所有变更写入审计日志。</div>
        </Modal>
      )}
    </div>
  );
}
