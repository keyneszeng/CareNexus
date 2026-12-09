import { useEffect, useState } from 'react';
import { api } from '../api';
import { AuditLog as AuditItem } from '../types';
import { CARD, Empty } from '../ui';

const ACTION_LABEL: Record<string, string> = {
  product_price_update: '商品价格调整',
  product_delete: '删除已下架商品',
  order_invoice_request: '申请开具电子发票',
  invoice_issue: '确认开具电子发票',
  invoice_reject: '驳回开票申请',
  review_reply: '回复/处理订单评价',
  order_assign: '订单指派配送员',
  order_auto_assign: '自动按负载派单',
  refund_approve: '同意退款',
  refund_reject: '驳回退货',
  department_master_update: '病区主数据变更',
  campus_min_order_update: '起送金额配置',
  category_create: '类目创建',
  category_update: '类目属性变更',
  staff_scope_update: '授权范围变更',
  permission_grant_update: '权限下发变更'
};

const ROLE_LABEL: Record<string, string> = {
  platform_admin: '系统管理员',
  hospital_admin: '医院管理员',
  ops_admin: '运营管理员',
  rider: '配送员',
  user: '患者/家属'
};

/** 操作审计日志：仅系统管理员与医院管理员可访问（系统管理员看全系统，医院管理员看本院账号） */
export default function AuditLog({ user, tick }: { user: { role: string }; config: unknown; tick: number; refresh: () => void }) {
  const isPlatform = user.role === 'platform_admin';
  const isAllowed = isPlatform || user.role === 'hospital_admin';
  const [list, setList] = useState<AuditItem[]>([]);
  const [filter, setFilter] = useState('');
  const [scopeAll, setScopeAll] = useState(true);

  useEffect(() => {
    if (!isAllowed) return;
    (async () => {
      const qs = isPlatform && scopeAll ? 'limit=300&scope=all' : 'limit=300';
      const j = await api<AuditItem[]>(`/audit-logs?${qs}`);
      if (j.code === 0) setList(j.data);
    })();
  }, [tick, isAllowed, isPlatform, scopeAll]);

  if (!isAllowed) {
    return (
      <div className={CARD + ' py-10'}>
        <Empty text="审计日志仅限系统管理员与医院管理员查看" />
      </div>
    );
  }

  const kw = filter.trim().toLowerCase();
  const shown = kw
    ? list.filter(
        r =>
          r.action.toLowerCase().includes(kw) ||
          (ACTION_LABEL[r.action] || '').toLowerCase().includes(kw) ||
          (r.actor || '').toLowerCase().includes(kw) ||
          (r.tenantName || '').toLowerCase().includes(kw) ||
          (r.detail || '').toLowerCase().includes(kw)
      )
    : list;

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">操作审计日志</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {isPlatform
              ? '系统管理员视角：可查看全系统（平台及各医院账号）操作留痕，不可删除'
              : '医院管理员视角：仅展示归属本院账号的操作留痕，不可删除'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isPlatform && (
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setScopeAll(true)}
                className={`px-2.5 py-1 rounded-md font-medium transition ${
                  scopeAll ? 'bg-sky-600 text-white' : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                全系统日志
              </button>
              <button
                type="button"
                onClick={() => setScopeAll(false)}
                className={`px-2.5 py-1 rounded-md font-medium transition ${
                  !scopeAll ? 'bg-sky-600 text-white' : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                跟随当前医院
              </button>
            </div>
          )}
          <input
            value={filter}
            onChange={e => setFilter(e.target.value)}
            placeholder="筛选动作 / 操作人 / 详情"
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white w-56"
          />
        </div>
      </div>

      <div className={CARD + ' overflow-x-auto'}>
        <table className="w-full text-xs min-w-[960px]">
          <thead className="bg-sky-50 text-sky-700">
            <tr>
              {[
                '时间',
                ...(isPlatform ? ['所属医院'] : []),
                '操作人',
                '角色',
                '动作',
                '对象',
                '详情',
                '变更前 / 变更后'
              ].map(h => (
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
                {isPlatform && (
                  <td className="px-3 py-2 border-b border-slate-100 whitespace-nowrap text-slate-700">
                    {r.actorRole === 'platform_admin' && !r.actorTenantId
                      ? '平台系统'
                      : r.tenantName || r.actorTenantId || r.tenantId || '平台系统'}
                  </td>
                )}
                <td className="px-3 py-2 border-b border-slate-100 font-semibold whitespace-nowrap">{r.actor}</td>
                <td className="px-3 py-2 border-b border-slate-100 text-slate-500 whitespace-nowrap">
                  {ROLE_LABEL[r.actorRole] || r.actorRole || '系统'}
                </td>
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
