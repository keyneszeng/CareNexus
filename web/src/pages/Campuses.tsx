import { useEffect, useState } from 'react';
import { api } from '../api';
import { CampusManageItem, TenantConfig } from '../types';
import { BTN, CARD, Empty, INPUT, LABEL, Modal, Tag, toast } from '../ui';

interface FormState {
  name: string;
  address: string;
  latitude: string;
  longitude: string;
  minOrderAmount: string;
}
const emptyForm: FormState = { name: '', address: '', latitude: '', longitude: '', minOrderAmount: '0' };

/** 院区新增 / 删减：顶层配送范围与起送金额单位，仅系统管理员 / 医院管理员可见 */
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

  const save = async () => {
    if (!form) return;
    const name = form.name.trim();
    const lat = Number(form.latitude) || 0,
      lng = Number(form.longitude) || 0;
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
    toast('院区已创建', 'success');
    setForm(null);
    refresh();
  };

  const remove = async () => {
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

  return (
    <div className="space-y-4">
      <div className={CARD}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-bold text-slate-900">院区管理</div>
            <div className="text-[11px] text-slate-500 mt-1">院区是配送范围与起送金额的顶层单位；仅系统管理员 / 医院管理员可新增或删减</div>
          </div>
          <button className={BTN.primary} disabled={!ready} onClick={() => setForm({ ...emptyForm })}>
            新增院区
          </button>
        </div>
        {!ready && <div className="mt-3 text-[11px] text-amber-700">请先在页头切换到具体医院租户</div>}
      </div>

      {ready && list.length === 0 && <Empty text="该租户暂无院区" />}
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
            <div className="mt-3 flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-400 font-mono">{c.id}</span>
              <button className={BTN.danger} disabled={!c.deletable} onClick={() => setDel(c)}>
                删除院区
              </button>
            </div>
            {!c.deletable && <div className="mt-2 text-[11px] text-amber-700">存在历史订单或科室业绩汇总，删除会破坏追溯，已禁用</div>}
          </div>
        ))}
      </div>

      {form && (
        <Modal
          title="新增院区"
          onClose={() => setForm(null)}
          footer={
            <>
              <button className={BTN.ghost} onClick={() => setForm(null)}>
                取消
              </button>
              <button className={BTN.primary} onClick={save}>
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
            <div className="text-[11px] text-slate-400 mt-1">留空视为 0；也可在「租户配置与组织」中按院区调整</div>
          </div>
        </Modal>
      )}

      {del && (
        <Modal
          title="删除院区"
          onClose={() => setDel(null)}
          footer={
            <>
              <button className={BTN.ghost} onClick={() => setDel(null)}>
                取消
              </button>
              <button className={BTN.danger} onClick={remove}>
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
    </div>
  );
}
