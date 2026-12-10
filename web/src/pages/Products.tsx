import { useEffect, useState } from 'react';
import { api, money } from '../api';
import { Category, DELIVERY_MODE_OPTIONS, Product, Scope, TenantConfig, deliveryModeText } from '../types';
import { BTN, Empty, INPUT, LABEL, Modal, ScopePicker, Tag, toast } from '../ui';

interface FormState {
  id?: string;
  name: string;
  sku: string;
  category: string;
  categoryId: string;
  qualificationNo: string;
  spec: string;
  price: string;
  stock: string;
  imageUrl: string;
  deliveryModes: string[];
  listings: Scope[];
}

const emptyForm = (): FormState => ({
  name: '',
  sku: '',
  category: '',
  categoryId: '',
  qualificationNo: '',
  spec: '',
  price: '20',
  stock: '50',
  imageUrl: '',
  deliveryModes: ['bed', 'pickup'],
  listings: []
});

export default function Products({
  config,
  tick,
  refresh
}: {
  user: { role: string };
  config: TenantConfig | null;
  tick: number;
  refresh: () => void;
}) {
  const [list, setList] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [q, setQ] = useState('');
  const [form, setForm] = useState<FormState | null>(null);
  const [restock, setRestock] = useState<Product | null>(null);
  const [restockQty, setRestockQty] = useState('20');
  const [restockNote, setRestockNote] = useState('');
  const [listingTarget, setListingTarget] = useState<Product | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [listingValue, setListingValue] = useState<Scope[]>([]);

  useEffect(() => {
    (async () => {
      const [p, c] = await Promise.all([api<Product[]>('/products'), api<Category[]>('/categories')]);
      if (p.code === 0) setList(p.data);
      if (c.code === 0) setCategories(c.data);
    })();
  }, [tick]);

  const uploadImage = async (file?: File) => {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast('图片不能超过 2MB', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const j = await api<{ url: string }>('/upload/image', { method: 'POST', body: { data: String(reader.result || '') } });
      if (j.code !== 0) {
        toast(j.message, 'error');
        return;
      }
      setForm(f => (f ? { ...f, imageUrl: j.data.url } : f));
      toast('图片已上传，保存商品后生效', 'success');
    };
    reader.readAsDataURL(file);
  };

  const submitForm = async () => {
    if (!form) return;
    const price = Number(form.price);
    const stock = parseInt(form.stock, 10);
    if (!form.name.trim() || !form.sku.trim()) {
      toast('请填写商品名称与 SKU', 'error');
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      toast('单价必须是非负数字', 'error');
      return;
    }
    if (!Number.isInteger(stock) || stock < 0) {
      toast('库存必须是非负整数', 'error');
      return;
    }
    if (!form.deliveryModes.length) {
      toast('请至少选择一种配送标签', 'error');
      return;
    }
    if (form.id) {
      const j = await api(`/products/${form.id}`, {
        method: 'PATCH',
        body: {
          name: form.name,
          sku: form.sku,
          category: form.category,
          categoryId: form.categoryId,
          qualificationNo: form.qualificationNo,
          spec: form.spec,
          price,
          stock,
          imageUrl: form.imageUrl,
          deliveryModes: form.deliveryModes
        }
      });
      if (j.code !== 0) {
        toast(j.message, 'error');
        return;
      }
      toast('商品信息已更新', 'success');
    } else {
      if (!form.listings.length) {
        toast('请至少选择一个上架病区', 'warning');
        return;
      }
      const j = await api('/products', {
        method: 'POST',
        body: {
          name: form.name,
          sku: form.sku,
          category: form.category,
          categoryId: form.categoryId,
          qualificationNo: form.qualificationNo,
          spec: form.spec,
          price,
          stock,
          imageUrl: form.imageUrl,
          deliveryModes: form.deliveryModes,
          listings: form.listings
        }
      });
      if (j.code !== 0) {
        toast(j.message, 'error');
        return;
      }
      toast(`商品【${form.name}】已创建并上架 ${form.listings.length} 个病区`, 'success');
    }
    setForm(null);
    refresh();
  };

  const toggleStatus = async (p: Product) => {
    const next = p.status === 'on_sale' ? 'off_shelf' : 'on_sale';
    const j = await api(`/products/${p.id}`, { method: 'PATCH', body: { status: next } });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`【${p.name}】已${next === 'on_sale' ? '重新上架' : '下架'}`, 'info');
    refresh();
  };

  const doDelete = async () => {
    if (!deleteTarget) return;
    const j = await api(`/products/${deleteTarget.id}`, { method: 'DELETE' });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`已删除下架商品【${deleteTarget.name}】`, 'success');
    setDeleteTarget(null);
    refresh();
  };

  const doRestock = async () => {
    if (!restock) return;
    const qty = parseInt(restockQty, 10);
    if (!Number.isInteger(qty) || qty <= 0) {
      toast('补货数量必须为正整数', 'error');
      return;
    }
    const j = await api<{ stock: number }>(`/products/${restock.id}/restock`, { method: 'POST', body: { qty, note: restockNote } });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`【${restock.name}】补货 +${qty} 件，当前余量 ${j.data.stock} 件`, 'success');
    setRestock(null);
    setRestockQty('20');
    setRestockNote('');
    refresh();
  };

  const saveListings = async () => {
    if (!listingTarget) return;
    const j = await api<{ count: number }>(`/products/${listingTarget.id}/listings`, { method: 'PUT', body: { listings: listingValue } });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`【${listingTarget.name}】已覆盖 ${j.data.count} 个病区`, 'success');
    setListingTarget(null);
    refresh();
  };

  const kw = q.trim().toLowerCase();
  const filtered = list.filter(
    p => !kw || p.name.toLowerCase().includes(kw) || p.sku.toLowerCase().includes(kw) || (p.category || '').toLowerCase().includes(kw)
  );

  const deptName = (s: Scope) => {
    if (s.campusName && s.departmentName) return `${s.campusName} · ${s.departmentName}`;
    const c = config?.campuses.find(x => x.id === s.campusId);
    const d = c?.departments.find(x => x.id === s.departmentId);
    return d ? `${c?.name || ''} · ${d.name}` : s.departmentName || s.departmentId;
  };

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">商品与库存管理</h2>
          <p className="text-xs text-slate-500 mt-0.5">按院区 / 病区精细化配置可售范围，支持自定义入库补货与上下架</p>
        </div>
        <div className="flex items-center gap-2">
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="搜索商品名称、SKU 或分类…" className={`${INPUT} w-56`} />
          <button onClick={() => setForm(emptyForm())} className={BTN.primary}>
            + 新增院内商品
          </button>
        </div>
      </div>

      <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="py-3 px-3.5">商品信息 / SKU</th>
              <th className="py-3 px-3">单价</th>
              <th className="py-3 px-3">库存与销量</th>
              <th className="py-3 px-3">可售院区 / 病区</th>
              <th className="py-3 px-3">状态</th>
              <th className="py-3 px-3.5 text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map(p => (
              <tr key={p.id} className="hover:bg-slate-50/70">
                <td className="py-3 px-3.5 max-w-[240px]">
                  <div className="flex items-center gap-2">
                    {p.imageUrl && (
                      <img src={p.imageUrl} alt="" className="w-9 h-9 rounded-md object-cover border border-slate-200 shrink-0" />
                    )}
                    <div className="font-semibold text-slate-800">{p.name}</div>
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5 font-mono">
                    {p.sku} · {p.category || '未分类'} · {p.spec}
                  </div>
                  <div className="flex flex-wrap items-center gap-1 mt-1">
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px]">
                      {p.goodsType === 'service' ? '服务' : p.goodsType === 'virtual' ? '虚拟' : '实物'}
                    </span>
                    {p.qualificationNo && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px]">资质已填</span>
                    )}
                    {(p.deliveryModes || []).map(m => (
                      <span key={m} className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 text-[10px]">
                        {deliveryModeText(m)}
                      </span>
                    ))}
                  </div>
                </td>
                <td className="py-3 px-3 font-bold text-slate-900 tabular-nums">{money(p.price)}</td>
                <td className="py-3 px-3 tabular-nums">
                  <div className={`font-semibold ${p.stock <= 15 ? 'text-rose-600' : 'text-emerald-700'}`}>余量：{p.stock} 件</div>
                  <div className="text-[11px] text-slate-400">
                    初始 {p.initialStock} · 已售 {p.soldCount}
                  </div>
                </td>
                <td className="py-3 px-3 max-w-[220px]">
                  <div className="text-[11px] text-slate-600">
                    已覆盖 <span className="font-bold text-sky-700">{p.listings.length}</span> 个病区
                  </div>
                  <div className="text-[10px] text-slate-400 truncate mt-0.5" title={p.listings.map(deptName).join('；')}>
                    {p.listings.slice(0, 2).map(deptName).join('、') || '暂未配置上架病区'}
                  </div>
                </td>
                <td className="py-3 px-3">
                  <Tag
                    cls={
                      p.status === 'on_sale'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-slate-100 text-slate-500 border-slate-200'
                    }
                  >
                    {p.status === 'on_sale' ? '在售中' : '已下架'}
                  </Tag>
                </td>
                <td className="py-3 px-3.5 text-right space-x-1.5 whitespace-nowrap">
                  <button
                    onClick={() => setRestock(p)}
                    className="px-2.5 py-1 text-[11px] font-medium bg-sky-600 hover:bg-sky-700 text-white rounded"
                  >
                    + 自定义补货
                  </button>
                  <button
                    onClick={() => {
                      setListingTarget(p);
                      setListingValue(p.listings);
                    }}
                    className="px-2.5 py-1 text-[11px] font-medium bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 rounded"
                  >
                    配置上架病区 ›
                  </button>
                  <button
                    onClick={() =>
                      setForm({
                        id: p.id,
                        name: p.name,
                        sku: p.sku,
                        category: p.category,
                        categoryId: p.categoryId || '',
                        qualificationNo: p.qualificationNo || '',
                        imageUrl: p.imageUrl || '',
                        deliveryModes: p.deliveryModes?.length ? p.deliveryModes : ['bed', 'pickup'],
                        spec: p.spec,
                        price: String(p.price),
                        stock: String(p.stock),
                        listings: p.listings
                      })
                    }
                    className="px-2.5 py-1 text-[11px] font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 rounded"
                  >
                    编辑
                  </button>
                  <button
                    onClick={() => toggleStatus(p)}
                    className="px-2.5 py-1 text-[11px] font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 rounded"
                  >
                    {p.status === 'on_sale' ? '下架' : '上架'}
                  </button>
                  {p.status === 'off_shelf' && (
                    <button
                      onClick={() => setDeleteTarget(p)}
                      className="px-2.5 py-1 text-[11px] font-medium bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 rounded"
                    >
                      删除
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {filtered.length === 0 && (
          <div className="p-6">
            <Empty text="未匹配到商品记录" />
          </div>
        )}
      </div>

      {form && (
        <Modal
          title={form.id ? '编辑商品信息' : '新增院内商品'}
          onClose={() => setForm(null)}
          footer={
            <>
              <button onClick={() => setForm(null)} className={BTN.ghost}>
                取消
              </button>
              <button onClick={submitForm} className={BTN.primary}>
                {form.id ? '保存修改' : '创建并上架'}
              </button>
            </>
          }
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className={LABEL}>商品名称</label>
              <input
                value={form.name}
                onChange={e => setForm({ ...form, name: e.target.value })}
                placeholder="如：成人护理垫"
                className={INPUT}
              />
            </div>
            <div>
              <label className={LABEL}>SKU 编码</label>
              <input
                value={form.sku}
                onChange={e => setForm({ ...form, sku: e.target.value })}
                disabled={!!form.id}
                placeholder="如：SKU-XH-199"
                className={`${INPUT} font-mono disabled:bg-slate-50`}
              />
            </div>
            <div>
              <label className={LABEL}>商品类目（属性与资质由类目决定）</label>
              <select
                value={form.categoryId}
                onChange={e => {
                  const c = categories.find(x => x.id === e.target.value);
                  setForm({ ...form, categoryId: e.target.value, category: c ? c.name : '' });
                }}
                className={INPUT}
              >
                <option value="">不指定类目</option>
                {categories
                  .filter(c => c.type !== 'navigation')
                  .map(c => (
                    <option key={c.id} value={c.id}>
                      {c.level > 1 ? '　└ ' : ''}
                      {c.name}（{c.type === 'goods' ? '实物' : c.type === 'service' ? '服务' : '虚拟'}）
                    </option>
                  ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className={LABEL}>配送标签（可多选，至少一项；下单时按商品能力限制可选方式）</label>
              <div className="flex flex-wrap gap-2">
                {DELIVERY_MODE_OPTIONS.map(m => {
                  const on = form.deliveryModes.includes(m.value);
                  return (
                    <button
                      key={m.value}
                      type="button"
                      title={m.hint}
                      onClick={() =>
                        setForm({
                          ...form,
                          deliveryModes: on ? form.deliveryModes.filter(x => x !== m.value) : [...form.deliveryModes, m.value]
                        })
                      }
                      className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition ${on ? 'bg-sky-600 text-white border-sky-600' : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'}`}
                    >
                      {on ? '✓ ' : ''}
                      {m.label}
                    </button>
                  );
                })}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">快递到家由外部配送系统承运；仅配送到病床订单进入院内骑手接单大厅。</div>
            </div>
            <div>
              <label className={LABEL}>资质证照编号（类目要求时必填）</label>
              <input
                value={form.qualificationNo}
                onChange={e => setForm({ ...form, qualificationNo: e.target.value })}
                placeholder="如 医疗器械经营备案凭证编号"
                className={INPUT}
              />
            </div>
            <div className="sm:col-span-2">
              <label className={LABEL}>商品主图（JPG / PNG / WebP / GIF，≤2MB）</label>
              <div className="flex items-center gap-3">
                {form.imageUrl && (
                  <img src={form.imageUrl} alt="商品主图" className="w-14 h-14 rounded-lg object-cover border border-slate-200" />
                )}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={e => uploadImage(e.target.files?.[0])}
                  className="text-xs"
                />
                <button type="button" onClick={() => setForm({ ...form, imageUrl: '' })} className={BTN.ghost}>
                  清除
                </button>
              </div>
              <input
                value={form.imageUrl}
                onChange={e => setForm({ ...form, imageUrl: e.target.value })}
                placeholder="也可直接填写图片 URL"
                className={`${INPUT} mt-2`}
              />
            </div>
            <div>
              <label className={LABEL}>规格</label>
              <input
                value={form.spec}
                onChange={e => setForm({ ...form, spec: e.target.value })}
                placeholder="如：10片/包"
                className={INPUT}
              />
            </div>
            <div>
              <label className={LABEL}>单价（元）</label>
              <input
                type="number"
                min={0}
                step="0.5"
                value={form.price}
                onChange={e => setForm({ ...form, price: e.target.value })}
                className={`${INPUT} tabular-nums`}
              />
            </div>
            <div>
              <label className={LABEL}>{form.id ? '当前库存（件）' : '初始库存（件）'}</label>
              <input
                type="number"
                min={0}
                step={1}
                value={form.stock}
                onChange={e => setForm({ ...form, stock: e.target.value })}
                className={`${INPUT} tabular-nums`}
              />
            </div>
          </div>
          {!form.id && (
            <div>
              <label className={LABEL}>上架院区 / 病区（可多选）</label>
              <ScopePicker
                campuses={config?.campuses || []}
                value={form.listings}
                onChange={next => setForm({ ...form, listings: next })}
              />
            </div>
          )}
        </Modal>
      )}

      {restock && (
        <Modal
          title="自定义数量补货入库"
          onClose={() => setRestock(null)}
          footer={
            <>
              <button onClick={() => setRestock(null)} className={BTN.ghost}>
                取消
              </button>
              <button onClick={doRestock} className={BTN.primary}>
                确认入库
              </button>
            </>
          }
        >
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
            <div className="font-semibold text-slate-800">{restock.name}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              SKU：{restock.sku} · 当前余量 {restock.stock} 件
            </div>
          </div>
          <div>
            <label className={LABEL}>本次补货数量（件）</label>
            <input
              type="number"
              min={1}
              step={1}
              value={restockQty}
              onChange={e => setRestockQty(e.target.value)}
              className={`${INPUT} tabular-nums`}
            />
          </div>
          <div>
            <label className={LABEL}>入库备注</label>
            <input
              value={restockNote}
              onChange={e => setRestockNote(e.target.value)}
              placeholder="如：病区常规备货入库"
              className={INPUT}
            />
          </div>
        </Modal>
      )}

      {listingTarget && (
        <Modal
          title={`配置上架病区 · ${listingTarget.name}`}
          onClose={() => setListingTarget(null)}
          footer={
            <>
              <button onClick={() => setListingTarget(null)} className={BTN.ghost}>
                取消
              </button>
              <button onClick={saveListings} className={BTN.primary}>
                保存上架范围
              </button>
            </>
          }
        >
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
            <div className="font-semibold text-slate-800">{listingTarget.name}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">当前已覆盖 {listingTarget.listings.length} 个病区，勾选即实时生效</div>
          </div>
          <ScopePicker campuses={config?.campuses || []} value={listingValue} onChange={setListingValue} />
        </Modal>
      )}

      {deleteTarget && (
        <Modal
          title="确认删除已下架商品"
          onClose={() => setDeleteTarget(null)}
          footer={
            <>
              <button onClick={() => setDeleteTarget(null)} className={BTN.ghost}>
                取消
              </button>
              <button
                onClick={doDelete}
                className="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-rose-600 hover:bg-rose-700 text-white transition"
              >
                确认删除
              </button>
            </>
          }
        >
          <div className="p-3 rounded-lg bg-rose-50/70 border border-rose-200 text-rose-800 space-y-1 text-xs">
            <div className="font-semibold">
              即将删除已下架商品：【{deleteTarget.name}】（SKU：{deleteTarget.sku}）
            </div>
            <div className="text-[11px] text-rose-700">
              删除后将同步清理该商品的病区上架配置、库存台账与效期批次记录，历史已完成订单不受影响；此操作不可撤销。
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
