import { useEffect, useState } from 'react';
import { api } from '../api';
import { GrantMatrix, TenantConfig } from '../types';
import { BTN, CARD, Tag, toast } from '../ui';

type GrantDraft = { read: boolean; write: boolean };
const zero: GrantDraft = { read: false, write: false };

/** 权限下发：系统管理员最高权限全开；其余角色默认全关，读 / 写由上级逐项下发 */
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
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const j = await api<GrantMatrix>('/permissions/grants');
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    setData(j.data);
    setDraft(Object.fromEntries(j.data.modules.map(m => [m.key, { read: m.readEnabled, write: m.writeEnabled }])));
  };

  useEffect(() => {
    load();
  }, [tick]);

  const save = async () => {
    if (!data) return;
    setBusy(true);
    const j = await api('/permissions/grants', {
      method: 'PATCH',
      body: {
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
    await load();
  };

  const setOne = (key: string, field: keyof GrantDraft, value: boolean) => {
    setDraft({ ...draft, [key]: { ...(draft[key] || zero), [field]: value } });
  };

  const targetName = data?.view === 'platform' ? '医院管理员' : data?.view === 'hospital' ? '运营管理员' : '本角色';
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
              系统管理员拥有最高权限、读写全开；其他角色默认不可读不可写，需由上级逐项下发
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Tag cls={data?.view === 'ops' ? 'bg-slate-100 text-slate-600 border-slate-200' : 'bg-sky-50 text-sky-700 border-sky-200'}>
              {data?.view === 'platform' ? '平台 → 医院管理员' : data?.view === 'hospital' ? '医院 → 运营管理员' : '运营管理员（只读）'}
            </Tag>
            {data?.canManage && (
              <button className={BTN.primary} disabled={busy || !dirty} onClick={save}>
                保存下发配置
              </button>
            )}
          </div>
        </div>
        {data && !data.canManage && (
          <div className="mt-3 text-[11px] text-amber-700">
            {data.view === 'ops'
              ? '运营管理员没有下级，配置由医院管理员维护。'
              : '权限下发本身尚未由系统管理员下发，请联系系统管理员开通。'}
          </div>
        )}
      </div>

      {data && (
        <div className={CARD}>
          <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            {data.modules.map(m => {
              const d = draft[m.key] || zero;
              const on = d.read || d.write;
              return (
                <div key={m.key} className={`p-3 rounded-lg border ${on ? 'border-sky-200 bg-sky-50' : 'border-slate-200 bg-white'}`}>
                  <div className="text-xs text-slate-700 mb-2">{m.label}</div>
                  <div className="flex gap-4">
                    <label className="flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={d.read}
                        disabled={!data.canManage}
                        onChange={e => setOne(m.key, 'read', e.target.checked)}
                      />
                      可读
                    </label>
                    <label className="flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={d.write}
                        disabled={!data.canManage}
                        onChange={e => setOne(m.key, 'write', e.target.checked)}
                      />
                      可写
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-4 text-[11px] text-slate-400">
            未下发即关闭；仅勾选「可读」只能查看，勾选「可写」才能新增 / 编辑 / 删除 / 发布。{targetName}的权限由本页决定。
          </div>
        </div>
      )}
    </div>
  );
}
