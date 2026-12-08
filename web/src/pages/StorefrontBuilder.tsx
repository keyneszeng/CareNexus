import { useEffect, useState } from 'react';
import { api } from '../api';
import { StorefrontCategory, StorefrontComponent, StorefrontConfig, StorefrontPageSchema, StorefrontPayloadConfig, TenantConfig } from '../types';
import { BTN, CARD, Empty, INPUT, LABEL, Tag, toast } from '../ui';

const COMPONENT_OPTIONS = [
  { type: 'hero', title: '品牌头部（本院 · 店名 · Logo）' },
  { type: 'search', title: '搜索框' },
  { type: 'banner', title: '运营 Banner' },
  { type: 'categories', title: '分类宫格' },
  { type: 'recommend', title: '专属推荐' },
  { type: 'departments', title: '科室导航' },
  { type: 'coupons', title: '优惠券' },
  { type: 'goods', title: '精选热卖' },
  { type: 'notice', title: '配送说明入口' }
];
const SCENES = ['全部', '入院必备', '住院期间', '术后康复', '居家管理', '科室导航'];
const ICON_SIZE = 160;

function blankConfig(config: TenantConfig | null): StorefrontPayloadConfig {
  return {
    pageKey: 'home',
    brand: {
      storeName: config?.name || '',
      logoUrl: '',
      bannerTitle: config?.bannerTitle || '新品推荐',
      bannerSub: config?.bannerSub || '',
      bannerImage: '',
      noticeTitle: '',
      noticeContent: ''
    },
    theme: { primary: '#1E5B96', secondary: '#2E7AC4' },
    categories: [],
    components: []
  };
}

function configFromLegacy(data: StorefrontConfig | null, config: TenantConfig | null): StorefrontPayloadConfig {
  if (!data) return blankConfig(config);
  if (data.config) return data.config;
  return {
    pageKey: 'home',
    brand: {
      storeName: data.storeName,
      logoUrl: data.logoUrl,
      bannerTitle: data.bannerTitle,
      bannerSub: data.bannerSub,
      bannerImage: data.bannerImage,
      noticeTitle: data.noticeTitle,
      noticeContent: data.noticeContent
    },
    theme: { primary: data.themePrimary, secondary: data.themeSecondary },
    categories: data.categories || [],
    components: data.components || []
  };
}

function move<T>(arr: T[], i: number, dir: number): T[] {
  const next = [...arr];
  const j = i + dir;
  if (j < 0 || j >= next.length) return next;
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

function normalizeCategoryIcon(file: File, size = ICON_SIZE): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) throw new Error('无法读取图片尺寸');
        const side = Math.min(w, h);
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('浏览器不支持画布处理');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.clearRect(0, 0, size, size);
        ctx.drawImage(img, Math.floor((w - side) / 2), Math.floor((h - side) / 2), side, side, 0, 0, size, size);
        const dataUrl = canvas.toDataURL('image/png');
        URL.revokeObjectURL(url);
        resolve(dataUrl);
      } catch (error) {
        URL.revokeObjectURL(url);
        reject(error);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片解析失败，请更换 JPG / PNG / WebP 图片'));
    };
    img.src = url;
  });
}

/** 统一店面装修：基础信息、主题、分类宫格、组件编排与方案发布合并入口 */
export default function StorefrontBuilder({
  config,
  tick,
  refresh
}: {
  user: { role: string };
  config: TenantConfig | null;
  tick: number;
  refresh: () => void;
}) {
  const [campusId, setCampusId] = useState('');
  const [form, setForm] = useState<StorefrontPayloadConfig>(() => blankConfig(config));
  const [schemas, setSchemas] = useState<StorefrontPageSchema[]>([]);
  const [editSchemaId, setEditSchemaId] = useState('');
  const [schemaName, setSchemaName] = useState('');
  const [preview, setPreview] = useState<StorefrontConfig | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingIdx, setUploadingIdx] = useState<number | null>(null);

  const loadSchemas = () =>
    api<StorefrontPageSchema[]>('/storefront/pages').then(j => {
      if (j.code === 0) setSchemas(j.data);
    });

  const loadCurrent = (campus: string) =>
    api<StorefrontConfig>(`/storefront/preview?campusId=${encodeURIComponent(campus)}`).then(j => {
      if (j.code !== 0 || !j.data) return;
      setPreview(j.data);
      if (!editSchemaId) setForm(configFromLegacy(j.data, config));
    });

  useEffect(() => {
    loadSchemas();
  }, [tick]);
  useEffect(() => {
    loadCurrent(campusId);
  }, [campusId, tick, config]);

  const setBrand = <K extends keyof StorefrontPayloadConfig['brand']>(key: K, value: StorefrontPayloadConfig['brand'][K]) =>
    setForm(f => ({ ...f, brand: { ...f.brand, [key]: value } }));
  const setTheme = <K extends keyof StorefrontPayloadConfig['theme']>(key: K, value: string) =>
    setForm(f => ({ ...f, theme: { ...f.theme, [key]: value } }));

  const setCategories = (categories: StorefrontCategory[]) => setForm(f => ({ ...f, categories }));
  const setComponents = (components: StorefrontComponent[]) => setForm(f => ({ ...f, components }));

  const uploadIcon = async (idx: number, file: File | null) => {
    if (!file) return;
    setUploadingIdx(idx);
    try {
      const normalized = await normalizeCategoryIcon(file, ICON_SIZE);
      const j = await api<{ url: string }>('/upload/image', { method: 'POST', body: { data: normalized } });
      if (j.code !== 0) return toast(j.message || '图标上传失败', 'error');
      setCategories(form.categories.map((c, i) => (i === idx ? { ...c, iconUrl: j.data.url } : c)));
      toast(`图标已整理为 ${ICON_SIZE}×${ICON_SIZE}`, 'success');
    } catch (error) {
      toast(error instanceof Error ? error.message : '图标处理失败', 'error');
    } finally {
      setUploadingIdx(null);
    }
  };

  const quickSave = async () => {
    setSaving(true);
    const j = await api('/tenant/storefront', {
      method: 'PATCH',
      body: { campusId, brand: form.brand, theme: form.theme, categories: form.categories, components: form.components }
    });
    setSaving(false);
    if (j.code !== 0) return toast(j.message, 'error');
    toast('已保存并发布到小程序', 'success');
    refresh();
    loadSchemas();
    loadCurrent(campusId);
  };

  const saveSchema = async () => {
    const body = {
      name: schemaName || '未命名方案',
      pageKey: form.pageKey,
      brand: form.brand,
      theme: form.theme,
      categories: form.categories,
      components: form.components
    };
    const j: { code: number; message: string; data?: { id?: string } } = editSchemaId
      ? await api<{ id?: string }>(`/storefront/pages/${editSchemaId}`, { method: 'PATCH', body })
      : await api<{ id?: string }>('/storefront/pages', { method: 'POST', body });
    if (j.code !== 0) return toast(j.message, 'error');
    toast('方案已保存', 'success');
    if (!editSchemaId && j.data?.id) setEditSchemaId(j.data.id);
    loadSchemas();
    refresh();
  };

  const openSchema = (s: StorefrontPageSchema) => {
    setEditSchemaId(s.id);
    setSchemaName(s.name);
    setForm(s.config || blankConfig(config));
    toast('已载入方案草稿，修改后可保存或发布', 'success');
  };

  const publishSchema = async (s: StorefrontPageSchema) => {
    const j = await api(`/storefront/pages/${s.id}/publish`, { method: 'POST', body: { campusId } });
    if (j.code !== 0) return toast(j.message, 'error');
    toast('方案已发布，小程序端生效', 'success');
    loadSchemas();
    loadCurrent(campusId);
    refresh();
  };

  const previewSchema = async (s: StorefrontPageSchema) => {
    const j = await api<StorefrontConfig>(`/storefront/preview?campusId=${encodeURIComponent(campusId)}&schemaId=${s.id}`);
    if (j.code !== 0) return toast(j.message, 'error');
    setPreview(j.data);
    toast('已切换到该方案预览，线上配置未改变', 'success');
  };

  const enabledOrder = form.components
    .filter(c => c.enabled)
    .map(c => COMPONENT_OPTIONS.find(o => o.type === c.type)?.title.split('（')[0] || c.type)
    .join(' → ');

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">统一店面装修</h2>
          <p className="text-xs text-slate-500 mt-0.5">基础信息、主题、分类宫格、组件编排与方案发布统一管理；保存后小程序端生效</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
          <button onClick={quickSave} disabled={saving} className={BTN.primary}>
            {saving ? '保存中…' : '保存并发布'}
          </button>
          <button onClick={() => { setEditSchemaId(''); setSchemaName('新页面方案'); }} className={BTN.ghost}>
            新建方案
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 space-y-4">
          <div className={CARD}>
            <div className="text-sm font-bold text-slate-900 mb-3">基础信息</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {([
                ['storeName', '店铺名称'],
                ['logoUrl', 'Logo 图片地址'],
                ['bannerTitle', 'Banner 主标题'],
                ['bannerSub', 'Banner 副标题'],
                ['bannerImage', 'Banner 图片地址'],
                ['noticeTitle', '公告标题'],
                ['noticeContent', '公告内容']
              ] as const).map(([key, label]) => (
                <div key={key} className={key === 'bannerImage' || key === 'noticeContent' ? 'sm:col-span-2' : ''}>
                  <label className={LABEL}>{label}</label>
                  <input className={INPUT} value={form.brand[key]} onChange={e => setBrand(key, e.target.value)} />
                </div>
              ))}
            </div>
          </div>

          <div className={CARD}>
            <div className="text-sm font-bold text-slate-900 mb-3">主题色</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {([['primary', '主色'], ['secondary', '辅色']] as const).map(([key, label]) => (
                <div key={key} className="flex items-center gap-2">
                  <input
                    type="color"
                    className="w-9 h-9 rounded border border-slate-200"
                    value={/^#[0-9a-fA-F]{6}$/.test(form.theme[key]) ? form.theme[key] : '#1E5B96'}
                    onChange={e => setTheme(key, e.target.value)}
                  />
                  <input className={INPUT} value={form.theme[key]} onChange={e => setTheme(key, e.target.value)} placeholder="#RRGGBB" />
                  <Tag cls="bg-slate-100 text-slate-600 border-slate-200">{label}</Tag>
                </div>
              ))}
            </div>
          </div>

          <div className={CARD}>
            <div className="flex items-center justify-between mb-3">
              <div className="text-sm font-bold text-slate-900">分类宫格（{form.categories.length} 项）</div>
              <button
                className={BTN.ghost}
                onClick={() => setCategories([...form.categories, { label: '新分类', icon: '+', scene: '全部' }])}
              >
                + 新增
              </button>
            </div>
            <div className="space-y-2">
              {form.categories.map((c, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2 p-2 rounded-lg border border-slate-200 bg-slate-50/60">
                  <input
                    className={INPUT + ' !w-24'}
                    value={c.label}
                    onChange={e => setCategories(form.categories.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
                  />
                  <input
                    className={INPUT + ' !w-14 text-center'}
                    value={c.icon}
                    title="未上传图片时的兜底图标字符"
                    onChange={e => setCategories(form.categories.map((x, j) => (j === i ? { ...x, icon: e.target.value } : x)))}
                  />
                  <label className={`${BTN.ghost} !px-2.5 !py-1.5 cursor-pointer`}>
                    {uploadingIdx === i ? '整理中…' : c.iconUrl ? '换图' : '上传图标'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      className="hidden"
                      onChange={e => {
                        const f = e.target.files?.[0] || null;
                        e.target.value = '';
                        void uploadIcon(i, f);
                      }}
                    />
                  </label>
                  <select
                    value={c.scene}
                    onChange={e => setCategories(form.categories.map((x, j) => (j === i ? { ...x, scene: e.target.value } : x)))}
                    className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
                  >
                    {SCENES.map(s => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                  <button className={BTN.ghost} onClick={() => setCategories(move(form.categories, i, -1))}>↑</button>
                  <button className={BTN.ghost} onClick={() => setCategories(move(form.categories, i, 1))}>↓</button>
                  <button className={BTN.ghost} onClick={() => setCategories(form.categories.filter((_, j) => j !== i))}>删除</button>
                </div>
              ))}
              {form.categories.length === 0 && <Empty text="暂无分类，点新增添加" />}
            </div>
          </div>

          <div className={CARD}>
            <div className="text-sm font-bold text-slate-900 mb-3">首页组件编排</div>
            <div className="space-y-2">
              {form.components.map((c, i) => (
                <div key={c.type} className="flex items-center gap-2 p-2 rounded-lg border border-slate-200 bg-slate-50/60 text-xs">
                  <input
                    type="checkbox"
                    checked={c.enabled}
                    onChange={e => setComponents(form.components.map((x, j) => (j === i ? { ...x, enabled: e.target.checked } : x)))}
                  />
                  <span className="flex-1 text-slate-700">
                    {COMPONENT_OPTIONS.find(o => o.type === c.type)?.title || c.title}
                  </span>
                  <button className={BTN.ghost} onClick={() => setComponents(move(form.components, i, -1))}>↑</button>
                  <button className={BTN.ghost} onClick={() => setComponents(move(form.components, i, 1))}>↓</button>
                </div>
              ))}
              {form.components.length === 0 && <Empty text="暂无组件，可从方案库载入默认配置" />}
            </div>
            <p className="text-[11px] text-slate-500 mt-2">启用顺序：{enabledOrder || '（全部关闭）'}</p>
          </div>

          <div className={CARD}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="text-sm font-bold text-slate-900">页面方案库</div>
              <div className="flex items-center gap-2">
                <input className={INPUT + ' !w-44'} value={schemaName} onChange={e => setSchemaName(e.target.value)} placeholder="方案名称" />
                <button onClick={saveSchema} className={BTN.primary}>{editSchemaId ? '保存方案' : '新建方案'}</button>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {schemas.map(s => (
                <div key={s.id} className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-bold text-slate-900">{s.name}</div>
                    <Tag cls={s.status === 'published' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'}>
                      {s.status === 'published' ? '已发布' : '草稿'} · v{s.version}
                    </Tag>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    {s.components.length} 个组件{s.publishedAt ? ` · 发布于 ${s.publishedAt}` : ''}
                  </div>
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    <button onClick={() => openSchema(s)} className={BTN.ghost}>编辑</button>
                    <button onClick={() => previewSchema(s)} className={BTN.ghost}>预览</button>
                    <button
                      onClick={() => api(`/storefront/pages/${s.id}/copy`, { method: 'POST', body: {} }).then(j => {
                        if (j.code !== 0) return toast(j.message, 'error');
                        toast('方案已复制', 'success');
                        loadSchemas();
                      })}
                      className={BTN.ghost}
                    >
                      复制
                    </button>
                    <button onClick={() => publishSchema(s)} className={BTN.primary}>发布</button>
                  </div>
                </div>
              ))}
              {schemas.length === 0 && <Empty text="暂无方案，可先编辑后新建" />}
            </div>
          </div>
        </div>

        <div className="space-y-4">
          <div className={CARD}>
            <div className="text-sm font-bold text-slate-900 mb-3">小程序预览</div>
            <div className="rounded-xl border border-slate-200 overflow-hidden text-xs">
              <div className="p-3 text-white" style={{ background: form.theme.primary }}>
                <div className="flex justify-between">
                  <span>本院</span>
                  <span>{form.brand.storeName || '院内商城'}</span>
                </div>
                {form.components.find(c => c.type === 'search')?.enabled && (
                  <div className="mt-2 bg-white text-slate-400 rounded-full px-3 py-1.5">请输入商品名称查找</div>
                )}
              </div>
              {form.brand.noticeContent && (
                <div className="px-3 py-2 bg-amber-50 text-amber-800">
                  {form.brand.noticeTitle}：{form.brand.noticeContent}
                </div>
              )}
              {form.components.find(c => c.type === 'banner')?.enabled && (
                <div className="m-3 p-3 rounded-lg text-white" style={{ background: form.theme.primary }}>
                  <div className="text-sm font-bold">{form.brand.bannerTitle}</div>
                  <div className="mt-1">{form.brand.bannerSub}</div>
                </div>
              )}
              {form.components.find(c => c.type === 'categories')?.enabled && (
                <div className="grid grid-cols-5 gap-2 px-3 pb-3 text-center">
                  {form.categories.slice(0, 10).map((c, i) => (
                    <div key={i}>
                      <div className="w-8 h-8 rounded-full mx-auto overflow-hidden flex items-center justify-center bg-sky-50">
                        {c.iconUrl ? <img src={c.iconUrl} alt={c.label} className="w-full h-full object-cover" /> : <span>{c.icon}</span>}
                      </div>
                      <div className="mt-1 text-[10px] truncate">{c.label}</div>
                    </div>
                  ))}
                </div>
              )}
              <div className="border-t border-slate-200 px-3 py-2 text-[11px] text-slate-500">
                当前来源：{preview?.componentSource || 'default'} · {preview?.storeName || form.brand.storeName}
              </div>
            </div>
          </div>
          <div className={CARD + ' text-[11px] text-slate-500 leading-relaxed'}>
            <strong className="text-slate-800">兼容说明：</strong>
            旧「小程序店面管理」与「小程序可视化装修」入口已合并；旧接口继续保留。方案发布会同步写入发布快照，小程序只读取统一配置。
          </div>
        </div>
      </div>
    </div>
  );
}
