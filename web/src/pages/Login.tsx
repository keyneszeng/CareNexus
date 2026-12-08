import { useState } from 'react';
import { api, setToken } from '../api';
import { User } from '../types';
import { BTN, INPUT, toast } from '../ui';

const DEMO = [
  { role: '系统总管理员', tag: '全平台', phone: '13800000001' },
  { role: '医院管理员', tag: '协和全院', phone: '13910001001' },
  { role: '运营管理员', tag: '东院病区', phone: '13910001002' },
  { role: '院内配送员', tag: '东院配送', phone: '13910002001' },
  { role: '医院管理员', tag: '省立医院', phone: '13920001001' }
];

const HIGHLIGHTS = [
  {
    title: '多医院租户与五级权限隔离',
    desc: '平台 → 医院 → 运营逐级模块授权，服务端强制病区数据边界'
  },
  {
    title: '八态履约与无人值守打印',
    desc: '下单预占库存、静默配货单打印、院内骑手与第三方外部配送联动'
  },
  {
    title: '全链路对账与多商户结算',
    desc: '微信/支付宝日对账、原路退款回补库存、科室业绩积分与月结账单'
  }
];

export default function Login({ onSuccess }: { onSuccess: () => void }) {
  const [phone, setPhone] = useState('13910001001');
  const [password, setPassword] = useState('123456');
  const [showPwd, setShowPwd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const submit = async () => {
    if (!phone || !password) { setErr('请输入手机号与密码'); return; }
    setBusy(true); setErr('');
    const j = await api<{ token: string; user: User }>('/auth/login', { method: 'POST', body: { phone, password } });
    setBusy(false);
    if (j.code !== 0) { setErr(j.message || '登录失败'); return; }
    setToken(j.data.token);
    toast(`欢迎回来，${j.data.user.name}`, 'success');
    onSuccess();
  };

  return (
    <div className="min-h-screen flex bg-[#F4F6FA]">
      {/* Left Brand Showcase (Desktop) */}
      <div className="hidden lg:flex lg:w-[46%] xl:w-[48%] bg-gradient-to-br from-[#0B172A] via-[#0B3B78] to-[#0B4F9E] text-white p-12 flex-col justify-between relative overflow-hidden">
        <div className="absolute -right-24 -top-24 w-96 h-96 rounded-full bg-sky-400/10 blur-3xl pointer-events-none" />
        <div className="absolute -left-24 -bottom-24 w-96 h-96 rounded-full bg-blue-400/10 blur-3xl pointer-events-none" />

        <div className="relative z-10 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-white/15 backdrop-blur border border-white/20 flex items-center justify-center font-extrabold text-sm">
            CN
          </div>
          <div>
            <div className="text-base font-bold tracking-tight">CareNexus</div>
            <div className="text-[11px] text-sky-200/80">统一院内商城 SaaS 平台</div>
          </div>
        </div>

        <div className="relative z-10 space-y-6 max-w-md">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/10 border border-white/15 text-[11px] text-sky-100 mb-3">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              企业级医疗院内零售与履约中台
            </div>
            <h1 className="text-2xl xl:text-3xl font-bold leading-snug tracking-tight">
              让每一笔院内物资与服务履约清晰可控
            </h1>
            <p className="text-xs text-sky-100/75 mt-2.5 leading-relaxed">
              面向多院区医院场景打造的一体化电商运营后台，全面打通商品合规、病区配送、原路退款、供应链与财务结算。
            </p>
          </div>

          <div className="space-y-3 pt-2">
            {HIGHLIGHTS.map(h => (
              <div key={h.title} className="p-3.5 rounded-xl bg-white/[0.07] border border-white/10 backdrop-blur-sm">
                <div className="text-xs font-semibold text-white">{h.title}</div>
                <div className="text-[11px] text-sky-100/70 mt-1 leading-relaxed">{h.desc}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="relative z-10 text-[11px] text-sky-200/60 flex items-center justify-between">
          <span>CareNexus SaaS Merchant Console</span>
          <span>服务端强制权限与租户隔离</span>
        </div>
      </div>

      {/* Right Login Panel */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-[420px]">
          <div className="lg:hidden flex items-center gap-2.5 mb-6 justify-center">
            <div className="w-9 h-9 rounded-xl bg-sky-600 text-white flex items-center justify-center font-extrabold text-xs">CN</div>
            <div>
              <div className="text-sm font-bold text-slate-900">CareNexus 院内商城</div>
              <div className="text-[11px] text-slate-500">SaaS 商家管理后台</div>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-[0_8px_30px_rgba(15,23,42,0.06)] p-7 sm:p-8">
            <div className="mb-6">
              <h2 className="text-lg font-bold text-slate-900">账号密码登录</h2>
              <p className="text-xs text-slate-500 mt-1">请使用白名单手机号登录对应医院工作台</p>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">白名单手机号</label>
                <input
                  value={phone}
                  onChange={e => setPhone(e.target.value)}
                  placeholder="请输入 11 位手机号"
                  maxLength={11}
                  className={`${INPUT} font-mono py-2.5`}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">登录密码</label>
                <div className="relative">
                  <input
                    type={showPwd ? 'text' : 'password'}
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') submit(); }}
                    placeholder="请输入登录密码"
                    className={`${INPUT} py-2.5 pr-12`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd(v => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-slate-400 hover:text-slate-600"
                  >
                    {showPwd ? '隐藏' : '显示'}
                  </button>
                </div>
              </div>

              {err && (
                <div className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                  {err}
                </div>
              )}

              <button onClick={submit} disabled={busy} className={`${BTN.primary} w-full py-2.5 text-xs`}>
                {busy ? '正在验证登录…' : '登录工作台'}
              </button>
            </div>

            <div className="mt-6 pt-5 border-t border-slate-100">
              <div className="flex items-center justify-between mb-2.5">
                <span className="text-[11px] font-medium text-slate-500">快捷填入演示账号</span>
                <span className="text-[10px] text-slate-400">默认密码 123456</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {DEMO.map(d => {
                  const selected = phone === d.phone;
                  return (
                    <button
                      key={d.phone}
                      type="button"
                      onClick={() => { setPhone(d.phone); setPassword('123456'); setErr(''); }}
                      className={`px-2.5 py-2 rounded-lg border text-left transition ${
                        selected
                          ? 'bg-sky-50 border-sky-300 text-sky-800'
                          : 'bg-slate-50/70 border-slate-200/80 text-slate-700 hover:border-sky-200 hover:bg-sky-50/40'
                      }`}
                    >
                      <div className="text-[11px] font-semibold truncate">{d.role}</div>
                      <div className="text-[10px] text-slate-400 mt-0.5 flex items-center justify-between">
                        <span>{d.tag}</span>
                        <span className="font-mono">{d.phone.slice(-4)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
