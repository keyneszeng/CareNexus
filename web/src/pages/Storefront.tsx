import { useEffect, useState } from 'react';
import { api } from '../api';
import { StorefrontCategory, StorefrontComponent, StorefrontConfig, TenantConfig } from '../types';
import { BTN, CARD, Empty, INPUT, LABEL, Tag, toast } from '../ui';

const DEFAULT_CATEGORIES: StorefrontCategory[] = [
  { label: '职工专区', icon: '👔', scene: '全部', hl: true },
  { label: '住院必需', icon: '🛏', scene: '入院必备' },
  { label: '特殊食品', icon: '🥛', scene: '住院期间' },
  { label: '药食同源', icon: '🌿', scene: '住院期间' },
  { label: '康复保健', icon: '🩺', scene: '术后康复' },
  { label: '科室导航', icon: '🏥', scene: '科室导航' },
  { label: '食品饮料', icon: '🥤', scene: '住院期间' },
  { label: '日用百货', icon: '🧻', scene: '入院必备' },
  { label: '水果鲜花', icon: '🍎', scene: '住院期间' },
  { label: '快递到家', icon: '📦', scene: '居家管理', hl: true }
];
const DEFAULT_COMPONENTS: StorefrontComponent[] = [
  { type: 'hero', title: '品牌头部（本院 · 店名 · Logo）', enabled: true },
  { type: 'search', title: '搜索框', enabled: true },
  { type: 'banner', title: '运营 Banner', enabled: true },
  { type: 'categories', title: '分类宫格', enabled: true },
  { type: 'recommend', title: '专属推荐', enabled: true },
  { type: 'departments', title: '科室导航', enabled: true },
  { type: 'coupons', title: '优惠券', enabled: true },
  { type: 'goods', title: '精选热卖', enabled: true }
];
const SCENES = ['全部', '入院必备', '住院期间', '术后康复', '居家管理', '科室导航'];
const ICON_SIZE = 160;

/** 将用户上传的任意尺寸图标自动居中裁剪并缩放为标准 160×160 PNG（保留透明通道） */
function normalizeCategoryIcon(file: File, size = ICON_SIZE): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          URL.revokeObjectURL(url);
          reject(new Error('无法读取图片尺寸'));
          return;
        }
        const side = Math.min(w, h);
        const sx = Math.floor((w - side) / 2);
        const sy = Math.floor((h - side) / 2);
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          reject(new Error('浏览器不支持画布处理'));
          return;
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.clearRect(0, 0, size, size);
        ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
        const dataUrl = canvas.toDataURL('image/png');
        URL.revokeObjectURL(url);
        resolve(dataUrl);
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片解析失败，请更换 JPG / PNG / WebP 图片'));
    };
    img.src = url;
  });
}

function blank(config: TenantConfig | null, campusId = ''): StorefrontConfig {
  return {
    campusId,
    storeName: config?.name || '',
    logoUrl: '',
    bannerTitle: config?.bannerTitle || '新品推荐',
    bannerSub: config?.bannerSub || '',
    bannerImage: '',
    noticeTitle: '',
    noticeContent: '',
    themePrimary: '#1E5B96',
    themeSecondary: '#2E7AC4',
    categories: DEFAULT_CATEGORIES.map(c => ({ ...c })),
    components: DEFAULT_COMPONENTS.map(c => ({ ...c }))
  };
}

/** 小程序店面管理：店名/Logo/Banner/公告/主题色/分类宫格/组件编排 */
export default function Storefront({
  config,
  tick,
  refresh
}: {
  user: { role: string };
  config: TenantConfig | null;
  tick: number;
  refresh: () => void;
}) {
  const [list, setList] = useState<StorefrontConfig[]>([]);
  const [campusId, setCampusId] = useState('');
  const [form, setForm] = useState<StorefrontConfig>(() => blank(config));
  const [saving, setSaving] = useState(false);
  const [uploadingIdx, setUploadingIdx] = useState<number | null>(null);

  const load = () =>
    api<StorefrontConfig[]>('/tenant/storefront').then(j => {
      if (j.code === 0) setList(j.data);
    });
  useEffect(() => {
    load();
  }, [tick]);
  useEffect(() => {
    const found = list.find(x => x.campusId === campusId);
    setForm(found && found.categories.length ? { ...found } : blank(config, campusId));
  }, [campusId, list, config]);

  const set = <K extends keyof StorefrontConfig>(key: K, value: StorefrontConfig[K]) => setForm(f => ({ ...f, [key]: value }));
  const move = <T,>(arr: T[], i: number, dir: number) => {
    const next = [...arr],
      j = i + dir;
    if (j < 0 || j >= next.length) return next;
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  };

  const save = async () => {
    setSaving(true);
    const j = await api('/tenant/storefront', { method: 'PATCH', body: { ...form, campusId } });
    setSaving(false);
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast('店面配置已保存，小程序端即时生效', 'success');
    refresh();
    load();
  };
  const remove = async () => {
    if (!list.find(x => x.campusId === campusId)) return;
    const j = await api('/tenant/storefront?campusId=' + encodeURIComponent(campusId), { method: 'DELETE' });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast('已删除该院区配置，恢复全院默认', 'success');
    refresh();
    load();
  };

  const onComps = (i: number, dir: number) => set('components', move(form.components, i, dir));
  const onCats = (i: number, dir: number) => set('categories', move(form.categories, i, dir));

  const uploadCategoryIcon = async (i: number, file: File | null) => {
    if (!file) return;
    if (!/^image\/(jpeg|jpg|png|webp|gif)$/i.test(file.type)) {
      toast('仅支持 JPG / PNG / WebP / GIF 格式图片', 'error');
      return;
    }
    setUploadingIdx(i);
    try {
      const normalized = await normalizeCategoryIcon(file, ICON_SIZE);
      const j = await api<{ url: string }>('/upload/image', { method: 'POST', body: { data: normalized } });
      if (j.code !== 0) {
        toast(j.message || '图标上传失败', 'error');
        return;
      }
      set(
        'categories',
        form.categories.map((x, idx) => (idx === i ? { ...x, iconUrl: j.data.url } : x))
      );
      toast(`图标已自动整理为 ${ICON_SIZE}×${ICON_SIZE} 并上传成功`, 'success');
    } catch (e) {
      toast(e instanceof Error ? e.message : '图标处理失败', 'error');
    } finally {
      setUploadingIdx(null);
    }
  };

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">小程序店面管理</h2>
          <p className="text-xs text-slate-500 mt-0.5">编辑店名、Logo、Banner、公告、主题色与首页组件编排，保存后小程序端即时生效</p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={campusId}
            onChange={e => setCampusId(e.target.value)}
            className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
          >
            <option value="">全院默认配置</option>
            {(config?.campuses || []).map(c => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button onClick={save} disabled={saving} className={BTN.primary}>
            {saving ? '保存中…' : '保存并生效'}
          </button>
          <button onClick={remove} className={BTN.ghost}>
            删除本院区配置
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 space-y-4">
          <div className={CARD}>
            <div className="text-sm font-bold text-slate-900 mb-3">基础信息</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={LABEL}>店铺名称</label>
                <input className={INPUT} value={form.storeName} onChange={e => set('storeName', e.target.value)} />
              </div>
              <div>
                <label className={LABEL}>Logo 图片地址（留空用默认图标）</label>
                <input className={INPUT} value={form.logoUrl} onChange={e => set('logoUrl', e.target.value)} placeholder="https://…" />
              </div>
              <div>
                <label className={LABEL}>Banner 主标题</label>
                <input className={INPUT} value={form.bannerTitle} onChange={e => set('bannerTitle', e.target.value)} />
              </div>
              <div>
                <label className={LABEL}>Banner 副标题</label>
                <input className={INPUT} value={form.bannerSub} onChange={e => set('bannerSub', e.target.value)} />
              </div>
              <div className="sm:col-span-2">
                <label className={LABEL}>Banner 图片地址（留空用渐变占位）</label>
                <input
                  className={INPUT}
                  value={form.bannerImage}
                  onChange={e => set('bannerImage', e.target.value)}
                  placeholder="https://…"
                />
              </div>
              <div>
                <label className={LABEL}>公告标题</label>
                <input className={INPUT} value={form.noticeTitle} onChange={e => set('noticeTitle', e.target.value)} />
              </div>
              <div>
                <label className={LABEL}>公告内容（首页顶部展示）</label>
                <input className={INPUT} value={form.noticeContent} onChange={e => set('noticeContent', e.target.value)} />
              </div>
            </div>
          </div>

          <div className={CARD}>
            <div className="text-sm font-bold text-slate-900 mb-3">主题色</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(
                [
                  ['themePrimary', '主色'],
                  ['themeSecondary', '辅色']
                ] as const
              ).map(([key, label]) => (
                <div key={key} className="flex items-center gap-2">
                  <input
                    type="color"
                    className="w-9 h-9 rounded border border-slate-200"
                    value={/^#[0-9a-fA-F]{6}$/.test(form[key]) ? form[key] : '#1E5B96'}
                    onChange={e => set(key, e.target.value)}
                  />
                  <input className={INPUT} value={form[key]} onChange={e => set(key, e.target.value)} placeholder="#RRGGBB" />
                  <Tag cls="bg-slate-100 text-slate-600 border-slate-200">{label}</Tag>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-slate-500 mt-2">仅影响小程序端主色、按钮与浅底；语义色（售罄、退款、风险提示）不随主题改变。</p>
          </div>

          <div className={CARD}>
            <div className="flex items-center justify-between mb-3">
              <div className="text-sm font-bold text-slate-900">分类宫格（{form.categories.length} 项）</div>
              <button
                className={BTN.ghost}
                onClick={() => set('categories', [...form.categories, { label: '新分类', icon: '✚', scene: '全部' }])}
              >
                + 新增
              </button>
            </div>
            <div className="space-y-2">
              {form.categories.map((c, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2 p-2 rounded-lg border border-slate-200 bg-slate-50/60">
                  <div
                    className="w-9 h-9 rounded-full shrink-0 border border-slate-200 overflow-hidden flex items-center justify-center text-sm"
                    style={{ background: c.hl ? form.themePrimary : '#eaf3fc' }}
                    title={c.iconUrl ? '已上传自定义图标（160×160）' : '默认 emoji 图标'}
                  >
                    {c.iconUrl ? (
                      <img src={c.iconUrl} alt={c.label} className="w-full h-full object-cover" />
                    ) : (
                      <span>{c.icon}</span>
                    )}
                  </div>
                  <input
                    className={INPUT + ' !w-24'}
                    value={c.label}
                    onChange={e =>
                      set(
                        'categories',
                        form.categories.map((x, j) => (j === i ? { ...x, label: e.target.value } : x))
                      )
                    }
                  />
                  <input
                    className={INPUT + ' !w-14 text-center'}
                    value={c.icon}
                    title="未上传图片时的兜底 emoji"
                    onChange={e =>
                      set(
                        'categories',
                        form.categories.map((x, j) => (j === i ? { ...x, icon: e.target.value } : x))
                      )
                    }
                  />
                  <label className={`${BTN.ghost} !px-2.5 !py-1.5 cursor-pointer`}>
                    {uploadingIdx === i ? '整理中…' : c.iconUrl ? '换图' : '上传图标'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      className="hidden"
                      disabled={uploadingIdx === i}
                      onChange={e => {
                        const f = e.target.files?.[0] || null;
                        e.target.value = '';
                        void uploadCategoryIcon(i, f);
                      }}
                    />
                  </label>
                  {c.iconUrl && (
                    <button
                      type="button"
                      className="text-[11px] text-slate-400 hover:text-rose-600 px-1"
                      title="清除自定义图片，恢复 emoji"
                      onClick={() =>
                        set(
                          'categories',
                          form.categories.map((x, j) => (j === i ? { ...x, iconUrl: '' } : x))
                        )
                      }
                    >
                      清图
                    </button>
                  )}
                  <select
                    value={c.scene}
                    onChange={e =>
                      set(
                        'categories',
                        form.categories.map((x, j) => (j === i ? { ...x, scene: e.target.value } : x))
                      )
                    }
                    className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
                  >
                    {SCENES.map(s => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                  <label className="flex items-center gap-1 text-[11px] text-slate-600">
                    <input
                      type="checkbox"
                      checked={!!c.hl}
                      onChange={e =>
                        set(
                          'categories',
                          form.categories.map((x, j) => (j === i ? { ...x, hl: e.target.checked } : x))
                        )
                      }
                    />
                    蓝底强调
                  </label>
                  <button className={BTN.ghost} onClick={() => onCats(i, -1)}>
                    ↑
                  </button>
                  <button className={BTN.ghost} onClick={() => onCats(i, 1)}>
                    ↓
                  </button>
                  <button
                    className={BTN.ghost}
                    onClick={() =>
                      set(
                        'categories',
                        form.categories.filter((_, j) => j !== i)
                      )
                    }
                  >
                    删除
                  </button>
                </div>
              ))}
              {form.categories.length === 0 && <Empty text="暂无分类，点新增添加" />}
            </div>
            <p className="text-[11px] text-slate-500 mt-2">
              支持自行上传图片图标（系统自动居中裁剪并统一整理为 160×160 标准正方形 PNG，保留透明底），未上传时回退显示 emoji；scene 决定点击后筛选哪类商品。
            </p>
          </div>

          <div className={CARD}>
            <div className="text-sm font-bold text-slate-900 mb-3">首页组件编排（勾选 + 上下调整顺序）</div>
            <div className="space-y-2">
              {form.components.map((c, i) => (
                <div key={c.type} className="flex items-center gap-2 p-2 rounded-lg border border-slate-200 bg-slate-50/60 text-xs">
                  <input
                    type="checkbox"
                    checked={c.enabled}
                    onChange={e =>
                      set(
                        'components',
                        form.components.map((x, j) => (j === i ? { ...x, enabled: e.target.checked } : x))
                      )
                    }
                  />
                  <span className="flex-1 text-slate-700">{c.title}</span>
                  <span className="text-[11px] text-slate-400">{i + 1}</span>
                  <button className={BTN.ghost} onClick={() => onComps(i, -1)}>
                    ↑
                  </button>
                  <button className={BTN.ghost} onClick={() => onComps(i, 1)}>
                    ↓
                  </button>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5 mt-3">
              住院患者不是来逛促销的：建议首屏优先病区/床号与分类入口，Banner 与优惠券按需开启。
            </p>
          </div>
        </div>

        <div className="space-y-4">
          <div className={CARD}>
            <div className="text-sm font-bold text-slate-900 mb-3">小程序预览</div>
            <div className="rounded-xl border border-slate-200 overflow-hidden text-xs">
              <div className="p-3 text-white" style={{ background: form.themePrimary }}>
                <div className="flex justify-between">
                  <span>◆ 本院 ▾</span>
                  <span>{form.storeName || '院内商城'}</span>
                </div>
                {form.components.find(c => c.type === 'search')?.enabled && (
                  <div className="mt-2 bg-white text-slate-400 rounded-full px-3 py-1.5">请输入商品名称查找</div>
                )}
              </div>
              {form.noticeContent && (
                <div className="px-3 py-2 bg-amber-50 text-amber-800">
                  {form.noticeTitle}：{form.noticeContent}
                </div>
              )}
              {form.components.find(c => c.type === 'banner')?.enabled && (
                <div className="m-3 p-3 rounded-lg text-white" style={{ background: form.themePrimary }}>
                  <div className="text-sm font-bold">{form.bannerTitle}</div>
                  <div className="mt-1">{form.bannerSub}</div>
                </div>
              )}
              {form.components.find(c => c.type === 'categories')?.enabled && (
                <div className="grid grid-cols-5 gap-2 px-3 pb-3 text-center">
                  {form.categories.slice(0, 10).map((c, i) => (
                    <div key={i}>
                      <div
                        className="w-8 h-8 rounded-full mx-auto overflow-hidden flex items-center justify-center"
                        style={{ background: c.hl ? form.themePrimary : '#eaf3fc' }}
                      >
                        {c.iconUrl ? (
                          <img src={c.iconUrl} alt={c.label} className="w-full h-full object-cover" />
                        ) : (
                          <span>{c.icon}</span>
                        )}
                      </div>
                      <div className="mt-1 text-[10px] truncate">{c.label}</div>
                    </div>
                  ))}
                </div>
              )}
              <div className="border-t border-slate-200 px-3 py-2 text-[11px] text-slate-500">
                启用顺序：
                {form.components
                  .filter(c => c.enabled)
                  .map(c => c.title.split('（')[0])
                  .join(' → ') || '（全部关闭）'}
              </div>
            </div>
          </div>
          <div className={CARD + ' text-[11px] text-slate-500 leading-relaxed'}>
            <strong className="text-slate-800">已保存配置：</strong>
            {list.length === 0
              ? '尚无，当前使用系统默认。'
              : list.map(x => (
                  <div key={x.campusId} className="mt-1">
                    {x.campusId ? '指定院区' : '全院默认'} · {x.storeName} · {x.updatedAt}
                  </div>
                ))}
          </div>
        </div>
      </div>
    </div>
  );
}
