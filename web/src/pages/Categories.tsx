import { useEffect, useState } from 'react';
import { api } from '../api';
import { Category, TenantConfig } from '../types';
import { BTN, CARD, Empty, INPUT, LABEL, Modal, Tag, toast } from '../ui';

const TYPE_LABEL: Record<string, string> = {
  goods: '实物',
  service: '服务',
  virtual: '虚拟',
  navigation: '导航'
};
const TYPE_TAG: Record<string, string> = {
  goods: 'bg-sky-50 text-sky-700 border-sky-200',
  service: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  virtual: 'bg-amber-50 text-amber-700 border-amber-200',
  navigation: 'bg-slate-100 text-slate-600 border-slate-200'
};
const INFECTION_OPTIONS = [
  { key: 'icu', label: '禁入 ICU' },
  { key: 'isolation', label: '禁入隔离病区' },
  { key: 'neonatal', label: '禁入新生儿科' }
];

interface FormState {
  id: string;
  name: string;
  code: string;
  type: string;
  parentId: string;
  level: string;
  qualificationType: string;
  requiredCerts: string;
  deliveryAttrs: string;
  refundPolicy: string;
  infectionControl: string[];
  pointsRate: string;
  sort: string;
}
const emptyForm: FormState = {
  id: '',
  name: '',
  code: '',
  type: 'goods',
  parentId: '',
  level: '1',
  qualificationType: '',
  requiredCerts: '',
  deliveryAttrs: '',
  refundPolicy: '未拆封可退',
  infectionControl: [],
  pointsRate: '1',
  sort: '1'
};

/** 商品类目树：单一维度 = 患者旅程阶段；type 区分实物 / 服务 / 虚拟（评审文档 10） */
export default function Categories({
  config,
  tick,
  refresh
}: {
  user: { role: string };
  config: TenantConfig | null;
  tick: number;
  refresh: () => void;
}) {
  const [list, setList] = useState<Category[]>([]);
  const [form, setForm] = useState<FormState | null>(null);
  const [delTarget, setDelTarget] = useState<Category | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    (async () => {
      const j = await api<Category[]>('/categories');
      if (j.code === 0) setList(j.data);
      else toast(j.message, 'error');
    })();
  }, [tick]);

  const roots = list.filter(c => c.level === 1 || !c.parentId);
  const childrenOf = (id: string) => list.filter(c => c.parentId === id);

  const openNew = (parent?: Category) =>
    setForm({
      ...emptyForm,
      parentId: parent ? parent.id : '',
      level: parent ? String(Math.min(3, parent.level + 1)) : '1',
      qualificationType: parent?.qualificationType || '',
      requiredCerts: (parent?.requiredCerts || []).join('、'),
      refundPolicy: parent?.refundPolicy || '未拆封可退',
      pointsRate: String(parent?.pointsRate ?? 1)
    });
  const openEdit = (c: Category) =>
    setForm({
      id: c.id,
      name: c.name,
      code: c.code,
      type: c.type,
      parentId: c.parentId,
      level: String(c.level),
      qualificationType: c.qualificationType,
      requiredCerts: c.requiredCerts.join('、'),
      deliveryAttrs: c.deliveryAttrs.join('、'),
      refundPolicy: c.refundPolicy,
      infectionControl: c.infectionControl,
      pointsRate: String(c.pointsRate),
      sort: String(c.sort)
    });

  const save = async () => {
    if (!form) return;
    const body = {
      name: form.name.trim(),
      code: form.code.trim().toUpperCase(),
      type: form.type,
      parentId: form.parentId,
      level: Number(form.level),
      sort: Number(form.sort),
      qualificationType: form.qualificationType.trim(),
      requiredCerts: form.requiredCerts
        .split(/[、,，]/)
        .map(s => s.trim())
        .filter(Boolean),
      deliveryAttrs: form.deliveryAttrs
        .split(/[、,，]/)
        .map(s => s.trim())
        .filter(Boolean),
      refundPolicy: form.refundPolicy.trim(),
      infectionControl: form.infectionControl,
      pointsRate: Number(form.pointsRate) || 1
    };
    if (!body.name || !body.code) {
      toast('请填写类目名称与编码', 'error');
      return;
    }
    if (body.level > 3) {
      toast('类目层级不得超过 3 级', 'error');
      return;
    }
    const j = form.id ? await api(`/categories/${form.id}`, { method: 'PATCH', body }) : await api('/categories', { method: 'POST', body });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(form.id ? '类目属性已更新' : '类目已创建', 'success');
    setForm(null);
    refresh();
  };

  const confirmDelete = async () => {
    if (!delTarget) return;
    setDeleting(true);
    const j = await api(`/categories/${delTarget.id}`, { method: 'DELETE' });
    setDeleting(false);
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`类目「${delTarget.name}」已删除`, 'success');
    setDelTarget(null);
    refresh();
  };

  const toggleInfection = (key: string) => {
    if (!form) return;
    const has = form.infectionControl.includes(key);
    setForm({ ...form, infectionControl: has ? form.infectionControl.filter(k => k !== key) : [...form.infectionControl, key] });
  };

  const renderNode = (c: Category, isChild = false) => (
    <div key={c.id} className={isChild ? 'ml-8 border-l border-slate-200 pl-3' : ''}>
      <div
        className={`flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-slate-200 bg-white ${isChild ? 'mt-2' : 'mb-2'}`}
      >
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-slate-900">{c.name}</span>
            <Tag cls={TYPE_TAG[c.type] || TYPE_TAG.navigation}>{TYPE_LABEL[c.type] || c.type}</Tag>
            <span className="text-[11px] font-mono text-slate-400">{c.code}</span>
            <span className="text-[11px] text-slate-400">L{c.level}</span>
            {c.infectionControl.length > 0 && (
              <Tag cls="bg-rose-50 text-rose-700 border-rose-200">院感限制 {c.infectionControl.length}</Tag>
            )}
          </div>
          <div className="text-[11px] text-slate-500">
            资质：{c.qualificationType || '未配置'} · 证照：{c.requiredCerts.join('、') || '无'} · 配送：
            {c.deliveryAttrs.join('、') || '常规'} · 退换：{c.refundPolicy} · 积分系数 {c.pointsRate}
          </div>
          {c.infectionControl.length > 0 && (
            <div className="text-[11px] text-rose-700">
              禁入：{c.infectionControl.map(k => INFECTION_OPTIONS.find(o => o.key === k)?.label || k).join('、')}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          {!isChild && c.level < 3 && (
            <button onClick={() => openNew(c)} className="text-[11px] font-medium text-sky-700 hover:underline">
              + 二级类目
            </button>
          )}
          <button onClick={() => openEdit(c)} className="text-[11px] font-medium text-sky-700 hover:underline">
            编辑
          </button>
          <button onClick={() => setDelTarget(c)} className="text-[11px] font-medium text-rose-600 hover:underline">
            删除
          </button>
        </div>
      </div>
      {childrenOf(c.id).map(child => renderNode(child, true))}
    </div>
  );

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">商品分类树与合规属性</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            单一维度 = 患者旅程阶段；一级场景 + 二级品类，层级 ≤ 3；资质证照、配送属性、院感限制、积分系数都挂在类目上
          </p>
        </div>
        <button onClick={() => openNew()} className={BTN.primary}>
          + 新增一级类目
        </button>
      </div>

      <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-[11px] text-amber-800 leading-relaxed">
        上架校验：类目绑定必填证照后，商品未填资质证照编号不可上架；类目标记院感限制后，ICU / 隔离 / 新生儿病区自动拦截上架。
        「科室导航」不是商品类目，不能挂商品。
      </div>

      {roots.length > 0 ? <div>{roots.map(c => renderNode(c))}</div> : <Empty text="暂无类目数据" />}

      <div className={CARD}>
        <div className="text-xs font-bold text-slate-800 mb-2">一级类目建议（评审文档 10.2）</div>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2 text-[11px] text-slate-600">
          {[
            ['入院必备', '实物 · 洗漱套装/护理垫/防滑袜'],
            ['住院期间', '实物 · 食品饮料/日用百货/水果鲜花'],
            ['术后康复', '实物 · 康复器具/专科护理/营养支持'],
            ['居家管理', '服务 · 健康管理包/随访/居家护理'],
            ['科室导航', '导航 · 分类页兜底 Tab，不是商品类目']
          ].map(([n, d]) => (
            <div key={n} className="p-2 rounded-lg bg-slate-50 border border-slate-200">
              <div className="font-semibold text-slate-800">{n}</div>
              <div className="mt-0.5">{d}</div>
            </div>
          ))}
        </div>
      </div>

      {delTarget && (
        <Modal
          title="确认删除商品类目"
          onClose={() => setDelTarget(null)}
          footer={
            <>
              <button onClick={() => setDelTarget(null)} className={BTN.ghost} disabled={deleting}>
                取消
              </button>
              <button onClick={confirmDelete} className={BTN.danger} disabled={deleting}>
                {deleting ? '删除中…' : '确认删除'}
              </button>
            </>
          }
        >
          <div className="space-y-2">
            <div>
              确认删除类目 <span className="font-bold text-slate-900">{delTarget.name}</span>
              <span className="ml-1.5 font-mono text-[11px] text-slate-500">({delTarget.code})</span>？
            </div>
            <div className="text-[11px] text-slate-500">
              若该类目下存在子类目或已绑定商品，系统将自动拦截删除以保障数据一致性。
            </div>
          </div>
        </Modal>
      )}

      {form && (
        <Modal
          wide
          title={form.id ? `编辑类目 · ${form.name}` : '新增商品类目'}
          onClose={() => setForm(null)}
          footer={
            <>
              <button onClick={() => setForm(null)} className={BTN.ghost}>
                取消
              </button>
              <button onClick={save} className={BTN.primary}>
                保存类目
              </button>
            </>
          }
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={LABEL}>类目名称</label>
              <input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className={INPUT} />
            </div>
            <div>
              <label className={LABEL}>类目编码（唯一）</label>
              <input
                value={form.code}
                onChange={e => setForm({ ...form, code: e.target.value })}
                className={INPUT}
                placeholder="如 XH-STAY-FLOWER"
              />
            </div>
            <div>
              <label className={LABEL}>类型 type</label>
              <select value={form.type} onChange={e => setForm({ ...form, type: e.target.value })} className={INPUT}>
                <option value="goods">实物（库存 → 配送到床）</option>
                <option value="service">服务（开通 → 预约 → 随访）</option>
                <option value="virtual">虚拟（权益/券码预留）</option>
                <option value="navigation">导航（非商品类目）</option>
              </select>
            </div>
            <div>
              <label className={LABEL}>层级（≤ 3）</label>
              <select value={form.level} onChange={e => setForm({ ...form, level: e.target.value })} className={INPUT}>
                <option value="1">1 · 一级场景</option>
                <option value="2">2 · 二级品类</option>
                <option value="3">3 · 三级</option>
              </select>
            </div>
            <div>
              <label className={LABEL}>父类目</label>
              <select value={form.parentId} onChange={e => setForm({ ...form, parentId: e.target.value })} className={INPUT}>
                <option value="">无（一级类目）</option>
                {list
                  .filter(c => c.level === 1 && c.id !== form.id)
                  .map(c => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className={LABEL}>资质类型</label>
              <input
                value={form.qualificationType}
                onChange={e => setForm({ ...form, qualificationType: e.target.value })}
                className={INPUT}
                placeholder="如 二类医疗器械注册证"
              />
            </div>
            <div className="sm:col-span-2">
              <label className={LABEL}>必填证照（顿号或逗号分隔）</label>
              <input
                value={form.requiredCerts}
                onChange={e => setForm({ ...form, requiredCerts: e.target.value })}
                className={INPUT}
                placeholder="营业执照、医疗器械经营备案凭证"
              />
            </div>
            <div className="sm:col-span-2">
              <label className={LABEL}>配送属性（顿号或逗号分隔）</label>
              <input
                value={form.deliveryAttrs}
                onChange={e => setForm({ ...form, deliveryAttrs: e.target.value })}
                className={INPUT}
                placeholder="冷链、易碎、需当面交接"
              />
            </div>
            <div>
              <label className={LABEL}>退换政策</label>
              <input value={form.refundPolicy} onChange={e => setForm({ ...form, refundPolicy: e.target.value })} className={INPUT} />
            </div>
            <div>
              <label className={LABEL}>科室积分系数</label>
              <input
                type="number"
                step="0.1"
                min="0"
                value={form.pointsRate}
                onChange={e => setForm({ ...form, pointsRate: e.target.value })}
                className={INPUT}
              />
            </div>
          </div>
          <div>
            <label className={LABEL}>院感限制（勾选后禁止上架至对应病区）</label>
            <div className="flex flex-wrap gap-3">
              {INFECTION_OPTIONS.map(o => (
                <label key={o.key} className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.infectionControl.includes(o.key)}
                    onChange={() => toggleInfection(o.key)}
                    className="w-4 h-4"
                  />
                  {o.label}
                </label>
              ))}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
