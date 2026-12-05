export interface Preset {
  id: string; name: string; primary: string; secondary: string; headerBg: string;
  cardBg: string; cardBorder: string; pageBg: string; accentSoft: string; accentText: string;
}

export const UI_PRESETS: Record<string, Preset> = {
  medical_blue: {
    id: 'medical_blue', name: '临床清澈蓝 · 标准医疗风', primary: '#0284c7', secondary: '#0369a1',
    headerBg: 'linear-gradient(135deg, #0284c7 0%, #0369a1 100%)', cardBg: '#ffffff', cardBorder: '#e2e8f0',
    pageBg: '#f8fafc', accentSoft: '#e0f2fe', accentText: '#0369a1'
  },
  emerald_care: {
    id: 'emerald_care', name: '康养翠绿 · 温润护理风', primary: '#059669', secondary: '#047857',
    headerBg: 'linear-gradient(135deg, #059669 0%, #047857 100%)', cardBg: '#ffffff', cardBorder: '#d1fae5',
    pageBg: '#f6fbf9', accentSoft: '#d1fae5', accentText: '#065f46'
  },
  warm_amber: {
    id: 'warm_amber', name: '妇幼暖橙 · 人文关怀风', primary: '#d97706', secondary: '#b45309',
    headerBg: 'linear-gradient(135deg, #d97706 0%, #b45309 100%)', cardBg: '#fffdfa', cardBorder: '#fde68a',
    pageBg: '#fcfaf5', accentSoft: '#fef3c7', accentText: '#92400e'
  },
  chaoyuan_cloud: {
    id: 'chaoyuan_cloud', name: '朝元云海 · 中式雅韵风', primary: '#1f4e78', secondary: '#1b6f6a',
    headerBg: 'linear-gradient(135deg, #1f4e78 0%, #245f82 55%, #1b6f6a 100%)', cardBg: '#fffdf9', cardBorder: '#d8c292',
    pageBg: '#f6f3eb', accentSoft: '#eef4f8', accentText: '#1f4e78'
  }
};

export const ORDER_STEPS = [
  { key: 'pending_payment', label: '待支付', badge: 'bg-amber-50 text-amber-700 border-amber-200' },
  { key: 'pending_print', label: '1. 待打印配货单', badge: 'bg-amber-50 text-amber-700 border-amber-200' },
  { key: 'printed', label: '2. 已打印·待配货', badge: 'bg-sky-50 text-sky-700 border-sky-200' },
  { key: 'prepared', label: '3. 配货完成·待指派', badge: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  { key: 'assigned', label: '4. 已指派·待取货', badge: 'bg-purple-50 text-purple-700 border-purple-200' },
  { key: 'delivering', label: '5. 配送员取货配送中', badge: 'bg-blue-50 text-blue-700 border-blue-200' },
  { key: 'delivered', label: '6. 已送达·待确认完成', badge: 'bg-teal-50 text-teal-700 border-teal-200' },
  { key: 'completed', label: '已完成', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  { key: 'cancelled', label: '已取消', badge: 'bg-slate-100 text-slate-600 border-slate-200' }
];

export const stepMeta = (key: string) => ORDER_STEPS.find(s => s.key === key) || ORDER_STEPS[0];

export const ROLE_NAME: Record<string, string> = {
  platform_admin: '系统总管理员',
  hospital_admin: '医院管理员',
  ops_admin: '运营管理员',
  rider: '配送员',
  user: '患者/家属'
};

export const RETURN_STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: '待审核', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  refund_processing: { label: '同意退货 · 原路退款处理中', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  refund_succeeded: { label: '已原路退回至原支付账户', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  refund_failed: { label: '原路退款异常 · 待重试', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
  rejected: { label: '已驳回申请', cls: 'bg-slate-100 text-slate-600 border-slate-200' }
};
