import { useEffect, useState } from 'react';
import { api, money } from '../api';
import { Department, TenantConfig } from '../types';
import { UI_PRESETS } from '../theme';
import { BTN, INPUT, LABEL, Modal, Tag, toast } from '../ui';

export default function Config({
  user,
  config,
  refresh
}: {
  user: { role: string };
  config: TenantConfig | null;
  tick: number;
  refresh: () => void;
}) {
  const [baseFee, setBaseFee] = useState('3');
  const [freeThreshold, setFreeThreshold] = useState('38');
  const [minOrders, setMinOrders] = useState<Record<string, string>>({});
  const [pointsRate, setPointsRate] = useState('1');
  const [rebateUnitPrice, setRebateUnitPrice] = useState('0.01');
  const [deptEdit, setDeptEdit] = useState<Department | null>(null);
  const [bannerTitle, setBannerTitle] = useState('');
  const [bannerSub, setBannerSub] = useState('');
  const [noticeTitle, setNoticeTitle] = useState('');
  const [noticeItems, setNoticeItems] = useState('');
  const [deliveryTitle, setDeliveryTitle] = useState('');
  const [deliveryItems, setDeliveryItems] = useState<Record<string, string>>({ time: '', handover: '', fee: '', refund: '' });
  const [addDept, setAddDept] = useState(false);
  const [deptCampus, setDeptCampus] = useState('');
  const [deptName, setDeptName] = useState('');
  const [autoPrintOn, setAutoPrintOn] = useState(false);
  const [printCopies, setPrintCopies] = useState('1');

  const isOpsOnly = user.role === 'ops_admin';

  useEffect(() => {
    if (!config) return;
    setBaseFee(String(config.baseFee));
    setFreeThreshold(String(config.freeThreshold));
    setMinOrders(Object.fromEntries(config.campuses.map(c => [c.id, String(c.minOrderAmount ?? 0)])));
    setPointsRate(String(config.pointsRate ?? 1));
    setRebateUnitPrice(String(config.rebateUnitPrice ?? 0.01));
    setBannerTitle(config.bannerTitle);
    setBannerSub(config.bannerSub);
    setNoticeTitle(config.notice.title);
    setNoticeItems(config.notice.items.join('\n'));
    setDeliveryTitle(config.deliveryNotice?.title || config.notice.title);
    setDeliveryItems(Object.fromEntries((config.deliveryNotice?.items || []).map(i => [i.key, i.content])));
    setAutoPrintOn(config.autoPrint);
    setPrintCopies(String(config.printCopies));
    setDeptCampus(config.campuses[0]?.id || '');
  }, [config]);

  if (!config) {
    return <div className="py-16 text-center text-xs text-slate-400">平台汇总视图下无法编辑租户配置，请在右上角选择具体医院租户</div>;
  }

  const saveFee = async () => {
    const b = Number(baseFee),
      f = Number(freeThreshold);
    if (!Number.isFinite(b) || b < 0) {
      toast('配送费必须是非负数字', 'error');
      return;
    }
    if (!Number.isFinite(f) || f < 0) {
      toast('免配送费门槛必须是非负数字', 'error');
      return;
    }
    const j = await api('/tenant/delivery-fee', { method: 'PATCH', body: { baseFee: b, freeThreshold: f } });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`配送费规则已更新：单笔 ${money(b)}，满 ${money(f)} 免配送费`, 'success');
    refresh();
  };

  const saveMinOrder = async (campusId: string) => {
    const amount = Number(minOrders[campusId]);
    if (!Number.isFinite(amount) || amount < 0) {
      toast('起送金额必须是非负数字', 'error');
      return;
    }
    const j = await api(`/tenant/campuses/${campusId}/min-order`, { method: 'PATCH', body: { minOrderAmount: amount } });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast('院区起送金额已更新，未达金额不可下单', 'success');
    refresh();
  };

  const savePoints = async () => {
    const rate = Number(pointsRate),
      unit = Number(rebateUnitPrice);
    if (!Number.isFinite(rate) || rate <= 0) {
      toast('积分系数必须大于 0', 'error');
      return;
    }
    if (!Number.isFinite(unit) || unit < 0) {
      toast('返还单价必须是非负数字', 'error');
      return;
    }
    const j = await api('/tenant/points-config', { method: 'PATCH', body: { pointsRate: rate, rebateUnitPrice: unit } });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast('科室业绩积分参数已保存（返还单价由财务配置）', 'success');
    refresh();
  };

  const saveDept = async () => {
    if (!deptEdit) return;
    const j = await api(`/tenant/departments/${deptEdit.id}`, {
      method: 'PATCH',
      body: {
        code: deptEdit.code,
        building: deptEdit.building,
        floor: deptEdit.floor,
        aliases: deptEdit.aliases,
        isIcu: deptEdit.isIcu,
        isIsolation: deptEdit.isIsolation,
        needNurseCollect: deptEdit.needNurseCollect,
        deliveryWindow: deptEdit.deliveryWindow,
        nursePhone: deptEdit.nursePhone,
        bedCount: deptEdit.bedCount,
        deliveryNotice: deptEdit.deliveryNotice,
        deliveryGroup: deptEdit.deliveryGroup,
        status: (deptEdit as Department & { status?: string }).status || 'active'
      }
    });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`病区「${deptEdit.name}」主数据已更新，版本 +1`, 'success');
    setDeptEdit(null);
    refresh();
  };

  const saveUi = async (preset?: string) => {
    const j = await api('/tenant/ui', {
      method: 'PATCH',
      body: { preset: preset ?? config.uiPreset, bannerTitle, bannerSub }
    });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(preset ? `已应用「${UI_PRESETS[preset]?.name}」` : '小程序品牌文案已更新', 'success');
    refresh();
  };

  const saveNotice = async () => {
    const items = noticeItems
      .split('\n')
      .map(s => s.trim())
      .filter(Boolean);
    if (!noticeTitle.trim()) {
      toast('弹窗标题不能为空', 'error');
      return;
    }
    if (!items.length) {
      toast('请至少填写一条说明条款', 'error');
      return;
    }
    const j = await api('/tenant/notice', { method: 'PATCH', body: { title: noticeTitle.trim(), items } });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast('配送说明配置已保存', 'success');
    refresh();
  };

  // FR-DLV-004：四条款结构化配置，版本递增后小程序首次进店强制弹窗
  const saveDeliveryNotice = async () => {
    if (!deliveryTitle.trim()) {
      toast('弹窗标题不能为空', 'error');
      return;
    }
    if (Object.values(deliveryItems).some(v => !v.trim())) {
      toast('配送时段、交接、费用、退换四条款均需填写', 'error');
      return;
    }
    const j = await api<{ version: number }>('/tenant/delivery-notice', {
      method: 'PATCH',
      body: { title: deliveryTitle.trim(), items: deliveryItems }
    });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`配送说明已保存（版本 v${j.data.version}），小程序下次打开即生效`, 'success');
    refresh();
  };

  const savePrintConfig = async () => {
    const copies = parseInt(printCopies, 10);
    if (!Number.isInteger(copies) || copies < 1 || copies > 10) {
      toast('打印份数需为 1-10 之间的整数', 'error');
      return;
    }
    const j = await api('/tenant/print-config', { method: 'PATCH', body: { autoPrint: autoPrintOn, printCopies: copies } });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(autoPrintOn ? '已开启新订单自动打印' : '已关闭新订单自动打印', 'success');
    refresh();
  };

  const submitDept = async () => {
    if (!deptName.trim()) {
      toast('请填写病区 / 科室名称', 'error');
      return;
    }
    const j = await api('/tenant/departments', { method: 'POST', body: { campusId: deptCampus, name: deptName.trim() } });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`已新增病区「${deptName.trim()}」`, 'success');
    setAddDept(false);
    setDeptName('');
    refresh();
  };

  return (
    <div className="space-y-5 animate-fade-in">
      <div>
        <h2 className="text-base font-bold text-slate-900">租户配置与组织管理 · {config.name}</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          {isOpsOnly
            ? '运营管理员权限：可维护单笔订单配送费与满免门槛规则（品牌模板与院区组织由医院管理员维护）'
            : '配置配送费规则、小程序视觉风格、品牌文案、进店配送说明弹窗及院区病区树'}
        </p>
      </div>

      <div className="p-4 rounded-xl border border-slate-200 bg-white">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-800">订单配送费设置</h3>
            <p className="text-xs text-slate-500 mt-0.5">订单商品总金额 ≥ 免配送费门槛时自动免收，否则加收单笔配送费</p>
          </div>
          <span className="px-2 py-0.5 text-[11px] bg-sky-50 text-sky-700 border border-sky-200 rounded font-medium">
            实时同步小程序结算
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div>
            <label className={LABEL}>单笔订单配送费（元）</label>
            <input
              type="number"
              step="0.5"
              min={0}
              value={baseFee}
              onChange={e => setBaseFee(e.target.value)}
              className={`${INPUT} tabular-nums`}
            />
          </div>
          <div>
            <label className={LABEL}>满额免配送费门槛（元）</label>
            <input
              type="number"
              step="1"
              min={0}
              value={freeThreshold}
              onChange={e => setFreeThreshold(e.target.value)}
              className={`${INPUT} tabular-nums`}
            />
          </div>
          <button onClick={saveFee} className={BTN.primary}>
            保存配送费规则
          </button>
        </div>
      </div>

      {/* 起送金额：按院区配置，会员模块只保留这一项（P1-3） */}
      <div className="p-4 rounded-xl border border-slate-200 bg-white">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-800">起送金额（按院区）</h3>
            <p className="text-xs text-slate-500 mt-0.5">未达起送金额不可下单；自取订单不受限制。会员等级、积分商城、签到均不做</p>
          </div>
          <span className="px-2 py-0.5 text-[11px] bg-sky-50 text-sky-700 border border-sky-200 rounded font-medium">
            实时同步小程序结算
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {config.campuses.map(c => (
            <div key={c.id} className="p-3 rounded-lg border border-slate-200 bg-slate-50/60 space-y-2">
              <div className="text-xs font-bold text-slate-800">{c.name}</div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={minOrders[c.id] ?? '0'}
                  onChange={e => setMinOrders({ ...minOrders, [c.id]: e.target.value })}
                  className={`${INPUT} tabular-nums`}
                />
                <button onClick={() => saveMinOrder(c.id)} className={BTN.primary}>
                  保存
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 科室业绩积分参数：财务配置，不写死在代码中 */}
      <div className="p-4 rounded-xl border border-slate-200 bg-white">
        <h3 className="text-sm font-bold text-slate-800">科室业绩积分参数（财务配置）</h3>
        <p className="text-xs text-slate-500 mt-0.5">积分 = 净销售额 × 系数；返还额 = 积分 × 返还单价，返还对象为科室活动经费，不是个人</p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end mt-3">
          <div>
            <label className={LABEL}>积分系数（默认 1 元 = 1 分）</label>
            <input
              type="number"
              step="0.1"
              min="0.1"
              value={pointsRate}
              onChange={e => setPointsRate(e.target.value)}
              className={`${INPUT} tabular-nums`}
              disabled={isOpsOnly}
            />
          </div>
          <div>
            <label className={LABEL}>返还单价（元 / 分）</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={rebateUnitPrice}
              onChange={e => setRebateUnitPrice(e.target.value)}
              className={`${INPUT} tabular-nums`}
              disabled={isOpsOnly}
            />
          </div>
          <button onClick={savePoints} className={BTN.primary} disabled={isOpsOnly}>
            保存积分参数
          </button>
        </div>
      </div>

      {/* 支付渠道范围：仅微信 + 支付宝，其余只保留适配器接口 */}
      <div className="p-4 rounded-xl border border-slate-200 bg-white">
        <h3 className="text-sm font-bold text-slate-800">支付渠道范围</h3>
        <p className="text-xs text-slate-500 mt-0.5">
          本期只做微信支付与支付宝；现金 / 饭卡 / 虚拟卡 / 支票 / 预交金仅预留适配器接口，不实现、不对账
        </p>
        <div className="flex flex-wrap gap-2 mt-3">
          {Object.entries(config.paymentAdapters || {}).map(([key, a]) => (
            <span
              key={key}
              className={`px-2.5 py-1 rounded-md border text-[11px] ${
                a.enabled ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-50 text-slate-500 border-slate-200'
              }`}
            >
              {a.label} · {a.enabled ? '已启用' : '仅预留适配器'}
            </span>
          ))}
        </div>
      </div>

      {!isOpsOnly && (
        <>
          <div className="p-4 rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-800">静默打印服务</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  由常驻打印服务自动执行，无需浏览器、无需人工点打印对话框，打印成功自动进入待配货
                </p>
              </div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={autoPrintOn} onChange={e => setAutoPrintOn(e.target.checked)} className="w-4 h-4" />
                <span className="text-xs font-semibold text-slate-700">启用静默打印</span>
              </label>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end mt-4">
              <div>
                <label className={LABEL}>每单打印份数（1-10）</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={printCopies}
                  onChange={e => setPrintCopies(e.target.value)}
                  className={`${INPUT} tabular-nums`}
                />
              </div>
              <div className="flex gap-2">
                <button onClick={savePrintConfig} className={BTN.primary}>
                  保存设置
                </button>
              </div>
            </div>
            <div className="text-[11px] text-slate-400 mt-3 leading-relaxed">
              需先在服务器运行 <code className="font-mono text-slate-600">node printer-service/index.js</code> 并保持常驻；
              开关与份数保存后由该服务读取执行。临时补打请在「订单履约调度」页点「打印配货单」手动打印。
            </div>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 bg-white">
            <h3 className="text-sm font-bold text-slate-800 mb-1">小程序端视觉风格与品牌模板</h3>
            <p className="text-xs text-slate-500 mb-3">切换后小程序端即刻呈现对应医院的色彩体系</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
              {Object.values(UI_PRESETS).map(p => {
                const selected = config.uiPreset === p.id;
                return (
                  <div
                    key={p.id}
                    onClick={() => saveUi(p.id)}
                    className={`cursor-pointer p-3 rounded-xl border transition ${selected ? 'border-sky-600 ring-2 ring-sky-100 bg-sky-50/30' : 'border-slate-200 hover:border-slate-300'}`}
                  >
                    <div className="h-7 rounded-lg mb-2" style={{ background: p.headerBg }} />
                    <div className="text-xs font-bold text-slate-800">{p.name}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{selected ? '当前已应用' : '点击应用此风格'}</div>
                  </div>
                );
              })}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={LABEL}>小程序顶部服务主标题</label>
                <input value={bannerTitle} onChange={e => setBannerTitle(e.target.value)} className={INPUT} />
              </div>
              <div>
                <label className={LABEL}>小程序副标题说明</label>
                <input value={bannerSub} onChange={e => setBannerSub(e.target.value)} className={INPUT} />
              </div>
            </div>
            <div className="flex justify-end mt-3">
              <button onClick={() => saveUi()} className={BTN.ghost}>
                保存品牌文案
              </button>
            </div>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between mb-1">
              <h3 className="text-sm font-bold text-slate-800">患者端进店【配送说明】强制告知弹窗</h3>
              <Tag cls="bg-sky-50 text-sky-700 border-sky-200">当前版本 v{config.deliveryNotice?.version || 1}</Tag>
            </div>
            <p className="text-xs text-slate-500 mb-3">
              按「时段 / 交接 / 费用 / 退换」四条组织；首次进入强制弹出，确认后在住院信息页可重看
            </p>
            <div className="space-y-2">
              <div>
                <label className={LABEL}>弹窗标题</label>
                <input value={deliveryTitle} onChange={e => setDeliveryTitle(e.target.value)} className={INPUT} />
              </div>
              {(
                [
                  ['time', '配送时段'],
                  ['handover', '交接规范'],
                  ['fee', '配送费用'],
                  ['refund', '退换政策']
                ] as const
              ).map(([key, label]) => (
                <div key={key}>
                  <label className={LABEL}>{label}</label>
                  <input
                    value={deliveryItems[key] || ''}
                    onChange={e => setDeliveryItems(s => ({ ...s, [key]: e.target.value }))}
                    className={INPUT}
                  />
                </div>
              ))}
              <div className="flex justify-end gap-2">
                <button onClick={saveNotice} className={BTN.ghost}>
                  旧版自由文本保存
                </button>
                <button onClick={saveDeliveryNotice} className={BTN.primary}>
                  保存四条款配置
                </button>
              </div>
            </div>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold text-slate-800">院区与病区 / 科室组织架构</h3>
              <button
                onClick={() => setAddDept(true)}
                className="px-3 py-1.5 text-xs font-medium bg-white hover:bg-slate-50 text-sky-700 border border-sky-300 rounded-lg"
              >
                + 新增病区/科室
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {config.campuses.map(c => (
                <div key={c.id} className="p-3 rounded-lg border border-slate-200 bg-slate-50/60">
                  <div className="text-xs font-bold text-slate-800 mb-2">{c.name}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {c.departments.map(d => (
                      <button
                        key={d.id}
                        onClick={() => setDeptEdit(d)}
                        className="text-left px-2.5 py-1.5 rounded-md bg-white border border-slate-200 hover:border-sky-300 text-[11px] text-slate-700"
                      >
                        <div className="font-semibold">{d.name}</div>
                        <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                          {d.code || '未编码'} · {d.building}
                          {d.floor}
                        </div>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {d.isIcu && <span className="px-1 py-0.5 rounded bg-rose-50 text-rose-700 text-[10px]">ICU</span>}
                          {d.isIsolation && <span className="px-1 py-0.5 rounded bg-rose-50 text-rose-700 text-[10px]">隔离</span>}
                          {d.needNurseCollect && (
                            <span className="px-1 py-0.5 rounded bg-amber-50 text-amber-700 text-[10px]">护士站代收</span>
                          )}
                          <span className="px-1 py-0.5 rounded bg-slate-100 text-slate-500 text-[10px] font-mono">v{d.version}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {addDept && (
        <Modal
          title="新增病区 / 科室"
          onClose={() => setAddDept(false)}
          footer={
            <>
              <button onClick={() => setAddDept(false)} className={BTN.ghost}>
                取消
              </button>
              <button onClick={submitDept} className={BTN.primary}>
                确认新增
              </button>
            </>
          }
        >
          <div>
            <label className={LABEL}>所属院区</label>
            <select value={deptCampus} onChange={e => setDeptCampus(e.target.value)} className={INPUT}>
              {config.campuses.map(c => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL}>病区 / 科室名称</label>
            <input
              value={deptName}
              onChange={e => setDeptName(e.target.value)}
              placeholder="如：神经内科三病区（5号楼7F）"
              className={INPUT}
            />
          </div>
        </Modal>
      )}

      {deptEdit && (
        <Modal
          wide
          title={`病区主数据 · ${deptEdit.name}（v${deptEdit.version}）`}
          onClose={() => setDeptEdit(null)}
          footer={
            <>
              <button onClick={() => setDeptEdit(null)} className={BTN.ghost}>
                取消
              </button>
              <button onClick={saveDept} className={BTN.primary}>
                保存主数据（版本 +1）
              </button>
            </>
          }
        >
          <div className="p-3 rounded-lg border border-sky-200 bg-sky-50 text-[11px] text-sky-900 leading-relaxed">
            四级树：院区 → 楼栋 → 楼层 → 病区；以「病区」为标准术语，区 / 中心 /
            科收为别名。停用不删除，订单落库时快照当时名称与编码，历史订单不受改名影响。
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={LABEL}>病区唯一编码</label>
              <input
                value={deptEdit.code}
                onChange={e => setDeptEdit({ ...deptEdit, code: e.target.value })}
                className={`${INPUT} font-mono`}
                placeholder="如 XH-C01-03-05-01"
              />
            </div>
            <div>
              <label className={LABEL}>别名（逗号分隔）</label>
              <input
                value={deptEdit.aliases.join('、')}
                onChange={e =>
                  setDeptEdit({
                    ...deptEdit,
                    aliases: e.target.value
                      .split(/[、,，]/)
                      .map(s => s.trim())
                      .filter(Boolean)
                  })
                }
                className={INPUT}
              />
            </div>
            <div>
              <label className={LABEL}>楼栋</label>
              <input
                value={deptEdit.building}
                onChange={e => setDeptEdit({ ...deptEdit, building: e.target.value })}
                className={INPUT}
                placeholder="如 3号楼"
              />
            </div>
            <div>
              <label className={LABEL}>楼层</label>
              <input
                value={deptEdit.floor}
                onChange={e => setDeptEdit({ ...deptEdit, floor: e.target.value })}
                className={INPUT}
                placeholder="如 5F"
              />
            </div>
            <div>
              <label className={LABEL}>配送时段限制</label>
              <input
                value={deptEdit.deliveryWindow}
                onChange={e => setDeptEdit({ ...deptEdit, deliveryWindow: e.target.value })}
                className={INPUT}
              />
            </div>
            <div>
              <label className={LABEL}>护士站电话</label>
              <input
                value={deptEdit.nursePhone}
                onChange={e => setDeptEdit({ ...deptEdit, nursePhone: e.target.value })}
                className={INPUT}
              />
            </div>
            <div>
              <label className={LABEL}>床位数</label>
              <input
                type="number"
                min="0"
                value={deptEdit.bedCount}
                onChange={e => setDeptEdit({ ...deptEdit, bedCount: Number(e.target.value) || 0 })}
                className={INPUT}
              />
            </div>
            <div>
              <label className={LABEL}>配送组</label>
              <input
                value={deptEdit.deliveryGroup}
                onChange={e => setDeptEdit({ ...deptEdit, deliveryGroup: e.target.value })}
                className={INPUT}
                placeholder="相邻病区打包为一组"
              />
            </div>
            <div className="sm:col-span-2">
              <label className={LABEL}>按病区配送须知</label>
              <textarea
                rows={2}
                value={deptEdit.deliveryNotice}
                onChange={e => setDeptEdit({ ...deptEdit, deliveryNotice: e.target.value })}
                className={INPUT}
              />
            </div>
            <div>
              <label className={LABEL}>状态</label>
              <select
                value={(deptEdit as Department & { status?: string }).status || 'active'}
                onChange={e => setDeptEdit({ ...deptEdit, status: e.target.value } as Department)}
                className={INPUT}
              >
                <option value="active">启用</option>
                <option value="disabled">停用（保留历史订单）</option>
              </select>
            </div>
          </div>
          <div className="flex flex-wrap gap-4 pt-1">
            {(
              [
                ['isIcu', '是否 ICU'],
                ['isIsolation', '是否隔离病区'],
                ['needNurseCollect', '是否需护士站代收']
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={!!deptEdit[key]}
                  onChange={e => setDeptEdit({ ...deptEdit, [key]: e.target.checked })}
                  className="w-4 h-4"
                />
                {label}
              </label>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
