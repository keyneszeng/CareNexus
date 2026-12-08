import { useState } from 'react';
import { api } from '../api';
import { ROLE_NAME } from '../theme';
import { BTN, CARD, INPUT, LABEL, toast } from '../ui';

export default function Profile({
  user,
  fontScale,
  setFontScale
}: {
  user: { id: string; name: string; phone: string; role: string; tenantId: string; scopes: { campusId: string; departmentId: string }[] };
  config: unknown;
  tick: number;
  refresh: () => void;
  fontScale: number;
  setFontScale: (v: number) => void;
}) {
  const [oldPwd, setOldPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [sms, setSms] = useState('');
  const [demoCode, setDemoCode] = useState('');
  const [countdown, setCountdown] = useState(0);
  const [busy, setBusy] = useState(false);

  const sendCode = async () => {
    if (countdown > 0) return;
    const j = await api<{ demoCode: string; expiresIn: number }>('/auth/sms/send', { method: 'POST', body: { phone: user.phone } });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    setDemoCode(j.data.demoCode);
    toast(`验证码已发送至 ${user.phone}（演示环境直接展示）`, 'success');
    setCountdown(60);
    const timer = setInterval(() => {
      setCountdown(c => {
        if (c <= 1) {
          clearInterval(timer);
          return 0;
        }
        return c - 1;
      });
    }, 1000);
  };

  const submit = async () => {
    if (!oldPwd || !newPwd || !confirmPwd || !sms) {
      toast('请完整填写原密码、新密码与验证码', 'warning');
      return;
    }
    if (newPwd.length < 6) {
      toast('新密码至少 6 位', 'error');
      return;
    }
    if (newPwd !== confirmPwd) {
      toast('两次输入的新密码不一致', 'error');
      return;
    }
    setBusy(true);
    const j = await api('/auth/password', { method: 'POST', body: { oldPassword: oldPwd, newPassword: newPwd, smsCode: sms } });
    setBusy(false);
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast('密码修改成功，下次登录请使用新密码', 'success');
    setOldPwd('');
    setNewPwd('');
    setConfirmPwd('');
    setSms('');
    setDemoCode('');
  };

  return (
    <div className="space-y-5 animate-fade-in max-w-2xl">
      <div>
        <h2 className="text-base font-bold text-slate-900">用户信息与账号安全设置</h2>
        <p className="text-xs text-slate-500 mt-0.5">系统初始默认密码为 123456，修改密码须通过绑定手机号短信验证码校验</p>
      </div>

      <div className={`${CARD} space-y-3`}>
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-800">文字大小适配</h3>
          <span className="text-xs font-semibold text-sky-700">{Math.round(fontScale * 100)}%</span>
        </div>
        <p className="text-[11px] text-slate-500">拖动滑块调整系统内文字大小，设置仅保存在当前浏览器。</p>
        <input
          aria-label="文字大小"
          type="range"
          min={0.85}
          max={1.6}
          step={0.05}
          value={fontScale}
          onChange={e => setFontScale(Number(e.target.value))}
          className="w-full accent-sky-600"
        />
        <div className="flex gap-2">
          {[
            { label: '标准', value: 1 },
            { label: '大', value: 1.2 },
            { label: '超大', value: 1.4 }
          ].map(p => (
            <button
              key={p.label}
              type="button"
              className={BTN.ghost + ' flex-1'}
              onClick={() => setFontScale(p.value)}
            >
              {p.label} {Math.round(p.value * 100)}%
            </button>
          ))}
        </div>
      </div>

      <div className={`${CARD} grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs`}>
        <div>
          <span className="text-slate-400">姓名与身份：</span>
          <span className="font-semibold text-slate-800">
            {user.name}（{ROLE_NAME[user.role]}）
          </span>
        </div>
        <div>
          <span className="text-slate-400">绑定白名单手机号：</span>
          <span className="font-mono font-bold text-sky-700">{user.phone}</span>
        </div>
        <div className="sm:col-span-2">
          <span className="text-slate-400">授权管辖范围：</span>
          <span className="text-slate-700">
            {user.role === 'platform_admin'
              ? '全平台所有医院租户及全部院区病区'
              : user.role === 'hospital_admin'
                ? '本院所有院区及病区'
                : user.scopes.length
                  ? `${user.scopes.length} 个病区`
                  : '暂未分配院区/病区（请联系医院管理员配置）'}
          </span>
        </div>
      </div>

      <div className={`${CARD} space-y-4`}>
        <h3 className="text-sm font-bold text-slate-800">修改登录密码（需手机短信验证码）</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={LABEL}>原密码（默认 123456）</label>
            <input type="password" value={oldPwd} onChange={e => setOldPwd(e.target.value)} placeholder="请输入原密码" className={INPUT} />
          </div>
          <div>
            <label className={LABEL}>绑定手机号码</label>
            <input value={user.phone} disabled className={`${INPUT} bg-slate-50 text-slate-500 font-mono`} />
          </div>
          <div>
            <label className={LABEL}>新密码（至少 6 位）</label>
            <input type="password" value={newPwd} onChange={e => setNewPwd(e.target.value)} placeholder="请输入新密码" className={INPUT} />
          </div>
          <div>
            <label className={LABEL}>确认新密码</label>
            <input
              type="password"
              value={confirmPwd}
              onChange={e => setConfirmPwd(e.target.value)}
              placeholder="请再次输入新密码"
              className={INPUT}
            />
          </div>
        </div>
        <div>
          <label className={LABEL}>短信验证码</label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={sms}
              onChange={e => setSms(e.target.value)}
              maxLength={6}
              placeholder="请输入 6 位短信验证码"
              className={`${INPUT} w-48 font-mono`}
            />
            <button onClick={sendCode} disabled={countdown > 0} className={BTN.ghost}>
              {countdown > 0 ? `${countdown}s 后可重发` : '获取短信验证码'}
            </button>
            {demoCode && (
              <span className="text-[11px] text-emerald-700 bg-emerald-50 px-2 py-1 rounded border border-emerald-200 font-mono">
                演练验证码：{demoCode}
              </span>
            )}
          </div>
        </div>
        <div>
          <button onClick={submit} disabled={busy} className={BTN.primary}>
            {busy ? '提交中…' : '校验短信并确认修改密码'}
          </button>
        </div>
      </div>
    </div>
  );
}
