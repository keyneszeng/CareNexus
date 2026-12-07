import { useEffect, useState } from 'react';
import { api } from '../api';
import { MessageLog, MessageTemplate } from '../types';
import { CARD, Empty, INPUT, LABEL, Tag, toast } from '../ui';

const SCENE_LABEL: Record<string, string> = {
  order_created: '下单成功',
  order_accepted: '接单通知',
  order_delivered: '送达通知',
  refund_success: '退款到账'
};

/** 订阅消息推送：下单 / 接单 / 送达 / 退款四类通知（P0-4） */
export default function Messages({ tick, refresh }: { user: { role: string }; config: unknown; tick: number; refresh: () => void }) {
  const [tpls, setTpls] = useState<MessageTemplate[]>([]);
  const [logs, setLogs] = useState<MessageLog[]>([]);
  const load = () => {
    api<MessageTemplate[]>('/message/templates').then(j => j.code === 0 && setTpls(j.data));
    api<MessageLog[]>('/message/logs').then(j => j.code === 0 && setLogs(j.data));
  };
  useEffect(load, [tick]);

  const save = async (t: MessageTemplate, patch: Partial<MessageTemplate>) => {
    const j = await api(`/message/templates/${t.id}`, {
      method: 'PATCH',
      body: { templateId: t.templateId, enabled: t.enabled, ...patch }
    });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast('消息模板已保存', 'success');
    refresh();
    load();
  };

  return (
    <div className="space-y-5 animate-fade-in">
      <div>
        <h2 className="text-base font-bold text-slate-900">订阅消息与通知中心</h2>
        <p className="text-xs text-slate-500 mt-0.5">下单、接单、送达、退款四类消息；未配置微信模板 ID 时以演练模式记录推送日志</p>
      </div>

      <div className={CARD}>
        <h3 className="text-sm font-bold text-slate-800 mb-3">消息场景配置</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {tpls.map(t => (
            <div key={t.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">{SCENE_LABEL[t.scene] || t.scene}</span>
                <Tag cls={t.enabled ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'}>
                  {t.enabled ? '已启用' : '演练模式'}
                </Tag>
              </div>
              <div>
                <label className={LABEL}>微信订阅消息模板 ID</label>
                <input
                  defaultValue={t.templateId}
                  key={t.id + t.templateId}
                  onBlur={e => e.target.value !== t.templateId && save(t, { templateId: e.target.value })}
                  placeholder="留空则使用演练模式"
                  className={`${INPUT} font-mono`}
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input type="checkbox" checked={!!t.enabled} onChange={e => save(t, { enabled: e.target.checked })} className="w-4 h-4" />
                启用该场景推送
              </label>
            </div>
          ))}
        </div>
        {tpls.length === 0 && <Empty text="暂无消息模板" />}
      </div>

      <div className={CARD + ' overflow-x-auto'}>
        <h3 className="text-sm font-bold text-slate-800 mb-3">推送记录</h3>
        <table className="w-full text-xs min-w-[820px]">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              {['场景', '关联订单', '标题', '内容', '状态', '时间'].map(h => (
                <th key={h} className="text-left px-3 py-2 border-b border-slate-200">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {logs.map(l => (
              <tr key={l.id} className="hover:bg-slate-50">
                <td className="px-3 py-2 border-b border-slate-100">{SCENE_LABEL[l.scene] || l.scene}</td>
                <td className="px-3 py-2 border-b border-slate-100 font-mono">{l.orderId}</td>
                <td className="px-3 py-2 border-b border-slate-100 font-semibold">{l.title}</td>
                <td className="px-3 py-2 border-b border-slate-100">{l.content}</td>
                <td className="px-3 py-2 border-b border-slate-100">
                  <Tag
                    cls={
                      l.status === 'enabled'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-amber-50 text-amber-700 border-amber-200'
                    }
                  >
                    {l.status === 'enabled' ? '已推送' : '演练记录'}
                  </Tag>
                </td>
                <td className="px-3 py-2 border-b border-slate-100">{l.createdAt}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {logs.length === 0 && <Empty text="暂无推送记录；订单流转后将自动记录" />}
      </div>
    </div>
  );
}
