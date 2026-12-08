import { useEffect, useState } from 'react';
import { api } from '../api';
import { GrantMatrix, TenantConfig } from '../types';
import { BTN, CARD, Tag, toast } from '../ui';

type GrantDraft = { read: boolean; write: boolean };
const zero: GrantDraft = { read: false, write: false };

/** 权限下发：先勾选具体下级管理员，再逐项配置该人的读 / 写权限 */
export default function PermissionGrants({
  config,
  tick,
  refresh
}: {
  user: { role: string };
  config: TenantConfig | null;
  tick: number;
  refresh: () => void;
}) {
  const [data, setData] = useState<GrantMatrix | null>(null);
  const [draft, setDraft] = useState<Record<string, GrantDraft>>({});
  const [selectedId, setSelectedId] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async (id?: string): Promise<GrantMatrix | null> => {
    const query = id ? `?targetId=${encodeURIComponent(id)}` : '';
    const j = await api<GrantMatrix>('/permissions/grants' + query);
    if (j.code !== 0) {
      toast(j.message, 'error');
      return null;
    }
    setData(j.data);
    setSelectedId(j.data.targetId);
    setDraft(Object.fromEntries(j.data.modules.map(m => [m.key, { read: m.readEnabled, write: m.writeEnabled }])));
    return j.data;
  };

  useEffect(() => {
    void (async () => {
      const first = await load();
      if (first && !first.targetId && first.targets.length) {
        await load(first.targets[0].id);
      }
    })();
  }, [tick]);

  const choose = async (id: string) => {
    setSelectedId(id);
    await load(id);
  };

  const save = async () => {
    if (!data || !selectedId) return;
    setBusy(true);
    const j = await api('/permissions/grants', {
      method: 'PATCH',
      body: {
        targetId: selectedId,
        items: data.modules.map(m => ({
          key: m.key,
          read: !!draft[m.key]?.read,
          write: !!draft[m.key]?.write
        }))
      }
    });
    setBusy(false);
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast('权限下发已保存', 'success');
    refresh();
    await load(selectedId);
  };

  const setOne = (key: string, field: keyof GrantDraft, value: boolean) => {
    setDraft({ ...draft, [key]: { ...(draft[key] || zero), [field]: value } });
  };

  const scopeName = data?.view === 'platform' ? '平台 → 医院管理员' : data?.view === 'hospital' ? '医院 → 运营管理员' : '运营管理员（无下级）';
  const dirty =
    !!data &&
    data.modules.some(m => {
      const d = draft[m.key] || zero;
      return d.read !== m.readEnabled || d.write !== m.writeEnabled;
    });

  return (
    <div className="space-y-4">
      <div className={CARD}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-bold text-slate-900">权限下发配置</div>
            <div className="text-[11px] text-slate-500 mt-1">
              先勾选下级管理员，再逐项配置该管理员可读 / 可写的模块；未单独配置时沿用角色级默认值
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Tag cls={data?.canManage ? 'bg-sky-50 text-sky-700 border-sky-200' : 'bg-slate-100 text-slate-600 border-slate-200'}>
              {scopeName}
            </Tag>
            <button className={BTN.primary} disabled={busy || !data?.canManage || !dirty} onClick={save}>
              保存下发配置
            </button>
          </div>
        </div>
        {data && !data.canManage && (
          <div className="mt-3 text-[11px] text-amber-700">
            {data.view === 'ops'
              ? '运营管理员没有下级，配置由医院管理员维护。'
              : data.targets.length === 0
                ? '暂无可配置的下级管理员，请先在「员工白名单」中创建。'
                : '权限下发模块尚未开通，请联系系统管理员。'}
          </div>
        )}
      </div>

      {data && (
        <div className={CARD}>
          <div className="text-xs font-bold text-slate-800 mb-3">第一步：选择下级管理员</div>
          {data.targets.length === 0 ? (
            <div className="text-[11px] text-slate-400">
              {data.view === 'platform' ? '当前没有医院管理员账号。' : '当前租户没有运营管理员账号。'}
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {data.targets.map(t => {
                const active = t.id === selectedId;
                return (
                  <button
                    key={t.id}
                    onClick={() => choose(t.id)}
                    className={`px-3 py-2 rounded-lg border text-left transition ${
                      active ? 'border-sky-400 bg-sky-50 text-sky-800' : 'border-slate-200 bg-white text-slate-700 hover:border-sky-200'
                    }`}
                  >
                    <div className="text-xs font-semibold">{t.name}</div>
                    <div className="text-[10px] text-slate-400 mt-0.5">
                      {t.tenantName || t.tenantId} · {t.phone}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {data && selectedId && (
        <div className={CARD}>
          <div className="flex items-center justify-between mb-3">
            <div className="text-xs font-bold text-slate-800">第二步：勾选 {data.targetName} 的权限</div>
            <Tag cls="bg-slate-50 text-slate-500 border-slate-200">已选中</Tag>
          </div>
          <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            {data.modules.map(m => {
              const d = draft[m.key] || zero;
              const on = d.read || d.write;
              return (
                <div key={m.key} className={`p-3 rounded-lg border ${on ? 'border-sky-200 bg-sky-50' : 'border-slate-200 bg-white'}`}>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <div className="text-xs text-slate-700">{m.label}</div>
                    {m.inherited && <span className="text-[10px] text-slate-400">沿用默认</span>}
                  </div>
                  <div className="flex gap-4">
                    <label className={`flex items-center gap-1.5 text-[11px] ${m.grantableRead === false ? 'text-slate-400 cursor-not-allowed' : 'text-slate-600 cursor-pointer'}`}>
                      <input
                        type="checkbox"
                        checked={d.read}
                        disabled={!data.canManage || m.grantableRead === false}
                        onChange={e => setOne(m.key, 'read', e.target.checked)}
                      />
                      可读{m.grantableRead === false ? '（未获授权）' : ''}
                    </label>
                    <label className={`flex items-center gap-1.5 text-[11px] ${m.grantableWrite === false ? 'text-slate-400 cursor-not-allowed' : 'text-slate-600 cursor-pointer'}`}>
                      <input
                        type="checkbox"
                        checked={d.write}
                        disabled={!data.canManage || m.grantableWrite === false}
                        onChange={e => setOne(m.key, 'write', e.target.checked)}
                      />
                      可写{m.grantableWrite === false ? '（未获授权）' : ''}
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-4 text-[11px] text-slate-400">
            未下发即关闭；仅勾选「可读」只能查看，勾选「可写」才能新增 / 编辑 / 删除 / 发布。保存后对该管理员立即生效，无需重新登录。
          </div>
        </div>
      )}
    </div>
  );
}
