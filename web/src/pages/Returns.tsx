import { useEffect, useState } from 'react';
import { api, money } from '../api';
import { ReturnOrder } from '../types';
import { RETURN_STATUS } from '../theme';
import { BTN, Empty, Modal, Tag, toast } from '../ui';

export default function Returns({ tick, refresh }: {
  user: { role: string }; config: unknown; tick: number; refresh: () => void;
}) {
  const [list, setList] = useState<ReturnOrder[]>([]);
  const [approveTarget, setApproveTarget] = useState<ReturnOrder | null>(null);

  useEffect(() => {
    (async () => {
      const j = await api<ReturnOrder[]>('/returns');
      if (j.code === 0) setList(j.data);
    })();
  }, [tick]);

  const act = async (id: string, path: string, okMsg: string) => {
    const j = await api(`/returns/${id}/${path}`, { method: 'POST', body: {} });
    if (j.code !== 0) { toast(j.message, 'error'); return; }
    toast(okMsg, 'success');
    setApproveTarget(null);
    refresh();
  };

  return (
    <div className="space-y-4 animate-fade-in">
      <div>
        <h2 className="text-base font-bold text-slate-900">退货与款项原路退回审核中心</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          按原正向支付交易流水号发起原路退款，资金直达患者原支付账户，并自动回补商品库存
        </p>
      </div>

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
                      <button onClick={() => setApproveTarget(r)} className={BTN.success}>同意退货并发起原路退款</button>
                      <button onClick={() => act(r.id, 'reject', `退货单 ${r.id} 已驳回`)} className="px-3 py-1.5 text-xs font-medium bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 rounded-lg">驳回申请</button>
                    </>
                  )}
                  {r.status === 'refund_processing' && (
                    <button onClick={() => act(r.id, 'callback-success', `渠道回调成功：${money(r.refundAmount)} 已原路退回`)} className={BTN.primary}>
                      模拟支付渠道异步回调到账
                    </button>
                  )}
                  {r.status === 'refund_failed' && (
                    <button onClick={() => act(r.id, 'retry', '已用原幂等单号重新发起原路退款')} className={BTN.amber}>原幂等单号重新发起退款</button>
                  )}
                  {['refund_succeeded', 'rejected'].includes(r.status) && (
                    <span className="text-xs text-slate-400">财务与库存已闭环归档</span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="space-y-1">
                  <div className="font-semibold text-slate-800">
                    {r.productName} × {r.qty} · <span className="text-rose-600 font-bold tabular-nums">原路应退：{money(r.refundAmount)}</span>
                  </div>
                  <div className="text-slate-500">病区床号：{r.location} · {r.bedNo}（{r.patientName} · {r.contactPhone}）</div>
                  <div className="text-slate-600">退货原因：{r.reason}</div>
                  {r.includeDeliveryFee && <div className="text-slate-500">含退还院内配送费</div>}
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/80 text-[11px] space-y-1 font-mono text-slate-600">
                  <div>收单通道：{r.payChannel || '-'}</div>
                  <div>原支付单号：{r.transactionId || '-'}</div>
                  {r.outRefundNo && <div>商户退款单号：<span className="text-sky-700 font-semibold">{r.outRefundNo}</span></div>}
                  {r.channelRefundId && <div>渠道退款单号：{r.channelRefundId}</div>}
                  {r.status === 'refund_succeeded' && (
                    <div className="text-emerald-700 font-sans font-semibold">
                      已原路退回至【{r.receivedAccount}】 · 到账：{r.refundedAt}
                    </div>
                  )}
                  {r.status === 'refund_failed' && r.failReason && (
                    <div className="text-rose-600 font-sans font-semibold">失败原因：{r.failReason}</div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        {list.length === 0 && <Empty text="当前管辖范围内暂无退货申请" />}
      </div>

      {approveTarget && (
        <Modal
          title="同意退货并发起原路退款"
          onClose={() => setApproveTarget(null)}
          footer={<>
            <button onClick={() => setApproveTarget(null)} className={BTN.ghost}>取消</button>
            <button onClick={() => act(approveTarget.id, 'approve', `已发起原路退款 ${money(approveTarget.refundAmount)}`)} className={BTN.success}>
              确认同意并发起原路退款
            </button>
          </>}
        >
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
            <div>退货单：<span className="font-mono font-semibold">{approveTarget.id}</span> · 关联订单：{approveTarget.orderId}</div>
            <div>退货商品：{approveTarget.productName} × {approveTarget.qty}</div>
            <div>原路应退金额：<span className="font-bold text-rose-600 tabular-nums">{money(approveTarget.refundAmount)}</span></div>
            <div>原正向支付单号：{approveTarget.transactionId || '-'}</div>
            <div>退款去向账户：{approveTarget.receivedAccount}</div>
          </div>
          <div className="text-[11px] text-slate-500">
            确认后将按原正向交易流水号发起原路退款，并自动回补商品库存；实际到账以支付渠道异步回调为准。
          </div>
        </Modal>
      )}
    </div>
  );
}
