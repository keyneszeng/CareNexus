import { useEffect, useState } from 'react';
import { api } from '../api';
import { CampusManageItem, Department, TenantConfig } from '../types';
import { BTN, CARD, Empty, INPUT, LABEL, Modal, Tag, toast } from '../ui';

interface FormState {
  name: string;
  address: string;
  latitude: string;
  longitude: string;
  minOrderAmount: string;
}
const emptyForm: FormState = { name: '', address: '', latitude: '', longitude: '', minOrderAmount: '0' };

/** 组织与权限 → 院区与科室规划：第一步先设置院区，第二步再按院区维护病区 / 科室组织架构 */
export default function Campuses({
  config,
  tick,
  refresh
}: {
  user: { role: string };
  config: TenantConfig | null;
  tick: number;
  refresh: () => void;
}) {
  const [list, setList] = useState<CampusManageItem[]>([]);
  const [form, setForm] = useState<FormState | null>(null);
  const [del, setDel] = useState<CampusManageItem | null>(null);
  const [addDept, setAddDept] = useState(false);
  const [deptCampus, setDeptCampus] = useState('');
  const [deptName, setDeptName] = useState('');
  const [deptEdit, setDeptEdit] = useState<Department | null>(null);
  const ready = !!config;

  useEffect(() => {
    if (!ready) {
      setList([]);
      return;
    }
    (async () => {
      const j = await api<CampusManageItem[]>('/tenant/campuses');
      if (j.code === 0) setList(j.data);
      else toast(j.message, 'error');
    })();
  }, [tick, ready]);

  useEffect(() => {
    if (config && config.campuses.length && !config.campuses.some(c => c.id === deptCampus)) {
      setDeptCampus(config.campuses[0].id);
    }
  }, [config, deptCampus]);

  const saveCampus = async () => {
    if (!form) return;
    const name = form.name.trim();
    const lat = Number(form.latitude) || 0;
    const lng = Number(form.longitude) || 0;
    const min = Number(form.minOrderAmount) || 0;
    if (!name) {
      toast('请填写院区名称', 'error');
      return;
    }
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      toast('经纬度格式不正确', 'error');
      return;
    }
    if (min < 0) {
      toast('起送金额不能为负数', 'error');
      return;
    }
    const j = await api('/tenant/campuses', {
      method: 'POST',
      body: { name, address: form.address.trim(), latitude: lat, longitude: lng, minOrderAmount: min }
    });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast('院区已创建，现在可为该院区配置病区 / 科室', 'success');
    setForm(null);
    refresh();
  };

  const removeCampus = async () => {
    if (!del) return;
    const j = await api('/tenant/campuses/' + del.id, { method: 'DELETE' });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast('院区已删除', 'success');
    setDel(null);
    refresh();
  };

  const openAddDept = (campusId?: string) => {
    if (!config?.campuses.length) {
      toast('请先在第一步新增院区，再添加科室 / 病区', 'warning');
      return;
    }
    setDeptCampus(campusId || config.campuses[0].id);
    setDeptName('');
    setAddDept(true);
  };

  const submitDept = async () => {
    if (!deptCampus || !deptName.trim()) {
      toast('请选择所属院区并填写病区 / 科室名称', 'error');
      return;
    }
    const j = await api('/tenant/departments', {
      method: 'POST',
      body: { campusId: deptCampus, name: deptName.trim() }
    });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`病区「${deptName.trim()}」已新增`, 'success');
    setAddDept(false);
    setDeptName('');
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

  return (
    <div className="space-y-5 animate-fade-in">
      {/* Workflow Guide Banner */}
      <div className={CARD}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">院区与科室组织规划</h2>
            <p className="text-xs text-slate-500 mt-1">
              标准配置流程：<span className="font-semibold text-sky-700">① 先设置院区</span>（地址、定位坐标、起送金额）→{' '}
              <span className="font-semibold text-sky-700">② 再设置科室 / 病区</span>（四级楼栋楼层编码、院感属性、护士站代收）
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button className={BTN.primary} disabled={!ready} onClick={() => setForm({ ...emptyForm })}>
              + 第一步：新增院区
            </button>
            <button className={BTN.ghost} disabled={!ready || !config?.campuses.length} onClick={() => openAddDept()}>
              + 第二步：新增病区 / 科室
            </button>
          </div>
        </div>
        {!ready && <div className="mt-3 text-[11px] text-amber-700">请先在页头切换到具体医院租户</div>}
      </div>

      {/* Step 1: Campuses */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-5 h-5 rounded-full bg-sky-600 text-white text-[11px] font-bold flex items-center justify-center">1</span>
            <h3 className="text-sm font-bold text-slate-800">第一步：院区管理（共 {list.length} 个院区）</h3>
          </div>
          <span className="text-[11px] text-slate-400">院区是配送范围、定位匹配与起送金额的顶层单位</span>
        </div>

        {ready && list.length === 0 && <Empty text="该租户暂无院区，请先点击「+ 第一步：新增院区」" />}
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {list.map(c => (
            <div key={c.id} className={CARD}>
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-slate-900">{c.name}</div>
                <Tag cls={c.deletable ? 'bg-sky-50 text-sky-700 border-sky-200' : 'bg-amber-50 text-amber-700 border-amber-200'}>
                  {c.deletable ? '可删减' : '有历史数据'}
                </Tag>
              </div>
              <div className="text-[11px] text-slate-500 mt-2 space-y-1">
                <div>地址：{c.address || '未填写'}</div>
                <div className="font-mono">
                  坐标：{c.latitude}, {c.longitude}
                </div>
                <div>起送金额：¥{c.minOrderAmount.toFixed(2)}</div>
                <div>
                  病区 {c.departmentCount} 个 · 订单 {c.orderCount} 笔
                </div>
              </div>
              <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
                <button type="button" onClick={() => openAddDept(c.id)} className="text-[11px] font-semibold text-sky-700 hover:underline">
                  + 添加下属科室
                </button>
                <button className={BTN.danger + ' !py-1 !px-2.5'} disabled={!c.deletable} onClick={() => setDel(c)}>
                  删除院区
                </button>
              </div>
              {!c.deletable && <div className="mt-2 text-[11px] text-amber-700">存在历史订单或科室业绩汇总，为保障追溯不可删除</div>}
            </div>
          ))}
        </div>
      </div>

      {/* Step 2: Departments / Wards Architecture */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-5 h-5 rounded-full bg-sky-600 text-white text-[11px] font-bold flex items-center justify-center">2</span>
            <h3 className="text-sm font-bold text-slate-800">第二步：病区 / 科室组织架构</h3>
          </div>
          <span className="text-[11px] text-slate-400">点击任意病区卡片可维护四级编码、院感限制与护士站代收属性</span>
        </div>

        <div className={CARD}>
          {!config || config.campuses.length === 0 ? (
            <Empty text="请先完成第一步新增院区，随后即可在此配置下属病区与科室" />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {config.campuses.map(c => (
                <div key={c.id} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60">
                  <div className="flex items-center justify-between gap-2 mb-2.5">
                    <div className="text-xs font-bold text-slate-900">
                      {c.name}
                      <span className="ml-1.5 text-[11px] font-normal text-slate-400">({c.departments.length} 个病区)</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => openAddDept(c.id)}
                      className="text-[11px] font-semibold text-sky-700 hover:underline"
                    >
                      + 新增病区
                    </button>
                  </div>
                  {c.departments.length === 0 ? (
                    <div className="text-[11px] text-slate-400 py-3 text-center border border-dashed border-slate-200 rounded-lg bg-white">
                      暂无病区，点击右上角「+ 新增病区」添加
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {c.departments.map(d => (
                        <button
                          key={d.id}
                          onClick={() => setDeptEdit(d)}
                          className="text-left px-2.5 py-2 rounded-lg bg-white border border-slate-200 hover:border-sky-300 hover:shadow-sm transition text-[11px] text-slate-700"
                        >
                          <div className="font-semibold text-slate-900">{d.name}</div>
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
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Modal: Create Campus */}
      {form && (
        <Modal
          title="第一步：新增院区"
          onClose={() => setForm(null)}
          footer={
            <>
              <button className={BTN.ghost} onClick={() => setForm(null)}>
                取消
              </button>
              <button className={BTN.primary} onClick={saveCampus}>
                确认创建
              </button>
            </>
          }
        >
          <div>
            <label className={LABEL}>院区名称 *</label>
            <input className={INPUT} value={form.name} placeholder="如 东院区" onChange={e => setForm({ ...form, name: e.target.value })} />
          </div>
          <div>
            <label className={LABEL}>地址</label>
            <input
              className={INPUT}
              value={form.address}
              placeholder="院区详细地址（可选）"
              onChange={e => setForm({ ...form, address: e.target.value })}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={LABEL}>纬度</label>
              <input
                className={INPUT}
                value={form.latitude}
                placeholder="如 39.9128"
                onChange={e => setForm({ ...form, latitude: e.target.value })}
              />
            </div>
            <div>
              <label className={LABEL}>经度</label>
              <input
                className={INPUT}
                value={form.longitude}
                placeholder="如 116.4107"
                onChange={e => setForm({ ...form, longitude: e.target.value })}
              />
            </div>
          </div>
          <div>
            <label className={LABEL}>起送金额（元）</label>
            <input className={INPUT} value={form.minOrderAmount} onChange={e => setForm({ ...form, minOrderAmount: e.target.value })} />
            <div className="text-[11px] text-slate-400 mt-1">留空视为 0；也可在「租户配置」中按院区调整</div>
          </div>
        </Modal>
      )}

      {/* Modal: Delete Campus */}
      {del && (
        <Modal
          title="删除院区"
          onClose={() => setDel(null)}
          footer={
            <>
              <button className={BTN.ghost} onClick={() => setDel(null)}>
                取消
              </button>
              <button className={BTN.danger} onClick={removeCampus}>
                确认删除
              </button>
            </>
          }
        >
          <div className="text-xs text-slate-700">确认删除院区「{del.name}」？</div>
          <div className="text-[11px] text-amber-700">
            该操作会同时删除其下 {del.departmentCount} 个病区及对应的商品上架、人员管辖范围与装修投放配置。
          </div>
          <div className="text-[11px] text-slate-500">历史订单与科室业绩所在的院区不可删除，需先做数据归档。</div>
        </Modal>
      )}

      {/* Modal: Create Department */}
      {addDept && config && (
        <Modal
          title="第二步：新增病区 / 科室"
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

      {/* Modal: Edit Department Master Data */}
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
