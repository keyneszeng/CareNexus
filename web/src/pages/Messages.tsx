import { useEffect, useState } from 'react';
import { api } from '../api';
import { MessageLog, MessageTemplate } from '../types';
import { BTN, CARD, Empty, INPUT, LABEL, Modal, Tag, toast } from '../ui';

const SCENE_LABEL: Record<string, string> = {
  order_created: '下单成功',
  order_accepted: '接单通知',
  order_delivered: '送达通知',
  refund_success: '退款到账'
};

interface TplForm {
  id: string;
  scene: string;
  title: string;
  templateId: string;
  contentTemplate: string;
  enabled: boolean;
}

const emptyForm: TplForm = {
  id: '',
  scene: '',
  title: '',
  templateId: '',
  contentTemplate: '',
  enabled: false
};

/** 订阅消息推送：支持内置与自定义消息模板的新增、编辑、启停与删除 */
export default function Messages({ tick, refresh }: { user: { role: string }; config: unknown; tick: number; refresh: () => void }) {
  const [tpls, setTpls] = useState<MessageTemplate[]>([]);
  const [logs, setLogs] = useState<MessageLog[]>([]);
  const [form, setForm] = useState<TplForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [delTarget, setDelTarget] = useState<MessageTemplate | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [subs, setSubs] = useState<{ id: string; openid: string; scene: string; unsubscribed: boolean; weeklyLimit: number; updatedAt: string }[]>([]);
  const [subOpenid, setSubOpenid] = useState('');
  const [subLimit, setSubLimit] = useState('2');

  const load = () => {
    api<MessageTemplate[]>('/message/templates').then(j => j.code === 0 && setTpls(j.data));
    api<MessageLog[]>('/message/logs').then(j => j.code === 0 && setLogs(j.data));
    api<typeof subs>('/message/subscriptions').then(j => j.code === 0 && setSubs(j.data));
  };
  useEffect(load, [tick]);

  const retryLog = async (id: number) => {
    const j = await api(`/message/logs/${id}/retry`, { method: 'POST' });
    if (j.code !== 0) return toast(j.message, 'error');
    toast('已触发消息重发', 'success');
    load();
  };

  const toggleSub = async (openid: string, scene: string, unsubscribed: boolean, weeklyLimit = 2) => {
    const j = await api('/message/subscriptions/toggle', {
      method: 'POST',
      body: { openid, scene, unsubscribed, weeklyLimit }
    });
    if (j.code !== 0) return toast(j.message, 'error');
    toast(unsubscribed ? '已设置退订拦截' : '已恢复订阅发送', 'success');
    setSubOpenid('');
    load();
  };

  const titleOf = (scene: string, customTitle?: string) => customTitle || SCENE_LABEL[scene] || scene;

  const quickToggle = async (t: MessageTemplate, enabled: boolean) => {
    const j = await api(`/message/templates/${t.id}`, {
      method: 'PATCH',
      body: { enabled }
    });
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(enabled ? '已启用该消息场景推送' : '已切换为演练模式', 'success');
    refresh();
    load();
  };

  const openCreate = () => setForm({ ...emptyForm });
  const openEdit = (t: MessageTemplate) =>
    setForm({
      id: t.id,
      scene: t.scene,
      title: t.title || SCENE_LABEL[t.scene] || '',
      templateId: t.templateId || '',
      contentTemplate: t.contentTemplate || '',
      enabled: !!t.enabled
    });

  const submitForm = async () => {
    if (!form) return;
    if (!form.id && !/^[a-zA-Z0-9_-]{2,40}$/.test(form.scene.trim())) {
      toast('场景编码需为 2-40 位字母、数字、下划线或连字符', 'error');
      return;
    }
    if (!form.title.trim()) {
      toast('请填写场景名称', 'error');
      return;
    }
    setSaving(true);
    const j = form.id
      ? await api(`/message/templates/${form.id}`, {
          method: 'PATCH',
          body: {
            title: form.title.trim(),
            templateId: form.templateId.trim(),
            contentTemplate: form.contentTemplate.trim(),
            enabled: form.enabled
          }
        })
      : await api('/message/templates', {
          method: 'POST',
          body: {
            scene: form.scene.trim(),
            title: form.title.trim(),
            templateId: form.templateId.trim(),
            contentTemplate: form.contentTemplate.trim(),
            enabled: form.enabled
          }
        });
    setSaving(false);
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(form.id ? '消息模板已更新' : '自定义消息模板已新增', 'success');
    setForm(null);
    refresh();
    load();
  };

  const confirmDelete = async () => {
    if (!delTarget) return;
    setDeleting(true);
    const j = await api(`/message/templates/${delTarget.id}`, { method: 'DELETE' });
    setDeleting(false);
    if (j.code !== 0) {
      toast(j.message, 'error');
      return;
    }
    toast(`已删除消息模板「${titleOf(delTarget.scene, delTarget.title)}」`, 'success');
    setDelTarget(null);
    refresh();
    load();
  };

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">订阅消息与通知中心</h2>
          <p className="text-xs text-slate-500 mt-0.5">支持内置与自定义消息场景模板；未配置微信模板 ID 时以演练模式记录推送日志</p>
        </div>
        <button onClick={openCreate} className={BTN.primary}>
          + 新增自定义模板
        </button>
      </div>

      <div className={CARD}>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-bold text-slate-800">消息场景配置（{tpls.length} 项）</h3>
          <span className="text-[11px] text-slate-400">支持自定义标题、微信模板 ID 与文案变量</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {tpls.map(t => (
            <div key={t.id} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-bold text-slate-900">{titleOf(t.scene, t.title)}</span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-200/70 text-slate-600">{t.scene}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Tag cls={t.enabled ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'}>
                    {t.enabled ? '已启用' : '演练模式'}
                  </Tag>
                </div>
              </div>

              <div className="text-[11px] text-slate-600 space-y-1">
                <div className="truncate">
                  <span className="text-slate-400">微信模板 ID：</span>
                  <span className="font-mono text-slate-700">{t.templateId || '未配置（演练模式）'}</span>
                </div>
                {t.contentTemplate && (
                  <div className="truncate">
                    <span className="text-slate-400">自定义文案：</span>
                    <span className="text-slate-700">{t.contentTemplate}</span>
                  </div>
                )}
              </div>

              <div className="pt-2 border-t border-slate-200/70 flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!!t.enabled}
                    onChange={e => quickToggle(t, e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300"
                  />
                  启用推送
                </label>
                <div className="flex items-center gap-3">
                  <button type="button" onClick={() => openEdit(t)} className="text-[11px] font-medium text-sky-700 hover:underline">
                    编辑
                  </button>
                  <button type="button" onClick={() => setDelTarget(t)} className="text-[11px] font-medium text-rose-600 hover:underline">
                    删除
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
        {tpls.length === 0 && <Empty text="暂无消息模板，点击右上角「+ 新增自定义模板」添加" />}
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
                <td className="px-3 py-2 border-b border-slate-100 whitespace-nowrap">
                  <span>{l.createdAt}</span>
                  <button onClick={() => retryLog(l.id)} className="ml-2 text-[11px] text-sky-600 hover:underline">重试</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {logs.length === 0 && <Empty text="暂无推送记录；订单流转后将自动记录" />}
      </div>


      <div className={CARD + ' space-y-3'}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">退订状态与周频次管控（PRD FR-MSG-003 / FR-PAT-003）</h3>
            <p className="text-xs text-slate-500 mt-0.5">退订用户立即拦截不再推送，随访等场景默认每周 ≤ 2 条，可随时恢复订阅。</p>
          </div>
          <div className="flex items-center gap-2">
            <input value={subOpenid} onChange={e => setSubOpenid(e.target.value)} placeholder="用户 openid / 手机号" className={INPUT + ' !w-44'} />
            <input type="number" value={subLimit} onChange={e => setSubLimit(e.target.value)} className={INPUT + ' !w-20'} title="每周上限条数" />
            <button onClick={() => subOpenid.trim() && toggleSub(subOpenid.trim(), 'all', true, parseInt(subLimit, 10) || 2)} className={BTN.ghost}>
              设为退订
            </button>
          </div>
        </div>
        {subs.length === 0 ? (
          <Empty text="暂无用户退订或频次管控记录" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-left text-slate-500">
                  <th className="py-2 pr-3">用户标识</th>
                  <th className="py-2 pr-3">场景</th>
                  <th className="py-2 pr-3">周频次上限</th>
                  <th className="py-2 pr-3">状态</th>
                  <th className="py-2 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {subs.map(item => (
                  <tr key={item.id}>
                    <td className="py-2 pr-3 font-mono">{item.openid}</td>
                    <td className="py-2 pr-3">{item.scene}</td>
                    <td className="py-2 pr-3">{item.weeklyLimit} 条/周</td>
                    <td className="py-2 pr-3">
                      <Tag cls={item.unsubscribed ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}>
                        {item.unsubscribed ? '已退订' : '正常订阅'}
                      </Tag>
                    </td>
                    <td className="py-2 text-right">
                      <button onClick={() => toggleSub(item.openid, item.scene, !item.unsubscribed, item.weeklyLimit)} className={BTN.ghost}>
                        {item.unsubscribed ? '恢复订阅' : '退订'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {form && (
        <Modal
          title={form.id ? `编辑消息模板 · ${form.scene}` : '新增自定义消息模板'}
          onClose={() => setForm(null)}
          footer={
            <>
              <button onClick={() => setForm(null)} className={BTN.ghost} disabled={saving}>
                取消
              </button>
              <button onClick={submitForm} className={BTN.primary} disabled={saving}>
                {saving ? '保存中…' : '保存模板'}
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <div>
              <label className={LABEL}>场景编码（英文标识，租户内唯一）</label>
              <input
                value={form.scene}
                disabled={!!form.id}
                onChange={e => setForm({ ...form, scene: e.target.value })}
                placeholder="如：discharge_care / order_prepared"
                className={`${INPUT} font-mono ${form.id ? 'bg-slate-100 text-slate-500' : ''}`}
              />
            </div>
            <div>
              <label className={LABEL}>场景名称（展示标题）</label>
              <input
                value={form.title}
                onChange={e => setForm({ ...form, title: e.target.value })}
                placeholder="如：出院关怀提醒"
                className={INPUT}
              />
            </div>
            <div>
              <label className={LABEL}>微信订阅消息模板 ID（选填）</label>
              <input
                value={form.templateId}
                onChange={e => setForm({ ...form, templateId: e.target.value })}
                placeholder="留空则以演练模式记录日志"
                className={`${INPUT} font-mono`}
              />
            </div>
            <div>
              <label className={LABEL}>自定义文案模板（选填）</label>
              <textarea
                rows={3}
                value={form.contentTemplate}
                onChange={e => setForm({ ...form, contentTemplate: e.target.value })}
                placeholder="支持变量：{orderId} 订单号、{bedNo} 床号、{riderName} 配送员、{amount} 金额"
                className={INPUT}
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={form.enabled}
                onChange={e => setForm({ ...form, enabled: e.target.checked })}
                className="w-4 h-4 rounded border-slate-300"
              />
              立即启用该场景推送
            </label>
          </div>
        </Modal>
      )}

      {delTarget && (
        <Modal
          title="确认删除消息模板"
          onClose={() => setDelTarget(null)}
          footer={
            <>
              <button onClick={() => setDelTarget(null)} className={BTN.ghost} disabled={deleting}>
                取消
              </button>
              <button onClick={confirmDelete} className={BTN.danger} disabled={deleting}>
                {deleting ? '删除中…' : '确认删除'}
              </button>
            </>
          }
        >
          <div className="space-y-2">
            <div>
              确认删除消息场景模板 <span className="font-bold text-slate-900">{titleOf(delTarget.scene, delTarget.title)}</span>
              <span className="ml-1.5 font-mono text-[11px] text-slate-500">({delTarget.scene})</span>？
            </div>
            <div className="text-[11px] text-slate-500">删除后历史推送日志仍会保留，该场景后续将不再使用此自定义模板。</div>
          </div>
        </Modal>
      )}
    </div>
  );
}
