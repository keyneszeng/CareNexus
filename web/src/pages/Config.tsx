import { useEffect, useState } from 'react';
import { api, money } from '../api';
import { CustomUiTemplate, TenantConfig } from '../types';
import { UI_PRESETS } from '../theme';
import { BTN, INPUT, LABEL, Tag, toast } from '../ui';

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16) || 0, parseInt(h.slice(2, 4), 16) || 0, parseInt(h.slice(4, 6), 16) || 0];
}
function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`.toUpperCase();
}
function matchClosestPreset(primaryHex: string): string {
  const [r1, g1, b1] = hexToRgb(primaryHex);
  let best = 'medical_blue';
  let minDist = Infinity;
  for (const p of Object.values(UI_PRESETS)) {
    const [r2, g2, b2] = hexToRgb(p.primary);
    const d = (r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2;
    if (d < minDist) {
      minDist = d;
      best = p.id;
    }
  }
  return best;
}
function extractBrandColorsFromImage(file: File): Promise<{ primary: string; secondary: string; previewDataUrl: string }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const w = 96, h = 96;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('浏览器不支持画布取色');
        ctx.drawImage(img, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h).data;
        const buckets = new Map<string, { count: number; r: number; g: number; b: number; sat: number }>();
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
          if (a < 180) continue;
          const max = Math.max(r, g, b), min = Math.min(r, g, b);
          const lum = (max + min) / 2;
          const sat = max === 0 ? 0 : (max - min) / max;
          // 过滤纯白/纯黑与低饱和灰背景，优先提取品牌主色
          if (lum > 240 || lum < 22 || sat < 0.18) continue;
          const key = `${r >> 4}_${g >> 4}_${b >> 4}`;
          const cur = buckets.get(key) || { count: 0, r: 0, g: 0, b: 0, sat: 0 };
          cur.count += 1;
          cur.r += r;
          cur.g += g;
          cur.b += b;
          cur.sat += sat;
          buckets.set(key, cur);
        }
        let primary = '#0B4F9E';
        let secondary = '#1768BD';
        if (buckets.size > 0) {
          const sorted = [...buckets.values()].sort((a, b) => b.count * (1 + b.sat / b.count) - a.count * (1 + a.sat / a.count));
          const top = sorted[0];
          const pr = top.r / top.count, pg = top.g / top.count, pb = top.b / top.count;
          primary = rgbToHex(pr, pg, pb);
          secondary = rgbToHex(pr + (255 - pr) * 0.18, pg + (255 - pg) * 0.18, pb + (255 - pb) * 0.18);
        }
        // 生成缩略图预览（320×180）
        const pv = document.createElement('canvas');
        pv.width = 320;
        pv.height = 180;
        const pctx = pv.getContext('2d');
        if (pctx) {
          pctx.imageSmoothingEnabled = true;
          pctx.imageSmoothingQuality = 'high';
          pctx.drawImage(img, 0, 0, 320, 180);
        }
        const previewDataUrl = pv.toDataURL('image/png');
        URL.revokeObjectURL(url);
        resolve({ primary, secondary, previewDataUrl });
      } catch (e) {
        URL.revokeObjectURL(url);
        reject(e);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片读取失败'));
    };
    img.src = url;
  });
}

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
  const [expressFee, setExpressFee] = useState('8');
  const [expressFreeThreshold, setExpressFreeThreshold] = useState('99');
  const [minOrders, setMinOrders] = useState<Record<string, string>>({});
  const [pointsRate, setPointsRate] = useState('1');
  const [rebateUnitPrice, setRebateUnitPrice] = useState('0.01');
  const [bannerTitle, setBannerTitle] = useState('');
  const [bannerSub, setBannerSub] = useState('');
  const [customDraft, setCustomDraft] = useState<CustomUiTemplate | null>(null);
  const [matchingTpl, setMatchingTpl] = useState(false);
  const [noticeTitle, setNoticeTitle] = useState('');
  const [noticeItems, setNoticeItems] = useState('');
  const [deliveryTitle, setDeliveryTitle] = useState('');
  const [deliveryItems, setDeliveryItems] = useState<Record<string, string>>({ time: '', handover: '', fee: '', refund: '' });
  const [autoPrintOn, setAutoPrintOn] = useState(false);
  const [printCopies, setPrintCopies] = useState('1');

  const isOpsOnly = user.role === 'ops_admin';

  useEffect(() => {
    if (!config) return;
    setBaseFee(String(config.baseFee));
    setFreeThreshold(String(config.freeThreshold));
    setExpressFee(String(config.expressFee ?? 8));
    setExpressFreeThreshold(String(config.expressFreeThreshold ?? 99));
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

  const saveExpressFee = async () => {
    const ef = Number(expressFee),
      et = Number(expressFreeThreshold);
    if (!Number.isFinite(ef) || ef < 0 || !Number.isFinite(et) || et < 0) {
      toast('快递费与满免门槛必须是非负数字', 'error');
      return;
    }
    const j = await api('/tenant/delivery-fee', {
      method: 'PATCH',
      body: { expressFee: ef, expressFreeThreshold: et }
    });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(
      et > 0
        ? `快递到家运费规则已更新：单笔 ${money(ef)}，满 ${money(et)} 免运费`
        : `快递到家运费规则已更新：单笔固定 ${money(ef)}（不设满免）`,
      'success'
    );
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


  const saveUi = async (preset?: string, customTemplate?: CustomUiTemplate) => {
    const targetPreset = preset ?? config.uiPreset;
    const j = await api('/tenant/ui', {
      method: 'PATCH',
      body: { preset: targetPreset, bannerTitle, bannerSub, ...(customTemplate ? { customTemplate } : {}) }
    });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(
      customTemplate
        ? `已匹配并应用自定义模板「${customTemplate.name}」`
        : preset
          ? `已应用「${UI_PRESETS[preset]?.name || preset}」`
          : '小程序品牌文案已更新',
      'success'
    );
    if (customTemplate) setCustomDraft(null);
    refresh();
  };

  const handleUploadTemplate = async (file: File | null) => {
    if (!file) return;
    setMatchingTpl(true);
    try {
      if (file.name.toLowerCase().endsWith('.json') || file.type === 'application/json') {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const primary = String(parsed.primary || parsed.themePrimary || '').trim().toUpperCase();
        const secondary = String(parsed.secondary || parsed.themeSecondary || primary).trim().toUpperCase();
        if (!/^#[0-9A-F]{6}$/.test(primary)) {
          toast('JSON 模板需包含合法的 #RRGGBB 主色字段 primary', 'error');
          return;
        }
        const matchedPreset = matchClosestPreset(primary);
        if (parsed.bannerTitle) setBannerTitle(String(parsed.bannerTitle));
        if (parsed.bannerSub) setBannerSub(String(parsed.bannerSub));
        setCustomDraft({
          name: String(parsed.name || file.name.replace(/\.json$/i, '')).slice(0, 40),
          primary,
          secondary: /^#[0-9A-F]{6}$/.test(secondary) ? secondary : primary,
          matchedPreset,
          previewUrl: String(parsed.previewUrl || '')
        });
        toast(`已解析模板并自动匹配「${UI_PRESETS[matchedPreset]?.name}」色系，确认后即可应用`, 'success');
      } else if (/^image\/(jpeg|jpg|png|webp)$/i.test(file.type)) {
        const { primary, secondary, previewDataUrl } = await extractBrandColorsFromImage(file);
        const matchedPreset = matchClosestPreset(primary);
        let previewUrl = '';
        const up = await api<{ url: string }>('/upload/image', { method: 'POST', body: { data: previewDataUrl } });
        if (up.code === 0) previewUrl = up.data.url;
        setCustomDraft({
          name: file.name.replace(/\.[^.]+$/, '').slice(0, 32) || '自定义品牌模板',
          primary,
          secondary,
          matchedPreset,
          previewUrl
        });
        toast(`已从图片自动提取主色 ${primary} 并匹配「${UI_PRESETS[matchedPreset]?.name}」色系`, 'success');
      } else {
        toast('请上传图片（JPG/PNG/WebP）或 JSON 模板文件', 'error');
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : '模板解析失败', 'error');
    } finally {
      setMatchingTpl(false);
    }
  };

  const downloadSampleJson = () => {
    const sample = {
      name: `${config.name}专属品牌模板`,
      primary: '#0B4F9E',
      secondary: '#1768BD',
      bannerTitle: bannerTitle || `${config.name} · 院内直供`,
      bannerSub: bannerSub || '病区床旁极速配送'
    };
    const blob = new Blob([JSON.stringify(sample, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'carenexus-brand-template.json';
    a.click();
    URL.revokeObjectURL(a.href);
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


  return (
    <div className="space-y-5 animate-fade-in">
      <div>
        <h2 className="text-base font-bold text-slate-900">租户基础配置 · {config.name}</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          {isOpsOnly
            ? '运营管理员权限：可维护单笔订单配送费与满免门槛规则（品牌模板与院区组织由医院管理员维护）'
            : '配置配送费规则、静默打印、小程序视觉风格、品牌文案与进店配送说明（院区与科室架构请前往「组织与权限 → 院区与科室规划」）'}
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

      <div className="p-4 rounded-xl border border-slate-200 bg-white">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-800">快递到家商品 · 快递费设置</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              适用于选择「快递到家」配送方式的订单；商品金额 ≥ 满免门槛时自动包邮（门槛填 0 表示始终收取基础快递费）
            </p>
          </div>
          <span className="px-2 py-0.5 text-[11px] bg-amber-50 text-amber-700 border border-amber-200 rounded font-medium">
            院外快递独立计费
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div>
            <label className={LABEL}>快递到家基础运费（元）</label>
            <input
              type="number"
              step="0.5"
              min={0}
              value={expressFee}
              onChange={e => setExpressFee(e.target.value)}
              className={`${INPUT} tabular-nums`}
            />
          </div>
          <div>
            <label className={LABEL}>满额免快递费门槛（元，0 为不免）</label>
            <input
              type="number"
              step="1"
              min={0}
              value={expressFreeThreshold}
              onChange={e => setExpressFreeThreshold(e.target.value)}
              className={`${INPUT} tabular-nums`}
            />
          </div>
          <button onClick={saveExpressFee} className={BTN.primary}>
            保存快递费规则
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
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <h3 className="text-sm font-bold text-slate-800">小程序端视觉风格与品牌模板</h3>
              <div className="flex items-center gap-2">
                <button type="button" onClick={downloadSampleJson} className="text-[11px] text-sky-700 hover:underline">
                  下载 JSON 模板示例
                </button>
                <label className={`${BTN.primary} !py-1.5 cursor-pointer`}>
                  {matchingTpl ? '识别匹配中…' : '+ 上传自定义模板'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,.json,application/json"
                    className="hidden"
                    disabled={matchingTpl}
                    onChange={e => {
                      const f = e.target.files?.[0] || null;
                      e.target.value = '';
                      void handleUploadTemplate(f);
                    }}
                  />
                </label>
              </div>
            </div>
            <p className="text-xs text-slate-500 mb-3">
              支持选择内置预设，或上传医院 VI 视觉图 / Logo（系统自动提取主辅色并匹配风格）及 JSON 模板文件
            </p>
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

            {config.customUi && (
              <div
                onClick={() => saveUi('custom', config.customUi || undefined)}
                className={`cursor-pointer mb-4 p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 transition ${
                  config.uiPreset === 'custom' ? 'border-sky-600 ring-2 ring-sky-100 bg-sky-50/30' : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  {config.customUi.previewUrl ? (
                    <img src={config.customUi.previewUrl} alt={config.customUi.name} className="w-16 h-10 rounded-lg object-cover border border-slate-200 shrink-0" />
                  ) : (
                    <div
                      className="w-16 h-10 rounded-lg shrink-0"
                      style={{ background: `linear-gradient(135deg, ${config.customUi.primary}, ${config.customUi.secondary})` }}
                    />
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-slate-900">自定义模板 · {config.customUi.name}</span>
                      <Tag cls="bg-sky-50 text-sky-700 border-sky-200">
                        自动匹配：{UI_PRESETS[config.customUi.matchedPreset]?.name || config.customUi.matchedPreset}
                      </Tag>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1 flex items-center gap-3 font-mono">
                      <span className="inline-flex items-center gap-1">
                        <span className="w-3 h-3 rounded-full border border-slate-200" style={{ background: config.customUi.primary }} />
                        主色 {config.customUi.primary}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-3 h-3 rounded-full border border-slate-200" style={{ background: config.customUi.secondary }} />
                        辅色 {config.customUi.secondary}
                      </span>
                    </div>
                  </div>
                </div>
                <span className="text-[11px] font-semibold text-sky-700">
                  {config.uiPreset === 'custom' ? '当前已应用' : '点击重新应用'}
                </span>
              </div>
            )}

            {customDraft && (
              <div className="mb-4 p-4 rounded-xl border-2 border-dashed border-sky-300 bg-sky-50/40 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-slate-900">
                    系统自动匹配结果 · 推荐基准风格「{UI_PRESETS[customDraft.matchedPreset]?.name || customDraft.matchedPreset}」
                  </div>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={() => setCustomDraft(null)} className={BTN.ghost}>
                      取消
                    </button>
                    <button type="button" onClick={() => saveUi('custom', customDraft)} className={BTN.primary}>
                      应用此自定义模板
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                  <div>
                    <label className={LABEL}>模板名称</label>
                    <input
                      value={customDraft.name}
                      onChange={e => setCustomDraft({ ...customDraft, name: e.target.value })}
                      className={INPUT}
                    />
                  </div>
                  <div>
                    <label className={LABEL}>提取主色（可微调）</label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={customDraft.primary}
                        onChange={e => {
                          const p = e.target.value.toUpperCase();
                          setCustomDraft({ ...customDraft, primary: p, matchedPreset: matchClosestPreset(p) });
                        }}
                        className="w-9 h-9 rounded border border-slate-200 shrink-0"
                      />
                      <input
                        value={customDraft.primary}
                        onChange={e => setCustomDraft({ ...customDraft, primary: e.target.value.toUpperCase() })}
                        className={`${INPUT} font-mono`}
                      />
                    </div>
                  </div>
                  <div>
                    <label className={LABEL}>提取辅色（可微调）</label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={customDraft.secondary}
                        onChange={e => setCustomDraft({ ...customDraft, secondary: e.target.value.toUpperCase() })}
                        className="w-9 h-9 rounded border border-slate-200 shrink-0"
                      />
                      <input
                        value={customDraft.secondary}
                        onChange={e => setCustomDraft({ ...customDraft, secondary: e.target.value.toUpperCase() })}
                        className={`${INPUT} font-mono`}
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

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

        </>
      )}
    </div>
  );
}
