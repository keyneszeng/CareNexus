import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { LoginLogItem, OrderExceptionItem, RiderManageItem } from '../types';
import { BTN, CARD, Empty, INPUT, LABEL, Modal, Tag, toast } from '../ui';

const EXC_TYPE: Record<string, string> = {
  out_of_stock: '缺货',
  wrong_item: '错发',
  damaged: '破损',
  lost: '丢件',
  overdue: '超时未达'
};

export default function RiderManage({ user, tick }: { user?: { role: string }; tick: number }) {
  const canViewLogins = user?.role === 'platform_admin' || user?.role === 'hospital_admin';
  const [sub, setSub] = useState<'riders' | 'exceptions' | 'logins'>('riders');
  const [riders, setRiders] = useState<RiderManageItem[]>([]);
  const [exceptions, setExceptions] = useState<OrderExceptionItem[]>([]);
  const [logins, setLogins] = useState<LoginLogItem[]>([]);

  const [shiftTarget, setShiftTarget] = useState<RiderManageItem | null>(null);
  const [shiftForm, setShiftForm] = useState({ shiftSlot: '08:00-20:00', onlineStatus: 'online', maxLoad: '10', note: '' });

  const [excModal, setExcModal] = useState(false);
  const [excForm, setExcForm] = useState({
    orderId: '',
    exceptionType: 'overdue',
    responsibility: 'rider',
    resolution: 'refund',
    compensationAmount: '0',
    note: ''
  });

  const load = async () => {
    const [r1, r2, r3] = await Promise.all([
      api<RiderManageItem[]>('/riders/manage'),
      api<OrderExceptionItem[]>('/order-exceptions'),
      canViewLogins ? api<LoginLogItem[]>('/login-logs') : Promise.resolve({ code: -1, data: [] as LoginLogItem[], message: '' })
    ]);
    if (r1.code === 0) setRiders(r1.data);
    if (r2.code === 0) setExceptions(r2.data);
    if (canViewLogins && r3.code === 0) setLogins(r3.data);
  };

  useEffect(() => {
    load();
  }, [tick]);

  const saveShift = async () => {
    if (!shiftTarget) return;
    const j = await api('/riders/shifts', {
      method: 'POST',
      body: {
        riderId: shiftTarget.id,
        shiftSlot: shiftForm.shiftSlot,
        onlineStatus: shiftForm.onlineStatus,
        maxLoad: parseInt(shiftForm.maxLoad, 10) || 10,
        note: shiftForm.note
      }
    });
    if (j.code !== 0) return toast(j.message, 'error');
    toast('排班与负载上限已更新', 'success');
    setShiftTarget(null);
    load();
  };

  const createException = async () => {
    const j = await api('/order-exceptions', {
      method: 'POST',
      body: { ...excForm, compensationAmount: Number(excForm.compensationAmount) || 0 }
    });
    if (j.code !== 0) return toast(j.message, 'error');
    toast('异常订单工单已登记', 'success');
    setExcModal(false);
    setExcForm({ orderId: '', exceptionType: 'overdue', responsibility: 'rider', resolution: 'refund', compensationAmount: '0', note: '' });
    load();
  };

  const resolveExc = async (id: string) => {
    const j = await api(`/order-exceptions/${id}`, { method: 'PATCH', body: { status: 'resolved' } });
    if (j.code !== 0) return toast(j.message, 'error');
    toast('异常工单已办结', 'success');
    load();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {[
          { k: 'riders', label: `配送员排班与考核（${riders.length}）` },
          { k: 'exceptions', label: `异常订单工单与赔付（${exceptions.length}）` },
          ...(canViewLogins ? [{ k: 'logins', label: `登录安全审计日志（${logins.length}）` }] : [])
        ].map(t => (
          <button key={t.k} onClick={() => setSub(t.k as typeof sub)} className={sub === t.k ? BTN.primary : BTN.ghost}>
            {t.label}
          </button>
        ))}
      </div>

      {sub === 'riders' && (
        <div className={CARD + ' space-y-3'}>
          <div>
            <h3 className="text-sm font-bold text-slate-900">配送员档案、排班负载与时效考核（PRD 4.20）</h3>
            <p className="text-xs text-slate-500 mt-0.5">实时查看配送员在途负载、排班班次、平均配送时长、准时率（≤45分钟）与异常单数。</p>
          </div>
          {!riders.length ? (
            <Empty text="当前租户暂无配送员档案" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-slate-500">
                    <th className="py-2 pr-3">配送员</th>
                    <th className="py-2 pr-3">班次 / 状态</th>
                    <th className="py-2 pr-3">实时负载</th>
                    <th className="py-2 pr-3">累计送达 / 均时</th>
                    <th className="py-2 pr-3">准时率 / 异常</th>
                    <th className="py-2 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {riders.map(r => (
                    <tr key={r.id}>
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-slate-800">{r.name}</div>
                        <div className="text-[11px] text-slate-400">{r.phone}</div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div>{r.shiftSlot}</div>
                        <Tag cls={r.onlineStatus === 'online' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'}>
                          {r.onlineStatus === 'online' ? '在线接单' : r.onlineStatus === 'busy' ? '繁忙' : '休班'}
                        </Tag>
                      </td>
                      <td className="py-2.5 pr-3 font-semibold tabular-nums">{r.activeLoad} / {r.maxLoad} 单</td>
                      <td className="py-2.5 pr-3 tabular-nums">{r.deliveredCount} 单 · 均 {r.avgDeliveryMin} 分钟</td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        <span className="text-emerald-700 font-semibold">{r.onTimeRate}%</span> · 异常 {r.exceptionCount}
                      </td>
                      <td className="py-2.5 text-right">
                        <button
                          onClick={() => {
                            setShiftTarget(r);
                            setShiftForm({ shiftSlot: r.shiftSlot, onlineStatus: r.onlineStatus, maxLoad: String(r.maxLoad), note: '' });
                          }}
                          className={BTN.ghost}
                        >
                          调整排班
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {sub === 'exceptions' && (
        <div className={CARD + ' space-y-3'}>
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">异常订单工单与赔付留痕（PRD 第 12 章）</h3>
              <p className="text-xs text-slate-500 mt-0.5">覆盖缺货、错发、破损、丢件、超时五类异常，记录定责、处置方案与赔付金额。</p>
            </div>
            <button onClick={() => setExcModal(true)} className={BTN.primary}>+ 登记异常工单</button>
          </div>
          {!exceptions.length ? (
            <Empty text="暂无异常订单工单" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-slate-500">
                    <th className="py-2 pr-3">订单号 / 患者</th>
                    <th className="py-2 pr-3">异常类型 / 定责</th>
                    <th className="py-2 pr-3">处置方案 / 赔付</th>
                    <th className="py-2 pr-3">状态</th>
                    <th className="py-2 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {exceptions.map(e => (
                    <tr key={e.id}>
                      <td className="py-2.5 pr-3">
                        <div className="font-mono font-semibold">{e.orderId}</div>
                        <div className="text-[11px] text-slate-400">{e.patientName} · {e.bedNo}</div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <Tag cls="bg-rose-50 text-rose-700 border-rose-200">{EXC_TYPE[e.exceptionType] || e.exceptionType}</Tag>
                        <span className="ml-1.5 text-slate-500">责任：{e.responsibility}</span>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div>{e.resolution} · 赔付 ¥{e.compensationAmount.toFixed(2)}</div>
                        {e.note && <div className="text-[11px] text-slate-400">{e.note}</div>}
                      </td>
                      <td className="py-2.5 pr-3">
                        <Tag cls={e.status === 'resolved' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'}>
                          {e.status === 'resolved' ? '已办结' : '处理中'}
                        </Tag>
                      </td>
                      <td className="py-2.5 text-right">
                        {e.status !== 'resolved' && (
                          <button onClick={() => resolveExc(e.id)} className={BTN.success}>标记办结</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {sub === 'logins' && (
        <div className={CARD + ' space-y-3'}>
          <div>
            <h3 className="text-sm font-bold text-slate-900">账号登录安全审计日志（PRD FR-SEC-002）</h3>
            <p className="text-xs text-slate-500 mt-0.5">完整记录管理端与骑手端登录成败、来源 IP 与客户端信息。</p>
          </div>
          {!logins.length ? (
            <Empty text="暂无登录日志" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-slate-500">
                    <th className="py-2 pr-3">时间</th>
                    <th className="py-2 pr-3">手机号 / 角色</th>
                    <th className="py-2 pr-3">结果</th>
                    <th className="py-2 pr-3">来源 IP</th>
                    <th className="py-2">说明</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {logins.map(l => (
                    <tr key={l.id}>
                      <td className="py-2 pr-3 text-slate-500 tabular-nums whitespace-nowrap">{l.createdAt}</td>
                      <td className="py-2 pr-3">{l.phone} <span className="text-slate-400">({l.role})</span></td>
                      <td className="py-2 pr-3">
                        <Tag cls={l.success ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200'}>
                          {l.success ? '成功' : '失败'}
                        </Tag>
                      </td>
                      <td className="py-2 pr-3 font-mono text-[11px]">{l.ip || '—'}</td>
                      <td className="py-2 text-slate-600">{l.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {shiftTarget && (
        <Modal
          title={`调整排班：${shiftTarget.name}`}
          onClose={() => setShiftTarget(null)}
          footer={
            <>
              <button onClick={() => setShiftTarget(null)} className={BTN.ghost}>取消</button>
              <button onClick={saveShift} className={BTN.primary}>保存排班</button>
            </>
          }
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={LABEL}>班次时段</label>
              <input value={shiftForm.shiftSlot} onChange={e => setShiftForm(f => ({ ...f, shiftSlot: e.target.value }))} className={INPUT} />
            </div>
            <div>
              <label className={LABEL}>接单状态</label>
              <select value={shiftForm.onlineStatus} onChange={e => setShiftForm(f => ({ ...f, onlineStatus: e.target.value }))} className={INPUT}>
                <option value="online">在线接单</option>
                <option value="busy">繁忙</option>
                <option value="offline">休班</option>
              </select>
            </div>
            <div>
              <label className={LABEL}>最大同时在途单数</label>
              <input type="number" value={shiftForm.maxLoad} onChange={e => setShiftForm(f => ({ ...f, maxLoad: e.target.value }))} className={INPUT} />
            </div>
            <div>
              <label className={LABEL}>备注</label>
              <input value={shiftForm.note} onChange={e => setShiftForm(f => ({ ...f, note: e.target.value }))} className={INPUT} />
            </div>
          </div>
        </Modal>
      )}

      {excModal && (
        <Modal
          title="登记异常订单工单"
          onClose={() => setExcModal(false)}
          footer={
            <>
              <button onClick={() => setExcModal(false)} className={BTN.ghost}>取消</button>
              <button onClick={createException} className={BTN.primary}>提交工单</button>
            </>
          }
        >
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className={LABEL}>关联订单号</label>
              <input value={excForm.orderId} onChange={e => setExcForm(f => ({ ...f, orderId: e.target.value }))} placeholder="输入订单号，如 ORD..." className={INPUT} />
            </div>
            <div>
              <label className={LABEL}>异常类型</label>
              <select value={excForm.exceptionType} onChange={e => setExcForm(f => ({ ...f, exceptionType: e.target.value }))} className={INPUT}>
                {Object.entries(EXC_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div>
              <label className={LABEL}>责任归属</label>
              <select value={excForm.responsibility} onChange={e => setExcForm(f => ({ ...f, responsibility: e.target.value }))} className={INPUT}>
                <option value="platform">平台/医院商城</option>
                <option value="merchant">供应商/商户</option>
                <option value="rider">配送员</option>
              </select>
            </div>
            <div>
              <label className={LABEL}>处置方案</label>
              <select value={excForm.resolution} onChange={e => setExcForm(f => ({ ...f, resolution: e.target.value }))} className={INPUT}>
                <option value="refund">原路退款</option>
                <option value="resend">免费补发</option>
                <option value="coupon">补偿优惠券/赔付</option>
              </select>
            </div>
            <div>
              <label className={LABEL}>赔付金额（元）</label>
              <input type="number" step="0.01" value={excForm.compensationAmount} onChange={e => setExcForm(f => ({ ...f, compensationAmount: e.target.value }))} className={INPUT} />
            </div>
            <div className="col-span-2">
              <label className={LABEL}>情况说明</label>
              <textarea rows={2} value={excForm.note} onChange={e => setExcForm(f => ({ ...f, note: e.target.value }))} className={INPUT} />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
