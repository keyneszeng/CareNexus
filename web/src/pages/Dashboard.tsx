import { useEffect, useState } from 'react';
import { api, money } from '../api';
import { Dashboard as Dash, LedgerProduct, Order, OrderDist, Product, RevenueDetail, StockLog, TenantSummary } from '../types';
import { stepMeta } from '../theme';
import { BTN, CARD, Empty, INPUT, LABEL, Modal, Tag, toast } from '../ui';

type Sub = 'revenue' | 'orders_dist' | 'inventory_ledger';

export default function Dashboard({ user, tick, refresh }: { user: { role: string }; config: unknown; tick: number; refresh: () => void }) {
  const [dash, setDash] = useState<Dash | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [tenants, setTenants] = useState<TenantSummary[]>([]);
  const [sub, setSub] = useState<Sub | null>(null);
  const [revenue, setRevenue] = useState<RevenueDetail | null>(null);
  const [dist, setDist] = useState<OrderDist[]>([]);
  const [ledger, setLedger] = useState<{ products: LedgerProduct[]; logs: StockLog[] } | null>(null);
  const [q, setQ] = useState('');
  const [restock, setRestock] = useState<Product | null>(null);
  const [restockQty, setRestockQty] = useState('20');
  const [restockNote, setRestockNote] = useState('');

  useEffect(() => {
    (async () => {
      const [d, o, p] = await Promise.all([api<Dash>('/dashboard'), api<Order[]>('/orders'), api<Product[]>('/products')]);
      if (d.code === 0) setDash(d.data);
      if (o.code === 0) setOrders(o.data);
      if (p.code === 0) setProducts(p.data);
      if (user.role === 'platform_admin') {
        const t = await api<TenantSummary[]>('/tenants');
        if (t.code === 0) setTenants(t.data);
      }
    })();
  }, [tick, user.role]);

  useEffect(() => {
    if (!sub) return;
    (async () => {
      if (sub === 'revenue') {
        const j = await api<RevenueDetail>('/dashboard/revenue');
        if (j.code === 0) setRevenue(j.data);
      }
      if (sub === 'orders_dist') {
        const j = await api<OrderDist[]>('/dashboard/orders-dist');
        if (j.code === 0) setDist(j.data);
      }
      if (sub === 'inventory_ledger') {
        const j = await api<{ products: LedgerProduct[]; logs: StockLog[] }>('/dashboard/inventory-ledger');
        if (j.code === 0) setLedger(j.data);
      }
    })();
  }, [sub, tick]);

  const doRestock = async () => {
    if (!restock) return;
    const qty = parseInt(restockQty, 10);
    if (!Number.isInteger(qty) || qty <= 0) {
      toast('补货数量必须为正整数', 'error');
      return;
    }
    const j = await api<{ stock: number }>(`/products/${restock.id}/restock`, { method: 'POST', body: { qty, note: restockNote } });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`【${restock.name}】补货 +${qty} 件，当前余量 ${j.data.stock} 件`, 'success');
    setRestock(null);
    setRestockQty('20');
    setRestockNote('');
    refresh();
  };

  if (!dash) return <div className="text-xs text-slate-400 py-10 text-center">加载看板…</div>;

  const lowStock = products.filter(p => p.stock <= 20);

  if (sub) {
    const title =
      sub === 'revenue'
        ? '年 / 月 / 日营业额统计明细'
        : sub === 'orders_dist'
          ? '各院区 / 病区订单分布明细'
          : '产品原始库存 / 新增记录 / 余量 / 总销量台账';
    const kw = q.trim().toLowerCase();
    return (
      <div className="space-y-4 animate-fade-in">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <button
              onClick={() => {
                setSub(null);
                setQ('');
              }}
              className={BTN.ghost}
            >
              ‹ 返回看板总览
            </button>
            <h2 className="text-sm font-bold text-slate-900">{title}</h2>
          </div>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="输入关键词搜索明细…" className={`${INPUT} w-60`} />
        </div>

        {sub === 'revenue' && revenue && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="p-3.5 rounded-xl bg-white border border-slate-200">
                <div className="text-xs text-slate-500">今日营业额</div>
                <div className="text-xl font-bold text-slate-900 mt-1 tabular-nums">{money(revenue.today)}</div>
              </div>
              <div className="p-3.5 rounded-xl bg-white border border-slate-200">
                <div className="text-xs text-slate-500">本月营业额</div>
                <div className="text-xl font-bold text-sky-700 mt-1 tabular-nums">{money(revenue.month)}</div>
              </div>
              <div className="p-3.5 rounded-xl bg-white border border-slate-200">
                <div className="text-xs text-slate-500">年度累计营业额</div>
                <div className="text-xl font-bold text-emerald-700 mt-1 tabular-nums">{money(revenue.year)}</div>
              </div>
            </div>
            <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3">订单编号</th>
                    <th className="py-2.5 px-3">下单时间</th>
                    <th className="py-2.5 px-3">院区与病区</th>
                    <th className="py-2.5 px-3">商品金额</th>
                    <th className="py-2.5 px-3">配送费</th>
                    <th className="py-2.5 px-3">实付总额</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {revenue.list
                    .filter(
                      o => !kw || o.id.toLowerCase().includes(kw) || o.patientName.toLowerCase().includes(kw) || o.createdAt.includes(kw)
                    )
                    .map(o => (
                      <tr key={o.id}>
                        <td className="py-2.5 px-3 font-mono font-medium text-slate-800">{o.id}</td>
                        <td className="py-2.5 px-3 text-slate-500 tabular-nums">{o.createdAt}</td>
                        <td className="py-2.5 px-3 text-slate-700">{o.location}</td>
                        <td className="py-2.5 px-3 tabular-nums">{money(o.goodsAmount)}</td>
                        <td className="py-2.5 px-3 tabular-nums">{money(o.deliveryFee)}</td>
                        <td className="py-2.5 px-3 font-bold text-slate-900 tabular-nums">{money(o.totalAmount)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
              {revenue.list.length === 0 && (
                <div className="p-6">
                  <Empty text="暂无营业额流水" />
                </div>
              )}
            </div>
          </>
        )}

        {sub === 'orders_dist' && (
          <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-3">所属院区 / 病区科室</th>
                  <th className="py-2.5 px-3">总订单数</th>
                  <th className="py-2.5 px-3">履约配送中</th>
                  <th className="py-2.5 px-3">已完成</th>
                  <th className="py-2.5 px-3">科室累计金额</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dist
                  .filter(d => !kw || d.location.toLowerCase().includes(kw))
                  .map(d => (
                    <tr key={d.location}>
                      <td className="py-2.5 px-3 font-semibold text-slate-800">{d.location}</td>
                      <td className="py-2.5 px-3 font-bold text-sky-700 tabular-nums">{d.total} 单</td>
                      <td className="py-2.5 px-3 text-amber-700 tabular-nums">{d.active} 单</td>
                      <td className="py-2.5 px-3 text-emerald-700 tabular-nums">{d.completed} 单</td>
                      <td className="py-2.5 px-3 font-semibold text-slate-900 tabular-nums">{money(d.amount)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
            {dist.length === 0 && (
              <div className="p-6">
                <Empty text="暂无订单分布数据" />
              </div>
            )}
          </div>
        )}

        {sub === 'inventory_ledger' && ledger && (
          <>
            <div className="border border-slate-200 rounded-xl overflow-hidden bg-white mb-4">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3">SKU</th>
                    <th className="py-2.5 px-3">商品名称</th>
                    <th className="py-2.5 px-3">初始库存</th>
                    <th className="py-2.5 px-3">累计补货</th>
                    <th className="py-2.5 px-3">总销量</th>
                    <th className="py-2.5 px-3">当前余量</th>
                    <th className="py-2.5 px-3 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ledger.products
                    .filter(p => !kw || p.name.toLowerCase().includes(kw) || p.sku.toLowerCase().includes(kw))
                    .map(p => (
                      <tr key={p.id}>
                        <td className="py-2.5 px-3 font-mono text-slate-600">{p.sku}</td>
                        <td className="py-2.5 px-3 font-semibold text-slate-800">{p.name}</td>
                        <td className="py-2.5 px-3 tabular-nums">{p.initialStock} 件</td>
                        <td className="py-2.5 px-3 text-sky-700 font-medium tabular-nums">+{p.addedTotal} 件</td>
                        <td className="py-2.5 px-3 text-slate-700 tabular-nums">{p.soldCount} 件</td>
                        <td className={`py-2.5 px-3 font-bold tabular-nums ${p.stock <= 15 ? 'text-rose-600' : 'text-emerald-700'}`}>
                          {p.stock} 件
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <button
                            onClick={() => setRestock(products.find(x => x.id === p.id) || null)}
                            className="px-2.5 py-1 text-[11px] font-medium bg-sky-600 text-white rounded hover:bg-sky-700"
                          >
                            + 补货
                          </button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
              {ledger.products.length === 0 && (
                <div className="p-6">
                  <Empty text="暂无商品台账" />
                </div>
              )}
            </div>
            <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
              <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-700">
                最近新增入库 / 补货审计记录
              </div>
              <div className="divide-y divide-slate-100 text-xs">
                {ledger.logs.map(l => (
                  <div key={l.id} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-slate-800">{l.productName}</span>
                      <span className="ml-2 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-semibold tabular-nums">
                        +{l.delta} 件
                      </span>
                      <span className="ml-2 text-slate-500">（补货后余量：{l.afterStock} 件）</span>
                    </div>
                    <div className="text-slate-500 text-[11px]">
                      {l.operator} · {l.note} · {l.time}
                    </div>
                  </div>
                ))}
                {ledger.logs.length === 0 && <div className="p-6 text-center text-slate-400">暂无补货入库记录</div>}
              </div>
            </div>
          </>
        )}

        {restock && (
          <Modal
            title="自定义数量补货入库"
            onClose={() => setRestock(null)}
            footer={
              <>
                <button onClick={() => setRestock(null)} className={BTN.ghost}>
                  取消
                </button>
                <button onClick={doRestock} className={BTN.primary}>
                  确认入库
                </button>
              </>
            }
          >
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="font-semibold text-slate-800">{restock.name}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                SKU：{restock.sku} · 当前余量 {restock.stock} 件
              </div>
            </div>
            <div>
              <label className={LABEL}>本次补货数量（件）</label>
              <input
                type="number"
                min={1}
                step={1}
                value={restockQty}
                onChange={e => setRestockQty(e.target.value)}
                className={`${INPUT} tabular-nums`}
              />
            </div>
            <div>
              <label className={LABEL}>入库备注</label>
              <input
                value={restockNote}
                onChange={e => setRestockNote(e.target.value)}
                placeholder="如：病区常规备货入库"
                className={INPUT}
              />
            </div>
          </Modal>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5 animate-fade-in">
      <div>
        <h2 className="text-base font-bold text-slate-900">日常运营数据看板</h2>
        <p className="text-xs text-slate-500 mt-0.5">点击指标卡片可下钻查看明细台账</p>
      </div>

      {user.role === 'platform_admin' && tenants.length > 0 && (
        <div>
          <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2.5">各医院租户经营概览</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {tenants.map(t => (
              <div key={t.id} className={`${CARD} flex items-center justify-between`}>
                <div>
                  <div className="text-sm font-bold text-slate-800">{t.name}</div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    在售 SKU {t.productCount} 款 · 累计订单 {t.orderCount} 单 · 白名单 {t.staffCount} 人
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[11px] text-slate-400">{t.code}</div>
                  <div className="text-xs text-sky-600 mt-0.5">配送费 {money(t.baseFee)}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div
          onClick={() => setSub('revenue')}
          className="cursor-pointer p-4 rounded-xl border border-slate-200 hover:border-sky-300 bg-white transition group"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>净营业额（已扣原路退款）</span>
            <span className="text-sky-600">明细 ›</span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-2 tabular-nums">{money(dash.netRevenue)}</div>
          <div className="text-[11px] text-slate-400 mt-1.5">
            今日 {money(dash.todayRevenue)} · 累计退款 {money(dash.refundedTotal)}
          </div>
        </div>

        <div
          onClick={() => setSub('orders_dist')}
          className="cursor-pointer p-4 rounded-xl border border-slate-200 hover:border-sky-300 bg-white transition"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>总订单数（待履约 {dash.pendingOrders} 单）</span>
            <span className="text-sky-600">明细 ›</span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-2 tabular-nums">
            {dash.orders} <span className="text-xs font-normal text-slate-500">单</span>
          </div>
          <div className="text-[11px] text-slate-400 mt-1.5">今日新增 {dash.todayOrders} 单</div>
        </div>

        <div
          onClick={() => setSub('inventory_ledger')}
          className="cursor-pointer p-4 rounded-xl border border-slate-200 hover:border-sky-300 bg-white transition"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>在售商品 SKU / 低库存预警</span>
            <span className="text-sky-600">台账 ›</span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-2 tabular-nums">
            {dash.products} <span className="text-xs font-normal text-amber-600">（预警 {dash.lowStock}）</span>
          </div>
          <div className="text-[11px] text-slate-400 mt-1.5">原始库存 / 补货记录 / 余量 / 销量</div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>待审核 / 待重试退款</span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-2 tabular-nums">
            {dash.pendingReturns} <span className="text-xs font-normal text-slate-500">笔</span>
          </div>
          <div className="text-[11px] text-slate-400 mt-1.5">原路退回支付账户并回补库存</div>
        </div>
      </div>

      <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <span className="text-xs font-bold text-slate-700">低库存商品预警与快捷补货（余量 ≤ 20 件）</span>
        </div>
        <div className="divide-y divide-slate-100">
          {lowStock.map(p => (
            <div key={p.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-slate-800">{p.name}</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  编码：{p.sku} · 累计销量：{p.soldCount} 件
                </div>
              </div>
              <div className="flex items-center gap-3">
                <Tag cls={p.stock <= 10 ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-amber-50 text-amber-700 border-amber-200'}>
                  当前余量：{p.stock} 件
                </Tag>
                <button onClick={() => setRestock(p)} className={BTN.primary}>
                  + 自定义补货
                </button>
              </div>
            </div>
          ))}
          {lowStock.length === 0 && <div className="p-6 text-center text-xs text-slate-400">当前管辖范围内商品库存均充足</div>}
        </div>
      </div>

      <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <span className="text-xs font-bold text-slate-700">实时订单履约动态</span>
        </div>
        <div className="divide-y divide-slate-100">
          {orders.slice(0, 6).map(o => (
            <div key={o.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span className="font-mono font-semibold text-slate-800">{o.id}</span>
                <span className="mx-1.5 text-slate-300">|</span>
                <span className="text-slate-700">
                  {o.location} · {o.bedNo}（{o.patientName}）
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span className="font-semibold text-slate-800 tabular-nums">{money(o.totalAmount)}</span>
                <Tag cls={stepMeta(o.status).badge}>{stepMeta(o.status).label}</Tag>
              </div>
            </div>
          ))}
          {orders.length === 0 && <div className="p-6 text-center text-xs text-slate-400">暂无订单数据</div>}
        </div>
      </div>

      {restock && (
        <Modal
          title="自定义数量补货入库"
          onClose={() => setRestock(null)}
          footer={
            <>
              <button onClick={() => setRestock(null)} className={BTN.ghost}>
                取消
              </button>
              <button onClick={doRestock} className={BTN.primary}>
                确认入库
              </button>
            </>
          }
        >
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
            <div className="font-semibold text-slate-800">{restock.name}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              SKU：{restock.sku} · 当前余量 {restock.stock} 件
            </div>
          </div>
          <div>
            <label className={LABEL}>本次补货数量（件）</label>
            <input
              type="number"
              min={1}
              step={1}
              value={restockQty}
              onChange={e => setRestockQty(e.target.value)}
              className={`${INPUT} tabular-nums`}
            />
          </div>
          <div>
            <label className={LABEL}>入库备注</label>
            <input
              value={restockNote}
              onChange={e => setRestockNote(e.target.value)}
              placeholder="如：病区常规备货入库"
              className={INPUT}
            />
          </div>
        </Modal>
      )}
    </div>
  );
}
