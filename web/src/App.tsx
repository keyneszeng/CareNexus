import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, getTenantId, getToken, setTenantId, setToken } from './api';
import { Perms, TenantConfig, TenantSummary, User } from './types';
import { ROLE_NAME, UI_PRESETS } from './theme';
import { ToastHost, toast } from './ui';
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
import Storefront from './pages/Storefront';
import Coupons from './pages/Coupons';
import ServiceOrders from './pages/ServiceOrders';
import Campuses from './pages/Campuses';
import PermissionGrants from './pages/PermissionGrants';
import Recommendations from './pages/Recommendations';
import Compliance from './pages/Compliance';
import ImportExport from './pages/ImportExport';
import Pricing from './pages/Pricing';
import MediaAssets from './pages/MediaAssets';
import Announcements from './pages/Announcements';
import RiderManage from './pages/RiderManage';
import DoctorService from './pages/DoctorService';
import OrderFulfillmentNotifier from './components/OrderFulfillmentNotifier';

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
  | 'storefront'
  | 'coupons'
  | 'serviceOrders'
  | 'recommendations'
  | 'compliance'
  | 'importExport'
  | 'batchImport'
  | 'dataExport'
  | 'pricing'
  | 'media'
  | 'announcements'
  | 'riderManage'
  | 'doctorService';

type GroupKey = 'overview' | 'catalog' | 'trade' | 'doctorService' | 'store' | 'finance' | 'org' | 'system' | 'batchImport' | 'dataExport';

interface MenuItem {
  key: TabKey;
  label: string;
  shortLabel?: string;
  perm?: keyof Perms;
}

interface MenuGroup {
  key: GroupKey;
  label: string;
  icon: React.ReactNode;
  hidden?: boolean;
  items: MenuItem[];
}

const Ico = ({ d }: { d: string }) => (
  <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
    <path strokeLinecap="round" strokeLinejoin="round" d={d} />
  </svg>
);

function hexToRgbTuple(hex: string): string {
  const clean = (hex || '').replace('#', '');
  if (clean.length !== 6) return '11, 79, 158';
  const r = parseInt(clean.slice(0, 2), 16) || 11;
  const g = parseInt(clean.slice(2, 4), 16) || 79;
  const b = parseInt(clean.slice(4, 6), 16) || 158;
  return `${r}, ${g}, ${b}`;
}

function darkenHex(hex: string, ratio = 0.16): string {
  const clean = (hex || '').replace('#', '');
  if (clean.length !== 6) return '#083B78';
  const c = (i: number) =>
    Math.max(0, Math.min(255, Math.round((parseInt(clean.slice(i, i + 2), 16) || 0) * (1 - ratio))))
      .toString(16)
      .padStart(2, '0');
  return `#${c(0)}${c(2)}${c(4)}`;
}

/**
 * 成熟电商 SaaS 后台一级业务类目导航结构：
 * 概况与数据 / 商品与供应链 / 批量导入 / 数据导出 / 交易与履约 / 店铺与营销 / 多商户与财务 / 组织与权限 / 系统与平台
 */
const MENU_GROUPS: MenuGroup[] = [
  {
    key: 'overview',
    label: '概况与数据',
    icon: (
      <Ico d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z" />
    ),
    items: [
      { key: 'dashboard', label: '日常运营数据看板', shortLabel: '运营看板', perm: 'dashboard' },
      { key: 'deptPerf', label: '科室业绩积分报表', shortLabel: '科室业绩', perm: 'deptPerf' }
    ]
  },
  {
    key: 'catalog',
    label: '商品与供应链',
    icon: (
      <Ico d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5M10 11.25h4M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z" />
    ),
    items: [
      { key: 'products', label: '商品与库存管理', shortLabel: '商品管理', perm: 'products' },
      { key: 'categories', label: '商品分类与合规属性', shortLabel: '分类合规', perm: 'categories' },
      { key: 'supply', label: '供应链与库存台账', shortLabel: '供应链台账', perm: 'supply' },
      { key: 'compliance', label: '商品合规审核与效期', shortLabel: '合规效期', perm: 'compliance' },
      { key: 'pricing', label: '价格管理与批量调价', shortLabel: '批量调价', perm: 'pricing' }
    ]
  },
  {
    key: 'batchImport',
    label: '批量导入',
    icon: <Ico d="M12 16V4m0 0L8 8m4-4l4 4M4 16v2.25A2.75 2.75 0 006.75 21h10.5A2.75 2.75 0 0020 18.25V16" />,
    items: [{ key: 'batchImport', label: '批量数据导入', shortLabel: '批量导入', perm: 'importExport' }]
  },
  {
    key: 'dataExport',
    label: '数据导出',
    icon: <Ico d="M12 4v12m0 0l4-4m-4 4l-4-4M4 16v2.25A2.75 2.75 0 006.75 21h10.5A2.75 2.75 0 0020 18.25V16" />,
    items: [{ key: 'dataExport', label: '带水印数据导出', shortLabel: '数据导出', perm: 'importExport' }]
  },
  {
    key: 'trade',
    label: '交易与履约',
    icon: (
      <Ico d="M15.75 10.5V6a3.75 3.75 0 10-7.5 0v4.5m11.356-1.993l1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 01-1.12-1.243l1.264-12A1.125 1.125 0 015.513 7.5h12.974c.576 0 1.059.435 1.119 1.007z" />
    ),
    items: [
      { key: 'orders', label: '订单履约调度', shortLabel: '订单履约', perm: 'orders' },
      { key: 'returns', label: '退货与售后审核', shortLabel: '退货售后', perm: 'returns' },
      { key: 'serviceOrders', label: '服务包履约中心', shortLabel: '服务包履约', perm: 'serviceOrders' },
      { key: 'riderManage', label: '配送员与异常工单', shortLabel: '配送与异常', perm: 'riderManage' }
    ]
  },
  {
    key: 'store',
    label: '店铺与营销',
    icon: (
      <Ico d="M13.5 21v-7.5a.75.75 0 01.75-.75h3a.75.75 0 01.75.75V21m-4.5 0H2.36m11.14 0H18m0 0h3.64m-1.39 0V9.349m-16.5 11.65V9.35m0 0a3.001 3.001 0 003.75-.615A2.993 2.993 0 009.75 9.75c.896 0 1.7-.393 2.25-1.016a2.993 2.993 0 002.25 1.016c.896 0 1.7-.393 2.25-1.016a3.001 3.001 0 003.75.614m-16.5 0a3.004 3.004 0 01-.621-4.72L4.318 3.44A1.5 1.5 0 015.378 3h13.243a1.5 1.5 0 011.06.44l1.19 1.189a3 3 0 01-.621 4.72" />
    ),
    items: [
      { key: 'storefront', label: '小程序店面管理', shortLabel: '店面管理', perm: 'config' },
      { key: 'coupons', label: '优惠券与满减营销', shortLabel: '优惠券营销', perm: 'coupons' },
      { key: 'recommendations', label: '病区推荐规则配置', shortLabel: '病区推荐', perm: 'config' },
      { key: 'messages', label: '订阅消息与通知', shortLabel: '消息通知', perm: 'messages' },
      { key: 'media', label: '媒体素材库', shortLabel: '素材库', perm: 'media' },
      { key: 'announcements', label: '事务性公告管理', shortLabel: '事务性公告', perm: 'announcements' }
    ]
  },
  {
    key: 'finance',
    label: '多商户与财务',
    hidden: true,
    icon: (
      <Ico d="M2.25 18.75a60.07 60.07 0 0115.797 2.101c.727.198 1.453-.342 1.453-1.096V18.75M3.75 4.5v.75A.75.75 0 013 6h-.75m0 0v-.375c0-.621.504-1.125 1.125-1.125H20.25M2.25 6v9m18-10.5v.75c0 .414.336.75.75.75h.75m-1.5-1.5h.375c.621 0 1.125.504 1.125 1.125v9.75c0 .621-.504 1.125-1.125 1.125h-.375m1.5-1.5H21a.75.75 0 00-.75.75v.75m0 0H3.75m0 0h-.375a1.125 1.125 0 01-1.125-1.125V15m1.5 1.5v-.75A.75.75 0 003 15h-.75M15 10.5a3 3 0 11-6 0 3 3 0 016 0z" />
    ),
    items: [{ key: 'merchants', label: '多商户店铺与结算', shortLabel: '多商户结算', perm: 'merchants' }]
  },
  {
    key: 'org',
    label: '组织与权限',
    icon: (
      <Ico d="M18 18.72a9.094 9.094 0 003.741-.479 3 3 0 00-4.682-2.72m.94 3.198l.001.031c0 .225-.012.447-.037.666A11.944 11.944 0 0112 21c-2.17 0-4.207-.576-5.963-1.584A6.062 6.062 0 016 18.719m12 0a5.971 5.971 0 00-.941-3.197m0 0A5.995 5.995 0 0012 12.75a5.995 5.995 0 00-5.058 2.772m0 0a3 3 0 00-4.681 2.72 8.986 8.986 0 003.74.477m.94-3.197a5.971 5.971 0 00-.94 3.197M15 6.75a3 3 0 11-6 0 3 3 0 016 0zm6 3a2.25 2.25 0 11-4.5 0 2.25 2.25 0 014.5 0zm-13.5 0a2.25 2.25 0 11-4.5 0 2.25 2.25 0 014.5 0z" />
    ),
    items: [
      { key: 'campuses', label: '院区与科室规划', shortLabel: '院区与科室', perm: 'campusManage' },
      { key: 'whitelist', label: '白名单与角色授权', shortLabel: '白名单授权', perm: 'whitelist' },
      { key: 'grantManage', label: '权限下发配置', shortLabel: '权限下发', perm: 'grantManage' },
      { key: 'audience', label: '人群与职工专区（预留）', shortLabel: '职工专区', perm: 'audience' }
    ]
  },
  {
    key: 'system',
    label: '系统与平台',
    icon: (
      <Ico d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281z" />
    ),
    items: [
      { key: 'config', label: '租户基础配置', shortLabel: '租户配置', perm: 'config' },
      { key: 'audit', label: '操作审计日志', shortLabel: '审计日志', perm: 'audit' },
      { key: 'tenants', label: '多医院租户管理', shortLabel: '租户管理', perm: 'tenants' },
      { key: 'profile', label: '个人中心与安全', shortLabel: '个人中心' }
    ]
  }
];

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [perms, setPerms] = useState<Perms | null>(null);
  const [tenants, setTenants] = useState<TenantSummary[]>([]);
  const [config, setConfig] = useState<TenantConfig | null>(null);
  const [tab, setTab] = useState<TabKey>('dashboard');
  const [focusOrderId, setFocusOrderId] = useState('');
  const [orderNotifyEnabled, setOrderNotifyEnabled] = useState(() => localStorage.getItem('carenexus_order_popup') !== '0');
  const [orderNotifySound, setOrderNotifySound] = useState(() => localStorage.getItem('carenexus_order_sound') !== '0');
  const toggleOrderNotify = (next: boolean) => {
    setOrderNotifyEnabled(next);
    localStorage.setItem('carenexus_order_popup', next ? '1' : '0');
  };
  const toggleOrderSound = (next: boolean) => {
    setOrderNotifySound(next);
    localStorage.setItem('carenexus_order_sound', next ? '1' : '0');
  };
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menuQuery, setMenuQuery] = useState('');
  const [fontScale, setFontScale] = useState(() => {
    const saved = Number(localStorage.getItem('carenexus_font_scale'));
    return Number.isFinite(saved) && saved >= 0.85 && saved <= 1.6 ? saved : 1;
  });
  const [openGroups, setOpenGroups] = useState<Record<GroupKey, boolean>>({
    overview: true,
    catalog: true,
    batchImport: false,
    dataExport: false,
    trade: true,
    doctorService: true,
    store: false,
    finance: false,
    org: false,
    system: false
  });
  const tid = getTenantId();

  const refresh = useCallback(() => setTick(t => t + 1), []);

  useEffect(() => {
    document.documentElement.style.setProperty('--app-font-scale', String(fontScale));
    localStorage.setItem('carenexus_font_scale', String(fontScale));
  }, [fontScale]);

  // 动态同步租户视觉主题令牌（切换医院或保存主题配色后全工作台即时联动）
  useEffect(() => {
    const preset = UI_PRESETS[config?.uiPreset || 'medical_blue'] || UI_PRESETS.medical_blue;
    const primary = config?.customUi?.primary || preset.primary;
    const secondary = config?.customUi?.secondary || preset.secondary;
    const root = document.documentElement;
    root.style.setProperty('--brand-primary', primary);
    root.style.setProperty('--brand-secondary', secondary);
    root.style.setProperty('--brand-soft', preset.accentSoft);
    root.style.setProperty('--brand-border', preset.cardBorder);
    root.style.setProperty('--brand-deep', darkenHex(primary, 0.16));
    root.style.setProperty('--brand-rgb', hexToRgbTuple(primary));
  }, [config?.uiPreset, config?.customUi?.primary, config?.customUi?.secondary]);

  const loadConfig = useCallback(async () => {
    const curTid = getTenantId();
    if (!curTid || curTid === 'ALL') {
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

  const switchTenant = async (nextTid: string) => {
    setTenantId(nextTid);
    await loadConfig();
    setTick(t => t + 1);
    toast(nextTid === 'ALL' ? '已切换到全平台汇总视图' : '已切换医院租户', 'info');
  };

  // 按角色权限过滤大类目与子菜单（无子项的大类目自动隐藏）
  const visibleGroups = useMemo(() => {
    if (!perms) return [];
    const q = menuQuery.trim().toLowerCase();
    return MENU_GROUPS.filter(g => !g.hidden)
      .map(g => {
        const items = g.items.filter(
          m => (!m.perm || perms[m.perm]) && (!q || m.label.toLowerCase().includes(q) || g.label.toLowerCase().includes(q))
        );
        return { ...g, items };
      })
      .filter(g => g.items.length > 0);
  }, [perms, menuQuery]);

  const allVisibleItems = useMemo(() => visibleGroups.flatMap(g => g.items), [visibleGroups]);
  const current: TabKey = allVisibleItems.some(m => m.key === tab) ? tab : allVisibleItems[0]?.key || 'profile';

  const activeGroup = useMemo(
    () => visibleGroups.find(g => g.items.some(i => i.key === current)) || visibleGroups[0],
    [visibleGroups, current]
  );
  const activeItem = useMemo(() => activeGroup?.items.find(i => i.key === current), [activeGroup, current]);

  // 切换页面时自动展开所属大类目
  useEffect(() => {
    if (activeGroup && !openGroups[activeGroup.key]) {
      setOpenGroups(prev => ({ ...prev, [activeGroup.key]: true }));
    }
  }, [activeGroup?.key]);

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3.5 text-xs text-slate-500">
        <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-sky-500 to-sky-700 text-white flex items-center justify-center font-extrabold text-sm shadow-[0_10px_25px_-5px_rgba(11,79,158,0.45)] animate-pulse">
          CN
        </div>
        <div className="font-medium text-slate-600">正在加载商家工作台…</div>
      </div>
    );
  }

  if (!user || !perms) {
    return (
      <>
        <Login onSuccess={onLogin} />
        <ToastHost />
      </>
    );
  }

  const scopeText =
    user.role === 'platform_admin'
      ? tid === 'ALL'
        ? '全平台汇总'
        : config?.name || tid
      : user.role === 'hospital_admin'
        ? `${config?.name || '本院'} · 全院区`
        : user.scopes.length
          ? `管辖 ${user.scopes.length} 个病区`
          : '暂未分配病区';

  const selectTab = (k: TabKey) => {
    setTab(k);
    setMobileOpen(false);
  };

  const toggleGroup = (gk: GroupKey) => {
    if (collapsed) {
      const grp = visibleGroups.find(g => g.key === gk);
      if (grp?.items[0]) selectTab(grp.items[0].key);
      return;
    }
    setOpenGroups(prev => ({ ...prev, [gk]: !prev[gk] }));
  };

  const common = { user, config, tick, refresh, fontScale, setFontScale };

  const sidebarContent = (
    <div className="h-full flex flex-col bg-gradient-to-b from-[#0A1120] via-[#0F172A] to-[#0A1222] text-slate-300 select-none border-r border-slate-800/90 relative overflow-hidden">
      {/* 顶部微环境光晕，增强深色侧栏空间纵深 */}
      <div className="pointer-events-none absolute -top-20 -left-12 w-56 h-56 rounded-full bg-sky-500/10 blur-3xl" />

      {/* Brand Logo Zone */}
      <div
        className={`relative z-10 h-[60px] flex items-center border-b border-white/[0.07] ${
          collapsed ? 'justify-center px-2' : 'px-4 gap-3'
        }`}
      >
        <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-400 via-sky-600 to-blue-800 text-white flex items-center justify-center font-extrabold text-xs tracking-tight shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_4px_12px_rgba(14,165,233,0.3)] shrink-0">
          CN
        </div>
        {!collapsed && (
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-bold text-white tracking-tight truncate">CareNexus</span>
              <span className="px-1.5 py-0.2 rounded text-[9px] font-bold tracking-wider uppercase bg-sky-500/20 text-sky-300 border border-sky-400/25">
                SaaS
              </span>
            </div>
            <div className="text-[10.5px] text-slate-400/90 truncate mt-0.5">院内商城与履约运营中台</div>
          </div>
        )}
      </div>

      {/* Menu Quick Search */}
      {!collapsed && (
        <div className="relative z-10 px-3 pt-3 pb-2">
          <div className="relative group">
            <svg
              className="w-3.5 h-3.5 text-slate-500 group-focus-within:text-sky-400 transition-colors absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35m0 0A7.5 7.5 0 1010.5 18a7.5 7.5 0 006.15-3.35z" />
            </svg>
            <input
              value={menuQuery}
              onChange={e => setMenuQuery(e.target.value)}
              placeholder="搜索功能模块…"
              className="w-full pl-8 pr-7 py-1.5 text-[11px] bg-slate-900/75 border border-white/[0.08] rounded-lg text-slate-200 placeholder:text-slate-500 shadow-[inset_0_1px_2px_rgba(0,0,0,0.35)] focus:outline-none focus:border-sky-500/70 focus:bg-slate-900 transition"
            />
            {menuQuery && (
              <button
                onClick={() => setMenuQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200 text-xs"
              >
                ×
              </button>
            )}
          </div>
        </div>
      )}

      {/* Grouped Category Tree Navigation */}
      <nav className="relative z-10 flex-1 overflow-y-auto sidebar-scroll px-2.5 py-2 space-y-1.5">
        {visibleGroups.map(group => {
          const isGroupActive = group.items.some(i => i.key === current);
          const isOpen = !!menuQuery.trim() || openGroups[group.key];
          return (
            <div key={group.key} className="space-y-0.5">
              <button
                type="button"
                onClick={() => toggleGroup(group.key)}
                title={collapsed ? group.label : undefined}
                className={`w-full flex items-center ${
                  collapsed ? 'justify-center px-0 py-2.5' : 'justify-between px-2.5 py-2'
                } rounded-xl text-xs font-semibold transition-all duration-150 ${
                  isGroupActive
                    ? 'text-white bg-white/[0.07] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04]'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 transition ${
                      isGroupActive ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/30' : 'text-slate-400 group-hover:text-slate-200'
                    }`}
                  >
                    {group.icon}
                  </span>
                  {!collapsed && <span className="truncate tracking-tight">{group.label}</span>}
                </span>
                {!collapsed && (
                  <span className="flex items-center gap-1.5">
                    <span
                      className={`text-[10px] px-1.5 py-0.2 rounded-md tabular-nums ${
                        isGroupActive ? 'bg-sky-500/20 text-sky-300 font-semibold' : 'bg-white/[0.05] text-slate-500'
                      }`}
                    >
                      {group.items.length}
                    </span>
                    <svg
                      className={`w-3.5 h-3.5 text-slate-500 transition-transform duration-150 ${isOpen ? 'rotate-90 text-slate-300' : ''}`}
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2}
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                    </svg>
                  </span>
                )}
              </button>

              {!collapsed && isOpen && (
                <div className="ml-5 pl-2.5 border-l border-slate-800/95 py-0.5 space-y-0.5">
                  {group.items.map(item => {
                    const active = current === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => selectTab(item.key)}
                        className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-all duration-150 relative ${
                          active
                            ? 'bg-gradient-to-r from-sky-600 to-sky-500 text-white font-semibold shadow-[0_4px_12px_-2px_rgba(11,79,158,0.55),inset_0_1px_0_rgba(255,255,255,0.22)]'
                            : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.05]'
                        }`}
                      >
                        {active && (
                          <span className="absolute -left-[12px] top-1/2 -translate-y-1/2 w-[3px] h-4 rounded-full bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.85)]" />
                        )}
                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${active ? 'bg-white' : 'bg-slate-600'}`} />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
        {visibleGroups.length === 0 && !collapsed && <div className="text-center py-6 text-[11px] text-slate-500">未匹配到功能模块</div>}
      </nav>

      {/* Bottom User Dock Card */}
      <div className="relative z-10 border-t border-white/[0.07] p-2.5 bg-slate-950/35">
        <button
          type="button"
          onClick={() => selectTab('profile')}
          className={`w-full flex items-center ${
            collapsed ? 'justify-center py-1.5' : 'gap-2.5 px-2.5 py-2'
          } rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] transition text-left`}
          title="个人中心与安全"
        >
          <div className="relative shrink-0">
            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-sky-500 to-blue-700 text-white flex items-center justify-center text-xs font-bold shadow-sm">
              {(user.name || '管').slice(0, 1)}
            </div>
            <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-[#0B1222]" />
          </div>
          {!collapsed && (
            <>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-white truncate">{user.name}</div>
                <div className="text-[10px] text-sky-300/80 truncate mt-0.5">{ROLE_NAME[user.role]}</div>
              </div>
              <svg className="w-3.5 h-3.5 text-slate-500 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
              </svg>
            </>
          )}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex">
      {/* Desktop Left Sidebar */}
      <aside
        className={`hidden md:block shrink-0 sticky top-0 h-screen transition-all duration-200 z-30 shadow-[4px_0_24px_-6px_rgba(15,23,42,0.18)] ${
          collapsed ? 'w-[70px]' : 'w-[248px]'
        }`}
      >
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div className="w-64 h-full shadow-2xl">{sidebarContent}</div>
          <div className="flex-1 bg-slate-950/55 backdrop-blur-[2px]" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Right Main Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Tier 1: Frosted Glass Top Utility Bar */}
        <header className="h-[60px] bg-white/88 backdrop-blur-md border-b border-slate-200/85 shadow-[0_1px_3px_rgba(15,23,42,0.03)] sticky top-0 z-20 px-4 lg:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {/* Mobile menu button */}
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="md:hidden p-1.5 rounded-lg border border-slate-200/80 bg-white text-slate-600 hover:bg-slate-50 shadow-xs"
              aria-label="打开菜单"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" />
              </svg>
            </button>
            {/* Desktop collapse button */}
            <button
              type="button"
              onClick={() => setCollapsed(c => !c)}
              className="hidden md:flex p-1.5 rounded-lg border border-slate-200/80 bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition"
              title={collapsed ? '展开侧边栏' : '收起侧边栏'}
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d={collapsed ? 'M13.5 4.5L21 12m0 0l-7.5 7.5M21 12H3' : 'M3.75 6.75h16.5M3.75 12h12m-12 5.25h16.5'}
                />
              </svg>
            </button>

            {/* Layered Breadcrumb */}
            <div className="flex items-center gap-2 text-xs min-w-0 ml-0.5">
              {activeGroup && (
                <>
                  <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100/90 border border-slate-200/70 text-[11px] font-medium text-slate-600 whitespace-nowrap shrink-0">
                    <span className="text-sky-600 scale-90">{activeGroup.icon}</span>
                    <span>{activeGroup.label}</span>
                  </span>
                  <span className="text-slate-300 hidden sm:inline shrink-0">/</span>
                </>
              )}
              <span className="font-bold text-sm text-slate-900 tracking-tight truncate">{activeItem?.label || '工作台'}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Scope & Delivery info pill */}
            <div className="hidden xl:flex items-center gap-2 px-3 py-1.5 rounded-full cn-inset text-[11px] text-slate-600">
              <span className="w-2 h-2 rounded-full bg-emerald-500 ring-2 ring-emerald-500/20" />
              <span className="font-semibold text-slate-700">{scopeText}</span>
              {config && (
                <>
                  <span className="text-slate-300">|</span>
                  <span className="tabular-nums">
                    院内配送 {money(config.baseFee)}（满 {money(config.freeThreshold)} 免）
                  </span>
                </>
              )}
            </div>

            {/* Platform Tenant Switcher */}
            {user.role === 'platform_admin' && (
              <div className="relative flex items-center">
                <select
                  value={tid}
                  onChange={e => switchTenant(e.target.value)}
                  className="bg-sky-50 border border-sky-200 hover:border-sky-300 rounded-lg px-3 py-1.5 text-xs font-semibold text-sky-700 shadow-[0_1px_2px_rgba(11,79,158,0.08)] focus:outline-none cursor-pointer transition"
                >
                  <option value="ALL">全平台医院汇总</option>
                  {tenants.map(t => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* 适老化字号快捷切换胶囊 */}
            <div className="hidden lg:inline-flex items-center p-0.5 rounded-lg border border-slate-200/85 bg-slate-100/80 text-[11px]">
              {[
                { label: '标准', val: 1 },
                { label: '舒适', val: 1.1 },
                { label: '大字', val: 1.2 }
              ].map(opt => {
                const on = Math.abs(fontScale - opt.val) < 0.04;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => setFontScale(opt.val)}
                    title={`界面字号：${opt.label}`}
                    className={`px-2 py-1 rounded-md transition ${
                      on ? 'bg-white text-sky-700 font-semibold shadow-xs' : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {/* 订单履约实时通知铃铛与全局实时弹窗 */}
            <OrderFulfillmentNotifier
              enabled={!!perms.orders}
              tid={tid}
              notifyEnabled={orderNotifyEnabled}
              onToggleNotify={toggleOrderNotify}
              soundEnabled={orderNotifySound}
              onToggleSound={toggleOrderSound}
              onOpenOrder={orderId => {
                setFocusOrderId(orderId);
                selectTab('orders');
                refresh();
              }}
              onNewEvent={() => {
                if (current === 'orders' || current === 'dashboard') refresh();
              }}
            />

            {/* Quick Refresh */}
            <button
              type="button"
              onClick={refresh}
              title="刷新当前数据"
              className="p-1.5 rounded-lg border border-slate-200/90 bg-white text-slate-600 shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:bg-slate-50 hover:text-sky-700 active:scale-95 transition"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99"
                />
              </svg>
            </button>

            {/* Logout */}
            <button
              type="button"
              onClick={logout}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200/90 bg-white text-slate-600 shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50/70 transition"
            >
              退出
            </button>
          </div>
        </header>

        {/* Tier 2: Recessed Sub-category Segmented Pill Bar (同类目功能分段切换槽) */}
        {activeGroup && activeGroup.items.length > 1 && (
          <div className="bg-slate-100/80 backdrop-blur-sm border-b border-slate-200/80 px-4 lg:px-6 py-2 flex items-center gap-1.5 overflow-x-auto shadow-[inset_0_1px_2px_rgba(15,23,42,0.025)]">
            <span className="text-[11px] font-semibold text-slate-400 mr-1 shrink-0 hidden sm:inline">同组切换</span>
            {activeGroup.items.map(item => {
              const active = current === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => selectTab(item.key)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg whitespace-nowrap transition-all duration-150 ${
                    active
                      ? 'bg-white text-sky-700 font-semibold border border-slate-200/90 shadow-[0_1px_3px_rgba(15,23,42,0.07)]'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/60 border border-transparent font-medium'
                  }`}
                >
                  {active && <span className="w-1.5 h-1.5 rounded-full bg-sky-600" />}
                  <span>{item.shortLabel || item.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Tier 3: Main Workspace Canvas */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto overflow-x-auto">
          {current === 'dashboard' && <Dashboard {...common} tid={tid} onSwitchTenant={switchTenant} onNavigate={selectTab} />}
          {current === 'deptPerf' && <DeptPerformance {...common} />}
          {current === 'products' && <Products {...common} />}
          {current === 'categories' && <Categories {...common} />}
          {current === 'audit' && <AuditLog {...common} />}
          {current === 'merchants' && <Merchants {...common} />}
          {current === 'supply' && <Supply {...common} />}
          {current === 'messages' && <Messages {...common} />}
          {current === 'storefront' && <Storefront {...common} />}
          {current === 'coupons' && <Coupons {...common} />}
          {current === 'serviceOrders' && <ServiceOrders {...common} />}
          {current === 'recommendations' && <Recommendations {...common} />}
          {current === 'audience' && <Audience />}
          {current === 'orders' && (
            <Orders
              {...common}
              focusOrderId={focusOrderId}
              onClearFocusOrder={() => setFocusOrderId('')}
              notifyEnabled={orderNotifyEnabled}
              onToggleNotify={toggleOrderNotify}
              soundEnabled={orderNotifySound}
              onToggleSound={toggleOrderSound}
            />
          )}
          {current === 'returns' && <Returns {...common} />}
          {current === 'whitelist' && <Staff {...common} tenants={tenants} />}
          {current === 'campuses' && <Campuses {...common} />}
          {current === 'grantManage' && <PermissionGrants {...common} />}
          {current === 'config' && <Config {...common} />}
          {current === 'tenants' && <Tenants {...common} tenants={tenants} onChanged={bootstrap} />}
          {current === 'profile' && <Profile {...common} />}
          {current === 'compliance' && <Compliance {...common} />}
          {current === 'importExport' && <ImportExport {...common} mode="both" />}
          {current === 'batchImport' && <ImportExport {...common} mode="import" />}
          {current === 'dataExport' && <ImportExport {...common} mode="export" />}
          {current === 'pricing' && <Pricing {...common} />}
          {current === 'media' && <MediaAssets {...common} />}
          {current === 'announcements' && <Announcements {...common} />}
          {current === 'riderManage' && <RiderManage {...common} />}
          {current === 'doctorService' && <DoctorService {...common} tenants={tenants} />}
        </main>
      </div>

      <ToastHost />
    </div>
  );
}

function money(n: number) {
  return `¥${Number(n || 0).toFixed(2)}`;
}
