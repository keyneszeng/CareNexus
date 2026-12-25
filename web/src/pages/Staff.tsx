import { useEffect, useState } from 'react';
import { api, getToken } from '../api';
import { Campus, Scope, Staff, TenantConfig, TenantSummary } from '../types';
import { ROLE_NAME } from '../theme';
import { BTN, Empty, INPUT, LABEL, Modal, ScopePicker, Tag, toast } from '../ui';

export default function StaffPage({
  user,
  config,
  tick,
  refresh,
  tenants
}: {
  user: { role: string };
  config: TenantConfig | null;
  tick: number;
  refresh: () => void;
  tenants: TenantSummary[];
}) {
  const [list, setList] = useState<Staff[]>([]);
  const [q, setQ] = useState('');
  const [invite, setInvite] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState('ops_admin');
  const [tenantId, setTenantId] = useState('');
  const [scopes, setScopes] = useState<Scope[]>([]);
  const [doctorTitle, setDoctorTitle] = useState('');
  const [doctorDepartment, setDoctorDepartment] = useState('');
  const [commissionRate, setCommissionRate] = useState('0');
  const [scopeTarget, setScopeTarget] = useState<Staff | null>(null);
  const [scopeValue, setScopeValue] = useState<Scope[]>([]);
  const [rateTarget, setRateTarget] = useState<Staff | null>(null);
  const [rateValue, setRateValue] = useState('0');
  const [removeTarget, setRemoveTarget] = useState<Staff | null>(null);
  const [inviteCampuses, setInviteCampuses] = useState<Campus[]>([]);
  const [scopeCampuses, setScopeCampuses] = useState<Campus[]>([]);

  const isPlatform = user.role === 'platform_admin';
  const roles = isPlatform ? ['hospital_admin', 'ops_admin', 'rider', 'doctor'] : ['ops_admin', 'rider', 'doctor'];

  useEffect(() => {
    (async () => {
      const j = await api<Staff[]>('/staff');
      if (j.code === 0) setList(j.data);
    })();
  }, [tick]);

  useEffect(() => {
    if (tenantId) return;
    setTenantId(config?.id || tenants[0]?.id || '');
  }, [config, tenants, tenantId]);

  // 平台管理员可跨租户操作，需按目标租户加载院区结构
  const loadCampuses = async (tid: string): Promise<Campus[]> => {
    if (!tid) return [];
    if (config?.id === tid) return config.campuses;
    const res = await fetch('/api/v1/tenant/config', {
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getToken(), 'X-Tenant-Id': tid }
    });
    const j = await res.json();
    return j.code === 0 ? j.data.campuses : [];
  };

  useEffect(() => {
    if (!invite) return;
    const tid = isPlatform ? tenantId : config?.id || '';
    loadCampuses(tid).then(setInviteCampuses);
  }, [invite, tenantId, isPlatform, config]);

  const submitInvite = async () => {
    if (!name.trim() || !phone.trim()) {
      toast('请填写姓名与手机号', 'error');
      return;
    }
    if (!/^1\d{10}$/.test(phone.trim())) {
      toast('手机号格式不正确', 'error');
      return;
    }
    let parsedRate = 0;
    if (role === 'doctor') {
      parsedRate = Number(commissionRate === '' ? 0 : commissionRate);
      if (!Number.isFinite(parsedRate) || parsedRate < 0 || parsedRate > 100) {
        toast('用户订单金额分成比例须在 0~100% 之间', 'error');
        return;
      }
    }
    const j = await api('/staff', {
      method: 'POST',
      body: {
        name: name.trim(),
        phone: phone.trim(),
        role,
        tenantId: isPlatform ? tenantId : undefined,
        scopes,
        ...(role === 'doctor'
          ? {
              doctorTitle: doctorTitle.trim(),
              doctorDepartment: doctorDepartment.trim(),
              commissionRate: parsedRate
            }
          : {})
      }
    });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(
      role === 'doctor'
        ? `已将 ${phone} 加入白名单并开通医生账号（分成比例 ${parsedRate}%，初始密码 123456）`
        : `已将 ${phone} 加入白名单并授予${ROLE_NAME[role]}权限（初始密码 123456）`,
      'success'
    );
    setInvite(false);
    setName('');
    setPhone('');
    setScopes([]);
    setDoctorTitle('');
    setDoctorDepartment('');
    setCommissionRate('0');
    refresh();
  };

  const saveScopes = async () => {
    if (!scopeTarget) return;
    const j = await api<{ count: number }>(`/staff/${scopeTarget.id}/scopes`, { method: 'PATCH', body: { scopes: scopeValue } });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`已更新 ${scopeTarget.name} 的管辖范围（${j.data.count} 个病区）`, 'success');
    setScopeTarget(null);
    refresh();
  };

  const saveCommissionRate = async () => {
    if (!rateTarget) return;
    const parsed = Number(rateValue === '' ? 0 : rateValue);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
      toast('用户订单金额分成比例须在 0~100% 之间', 'error');
      return;
    }
    const j = await api<{ commissionRate: number }>(`/staff/${rateTarget.id}/commission`, {
      method: 'PATCH',
      body: { commissionRate: parsed }
    });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`已更新 ${rateTarget.name} 的订单金额分成比例为 ${j.data.commissionRate}%`, 'success');
    setRateTarget(null);
    refresh();
  };

  const toggleStatus = async (s: Staff) => {
    const next = s.status === 'active' ? 'disabled' : 'active';
    const j = await api(`/staff/${s.id}/status`, { method: 'PATCH', body: { status: next } });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`${s.name} 已${next === 'active' ? '启用' : '停用'}`, 'info');
    refresh();
  };

  const remove = async () => {
    if (!removeTarget) return;
    const j = await api(`/staff/${removeTarget.id}`, { method: 'DELETE' });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`已将 ${removeTarget.name} 移出白名单`, 'info');
    setRemoveTarget(null);
    refresh();
  };

  const kw = q.trim().toLowerCase();
  const filtered = list.filter(s => !kw || s.name.toLowerCase().includes(kw) || s.phone.includes(kw));
  const tenantName = (id: string) => tenants.find(t => t.id === id)?.name || id;

  const roleBadge: Record<string, string> = {
    hospital_admin: 'bg-sky-50 text-sky-700 border-sky-200',
    ops_admin: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    rider: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    doctor: 'bg-teal-50 text-teal-700 border-teal-200'
  };

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">白名单手机号与分级角色授权</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {isPlatform
              ? '系统总管理员可邀请手机号并分配医院管理员 / 运营管理员 / 配送员 / 医生，配置管辖范围与医生订单分成比例'
              : '医院管理员可在本院内邀请手机号并分配运营管理员 / 配送员 / 医生，配置管辖范围与医生订单分成比例'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="搜索姓名或手机号…" className={`${INPUT} w-48`} />
          <button
            onClick={() => {
              setInvite(true);
              setScopes([]);
              setCommissionRate('0');
              setDoctorTitle('');
              setDoctorDepartment('');
            }}
            className={BTN.primary}
          >
            + 白名单手机号邀请
          </button>
        </div>
      </div>

      <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="py-3 px-3.5">人员姓名</th>
              <th className="py-3 px-3">白名单手机号</th>
              <th className="py-3 px-3">所属医院租户</th>
              <th className="py-3 px-3">分配角色 / 医生配置</th>
              <th className="py-3 px-3">管辖院区 / 病区</th>
              <th className="py-3 px-3">状态</th>
              <th className="py-3 px-3.5 text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map(s => {
              const canEdit = isPlatform || s.role !== 'hospital_admin';
              return (
                <tr key={s.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-3.5 font-semibold text-slate-800">{s.name}</td>
                  <td className="py-3 px-3 font-mono text-slate-700">{s.phone}</td>
                  <td className="py-3 px-3 text-slate-600">{tenantName(s.tenantId)}</td>
                  <td className="py-3 px-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Tag cls={roleBadge[s.role] || ''}>{ROLE_NAME[s.role] || s.role}</Tag>
                      {s.referralCode && (
                        <span className="px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200 font-mono text-[10px] text-sky-700">
                          {s.referralCode}
                        </span>
                      )}
                      {s.role === 'doctor' && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 font-mono text-[10px] font-semibold text-amber-700">
                          分成 {Number(s.commissionRate || 0)}%
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-3 px-3 max-w-[220px]">
                    <div className="text-[11px] text-slate-600">{s.scopes.length} 个病区</div>
                  </td>
                  <td className="py-3 px-3">
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-medium ${s.status === 'active' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}
                    >
                      {s.status === 'active' ? '已启用' : '已停用'}
                    </span>
                  </td>
                  <td className="py-3 px-3.5 text-right space-x-1.5 whitespace-nowrap">
                    {canEdit ? (
                      <>
                        {s.role === 'doctor' && (
                          <button
                            onClick={() => {
                              setRateTarget(s);
                              setRateValue(String(s.commissionRate ?? 0));
                            }}
                            className="px-2.5 py-1 text-[11px] font-medium bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 rounded"
                          >
                            分成比例
                          </button>
                        )}
                        {s.role !== 'hospital_admin' && (
                          <button
                            onClick={async () => {
                              setScopeTarget(s);
                              setScopeValue(s.scopes);
                              setScopeCampuses(await loadCampuses(s.tenantId));
                            }}
                            className="px-2.5 py-1 text-[11px] font-medium bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 rounded"
                          >
                            配置院区/病区范围 ›
                          </button>
                        )}
                        <button
                          onClick={() => toggleStatus(s)}
                          className="px-2 py-1 text-[11px] font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 rounded"
                        >
                          {s.status === 'active' ? '停用' : '启用'}
                        </button>
                        <button
                          onClick={() => setRemoveTarget(s)}
                          className="px-2 py-1 text-[11px] font-medium bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 rounded"
                        >
                          移除
                        </button>
                      </>
                    ) : (
                      <span className="text-[11px] text-slate-400">同级/上级账号只读</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {filtered.length === 0 && (
          <div className="p-6">
            <Empty text="暂无白名单记录" />
          </div>
        )}
      </div>

      {invite && (
        <Modal
          title="白名单手机号邀请授权"
          onClose={() => setInvite(false)}
          footer={
            <>
              <button onClick={() => setInvite(false)} className={BTN.ghost}>
                取消
              </button>
              <button onClick={submitInvite} className={BTN.primary}>
                确认授权
              </button>
            </>
          }
        >
          {isPlatform && (
            <div>
              <label className={LABEL}>所属医院租户</label>
              <select
                value={tenantId}
                onChange={e => {
                  setTenantId(e.target.value);
                  setScopes([]);
                }}
                className={INPUT}
              >
                {tenants.map(t => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <div className="text-[11px] text-slate-400 mt-1">提示：切换租户后需先进入该租户配置页加载院区结构，才能勾选管辖范围</div>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className={LABEL}>姓名</label>
              <input value={name} onChange={e => setName(e.target.value)} placeholder="如：王护士长 / 张医生" className={INPUT} />
            </div>
            <div>
              <label className={LABEL}>白名单手机号</label>
              <input
                value={phone}
                onChange={e => setPhone(e.target.value)}
                placeholder="11 位手机号"
                maxLength={11}
                className={`${INPUT} font-mono`}
              />
            </div>
          </div>
          <div>
            <label className={LABEL}>分配角色</label>
            <select value={role} onChange={e => setRole(e.target.value)} className={INPUT}>
              {roles.map(r => (
                <option key={r} value={r}>
                  {ROLE_NAME[r]}
                </option>
              ))}
            </select>
          </div>
          {role === 'doctor' && (
            <div className="p-3 rounded-xl bg-teal-50/60 border border-teal-200/80 space-y-2.5">
              <div className="text-xs font-bold text-teal-800">医生账号专属配置（后续可在医生用户管理页随时调整）</div>
              <div>
                <label className={LABEL}>用户订单金额分成比例（%）</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={0.5}
                    value={commissionRate}
                    onChange={e => setCommissionRate(e.target.value)}
                    placeholder="如：10 表示 10%"
                    className={`${INPUT} font-mono`}
                  />
                  <span className="text-xs font-bold text-slate-600 shrink-0">%</span>
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  医生收入 = 归属专属用户已付款订单实付金额 × 分成比例（0~100%）
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className={LABEL}>医生职称（选填）</label>
                  <input value={doctorTitle} onChange={e => setDoctorTitle(e.target.value)} placeholder="如：主任医师" className={INPUT} />
                </div>
                <div>
                  <label className={LABEL}>所属科室（选填）</label>
                  <input value={doctorDepartment} onChange={e => setDoctorDepartment(e.target.value)} placeholder="如：心内科" className={INPUT} />
                </div>
              </div>
            </div>
          )}
          <div>
            <label className={LABEL}>管辖院区 / 病区范围（可多选）</label>
            <ScopePicker campuses={inviteCampuses} value={scopes} onChange={setScopes} />
          </div>
          <div className="text-[11px] text-slate-400">初始密码统一为 123456，员工首次登录后可通过短信验证码修改。</div>
        </Modal>
      )}

      {rateTarget && (
        <Modal
          title={`设置用户订单金额分成比例 · ${rateTarget.name}`}
          onClose={() => setRateTarget(null)}
          footer={
            <>
              <button onClick={() => setRateTarget(null)} className={BTN.ghost}>
                取消
              </button>
              <button onClick={saveCommissionRate} className={BTN.primary}>
                保存比例
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs">
              <div className="font-semibold text-slate-800">
                {rateTarget.name}（{rateTarget.phone}）
              </div>
              <div className="text-slate-500 mt-0.5">
                专属推荐码：<span className="font-mono font-bold text-sky-700">{rateTarget.referralCode || '-'}</span> · 当前分成比例：
                <span className="font-mono font-bold text-amber-700">{Number(rateTarget.commissionRate || 0)}%</span>
              </div>
            </div>
            <div>
              <label className={LABEL}>新分成比例（0 ~ 100%）</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.5}
                  value={rateValue}
                  onChange={e => setRateValue(e.target.value)}
                  className={`${INPUT} font-mono`}
                />
                <span className="text-xs font-bold text-slate-600 shrink-0">%</span>
              </div>
              <div className="text-[11px] text-slate-500 mt-1">修改后将实时生效于医生收入看板（总收入 / 月度收入 / 日收入及自定义时段收入详情）。</div>
            </div>
          </div>
        </Modal>
      )}

      {scopeTarget && (
        <Modal
          title={`配置管辖院区 / 病区范围 · ${scopeTarget.name}`}
          onClose={() => setScopeTarget(null)}
          footer={
            <>
              <button onClick={() => setScopeTarget(null)} className={BTN.ghost}>
                取消
              </button>
              <button onClick={saveScopes} className={BTN.primary}>
                保存范围
              </button>
            </>
          }
        >
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
            <div className="font-semibold text-slate-800">
              {scopeTarget.name}（{scopeTarget.phone}）
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">当前 {scopeTarget.scopes.length} 个病区</div>
          </div>
          <ScopePicker campuses={scopeCampuses} value={scopeValue} onChange={setScopeValue} />
        </Modal>
      )}

      {removeTarget && (
        <Modal
          title="移出白名单确认"
          onClose={() => setRemoveTarget(null)}
          footer={
            <>
              <button onClick={() => setRemoveTarget(null)} className={BTN.ghost}>
                取消
              </button>
              <button onClick={remove} className={BTN.danger}>
                确认移除
              </button>
            </>
          }
        >
          <div>
            确认将 <b>{removeTarget.name}</b>（{removeTarget.phone}）移出白名单？移除后该账号将无法登录后台。
          </div>
        </Modal>
      )}
    </div>
  );
}
