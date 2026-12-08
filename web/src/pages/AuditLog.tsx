import { useEffect, useState } from 'react';
import { api } from '../api';
import { AuditLog as AuditItem } from '../types';
import { CARD, Empty } from '../ui';

const ACTION_LABEL: Record<string, string> = {
  product_price_update: '商品价格调整',
  order_assign: '订单指派配送员',
  refund_approve: '同意退款',
  refund_reject: '驳回退货',
  department_master_update: '病区主数据变更',
  campus_min_order_update: '起送金额配置',
  category_create: '类目创建',
  category_update: '类目属性变更',
  staff_scope_update: '授权范围变更'
};

/** 操作审计日志：改价、指派、退款、授权全量留痕（评审文档 P0-5） */
export default function AuditLog({ tick }: { user: { role: string }; config: unknown; tick: number; refresh: () => void }) {
  const [list, setList] = useState<AuditItem[]>([]);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    (async () => {
      const j = await api<AuditItem[]>('/audit-logs?limit=300');
      if (j.code === 0) setList(j.data);
    })();
  }, [tick]);

  const shown = filter ? list.filter(r => r.action.includes(filter) || ACTION_LABEL[r.action]?.includes(filter)) : list;

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">操作审计日志</h2>
          <p className="text-xs text-slate-500 mt-0.5">改价、指派、退款、授权、主数据变更全量留痕，不可删除</p>
        </div>
        <input
          value={filter}
          onChange={e => setFilter(e.target.value)}
          placeholder="筛选动作，如 退款 / 改价"
          className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white w-56"
        />
      </div>

      <div className={CARD + ' overflow-x-auto'}>
        <table className="w-full text-xs min-w-[900px]">
          <thead className="bg-sky-50 text-sky-700">
            <tr>
              {['时间', '操作人', '角色', '动作', '对象', '详情', '变更前 / 变更后'].map(h => (
                <th key={h} className="text-left px-3 py-2 border-b border-slate-200 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map(r => (
              <tr key={r.id} className="hover:bg-slate-50">
                <td className="px-3 py-2 border-b border-slate-100 tabular-nums text-slate-500 whitespace-nowrap">{r.createdAt}</td>
                <td className="px-3 py-2 border-b border-slate-100 font-semibold whitespace-nowrap">{r.actor}</td>
                <td className="px-3 py-2 border-b border-slate-100 text-slate-500">{r.actorRole}</td>
                <td className="px-3 py-2 border-b border-slate-100">
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-medium">
                    {ACTION_LABEL[r.action] || r.action}
                  </span>
                </td>
                <td className="px-3 py-2 border-b border-slate-100 font-mono text-[11px] text-slate-500">
                  {r.targetType} / {r.targetId}
                </td>
                <td className="px-3 py-2 border-b border-slate-100 text-slate-600">{r.detail}</td>
                <td className="px-3 py-2 border-b border-slate-100 text-[11px] whitespace-nowrap">
                  {r.beforeValue || r.afterValue ? (
                    <>
                      <span className="text-rose-600 line-through">{r.beforeValue || '-'}</span>
                      <span className="text-slate-400 mx-1">→</span>
                      <span className="text-emerald-700">{r.afterValue || '-'}</span>
                    </>
                  ) : (
                    <span className="text-slate-400">-</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && <Empty text="暂无审计记录；执行改价、指派或退款操作后将自动留痕" />}
      </div>
    </div>
  );
}
