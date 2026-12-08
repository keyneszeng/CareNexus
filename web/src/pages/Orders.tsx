import { useEffect, useState } from 'react';
import { api, money } from '../api';
import { Order, PrintData, Rider, TenantConfig, deliveryModeText } from '../types';
import { ORDER_STEPS, stepMeta } from '../theme';
import { BTN, Empty, INPUT, Modal, Tag, toast } from '../ui';
import { printInHiddenFrame } from '../print';

export default function Orders({
  user,
  config,
  tick,
  refresh
}: {
  user: { role: string };
  config: TenantConfig | null;
  tick: number;
  refresh: () => void;
}) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [riders, setRiders] = useState<Rider[]>([]);
  const [status, setStatus] = useState('all');
  const [q, setQ] = useState('');
  const [printData, setPrintData] = useState<PrintData | null>(null);
  const [printOrderId, setPrintOrderId] = useState('');
  const [picked, setPicked] = useState<Record<string, string>>({});

  const isManager = ['platform_admin', 'hospital_admin', 'ops_admin'].includes(user.role);

  useEffect(() => {
    (async () => {
      const j = await api<Order[]>('/orders');
      if (j.code === 0) setOrders(j.data);
      if (isManager) {
        const r = await api<Rider[]>('/riders');
        if (r.code === 0) setRiders(r.data);
      }
    })();
  }, [tick, isManager]);

  const advance = async (id: string, nextStatus: string) => {
    const j = await api(`/orders/${id}/advance`, { method: 'POST', body: { nextStatus } });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`订单 ${id} 已进入「${stepMeta(nextStatus).label}」`, 'success');
    refresh();
  };

  const assign = async (id: string) => {
    const riderId = picked[id] || '';
    if (!riderId) {
      toast('请先选择配送员', 'warning');
      return;
    }
    const j = await api<{ riderName: string }>(`/orders/${id}/assign`, { method: 'POST', body: { riderId } });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`已指派 ${j.data.riderName} 负责订单 ${id}`, 'success');
    refresh();
  };

  const autoAssign = async (id: string) => {
    const j = await api<{ riderName: string; activeLoad: number; maxLoad: number }>(`/orders/${id}/auto-assign`, { method: 'POST' });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`已按负载智能派单给 ${j.data.riderName}（当前在途 ${j.data.activeLoad}/${j.data.maxLoad}）`, 'success');
    refresh();
  };

  const openPrint = async (id: string) => {
    const j = await api<PrintData>(`/orders/${id}/print`);
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    setPrintData(j.data);
    setPrintOrderId(id);
  };

  const confirmPrint = async () => {
    if (!printData) return;
    const copies = config?.printCopies || 1;
    // 先真正打印配货单，打印对话框关闭后再推进到待配货
    printInHiddenFrame(printData, copies, async () => {
      const j = await api(`/orders/${printOrderId}/print-and-advance`, { method: 'POST', body: {} });
      if (j.code !== 0) {
        toast(j.message, 'error');
        return;
      }
      toast(`订单 ${printOrderId} 已打印并进入配货`, 'success');
      setPrintData(null);
      refresh();
    });
  };

  const kw = q.trim().toLowerCase();
  const filtered = orders.filter(o => {
    const okStatus = status === 'all' || o.status === status;
    const okQ =
      !kw ||
      o.id.toLowerCase().includes(kw) ||
      o.patientName.toLowerCase().includes(kw) ||
      o.bedNo.toLowerCase().includes(kw) ||
      (o.contactPhone || '').includes(kw);
    return okStatus && okQ;
  });

  const countOf = (key: string) => (key === 'all' ? orders.length : orders.filter(o => o.status === key).length);

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">{isManager ? '订单七步履约调度中心' : '我的配送任务'}</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {isManager
              ? '严格顺序流转：打印配货单 → 配货完成 → 指派配送员 → 取货配送 → 送达 → 完成'
              : '仅显示指派给你的订单，可推进取货、送达与完成'}
          </p>
        </div>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="搜索订单号、床号、姓名或手机号…" className={`${INPUT} w-64`} />
      </div>

      <div className="flex flex-wrap gap-1.5">
        {[
          { key: 'all', label: `全部 (${countOf('all')})` },
          ...ORDER_STEPS.map(s => ({ key: s.key, label: `${s.label} (${countOf(s.key)})` }))
        ].map(t => (
          <button
            key={t.key}
            onClick={() => setStatus(t.key)}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition ${
              status === t.key ? 'bg-sky-600 text-white border-sky-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="space-y-3">
        {filtered.map(o => {
          const meta = stepMeta(o.status);
          const tenantRiders = riders.filter(r => r.departmentIds.includes(o.departmentId));
          const otherRiders = riders.filter(r => !r.departmentIds.includes(o.departmentId));
          return (
            <div key={o.id} className="p-4 rounded-xl border border-slate-200 bg-white space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono font-bold text-slate-900">{o.id}</span>
                  <Tag cls={meta.badge}>{meta.label}</Tag>
                  <span className="text-slate-400">{o.createdAt}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {o.status === 'pending_print' && isManager && (
                    <button onClick={() => openPrint(o.id)} className={BTN.amber}>
                      ① 打印配货单
                    </button>
                  )}
                  {o.status === 'printed' && isManager && (
                    <>
                      <button onClick={() => openPrint(o.id)} className={BTN.ghost}>
                        查看小票
                      </button>
                      <button onClick={() => advance(o.id, 'prepared')} className={BTN.primary}>
                        ② 确认配货完成
                      </button>
                    </>
                  )}
                  {o.status === 'prepared' && isManager && (
                    <>
                      <select
                        value={picked[o.id] || ''}
                        onChange={e => setPicked(p => ({ ...p, [o.id]: e.target.value }))}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
                      >
                        <option value="">-- 选择本院配送员 --</option>
                        {tenantRiders.map(r => (
                          <option key={r.id} value={r.id}>
                            {r.name}（{r.phone}）[匹配负责病区]
                          </option>
                        ))}
                        {otherRiders.map(r => (
                          <option key={r.id} value={r.id}>
                            {r.name}（{r.phone}）[跨区]
                          </option>
                        ))}
                      </select>
                      <button onClick={() => assign(o.id)} className={BTN.indigo}>
                        ③ 指派配送员
                      </button>
                      <button onClick={() => autoAssign(o.id)} className={BTN.primary} title="按在线状态与最低在途负载自动派单（PRD FR-DLV-002）">
                        智能按负载派单
                      </button>
                    </>
                  )}
                  {o.status === 'assigned' && (
                    <button onClick={() => advance(o.id, 'delivering')} className={BTN.purple}>
                      ④ 配送员取货并配送
                    </button>
                  )}
                  {o.status === 'delivering' && (
                    <button onClick={() => advance(o.id, 'delivered')} className={BTN.success}>
                      ⑤ 确认送达病区/床旁
                    </button>
                  )}
                  {o.status === 'delivered' && (
                    <button onClick={() => advance(o.id, 'completed')} className={BTN.success}>
                      ⑥ 确认订单完成
                    </button>
                  )}
                  {o.status === 'pending_payment' && <span className="text-xs text-amber-600 font-medium">等待用户支付</span>}
                  {o.status === 'cancelled' && <span className="text-xs text-slate-400">订单已取消</span>}
                  {o.status === 'completed' && isManager && (
                    <button onClick={() => openPrint(o.id)} className={BTN.ghost}>
                      查看配货单存根
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs bg-slate-50/80 p-3 rounded-lg border border-slate-100">
                <div>
                  <span className="text-slate-400">送达病区床号：</span>
                  <span className="font-semibold text-slate-800">
                    {o.location} · {o.bedNo}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400">收货人及联系方式：</span>
                  <span className="font-semibold text-slate-800">
                    {o.patientName} · <span className="font-mono text-sky-700">{o.contactPhone}</span>
                  </span>
                </div>
                <div className="md:col-span-2 text-slate-600">
                  <span className="text-slate-400">商品清单：</span>
                  {o.items.map(it => `${it.name} × ${it.qty}`).join('；')}
                  <span className="ml-2 text-slate-400">
                    （商品 {money(o.goodsAmount)} + 配送费 {money(o.deliveryFee)} =
                    <strong className="text-slate-900"> 实付 {money(o.totalAmount)}</strong>）
                  </span>
                </div>
                <div className="md:col-span-2 text-slate-500">
                  履约方式：{deliveryModeText(o.deliveryMode)}
                  {o.riderName && (
                    <span className="ml-3">
                      配送员：<span className="text-slate-700 font-medium">{o.riderName}</span>
                    </span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        {filtered.length === 0 && <Empty text="当前筛选条件下暂无订单记录" />}
      </div>

      {printData && (
        <Modal
          title={`配货单打印 · ${printData.orderNo}`}
          onClose={() => setPrintData(null)}
          footer={
            orders.find(o => o.id === printOrderId)?.status === 'pending_print' && isManager ? (
              <>
                <button onClick={() => setPrintData(null)} className={BTN.ghost}>
                  取消
                </button>
                <button onClick={confirmPrint} className={BTN.amber}>
                  确认打印并进入配货
                </button>
              </>
            ) : (
              <button onClick={() => setPrintData(null)} className={BTN.ghost}>
                关闭
              </button>
            )
          }
        >
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-600 space-y-0.5">
            <div>{printData.brand} · 院内配货单</div>
            <div>订单号：{printData.orderNo}</div>
            <div>打印时间：{printData.printTime}</div>
          </div>
          <div className="space-y-1">
            <div>
              <span className="text-slate-400">送达病区床号：</span>
              <span className="font-semibold">
                {printData.location} · {printData.bedNo}
              </span>
            </div>
            <div>
              <span className="text-slate-400">收货人：</span>
              <span className="font-semibold">
                {printData.patientName} · {printData.contactPhone}
              </span>
            </div>
            <div>
              <span className="text-slate-400">履约方式：</span>
              <span>{deliveryModeText(printData.deliveryMode)}</span>
            </div>
          </div>
          <table className="w-full text-left text-xs border border-slate-200 rounded-lg overflow-hidden">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="py-1.5 px-2">商品</th>
                <th className="py-1.5 px-2 text-center">数量</th>
                <th className="py-1.5 px-2 text-right">小计</th>
              </tr>
            </thead>
            <tbody>
              {printData.items.map((it, i) => (
                <tr key={i}>
                  <td className="py-1.5 px-2 border-b border-slate-100">{it.name}</td>
                  <td className="py-1.5 px-2 border-b border-slate-100 text-center tabular-nums">{it.qty}</td>
                  <td className="py-1.5 px-2 border-b border-slate-100 text-right tabular-nums">{money(it.price * it.qty)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="text-right text-xs">
            商品 {money(printData.goodsAmount)} + 配送费 {money(printData.deliveryFee)} =
            <span className="font-bold text-slate-900"> 实付 {money(printData.totalAmount)}</span>
          </div>
        </Modal>
      )}
    </div>
  );
}
