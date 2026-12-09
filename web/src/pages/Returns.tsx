import { useEffect, useState } from 'react';
import { api, money } from '../api';
import { OrderInvoice, OrderReview, ReturnOrder } from '../types';
import { RETURN_STATUS } from '../theme';
import { BTN, Empty, INPUT, LABEL, Modal, Tag, toast } from '../ui';

const INV_STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: '待开具', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  issued: { label: '已开具', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  rejected: { label: '已驳回', cls: 'bg-rose-50 text-rose-700 border-rose-200' }
};

export default function Returns({ tick, refresh }: { user: { role: string }; config: unknown; tick: number; refresh: () => void }) {
  const [sub, setSub] = useState<'returns' | 'invoices' | 'reviews'>('returns');
  const [list, setList] = useState<ReturnOrder[]>([]);
  const [invoices, setInvoices] = useState<OrderInvoice[]>([]);
  const [reviews, setReviews] = useState<OrderReview[]>([]);

  // 退货审核
  const [approveTarget, setApproveTarget] = useState<ReturnOrder | null>(null);
  const [approveStep, setApproveStep] = useState<1 | 2>(1);
  const [approveReason, setApproveReason] = useState('');

  // 开票处理
  const [invTarget, setInvTarget] = useState<{ item: OrderInvoice; action: 'issue' | 'reject' } | null>(null);
  const [invoiceNo, setInvoiceNo] = useState('');
  const [invoiceUrl, setInvoiceUrl] = useState('');
  const [handleNote, setHandleNote] = useState('');

  // 评价回复
  const [revTarget, setRevTarget] = useState<OrderReview | null>(null);
  const [replyText, setReplyText] = useState('');

  useEffect(() => {
    (async () => {
      const [r1, r2, r3] = await Promise.all([
        api<ReturnOrder[]>('/returns'),
        api<OrderInvoice[]>('/after-sales/invoices'),
        api<OrderReview[]>('/after-sales/reviews')
      ]);
      if (r1.code === 0) setList(r1.data);
      if (r2.code === 0) setInvoices(r2.data);
      if (r3.code === 0) setReviews(r3.data);
    })();
  }, [tick]);

  const act = async (id: string, path: string, okMsg: string) => {
    const j = await api(`/returns/${id}/${path}`, { method: 'POST', body: {} });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(okMsg, 'success');
    setApproveTarget(null);
    refresh();
  };

  const openApprove = (r: ReturnOrder) => {
    setApproveTarget(r);
    setApproveStep(1);
    setApproveReason('');
  };

  const approve = async () => {
    if (!approveTarget) return;
    if (!approveReason.trim()) {
      toast('请填写退款审核原因（必填）', 'error');
      return;
    }
    const j = await api(`/returns/${approveTarget.id}/approve`, {
      method: 'POST',
      body: { approveReason: approveReason.trim() }
    });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`已发起原路退款 ${money(approveTarget.refundAmount)}`, 'success');
    setApproveTarget(null);
    refresh();
  };

  const openInvoiceHandle = (item: OrderInvoice, action: 'issue' | 'reject') => {
    setInvTarget({ item, action });
    setInvoiceNo(action === 'issue' ? `INV${Date.now().toString().slice(-8)}` : '');
    setInvoiceUrl('');
    setHandleNote('');
  };

  const submitInvoiceHandle = async () => {
    if (!invTarget) return;
    const { item, action } = invTarget;
    if (action === 'issue' && !invoiceNo.trim()) {
      toast('请填写发票号码', 'error');
      return;
    }
    if (action === 'reject' && !handleNote.trim()) {
      toast('请填写驳回原因', 'error');
      return;
    }
    const j = await api(`/after-sales/invoices/${item.id}/handle`, {
      method: 'POST',
      body: {
        action,
        invoiceNo: invoiceNo.trim(),
        invoiceUrl: invoiceUrl.trim(),
        handleNote: handleNote.trim()
      }
    });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(action === 'issue' ? `已确认开票并发送至 ${item.email}` : '已驳回该开票申请', 'success');
    setInvTarget(null);
    refresh();
  };

  const openReply = (rv: OrderReview) => {
    setRevTarget(rv);
    setReplyText(rv.reply || '');
  };

  const submitReply = async () => {
    if (!revTarget) return;
    if (!replyText.trim()) {
      toast('请填写回复内容', 'error');
      return;
    }
    const j = await api(`/after-sales/reviews/${revTarget.id}/reply`, {
      method: 'POST',
      body: { reply: replyText.trim() }
    });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast('评价回复已保存', 'success');
    setRevTarget(null);
    refresh();
  };

  const toggleReviewStatus = async (rv: OrderReview) => {
    const next = rv.status === 'hidden' ? 'published' : 'hidden';
    const j = await api(`/after-sales/reviews/${rv.id}/reply`, {
      method: 'POST',
      body: { status: next }
    });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(next === 'hidden' ? '评价已隐藏' : '评价已恢复展示', 'info');
    refresh();
  };

  const pendingInvCnt = invoices.filter(i => i.status === 'pending').length;

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">订单售后处理中心（退货退款 / 电子发票 / 评价回复）</h2>
          <p className="text-xs text-slate-500 mt-0.5">统一处理退货原路退款、用户电子发票开具申请与订单评价回复，全部操作写入审计日志</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {[
            { k: 'returns', label: `退货退款审核（${list.length}）` },
            { k: 'invoices', label: `发票开具处理（${invoices.length}${pendingInvCnt ? ` · 待办 ${pendingInvCnt}` : ''}）` },
            { k: 'reviews', label: `订单评价管理（${reviews.length}）` }
          ].map(t => (
            <button
              key={t.k}
              onClick={() => setSub(t.k as typeof sub)}
              className={sub === t.k ? BTN.primary : BTN.ghost}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* ===== 1. 退货退款审核 ===== */}
      {sub === 'returns' && (
        <div className="space-y-3">
          {list.map(r => {
            const st = RETURN_STATUS[r.status] || RETURN_STATUS.pending;
            return (
              <div key={r.id} className="p-4 rounded-xl border border-slate-200 bg-white space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono font-bold text-slate-900">{r.id}</span>
                    <span className="text-slate-400">关联订单：{r.orderId}</span>
                    <Tag cls={st.cls}>{st.label}</Tag>
                  </div>
                  <div className="flex items-center gap-2">
                    {r.status === 'pending' && (
                      <>
                        <button onClick={() => openApprove(r)} className={BTN.success}>
                          同意退货并发起原路退款
                        </button>
                        <button
                          onClick={() => act(r.id, 'reject', `退货单 ${r.id} 已驳回`)}
                          className="px-3 py-1.5 text-xs font-medium bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 rounded-lg"
                        >
                          驳回申请
                        </button>
                      </>
                    )}
                    {r.status === 'refund_processing' && (
                      <button
                        onClick={() => act(r.id, 'callback-success', `渠道回调成功：${money(r.refundAmount)} 已原路退回`)}
                        className={BTN.primary}
                      >
                        模拟支付渠道异步回调到账
                      </button>
                    )}
                    {r.status === 'refund_failed' && (
                      <button onClick={() => act(r.id, 'retry', '已用原幂等单号重新发起原路退款')} className={BTN.amber}>
                        原幂等单号重新发起退款
                      </button>
                    )}
                    {['refund_succeeded', 'rejected'].includes(r.status) && (
                      <span className="text-xs text-slate-400">财务与库存已闭环归档</span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="space-y-1">
                    <div className="font-semibold text-slate-800">
                      {r.productName} × {r.qty} ·{' '}
                      <span className="text-rose-600 font-bold tabular-nums">原路应退：{money(r.refundAmount)}</span>
                    </div>
                    <div className="text-slate-500">
                      病区床号：{r.location} · {r.bedNo}（{r.patientName} · {r.contactPhone}）
                    </div>
                    <div className="text-slate-600">退货原因：{r.reason}</div>
                    {r.includeDeliveryFee && <div className="text-slate-500">含退还院内配送费</div>}
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/80 text-[11px] space-y-1 font-mono text-slate-600">
                    <div>原支付渠道：{r.payChannel || '-'}</div>
                    <div>原交易单号：{r.transactionId || '-'}</div>
                    <div>退款去向：{r.receivedAccount || '原支付账户'}</div>
                    {r.outRefundNo && <div>商户退款单号：{r.outRefundNo}</div>}
                    {r.channelRefundId && <div className="text-emerald-700">渠道退款流水：{r.channelRefundId}</div>}
                    {r.failReason && <div className="text-rose-600">失败原因：{r.failReason}</div>}
                  </div>
                </div>
              </div>
            );
          })}
          {list.length === 0 && <Empty text="暂无退货退款申请记录" />}
        </div>
      )}

      {/* ===== 2. 发票开具处理 ===== */}
      {sub === 'invoices' && (
        <div className="space-y-3">
          {invoices.map(inv => {
            const st = INV_STATUS[inv.status] || INV_STATUS.pending;
            return (
              <div key={inv.id} className="p-4 rounded-xl border border-slate-200 bg-white space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono font-bold text-slate-900">{inv.orderId}</span>
                    <Tag cls={st.cls}>{st.label}</Tag>
                    <Tag cls="bg-slate-100 text-slate-600 border-slate-200">
                      {inv.invoiceType === 'enterprise' ? '企业增值税普通发票' : '个人电子发票'}
                    </Tag>
                    <span className="text-slate-400">申请时间：{inv.createdAt}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {inv.status === 'pending' && (
                      <>
                        <button onClick={() => openInvoiceHandle(inv, 'issue')} className={BTN.success}>
                          确认开具发票
                        </button>
                        <button
                          onClick={() => openInvoiceHandle(inv, 'reject')}
                          className="px-3 py-1.5 text-xs font-medium bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 rounded-lg"
                        >
                          驳回申请
                        </button>
                      </>
                    )}
                    {inv.status !== 'pending' && (
                      <span className="text-xs text-slate-400">
                        处理人：{inv.handledBy || '-'} · {inv.handledAt || '-'}
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="space-y-1">
                    <div className="font-semibold text-slate-800">
                      发票抬头：{inv.title} ·{' '}
                      <span className="text-sky-700 font-bold tabular-nums">开票金额：{money(inv.amount)}</span>
                    </div>
                    {inv.taxNo && <div className="text-slate-600 font-mono">纳税人识别号：{inv.taxNo}</div>}
                    <div className="text-slate-600">
                      接收邮箱：<span className="font-mono font-semibold text-slate-800">{inv.email}</span>
                    </div>
                    <div className="text-slate-500">
                      订单归属：{inv.location || '-'} {inv.bedNo ? `· ${inv.bedNo}` : ''}（{inv.patientName || '-'} · {inv.contactPhone || '-'}）
                    </div>
                    {inv.remark && <div className="text-slate-500">用户备注：{inv.remark}</div>}
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/80 text-[11px] space-y-1 text-slate-600">
                    <div>开票单号：<span className="font-mono">{inv.id}</span></div>
                    {inv.invoiceNo && <div className="text-emerald-700 font-semibold font-mono">电子发票号：{inv.invoiceNo}</div>}
                    {inv.invoiceUrl && (
                      <div className="truncate">
                        电子票链接：<a href={inv.invoiceUrl} target="_blank" rel="noreferrer" className="text-sky-600 underline">{inv.invoiceUrl}</a>
                      </div>
                    )}
                    {inv.handleNote && (
                      <div className={inv.status === 'rejected' ? 'text-rose-600' : 'text-slate-600'}>
                        处理备注：{inv.handleNote}
                      </div>
                    )}
                    {inv.status === 'pending' && <div className="text-amber-700">等待财务/平台开具电子发票并发送至用户邮箱</div>}
                  </div>
                </div>
              </div>
            );
          })}
          {invoices.length === 0 && <Empty text="暂无电子发票开具申请" />}
        </div>
      )}

      {/* ===== 3. 订单评价管理 ===== */}
      {sub === 'reviews' && (
        <div className="space-y-3">
          {reviews.map(rv => (
            <div key={rv.id} className="p-4 rounded-xl border border-slate-200 bg-white space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono font-bold text-slate-900">{rv.orderId}</span>
                  <span className="text-amber-500 font-bold tracking-wider">
                    {'★'.repeat(rv.rating)}{'☆'.repeat(Math.max(0, 5 - rv.rating))}
                  </span>
                  <Tag cls={rv.status === 'hidden' ? 'bg-slate-100 text-slate-500 border-slate-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}>
                    {rv.status === 'hidden' ? '已隐藏' : '已展示'}
                  </Tag>
                  <span className="text-slate-400">{rv.createdAt}</span>
                </div>
                <div className="flex items-center gap-2">
                  <button onClick={() => openReply(rv)} className={BTN.primary}>
                    {rv.reply ? '修改回复' : '回复评价'}
                  </button>
                  <button onClick={() => toggleReviewStatus(rv)} className={BTN.ghost}>
                    {rv.status === 'hidden' ? '恢复展示' : '隐藏'}
                  </button>
                </div>
              </div>
              <div className="text-xs text-slate-500">
                评价人：{rv.patientName || '患者'} {rv.contactPhone ? `（${rv.contactPhone}）` : ''} · {rv.location || '-'} {rv.bedNo || ''}
              </div>
              <div className="text-xs text-slate-800 bg-slate-50 p-3 rounded-lg border border-slate-100 leading-relaxed">
                {rv.content}
              </div>
              {rv.reply && (
                <div className="text-xs text-sky-900 bg-sky-50/70 p-2.5 rounded-lg border border-sky-100">
                  <span className="font-semibold text-sky-700">平台/商家回复（{rv.repliedBy} · {rv.repliedAt}）：</span>
                  {rv.reply}
                </div>
              )}
            </div>
          ))}
          {reviews.length === 0 && <Empty text="暂无用户订单评价" />}
        </div>
      )}

      {/* 退款二次确认弹窗 */}
      {approveTarget && (
        <Modal
          title={approveStep === 1 ? '同意退货并发起原路退款（第 1/2 步）' : '资金操作二次确认（第 2/2 步）'}
          onClose={() => setApproveTarget(null)}
          footer={
            <>
              <button onClick={() => setApproveTarget(null)} className={BTN.ghost}>
                取消
              </button>
              {approveStep === 1 ? (
                <button
                  onClick={() => {
                    if (!approveReason.trim()) {
                      toast('请先填写退款审核原因', 'error');
                      return;
                    }
                    setApproveStep(2);
                  }}
                  className={BTN.amber}
                >
                  下一步：二次确认
                </button>
              ) : (
                <>
                  <button onClick={() => setApproveStep(1)} className={BTN.ghost}>
                    返回修改
                  </button>
                  <button onClick={approve} className={BTN.success}>
                    确认发起原路退款
                  </button>
                </>
              )}
            </>
          }
        >
          <div className="space-y-3 text-xs">
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 space-y-1">
              <div className="font-semibold">
                退货单 {approveTarget.id} · 关联订单 {approveTarget.orderId}
              </div>
              <div>
                商品：{approveTarget.productName} × {approveTarget.qty} · 原路退款金额：
                <span className="font-bold text-rose-600">{money(approveTarget.refundAmount)}</span>
              </div>
              <div>退回账户：{approveTarget.receivedAccount || '原支付账户'}</div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">审核原因（必填，将写入审计日志）</label>
              <textarea
                value={approveReason}
                onChange={e => setApproveReason(e.target.value)}
                disabled={approveStep === 2}
                rows={3}
                placeholder="例如：核实患者临时出院，商品未拆封，同意原路退款"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>
            {approveStep === 2 && (
              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-medium">
                请再次核对退款金额 {money(approveTarget.refundAmount)} 及原路退回账户，确认后将立即调用退款并回补库存。
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* 开票处理弹窗 */}
      {invTarget && (
        <Modal
          title={invTarget.action === 'issue' ? '确认开具电子发票' : '驳回开票申请'}
          onClose={() => setInvTarget(null)}
          footer={
            <>
              <button onClick={() => setInvTarget(null)} className={BTN.ghost}>
                取消
              </button>
              <button
                onClick={submitInvoiceHandle}
                className={invTarget.action === 'issue' ? BTN.success : BTN.danger}
              >
                {invTarget.action === 'issue' ? '确认开票并发送邮箱' : '确认驳回'}
              </button>
            </>
          }
        >
          <div className="space-y-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
              <div className="font-semibold text-slate-800">
                订单 {invTarget.item.orderId} · 金额 {money(invTarget.item.amount)}
              </div>
              <div>抬头：{invTarget.item.title}{invTarget.item.taxNo ? `（税号：${invTarget.item.taxNo}）` : ''}</div>
              <div>接收邮箱：<span className="font-mono">{invTarget.item.email}</span></div>
            </div>
            {invTarget.action === 'issue' ? (
              <>
                <div>
                  <label className={LABEL}>电子发票号码 *</label>
                  <input value={invoiceNo} onChange={e => setInvoiceNo(e.target.value)} className={INPUT} placeholder="请输入发票号码" />
                </div>
                <div>
                  <label className={LABEL}>电子发票下载链接（选填）</label>
                  <input value={invoiceUrl} onChange={e => setInvoiceUrl(e.target.value)} className={INPUT} placeholder="https://..." />
                </div>
                <div>
                  <label className={LABEL}>开票说明（选填）</label>
                  <input value={handleNote} onChange={e => setHandleNote(e.target.value)} className={INPUT} placeholder="如：电子发票已发至预留邮箱" />
                </div>
              </>
            ) : (
              <div>
                <label className={LABEL}>驳回原因 *</label>
                <textarea
                  value={handleNote}
                  onChange={e => setHandleNote(e.target.value)}
                  rows={3}
                  className={INPUT}
                  placeholder="请说明驳回原因，例如：税号格式有误，请核对后重新提交"
                />
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* 评价回复弹窗 */}
      {revTarget && (
        <Modal
          title={`回复订单评价 · ${revTarget.orderId}`}
          onClose={() => setRevTarget(null)}
          footer={
            <>
              <button onClick={() => setRevTarget(null)} className={BTN.ghost}>
                取消
              </button>
              <button onClick={submitReply} className={BTN.primary}>
                提交回复
              </button>
            </>
          }
        >
          <div className="space-y-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
              <div className="text-amber-500 font-bold">{'★'.repeat(revTarget.rating)}{'☆'.repeat(Math.max(0, 5 - revTarget.rating))}</div>
              <div className="text-slate-700">{revTarget.content}</div>
            </div>
            <div>
              <label className={LABEL}>平台/商家回复内容 *</label>
              <textarea
                value={replyText}
                onChange={e => setReplyText(e.target.value)}
                rows={3}
                className={INPUT}
                placeholder="感谢您的反馈，我们将持续优化院内配送服务体验。"
              />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
