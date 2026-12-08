import { useEffect, useState } from 'react';
import { api, money } from '../api';
import { ServiceBooking, ServiceOrder, ServiceVisit } from '../types';
import { BTN, CARD, Empty, INPUT, LABEL, Modal, Tag, toast } from '../ui';

const FLOW: Record<string, { label: string; cls: string }> = {
  pending_payment: { label: '待支付', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  pending_activate: { label: '待开通', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  pending_booking: { label: '待预约', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  in_service: { label: '服务中', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  completed: { label: '已完成', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
};

/** 服务包履约：待付款 → 待开通 → 待预约 → 服务中 → 已完成（评审文档 12） */
export default function ServiceOrders({ tick, refresh }: { user: { role: string }; config: unknown; tick: number; refresh: () => void }) {
  const [orders, setOrders] = useState<ServiceOrder[]>([]);
  const [bookings, setBookings] = useState<ServiceBooking[]>([]);
  const [visits, setVisits] = useState<ServiceVisit[]>([]);
  const [visitForm, setVisitForm] = useState<ServiceOrder | null>(null);
  const [content, setContent] = useState('');
  const [complete, setComplete] = useState(false);

  const load = () => {
    api<ServiceOrder[]>('/service/orders').then(j => j.code === 0 && setOrders(j.data));
    api<ServiceBooking[]>('/service/bookings').then(j => j.code === 0 && setBookings(j.data));
    api<ServiceVisit[]>('/service/visits').then(j => j.code === 0 && setVisits(j.data));
  };
  useEffect(load, [tick]);

  const act = async (path: string, method: string, body: unknown, msg: string) => {
    const j = await api(path, { method, body });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(msg, 'success');
    refresh();
    load();
  };

  return (
    <div className="space-y-5 animate-fade-in">
      <div>
        <h2 className="text-base font-bold text-slate-900">服务包履约中心</h2>
        <p className="text-xs text-slate-500 mt-0.5">服务订单状态机：待付款 → 待开通 → 待预约 → 服务中 → 已完成（可含多次随访）</p>
      </div>

      <div className={CARD + ' overflow-x-auto'}>
        <h3 className="text-sm font-bold text-slate-800 mb-3">服务订单</h3>
        <table className="w-full text-xs min-w-[900px]">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              {['订单号', '患者 / 病区', '金额', '状态', '预约', '随访', '知情同意', '操作'].map(h => (
                <th key={h} className="text-left px-3 py-2 border-b border-slate-200">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {orders.map(o => {
              const st = FLOW[o.serviceStatus || o.status] || FLOW.pending_payment;
              return (
                <tr key={o.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2 border-b border-slate-100 font-mono font-semibold">{o.id}</td>
                  <td className="px-3 py-2 border-b border-slate-100">
                    {o.patientName} · {o.location} · {o.bedNo}
                  </td>
                  <td className="px-3 py-2 border-b border-slate-100 tabular-nums">{money(o.totalAmount)}</td>
                  <td className="px-3 py-2 border-b border-slate-100">
                    <Tag cls={st.cls}>{st.label}</Tag>
                  </td>
                  <td className="px-3 py-2 border-b border-slate-100 tabular-nums">{o.bookings.length} 次</td>
                  <td className="px-3 py-2 border-b border-slate-100 tabular-nums">{o.visitCount} 次</td>
                  <td className="px-3 py-2 border-b border-slate-100">{o.agreementSigned ? '已签署' : '未签署'}</td>
                  <td className="px-3 py-2 border-b border-slate-100 space-x-1.5">
                    {o.serviceStatus === 'pending_activate' && (
                      <button onClick={() => act(`/service/orders/${o.id}/activate`, 'POST', {}, '服务已开通')} className={BTN.primary}>
                        开通服务
                      </button>
                    )}
                    <button
                      onClick={() => {
                        setVisitForm(o);
                        setContent('');
                        setComplete(false);
                      }}
                      className={BTN.ghost}
                    >
                      记随访
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {orders.length === 0 && <Empty text="暂无服务订单；患者购买「居家管理」类服务包后显示在此" />}
      </div>

      <div className={CARD + ' overflow-x-auto'}>
        <h3 className="text-sm font-bold text-slate-800 mb-3">预约排期</h3>
        <table className="w-full text-xs min-w-[760px]">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              {['订单号', '服务日期', '时间', '服务人员', '地址', '状态'].map(h => (
                <th key={h} className="text-left px-3 py-2 border-b border-slate-200">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {bookings.map(b => (
              <tr key={b.id}>
                <td className="px-3 py-2 border-b border-slate-100 font-mono">{b.orderId}</td>
                <td className="px-3 py-2 border-b border-slate-100">{b.serviceDate}</td>
                <td className="px-3 py-2 border-b border-slate-100">{b.serviceTime}</td>
                <td className="px-3 py-2 border-b border-slate-100">{b.staffName || '待分配'}</td>
                <td className="px-3 py-2 border-b border-slate-100">{b.address}</td>
                <td className="px-3 py-2 border-b border-slate-100">
                  <Tag
                    cls={
                      b.status === 'completed'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-sky-50 text-sky-700 border-sky-200'
                    }
                  >
                    {b.status === 'completed' ? '已完成' : b.status === 'confirmed' ? '已确认' : '待确认'}
                  </Tag>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {bookings.length === 0 && <Empty text="暂无预约记录" />}
      </div>

      <div className={CARD + ' overflow-x-auto'}>
        <h3 className="text-sm font-bold text-slate-800 mb-3">随访记录</h3>
        <table className="w-full text-xs min-w-[720px]">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              {['订单号', '随访日期', '内容', '服务人员', '下次计划'].map(h => (
                <th key={h} className="text-left px-3 py-2 border-b border-slate-200">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visits.map(v => (
              <tr key={v.id}>
                <td className="px-3 py-2 border-b border-slate-100 font-mono">{v.orderId}</td>
                <td className="px-3 py-2 border-b border-slate-100">{v.visitDate}</td>
                <td className="px-3 py-2 border-b border-slate-100">{v.content}</td>
                <td className="px-3 py-2 border-b border-slate-100">{v.staffName}</td>
                <td className="px-3 py-2 border-b border-slate-100">{v.nextPlan || '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {visits.length === 0 && <Empty text="暂无随访记录" />}
      </div>

      <div className="p-3 rounded-lg border border-rose-200 bg-rose-50 text-[11px] text-rose-800 leading-relaxed">
        <strong>合规边界：</strong>
        服务包必须明确不替代诊疗；涉及上门护理、康复指导需资质与人员备案；必须有知情同意与服务协议并留痕；不得使用「包治」「疗效保证」等表述。
      </div>

      {visitForm && (
        <Modal
          title={`记录随访 · ${visitForm.id}`}
          onClose={() => setVisitForm(null)}
          footer={
            <>
              <button onClick={() => setVisitForm(null)} className={BTN.ghost}>
                取消
              </button>
              <button
                onClick={() =>
                  act(
                    '/service/visits',
                    'POST',
                    { orderId: visitForm.id, content, complete },
                    complete ? '随访已记录，服务完成' : '随访已记录'
                  )
                }
                className={BTN.primary}
              >
                保存随访
              </button>
            </>
          }
        >
          <div>
            <label className={LABEL}>随访内容</label>
            <textarea
              rows={3}
              value={content}
              onChange={e => setContent(e.target.value)}
              placeholder="如：术后康复指导完成，患者情况稳定"
              className={`${INPUT} leading-relaxed`}
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input type="checkbox" checked={complete} onChange={e => setComplete(e.target.checked)} className="w-4 h-4" />
            本次随访后标记服务完成
          </label>
        </Modal>
      )}
    </div>
  );
}
