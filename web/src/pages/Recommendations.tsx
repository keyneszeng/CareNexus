import { useEffect, useState } from 'react';
import { api } from '../api';
import { Department, Product, RecommendationRule, TenantConfig } from '../types';
import { BTN, CARD, Empty, INPUT, LABEL, Modal, Tag, toast } from '../ui';

const TYPE_LABEL: Record<string, string> = {
  specific_product: '病区专属商品',
  dept_tag: '科室标签',
  scene_pack: '场景包'
};

/** FR-RCD-001：病区推荐映射配置，按权重与排序命中，停用后不参与推荐 */
export default function Recommendations({
  config,
  tick,
  refresh
}: {
  user: { role: string };
  config: TenantConfig | null;
  tick: number;
  refresh: () => void;
}) {
  const [rules, setRules] = useState<RecommendationRule[]>([]);
  const [deptId, setDeptId] = useState('');
  const [form, setForm] = useState(false);
  const [newDept, setNewDept] = useState('');
  const [newType, setNewType] = useState<RecommendationRule['ruleType']>('specific_product');
  const [newRefId, setNewRefId] = useState('');
  const [newRefValue, setNewRefValue] = useState('');
  const [newWeight, setNewWeight] = useState('100');
  const [products, setProducts] = useState<Product[]>([]);

  const depts: Department[] = (config?.campuses || []).flatMap(c => c.departments || []);

  const load = async () => {
    const j = await api<RecommendationRule[]>(`/recommendation-rules${deptId ? '?departmentId=' + deptId : ''}`);
    if (j.code === 0) setRules(j.data);
    const p = await api<Product[]>('/products');
    if (p.code === 0) setProducts(p.data.filter(x => x.goodsType === 'goods'));
  };
  useEffect(() => {
    load();
  }, [deptId, tick]);

  const nameOf = (r: RecommendationRule) => (r.ruleType === 'specific_product' ? r.refId || '-' : r.refValue || '-');

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">病区推荐规则配置</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            五级推荐顺序：专属配置 → 科室映射 → 可售过滤（含院感）→ 院内热销 → 入院必备兜底。同病区用户看到相同推荐，不支持画像与付费排序。
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">病区</label>
            <select
              value={deptId}
              onChange={e => setDeptId(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="">全部病区</option>
              {depts.map(d => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
          <button
            className={BTN.primary}
            onClick={() => {
              setForm(true);
              setNewDept(deptId || depts[0]?.id || '');
            }}
          >
            + 新增规则
          </button>
        </div>
      </div>

      <div className={CARD + ' overflow-x-auto'}>
        <table className="w-full text-xs min-w-[860px]">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              {['病区', '规则类型', '引用对象', '权重', '排序', '状态', '操作'].map(h => (
                <th key={h} className="text-left px-3 py-2 border-b border-slate-200 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rules.map(r => (
              <tr key={r.id}>
                <td className="px-3 py-2 border-b border-slate-100 font-semibold">{r.departmentName || r.departmentId}</td>
                <td className="px-3 py-2 border-b border-slate-100">
                  <Tag cls="bg-slate-100 text-slate-700 border-slate-200">{TYPE_LABEL[r.ruleType] || r.ruleType}</Tag>
                </td>
                <td className="px-3 py-2 border-b border-slate-100 font-mono">{nameOf(r)}</td>
                <td className="px-3 py-2 border-b border-slate-100 tabular-nums">{r.weight}</td>
                <td className="px-3 py-2 border-b border-slate-100 tabular-nums">{r.sort}</td>
                <td className="px-3 py-2 border-b border-slate-100">
                  <Tag
                    cls={
                      r.status === 'active'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-slate-100 text-slate-500 border-slate-200'
                    }
                  >
                    {r.status === 'active' ? '生效中' : '已停用'}
                  </Tag>
                </td>
                <td className="px-3 py-2 border-b border-slate-100 whitespace-nowrap">
                  <button
                    className={BTN.ghost}
                    onClick={async () => {
                      const j = await api(`/recommendation-rules/${r.id}`, {
                        method: 'PATCH',
                        body: { status: r.status === 'active' ? 'disabled' : 'active' }
                      });
                      if (j.code !== 0) return toast(j.message, 'error');
                      toast('规则状态已更新', 'success');
                      refresh();
                      load();
                    }}
                  >
                    {r.status === 'active' ? '停用' : '启用'}
                  </button>
                  <button
                    className={BTN.ghost}
                    onClick={async () => {
                      const j = await api(`/recommendation-rules/${r.id}`, { method: 'DELETE' });
                      if (j.code !== 0) return toast(j.message, 'error');
                      toast('规则已删除', 'success');
                      refresh();
                      load();
                    }}
                  >
                    删除
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rules.length === 0 && <Empty text="暂无推荐规则；未配置时自动按科室名称映射与院内热销推荐" />}
      </div>

      {form && (
        <Modal
          title="新增病区推荐规则"
          onClose={() => setForm(false)}
          footer={
            <>
              <button className={BTN.ghost} onClick={() => setForm(false)}>
                取消
              </button>
              <button
                className={BTN.primary}
                onClick={async () => {
                  const body = {
                    departmentId: newDept,
                    ruleType: newType,
                    refId: newType === 'specific_product' ? newRefId : '',
                    refValue: newType === 'specific_product' ? '' : newRefValue,
                    weight: Number(newWeight),
                    sort: 1
                  };
                  const j = await api('/recommendation-rules', { method: 'POST', body });
                  if (j.code !== 0) return toast(j.message, 'error');
                  toast('推荐规则已创建', 'success');
                  setForm(false);
                  setNewRefId('');
                  setNewRefValue('');
                  refresh();
                  load();
                }}
              >
                保存规则
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <div>
              <label className={LABEL}>病区</label>
              <select value={newDept} onChange={e => setNewDept(e.target.value)} className={INPUT}>
                {depts.map(d => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={LABEL}>规则类型</label>
              <select value={newType} onChange={e => setNewType(e.target.value as RecommendationRule['ruleType'])} className={INPUT}>
                <option value="specific_product">病区专属商品</option>
                <option value="dept_tag">科室标签（按商品类目）</option>
                <option value="scene_pack">场景包（按商品类目）</option>
              </select>
            </div>
            {newType === 'specific_product' ? (
              <div>
                <label className={LABEL}>推荐商品</label>
                <select value={newRefId} onChange={e => setNewRefId(e.target.value)} className={INPUT}>
                  <option value="">请选择商品</option>
                  {products.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className={LABEL}>类目名称（如 术后康复 / 住院日用）</label>
                <input value={newRefValue} onChange={e => setNewRefValue(e.target.value)} className={INPUT} />
              </div>
            )}
            <div>
              <label className={LABEL}>权重（越大越优先）</label>
              <input type="number" value={newWeight} onChange={e => setNewWeight(e.target.value)} className={INPUT} />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
