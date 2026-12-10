import { useEffect, useState } from 'react';
import { api, money } from '../api';
import { Order, PrintData, Rider, TenantConfig, deliveryModeText } from '../types';
import { ORDER_STEPS, stepMeta } from '../theme';
import { BTN, CARD, Empty, INPUT, LABEL, Modal, Tag, toast } from '../ui';
import { printInHiddenFrame } from '../print';

const STATUS_STRIPE: Record<string, string> = {
  pending_payment: 'border-l-amber-400',
  pending_print: 'border-l-amber-500',
  printed: 'border-l-sky-500',
  prepared: 'border-l-indigo-500',
  assigned: 'border-l-purple-500',
  delivering: 'border-l-blue-600',
  delivered: 'border-l-teal-500',
  completed: 'border-l-emerald-500',
  cancelled: 'border-l-slate-300'
};

export default function Orders({
  user,
  config,
  tick,
  refresh,
  focusOrderId,
  onClearFocusOrder,
  notifyEnabled = true,
  onToggleNotify,
  soundEnabled = true,
  onToggleSound
}: {
  user: { role: string };
  config: TenantConfig | null;
  tick: number;
  refresh: () => void;
  focusOrderId?: string;
  onClearFocusOrder?: () => void;
  notifyEnabled?: boolean;
  onToggleNotify?: (next: boolean) => void;
  soundEnabled?: boolean;
  onToggleSound?: (next: boolean) => void;
}) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [riders, setRiders] = useState<Rider[]>([]);
  const [status, setStatus] = useState('all');
  const [q, setQ] = useState('');
  const [printData, setPrintData] = useState<PrintData | null>(null);
  const [printOrderId, setPrintOrderId] = useState('');
  const [picked, setPicked] = useState<Record<string, string>>({});
  // 每笔订单售后：开具发票 / 订单评价
  const [invOrder, setInvOrder] = useState<Order | null>(null);
  const [invForm, setInvForm] = useState({
    invoiceType: 'personal' as 'personal' | 'enterprise',
    title: '',
    taxNo: '',
    email: '',
    remark: ''
  });
  const [revOrder, setRevOrder] = useState<Order | null>(null);
  const [revForm, setRevForm] = useState({ rating: 5, content: '' });

  const isManager = ['platform_admin', 'hospital_admin', 'ops_admin'].includes(user.role);

  useEffect(() => {
    if (focusOrderId) {
      setStatus('all');
      setQ(focusOrderId);
      onClearFocusOrder?.();
    }
  }, [focusOrderId, onClearFocusOrder]);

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

  const openInvoiceModal = (o: Order) => {
    setInvOrder(o);
    setInvForm({
      invoiceType: o.invoice?.invoiceType || 'personal',
      title: o.invoice?.title || o.patientName || '',
      taxNo: o.invoice?.taxNo || '',
      email: o.invoice?.email || '',
      remark: o.invoice?.remark || ''
    });
  };

  const submitInvoice = async () => {
    if (!invOrder) return;
    const j = await api(`/orders/${invOrder.id}/invoice`, { method: 'POST', body: invForm });
    if (j.code !== 0) return toast(j.message, 'error');
    toast('开票申请已提交，平台售后中心将尽快处理', 'success');
    setInvOrder(null);
    refresh();
  };

  const openReviewModal = (o: Order) => {
    setRevOrder(o);
    setRevForm({ rating: o.review?.rating || 5, content: o.review?.content || '' });
  };

  const submitReview = async () => {
    if (!revOrder) return;
    const j = await api(`/orders/${revOrder.id}/review`, { method: 'POST', body: revForm });
    if (j.code !== 0) return toast(j.message, 'error');
    toast('订单评价已提交', 'success');
    setRevOrder(null);
    refresh();
  };

  const autoAssign = async (id: string) => {
    const j = await api<{ riderName: string; activeLoad: number; maxLoad: number }>(`/orders/${id}/auto-assign`, {
      method: 'POST'
    });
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
      {/* L1 顶部调度指挥卡 + L2 内嵌流水线状态槽 */}
      <div className={`${CARD} !p-4 sm:!px-5 space-y-3.5`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-sky-50 border border-sky-200 text-sky-700 flex items-center justify-center shrink-0">
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M8.25 18.75a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h6m-9 0H3.375a1.125 1.125 0 01-1.125-1.125V14.25m17.25 4.5a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h1.125c.621 0 1.129-.504 1.09-1.124a17.902 17.902 0 00-3.213-9.193 2.056 2.056 0 00-1.58-.86H14.25M16.5 18.75h-2.25m0-11.177v-.958c0-.568-.422-1.048-.987-1.106a48.554 48.554 0 00-10.026 0 1.106 1.106 0 00-.987 1.106v7.635m12-6.677v6.677m0 4.5v-4.5m0 0h-12"
                />
              </svg>
            </div>
            <div>
              <h2 className="text-base font-extrabold text-slate-900 tracking-tight">
                {isManager ? '订单七步履约调度中心' : '我的配送任务'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {isManager
                  ? '严格顺序流转：打印配货单 → 配货完成 → 指派配送员 → 取货配送 → 送达 → 完成'
                  : '仅显示指派给你的订单，可推进取货、送达与完成'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onToggleNotify && (
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl cn-inset text-xs">
                <button
                  type="button"
                  role="switch"
                  aria-checked={notifyEnabled}
                  onClick={() => {
                    const next = !notifyEnabled;
                    onToggleNotify(next);
                    toast(next ? '已开启订单履约实时弹窗通知' : '已关闭订单履约实时弹窗通知', next ? 'success' : 'info');
                  }}
                  className="inline-flex items-center gap-2 text-slate-700 font-medium"
                >
                  <span className={`w-2 h-2 rounded-full ${notifyEnabled ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                  <span>实时弹窗通知</span>
                  <span
                    className={`w-8 h-4 rounded-full p-0.5 transition flex items-center ${
                      notifyEnabled ? 'bg-sky-600 justify-end' : 'bg-slate-300 justify-start'
                    }`}
                  >
                    <span className="w-3 h-3 rounded-full bg-white shadow" />
                  </span>
                  <span className={`text-[11px] ${notifyEnabled ? 'text-sky-700 font-semibold' : 'text-slate-400'}`}>
                    {notifyEnabled ? '已开启' : '已关闭'}
                  </span>
                </button>
                {notifyEnabled && onToggleSound && (
                  <label className="flex items-center gap-1 pl-2 border-l border-slate-200 text-slate-600 cursor-pointer text-[11px]">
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
            )}
            <input
              value={q}
              onChange={e => setQ(e.target.value)}
              placeholder="搜索订单号、床号、姓名或手机号…"
              className={`${INPUT} w-64`}
            />
          </div>
        </div>

        {/* 内嵌分段流水线筛选槽 */}
        <div className="p-1.5 rounded-xl cn-inset flex flex-wrap gap-1.5">
          {[{ key: 'all', label: '全部订单' }, ...ORDER_STEPS.map(s => ({ key: s.key, label: s.label }))].map(t => {
            const cnt = countOf(t.key);
            const active = status === t.key;
            return (
              <button
                key={t.key}
                onClick={() => setStatus(t.key)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs transition-all duration-150 ${
                  active
                    ? 'bg-sky-600 text-white font-semibold shadow-[0_2px_6px_rgba(11,79,158,0.28)]'
                    : 'bg-white/80 text-slate-600 border border-slate-200/80 hover:bg-white hover:text-slate-900 font-medium'
                }`}
              >
                <span>{t.label}</span>
                <span
                  className={`px-1.5 py-0.2 rounded-md text-[10px] font-bold tabular-nums ${
                    active ? 'bg-white/20 text-white' : cnt > 0 ? 'bg-sky-50 text-sky-700' : 'bg-slate-100 text-slate-400'
                  }`}
                >
                  {cnt}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 订单卡片列表（左侧状态色带 + 三区信息分层） */}
      <div className="space-y-3.5">
        {filtered.map(o => {
          const meta = stepMeta(o.status);
          const stripe = STATUS_STRIPE[o.status] || 'border-l-sky-500';
          const tenantRiders = riders.filter(r => r.departmentIds.includes(o.departmentId));
          const otherRiders = riders.filter(r => !r.departmentIds.includes(o.departmentId));
          return (
            <div
              key={o.id}
              className={`p-4 sm:px-5 rounded-2xl border border-slate-200/90 border-l-4 ${stripe} bg-white hover:border-slate-300 transition space-y-3`}
            >
              {/* Zone 1: 订单身份与主操作栏 */}
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono font-extrabold text-sm text-slate-900 tracking-tight">{o.id}</span>
                  <Tag cls={meta.badge}>{meta.label}</Tag>
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200/80 text-[11px] font-medium text-slate-600">
                    {deliveryModeText(o.deliveryMode)}
                  </span>
                  <span className="text-slate-400 tabular-nums">{o.createdAt}</span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="mr-1 text-right">
                    <span className="text-[11px] text-slate-400 mr-1">实付</span>
                    <span className="text-sm font-extrabold text-slate-900 tabular-nums">{money(o.totalAmount)}</span>
                  </div>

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
                      <button
                        onClick={() => autoAssign(o.id)}
                        className={BTN.primary}
                        title="按在线状态与最低在途负载自动派单（PRD FR-DLV-002）"
                      >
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
                  {o.status === 'pending_payment' && (
                    <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-700 font-semibold">
                      等待用户支付
                    </span>
                  )}
                  {o.status === 'cancelled' && <span className="text-xs text-slate-400">订单已取消</span>}
                  {o.status === 'completed' && isManager && (
                    <button onClick={() => openPrint(o.id)} className={BTN.ghost}>
                      查看配货单存根
                    </button>
                  )}
                </div>
              </div>

              {/* Zone 2: 内嵌三栏履约详情槽 */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs cn-inset p-3.5 rounded-xl">
                <div>
                  <div className="text-[10.5px] font-medium text-slate-400">送达病区与床号</div>
                  <div className="font-bold text-slate-900 mt-0.5">
                    {o.location} · <span className="text-sky-700 font-mono">{o.bedNo}</span>
                  </div>
                </div>
                <div>
                  <div className="text-[10.5px] font-medium text-slate-400">收货人及联系方式</div>
                  <div className="font-semibold text-slate-800 mt-0.5">
                    {o.patientName} · <span className="font-mono text-sky-700">{o.contactPhone}</span>
                  </div>
                </div>
                <div>
                  <div className="text-[10.5px] font-medium text-slate-400">配送负责人与费用构成</div>
                  <div className="text-slate-700 mt-0.5 tabular-nums">
                    {o.riderName ? (
                      <span className="font-semibold text-slate-800 mr-2">骑手：{o.riderName}</span>
                    ) : (
                      <span className="text-slate-400 mr-2">暂未指派骑手</span>
                    )}
                    <span className="text-[11px] text-slate-500">
                      （货款 {money(o.goodsAmount)} + 运费 {money(o.deliveryFee)}）
                    </span>
                  </div>
                </div>

                {/* Zone 3: 商品清单胶囊组 */}
                <div className="md:col-span-3 pt-2.5 border-t border-slate-200/75 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-500 mr-1">商品清单：</span>
                  {o.items.map((it, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-white border border-slate-200/90 text-slate-700 font-medium shadow-[0_1px_1px_rgba(15,23,42,0.03)]"
                    >
                      <span>{it.name}</span>
                      <span className="font-mono font-bold text-sky-700">×{it.qty}</span>
                    </span>
                  ))}
                </div>

                {o.status !== 'pending_payment' && o.status !== 'cancelled' && (
                  <div className="md:col-span-3 pt-2.5 border-t border-slate-200/75 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="font-semibold text-slate-600">订单售后：</span>
                      {o.invoice ? (
                        <Tag
                          cls={
                            o.invoice.status === 'issued'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : o.invoice.status === 'rejected'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-amber-50 text-amber-700 border-amber-200'
                          }
                        >
                          发票：
                          {o.invoice.status === 'issued'
                            ? `已开具 (${o.invoice.invoiceNo})`
                            : o.invoice.status === 'rejected'
                              ? '已驳回'
                              : '待开具'}{' '}
                          · {o.invoice.email}
                        </Tag>
                      ) : (
                        <span className="text-slate-400">未申请发票</span>
                      )}
                      {o.review ? (
                        <Tag cls="bg-amber-50 text-amber-700 border-amber-200">
                          评价：{'★'.repeat(o.review.rating)} {o.review.reply ? '（已回复）' : '（待回复）'}
                        </Tag>
                      ) : (
                        <span className="text-slate-400">暂未评价</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {(!o.invoice || o.invoice.status === 'rejected') && (
                        <button
                          type="button"
                          onClick={() => openInvoiceModal(o)}
                          className="px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-sky-200 bg-white text-sky-700 hover:bg-sky-50 shadow-xs transition"
                        >
                          {o.invoice?.status === 'rejected' ? '重新申请开票' : '申请开具发票'}
                        </button>
                      )}
                      {!o.review && (
                        <button
                          type="button"
                          onClick={() => openReviewModal(o)}
                          className="px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-amber-200 bg-white text-amber-700 hover:bg-amber-50 shadow-xs transition"
                        >
                          评价订单
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}
        {filtered.length === 0 && <Empty text="当前筛选条件下暂无订单记录" />}
      </div>

      {invOrder && (
        <Modal
          title={`申请开具电子发票 · ${invOrder.id}`}
          onClose={() => setInvOrder(null)}
          footer={
            <>
              <button onClick={() => setInvOrder(null)} className={BTN.ghost}>
                取消
              </button>
              <button onClick={submitInvoice} className={BTN.primary}>
                提交开票申请
              </button>
            </>
          }
        >
          <div className="space-y-3 text-xs">
            <div className="p-2.5 rounded-xl bg-sky-50/80 border border-sky-200 text-sky-900">
              可开票金额：<span className="font-bold">{money(invOrder.totalAmount)}</span>（电子发票将发送至所填邮箱）
            </div>
            <div>
              <label className={LABEL}>发票类型</label>
              <div className="flex gap-2">
                {(
                  [
                    ['personal', '个人电子发票'],
                    ['enterprise', '企业增值税普通发票']
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setInvForm(f => ({ ...f, invoiceType: k }))}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition ${
                      invForm.invoiceType === k
                        ? 'bg-sky-600 text-white border-sky-600 shadow-xs'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className={LABEL}>发票抬头 *</label>
              <input
                value={invForm.title}
                onChange={e => setInvForm(f => ({ ...f, title: e.target.value }))}
                className={INPUT}
                placeholder={invForm.invoiceType === 'enterprise' ? '请输入公司全称' : '请输入个人姓名或「个人」'}
              />
            </div>
            {invForm.invoiceType === 'enterprise' && (
              <div>
                <label className={LABEL}>纳税人识别号（税号）*</label>
                <input
                  value={invForm.taxNo}
                  onChange={e => setInvForm(f => ({ ...f, taxNo: e.target.value }))}
                  className={INPUT}
                  placeholder="请输入统一社会信用代码/税号"
                />
              </div>
            )}
            <div>
              <label className={LABEL}>接收电子发票邮箱 *</label>
              <input
                type="email"
                value={invForm.email}
                onChange={e => setInvForm(f => ({ ...f, email: e.target.value }))}
                className={INPUT}
                placeholder="example@email.com"
              />
            </div>
            <div>
              <label className={LABEL}>备注（选填）</label>
              <input
                value={invForm.remark}
                onChange={e => setInvForm(f => ({ ...f, remark: e.target.value }))}
                className={INPUT}
                placeholder="如：开票明细要求等"
              />
            </div>
          </div>
        </Modal>
      )}

      {revOrder && (
        <Modal
          title={`订单评价 · ${revOrder.id}`}
          onClose={() => setRevOrder(null)}
          footer={
            <>
              <button onClick={() => setRevOrder(null)} className={BTN.ghost}>
                取消
              </button>
              <button onClick={submitReview} className={BTN.primary}>
                提交评价
              </button>
            </>
          }
        >
          <div className="space-y-3 text-xs">
            <div>
              <label className={LABEL}>服务评分</label>
              <div className="flex items-center gap-1.5 text-xl">
                {[1, 2, 3, 4, 5].map(n => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setRevForm(f => ({ ...f, rating: n }))}
                    className={n <= revForm.rating ? 'text-amber-500' : 'text-slate-300'}
                  >
                    ★
                  </button>
                ))}
                <span className="text-xs text-slate-500 ml-1">{revForm.rating} 分</span>
              </div>
            </div>
            <div>
              <label className={LABEL}>评价内容 *</label>
              <textarea
                rows={4}
                value={revForm.content}
                onChange={e => setRevForm(f => ({ ...f, content: e.target.value }))}
                className={INPUT}
                placeholder="请分享商品品质、配送时效与服务体验…"
              />
            </div>
          </div>
        </Modal>
      )}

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
          <div className="p-3 rounded-xl cn-inset font-mono text-[11px] text-slate-600 space-y-0.5">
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
          <table className="w-full text-left text-xs border border-slate-200 rounded-xl overflow-hidden">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="py-1.5 px-2.5">商品</th>
                <th className="py-1.5 px-2.5 text-center">数量</th>
                <th className="py-1.5 px-2.5 text-right">小计</th>
              </tr>
            </thead>
            <tbody>
              {printData.items.map((it, i) => (
                <tr key={i}>
                  <td className="py-1.5 px-2.5 border-b border-slate-100">{it.name}</td>
                  <td className="py-1.5 px-2.5 border-b border-slate-100 text-center tabular-nums">{it.qty}</td>
                  <td className="py-1.5 px-2.5 border-b border-slate-100 text-right tabular-nums">{money(it.price * it.qty)}</td>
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
