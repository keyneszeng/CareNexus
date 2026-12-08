import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { AnnouncementItem, TenantConfig } from '../types';
import { BTN, CARD, Empty, INPUT, LABEL, Modal, Tag, toast } from '../ui';

const LEVEL_MAP: Record<string, { label: string; cls: string }> = {
  normal: { label: '常规通知', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  important: { label: '重要公告', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  urgent: { label: '紧急停诊/调整', cls: 'bg-rose-50 text-rose-700 border-rose-200' }
};

export default function Announcements({ config, tick }: { config: TenantConfig | null; tick: number }) {
  const [list, setList] = useState<AnnouncementItem[]>([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    campusId: '',
    title: '',
    content: '',
    level: 'normal',
    displayMode: 'bar',
    startAt: '',
    endAt: ''
  });

  const load = async () => {
    const j = await api<AnnouncementItem[]>('/announcements');
    if (j.code === 0) setList(j.data);
  };

  useEffect(() => {
    load();
  }, [tick]);

  const save = async () => {
    if (!form.title.trim() || !form.content.trim()) return toast('请填写公告标题与内容', 'warning');
    const j = await api('/announcements', { method: 'POST', body: form });
    if (j.code !== 0) return toast(j.message, 'error');
    toast('事务性公告已发布', 'success');
    setOpen(false);
    setForm({ campusId: '', title: '', content: '', level: 'normal', displayMode: 'bar', startAt: '', endAt: '' });
    load();
  };

  const toggle = async (a: AnnouncementItem) => {
    const next = a.status === 'active' ? 'inactive' : 'active';
    const j = await api(`/announcements/${a.id}`, { method: 'PATCH', body: { status: next } });
    if (j.code !== 0) return toast(j.message, 'error');
    toast(next === 'active' ? '公告已启用' : '公告已下线', 'info');
    load();
  };

  const remove = async (id: string) => {
    const j = await api(`/announcements/${id}`, { method: 'DELETE' });
    if (j.code !== 0) return toast(j.message, 'error');
    toast('公告已删除', 'info');
    load();
  };

  return (
    <div className="space-y-4">
      <div className={CARD + ' flex flex-wrap items-center justify-between gap-3'}>
        <div>
          <h3 className="text-sm font-bold text-slate-900">事务性公告管理（PRD 4.18）</h3>
          <p className="text-xs text-slate-500 mt-0.5">支持医院停诊、配送时间调整、极端天气通知按院区定时投放至小程序顶部公告条或强提醒弹窗。</p>
        </div>
        <button onClick={() => setOpen(true)} className={BTN.primary}>+ 发布新公告</button>
      </div>

      <div className={CARD}>
        {!list.length ? (
          <Empty text="暂无事务性公告，点击右上角发布" />
        ) : (
          <div className="space-y-3">
            {list.map(a => {
              const lv = LEVEL_MAP[a.level] || LEVEL_MAP.normal;
              return (
                <div key={a.id} className="p-3.5 rounded-xl border border-slate-200/80 flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 flex-1 min-w-[240px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <Tag cls={lv.cls}>{lv.label}</Tag>
                      <Tag cls="bg-slate-50 text-slate-600 border-slate-200">{a.displayMode === 'popup' ? '强提醒弹窗' : '顶部公告条'}</Tag>
                      <Tag cls="bg-slate-50 text-slate-600 border-slate-200">{a.campusName || '全院区通用'}</Tag>
                      <span className="text-sm font-bold text-slate-900">{a.title}</span>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">{a.content}</p>
                    <div className="text-[11px] text-slate-400">
                      投放时段：{a.startAt || '立即生效'} ~ {a.endAt || '长期有效'} · 发布人：{a.createdBy} · {a.createdAt}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Tag cls={a.status === 'active' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-500 border-slate-200'}>
                      {a.status === 'active' ? '生效中' : '已停用'}
                    </Tag>
                    <button onClick={() => toggle(a)} className={BTN.ghost}>{a.status === 'active' ? '下线' : '启用'}</button>
                    <button onClick={() => remove(a.id)} className={BTN.danger}>删除</button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {open && (
        <Modal
          title="发布事务性公告"
          onClose={() => setOpen(false)}
          footer={
            <>
              <button onClick={() => setOpen(false)} className={BTN.ghost}>取消</button>
              <button onClick={save} className={BTN.primary}>立即发布</button>
            </>
          }
        >
          <div className="space-y-3">
            <div>
              <label className={LABEL}>公告标题</label>
              <input value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} placeholder="如：端午假期东院配送时段调整通知" className={INPUT} />
            </div>
            <div>
              <label className={LABEL}>公告正文</label>
              <textarea rows={3} value={form.content} onChange={e => setForm(f => ({ ...f, content: e.target.value }))} placeholder="请输入具体通知内容…" className={INPUT} />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className={LABEL}>投放院区</label>
                <select value={form.campusId} onChange={e => setForm(f => ({ ...f, campusId: e.target.value }))} className={INPUT}>
                  <option value="">全院区</option>
                  {(config?.campuses || []).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label className={LABEL}>重要级别</label>
                <select value={form.level} onChange={e => setForm(f => ({ ...f, level: e.target.value }))} className={INPUT}>
                  <option value="normal">常规通知</option>
                  <option value="important">重要公告</option>
                  <option value="urgent">紧急停诊/调整</option>
                </select>
              </div>
              <div>
                <label className={LABEL}>展示形式</label>
                <select value={form.displayMode} onChange={e => setForm(f => ({ ...f, displayMode: e.target.value }))} className={INPUT}>
                  <option value="bar">顶部滚动条</option>
                  <option value="popup">首页强弹窗</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className={LABEL}>开始时间（可选）</label>
                <input value={form.startAt} onChange={e => setForm(f => ({ ...f, startAt: e.target.value }))} placeholder="2026-12-08 08:00:00" className={INPUT} />
              </div>
              <div>
                <label className={LABEL}>结束时间（可选）</label>
                <input value={form.endAt} onChange={e => setForm(f => ({ ...f, endAt: e.target.value }))} placeholder="2026-12-15 23:59:59" className={INPUT} />
              </div>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
