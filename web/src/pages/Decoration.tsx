import { useEffect, useState } from 'react';
import { api } from '../api';
import { PageSchema, TenantConfig } from '../types';
import { BTN, CARD, Empty, INPUT, LABEL, Modal, Tag, toast } from '../ui';

const COMPONENT_OPTIONS = [
  { type: 'wardbar', title: '病区栏（常驻，医院·病区·床号）' },
  { type: 'search', title: '整条搜索框' },
  { type: 'scenes', title: '场景入口（5 个）' },
  { type: 'recommend', title: '病区自动推荐' },
  { type: 'goods', title: '双列商品流' },
  { type: 'notice', title: '配送说明入口' },
  { type: 'banner', title: '运营banner（默认关闭）' }
];

/** 可视化装修：组件化配置、页面复制、按院区投放（P2-1） */
export default function Decoration({
  config,
  tick,
  refresh
}: {
  user: { role: string };
  config: TenantConfig | null;
  tick: number;
  refresh: () => void;
}) {
  const [list, setList] = useState<PageSchema[]>([]);
  const [edit, setEdit] = useState<PageSchema | null>(null);
  const [name, setName] = useState('');
  const [enabled, setEnabled] = useState<Record<string, boolean>>({});
  const [campusId, setCampusId] = useState('');

  const load = () => api<PageSchema[]>('/decoration/schemas').then(j => j.code === 0 && setList(j.data));
  useEffect(() => {
    load();
  }, [tick]);

  const open = (s?: PageSchema) => {
    const cur = s || { id: '', name: '新页面方案', pageKey: 'home', components: [], status: 'draft', publishedAt: '' };
    setEdit(cur);
    setName(cur.name);
    setEnabled(Object.fromEntries(cur.components.map(c => [c.type, c.enabled])));
  };
  const save = async () => {
    if (!edit) return;
    const components = COMPONENT_OPTIONS.filter(o => enabled[o.type]).map(o => ({ type: o.type, title: o.title, enabled: true }));
    const j = edit.id
      ? await api(`/decoration/schemas/${edit.id}`, { method: 'PATCH', body: { name, components } })
      : await api('/decoration/schemas', { method: 'POST', body: { name, pageKey: 'home', components } });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast('页面方案已保存', 'success');
    setEdit(null);
    refresh();
    load();
  };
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
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">小程序可视化装修</h2>
          <p className="text-xs text-slate-500 mt-0.5">组件化配置首页、复制方案、按院区投放；发布后小程序端实时生效</p>
        </div>
        <button onClick={() => open()} className={BTN.primary}>
          + 新建页面方案
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {list.map(s => (
          <div key={s.id} className={CARD}>
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-bold text-slate-900">{s.name}</div>
              <Tag
                cls={
                  s.status === 'published'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-slate-100 text-slate-600 border-slate-200'
                }
              >
                {s.status === 'published' ? '已发布' : '草稿'}
              </Tag>
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              页面：{s.pageKey} · 组件 {s.components.length} 个{s.publishedAt ? ' · 发布于 ' + s.publishedAt : ''}
            </div>
            <div className="flex flex-wrap gap-1.5 mt-3">
              {s.components.map(c => (
                <span key={c.type} className="px-2 py-1 rounded-md bg-sky-50 text-sky-700 border border-sky-200 text-[11px]">
                  {c.title}
                </span>
              ))}
              {s.components.length === 0 && <span className="text-[11px] text-slate-400">尚未配置组件</span>}
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-4 pt-3 border-t border-slate-100">
              <button onClick={() => open(s)} className={BTN.ghost}>
                编辑组件
              </button>
              <button onClick={() => act(`/decoration/schemas/${s.id}/copy`, {}, '方案已复制')} className={BTN.ghost}>
                复制方案
              </button>
              <select
                value={campusId}
                onChange={e => setCampusId(e.target.value)}
                className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
              >
                <option value="">全院投放</option>
                {(config?.campuses || []).map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <button
                onClick={() => act(`/decoration/schemas/${s.id}/publish`, { campusId }, '已发布，小程序端生效')}
                className={BTN.primary}
              >
                发布
              </button>
            </div>
          </div>
        ))}
      </div>
      {list.length === 0 && <Empty text="暂无页面方案" />}

      <div className={CARD + ' text-[11px] text-slate-500 leading-relaxed'}>
        <strong className="text-slate-800">投放规则：</strong>
        选择「全院投放」时作为默认方案；指定院区后，该院区患者进入小程序优先使用指定方案。
        所有发布操作写入审计日志，可随时复制草稿后再编辑，不影响线上版本。
      </div>

      {edit && (
        <Modal
          wide
          title={edit.id ? `编辑方案 · ${edit.name}` : '新建页面方案'}
          onClose={() => setEdit(null)}
          footer={
            <>
              <button onClick={() => setEdit(null)} className={BTN.ghost}>
                取消
              </button>
              <button onClick={save} className={BTN.primary}>
                保存方案
              </button>
            </>
          }
        >
          <div>
            <label className={LABEL}>方案名称</label>
            <input value={name} onChange={e => setName(e.target.value)} className={INPUT} />
          </div>
          <div>
            <label className={LABEL}>页面组件（勾选即启用，按顺序渲染）</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {COMPONENT_OPTIONS.map(o => (
                <label
                  key={o.type}
                  className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 bg-slate-50/60 cursor-pointer text-xs text-slate-700"
                >
                  <input
                    type="checkbox"
                    checked={!!enabled[o.type]}
                    onChange={e => setEnabled({ ...enabled, [o.type]: e.target.checked })}
                    className="w-4 h-4"
                  />
                  {o.title}
                </label>
              ))}
            </div>
          </div>
          <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
            运营 banner 默认关闭：住院患者不是来逛促销的，首屏应优先给病区/床号与场景入口。
          </div>
        </Modal>
      )}
    </div>
  );
}
