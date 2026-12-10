import { useEffect, useState } from 'react';
import { api, money } from '../api';
import {
  CampusSummary,
  Dashboard as Dash,
  LedgerProduct,
  Order,
  OrderDist,
  Product,
  RevenueDetail,
  StockLog,
  TenantSummary
} from '../types';
import { stepMeta } from '../theme';
import { BTN, CARD, Empty, INPUT, LABEL, Modal, Tag, toast } from '../ui';

type Sub = 'revenue' | 'orders_dist' | 'inventory_ledger';

export default function Dashboard({
  user,
  tick,
  refresh,
  tid = 'ALL',
  onSwitchTenant,
  onNavigate
}: {
  user: { role: string };
  config: unknown;
  tick: number;
  refresh: () => void;
  tid?: string;
  onSwitchTenant?: (nextTid: string) => void;
  onNavigate?: (tab: 'orders' | 'products' | 'returns' | 'deptPerf') => void;
}) {
  const [dash, setDash] = useState<Dash | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [tenants, setTenants] = useState<TenantSummary[]>([]);
  const [campusesSummary, setCampusesSummary] = useState<CampusSummary[]>([]);
  const [selectedCampusId, setSelectedCampusId] = useState<string>('ALL');
  const [sub, setSub] = useState<Sub | null>(null);
  const [revenue, setRevenue] = useState<RevenueDetail | null>(null);
  const [dist, setDist] = useState<OrderDist[]>([]);
  const [ledger, setLedger] = useState<{ products: LedgerProduct[]; logs: StockLog[] } | null>(null);
  const [q, setQ] = useState('');
  const [restock, setRestock] = useState<Product | null>(null);
  const [restockQty, setRestockQty] = useState('20');
  const [restockNote, setRestockNote] = useState('');
  const [kpiDays, setKpiDays] = useState<7 | 30>(7);
  const [kpi, setKpi] = useState<{
    definitions: { key: string; label: string; value: string; sub: string; formula: string }[];
    trend: { date: string; orders: number; gmv: number }[];
    categories: { name: string; amount: number; pct: number }[];
  } | null>(null);

  const isPlatformAll = user.role === 'platform_admin' && (!tid || tid === 'ALL');
  const isHospitalAdmin = user.role === 'hospital_admin';
  const campusQuery = isHospitalAdmin && selectedCampusId !== 'ALL' ? `?campusId=${encodeURIComponent(selectedCampusId)}` : '';
  const campusQueryAmp = isHospitalAdmin && selectedCampusId !== 'ALL' ? `&campusId=${encodeURIComponent(selectedCampusId)}` : '';

  useEffect(() => {
    setSelectedCampusId('ALL');
  }, [tid]);

  useEffect(() => {
    (async () => {
      const [d, o, p] = await Promise.all([api<Dash>(`/dashboard${campusQuery}`), api<Order[]>('/orders'), api<Product[]>('/products')]);
      if (d.code === 0) setDash(d.data);
      if (o.code === 0) setOrders(o.data);
      if (p.code === 0) setProducts(p.data);
      if (user.role === 'platform_admin') {
        const t = await api<TenantSummary[]>('/tenants');
        if (t.code === 0) setTenants(t.data);
      }
      if (user.role === 'hospital_admin') {
        const cs = await api<CampusSummary[]>('/dashboard/campuses-summary');
        if (cs.code === 0) setCampusesSummary(cs.data);
      }
    })();
  }, [tick, user.role, tid, campusQuery]);

  useEffect(() => {
    api<NonNullable<typeof kpi>>(`/dashboard/kpi-metrics?days=${kpiDays}${campusQueryAmp}`).then(j => {
      if (j.code === 0) setKpi(j.data);
    });
  }, [tick, kpiDays, campusQueryAmp]);

  useEffect(() => {
    if (!sub) return;
    (async () => {
      if (sub === 'revenue') {
        const j = await api<RevenueDetail>(`/dashboard/revenue${campusQuery}`);
        if (j.code === 0) setRevenue(j.data);
      }
      if (sub === 'orders_dist') {
        const j = await api<OrderDist[]>(`/dashboard/orders-dist${campusQuery}`);
        if (j.code === 0) setDist(j.data);
      }
      if (sub === 'inventory_ledger') {
        const j = await api<{ products: LedgerProduct[]; logs: StockLog[] }>(`/dashboard/inventory-ledger${campusQuery}`);
        if (j.code === 0) setLedger(j.data);
      }
    })();
  }, [sub, tick, campusQuery]);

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

  if (!dash) return <div className="text-xs text-slate-400 py-14 text-center">正在加载运营数据…</div>;

  const activeCampus = isHospitalAdmin && selectedCampusId !== 'ALL' ? campusesSummary.find(c => c.id === selectedCampusId) || null : null;
  const visibleOrders = activeCampus ? orders.filter(o => o.campusId === activeCampus.id) : orders;
  const visibleProducts = activeCampus ? products.filter(p => (p.listings || []).some(l => l.campusId === activeCampus.id)) : products;
  const lowStock = visibleProducts.filter(p => p.stock <= 20);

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
        <div className={`${CARD} !py-3.5 flex flex-wrap items-center justify-between gap-3`}>
          <div className="flex items-center gap-3">
            <button
              onClick={() => {
                setSub(null);
                setQ('');
              }}
              className={BTN.ghost}
            >
              ‹ 返回看板总览
            </button>
            <div>
              <h2 className="text-sm font-bold text-slate-900">{title}</h2>
              <p className="text-[11px] text-slate-400">支持按关键词实时过滤当前明细台账</p>
            </div>
          </div>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="输入关键词搜索明细…" className={`${INPUT} w-64`} />
        </div>

        {sub === 'revenue' && revenue && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className={`${CARD} relative overflow-hidden`}>
                <div className="absolute top-0 inset-x-0 h-1 bg-slate-700" />
                <div className="text-xs font-medium text-slate-500">今日营业额</div>
                <div className="text-2xl font-extrabold text-slate-900 mt-1.5 tabular-nums">{money(revenue.today)}</div>
              </div>
              <div className={`${CARD} relative overflow-hidden`}>
                <div className="absolute top-0 inset-x-0 h-1 bg-sky-600" />
                <div className="text-xs font-medium text-slate-500">本月营业额</div>
                <div className="text-2xl font-extrabold text-sky-700 mt-1.5 tabular-nums">{money(revenue.month)}</div>
              </div>
              <div className={`${CARD} relative overflow-hidden`}>
                <div className="absolute top-0 inset-x-0 h-1 bg-emerald-600" />
                <div className="text-xs font-medium text-slate-500">年度累计营业额</div>
                <div className="text-2xl font-extrabold text-emerald-700 mt-1.5 tabular-nums">{money(revenue.year)}</div>
              </div>
            </div>
            <div className="border border-slate-200/85 rounded-2xl overflow-hidden bg-white">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr>
                    <th className="py-3 px-4">订单编号</th>
                    <th className="py-3 px-4">下单时间</th>
                    <th className="py-3 px-4">院区与病区</th>
                    <th className="py-3 px-4">商品金额</th>
                    <th className="py-3 px-4">配送费</th>
                    <th className="py-3 px-4">实付总额</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {revenue.list
                    .filter(
                      o => !kw || o.id.toLowerCase().includes(kw) || o.patientName.toLowerCase().includes(kw) || o.createdAt.includes(kw)
                    )
                    .map(o => (
                      <tr key={o.id}>
                        <td className="py-3 px-4 font-mono font-semibold text-slate-800">{o.id}</td>
                        <td className="py-3 px-4 text-slate-500 tabular-nums">{o.createdAt}</td>
                        <td className="py-3 px-4 text-slate-700">{o.location}</td>
                        <td className="py-3 px-4 tabular-nums">{money(o.goodsAmount)}</td>
                        <td className="py-3 px-4 tabular-nums">{money(o.deliveryFee)}</td>
                        <td className="py-3 px-4 font-bold text-slate-900 tabular-nums">{money(o.totalAmount)}</td>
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
          <div className="border border-slate-200/85 rounded-2xl overflow-hidden bg-white">
            <table className="w-full text-left text-xs">
              <thead>
                <tr>
                  <th className="py-3 px-4">所属院区 / 病区科室</th>
                  <th className="py-3 px-4">总订单数</th>
                  <th className="py-3 px-4">履约配送中</th>
                  <th className="py-3 px-4">已完成</th>
                  <th className="py-3 px-4">科室累计金额</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dist
                  .filter(d => !kw || d.location.toLowerCase().includes(kw))
                  .map(d => (
                    <tr key={d.location}>
                      <td className="py-3 px-4 font-semibold text-slate-800">{d.location}</td>
                      <td className="py-3 px-4 font-bold text-sky-700 tabular-nums">{d.total} 单</td>
                      <td className="py-3 px-4 text-amber-700 tabular-nums">{d.active} 单</td>
                      <td className="py-3 px-4 text-emerald-700 tabular-nums">{d.completed} 单</td>
                      <td className="py-3 px-4 font-semibold text-slate-900 tabular-nums">{money(d.amount)}</td>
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
            <div className="border border-slate-200/85 rounded-2xl overflow-hidden bg-white">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr>
                    <th className="py-3 px-4">SKU</th>
                    <th className="py-3 px-4">商品名称</th>
                    <th className="py-3 px-4">初始库存</th>
                    <th className="py-3 px-4">累计补货</th>
                    <th className="py-3 px-4">总销量</th>
                    <th className="py-3 px-4">当前余量</th>
                    <th className="py-3 px-4 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ledger.products
                    .filter(p => !kw || p.name.toLowerCase().includes(kw) || p.sku.toLowerCase().includes(kw))
                    .map(p => (
                      <tr key={p.id}>
                        <td className="py-3 px-4 font-mono text-slate-600">{p.sku}</td>
                        <td className="py-3 px-4 font-semibold text-slate-800">{p.name}</td>
                        <td className="py-3 px-4 tabular-nums">{p.initialStock} 件</td>
                        <td className="py-3 px-4 text-sky-700 font-medium tabular-nums">+{p.addedTotal} 件</td>
                        <td className="py-3 px-4 text-slate-700 tabular-nums">{p.soldCount} 件</td>
                        <td className={`py-3 px-4 font-bold tabular-nums ${p.stock <= 15 ? 'text-rose-600' : 'text-emerald-700'}`}>
                          {p.stock} 件
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            onClick={() => setRestock(products.find(x => x.id === p.id) || null)}
                            className="px-2.5 py-1 text-[11px] font-semibold bg-sky-600 text-white rounded-md hover:bg-sky-700 shadow-xs transition"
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
            <div className="border border-slate-200/85 rounded-2xl overflow-hidden bg-white">
              <div className="px-4 py-3 bg-gradient-to-b from-slate-50 to-slate-100/70 border-b border-slate-200/80 text-xs font-bold text-slate-700">
                最近新增入库 / 补货审计记录
              </div>
              <div className="divide-y divide-slate-100 text-xs">
                {ledger.logs.map(l => (
                  <div key={l.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 hover:bg-slate-50/70 transition">
                    <div>
                      <span className="font-semibold text-slate-800">{l.productName}</span>
                      <span className="ml-2 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 font-semibold tabular-nums">
                        {l.delta >= 0 ? `+${l.delta}` : l.delta} 件
                      </span>
                      <span className="ml-2 text-slate-500">（变更后余量：{l.afterStock} 件）</span>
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
            <div className="p-3 rounded-xl cn-inset">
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
      {/* L1 顶部工作台指挥横幅卡片（替代松散文字标题，强化首屏锚点） */}
      <div className={`${CARD} !p-4 sm:!px-5 relative overflow-hidden flex flex-wrap items-center justify-between gap-3`}>
        <div className="pointer-events-none absolute -right-12 -top-16 w-64 h-48 rounded-full bg-sky-500/[0.06] blur-2xl" />
        <div className="relative z-10 flex items-start sm:items-center gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-sky-50 border border-sky-200 text-sky-700 flex items-center justify-center shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.8)]">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M3.75 3v11.25A2.25 2.25 0 006 16.5h2.25M3.75 3h-1.5m1.5 0h16.5m0 0h1.5m-1.5 0v11.25A2.25 2.25 0 0118 16.5h-2.25m-7.5 0h7.5m-7.5 0l-1 3m8.5-3l1 3m0 0l.5 1.5m-.5-1.5h-9.5m0 0l-.5 1.5m.75-9l3-3 2.148 2.148A12.061 12.061 0 0116.5 7.605"
              />
            </svg>
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight">经营概览工作台</h2>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10.5px] font-semibold text-emerald-700">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                实时同步
              </span>
              {activeCampus && <Tag cls="bg-sky-50 text-sky-700 border-sky-200">当前院区：{activeCampus.name}</Tag>}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">实时汇总交易营收、履约进度与库存预警，点击核心指标卡片可下钻明细台账</p>
          </div>
        </div>

        <div className="relative z-10 flex flex-wrap items-center gap-2">
          {isHospitalAdmin && campusesSummary.length > 0 && (
            <>
              <select
                value={selectedCampusId}
                onChange={e => setSelectedCampusId(e.target.value)}
                className="bg-sky-50 border border-sky-200 rounded-lg px-3 py-2 text-xs font-semibold text-sky-700 focus:outline-none cursor-pointer"
              >
                <option value="ALL">全部院区汇总（{campusesSummary.length} 个院区）</option>
                {campusesSummary.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              {selectedCampusId !== 'ALL' && (
                <button onClick={() => setSelectedCampusId('ALL')} className={BTN.ghost}>
                  返回全院区汇总
                </button>
              )}
            </>
          )}
          {onNavigate && (
            <>
              <button onClick={() => onNavigate('orders')} className={BTN.primary}>
                订单履约调度
              </button>
              <button onClick={() => onNavigate('products')} className={BTN.ghost}>
                商品与库存
              </button>
              <button onClick={() => onNavigate('returns')} className={BTN.ghost}>
                退货售后审核
              </button>
            </>
          )}
        </div>
      </div>

      {/* 第一栏：系统管理员（未选特定医院时）展示「各医院租户经营概况」 */}
      {isPlatformAll && tenants.length > 0 && (
        <div className={CARD}>
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2.5">
              <span className="w-1 h-4 rounded-full bg-sky-600" />
              <div>
                <h3 className="text-sm font-bold text-slate-900">各医院租户经营概况</h3>
                <p className="text-[11px] text-slate-400 mt-0.5">点击任意医院卡片可一键切入该医院独立经营视角</p>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-full cn-inset text-[11px] text-slate-600 font-semibold tabular-nums">
              共 {tenants.length} 家医院租户
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {tenants.map(t => (
              <div
                key={t.id}
                onClick={() => onSwitchTenant?.(t.id)}
                className={`group p-4 rounded-2xl border border-slate-200/85 bg-gradient-to-b from-white to-slate-50/60 cn-card-interactive flex flex-col justify-between gap-3 ${
                  onSwitchTenant ? 'cursor-pointer' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-sky-50 border border-sky-200 text-sky-700 font-extrabold text-xs flex items-center justify-center shrink-0">
                      {t.name.slice(0, 1)}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 truncate group-hover:text-sky-700 transition">{t.name}</div>
                      <span className="inline-block mt-0.5 px-1.5 py-0.2 rounded bg-slate-100 border border-slate-200/80 text-[10px] font-mono text-slate-500">
                        {t.code}
                      </span>
                    </div>
                  </div>
                  <span className="text-[11px] font-semibold text-sky-600 shrink-0 group-hover:translate-x-0.5 transition">进入 ›</span>
                </div>
                <div className="grid grid-cols-3 gap-2 px-2.5 py-2 rounded-xl cn-inset text-[11px] tabular-nums">
                  <div>
                    <div className="text-[10px] text-slate-400">在售 SKU</div>
                    <div className="font-bold text-slate-800 mt-0.5">{t.productCount}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">累计订单</div>
                    <div className="font-bold text-slate-800 mt-0.5">{t.orderCount}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">院内配送</div>
                    <div className="font-bold text-sky-700 mt-0.5">{money(t.baseFee)}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 第一栏：医院管理员（未选特定院区时）展示「各院区经营概况」 */}
      {isHospitalAdmin && selectedCampusId === 'ALL' && campusesSummary.length > 0 && (
        <div className={CARD}>
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2.5">
              <span className="w-1 h-4 rounded-full bg-sky-600" />
              <div>
                <h3 className="text-sm font-bold text-slate-900">各院区经营概况</h3>
                <p className="text-[11px] text-slate-400 mt-0.5">汇总权限内各院区经营数据，点击任意院区卡片可进入该院区独立看板</p>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-full cn-inset text-[11px] text-slate-600 font-semibold tabular-nums">
              共 {campusesSummary.length} 个院区
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {campusesSummary.map(c => (
              <div
                key={c.id}
                onClick={() => setSelectedCampusId(c.id)}
                className="group cursor-pointer p-4 rounded-2xl border border-slate-200/85 bg-gradient-to-b from-white to-slate-50/60 cn-card-interactive flex flex-col justify-between gap-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 truncate group-hover:text-sky-700 transition">{c.name}</div>
                    <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                      病区 {c.departmentCount} · SKU {c.productCount} · 订单 {c.orderCount} 单
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-extrabold text-sky-700 tabular-nums">{money(c.netRevenue)}</div>
                    <div className="text-[10px] text-slate-400">净营业额</div>
                  </div>
                </div>
                <div className="px-3 py-2 rounded-xl cn-inset flex items-center justify-between text-[11px] tabular-nums">
                  <span className="text-slate-500">
                    待履约 <strong className="text-amber-700">{c.pendingOrders}</strong> · 今日新增{' '}
                    <strong className="text-slate-700">{c.todayOrders}</strong> 单
                  </span>
                  <span className="font-semibold text-sky-600 group-hover:translate-x-0.5 transition">进入院区 ›</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4 Core KPI Metric Cards（三段式空间层次：图标顶栏 -> 主数字焦点 -> 内嵌底栏） */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Card 1: Net Revenue */}
        <div
          onClick={() => setSub('revenue')}
          className="cursor-pointer bg-white rounded-2xl border border-slate-200/85 cn-card-interactive p-5 group relative overflow-hidden flex flex-col justify-between"
        >
          <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-sky-600 to-sky-400" />
          <div className="pointer-events-none absolute -right-8 -top-8 w-28 h-28 rounded-full bg-sky-500/[0.06] blur-xl" />
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-xl bg-sky-50 border border-sky-200 text-sky-700 flex items-center justify-center shrink-0">
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M12 6v12m-3-2.818l.879.659c1.171.879 3.07.879 4.242 0 1.172-.879 1.172-2.303 0-3.182C13.536 12.219 12.768 12 12 12c-.725 0-1.45-.22-2.003-.659-1.106-.879-1.106-2.303 0-3.182s2.9-.879 4.006 0l.415.33M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                    />
                  </svg>
                </span>
                <span className="text-xs font-semibold text-slate-600">净营业额（已扣退款）</span>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-sky-50 text-[10.5px] font-semibold text-sky-700 group-hover:translate-x-0.5 transition">
                明细 ›
              </span>
            </div>
            <div className="text-[26px] leading-tight font-extrabold text-slate-900 mt-3.5 tabular-nums tracking-tight">
              {money(dash.netRevenue)}
            </div>
          </div>
          <div className="mt-4 -mx-5 -mb-5 px-5 py-2.5 bg-slate-50/90 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
            <span>
              今日 <strong className="text-slate-800 tabular-nums">{money(dash.todayRevenue)}</strong>
            </span>
            <span>
              已退款 <strong className="text-slate-700 tabular-nums">{money(dash.refundedTotal)}</strong>
            </span>
          </div>
        </div>

        {/* Card 2: Orders */}
        <div
          onClick={() => setSub('orders_dist')}
          className="cursor-pointer bg-white rounded-2xl border border-slate-200/85 cn-card-interactive p-5 group relative overflow-hidden flex flex-col justify-between"
        >
          <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-emerald-600 to-teal-400" />
          <div className="pointer-events-none absolute -right-8 -top-8 w-28 h-28 rounded-full bg-emerald-500/[0.06] blur-xl" />
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 002.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 00-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664m-5.8 0A2.251 2.251 0 0113.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25z"
                    />
                  </svg>
                </span>
                <span className="text-xs font-semibold text-slate-600">累计有效订单</span>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-[10.5px] font-semibold text-emerald-700 group-hover:translate-x-0.5 transition">
                分布 ›
              </span>
            </div>
            <div className="text-[26px] leading-tight font-extrabold text-slate-900 mt-3.5 tabular-nums tracking-tight">
              {dash.orders} <span className="text-xs font-medium text-slate-400">单</span>
            </div>
          </div>
          <div className="mt-4 -mx-5 -mb-5 px-5 py-2.5 bg-slate-50/90 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
            <span>
              待履约 <strong className="text-amber-700 tabular-nums">{dash.pendingOrders} 单</strong>
            </span>
            <span>
              今日新增 <strong className="text-slate-800 tabular-nums">{dash.todayOrders} 单</strong>
            </span>
          </div>
        </div>

        {/* Card 3: Active SKU */}
        <div
          onClick={() => setSub('inventory_ledger')}
          className="cursor-pointer bg-white rounded-2xl border border-slate-200/85 cn-card-interactive p-5 group relative overflow-hidden flex flex-col justify-between"
        >
          <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-amber-500 to-orange-400" />
          <div className="pointer-events-none absolute -right-8 -top-8 w-28 h-28 rounded-full bg-amber-500/[0.06] blur-xl" />
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9"
                    />
                  </svg>
                </span>
                <span className="text-xs font-semibold text-slate-600">在售商品 SKU</span>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-amber-50 text-[10.5px] font-semibold text-amber-700 group-hover:translate-x-0.5 transition">
                台账 ›
              </span>
            </div>
            <div className="text-[26px] leading-tight font-extrabold text-slate-900 mt-3.5 tabular-nums tracking-tight">
              {dash.products} <span className="text-xs font-medium text-slate-400">款</span>
            </div>
          </div>
          <div className="mt-4 -mx-5 -mb-5 px-5 py-2.5 bg-slate-50/90 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
            <span>
              低库存预警 <strong className={dash.lowStock > 0 ? 'text-rose-600' : 'text-emerald-700'}>{dash.lowStock} 款</strong>
            </span>
            <span>三维进销存台账</span>
          </div>
        </div>

        {/* Card 4: Pending Returns */}
        <div
          onClick={() => onNavigate?.('returns')}
          className="cursor-pointer bg-white rounded-2xl border border-slate-200/85 cn-card-interactive p-5 group relative overflow-hidden flex flex-col justify-between"
        >
          <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-rose-600 to-pink-500" />
          <div className="pointer-events-none absolute -right-8 -top-8 w-28 h-28 rounded-full bg-rose-500/[0.06] blur-xl" />
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 flex items-center justify-center shrink-0">
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 15L3 9m0 0l6-6M3 9h12a6 6 0 010 12h-3" />
                  </svg>
                </span>
                <span className="text-xs font-semibold text-slate-600">待处理售后 / 退款</span>
              </div>
              {onNavigate && (
                <span className="px-2 py-0.5 rounded-full bg-rose-50 text-[10.5px] font-semibold text-rose-700 group-hover:translate-x-0.5 transition">
                  处理 ›
                </span>
              )}
            </div>
            <div className="text-[26px] leading-tight font-extrabold text-slate-900 mt-3.5 tabular-nums tracking-tight">
              {dash.pendingReturns} <span className="text-xs font-medium text-slate-400">笔</span>
            </div>
          </div>
          <div className="mt-4 -mx-5 -mb-5 px-5 py-2.5 bg-slate-50/90 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
            <span>原路退回并自动回补库存</span>
            <span className="text-slate-400">全程留痕</span>
          </div>
        </div>
      </div>

      {/* PRD 4.19：核心指标口径定义 + 7/30日趋势 + 品类占比 */}
      {kpi && (
        <div className="space-y-4">
          <div className={CARD + ' space-y-3.5'}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="w-1 h-4 rounded-full bg-sky-600" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">核心经营指标口径（PRD FR-KPI-001）</h3>
                  <p className="text-xs text-slate-500 mt-0.5">每项指标均附统一财务与履约计算公式，确保运营、财务与医院多方口径一致</p>
                </div>
              </div>
              <div className="inline-flex items-center p-1 rounded-xl cn-inset gap-1">
                {([7, 30] as const).map(d => (
                  <button
                    key={d}
                    onClick={() => setKpiDays(d)}
                    className={`px-3 py-1 rounded-lg text-xs transition ${
                      kpiDays === d
                        ? 'bg-white text-sky-700 font-semibold shadow-[0_1px_3px_rgba(15,23,42,0.08)] border border-slate-200/80'
                        : 'text-slate-500 hover:text-slate-800 font-medium'
                    }`}
                  >
                    近 {d} 日趋势
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
              {kpi.definitions.map(item => (
                <div key={item.key} className="p-3 rounded-xl cn-inset hover:bg-white hover:shadow-xs transition" title={item.formula}>
                  <div className="text-[11px] font-medium text-slate-500 truncate">{item.label}</div>
                  <div className="text-base font-extrabold text-slate-900 mt-1 tabular-nums">{item.value}</div>
                  <div className="text-[10px] text-slate-500 mt-0.5 truncate">{item.sub}</div>
                  <div className="text-[10px] text-sky-700/85 mt-1.5 pt-1.5 border-t border-slate-200/70 leading-tight line-clamp-2">
                    {item.formula}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className={CARD + ' lg:col-span-2 space-y-3'}>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="w-1 h-4 rounded-full bg-sky-600" />
                  <span className="text-sm font-bold text-slate-900">近 {kpiDays} 日销售额与订单趋势</span>
                </div>
                <span className="text-[11px] text-slate-400">悬停柱体查看当日 GMV 与单量</span>
              </div>
              <div className="cn-inset rounded-xl p-3.5">
                <div className="flex items-end gap-1.5 h-32 pt-2">
                  {(() => {
                    const maxGmv = Math.max(1, ...kpi.trend.map(t => t.gmv));
                    return kpi.trend.map(t => {
                      const pct = Math.max(5, Math.round((t.gmv / maxGmv) * 100));
                      return (
                        <div
                          key={t.date}
                          className="group flex-1 flex flex-col items-center gap-1.5 min-w-0"
                          title={`${t.date}：¥${t.gmv.toFixed(2)}（${t.orders}单）`}
                        >
                          <div className="w-full bg-slate-200/55 rounded-md flex items-end justify-center h-24 overflow-hidden p-[1px]">
                            <div
                              className="w-full bg-gradient-to-t from-sky-600 to-sky-400 group-hover:from-sky-700 group-hover:to-sky-500 rounded-[5px] transition-all duration-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.3)]"
                              style={{ height: `${pct}%` }}
                            />
                          </div>
                          <span className="text-[9.5px] font-medium text-slate-400 group-hover:text-slate-700 truncate tabular-nums">
                            {kpiDays === 7 ? t.date : t.date.slice(3)}
                          </span>
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>
            </div>

            <div className={CARD + ' space-y-3'}>
              <div className="flex items-center gap-2">
                <span className="w-1 h-4 rounded-full bg-emerald-600" />
                <span className="text-sm font-bold text-slate-900">品类销售占比</span>
              </div>
              {!kpi.categories.length ? (
                <Empty text="暂无品类销售数据" />
              ) : (
                <div className="space-y-2.5 pt-0.5">
                  {kpi.categories.slice(0, 6).map((c, idx) => (
                    <div key={c.name} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`w-4 h-4 rounded text-[10px] font-bold flex items-center justify-center shrink-0 tabular-nums ${
                              idx < 3 ? 'bg-sky-50 text-sky-700 border border-sky-200' : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            {idx + 1}
                          </span>
                          <span className="text-slate-700 font-semibold truncate">{c.name}</span>
                        </span>
                        <span className="text-slate-500 tabular-nums shrink-0">
                          ¥{c.amount.toFixed(2)} <strong className="text-slate-700">({c.pct}%)</strong>
                        </span>
                      </div>
                      <div className="h-2 bg-slate-100 rounded-full overflow-hidden shadow-inner">
                        <div
                          className="h-full bg-gradient-to-r from-sky-600 to-sky-400 rounded-full transition-all"
                          style={{ width: `${Math.min(100, c.pct)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Two-Column Merchant Workbench */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        {/* Live Orders Feed */}
        <div className="lg:col-span-3 border border-slate-200/85 rounded-2xl overflow-hidden bg-white">
          <div className="px-5 py-3.5 bg-gradient-to-b from-slate-50/95 to-slate-100/60 border-b border-slate-200/80 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-500 ring-2 ring-emerald-500/20" />
              <span className="text-xs font-bold text-slate-800">实时订单履约动态</span>
              <span className="px-1.5 py-0.2 rounded bg-white border border-slate-200 text-[10px] font-semibold text-slate-500 tabular-nums">
                {visibleOrders.length}
              </span>
            </div>
            {onNavigate && (
              <button onClick={() => onNavigate('orders')} className="text-[11px] font-semibold text-sky-600 hover:underline">
                查看全部订单 ›
              </button>
            )}
          </div>
          <div className="divide-y divide-slate-100">
            {visibleOrders.slice(0, 7).map(o => (
              <div
                key={o.id}
                className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-slate-50/80 transition"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-slate-900">{o.id}</span>
                    <span className="text-[11px] text-slate-400 tabular-nums">{o.createdAt}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                    <span className="font-medium text-slate-700">{o.location}</span> · 床号 {o.bedNo}（{o.patientName}）
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="font-extrabold text-slate-900 tabular-nums">{money(o.totalAmount)}</span>
                  <Tag cls={stepMeta(o.status).badge}>{stepMeta(o.status).label}</Tag>
                </div>
              </div>
            ))}
            {visibleOrders.length === 0 && (
              <div className="p-6">
                <Empty text="暂无订单数据" />
              </div>
            )}
          </div>
        </div>

        {/* Low Stock Alerts & Quick Restock */}
        <div className="lg:col-span-2 border border-slate-200/85 rounded-2xl overflow-hidden bg-white">
          <div className="px-5 py-3.5 bg-gradient-to-b from-slate-50/95 to-slate-100/60 border-b border-slate-200/80 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className={`w-2 h-2 rounded-full ${lowStock.length > 0 ? 'bg-rose-500 ring-2 ring-rose-500/20' : 'bg-emerald-500'}`} />
              <span className="text-xs font-bold text-slate-800">低库存预警与快捷补货</span>
            </div>
            <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-[10.5px] font-medium text-slate-500">
              阈值 ≤ 20 件
            </span>
          </div>
          <div className="divide-y divide-slate-100">
            {lowStock.slice(0, 7).map(p => (
              <div key={p.id} className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/80 transition">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-800 truncate">{p.name}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5 font-mono">
                    {p.sku} · 已售 {p.soldCount}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Tag cls={p.stock <= 10 ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-amber-50 text-amber-700 border-amber-200'}>
                    余 {p.stock} 件
                  </Tag>
                  <button
                    onClick={() => setRestock(p)}
                    className="px-2.5 py-1 text-[11px] font-semibold bg-gradient-to-b from-sky-500 to-sky-600 hover:from-sky-600 hover:to-sky-700 text-white rounded-lg shadow-xs transition"
                  >
                    + 补货
                  </button>
                </div>
              </div>
            ))}
            {lowStock.length === 0 && (
              <div className="p-6">
                <Empty text="当前管辖范围内商品库存均充足" />
              </div>
            )}
          </div>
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
          <div className="p-3 rounded-xl cn-inset">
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
