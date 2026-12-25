export interface Preset {
  id: string;
  name: string;
  primary: string;
  secondary: string;
  headerBg: string;
  cardBg: string;
  cardBorder: string;
  pageBg: string;
  accentSoft: string;
  accentText: string;
}

// 换肤只替换主色 + 10% 浅底 + 20% 描边；语义色与中性色永不变；去掉渐变与重阴影
export const UI_PRESETS: Record<string, Preset> = {
  medical_blue: {
    id: 'medical_blue',
    name: '临床清澈蓝 · 标准医疗风',
    primary: '#0B4F9E',
    secondary: '#1768BD',
    headerBg: '#0B4F9E',
    cardBg: '#FFFFFF',
    cardBorder: '#E2E8F0',
    pageBg: '#F6F8FB',
    accentSoft: '#E6F1FB',
    accentText: '#1768BD'
  },
  emerald_care: {
    id: 'emerald_care',
    name: '康养翠绿 · 温润护理风',
    primary: '#0F6E56',
    secondary: '#12805C',
    headerBg: '#0F6E56',
    cardBg: '#FFFFFF',
    cardBorder: '#CFE5DC',
    pageBg: '#F5F9F7',
    accentSoft: '#E4F2EC',
    accentText: '#0F6E56'
  },
  warm_amber: {
    id: 'warm_amber',
    name: '妇幼暖橙 · 人文关怀风',
    primary: '#B45309',
    secondary: '#92400E',
    headerBg: '#B45309',
    cardBg: '#FFFDFA',
    cardBorder: '#F0DCC2',
    pageBg: '#FBF8F4',
    accentSoft: '#FBF0E2',
    accentText: '#92400E'
  },
  chaoyuan_cloud: {
    id: 'chaoyuan_cloud',
    name: '中式赭石 · 雅韵风',
    primary: '#7C2D12',
    secondary: '#5C2410',
    headerBg: '#7C2D12',
    cardBg: '#FFFDF9',
    cardBorder: '#E4D5C4',
    pageBg: '#F8F5F1',
    accentSoft: '#F4EBE3',
    accentText: '#7C2D12'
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
  doctor: '医生',
  user: '患者/家属'
};

export const RETURN_STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: '待审核', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  refund_processing: { label: '同意退货 · 原路退款处理中', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  refund_succeeded: { label: '已原路退回至原支付账户', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  refund_failed: { label: '原路退款异常 · 待重试', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
  rejected: { label: '已驳回申请', cls: 'bg-slate-100 text-slate-600 border-slate-200' }
};
