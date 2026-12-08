import { useState } from 'react';
import { api, setToken } from '../api';
import { User } from '../types';
import { BTN, INPUT, toast } from '../ui';

const DEMO = [
  { role: '系统总管理员', phone: '13800000001' },
  { role: '医院管理员（协和）', phone: '13910001001' },
  { role: '运营管理员（东院）', phone: '13910001002' },
  { role: '配送员（东院）', phone: '13910002001' },
  { role: '医院管理员（省立）', phone: '13920001001' }
];

export default function Login({ onSuccess }: { onSuccess: () => void }) {
  const [phone, setPhone] = useState('13910001001');
  const [password, setPassword] = useState('123456');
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
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-sky-700 to-sky-500 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-7">
        <div className="flex items-center gap-3 mb-5">
          <div className="w-10 h-10 rounded-xl bg-sky-600 text-white flex items-center justify-center font-bold">HIS</div>
          <div>
            <h1 className="text-base font-bold text-slate-900">统一院内商城平台</h1>
            <p className="text-xs text-slate-500">SaaS 管理后台 · 白名单手机号登录</p>
          </div>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">白名单手机号</label>
            <input
              value={phone}
              onChange={e => setPhone(e.target.value)}
              placeholder="11 位手机号"
              maxLength={11}
              className={`${INPUT} font-mono`}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">登录密码</label>
            <input
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') submit();
              }}
              placeholder="初始密码 123456"
              className={INPUT}
            />
          </div>
          {err && <div className="text-xs text-rose-600">{err}</div>}
          <button onClick={submit} disabled={busy} className={`${BTN.primary} w-full py-2`}>
            {busy ? '登录中…' : '登录'}
          </button>
        </div>

        <div className="mt-5 pt-4 border-t border-dashed border-slate-200">
          <div className="text-[11px] text-slate-400 mb-2">演示账号（密码均 123456，点击填入）</div>
          <div className="flex flex-wrap gap-1.5">
            {DEMO.map(d => (
              <button
                key={d.phone}
                onClick={() => {
                  setPhone(d.phone);
                  setPassword('123456');
                  setErr('');
                }}
                className="px-2.5 py-1 text-[11px] bg-sky-50 text-sky-700 border border-sky-200 rounded-md hover:bg-sky-100"
              >
                {d.role}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
