import { useEffect, useState } from 'react';
import { api, money } from '../api';
import { Order, PrintData, TenantConfig } from '../types';
import { UI_PRESETS } from '../theme';
import { BTN, INPUT, LABEL, Modal, toast } from '../ui';
import { printInHiddenFrame } from '../print';

export default function Config({ user, config, refresh }: {
  user: { role: string }; config: TenantConfig | null; tick: number; refresh: () => void;
}) {
  const [baseFee, setBaseFee] = useState('3');
  const [freeThreshold, setFreeThreshold] = useState('38');
  const [bannerTitle, setBannerTitle] = useState('');
  const [bannerSub, setBannerSub] = useState('');
  const [noticeTitle, setNoticeTitle] = useState('');
  const [noticeItems, setNoticeItems] = useState('');
  const [addDept, setAddDept] = useState(false);
  const [deptCampus, setDeptCampus] = useState('');
  const [deptName, setDeptName] = useState('');
  const [autoPrintOn, setAutoPrintOn] = useState(false);
  const [printCopies, setPrintCopies] = useState('1');
  const [testing, setTesting] = useState(false);

  const isOpsOnly = user.role === 'ops_admin';

  useEffect(() => {
    if (!config) return;
    setBaseFee(String(config.baseFee));
    setFreeThreshold(String(config.freeThreshold));
    setBannerTitle(config.bannerTitle);
    setBannerSub(config.bannerSub);
    setNoticeTitle(config.notice.title);
    setNoticeItems(config.notice.items.join('\n'));
    setAutoPrintOn(config.autoPrint);
    setPrintCopies(String(config.printCopies));
    setDeptCampus(config.campuses[0]?.id || '');
  }, [config]);

  if (!config) {
    return (
      <div className="py-16 text-center text-xs text-slate-400">
        平台汇总视图下无法编辑租户配置，请在右上角选择具体医院租户
      </div>
    );
  }

  const saveFee = async () => {
    const b = Number(baseFee), f = Number(freeThreshold);
    if (!Number.isFinite(b) || b < 0) { toast('配送费必须是非负数字', 'error'); return; }
    if (!Number.isFinite(f) || f < 0) { toast('免配送费门槛必须是非负数字', 'error'); return; }
    const j = await api('/tenant/delivery-fee', { method: 'PATCH', body: { baseFee: b, freeThreshold: f } });
    if (j.code !== 0) { toast(j.message, 'error'); return; }
    toast(`配送费规则已更新：单笔 ${money(b)}，满 ${money(f)} 免配送费`, 'success');
    refresh();
  };

  const saveUi = async (preset?: string) => {
    const j = await api('/tenant/ui', {
      method: 'PATCH',
      body: { preset: preset ?? config.uiPreset, bannerTitle, bannerSub }
    });
    if (j.code !== 0) { toast(j.message, 'error'); return; }
    toast(preset ? `已应用「${UI_PRESETS[preset]?.name}」` : '小程序品牌文案已更新', 'success');
    refresh();
  };

  const saveNotice = async () => {
    const items = noticeItems.split('\n').map(s => s.trim()).filter(Boolean);
    if (!noticeTitle.trim()) { toast('弹窗标题不能为空', 'error'); return; }
    if (!items.length) { toast('请至少填写一条说明条款', 'error'); return; }
    const j = await api('/tenant/notice', { method: 'PATCH', body: { title: noticeTitle.trim(), items } });
    if (j.code !== 0) { toast(j.message, 'error'); return; }
    toast('配送说明配置已保存', 'success');
    refresh();
  };

  const savePrintConfig = async () => {
    const copies = parseInt(printCopies, 10);
    if (!Number.isInteger(copies) || copies < 1 || copies > 10) { toast('打印份数需为 1-10 之间的整数', 'error'); return; }
    const j = await api('/tenant/print-config', { method: 'PATCH', body: { autoPrint: autoPrintOn, printCopies: copies } });
    if (j.code !== 0) { toast(j.message, 'error'); return; }
    toast(autoPrintOn ? '已开启新订单自动打印' : '已关闭新订单自动打印', 'success');
    refresh();
  };

  const testPrint = async () => {
    if (testing) return;
    const j = await api<Order[]>('/orders?status=pending_print');
    const first = j.data?.[0];
    if (!first) { toast('暂无待打印订单，可先下一单测试', 'warning'); return; }
    const pj = await api<PrintData>(`/orders/${first.id}/print`);
    if (pj.code !== 0) { toast(pj.message, 'error'); return; }
    setTesting(true);
    printInHiddenFrame(pj.data, Number(printCopies) || 1, () => {
      setTesting(false);
      toast('测试打印已完成', 'success');
    });
  };

  const submitDept = async () => {
    if (!deptName.trim()) { toast('请填写病区 / 科室名称', 'error'); return; }
    const j = await api('/tenant/departments', { method: 'POST', body: { campusId: deptCampus, name: deptName.trim() } });
    if (j.code !== 0) { toast(j.message, 'error'); return; }
    toast(`已新增病区「${deptName.trim()}」`, 'success');
    setAddDept(false); setDeptName('');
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
          <span className="px-2 py-0.5 text-[11px] bg-sky-50 text-sky-700 border border-sky-200 rounded font-medium">实时同步小程序结算</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div>
            <label className={LABEL}>单笔订单配送费（元）</label>
            <input type="number" step="0.5" min={0} value={baseFee} onChange={e => setBaseFee(e.target.value)} className={`${INPUT} tabular-nums`} />
          </div>
          <div>
            <label className={LABEL}>满额免配送费门槛（元）</label>
            <input type="number" step="1" min={0} value={freeThreshold} onChange={e => setFreeThreshold(e.target.value)} className={`${INPUT} tabular-nums`} />
          </div>
          <button onClick={saveFee} className={BTN.primary}>保存配送费规则</button>
        </div>
      </div>

      {!isOpsOnly && (
        <>
      <div className="p-4 rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-800">新订单自动打印</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              开启后，本后台页面保持打开时会轮询新订单，自动输出配货单，打印完成自动进入待配货
            </p>
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox" checked={autoPrintOn}
              onChange={e => setAutoPrintOn(e.target.checked)}
              className="w-4 h-4"
            />
            <span className="text-xs font-semibold text-slate-700">启用自动打印</span>
          </label>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end mt-4">
          <div>
            <label className={LABEL}>每单打印份数（1-10）</label>
            <input
              type="number" min={1} max={10} value={printCopies}
              onChange={e => setPrintCopies(e.target.value)}
              className={`${INPUT} tabular-nums`}
            />
          </div>
          <div className="flex gap-2">
            <button onClick={savePrintConfig} className={BTN.primary}>保存设置</button>
            <button onClick={testPrint} disabled={testing} className={BTN.ghost}>
              {testing ? '打印中…' : '测试打印'}
            </button>
          </div>
        </div>
        <div className="text-[11px] text-slate-400 mt-3 leading-relaxed">
          浏览器会弹出打印对话框，请在打印机就绪后点「打印」；无论打印还是取消，对话框关闭后订单都会自动推进到「已打印·待配货」。
          如需完全静默打印（不弹对话框），需要另配本地打印服务。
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
              <button onClick={() => saveUi()} className={BTN.ghost}>保存品牌文案</button>
            </div>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 bg-white">
            <h3 className="text-sm font-bold text-slate-800 mb-1">患者端进店【配送说明】强制告知弹窗</h3>
            <p className="text-xs text-slate-500 mb-3">住院患者首次进入该医院小程序商城时自动弹出</p>
            <div className="space-y-2">
              <div>
                <label className={LABEL}>弹窗标题</label>
                <input value={noticeTitle} onChange={e => setNoticeTitle(e.target.value)} className={INPUT} />
              </div>
              <div>
                <label className={LABEL}>说明条款（每行一条）</label>
                <textarea rows={4} value={noticeItems} onChange={e => setNoticeItems(e.target.value)} className={`${INPUT} leading-relaxed`} />
              </div>
              <div className="flex justify-end">
                <button onClick={saveNotice} className={BTN.primary}>保存配送说明配置</button>
              </div>
            </div>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold text-slate-800">院区与病区 / 科室组织架构</h3>
              <button onClick={() => setAddDept(true)} className="px-3 py-1.5 text-xs font-medium bg-white hover:bg-slate-50 text-sky-700 border border-sky-300 rounded-lg">
                + 新增病区/科室
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {config.campuses.map(c => (
                <div key={c.id} className="p-3 rounded-lg border border-slate-200 bg-slate-50/60">
                  <div className="text-xs font-bold text-slate-800 mb-2">{c.name}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {c.departments.map(d => (
                      <span key={d.id} className="px-2.5 py-1 rounded-md bg-white border border-slate-200 text-[11px] text-slate-700">{d.name}</span>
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
          footer={<>
            <button onClick={() => setAddDept(false)} className={BTN.ghost}>取消</button>
            <button onClick={submitDept} className={BTN.primary}>确认新增</button>
          </>}
        >
          <div>
            <label className={LABEL}>所属院区</label>
            <select value={deptCampus} onChange={e => setDeptCampus(e.target.value)} className={INPUT}>
              {config.campuses.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className={LABEL}>病区 / 科室名称</label>
            <input value={deptName} onChange={e => setDeptName(e.target.value)} placeholder="如：神经内科三病区（5号楼7F）" className={INPUT} />
          </div>
        </Modal>
      )}
    </div>
  );
}
