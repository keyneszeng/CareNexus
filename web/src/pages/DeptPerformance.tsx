import { useEffect, useState } from 'react';
import { api, money } from '../api';
import { DeptPerf, RebateBill, TenantConfig } from '../types';
import { BTN, Empty, INPUT, LABEL, Modal, Tag, toast } from '../ui';

/**
 * 科室销售业绩报表（评审文档 6.3）
 * 这里的「积分」是科室业绩积分，不是消费者积分；只做报表，不做会员权益。
 */
export default function DeptPerformance({
  config,
  tick
}: {
  user: { role: string };
  config: TenantConfig | null;
  tick: number;
  refresh: () => void;
}) {
  const currentMonth = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 7);
  const [month, setMonth] = useState(currentMonth);
  const [campusId, setCampusId] = useState('');
  const [list, setList] = useState<DeptPerf[]>([]);
  const [bills, setBills] = useState<RebateBill[]>([]);
  const [billAction, setBillAction] = useState<{ bill: RebateBill; kind: 'review' | 'pay' | 'usage' } | null>(null);
  const [billText, setBillText] = useState('');

  useEffect(() => {
    (async () => {
      const j = await api<{ month: string; list: DeptPerf[] }>(
        `/dept-performance?month=${month}${campusId ? '&campusId=' + campusId : ''}`
      );
      if (j.code === 0) setList(j.data.list);
      else toast(j.message, 'error');
      const b = await api<RebateBill[]>(`/rebate-bills?month=${month}`);
      if (b.code === 0) setBills(b.data);
    })();
  }, [month, campusId, tick]);

  const generateBills = async () => {
    const j = await api<{ month: string; created: RebateBill[] }>(`/rebate-bills/generate`, { method: 'POST', body: { month } });
    if (j.code !== 0) return toast(j.message, 'error');
    toast(`已生成 ${j.data.created.length} 份科室返还单`, 'success');
    const b = await api<RebateBill[]>(`/rebate-bills?month=${month}`);
    if (b.code === 0) setBills(b.data);
  };

  const submitBillAction = async () => {
    if (!billAction) return;
    if (!billText.trim()) return toast('请填写说明', 'error');
    const { bill, kind } = billAction;
    const path = `/rebate-bills/${bill.id}/${kind}`;
    const body =
      kind === 'review'
        ? { approve: billText }
        : kind === 'pay'
          ? { mode: billText === '挂在账' ? 'on_account' : 'paid' }
          : { note: billText };
    const j = await api(path, { method: 'PATCH', body });
    if (j.code !== 0) return toast(j.message, 'error');
    toast('操作成功，已写入审计', 'success');
    setBillAction(null);
    setBillText('');
    const b = await api<RebateBill[]>(`/rebate-bills?month=${month}`);
    if (b.code === 0) setBills(b.data);
  };

  const exportCsv = () => {
    const head = ['科室', '院区', '订单数', '销售额', '退款额', '净销售额', '积分', '环比(%)', '预计返还额', '封账状态'];
    const rows = list.map(r => [
      r.deptName,
      r.campusId,
      r.orderCnt,
      r.gmv.toFixed(2),
      r.refundAmt.toFixed(2),
      r.netGmv.toFixed(2),
      r.points.toFixed(2),
      r.mom === null ? '-' : r.mom.toFixed(2),
      r.rebateAmount.toFixed(2),
      r.sealed ? '已封账' : '未封账'
    ]);
    const csv = '\ufeff' + [head, ...rows].map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `科室业绩积分_${month}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast('已导出 Excel 可直接打开的 CSV 报表', 'success');
  };

  const totals = list.reduce(
    (s, r) => ({
      orderCnt: s.orderCnt + r.orderCnt,
      gmv: s.gmv + r.gmv,
      refundAmt: s.refundAmt + r.refundAmt,
      netGmv: s.netGmv + r.netGmv,
      points: s.points + r.points,
      rebate: s.rebate + r.rebateAmount
    }),
    { orderCnt: 0, gmv: 0, refundAmt: 0, netGmv: 0, points: 0, rebate: 0 }
  );

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">科室销售业绩积分报表</h2>
          <p className="text-xs text-slate-500 mt-0.5">按订单收货病区归属；金额为商品实付（不含配送费）；跨月退款冲减退款发生月</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">统计月份</label>
            <input
              type="month"
              value={month}
              onChange={e => setMonth(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">院区</label>
            <select
              value={campusId}
              onChange={e => setCampusId(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="">全部院区</option>
              {(config?.campuses || []).map(c => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <button onClick={exportCsv} className="px-3.5 py-1.5 text-xs font-semibold bg-sky-600 hover:bg-sky-700 text-white rounded-lg">
            导出 Excel
          </button>
          <button
            onClick={generateBills}
            className="px-3.5 py-1.5 text-xs font-semibold border border-sky-600 text-sky-700 bg-white rounded-lg"
          >
            生成返还单
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: '本月净销售额', value: money(totals.netGmv) },
          { label: '累计业绩积分', value: totals.points.toFixed(2) + ' 分' },
          { label: '预计返还额', value: money(totals.rebate) },
          { label: '统计科室数', value: list.length + ' 个' }
        ].map(x => (
          <div key={x.label} className="p-3 rounded-xl border border-slate-200 bg-white">
            <div className="text-[11px] text-slate-500">{x.label}</div>
            <div className="text-base font-bold text-slate-900 tabular-nums mt-1">{x.value}</div>
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
        <table className="w-full text-xs min-w-[1020px]">
          <thead className="bg-sky-50 text-sky-700">
            <tr>
              {['科室', '院区', '订单数', '销售额', '退款额', '净销售额', '积分', '环比', '预计返还额', '封账状态'].map(h => (
                <th key={h} className="text-left px-3 py-2 border-b border-slate-200 font-semibold whitespace-nowrap">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map(r => (
              <tr key={r.deptId} className="hover:bg-slate-50">
                <td className="px-3 py-2 border-b border-slate-100 font-semibold">{r.deptName}</td>
                <td className="px-3 py-2 border-b border-slate-100">
                  {config?.campuses.find(c => c.id === r.campusId)?.name || r.campusId}
                </td>
                <td className="px-3 py-2 border-b border-slate-100 tabular-nums">{r.orderCnt}</td>
                <td className="px-3 py-2 border-b border-slate-100 tabular-nums">{money(r.gmv)}</td>
                <td className="px-3 py-2 border-b border-slate-100 tabular-nums text-rose-600">{money(r.refundAmt)}</td>
                <td className="px-3 py-2 border-b border-slate-100 tabular-nums font-semibold">{money(r.netGmv)}</td>
                <td className="px-3 py-2 border-b border-slate-100 tabular-nums font-semibold text-sky-700">{r.points.toFixed(2)}</td>
                <td className="px-3 py-2 border-b border-slate-100 tabular-nums">
                  {r.mom === null ? (
                    '-'
                  ) : (
                    <span className={r.mom >= 0 ? 'text-emerald-700' : 'text-rose-600'}>
                      {r.mom > 0 ? '+' : ''}
                      {r.mom.toFixed(2)}%
                    </span>
                  )}
                </td>
                <td className="px-3 py-2 border-b border-slate-100 tabular-nums">{money(r.rebateAmount)}</td>
                <td className="px-3 py-2 border-b border-slate-100">
                  <Tag cls={r.sealed ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'}>
                    {r.sealed ? '已封账' : '未封账'}
                  </Tag>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.length === 0 && <Empty text="该月份暂无符合条件的科室业绩数据" />}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
        <div className="px-3 py-2.5 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-800">科室返还单（月结 → 财务审核 → 打款/挂账 → 使用登记）</h3>
          <span className="text-[11px] text-slate-400">返还对象仅科室活动经费，不支持个人</span>
        </div>
        <table className="w-full text-xs min-w-[860px]">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              {['科室', '月份', '积分', '返还额', '审核状态', '打款状态', '使用登记', '操作'].map(h => (
                <th key={h} className="text-left px-3 py-2 border-b border-slate-200 font-semibold whitespace-nowrap">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {bills.map(b => (
              <tr key={b.id}>
                <td className="px-3 py-2 border-b border-slate-100 font-semibold">{b.departmentName || b.departmentId}</td>
                <td className="px-3 py-2 border-b border-slate-100 font-mono">{b.month}</td>
                <td className="px-3 py-2 border-b border-slate-100 tabular-nums">{b.points.toFixed(2)}</td>
                <td className="px-3 py-2 border-b border-slate-100 tabular-nums font-semibold">{money(b.amount)}</td>
                <td className="px-3 py-2 border-b border-slate-100">
                  <Tag
                    cls={
                      b.status === 'approved'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-amber-50 text-amber-700 border-amber-200'
                    }
                  >
                    {b.status === 'approved' ? '已审核' : '待审核'}
                  </Tag>
                </td>
                <td className="px-3 py-2 border-b border-slate-100">
                  {b.paymentStatus === 'unpaid' ? '未返还' : b.paymentStatus === 'on_account' ? '挂账' : '已打款'}
                </td>
                <td className="px-3 py-2 border-b border-slate-100 text-slate-500 max-w-[200px] truncate">{b.usageNote || '-'}</td>
                <td className="px-3 py-2 border-b border-slate-100 whitespace-nowrap">
                  {b.status === 'draft' && (
                    <button
                      className={BTN.ghost}
                      onClick={() => {
                        setBillAction({ bill: b, kind: 'review' });
                        setBillText('');
                      }}
                    >
                      财务审核
                    </button>
                  )}
                  {b.status === 'approved' && b.paymentStatus === 'unpaid' && (
                    <button
                      className={BTN.ghost}
                      onClick={() => {
                        setBillAction({ bill: b, kind: 'pay' });
                        setBillText('paid');
                      }}
                    >
                      打款 / 挂账
                    </button>
                  )}
                  {b.paymentStatus !== 'unpaid' && (
                    <button
                      className={BTN.ghost}
                      onClick={() => {
                        setBillAction({ bill: b, kind: 'usage' });
                        setBillText('');
                      }}
                    >
                      使用登记
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {bills.length === 0 && <Empty text="该月份暂无返还单，点击「生成返还单」创建" />}
      </div>

      <div className="p-3 rounded-lg border border-rose-200 bg-rose-50 text-[11px] text-rose-800 leading-relaxed">
        <strong>合规提醒：</strong>返还对象必须是<strong>科室（科室活动经费）</strong>
        ，不是个人；需与院方财务、纪检确认口径并保留完整审批与流水。
        禁止按医师个人销售额返点。积分系数与返还单价由财务在租户配置中设置，不写死在代码中。
      </div>

      {billAction && (
        <Modal
          title={billAction.kind === 'review' ? '财务审核返还单' : billAction.kind === 'pay' ? '返还打款 / 挂账' : '科室活动使用登记'}
          onClose={() => setBillAction(null)}
          footer={
            <>
              <button className={BTN.ghost} onClick={() => setBillAction(null)}>
                取消
              </button>
              <button className={BTN.primary} onClick={submitBillAction}>
                确认
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <div className="text-xs text-slate-500">
              {billAction.bill.departmentName} · {billAction.bill.month} · 返还额 {money(billAction.bill.amount)}
            </div>
            <div>
              <label className={LABEL}>
                {billAction.kind === 'review' ? '审核意见' : billAction.kind === 'pay' ? '处理方式（paid / 挂在账）' : '用途说明'}
              </label>
              <input className={INPUT} value={billText} onChange={e => setBillText(e.target.value)} />
            </div>
            <p className="text-[11px] text-slate-400">操作会写入审计日志，含操作人、时间与变更前后值。</p>
          </div>
        </Modal>
      )}
    </div>
  );
}
