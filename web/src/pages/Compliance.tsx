import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { ComplianceReviewItem, ForbiddenWord, InventoryLot, Product, TenantConfig, User } from '../types';
import { BTN, CARD, Empty, INPUT, LABEL, Modal, Tag, toast } from '../ui';

const REVIEW_BADGE: Record<string, { label: string; cls: string }> = {
  pending_review: { label: '待审核', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  approved: { label: '已通过', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  rejected: { label: '已驳回', cls: 'bg-rose-50 text-rose-700 border-rose-200' }
};

export default function Compliance({ user, config, tick }: { user: User; config: TenantConfig | null; tick: number }) {
  const [sub, setSub] = useState<'reviews' | 'words' | 'lots' | 'inbound'>('reviews');
  const [inboundOrders, setInboundOrders] = useState<{
    id: string; campusName: string; totalQty: number; totalCost: number; status: string; operator: string; note: string; reverseReason: string; createdAt: string;
    items: { name: string; sku: string; qty: number; unitCost: number; lotNo: string; expireDate: string }[];
  }[]>([]);
  const [scanCode, setScanCode] = useState('');
  const [scannedProd, setScannedProd] = useState<Product | null>(null);
  const [inbForm, setInbForm] = useState({ campusId: '', productId: '', qty: '20', unitCost: '15', lotNo: '', expireDate: '', note: '' });
  const [reviews, setReviews] = useState<ComplianceReviewItem[]>([]);
  const [words, setWords] = useState<ForbiddenWord[]>([]);
  const [lots, setLots] = useState<InventoryLot[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [filter, setFilter] = useState('all');

  // 禁用词与文案检测
  const [newWord, setNewWord] = useState('');
  const [testText, setTestText] = useState('');
  const [testResult, setTestResult] = useState<{ ok: boolean; hits: { word: string }[] } | null>(null);

  // 驳回弹窗
  const [rejectItem, setRejectItem] = useState<ComplianceReviewItem | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // 新增批次弹窗
  const [lotModal, setLotModal] = useState(false);
  const [lotForm, setLotForm] = useState({
    productId: '',
    campusId: '',
    lotNo: '',
    productionDate: '',
    expireDate: '',
    qty: '50',
    syncInventory: true
  });

  const load = async () => {
    const [r1, r2, r3, r4, r5] = await Promise.all([
      api<ComplianceReviewItem[]>(`/compliance/reviews${filter !== 'all' ? `?reviewStatus=${filter}` : ''}`),
      api<ForbiddenWord[]>('/compliance/forbidden-words'),
      api<InventoryLot[]>('/inventory/lots'),
      api<Product[]>('/products'),
      api<typeof inboundOrders>('/inbound-orders')
    ]);
    if (r1.code === 0) setReviews(r1.data);
    if (r2.code === 0) setWords(r2.data);
    if (r3.code === 0) setLots(r3.data);
    if (r4.code === 0) setProducts(r4.data);
    if (r5.code === 0) setInboundOrders(r5.data);
  };

  useEffect(() => {
    load();
  }, [tick, filter]);

  const scanExpiredCerts = async () => {
    const j = await api<{ offShelfCount: number }>('/compliance/scan-expired', { method: 'POST' });
    if (j.code !== 0) return toast(j.message, 'error');
    toast(j.data.offShelfCount ? `已自动下架 ${j.data.offShelfCount} 件资质过期商品` : '扫描完成，暂无资质过期在售商品', j.data.offShelfCount ? 'warning' : 'success');
    load();
  };

  const runBarcodeScan = async () => {
    if (!scanCode.trim()) return toast('请输入或扫描商品条码/SKU', 'warning');
    const j = await api<Product>(`/products/scan?barcode=${encodeURIComponent(scanCode.trim())}`);
    if (j.code !== 0) { setScannedProd(null); return toast(j.message, 'error'); }
    setScannedProd(j.data);
    setInbForm(f => ({ ...f, productId: j.data.id, campusId: f.campusId || config?.campuses[0]?.id || '' }));
    toast(`扫码匹配：${j.data.name}`, 'success');
  };

  const createInbound = async () => {
    const cid = inbForm.campusId || config?.campuses[0]?.id || '';
    const pid = inbForm.productId || products[0]?.id || '';
    if (!cid || !pid) return toast('请选择院区与商品', 'warning');
    const j = await api('/inbound-orders', {
      method: 'POST',
      body: {
        campusId: cid,
        note: inbForm.note || '常规扫码入库',
        items: [{ productId: pid, qty: parseInt(inbForm.qty, 10) || 1, unitCost: Number(inbForm.unitCost) || 0, lotNo: inbForm.lotNo, expireDate: inbForm.expireDate }]
      }
    });
    if (j.code !== 0) return toast(j.message, 'error');
    toast('正式入库单已提交锁定（不可修改，仅可冲红）', 'success');
    load();
  };

  const reverseInbound = async (id: string) => {
    const reason = window.prompt('请输入入库单冲红原因（必填）：', '数量录入有误冲红');
    if (!reason || !reason.trim()) return;
    const j = await api(`/inbound-orders/${id}/reverse`, { method: 'POST', body: { reason: reason.trim() } });
    if (j.code !== 0) return toast(j.message, 'error');
    toast('入库单已冲红并回扣库存', 'info');
    load();
  };

  const submitReview = async (id: string) => {
    const j = await api(`/compliance/products/${id}/submit-review`, { method: 'POST' });
    if (j.code !== 0) return toast(j.message, 'error');
    toast('已提交上架审核', 'success');
    load();
  };

  const approveReview = async (id: string) => {
    const j = await api(`/compliance/products/${id}/review`, {
      method: 'POST',
      body: { action: 'approve' }
    });
    if (j.code !== 0) return toast(j.message, 'error');
    toast('审核通过并已上架', 'success');
    load();
  };

  const confirmReject = async () => {
    if (!rejectItem) return;
    if (!rejectReason.trim()) return toast('请填写驳回原因', 'warning');
    const j = await api(`/compliance/products/${rejectItem.id}/review`, {
      method: 'POST',
      body: { action: 'reject', reason: rejectReason.trim() }
    });
    if (j.code !== 0) return toast(j.message, 'error');
    toast('已驳回该商品', 'info');
    setRejectItem(null);
    setRejectReason('');
    load();
  };

  const addWord = async () => {
    if (!newWord.trim()) return toast('请输入禁用词', 'warning');
    const j = await api('/compliance/forbidden-words', {
      method: 'POST',
      body: { word: newWord.trim(), category: 'medical_claim' }
    });
    if (j.code !== 0) return toast(j.message, 'error');
    toast('禁用词已添加', 'success');
    setNewWord('');
    load();
  };

  const delWord = async (id: string) => {
    const j = await api(`/compliance/forbidden-words/${id}`, { method: 'DELETE' });
    if (j.code !== 0) return toast(j.message, 'error');
    toast('已删除禁用词', 'info');
    load();
  };

  const runCheckText = async () => {
    if (!testText.trim()) return;
    const j = await api<{ ok: boolean; hits: { word: string }[] }>('/compliance/check-text', {
      method: 'POST',
      body: { text: testText }
    });
    if (j.code === 0) setTestResult(j.data);
  };

  const saveLot = async () => {
    const j = await api('/inventory/lots', {
      method: 'POST',
      body: { ...lotForm, qty: parseInt(lotForm.qty, 10) }
    });
    if (j.code !== 0) return toast(j.message, 'error');
    toast('批号效期记录已创建', 'success');
    setLotModal(false);
    load();
  };

  const toggleLotStatus = async (lot: InventoryLot) => {
    const next = lot.status === 'locked' ? 'active' : 'locked';
    const j = await api(`/inventory/lots/${lot.id}`, {
      method: 'PATCH',
      body: { status: next }
    });
    if (j.code !== 0) return toast(j.message, 'error');
    toast(next === 'locked' ? '已锁定该批次（禁止出库）' : '已解锁该批次', 'success');
    load();
  };

  const pendingCnt = reviews.filter(r => r.reviewStatus === 'pending_review').length;
  const certAlertCnt = reviews.filter(r => r.certAlert).length;
  const nearExpCnt = lots.filter(l => l.nearExpiry || l.expired).length;

  return (
    <div className="space-y-4">
      {/* 顶部概览 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className={CARD}>
          <div className="text-xs text-slate-500">待合规审核商品</div>
          <div className="text-2xl font-bold text-amber-600 mt-1 tabular-nums">{pendingCnt}</div>
          <div className="text-[11px] text-slate-400 mt-1">同院医院管理员 / 运营管理员互审，提交人≠审核人</div>
        </div>
        <div className={CARD}>
          <div className="text-xs text-slate-500">医疗禁用词库</div>
          <div className="text-2xl font-bold text-slate-800 mt-1 tabular-nums">{words.length}</div>
          <div className="text-[11px] text-slate-400 mt-1">FR-GDS-008 上架自动拦截</div>
        </div>
        <div className={CARD}>
          <div className="text-xs text-slate-500">资质 30 天到期预警</div>
          <div className="text-2xl font-bold text-rose-600 mt-1 tabular-nums">{certAlertCnt}</div>
          <div className="text-[11px] text-slate-400 mt-1">FR-GDS-009 过期自动拦截</div>
        </div>
        <div className={CARD}>
          <div className="text-xs text-slate-500">近效期 / 过期批次（≤90天）</div>
          <div className="text-2xl font-bold text-orange-600 mt-1 tabular-nums">{nearExpCnt}</div>
          <div className="text-[11px] text-slate-400 mt-1">FR-INV-005 FEFO 先到期先出</div>
        </div>
      </div>

      {/* 子标签切换 */}
      <div className="flex items-center gap-2">
        {[
          { k: 'reviews', label: '商品上架合规审核 & 资质预警' },
          { k: 'words', label: '医疗禁用词库 & 文案检测' },
          { k: 'lots', label: '批号效期台账（FEFO）' },
          { k: 'inbound', label: '正式入库单与冲红 / 扫码核对' }
        ].map(t => (
          <button
            key={t.k}
            onClick={() => setSub(t.k as typeof sub)}
            className={sub === t.k ? BTN.primary : BTN.ghost}
          >
            {t.label}
          </button>
        ))}
      </div>

      {sub === 'reviews' && (
        <div className={CARD + ' space-y-3'}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">商品上架合规审核</h3>
              <p className="text-xs text-slate-500 mt-0.5">同一医院账号内的医院管理员与运营管理员可互相提审与审批，不受上下级层级限制；提交人与审核人不可为同一账号。审核通过时自动复检医疗禁用词与资质证照有效期。</p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button onClick={scanExpiredCerts} className={BTN.amber}>扫描过期资质自动下架</button>
              {['all', 'pending_review', 'approved', 'rejected'].map(st => (
                <button
                  key={st}
                  onClick={() => setFilter(st)}
                  className={`px-2.5 py-1 rounded-lg text-xs border ${
                    filter === st ? 'bg-sky-50 border-sky-300 text-sky-700 font-semibold' : 'bg-white border-slate-200 text-slate-600'
                  }`}
                >
                  {st === 'all' ? '全部' : REVIEW_BADGE[st]?.label}
                </button>
              ))}
            </div>
          </div>

          {!reviews.length ? (
            <Empty text="暂无符合条件的商品记录" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-slate-500">
                    <th className="py-2 pr-3">商品 / SKU</th>
                    <th className="py-2 pr-3">售价 / 成本</th>
                    <th className="py-2 pr-3">资质证号 & 效期</th>
                    <th className="py-2 pr-3">审核状态</th>
                    <th className="py-2 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {reviews.map(r => {
                    const rb = REVIEW_BADGE[r.reviewStatus || 'approved'] || REVIEW_BADGE.approved;
                    const sameActor = r.submittedBy && r.submittedBy === user.id;
                    return (
                      <tr key={r.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold text-slate-800">{r.name}</div>
                          <div className="text-[11px] text-slate-400">{r.sku} · {r.category}</div>
                          {r.offShelfReason && <div className="text-[11px] text-rose-600 mt-0.5">驳回/下架原因：{r.offShelfReason}</div>}
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums">
                          <div>¥{r.price.toFixed(2)}</div>
                          <div className="text-[11px] text-slate-400">成本 ¥{(r.costPrice || 0).toFixed(2)}</div>
                        </td>
                        <td className="py-2.5 pr-3">
                          <div>{r.qualificationNo || <span className="text-slate-400">未填证号</span>}</div>
                          {r.certExpireAt && (
                            <div className={`text-[11px] ${r.certAlert ? 'text-rose-600 font-semibold' : 'text-slate-400'}`}>
                              效期至 {r.certExpireAt}{r.certDaysLeft !== null ? `（剩 ${r.certDaysLeft} 天）` : ''}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 pr-3">
                          <Tag cls={rb.cls}>{rb.label}</Tag>
                        </td>
                        <td className="py-2.5 text-right space-x-1.5 whitespace-nowrap">
                          <button onClick={() => submitReview(r.id)} className={BTN.ghost}>提审</button>
                          <button
                            onClick={() => approveReview(r.id)}
                            disabled={!!sameActor}
                            title={sameActor ? '提交人与审核人不能为同一账号' : '审核通过并上架'}
                            className={BTN.success}
                          >
                            通过
                          </button>
                          <button
                            onClick={() => {
                              setRejectItem(r);
                              setRejectReason('');
                            }}
                            disabled={!!sameActor}
                            className={BTN.danger}
                          >
                            驳回
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {sub === 'words' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className={CARD + ' space-y-3'}>
            <h3 className="text-sm font-bold text-slate-900">医疗禁用词库（FR-GDS-008）</h3>
            <div className="flex gap-2">
              <input
                value={newWord}
                onChange={e => setNewWord(e.target.value)}
                placeholder="输入新增禁用词，如：包治百病、根治、特效药…"
                className={INPUT}
              />
              <button onClick={addWord} className={BTN.primary + ' shrink-0'}>添加</button>
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              {words.map(w => (
                <span key={w.id} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-xs">
                  <span>{w.word}</span>
                  <button onClick={() => delWord(w.id)} className="text-rose-400 hover:text-rose-700 font-bold">×</button>
                </span>
              ))}
              {!words.length && <div className="text-xs text-slate-400">暂无禁用词</div>}
            </div>
          </div>

          <div className={CARD + ' space-y-3'}>
            <h3 className="text-sm font-bold text-slate-900">商品标题 / 描述实时合规检测</h3>
            <textarea
              rows={4}
              value={testText}
              onChange={e => setTestText(e.target.value)}
              placeholder="粘贴待上架商品标题或宣传文案，实时校验是否触碰医疗宣传禁用词…"
              className={INPUT}
            />
            <div className="flex items-center justify-between">
              <button onClick={runCheckText} className={BTN.primary}>立即检测</button>
              {testResult && (
                testResult.ok ? (
                  <Tag cls="bg-emerald-50 text-emerald-700 border-emerald-200">✓ 未命中禁用词，文案合规</Tag>
                ) : (
                  <Tag cls="bg-rose-50 text-rose-700 border-rose-200">
                    命中禁用词：{testResult.hits.map(h => h.word).join('、')}
                  </Tag>
                )
              )}
            </div>
          </div>
        </div>
      )}

      {sub === 'lots' && (
        <div className={CARD + ' space-y-3'}>
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">批号效期台账（FEFO 先到期先出）</h3>
              <p className="text-xs text-slate-500 mt-0.5">按有效期升序排列，距过期 ≤90 天自动近效期预警，已过期批次自动锁定禁止售卖。</p>
            </div>
            <button
              onClick={() => {
                setLotForm({
                  productId: products[0]?.id || '',
                  campusId: config?.campuses[0]?.id || '',
                  lotNo: '',
                  productionDate: '',
                  expireDate: '',
                  qty: '50',
                  syncInventory: true
                });
                setLotModal(true);
              }}
              className={BTN.primary}
            >
              + 新增批次入库
            </button>
          </div>
          {!lots.length ? (
            <Empty text="暂无批号效期记录，点击右上角新增批次" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-slate-500">
                    <th className="py-2 pr-3">商品 / 院区</th>
                    <th className="py-2 pr-3">生产批号</th>
                    <th className="py-2 pr-3">生产 / 有效期</th>
                    <th className="py-2 pr-3">批次余量</th>
                    <th className="py-2 pr-3">效期状态</th>
                    <th className="py-2 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lots.map(l => (
                    <tr key={l.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-slate-800">{l.productName || l.productId}</div>
                        <div className="text-[11px] text-slate-400">{l.sku} · {l.campusName || l.campusId}</div>
                      </td>
                      <td className="py-2.5 pr-3 font-mono">{l.lotNo}</td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        <div>至 {l.expireDate}</div>
                        {l.productionDate && <div className="text-[11px] text-slate-400">产于 {l.productionDate}</div>}
                      </td>
                      <td className="py-2.5 pr-3 font-semibold tabular-nums">{l.qty}</td>
                      <td className="py-2.5 pr-3">
                        {l.expired ? (
                          <Tag cls="bg-rose-50 text-rose-700 border-rose-200">已过期（{l.daysLeft}天）</Tag>
                        ) : l.nearExpiry ? (
                          <Tag cls="bg-amber-50 text-amber-700 border-amber-200">近效期（剩{l.daysLeft}天）</Tag>
                        ) : (
                          <Tag cls="bg-emerald-50 text-emerald-700 border-emerald-200">正常（剩{l.daysLeft}天）</Tag>
                        )}
                        {l.status === 'locked' && <span className="ml-1.5 text-[11px] text-rose-600 font-semibold">[已锁定]</span>}
                      </td>
                      <td className="py-2.5 text-right">
                        <button onClick={() => toggleLotStatus(l)} className={l.status === 'locked' ? BTN.ghost : BTN.danger}>
                          {l.status === 'locked' ? '解锁' : '锁定停售'}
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

      {sub === 'inbound' && (
        <div className="space-y-4">
          <div className={CARD + ' space-y-3'}>
            <div>
              <h3 className="text-sm font-bold text-slate-900">条码扫码核对 & 正式入库单建单（PRD FR-INV-006 / 007）</h3>
              <p className="text-xs text-slate-500 mt-0.5">支持扫码枪输入条码/SKU 自动带出商品；正式入库单提交后不可篡改，仅允许冲红回扣库存。</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <input value={scanCode} onChange={e => setScanCode(e.target.value)} onKeyDown={e => e.key === 'Enter' && runBarcodeScan()} placeholder="扫码枪输入或键入条码 / SKU 后回车…" className={INPUT + ' !w-72 font-mono'} />
              <button onClick={runBarcodeScan} className={BTN.ghost}>扫码识别</button>
              {scannedProd && <Tag cls="bg-emerald-50 text-emerald-700 border-emerald-200">已识别：{scannedProd.name}（当前库存 {scannedProd.stock}）</Tag>}
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-6 gap-2.5 pt-1">
              <select value={inbForm.campusId || config?.campuses[0]?.id || ''} onChange={e => setInbForm(f => ({ ...f, campusId: e.target.value }))} className={INPUT}>
                {(config?.campuses || []).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <select value={inbForm.productId || products[0]?.id || ''} onChange={e => setInbForm(f => ({ ...f, productId: e.target.value }))} className={INPUT}>
                {products.map(p => <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>)}
              </select>
              <input type="number" value={inbForm.qty} onChange={e => setInbForm(f => ({ ...f, qty: e.target.value }))} placeholder="入库数量" className={INPUT} />
              <input type="number" step="0.01" value={inbForm.unitCost} onChange={e => setInbForm(f => ({ ...f, unitCost: e.target.value }))} placeholder="进价(元)" className={INPUT} />
              <input value={inbForm.lotNo} onChange={e => setInbForm(f => ({ ...f, lotNo: e.target.value }))} placeholder="批号(选填)" className={INPUT} />
              <input type="date" value={inbForm.expireDate} onChange={e => setInbForm(f => ({ ...f, expireDate: e.target.value }))} className={INPUT} />
            </div>
            <div className="flex items-center gap-2">
              <input value={inbForm.note} onChange={e => setInbForm(f => ({ ...f, note: e.target.value }))} placeholder="入库备注…" className={INPUT + ' !w-64'} />
              <button onClick={createInbound} className={BTN.primary}>提交正式入库单</button>
            </div>
          </div>

          <div className={CARD + ' space-y-3'}>
            <h3 className="text-sm font-bold text-slate-900">历史入库单据（不可修改，支持冲红）</h3>
            {!inboundOrders.length ? (
              <Empty text="暂无正式入库单" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-left text-slate-500">
                      <th className="py-2 pr-3">单号 / 时间</th>
                      <th className="py-2 pr-3">院区 / 明细</th>
                      <th className="py-2 pr-3">总数量 / 进价总额</th>
                      <th className="py-2 pr-3">状态</th>
                      <th className="py-2 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {inboundOrders.map(io => (
                      <tr key={io.id}>
                        <td className="py-2.5 pr-3">
                          <div className="font-mono text-[11px]">{io.id}</div>
                          <div className="text-[11px] text-slate-400">{io.createdAt} · {io.operator}</div>
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold">{io.campusName || '—'}</div>
                          <div className="text-[11px] text-slate-500">{io.items.map(i => `${i.name} × ${i.qty}`).join('；')}</div>
                          {io.reverseReason && <div className="text-[11px] text-rose-600">冲红原因：{io.reverseReason}</div>}
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums">{io.totalQty} 件 · ¥{io.totalCost.toFixed(2)}</td>
                        <td className="py-2.5 pr-3">
                          <Tag cls={io.status === 'reversed' ? 'bg-slate-100 text-slate-600 border-slate-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}>
                            {io.status === 'reversed' ? '已冲红' : '已确认锁定'}
                          </Tag>
                        </td>
                        <td className="py-2.5 text-right">
                          <button onClick={() => reverseInbound(io.id)} disabled={io.status === 'reversed'} className={BTN.danger}>冲红</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {rejectItem && (
        <Modal
          title={`驳回审核：${rejectItem.name}`}
          onClose={() => setRejectItem(null)}
          footer={
            <>
              <button onClick={() => setRejectItem(null)} className={BTN.ghost}>取消</button>
              <button onClick={confirmReject} className={BTN.danger}>确认驳回</button>
            </>
          }
        >
          <div>
            <label className={LABEL}>驳回原因（必填）</label>
            <textarea
              rows={3}
              value={rejectReason}
              onChange={e => setRejectReason(e.target.value)}
              placeholder="请填写具体的驳回修改意见…"
              className={INPUT}
            />
          </div>
        </Modal>
      )}

      {lotModal && (
        <Modal
          title="新增批号效期记录"
          onClose={() => setLotModal(false)}
          footer={
            <>
              <button onClick={() => setLotModal(false)} className={BTN.ghost}>取消</button>
              <button onClick={saveLot} className={BTN.primary}>保存批次</button>
            </>
          }
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={LABEL}>商品</label>
              <select value={lotForm.productId} onChange={e => setLotForm(f => ({ ...f, productId: e.target.value }))} className={INPUT}>
                {products.map(p => <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>)}
              </select>
            </div>
            <div>
              <label className={LABEL}>院区</label>
              <select value={lotForm.campusId} onChange={e => setLotForm(f => ({ ...f, campusId: e.target.value }))} className={INPUT}>
                {(config?.campuses || []).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className={LABEL}>生产批号</label>
              <input value={lotForm.lotNo} onChange={e => setLotForm(f => ({ ...f, lotNo: e.target.value }))} placeholder="LOT20261201" className={INPUT} />
            </div>
            <div>
              <label className={LABEL}>批次数量</label>
              <input type="number" value={lotForm.qty} onChange={e => setLotForm(f => ({ ...f, qty: e.target.value }))} className={INPUT} />
            </div>
            <div>
              <label className={LABEL}>生产日期</label>
              <input type="date" value={lotForm.productionDate} onChange={e => setLotForm(f => ({ ...f, productionDate: e.target.value }))} className={INPUT} />
            </div>
            <div>
              <label className={LABEL}>有效期至（必填）</label>
              <input type="date" value={lotForm.expireDate} onChange={e => setLotForm(f => ({ ...f, expireDate: e.target.value }))} className={INPUT} />
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-600 pt-1">
            <input type="checkbox" checked={lotForm.syncInventory} onChange={e => setLotForm(f => ({ ...f, syncInventory: e.target.checked }))} />
            同步增加对应院区三维库存余量
          </label>
        </Modal>
      )}
    </div>
  );
}
