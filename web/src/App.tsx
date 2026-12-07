import { useCallback, useEffect, useState } from 'react';
import { api, getTenantId, getToken, setTenantId, setToken } from './api';
import { Perms, TenantConfig, TenantSummary, User } from './types';
import { ROLE_NAME } from './theme';
import { BTN, ToastHost, toast } from './ui';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Products from './pages/Products';
import Orders from './pages/Orders';
import Returns from './pages/Returns';
import Staff from './pages/Staff';
import Config from './pages/Config';
import Tenants from './pages/Tenants';
import Profile from './pages/Profile';
import DeptPerformance from './pages/DeptPerformance';
import Categories from './pages/Categories';
import Audience from './pages/Audience';
import AuditLog from './pages/AuditLog';
import Merchants from './pages/Merchants';
import Supply from './pages/Supply';
import Messages from './pages/Messages';
import Decoration from './pages/Decoration';
import Storefront from './pages/Storefront';
import Coupons from './pages/Coupons';
import Billing from './pages/Billing';
import ServiceOrders from './pages/ServiceOrders';
import Campuses from './pages/Campuses';
import PermissionGrants from './pages/PermissionGrants';
import Recommendations from './pages/Recommendations';

type TabKey =
  | 'dashboard'
  | 'products'
  | 'orders'
  | 'returns'
  | 'whitelist'
  | 'config'
  | 'tenants'
  | 'profile'
  | 'deptPerf'
  | 'categories'
  | 'audience'
  | 'audit'
  | 'campuses'
  | 'grantManage'
  | 'merchants'
  | 'supply'
  | 'messages'
  | 'decoration'
  | 'storefront'
  | 'coupons'
  | 'billing'
  | 'serviceOrders'
  | 'recommendations';

const MENU: { key: TabKey; label: string; perm?: keyof Perms }[] = [
  { key: 'dashboard', label: '日常运营数据看板', perm: 'dashboard' },
  { key: 'deptPerf', label: '科室业绩积分报表', perm: 'deptPerf' },
  { key: 'products', label: '商品与库存管理', perm: 'products' },
  { key: 'categories', label: '商品分类与合规属性', perm: 'categories' },
  { key: 'orders', label: '订单履约调度', perm: 'orders' },
  { key: 'returns', label: '退货与售后审核', perm: 'returns' },
  { key: 'audit', label: '操作审计日志', perm: 'audit' },
  { key: 'merchants', label: '多商户店铺与结算', perm: 'merchants' },
  { key: 'supply', label: '供应链与库存台账', perm: 'supply' },
  { key: 'messages', label: '订阅消息与通知', perm: 'messages' },
  { key: 'storefront', label: '小程序店面管理', perm: 'config' },
  { key: 'decoration', label: '小程序可视化装修', perm: 'decoration' },
  { key: 'coupons', label: '优惠券与满减营销', perm: 'coupons' },
  { key: 'billing', label: '租户套餐与计费', perm: 'billing' },
  { key: 'serviceOrders', label: '服务包履约中心', perm: 'serviceOrders' },
  { key: 'recommendations', label: '病区推荐规则配置', perm: 'config' },
  { key: 'whitelist', label: '白名单与角色授权', perm: 'whitelist' },
  { key: 'audience', label: '人群与职工专区（预留）', perm: 'audience' },
  { key: 'campuses', label: '院区管理', perm: 'campusManage' },
  { key: 'grantManage', label: '权限下发配置', perm: 'grantManage' },
  { key: 'config', label: '租户配置与组织', perm: 'config' },
  { key: 'tenants', label: '多医院租户管理', perm: 'tenants' },
  { key: 'profile', label: '用户信息' }
];

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [perms, setPerms] = useState<Perms | null>(null);
  const [tenants, setTenants] = useState<TenantSummary[]>([]);
  const [config, setConfig] = useState<TenantConfig | null>(null);
  const [tab, setTab] = useState<TabKey>('dashboard');
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const tid = getTenantId();

  const refresh = useCallback(() => setTick(t => t + 1), []);

  const loadConfig = useCallback(async () => {
    const tid = getTenantId();
    if (!tid || tid === 'ALL') {
      setConfig(null);
      return;
    }
    const j = await api<TenantConfig>('/tenant/config');
    setConfig(j.code === 0 ? j.data : null);
  }, []);

  const bootstrap = useCallback(async () => {
    if (!getToken()) {
      setLoading(false);
      return;
    }
    const j = await api<User & { perms: Perms }>('/auth/me');
    if (j.code !== 0) {
      setToken('');
      setUser(null);
      setLoading(false);
      return;
    }
    setUser(j.data);
    setPerms(j.data.perms);
    if (j.data.role === 'platform_admin') {
      if (!getTenantId()) setTenantId('ALL');
      const t = await api<TenantSummary[]>('/tenants');
      if (t.code === 0) setTenants(t.data);
    } else {
      setTenantId(j.data.tenantId);
    }
    await loadConfig();
    setLoading(false);
  }, [loadConfig]);

  // tick 变化时重新拉取用户与租户配置（保存设置后前端 config 才能同步）
  useEffect(() => {
    bootstrap();
  }, [bootstrap, tick]);

  const onLogin = async () => {
    setLoading(true);
    setTenantId('');
    await bootstrap();
  };

  const logout = () => {
    setToken('');
    setTenantId('');
    setUser(null);
    setPerms(null);
    setTenants([]);
    setConfig(null);
    setTab('dashboard');
  };

  const switchTenant = async (tid: string) => {
    setTenantId(tid);
    await loadConfig();
    setTick(t => t + 1);
    toast(tid === 'ALL' ? '已切换到全平台汇总视图' : '已切换租户', 'info');
  };

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center text-xs text-slate-400">加载中…</div>;
  }

  if (!user || !perms)
    return (
      <>
        <Login onSuccess={onLogin} />
        <ToastHost />
      </>
    );

  const visible = MENU.filter(m => !m.perm || perms[m.perm]);
  const current = visible.some(m => m.key === tab) ? tab : visible[0].key;
  const scopeText =
    user.role === 'platform_admin'
      ? tid === 'ALL'
        ? '全平台所有医院租户'
        : `指定租户：${config?.name || tid}`
      : user.role === 'hospital_admin'
        ? `${config?.name || ''} · 全院所有院区及病区`
        : user.scopes.length
          ? `管辖 ${user.scopes.length} 个病区`
          : '暂未分配院区/病区';

  const common = { user, config, tick, refresh };

  return (
    <div className="min-h-screen flex flex-col">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-[1600px] mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-sky-600 text-white flex items-center justify-center font-bold text-sm">HIS</div>
            <div>
              <h1 className="text-sm sm:text-base font-bold text-slate-900">统一院内商城平台 · SaaS 管理后台</h1>
              <p className="text-[11px] text-slate-500 mt-0.5">多租户隔离 · 五级角色权限 · 数据范围强制过滤</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs text-slate-600">
              {user.name} · <span className="font-semibold text-sky-700">{ROLE_NAME[user.role]}</span>
            </span>
            {user.role === 'platform_admin' && (
              <select
                value={tid}
                onChange={e => switchTenant(e.target.value)}
                className="bg-white border border-slate-300 rounded-lg px-2.5 py-1 text-xs font-semibold text-sky-700"
              >
                <option value="ALL">全平台全部医院汇总</option>
                {tenants.map(t => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}
            <button onClick={logout} className={BTN.ghost}>
              退出
            </button>
          </div>
        </div>
        <div className="bg-sky-50/90 border-t border-sky-100 px-4 py-1.5">
          <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-sky-900">
              <span className="font-semibold">权限范围：</span>
              {scopeText}
            </span>
            {config && (
              <span className="text-slate-500">
                客服 {config.contactPhone} · 配送费 {money(config.baseFee)}（满 {money(config.freeThreshold)} 免）
              </span>
            )}
          </div>
        </div>
      </header>

      <div className="flex-1 max-w-[1600px] w-full mx-auto flex">
        <aside className="w-48 shrink-0 bg-white border-r border-slate-200 p-3">
          <nav className="space-y-1">
            {visible.map(m => (
              <button
                key={m.key}
                onClick={() => setTab(m.key)}
                className={`w-full text-left px-3 py-2 rounded-lg text-xs font-medium transition ${
                  current === m.key ? 'bg-sky-50 text-sky-700 font-semibold border border-sky-200/80' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {m.label}
              </button>
            ))}
          </nav>
          <div className="mt-4 pt-4 border-t border-slate-200 text-[11px] text-slate-400 space-y-1">
            <div className="font-medium text-slate-500">权限隔离引擎已启用</div>
            <div>服务端强制租户与范围过滤</div>
          </div>
        </aside>

        <main className="flex-1 p-5 overflow-x-auto">
          {current === 'dashboard' && <Dashboard {...common} />}
          {current === 'deptPerf' && <DeptPerformance {...common} />}
          {current === 'products' && <Products {...common} />}
          {current === 'categories' && <Categories {...common} />}
          {current === 'audit' && <AuditLog {...common} />}
          {current === 'merchants' && <Merchants {...common} />}
          {current === 'supply' && <Supply {...common} />}
          {current === 'messages' && <Messages {...common} />}
          {current === 'storefront' && <Storefront {...common} />}
          {current === 'decoration' && <Decoration {...common} />}
          {current === 'coupons' && <Coupons {...common} />}
          {current === 'billing' && <Billing {...common} />}
          {current === 'serviceOrders' && <ServiceOrders {...common} />}
          {current === 'recommendations' && <Recommendations {...common} />}
          {current === 'audience' && <Audience />}
          {current === 'orders' && <Orders {...common} />}
          {current === 'returns' && <Returns {...common} />}
          {current === 'whitelist' && <Staff {...common} tenants={tenants} />}
          {current === 'campuses' && <Campuses {...common} />}
          {current === 'grantManage' && <PermissionGrants {...common} />}
          {current === 'config' && <Config {...common} />}
          {current === 'tenants' && <Tenants {...common} tenants={tenants} onChanged={bootstrap} />}
          {current === 'profile' && <Profile {...common} />}
        </main>
      </div>

      <ToastHost />
    </div>
  );
}

function money(n: number) {
  return `¥${Number(n || 0).toFixed(2)}`;
}
