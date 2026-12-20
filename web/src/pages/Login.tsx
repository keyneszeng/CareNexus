import { useState } from 'react';
import { api, setToken } from '../api';
import loginSceneImg from '../assets/login-hero-scene.jpg';
import { User } from '../types';
import { BTN, INPUT, toast } from '../ui';

// 演示账号快捷入口：默认关闭，生产环境不展示任何测试账号。
// 仅本地演示/回归时可临时改为 true（构建后生效）。
const SHOW_DEMO_ACCOUNTS = false;

const DEMO = [
  { role: '系统总管理员', tag: '全平台视角', phone: '13800000001', dot: 'bg-sky-500' },
  { role: '医院管理员', tag: '协和全院', phone: '13910001001', dot: 'bg-indigo-500' },
  { role: '运营管理员', tag: '东院病区', phone: '13910001002', dot: 'bg-emerald-500' },
  { role: '院内配送员', tag: '东院配送', phone: '13910002001', dot: 'bg-amber-500' },
  { role: '医院管理员', tag: '省立医院', phone: '13920001001', dot: 'bg-purple-500' }
];

const HIGHLIGHTS = [
  {
    step: '01',
    title: '五级权限与租户隔离',
    desc: '平台→医院→运营逐级授权，强制病区数据边界',
    icon: 'M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z'
  },
  {
    step: '02',
    title: '八态履约与静默打印',
    desc: '病床直达、到店自取与出院快递到家联动调度',
    icon: 'M8.25 18.75a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h6m-9 0H3.375a1.125 1.125 0 01-1.125-1.125V14.25m17.25 4.5a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h1.125c.621 0 1.129-.504 1.09-1.124a17.902 17.902 0 00-3.213-9.193 2.056 2.056 0 00-1.58-.86H14.25M16.5 18.75h-2.25m0-11.177v-.958c0-.568-.422-1.048-.987-1.106a48.554 48.554 0 00-10.026 0 1.106 1.106 0 00-.987 1.106v7.635m12-6.677v6.677m0 4.5v-4.5m0 0h-12'
  },
  {
    step: '03',
    title: '全链路对账与多商户',
    desc: '微信/支付宝对账、原路退款与科室业绩积分',
    icon: 'M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z'
  }
];

export default function Login({ onSuccess }: { onSuccess: () => void }) {
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('123456');
  const [showPwd, setShowPwd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const submit = async () => {
    if (!phone || !password) {
      setErr('请输入手机号与密码');
      return;
    }
    setBusy(true);
    setErr('');
    const j = await api<{ token: string; user: User }>('/auth/login', { method: 'POST', body: { phone, password } });
    setBusy(false);
    if (j.code !== 0) {
      setErr(j.message || '登录失败');
      return;
    }
    setToken(j.data.token);
    toast(`欢迎回来，${j.data.user.name}`, 'success');
    onSuccess();
  };

  return (
    <div className="min-h-screen flex cn-canvas-grid">
      {/* Left Brand Showcase (Desktop) */}
      <div className="hidden lg:flex lg:w-[50%] xl:w-[52%] bg-gradient-to-br from-[#071120] via-[#0A2E63] to-[#0B4F9E] text-white px-10 py-9 xl:px-14 xl:py-10 flex-col justify-between relative overflow-hidden shadow-[12px_0_40px_-12px_rgba(7,17,32,0.35)]">
        {/* 多层景深光晕与几何网格 */}
        <div
          className="absolute inset-0 opacity-[0.12] pointer-events-none"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(255,255,255,0.18) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.18) 1px, transparent 1px)',
            backgroundSize: '40px 40px'
          }}
        />
        <div className="absolute -right-24 -top-24 w-[420px] h-[420px] rounded-full bg-sky-400/15 blur-3xl pointer-events-none" />
        <div className="absolute -left-24 -bottom-24 w-[380px] h-[380px] rounded-full bg-blue-500/20 blur-3xl pointer-events-none" />

        {/* 顶部品牌标识 */}
        <div className="relative z-10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-2xl bg-white/15 backdrop-blur-md border border-white/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_8px_20px_rgba(0,0,0,0.2)] flex items-center justify-center font-extrabold text-sm tracking-tight">
              CN
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-base font-bold tracking-tight">CareNexus</span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white/12 border border-white/20 text-sky-100">
                  Enterprise SaaS
                </span>
              </div>
              <div className="text-[11px] text-sky-200/80 mt-0.5">统一院内商城与医疗物资履约平台</div>
            </div>
          </div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 border border-white/15 backdrop-blur-sm text-[11px] text-sky-100">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 ring-4 ring-emerald-400/20" />
            院内零售与履约中台
          </div>
        </div>

        {/* 中部核心视觉：文案 + 病房床旁配送实景概念图 + 三栏能力卡 */}
        <div className="relative z-10 space-y-5 my-auto py-5 max-w-[580px]">
          <div>
            <h1 className="text-2xl xl:text-[30px] font-extrabold leading-[1.25] tracking-tight">
              让每一笔院内物资与服务履约清晰可控
            </h1>
            <p className="text-xs text-sky-100/80 mt-2 leading-relaxed">
              面向多院区医院场景打造的一体化电商运营后台，全面打通商品合规、病区床旁配送、原路退款与多商户结算。
            </p>
          </div>

          {/* 实景概念图展示框（玻璃边框 + 底部柔和暗角说明条） */}
          <div className="relative rounded-2xl overflow-hidden border border-white/20 ring-1 ring-white/10 shadow-[0_22px_48px_-14px_rgba(4,12,28,0.6)] bg-[#081a34]">
            <img
              src={loginSceneImg}
              alt="医院线上商城病房床旁配送场景"
              className="w-full aspect-[16/9] object-cover object-center block"
            />
            <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-[#07152a]/90 via-[#07152a]/45 to-transparent pointer-events-none" />
            <div className="absolute inset-x-3.5 bottom-3 flex items-center justify-between gap-2 text-[11px]">
              <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-[#07152a]/65 backdrop-blur-md border border-white/15 text-white/95 font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-sky-400" />
                病区床旁 1 小时直达 · 线上点单 · 温情履约
              </div>
              <span className="hidden xl:inline-block px-2 py-0.5 rounded-full bg-white/12 backdrop-blur-md border border-white/15 text-[10px] text-sky-100">
                一系统后台 · 多医院小程序
              </span>
            </div>
          </div>

          {/* 三栏精简能力条 */}
          <div className="grid grid-cols-3 gap-2.5">
            {HIGHLIGHTS.map(h => (
              <div
                key={h.title}
                className="p-3 rounded-xl bg-white/[0.07] hover:bg-white/[0.11] border border-white/12 hover:border-white/25 backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.1)] transition-all duration-200"
              >
                <div className="flex items-center justify-between mb-1.5">
                  <div className="w-7 h-7 rounded-lg bg-sky-400/15 border border-sky-300/25 text-sky-200 flex items-center justify-center shrink-0">
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                      <path strokeLinecap="round" strokeLinejoin="round" d={h.icon} />
                    </svg>
                  </div>
                  <span className="text-[10px] font-mono text-sky-300/55">{h.step}</span>
                </div>
                <div className="text-[11.5px] font-bold text-white tracking-tight leading-snug">{h.title}</div>
                <div className="text-[10.5px] text-sky-100/75 mt-1 leading-relaxed">{h.desc}</div>
              </div>
            ))}
          </div>
        </div>

        {/* 底部状态条 */}
        <div className="relative z-10 pt-3.5 border-t border-white/10 text-[11px] text-sky-200/70 flex flex-wrap items-center justify-between gap-2">
          <span>CareNexus SaaS Merchant Console</span>
          <div className="flex items-center gap-3 text-[10.5px]">
            <span>· 租户强隔离</span>
            <span>· 三维库存账</span>
            <span>· 全程留痕审计</span>
          </div>
        </div>
      </div>

      {/* Right Login Panel */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-10 relative">
        <div className="w-full max-w-[436px]">
          <div className="lg:hidden flex items-center gap-2.5 mb-5 justify-center">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-sky-500 to-sky-700 text-white flex items-center justify-center font-extrabold text-xs shadow-md">
              CN
            </div>
            <div>
              <div className="text-sm font-bold text-slate-900">CareNexus 院内商城</div>
              <div className="text-[11px] text-slate-500">SaaS 商家管理后台</div>
            </div>
          </div>

          {/* 多层浮起登录卡片 */}
          <div className="relative bg-white rounded-3xl border border-slate-200/90 ring-4 ring-slate-900/[0.025] shadow-[0_20px_50px_-12px_rgba(15,23,42,0.12),0_4px_12px_-2px_rgba(15,23,42,0.04)] overflow-hidden">
            {/* 移动端与平板端顶部实景头图 */}
            <div className="lg:hidden relative h-36 sm:h-40 overflow-hidden bg-slate-900">
              <img
                src={loginSceneImg}
                alt="医院线上商城病房床旁配送场景"
                className="w-full h-full object-cover object-center"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#07152a]/80 via-[#07152a]/20 to-transparent" />
              <div className="absolute left-4 bottom-3 text-[11px] font-medium text-white/95">
                病区床旁 1 小时直达 · 统一院内商城与履约平台
              </div>
            </div>
            <div className="hidden lg:block h-1.5 w-full bg-gradient-to-r from-sky-600 via-sky-500 to-teal-500" />

            <div className="p-7 sm:p-8">
              <div className="mb-6">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-sky-50 border border-sky-200 text-[10.5px] font-semibold text-sky-700 mb-2">
                  商家与院方统一工作台
                </div>
                <h2 className="text-xl font-extrabold text-slate-900 tracking-tight">账号密码登录</h2>
                <p className="text-xs text-slate-500 mt-1">请使用已授权的白名单手机号登录对应医院工作台</p>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">白名单手机号</label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none">
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M10.5 1.5H8.25A2.25 2.25 0 006 3.75v16.5a2.25 2.25 0 002.25 2.25h7.5A2.25 2.25 0 0018 20.25V3.75a2.25 2.25 0 00-2.25-2.25H13.5m-3 0V3h3V1.5m-3 0h3m-3 18.75h3"
                        />
                      </svg>
                    </span>
                    <input
                      value={phone}
                      onChange={e => setPhone(e.target.value)}
                      placeholder="请输入 11 位手机号"
                      maxLength={11}
                      className={`${INPUT} font-mono py-2.5 pl-9`}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">登录密码</label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none">
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z"
                        />
                      </svg>
                    </span>
                    <input
                      type={showPwd ? 'text' : 'password'}
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') submit();
                      }}
                      placeholder="请输入登录密码"
                      className={`${INPUT} py-2.5 pl-9 pr-14`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPwd(v => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded text-[11px] font-medium text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
                    >
                      {showPwd ? '隐藏' : '显示'}
                    </button>
                  </div>
                </div>

                {err && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700 flex items-center gap-2">
                    <span className="w-4 h-4 rounded-full bg-rose-100 text-rose-700 flex items-center justify-center text-[10px] font-bold shrink-0">
                      !
                    </span>
                    <span>{err}</span>
                  </div>
                )}

                <button onClick={submit} disabled={busy} className={`${BTN.primary} w-full py-2.5 text-xs !rounded-xl`}>
                  {busy ? '正在验证身份…' : '进入商家工作台 →'}
                </button>
              </div>

              {/* 内嵌式演示账号选择槽（仅演示环境展示） */}
              {SHOW_DEMO_ACCOUNTS && (
              <div className="mt-6 pt-5 border-t border-slate-100">
                <div className="flex items-center justify-between mb-2.5">
                  <span className="text-[11px] font-semibold text-slate-600">快捷切换演示角色</span>
                  <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-mono text-slate-500">默认密码 123456</span>
                </div>
                <div className="grid grid-cols-2 gap-2 p-2 rounded-2xl cn-inset">
                  {DEMO.map(d => {
                    const selected = phone === d.phone;
                    return (
                      <button
                        key={d.phone}
                        type="button"
                        onClick={() => {
                          setPhone(d.phone);
                          setPassword('123456');
                          setErr('');
                        }}
                        className={`px-2.5 py-2 rounded-xl border text-left transition-all duration-150 ${
                          selected
                            ? 'bg-white border-sky-300 text-sky-800 shadow-[0_2px_8px_rgba(11,79,158,0.1)] ring-1 ring-sky-500/15'
                            : 'bg-white/65 border-slate-200/80 text-slate-700 hover:bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold truncate">
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${d.dot}`} />
                            <span className="truncate">{d.role}</span>
                          </span>
                          {selected && <span className="text-[10px] font-bold text-sky-600">✓</span>}
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5 flex items-center justify-between pl-3">
                          <span className="truncate">{d.tag}</span>
                          <span className="font-mono text-slate-500">尾号{d.phone.slice(-4)}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
