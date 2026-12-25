import { useEffect, useMemo, useState } from 'react';
import { api, downloadCsv } from '../api';
import { DoctorPortalData, DoctorSummary, TenantConfig, TenantSummary, User } from '../types';
import { stepMeta } from '../theme';
import { BTN, Empty, INPUT, LABEL, Modal, Tag, toast } from '../ui';
import { downloadDoctorQrPng, generateQrMatrix } from '../utils/qrcode';

const money = (n: number) => `¥${Number(n || 0).toFixed(2)}`;

const MODE_LABEL: Record<string, string> = {
  bed: '配送到病床',
  delivery: '配送到病床',
  pickup: '到店自取',
  express: '快递到家'
};

function fmtLocalDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function defaultMonthRange(): { start: string; end: string } {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  return { start: fmtLocalDate(start), end: fmtLocalDate(now) };
}

function QrSvg({ value, size = 168 }: { value: string; size?: number }) {
  const matrix = useMemo(() => generateQrMatrix(value), [value]);
  const n = matrix.length;
  const quiet = 3;
  const total = n + quiet * 2;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${total} ${total}`}
      className="bg-white rounded-xl border border-slate-200 p-1.5 shadow-sm block"
      role="img"
      aria-label={`推荐二维码 ${value}`}
    >
      <rect width={total} height={total} fill="#ffffff" />
      {matrix.map((row, r) =>
        row.map((dark, c) =>
          dark ? <rect key={`${r}-${c}`} x={c + quiet} y={r + quiet} width={1} height={1} fill="#0f172a" /> : null
        )
      )}
    </svg>
  );
}

export default function DoctorServicePage({
  user,
  config,
  tenants,
  tick,
  refresh
}: {
  user: User;
  config: TenantConfig | null;
  tenants: TenantSummary[];
  tick: number;
  refresh: () => void;
}) {
  const isDoctor = user.role === 'doctor';
  const isPlatform = user.role === 'platform_admin';
  const canManageDoctor = user.role === 'platform_admin' || user.role === 'hospital_admin';

  // 管理端医生列表状态
  const [doctors, setDoctors] = useState<DoctorSummary[]>([]);
  const [docSearch, setDocSearch] = useState('');
  const [qrModalDoc, setQrModalDoc] = useState<DoctorSummary | null>(null);
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>('');

  // 白名单快速开通医生弹窗
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newDept, setNewDept] = useState('');
  const [newCommissionRate, setNewCommissionRate] = useState('0');
  const [newTenantId, setNewTenantId] = useState('');

  // 修改分成比例弹窗（管理员可在医生列表或医生用户管理页随时修改）
  const [rateModalDoc, setRateModalDoc] = useState<{ id: string; name: string; phone: string; referralCode: string; commissionRate: number } | null>(null);
  const [editRateInput, setEditRateInput] = useState('0');

  // 医生工作台 / 钻取视角状态（收入 + 专属用户管理 + 商城订单详情）
  const [portal, setPortal] = useState<DoctorPortalData | null>(null);
  const [portalLoading, setPortalLoading] = useState(false);
  const [portalTab, setPortalTab] = useState<'income' | 'patients' | 'orders'>('income');
  const [portalSearch, setPortalSearch] = useState('');
  const [payFilter, setPayFilter] = useState<'all' | 'paid' | 'unpaid'>('all');
  const [patientFilterOpenid, setPatientFilterOpenid] = useState('');
  const [portalTick, setPortalTick] = useState(0);

  // 收入自定义时间段筛选
  const initRange = useMemo(() => defaultMonthRange(), []);
  const [incomeStartInput, setIncomeStartInput] = useState(initRange.start);
  const [incomeEndInput, setIncomeEndInput] = useState(initRange.end);
  const [incomeQuery, setIncomeQuery] = useState<{ startDate: string; endDate: string; all: boolean }>({
    startDate: initRange.start,
    endDate: initRange.end,
    all: false
  });
  const [incomePreset, setIncomePreset] = useState<'today' | '7d' | 'month' | 'prevMonth' | '30d' | 'all' | 'custom'>('month');

  useEffect(() => {
    if (!newTenantId) setNewTenantId(config?.id || tenants[0]?.id || '');
  }, [config, tenants, newTenantId]);

  // 加载医生列表（管理员视图）
  useEffect(() => {
    if (isDoctor) return;
    (async () => {
      const j = await api<DoctorSummary[]>('/doctors');
      if (j.code === 0) setDoctors(j.data);
    })();
  }, [isDoctor, tick, portalTick]);

  // 加载医生个人工作台或管理员钻取详情
  useEffect(() => {
    if (!isDoctor && !selectedDoctorId) {
      setPortal(null);
      return;
    }
    let cancelled = false;
    (async () => {
      setPortalLoading(true);
      const qs = new URLSearchParams();
      if (portalSearch.trim()) qs.set('q', portalSearch.trim());
      if (payFilter !== 'all') qs.set('payStatus', payFilter);
      if (patientFilterOpenid) qs.set('openid', patientFilterOpenid);
      if (incomeQuery.all) {
        qs.set('incomeAll', '1');
      } else {
        if (incomeQuery.startDate) qs.set('incomeStartDate', incomeQuery.startDate);
        if (incomeQuery.endDate) qs.set('incomeEndDate', incomeQuery.endDate);
      }
      const path = isDoctor ? '/doctors/my-portal' : `/doctors/${selectedDoctorId}/portal`;
      const j = await api<DoctorPortalData>(`${path}${qs.toString() ? '?' + qs.toString() : ''}`);
      if (!cancelled) {
        setPortalLoading(false);
        if (j.code === 0) setPortal(j.data);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isDoctor, selectedDoctorId, portalSearch, payFilter, patientFilterOpenid, incomeQuery, tick, portalTick]);

  const applyIncomePreset = (preset: 'today' | '7d' | 'month' | 'prevMonth' | '30d' | 'all') => {
    const now = new Date();
    const today = fmtLocalDate(now);
    setIncomePreset(preset);
    if (preset === 'all') {
      setIncomeStartInput('');
      setIncomeEndInput('');
      setIncomeQuery({ startDate: '', endDate: '', all: true });
      return;
    }
    let start = today;
    let end = today;
    if (preset === '7d') {
      const d = new Date(now);
      d.setDate(d.getDate() - 6);
      start = fmtLocalDate(d);
    } else if (preset === 'month') {
      start = fmtLocalDate(new Date(now.getFullYear(), now.getMonth(), 1));
    } else if (preset === 'prevMonth') {
      start = fmtLocalDate(new Date(now.getFullYear(), now.getMonth() - 1, 1));
      end = fmtLocalDate(new Date(now.getFullYear(), now.getMonth(), 0));
    } else if (preset === '30d') {
      const d = new Date(now);
      d.setDate(d.getDate() - 29);
      start = fmtLocalDate(d);
    }
    setIncomeStartInput(start);
    setIncomeEndInput(end);
    setIncomeQuery({ startDate: start, endDate: end, all: false });
  };

  const applyCustomIncomeRange = () => {
    if (!incomeStartInput && !incomeEndInput) {
      applyIncomePreset('all');
      return;
    }
    if (incomeStartInput && incomeEndInput && incomeStartInput > incomeEndInput) {
      toast('开始日期不能晚于结束日期', 'error');
      return;
    }
    setIncomePreset('custom');
    setIncomeQuery({ startDate: incomeStartInput, endDate: incomeEndInput, all: false });
  };

  const copyText = async (txt: string, label: string) => {
    try {
      await navigator.clipboard.writeText(txt);
      toast(`已复制${label}`, 'success');
    } catch {
      toast(`${label}：${txt}`, 'info');
    }
  };

  const submitCreateDoctor = async () => {
    if (!newName.trim() || !newPhone.trim()) {
      toast('请填写医生姓名与手机号', 'error');
      return;
    }
    if (!/^1\d{10}$/.test(newPhone.trim())) {
      toast('手机号格式不正确', 'error');
      return;
    }
    const parsedRate = Number(newCommissionRate === '' ? 0 : newCommissionRate);
    if (!Number.isFinite(parsedRate) || parsedRate < 0 || parsedRate > 100) {
      toast('用户订单金额分成比例须在 0~100% 之间', 'error');
      return;
    }
    const j = await api<{ id: string; referralCode?: string; commissionRate?: number }>('/staff', {
      method: 'POST',
      body: {
        name: newName.trim(),
        phone: newPhone.trim(),
        role: 'doctor',
        tenantId: isPlatform ? newTenantId : undefined,
        title: newTitle.trim(),
        departmentName: newDept.trim(),
        commissionRate: parsedRate,
        scopes: []
      }
    });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`已通过白名单开通医生账号（推荐码 ${j.data.referralCode || ''}，分成比例 ${parsedRate}%，初始密码 123456）`, 'success');
    setCreateOpen(false);
    setNewName('');
    setNewPhone('');
    setNewTitle('');
    setNewDept('');
    setNewCommissionRate('0');
    refresh();
    setPortalTick(t => t + 1);
  };

  const openRateEditor = (target: { id: string; name: string; phone: string; referralCode: string; commissionRate?: number }) => {
    const rate = Number(target.commissionRate || 0);
    setRateModalDoc({
      id: target.id,
      name: target.name,
      phone: target.phone,
      referralCode: target.referralCode,
      commissionRate: rate
    });
    setEditRateInput(String(rate));
  };

  const submitUpdateRate = async () => {
    if (!rateModalDoc) return;
    const parsed = Number(editRateInput === '' ? 0 : editRateInput);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
      toast('用户订单金额分成比例须在 0~100% 之间', 'error');
      return;
    }
    const j = await api(`/doctors/${rateModalDoc.id}/profile`, {
      method: 'PATCH',
      body: { commissionRate: parsed }
    });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`已将 ${rateModalDoc.name} 的订单分成比例调整为 ${parsed}%`, 'success');
    setRateModalDoc(null);
    setPortalTick(t => t + 1);
    refresh();
  };

  const filteredDoctors = doctors.filter(d => {
    if (!docSearch.trim()) return true;
    const ql = docSearch.trim().toLowerCase();
    return (
      d.name.toLowerCase().includes(ql) ||
      d.phone.includes(ql) ||
      d.referralCode.toLowerCase().includes(ql) ||
      (d.departmentName || '').toLowerCase().includes(ql) ||
      (d.tenantName || '').toLowerCase().includes(ql)
    );
  });

  const adminTotals = useMemo(() => {
    return doctors.reduce(
      (acc, d) => ({
        count: acc.count + 1,
        patients: acc.patients + (d.totalPatients || 0),
        paidOrders: acc.paidOrders + (d.paidOrderCount || 0),
        paidGmv: Math.round((acc.paidGmv + (d.paidGmv || 0)) * 100) / 100,
        totalIncome: Math.round((acc.totalIncome + (d.totalIncome || 0)) * 100) / 100
      }),
      { count: 0, patients: 0, paidOrders: 0, paidGmv: 0, totalIncome: 0 }
    );
  }, [doctors]);

  // 弹窗：修改用户订单金额分成比例（两个视图共用）
  const rateModalEl = rateModalDoc && (
    <Modal
      title={`修改用户订单金额分成比例 · ${rateModalDoc.name}`}
      onClose={() => setRateModalDoc(null)}
      footer={
        <>
          <button onClick={() => setRateModalDoc(null)} className={BTN.ghost}>
            取消
          </button>
          <button onClick={submitUpdateRate} className={BTN.primary}>
            保存比例
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
          <div className="font-bold text-slate-900">
            {rateModalDoc.name}（{rateModalDoc.phone}）
          </div>
          <div className="text-slate-500">
            专属推荐码：<span className="font-mono font-bold text-sky-700">{rateModalDoc.referralCode}</span> · 当前分成比例：
            <span className="font-mono font-bold text-amber-700">{rateModalDoc.commissionRate}%</span>
          </div>
        </div>
        <div>
          <label className={LABEL}>用户订单金额分成比例（0 ~ 100%）</label>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={0}
              max={100}
              step={0.5}
              value={editRateInput}
              onChange={e => setEditRateInput(e.target.value)}
              className={`${INPUT} font-mono`}
            />
            <span className="text-xs font-bold text-slate-600 shrink-0">%</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            调整后立即同步至医生工作台的「收入」看板（总收入 / 月度收入 / 日收入及自定义时段收入明细）。
          </div>
        </div>
      </div>
    </Modal>
  );

  const handleExportStatement = async () => {
    const qs = new URLSearchParams();
    if (incomeQuery.all) {
      qs.set('incomeAll', '1');
    } else {
      if (incomeQuery.startDate) qs.set('incomeStartDate', incomeQuery.startDate);
      if (incomeQuery.endDate) qs.set('incomeEndDate', incomeQuery.endDate);
    }
    const basePath = isDoctor ? '/doctors/my-portal/export' : `/doctors/${selectedDoctorId}/export`;
    const r = await downloadCsv(`${basePath}?${qs.toString()}`, `医生收入对账单_${portal?.doctor?.name || 'doctor'}.csv`);
    if (!r.ok) toast(r.message || '导出对账单失败', 'error');
    else toast('收入对账单 CSV 已导出', 'success');
  };

  const handleExportSummary = async () => {
    const r = await downloadCsv('/doctors/export-summary', '医生分成汇总对账单.csv');
    if (!r.ok) toast(r.message || '导出汇总对账单失败', 'error');
    else toast('医生分成汇总对账单 CSV 已导出', 'success');
  };

  // ==================== 视图 A：医生专属工作台（收入看板 + 专属用户管理 + 商城订单详情） ====================
  if (isDoctor || selectedDoctorId) {
    const doc = portal?.doctor;
    const sum = portal?.summary;
    const inc = portal?.income;
    const qrPayload = doc ? `https://carenexus.local/mp?dr=${doc.referralCode}&path=${encodeURIComponent(doc.miniProgramPath)}` : '';
    const qrScanValue = doc ? doc.miniProgramPath : '';

    return (
      <div className="space-y-4">
        {!isDoctor && (
          <div className="flex items-center justify-between gap-2">
            <button
              onClick={() => {
                setSelectedDoctorId('');
                setPatientFilterOpenid('');
                setPortalSearch('');
                setPayFilter('all');
              }}
              className={BTN.ghost}
            >
              ← 返回医生列表
            </button>
            <span className="text-xs text-slate-500">管理端实时钻取视图 · 数据与医生工作台完全同步</span>
          </div>
        )}

        {/* 医生信息 + 专属推荐二维码卡片 */}
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-5 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-5">
          <div className="space-y-2.5 flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-extrabold text-slate-900">{doc?.name || user.name}</h2>
              {doc?.title && <Tag cls="bg-sky-50 text-sky-700 border-sky-200">{doc.title}</Tag>}
              {doc?.departmentName && <Tag cls="bg-teal-50 text-teal-700 border-teal-200">{doc.departmentName}</Tag>}
              <Tag cls="bg-indigo-50 text-indigo-700 border-indigo-200">医生专属工作台</Tag>
              <Tag cls="bg-amber-50 text-amber-800 border-amber-200">
                订单分成比例：{Number(doc?.commissionRate ?? sum?.commissionRate ?? 0)}%
              </Tag>
            </div>
            <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>所属医院：{doc?.tenantName || config?.name || '-'}</span>
              <span>白名单手机：{doc?.phone || user.phone}</span>
              <span>
                专属推荐码：<span className="font-mono font-bold text-sky-700">{doc?.referralCode || '生成中…'}</span>
              </span>
            </div>
            <div className="p-3 rounded-xl bg-sky-50/80 border border-sky-200/80 text-xs text-sky-900 leading-relaxed">
              <strong>业绩归属规则（首次归属永久锁定）：</strong>
              患者或家属首次扫描您的专属推荐二维码进入医院线上商城后，即永久成为您的专属用户；其后续在商城产生的<strong>全部已付款订单业绩</strong>均实时归属您名下，并按设定比例实时核算收入，即使以后再扫描其他医生二维码进入，仍以首次归属为准。
            </div>
            {doc && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  onClick={() => downloadDoctorQrPng(qrScanValue, doc.name, doc.referralCode, doc.tenantName)}
                  className={BTN.primary}
                >
                  下载推荐二维码 PNG
                </button>
                <button onClick={() => copyText(doc.referralCode, '医生推荐码')} className={BTN.ghost}>
                  复制推荐码
                </button>
                <button onClick={() => copyText(doc.miniProgramPath, '小程序扫码路径')} className={BTN.ghost}>
                  复制小程序路径
                </button>
                {canManageDoctor && (
                  <button
                    onClick={() => openRateEditor(doc)}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 transition"
                  >
                    修改分成比例（{Number(doc.commissionRate || 0)}%）
                  </button>
                )}
                <button onClick={() => setPortalTick(t => t + 1)} className={BTN.ghost}>
                  {portalLoading ? '刷新中…' : '刷新实时数据'}
                </button>
              </div>
            )}
          </div>

          {doc && (
            <div className="shrink-0 flex flex-col items-center gap-1.5 p-3 rounded-2xl bg-slate-50 border border-slate-200/80">
              <QrSvg value={qrScanValue} size={148} />
              <div className="text-[11px] font-mono font-bold text-sky-700">{doc.referralCode}</div>
              <div className="text-[10px] text-slate-400" title={qrPayload}>
                微信扫码永久归属
              </div>
            </div>
          )}
        </div>

        {/* 实时业务 KPI 卡片 */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-sm">
            <div className="text-xs text-slate-500">专属用户总数</div>
            <div className="text-2xl font-extrabold text-slate-900 mt-1 font-mono">{sum?.totalPatients ?? 0}</div>
            <div className="text-[11px] text-slate-400 mt-0.5">已付款用户 {sum?.paidPatients ?? 0} 人</div>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-sm">
            <div className="text-xs text-slate-500">已付款订单数</div>
            <div className="text-2xl font-extrabold text-sky-700 mt-1 font-mono">{sum?.paidOrderCount ?? 0}</div>
            <div className="text-[11px] text-slate-400 mt-0.5">待付款订单 {sum?.pendingOrderCount ?? 0} 笔</div>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-sm">
            <div className="text-xs text-slate-500">累计已付款业绩</div>
            <div className="text-2xl font-extrabold text-amber-600 mt-1 font-mono">{money(sum?.paidGmv ?? 0)}</div>
            <div className="text-[11px] text-slate-400 mt-0.5">今日已付 {money(sum?.todayPaidGmv ?? 0)}</div>
          </div>
          <div className="bg-gradient-to-br from-emerald-50 to-teal-50 rounded-2xl border border-emerald-200/90 p-4 shadow-sm">
            <div className="text-xs text-emerald-700 font-semibold">累计总收入金额</div>
            <div className="text-2xl font-extrabold text-emerald-800 mt-1 font-mono">{money(sum?.totalIncome ?? 0)}</div>
            <div className="text-[11px] text-emerald-700/80 mt-0.5">
              本月 {money(sum?.monthIncome ?? 0)} · 今日 {money(sum?.dayIncome ?? 0)}
            </div>
          </div>
        </div>

        {/* 子页签切换：收入 / 专属用户管理 / 商城订单详情 */}
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => setPortalTab('income')}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition ${
                  portalTab === 'income' ? 'bg-emerald-600 text-white shadow-sm' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                收入看板与明细
              </button>
              <button
                onClick={() => setPortalTab('patients')}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition ${
                  portalTab === 'patients' ? 'bg-sky-600 text-white shadow-sm' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                专属用户管理（{portal?.patients.length ?? 0}）
              </button>
              <button
                onClick={() => setPortalTab('orders')}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition ${
                  portalTab === 'orders' ? 'bg-sky-600 text-white shadow-sm' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                商城订单详情（{portal?.orders.length ?? 0}）
              </button>
              {patientFilterOpenid && portalTab === 'orders' && (
                <button
                  onClick={() => setPatientFilterOpenid('')}
                  className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-medium text-amber-700 hover:bg-amber-100"
                >
                  已筛选单用户订单 ×
                </button>
              )}
            </div>

            {portalTab !== 'income' && (
              <div className="flex flex-wrap items-center gap-2">
                {portalTab === 'orders' && (
                  <div className="flex items-center bg-slate-100 rounded-xl p-0.5 text-[11px]">
                    {(
                      [
                        ['all', '全部'],
                        ['paid', '已付款(计入业绩)'],
                        ['unpaid', '待付款']
                      ] as const
                    ).map(([k, lb]) => (
                      <button
                        key={k}
                        onClick={() => setPayFilter(k)}
                        className={`px-2.5 py-1 rounded-lg font-medium transition ${
                          payFilter === k ? 'bg-white text-sky-700 shadow-sm' : 'text-slate-600'
                        }`}
                      >
                        {lb}
                      </button>
                    ))}
                  </div>
                )}
                <input
                  value={portalSearch}
                  onChange={e => setPortalSearch(e.target.value)}
                  placeholder={portalTab === 'patients' ? '搜姓名 / 手机 / 床号 / 科室' : '搜订单号 / 姓名 / 手机 / 商品'}
                  className={`${INPUT} !w-56 !py-1.5 text-xs`}
                />
              </div>
            )}
          </div>

          {/* 1. 收入栏：总收入 / 月度收入 / 日收入看板 + 特别时间段查询 */}
          {portalTab === 'income' ? (
            <div className="p-5 space-y-5">
              {/* 三维收入金额看板 */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50/90 to-white p-4 shadow-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-emerald-800">总收入金额</span>
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-mono font-semibold">
                      比例 {inc?.commissionRate ?? 0}%
                    </span>
                  </div>
                  <div className="text-3xl font-extrabold text-emerald-700 font-mono mt-2">
                    {money(inc?.totalIncome ?? 0)}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1.5 flex items-center justify-between">
                    <span>累计已付款 {inc?.totalPaidOrders ?? 0} 笔</span>
                    <span className="font-mono">净业绩 {money(inc?.totalPaidGmv ?? 0)}</span>
                  </div>
                  {(inc?.totalRefundedAmount ?? 0) > 0 && (
                    <div className="text-[10px] text-rose-600 mt-1 font-mono">
                      已自动扣减退款 -{money(inc?.totalRefundedAmount ?? 0)}
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-sky-200 bg-gradient-to-br from-sky-50/90 to-white p-4 shadow-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-sky-800">月度收入金额</span>
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 font-mono">
                      {inc?.monthLabel || '本月'}
                    </span>
                  </div>
                  <div className="text-3xl font-extrabold text-sky-700 font-mono mt-2">
                    {money(inc?.monthIncome ?? 0)}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1.5 flex items-center justify-between">
                    <span>本月已付款 {inc?.monthPaidOrders ?? 0} 笔</span>
                    <span className="font-mono">净业绩 {money(inc?.monthPaidGmv ?? 0)}</span>
                  </div>
                  {(inc?.monthRefundedAmount ?? 0) > 0 && (
                    <div className="text-[10px] text-rose-600 mt-1 font-mono">
                      已扣减退款 -{money(inc?.monthRefundedAmount ?? 0)}
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50/90 to-white p-4 shadow-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-amber-800">日收入金额</span>
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-mono">
                      {inc?.dayLabel || '今日'}
                    </span>
                  </div>
                  <div className="text-3xl font-extrabold text-amber-700 font-mono mt-2">
                    {money(inc?.dayIncome ?? 0)}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1.5 flex items-center justify-between">
                    <span>今日已付款 {inc?.dayPaidOrders ?? 0} 笔</span>
                    <span className="font-mono">净业绩 {money(inc?.dayPaidGmv ?? 0)}</span>
                  </div>
                  {(inc?.dayRefundedAmount ?? 0) > 0 && (
                    <div className="text-[10px] text-rose-600 mt-1 font-mono">
                      已扣减退款 -{money(inc?.dayRefundedAmount ?? 0)}
                    </div>
                  )}
                </div>
              </div>

              {/* 特别时间段查询工具条 */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-slate-800">特别时间段收入查询</div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        ['today', '今日'],
                        ['7d', '近7天'],
                        ['month', '本月'],
                        ['prevMonth', '上月'],
                        ['30d', '近30天'],
                        ['all', '全部']
                      ] as const
                    ).map(([k, lb]) => (
                      <button
                        key={k}
                        onClick={() => applyIncomePreset(k)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                          incomePreset === k
                            ? 'bg-sky-600 text-white shadow-sm'
                            : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {lb}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="flex items-center gap-1.5 text-xs text-slate-600">
                    <span>开始日期</span>
                    <input
                      type="date"
                      value={incomeStartInput}
                      onChange={e => setIncomeStartInput(e.target.value)}
                      className={`${INPUT} !w-40 !py-1.5 font-mono text-xs bg-white`}
                    />
                  </div>
                  <span className="text-slate-400 text-xs">至</span>
                  <div className="flex items-center gap-1.5 text-xs text-slate-600">
                    <span>结束日期</span>
                    <input
                      type="date"
                      value={incomeEndInput}
                      onChange={e => setIncomeEndInput(e.target.value)}
                      className={`${INPUT} !w-40 !py-1.5 font-mono text-xs bg-white`}
                    />
                  </div>
                  <button onClick={applyCustomIncomeRange} className={BTN.primary}>
                    查询时段收入
                  </button>
                  <button
                    onClick={handleExportStatement}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 transition"
                  >
                    导出对账单 CSV
                  </button>
                  {canManageDoctor && doc && (
                    <button
                      onClick={() => openRateEditor(doc)}
                      className="ml-auto px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 transition"
                    >
                      调整分成比例（当前 {inc?.commissionRate ?? 0}%）
                    </button>
                  )}
                </div>

                {/* 所选时段汇总条 */}
                {inc?.range && (
                  <div className="rounded-xl bg-white border border-slate-200/90 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="text-slate-600">
                      查询时段：
                      <span className="font-mono font-bold text-slate-900">
                        {inc.range.isAll
                          ? '全部历史记录'
                          : `${inc.range.startDate || '不限'} 至 ${inc.range.endDate || '不限'}`}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-5">
                      <span>
                        计入业绩订单：<strong className="font-mono text-slate-900">{inc.range.orderCount} 笔</strong>
                      </span>
                      <span>
                        时段净实付：<strong className="font-mono text-slate-900">{money(inc.range.paidGmv)}</strong>
                      </span>
                      {(inc.range.refundedAmount ?? 0) > 0 && (
                        <span className="text-rose-600">
                          已退扣减：<strong className="font-mono">-{money(inc.range.refundedAmount ?? 0)}</strong>
                        </span>
                      )}
                      <span>
                        分成比例：<strong className="font-mono text-amber-700">{inc.commissionRate}%</strong>
                      </span>
                      <span>
                        时段收入合计：<strong className="font-mono text-base text-emerald-700">{money(inc.range.incomeAmount)}</strong>
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* 时段收入明细表 */}
              {inc && inc.range.orders.length > 0 ? (
                <div className="border border-slate-200 rounded-xl overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50/90 text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="px-4 py-3 text-left font-semibold">订单号</th>
                        <th className="px-4 py-3 text-left font-semibold">付款时间</th>
                        <th className="px-4 py-3 text-left font-semibold">专属用户</th>
                        <th className="px-4 py-3 text-left font-semibold">商品摘要</th>
                        <th className="px-4 py-3 text-right font-semibold">实付金额</th>
                        <th className="px-4 py-3 text-right font-semibold">分成比例</th>
                        <th className="px-4 py-3 text-right font-semibold">本单收入</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {inc.range.orders.map(row => (
                        <tr key={row.orderId} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3 font-mono font-semibold text-slate-900">{row.orderId}</td>
                          <td className="px-4 py-3 font-mono text-slate-500">{row.payTime || row.createdAt}</td>
                          <td className="px-4 py-3 text-slate-700">
                            <span className="font-semibold text-slate-900">{row.patientName}</span>
                            {row.contactPhone ? <span className="ml-1 font-mono text-slate-400">({row.contactPhone})</span> : null}
                          </td>
                          <td className="px-4 py-3 text-slate-600 max-w-[260px] truncate" title={row.itemsSummary}>
                            {row.itemsSummary}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-slate-800">
                            <div>{money(row.netAmount ?? row.totalAmount)}</div>
                            {(row.refundedAmount ?? 0) > 0 && (
                              <div className="text-[10px] text-rose-600">
                                原付 {money(row.totalAmount)} · 已退 -{money(row.refundedAmount ?? 0)}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-amber-700">{row.commissionRate}%</td>
                          <td className={`px-4 py-3 text-right font-mono font-bold ${row.isFullRefund ? 'text-slate-400 line-through' : 'text-emerald-700'}`}>
                            {money(row.incomeAmount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="p-8 border border-dashed border-slate-200 rounded-xl">
                  <Empty text="所选时间段内暂无已付款的归属订单收入记录" />
                </div>
              )}
            </div>
          ) : portalTab === 'patients' ? (
            portal && portal.patients.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50/90 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3 text-left font-semibold">用户姓名</th>
                      <th className="px-4 py-3 text-left font-semibold">联系电话</th>
                      <th className="px-4 py-3 text-left font-semibold">院区 / 病区 / 床号</th>
                      <th className="px-4 py-3 text-left font-semibold">首次归属时间</th>
                      <th className="px-4 py-3 text-right font-semibold">已付款订单</th>
                      <th className="px-4 py-3 text-right font-semibold">累计付款业绩</th>
                      <th className="px-4 py-3 text-left font-semibold">最近下单</th>
                      <th className="px-4 py-3 text-right font-semibold">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {portal.patients.map(pt => (
                      <tr key={pt.openid} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-semibold text-slate-900">{pt.patientName}</td>
                        <td className="px-4 py-3 font-mono text-slate-600">{pt.phone || '-'}</td>
                        <td className="px-4 py-3 text-slate-600">
                          {[pt.campusName, pt.departmentName, pt.bedNo].filter(Boolean).join(' · ') || '居家 / 未填床号'}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-500">{pt.boundDoctorAt || '-'}</td>
                        <td className="px-4 py-3 text-right font-mono font-bold text-emerald-700">{pt.paidOrderCount} 笔</td>
                        <td className="px-4 py-3 text-right font-mono font-bold text-slate-900">{money(pt.paidTotal)}</td>
                        <td className="px-4 py-3 font-mono text-slate-500">{pt.lastOrderAt || '暂未下单'}</td>
                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={() => {
                              setPatientFilterOpenid(pt.openid);
                              setPortalTab('orders');
                            }}
                            className="text-sky-600 hover:text-sky-800 font-semibold"
                          >
                            查看订单 →
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-10">
                <Empty text="暂无专属用户，分享您的推荐二维码给患者或家属扫码即可自动绑定" />
              </div>
            )
          ) : portal && portal.orders.length > 0 ? (
            <div className="divide-y divide-slate-100">
              {portal.orders.map(o => {
                const st = stepMeta(o.status);
                return (
                  <div key={o.id} className="p-4 hover:bg-slate-50/60 transition">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-slate-900 text-xs">{o.id}</span>
                        <Tag cls={st.badge}>{st.label}</Tag>
                        {o.countedInPerf ? (
                          <Tag cls="bg-emerald-50 text-emerald-700 border-emerald-200">
                            已付款 · 本单收入 {money(o.incomeAmount || 0)}
                          </Tag>
                        ) : (
                          <Tag cls="bg-slate-100 text-slate-500 border-slate-200">未付款 · 暂不计入业绩</Tag>
                        )}
                        <Tag cls="bg-sky-50 text-sky-700 border-sky-200">{MODE_LABEL[o.deliveryMode] || o.deliveryMode}</Tag>
                      </div>
                      <div className="text-xs text-slate-500 font-mono">
                        下单：{o.createdAt}
                        {o.payTime ? ` ｜ 付款：${o.payTime}` : ''}
                      </div>
                    </div>

                    <div className="mt-2 text-xs text-slate-600 flex flex-wrap gap-x-5 gap-y-1">
                      <span>
                        用户：<strong>{o.patientName || '-'}</strong>（{o.contactPhone || '-'}）
                      </span>
                      <span>
                        配送位置：
                        {o.deliveryMode === 'express'
                          ? o.homeAddress || '居家快递地址'
                          : [o.campusName, o.departmentName, o.bedNo].filter(Boolean).join(' · ') || '-'}
                      </span>
                    </div>

                    <div className="mt-2.5 bg-slate-50 rounded-xl p-3 border border-slate-200/70 space-y-1">
                      {o.items.map((it, idx) => (
                        <div key={idx} className="flex items-center justify-between text-xs text-slate-700">
                          <span>
                            {it.name} <span className="text-slate-400">× {it.qty}</span>
                          </span>
                          <span className="font-mono">{money(it.price * it.qty)}</span>
                        </div>
                      ))}
                      <div className="pt-1.5 mt-1.5 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-slate-500">
                          货款 {money(o.goodsAmount)} + 运费 {money(o.deliveryFee)}
                          {o.couponDiscount > 0 ? ` - 优惠券 ${money(o.couponDiscount)}` : ''}
                        </span>
                        <span className="font-bold text-slate-900">
                          实付合计：<span className="text-sky-700 font-mono text-sm">{money(o.totalAmount)}</span>
                          {o.countedInPerf && (
                            <span className="ml-3 text-emerald-700 font-mono text-xs">
                              医生收入 {money(o.incomeAmount || 0)}（{inc?.commissionRate ?? 0}%）
                            </span>
                          )}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="p-10">
              <Empty text="暂无匹配的专属用户商城订单" />
            </div>
          )}
        </div>
        {rateModalEl}
      </div>
    );
  }

  // ==================== 视图 B：管理员视角（医生列表 + 分成比例 + 推荐二维码 + 白名单开通） ====================
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-sm">
          <div className="text-xs text-slate-500">已开通医生账号</div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1 font-mono">{adminTotals.count}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">系统/医院管理员白名单开通</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-sm">
          <div className="text-xs text-slate-500">累计绑定专属用户</div>
          <div className="text-2xl font-extrabold text-sky-700 mt-1 font-mono">{adminTotals.patients}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">首次扫码永久归属</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-sm">
          <div className="text-xs text-slate-500">累计已付款订单</div>
          <div className="text-2xl font-extrabold text-indigo-700 mt-1 font-mono">{adminTotals.paidOrders}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">仅已付款订单计入业绩</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-sm">
          <div className="text-xs text-slate-500">医生推荐总业绩</div>
          <div className="text-2xl font-extrabold text-amber-600 mt-1 font-mono">{money(adminTotals.paidGmv)}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">实时汇总</div>
        </div>
        <div className="bg-gradient-to-br from-emerald-50 to-teal-50 rounded-2xl border border-emerald-200/90 p-4 shadow-sm">
          <div className="text-xs text-emerald-700 font-semibold">医生累计总收入</div>
          <div className="text-2xl font-extrabold text-emerald-800 mt-1 font-mono">{money(adminTotals.totalIncome)}</div>
          <div className="text-[11px] text-emerald-700/80 mt-0.5">按各医生分成比例核算</div>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">医生服务、分成比例与专属推荐二维码管理</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              每位医生生成唯一推荐二维码；患者首次扫码即永久归属该医生，系统按医生订单分成比例实时计算总/月/日收入。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              value={docSearch}
              onChange={e => setDocSearch(e.target.value)}
              placeholder="搜医生姓名 / 手机 / 推荐码 / 科室"
              className={`${INPUT} !w-60 !py-1.5 text-xs`}
            />
            <button
              onClick={handleExportSummary}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 transition"
            >
              导出汇总对账单
            </button>
            {canManageDoctor && (
              <button
                onClick={() => {
                  setNewCommissionRate('0');
                  setCreateOpen(true);
                }}
                className={BTN.primary}
              >
                + 白名单开通医生账号
              </button>
            )}
          </div>
        </div>

        {filteredDoctors.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50/90 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold">医生姓名</th>
                  <th className="px-4 py-3 text-left font-semibold">手机号</th>
                  <th className="px-4 py-3 text-left font-semibold">所属医院 / 科室 / 职称</th>
                  <th className="px-4 py-3 text-left font-semibold">专属推荐码</th>
                  <th className="px-4 py-3 text-right font-semibold">分成比例</th>
                  <th className="px-4 py-3 text-right font-semibold">专属用户</th>
                  <th className="px-4 py-3 text-right font-semibold">已付款业绩</th>
                  <th className="px-4 py-3 text-right font-semibold">累计收入</th>
                  <th className="px-4 py-3 text-left font-semibold">状态</th>
                  <th className="px-4 py-3 text-right font-semibold">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredDoctors.map(d => (
                  <tr key={d.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-bold text-slate-900">{d.name}</td>
                    <td className="px-4 py-3 font-mono text-slate-600">{d.phone}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {[d.tenantName, d.departmentName, d.title].filter(Boolean).join(' · ') || '-'}
                    </td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-0.5 rounded-md bg-sky-50 border border-sky-200 font-mono font-bold text-sky-700">
                        {d.referralCode}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-amber-700">
                      {Number(d.commissionRate || 0)}%
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-slate-800">{d.totalPatients}</td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-slate-800">{money(d.paidGmv)}</td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-emerald-700">{money(d.totalIncome ?? 0)}</td>
                    <td className="px-4 py-3">
                      <Tag cls={d.status === 'active' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200'}>
                        {d.status === 'active' ? '启用中' : '已停用'}
                      </Tag>
                    </td>
                    <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                      {canManageDoctor && (
                        <button onClick={() => openRateEditor(d)} className="text-amber-700 hover:text-amber-900 font-semibold">
                          改比例
                        </button>
                      )}
                      <button onClick={() => setQrModalDoc(d)} className="text-sky-600 hover:text-sky-800 font-semibold">
                        推荐二维码
                      </button>
                      <button
                        onClick={() => {
                          setPortalTab('income');
                          setSelectedDoctorId(d.id);
                        }}
                        className="text-indigo-600 hover:text-indigo-800 font-semibold"
                      >
                        收入与用户
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-10">
            <Empty text="暂无医生账号，请由系统管理员或医院管理员通过白名单开通医生账号" />
          </div>
        )}
      </div>

      {/* 弹窗：推荐二维码预览与下载 */}
      {qrModalDoc && (
        <Modal title={`${qrModalDoc.name} · 医生专属推荐二维码`} onClose={() => setQrModalDoc(null)}>
          <div className="flex flex-col items-center text-center space-y-3 py-2">
            <QrSvg value={qrModalDoc.miniProgramPath} size={200} />
            <div>
              <div className="text-sm font-bold text-slate-900">
                {qrModalDoc.name} {qrModalDoc.title ? `（${qrModalDoc.title}）` : ''}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                {qrModalDoc.tenantName} {qrModalDoc.departmentName ? `· ${qrModalDoc.departmentName}` : ''}
              </div>
            </div>
            <div className="w-full p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-left space-y-1">
              <div>
                <span className="text-slate-500">专属推荐码：</span>
                <span className="font-mono font-bold text-sky-700">{qrModalDoc.referralCode}</span>
              </div>
              <div>
                <span className="text-slate-500">订单分成比例：</span>
                <span className="font-mono font-bold text-amber-700">{Number(qrModalDoc.commissionRate || 0)}%</span>
              </div>
              <div className="break-all">
                <span className="text-slate-500">小程序扫码路径：</span>
                <span className="font-mono text-slate-700">{qrModalDoc.miniProgramPath}</span>
              </div>
              <div className="text-[11px] text-slate-500 pt-1">
                用户首次扫描此码进入商城即永久归属该医生，后续已付款订单业绩实时归属；即使再扫其他医生二维码亦不改变首次归属。
              </div>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                onClick={() => downloadDoctorQrPng(qrModalDoc.miniProgramPath, qrModalDoc.name, qrModalDoc.referralCode, qrModalDoc.tenantName)}
                className={BTN.primary}
              >
                下载二维码 PNG
              </button>
              <button onClick={() => copyText(qrModalDoc.referralCode, '医生推荐码')} className={BTN.ghost}>
                复制推荐码
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* 弹窗：白名单开通医生账号 */}
      {createOpen && (
        <Modal title="白名单开通医生账号" onClose={() => setCreateOpen(false)}>
          <div className="space-y-3.5">
            {isPlatform && (
              <div>
                <label className={LABEL}>所属医院租户 *</label>
                <select value={newTenantId} onChange={e => setNewTenantId(e.target.value)} className={INPUT}>
                  {tenants.map(t => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className={LABEL}>医生姓名 *</label>
              <input value={newName} onChange={e => setNewName(e.target.value)} placeholder="如：张明医生" className={INPUT} />
            </div>
            <div>
              <label className={LABEL}>白名单手机号 *</label>
              <input
                value={newPhone}
                onChange={e => setNewPhone(e.target.value)}
                maxLength={11}
                placeholder="11 位手机号（作为唯一登录凭证）"
                className={`${INPUT} font-mono`}
              />
            </div>
            <div>
              <label className={LABEL}>用户订单金额分成比例（%）</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.5}
                  value={newCommissionRate}
                  onChange={e => setNewCommissionRate(e.target.value)}
                  placeholder="如：10 表示 10%"
                  className={`${INPUT} font-mono`}
                />
                <span className="text-xs font-bold text-slate-600 shrink-0">%</span>
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                按专属用户已付款订单实付金额的该比例实时计算医生收入，后续可在医生列表或医生用户管理页随时修改。
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={LABEL}>职称（选填）</label>
                <input value={newTitle} onChange={e => setNewTitle(e.target.value)} placeholder="如：主任医师" className={INPUT} />
              </div>
              <div>
                <label className={LABEL}>所属科室（选填）</label>
                <input value={newDept} onChange={e => setNewDept(e.target.value)} placeholder="如：心内科 / 骨科" className={INPUT} />
              </div>
            </div>
            <div className="text-[11px] text-slate-500 bg-slate-50 rounded-xl p-2.5 border border-slate-200/80">
              开通后系统将自动为该医生生成唯一专属推荐二维码，初始密码为 <span className="font-mono font-bold">123456</span>，医生登录 Web 后台即可查看收入看板、专属用户与实时订单详情。
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setCreateOpen(false)} className={BTN.ghost}>
                取消
              </button>
              <button onClick={submitCreateDoctor} className={BTN.primary}>
                确认开通并生成推荐码
              </button>
            </div>
          </div>
        </Modal>
      )}
      {rateModalEl}
    </div>
  );
}
