import { useState } from 'react';
import { api, money } from '../api';
import { TenantSummary } from '../types';
import { BTN, CARD, INPUT, LABEL, Modal, toast } from '../ui';

export default function Tenants({
  tenants,
  onChanged
}: {
  user: { role: string };
  config: unknown;
  tick: number;
  refresh: () => void;
  tenants: TenantSummary[];
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    name: '',
    code: '',
    contactPhone: '',
    serviceHours: '08:00 - 20:00',
    baseFee: '3',
    freeThreshold: '38',
    campusName: '主院区',
    departmentName: '内科一病区',
    adminName: '',
    adminPhone: ''
  });

  const submit = async () => {
    if (!form.name.trim() || !form.code.trim()) {
      toast('请填写医院名称与租户编码', 'error');
      return;
    }
    const baseFee = Number(form.baseFee),
      freeThreshold = Number(form.freeThreshold);
    if (!Number.isFinite(baseFee) || baseFee < 0 || !Number.isFinite(freeThreshold) || freeThreshold < 0) {
      toast('配送费配置必须是非负数字', 'error');
      return;
    }
    if (form.adminPhone && !/^1\d{10}$/.test(form.adminPhone)) {
      toast('管理员手机号格式不正确', 'error');
      return;
    }
    const j = await api<{ appid: string }>('/tenants', {
      method: 'POST',
      body: { ...form, baseFee, freeThreshold }
    });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`已开通租户「${form.name}」，小程序 AppID：${j.data.appid}`, 'success');
    setOpen(false);
    setForm({
      name: '',
      code: '',
      contactPhone: '',
      serviceHours: '08:00 - 20:00',
      baseFee: '3',
      freeThreshold: '38',
      campusName: '主院区',
      departmentName: '内科一病区',
      adminName: '',
      adminPhone: ''
    });
    onChanged();
  };

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-bold text-slate-900">多医院租户入驻管理</h2>
          <p className="text-xs text-slate-500 mt-0.5">一键开通新合作医院租户，自动初始化独立院区、配置与管理员白名单</p>
        </div>
        <button onClick={() => setOpen(true)} className={BTN.primary}>
          + 开通新医院租户
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {tenants.map(t => (
          <div key={t.id} className={`${CARD} space-y-3`}>
            <div className="flex items-start justify-between">
              <div>
                <div className="text-sm font-bold text-slate-900">{t.name}</div>
                <div className="text-xs font-mono text-slate-400 mt-0.5">
                  租户编码：{t.code} · 服务电话：{t.contactPhone || '-'}
                </div>
                <div className="text-[11px] font-mono text-slate-400 mt-0.5">AppID：{t.appid}</div>
              </div>
              <span className="px-2 py-0.5 text-[11px] bg-emerald-50 text-emerald-700 border border-emerald-200 rounded font-medium">
                运行中
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 p-2.5 rounded-lg text-xs">
              <div>
                <div className="text-slate-400 text-[11px]">白名单人员</div>
                <div className="font-bold text-slate-800 mt-0.5">{t.staffCount} 人</div>
              </div>
              <div>
                <div className="text-slate-400 text-[11px]">在售商品</div>
                <div className="font-bold text-slate-800 mt-0.5">{t.productCount} 款</div>
              </div>
              <div>
                <div className="text-slate-400 text-[11px]">累计订单</div>
                <div className="font-bold text-slate-800 mt-0.5">{t.orderCount} 单</div>
              </div>
            </div>
            <div className="text-[11px] text-slate-500">
              服务时段 {t.serviceHours} · 配送费 {money(t.baseFee)}（满 {money(t.freeThreshold)} 免）
            </div>
          </div>
        ))}
      </div>

      {open && (
        <Modal
          title="开通新医院租户"
          onClose={() => setOpen(false)}
          wide
          footer={
            <>
              <button onClick={() => setOpen(false)} className={BTN.ghost}>
                取消
              </button>
              <button onClick={submit} className={BTN.primary}>
                确认开通
              </button>
            </>
          }
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className={LABEL}>医院名称</label>
              <input
                value={form.name}
                onChange={e => setForm({ ...form, name: e.target.value })}
                placeholder="如：市第一人民医院"
                className={INPUT}
              />
            </div>
            <div>
              <label className={LABEL}>租户编码</label>
              <input
                value={form.code}
                onChange={e => setForm({ ...form, code: e.target.value })}
                placeholder="如：SY-FIRST"
                className={`${INPUT} font-mono`}
              />
            </div>
            <div>
              <label className={LABEL}>服务电话</label>
              <input
                value={form.contactPhone}
                onChange={e => setForm({ ...form, contactPhone: e.target.value })}
                placeholder="如：010-88886666"
                className={INPUT}
              />
            </div>
            <div>
              <label className={LABEL}>服务时段</label>
              <input value={form.serviceHours} onChange={e => setForm({ ...form, serviceHours: e.target.value })} className={INPUT} />
            </div>
            <div>
              <label className={LABEL}>单笔配送费（元）</label>
              <input
                type="number"
                min={0}
                step="0.5"
                value={form.baseFee}
                onChange={e => setForm({ ...form, baseFee: e.target.value })}
                className={`${INPUT} tabular-nums`}
              />
            </div>
            <div>
              <label className={LABEL}>满额免配送费门槛（元）</label>
              <input
                type="number"
                min={0}
                step={1}
                value={form.freeThreshold}
                onChange={e => setForm({ ...form, freeThreshold: e.target.value })}
                className={`${INPUT} tabular-nums`}
              />
            </div>
            <div>
              <label className={LABEL}>首个院区名称</label>
              <input value={form.campusName} onChange={e => setForm({ ...form, campusName: e.target.value })} className={INPUT} />
            </div>
            <div>
              <label className={LABEL}>首个病区名称</label>
              <input value={form.departmentName} onChange={e => setForm({ ...form, departmentName: e.target.value })} className={INPUT} />
            </div>
            <div>
              <label className={LABEL}>医院管理员姓名</label>
              <input
                value={form.adminName}
                onChange={e => setForm({ ...form, adminName: e.target.value })}
                placeholder="如：赵主任"
                className={INPUT}
              />
            </div>
            <div>
              <label className={LABEL}>医院管理员手机号</label>
              <input
                value={form.adminPhone}
                onChange={e => setForm({ ...form, adminPhone: e.target.value })}
                placeholder="11 位手机号"
                maxLength={11}
                className={`${INPUT} font-mono`}
              />
            </div>
          </div>
          <div className="text-[11px] text-slate-400">开通后自动初始化院区组织、默认配送说明与管理员白名单（初始密码 123456）。</div>
        </Modal>
      )}
    </div>
  );
}
