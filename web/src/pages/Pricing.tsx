import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { Category, PriceAdjustment, PricePreviewItem } from '../types';
import { BTN, CARD, Empty, INPUT, LABEL, Tag, toast } from '../ui';

export default function Pricing({ tick }: { tick: number }) {
  const [cats, setCats] = useState<Category[]>([]);
  const [adjustments, setAdjustments] = useState<PriceAdjustment[]>([]);
  const [targetType, setTargetType] = useState<'all' | 'category'>('all');
  const [targetId, setTargetId] = useState('');
  const [adjustType, setAdjustType] = useState<'percent' | 'fixed'>('percent');
  const [adjustValue, setAdjustValue] = useState('5');
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<{ count: number; warningCount: number; items: PricePreviewItem[] } | null>(null);

  const load = async () => {
    const [c, a] = await Promise.all([
      api<Category[]>('/categories'),
      api<PriceAdjustment[]>('/pricing/adjustments')
    ]);
    if (c.code === 0) setCats(c.data.filter(x => x.type !== 'navigation'));
    if (a.code === 0) setAdjustments(a.data);
  };

  useEffect(() => {
    load();
  }, [tick]);

  const runPreview = async () => {
    const j = await api<NonNullable<typeof preview>>('/pricing/preview', {
      method: 'POST',
      body: { targetType, targetId, adjustType, adjustValue: Number(adjustValue) }
    });
    if (j.code !== 0) return toast(j.message, 'error');
    setPreview(j.data);
    toast(`已生成 ${j.data.count} 件商品调价预览`, j.data.warningCount ? 'warning' : 'info');
  };

  const applyAdjust = async () => {
    if (!preview || !preview.count) return toast('请先点击「生成调价预览」', 'warning');
    const j = await api<{ id: string; affectedCount: number }>('/pricing/apply', {
      method: 'POST',
      body: {
        targetType,
        targetId,
        adjustType,
        adjustValue: Number(adjustValue),
        reason: reason.trim() || '运营批量调价'
      }
    });
    if (j.code !== 0) return toast(j.message, 'error');
    toast(`调价成功，共更新 ${j.data.affectedCount} 件商品`, 'success');
    setPreview(null);
    setReason('');
    load();
  };

  const rollback = async (id: string) => {
    const j = await api<{ restoredCount: number }>(`/pricing/adjustments/${id}/rollback`, { method: 'POST' });
    if (j.code !== 0) return toast(j.message, 'error');
    toast(`已回滚调价单，恢复 ${j.data.restoredCount} 件商品原价`, 'success');
    load();
  };

  return (
    <div className="space-y-4">
      <div className={CARD + ' space-y-3'}>
        <div>
          <h3 className="text-sm font-bold text-slate-900">批量调价与毛利率校验（PRD 4.14）</h3>
          <p className="text-xs text-slate-500 mt-0.5">支持按全店或类目进行百分比/固定额调价，自动校验成本价并预警负毛利，提交后保存快照支持一键回滚。</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className={LABEL}>调价范围</label>
            <select value={targetType} onChange={e => setTargetType(e.target.value as 'all' | 'category')} className={INPUT}>
              <option value="all">全部商品</option>
              <option value="category">按商品类目</option>
            </select>
          </div>
          {targetType === 'category' && (
            <div>
              <label className={LABEL}>选择类目</label>
              <select value={targetId} onChange={e => setTargetId(e.target.value)} className={INPUT}>
                <option value="">请选择类目</option>
                {cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
          )}
          <div>
            <label className={LABEL}>调价方式</label>
            <select value={adjustType} onChange={e => setAdjustType(e.target.value as 'percent' | 'fixed')} className={INPUT}>
              <option value="percent">按比例（%，如 +5 / -10）</option>
              <option value="fixed">按固定金额（元，如 +2 / -3）</option>
            </select>
          </div>
          <div>
            <label className={LABEL}>调价值</label>
            <input type="number" step="0.1" value={adjustValue} onChange={e => setAdjustValue(e.target.value)} className={INPUT} />
          </div>
          <div>
            <label className={LABEL}>调价原因</label>
            <input value={reason} onChange={e => setReason(e.target.value)} placeholder="如：供应商采购价调整" className={INPUT} />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button onClick={runPreview} className={BTN.ghost}>1. 生成调价预览</button>
          <button onClick={applyAdjust} disabled={!preview?.count} className={BTN.primary}>2. 确认执行并生成调价单</button>
          {preview && preview.warningCount > 0 && (
            <Tag cls="bg-rose-50 text-rose-700 border-rose-200">⚠ 有 {preview.warningCount} 件商品调价后低于成本价</Tag>
          )}
        </div>

        {preview && (
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500">
                <tr className="text-left">
                  <th className="py-2 px-3">商品 / SKU</th>
                  <th className="py-2 px-3">原价</th>
                  <th className="py-2 px-3">调后价</th>
                  <th className="py-2 px-3">变动</th>
                  <th className="py-2 px-3">成本价 / 毛利率</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {preview.items.map(it => (
                  <tr key={it.productId} className={it.marginWarning ? 'bg-rose-50/50' : ''}>
                    <td className="py-2 px-3 font-medium">{it.name} <span className="text-slate-400">({it.sku})</span></td>
                    <td className="py-2 px-3 tabular-nums">¥{it.oldPrice.toFixed(2)}</td>
                    <td className="py-2 px-3 font-semibold text-sky-700 tabular-nums">¥{it.newPrice.toFixed(2)}</td>
                    <td className={`py-2 px-3 tabular-nums ${it.delta >= 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                      {it.delta >= 0 ? '+' : ''}{it.delta.toFixed(2)}
                    </td>
                    <td className="py-2 px-3 tabular-nums">
                      ¥{it.costPrice.toFixed(2)}
                      {it.marginPct !== null && (
                        <span className={`ml-1.5 font-semibold ${it.marginWarning ? 'text-rose-600' : 'text-emerald-700'}`}>
                          ({it.marginPct}%)
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 调价单历史与一键回滚 */}
      <div className={CARD + ' space-y-3'}>
        <h3 className="text-sm font-bold text-slate-900">历史调价单与一键回滚</h3>
        {!adjustments.length ? (
          <Empty text="暂无批量调价记录" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-left text-slate-500">
                  <th className="py-2 pr-3">调价单号 / 时间</th>
                  <th className="py-2 pr-3">规则</th>
                  <th className="py-2 pr-3">影响商品数</th>
                  <th className="py-2 pr-3">原因 / 操作人</th>
                  <th className="py-2 pr-3">状态</th>
                  <th className="py-2 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {adjustments.map(a => (
                  <tr key={a.id}>
                    <td className="py-2.5 pr-3">
                      <div className="font-mono text-[11px]">{a.id}</div>
                      <div className="text-[11px] text-slate-400">{a.createdAt}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      {a.adjustType === 'percent' ? `比例 ${a.adjustValue > 0 ? '+' : ''}${a.adjustValue}%` : `固定 ${a.adjustValue > 0 ? '+' : ''}¥${a.adjustValue}`}
                    </td>
                    <td className="py-2.5 pr-3 font-semibold tabular-nums">{a.affectedCount} 件</td>
                    <td className="py-2.5 pr-3">
                      <div>{a.reason}</div>
                      <div className="text-[11px] text-slate-400">{a.operator}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      {a.status === 'rolled_back' ? (
                        <Tag cls="bg-slate-100 text-slate-600 border-slate-200">已回滚</Tag>
                      ) : (
                        <Tag cls="bg-emerald-50 text-emerald-700 border-emerald-200">已生效</Tag>
                      )}
                    </td>
                    <td className="py-2.5 text-right">
                      <button
                        onClick={() => rollback(a.id)}
                        disabled={a.status === 'rolled_back'}
                        className={BTN.amber}
                      >
                        一键回滚原价
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
