import { useEffect, useState } from 'react';
import { api, money } from '../api';
import { InventoryAlert, InventoryRow, Product, PurchaseOrder, StockCheck, Supplier } from '../types';
import { BTN, CARD, Empty, INPUT, LABEL, Modal, Tag, toast } from '../ui';

/** 供应链：供应商、入库单、退货入库、月结盘点、三维库存（评审文档 P1-2） */
export default function Supply({ tick, refresh }: { user: { role: string }; config: unknown; tick: number; refresh: () => void }) {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [checks, setChecks] = useState<StockCheck[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [supplierForm, setSupplierForm] = useState(false);
  const [supplierName, setSupplierName] = useState('');
  const [poForm, setPoForm] = useState(false);
  const [poSupplier, setPoSupplier] = useState('');
  const [poProduct, setPoProduct] = useState('');
  const [poQty, setPoQty] = useState('20');
  const [poCost, setPoCost] = useState('10');
  const [checkForm, setCheckForm] = useState(false);
  const [checkProduct, setCheckProduct] = useState('');
  const [checkActual, setCheckActual] = useState('0');
  const [inventory, setInventory] = useState<InventoryRow[]>([]);
  const [alerts, setAlerts] = useState<InventoryAlert[]>([]);
  const [restock, setRestock] = useState<InventoryAlert | null>(null);
  const [restockQty, setRestockQty] = useState('20');
  const [restockNote, setRestockNote] = useState('低库存预警补货');

  const load = () => {
    api<Supplier[]>('/suppliers').then(j => j.code === 0 && setSuppliers(j.data));
    api<PurchaseOrder[]>('/purchase-orders').then(j => j.code === 0 && setOrders(j.data));
    api<StockCheck[]>('/stock-checks').then(j => j.code === 0 && setChecks(j.data));
    api<Product[]>('/products').then(j => j.code === 0 && setProducts(j.data));
    api<InventoryRow[]>('/inventory').then(j => j.code === 0 && setInventory(j.data));
    api<InventoryAlert[]>('/inventory/alerts').then(j => j.code === 0 && setAlerts(j.data));
  };
  useEffect(() => {
    load();
  }, [tick]);

  const act = async (path: string, body: unknown, msg: string) => {
    const j = await api(path, { method: 'POST', body });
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
        <h2 className="text-base font-bold text-slate-900">供应链与库存台账</h2>
        <p className="text-xs text-slate-500 mt-0.5">院区 × 店铺 × 仓库三维库存、低库存预警、供应商准入、采购入库与月度盘点</p>
      </div>

      <div className={CARD}>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-bold text-slate-800">
            低库存预警 <span className="text-rose-600">({alerts.length})</span>
          </h3>
          <span className="text-[11px] text-slate-400">可用量 ≤ 安全库存，点击可直接补货</span>
        </div>
        {alerts.length === 0 ? (
          <Empty text="当前没有低库存预警" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs min-w-[640px]">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  {['商品', '院区', '可用 / 安全库存', '操作'].map(h => (
                    <th key={h} className="text-left px-3 py-2 border-b border-slate-200">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {alerts.map(a => (
                  <tr key={a.productId + a.campusId}>
                    <td className="px-3 py-2 border-b border-slate-100 font-semibold">
                      {a.productName}
                      <div className="text-[11px] text-slate-400 font-mono">{a.sku}</div>
                    </td>
                    <td className="px-3 py-2 border-b border-slate-100">{a.campusName || a.campusId}</td>
                    <td className="px-3 py-2 border-b border-slate-100 font-mono text-rose-600">
                      {a.available} / {a.safety}
                    </td>
                    <td className="px-3 py-2 border-b border-slate-100">
                      <button className={BTN.primary} onClick={() => setRestock(a)}>
                        一键补货
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className={CARD}>
        <div className="mb-3">
          <h3 className="text-sm font-bold text-slate-800">三维库存台账（院区 × 店铺 × 仓库）</h3>
          <p className="text-[11px] text-slate-400 mt-0.5">可用 = 总量 − 锁定 − 已售；下单预占、支付转已售、取消释放、退款回补均在此留痕</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs min-w-[820px]">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                {['商品', '院区', '店铺', '仓库', '总量', '锁定', '已售', '可用', '安全库存'].map(h => (
                  <th key={h} className="text-left px-3 py-2 border-b border-slate-200">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {inventory.map(i => (
                <tr key={i.id} className={i.lowStock ? 'bg-rose-50/40' : ''}>
                  <td className="px-3 py-2 border-b border-slate-100 font-semibold">{i.productName}</td>
                  <td className="px-3 py-2 border-b border-slate-100">{i.campusName || i.campusId}</td>
                  <td className="px-3 py-2 border-b border-slate-100">{i.merchantName || '自营'}</td>
                  <td className="px-3 py-2 border-b border-slate-100 font-mono">{i.warehouseCode}</td>
                  <td className="px-3 py-2 border-b border-slate-100 font-mono">{i.totalQty}</td>
                  <td className="px-3 py-2 border-b border-slate-100 font-mono text-amber-700">{i.lockedQty}</td>
                  <td className="px-3 py-2 border-b border-slate-100 font-mono">{i.soldQty}</td>
                  <td
                    className={
                      'px-3 py-2 border-b border-slate-100 font-mono font-bold ' + (i.lowStock ? 'text-rose-600' : 'text-emerald-700')
                    }
                  >
                    {i.available}
                  </td>
                  <td className="px-3 py-2 border-b border-slate-100 font-mono">{i.safetyQty}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {inventory.length === 0 && <Empty text="暂无库存台账" />}
        </div>
      </div>

      <div className={CARD}>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-bold text-slate-800">供应商台账</h3>
          <button onClick={() => setSupplierForm(true)} className={BTN.primary}>
            + 新增供应商
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs min-w-[760px]">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                {['供应商', '联系人', '联系电话', '资质编号', '状态'].map(h => (
                  <th key={h} className="text-left px-3 py-2 border-b border-slate-200">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {suppliers.map(s => (
                <tr key={s.id}>
                  <td className="px-3 py-2 border-b border-slate-100 font-semibold">{s.name}</td>
                  <td className="px-3 py-2 border-b border-slate-100">{s.contactName || '-'}</td>
                  <td className="px-3 py-2 border-b border-slate-100 font-mono">{s.contactPhone || '-'}</td>
                  <td className="px-3 py-2 border-b border-slate-100 font-mono">{s.qualificationNo || '-'}</td>
                  <td className="px-3 py-2 border-b border-slate-100">
                    <Tag cls="bg-emerald-50 text-emerald-700 border-emerald-200">合作中</Tag>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {suppliers.length === 0 && <Empty text="暂无供应商" />}
        </div>
      </div>

      <div className={CARD}>
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-800">采购入库单</h3>
            <p className="text-xs text-slate-500 mt-0.5">创建后在途库存增加；确认收货后转为可用库存并写入库存日志</p>
          </div>
          <button
            onClick={() => {
              setPoSupplier(suppliers[0]?.id || '');
              setPoProduct(products[0]?.id || '');
              setPoForm(true);
            }}
            className={BTN.primary}
          >
            + 新建入库单
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs min-w-[900px]">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                {['入库单号', '供应商', '金额', '明细', '状态', '操作'].map(h => (
                  <th key={h} className="text-left px-3 py-2 border-b border-slate-200">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {orders.map(o => (
                <tr key={o.id}>
                  <td className="px-3 py-2 border-b border-slate-100 font-mono font-semibold">{o.id}</td>
                  <td className="px-3 py-2 border-b border-slate-100">{o.supplierName}</td>
                  <td className="px-3 py-2 border-b border-slate-100 tabular-nums">{money(o.totalAmount)}</td>
                  <td className="px-3 py-2 border-b border-slate-100">{o.items.map(i => `${i.productName} ×${i.qty}`).join('；')}</td>
                  <td className="px-3 py-2 border-b border-slate-100">
                    <Tag
                      cls={
                        o.status === 'received'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-amber-50 text-amber-700 border-amber-200'
                      }
                    >
                      {o.status === 'received' ? '已入库' : '在途'}
                    </Tag>
                  </td>
                  <td className="px-3 py-2 border-b border-slate-100">
                    {o.status === 'draft' && (
                      <button onClick={() => act(`/purchase-orders/${o.id}/receive`, {}, '已确认收货，库存已更新')} className={BTN.success}>
                        确认收货
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {orders.length === 0 && <Empty text="暂无入库单" />}
        </div>
      </div>

      <div className={CARD}>
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-800">库存盘点</h3>
            <p className="text-xs text-slate-500 mt-0.5">账面与实盘差异自动调整库存并留痕（月结盘点）</p>
          </div>
          <button
            onClick={() => {
              setCheckProduct(products[0]?.id || '');
              setCheckForm(true);
            }}
            className={BTN.primary}
          >
            + 新增盘点
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs min-w-[820px]">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                {['商品', '账面库存', '实盘库存', '差异', '备注', '操作人', '时间'].map(h => (
                  <th key={h} className="text-left px-3 py-2 border-b border-slate-200">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {checks.map(c => (
                <tr key={c.id}>
                  <td className="px-3 py-2 border-b border-slate-100 font-semibold">{c.productName}</td>
                  <td className="px-3 py-2 border-b border-slate-100 tabular-nums">{c.bookStock}</td>
                  <td className="px-3 py-2 border-b border-slate-100 tabular-nums">{c.actualStock}</td>
                  <td
                    className={`px-3 py-2 border-b border-slate-100 tabular-nums font-semibold ${c.difference < 0 ? 'text-rose-600' : 'text-emerald-700'}`}
                  >
                    {c.difference > 0 ? '+' : ''}
                    {c.difference}
                  </td>
                  <td className="px-3 py-2 border-b border-slate-100">{c.note || '-'}</td>
                  <td className="px-3 py-2 border-b border-slate-100">{c.operator}</td>
                  <td className="px-3 py-2 border-b border-slate-100">{c.createdAt}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {checks.length === 0 && <Empty text="暂无盘点记录" />}
        </div>
      </div>

      {supplierForm && (
        <Modal
          title="新增供应商"
          onClose={() => setSupplierForm(false)}
          footer={
            <>
              <button onClick={() => setSupplierForm(false)} className={BTN.ghost}>
                取消
              </button>
              <button onClick={() => act('/suppliers', { name: supplierName }, '供应商已创建')} className={BTN.primary}>
                保存
              </button>
            </>
          }
        >
          <div>
            <label className={LABEL}>供应商名称</label>
            <input value={supplierName} onChange={e => setSupplierName(e.target.value)} className={INPUT} />
          </div>
        </Modal>
      )}

      {poForm && (
        <Modal
          title="新建采购入库单"
          onClose={() => setPoForm(false)}
          footer={
            <>
              <button onClick={() => setPoForm(false)} className={BTN.ghost}>
                取消
              </button>
              <button
                onClick={() =>
                  act(
                    '/purchase-orders',
                    {
                      supplierId: poSupplier,
                      items: [{ productId: poProduct, qty: Number(poQty), unitCost: Number(poCost) }]
                    },
                    '入库单已创建，在途库存已增加'
                  )
                }
                className={BTN.primary}
              >
                创建入库单
              </button>
            </>
          }
        >
          <div>
            <label className={LABEL}>供应商</label>
            <select value={poSupplier} onChange={e => setPoSupplier(e.target.value)} className={INPUT}>
              {suppliers.map(s => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL}>入库商品</label>
            <select value={poProduct} onChange={e => setPoProduct(e.target.value)} className={INPUT}>
              {products
                .filter(p => p.goodsType === 'goods')
                .map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={LABEL}>入库数量</label>
              <input type="number" min="1" value={poQty} onChange={e => setPoQty(e.target.value)} className={INPUT} />
            </div>
            <div>
              <label className={LABEL}>进货单价（元）</label>
              <input type="number" min="0" step="0.1" value={poCost} onChange={e => setPoCost(e.target.value)} className={INPUT} />
            </div>
          </div>
        </Modal>
      )}

      {restock && (
        <Modal
          title={`补货：${restock.productName}`}
          onClose={() => setRestock(null)}
          footer={
            <>
              <button onClick={() => setRestock(null)} className={BTN.ghost}>
                取消
              </button>
              <button
                className={BTN.primary}
                onClick={async () => {
                  const j = await api(`/products/${restock.productId}/restock`, {
                    method: 'POST',
                    body: { qty: Number(restockQty), campusId: restock.campusId, note: restockNote }
                  });
                  if (j.code !== 0) {
                    toast(j.message, 'error');
                    return;
                  }
                  toast('补货成功，已写入院区库存台账', 'success');
                  setRestock(null);
                  refresh();
                  load();
                }}
              >
                确认补货
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <div className="text-xs text-slate-500">
              院区：{restock.campusName || restock.campusId}　当前可用：{restock.available}　安全库存：{restock.safety}
            </div>
            <div>
              <label className={LABEL}>补货数量</label>
              <input type="number" min="1" value={restockQty} onChange={e => setRestockQty(e.target.value)} className={INPUT} />
            </div>
            <div>
              <label className={LABEL}>备注</label>
              <input value={restockNote} onChange={e => setRestockNote(e.target.value)} className={INPUT} />
            </div>
          </div>
        </Modal>
      )}

      {checkForm && (
        <Modal
          title="新增库存盘点"
          onClose={() => setCheckForm(false)}
          footer={
            <>
              <button onClick={() => setCheckForm(false)} className={BTN.ghost}>
                取消
              </button>
              <button
                onClick={() =>
                  act(
                    '/stock-checks',
                    { productId: checkProduct, actualStock: Number(checkActual), note: '月度盘点' },
                    '盘点完成，库存已调整'
                  )
                }
                className={BTN.primary}
              >
                保存盘点
              </button>
            </>
          }
        >
          <div>
            <label className={LABEL}>盘点商品</label>
            <select value={checkProduct} onChange={e => setCheckProduct(e.target.value)} className={INPUT}>
              {products
                .filter(p => p.goodsType === 'goods')
                .map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label className={LABEL}>实盘数量</label>
            <input type="number" min="0" value={checkActual} onChange={e => setCheckActual(e.target.value)} className={INPUT} />
          </div>
        </Modal>
      )}
    </div>
  );
}
