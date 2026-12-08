import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { MediaAsset } from '../types';
import { BTN, CARD, Empty, INPUT, Tag, toast } from '../ui';

const CATS = [
  { k: 'all', label: '全部素材' },
  { k: 'goods', label: '商品主图' },
  { k: 'banner', label: '轮播横幅' },
  { k: 'icon', label: '分类图标' },
  { k: 'notice', label: '公告配图' }
];

export default function MediaAssets({ tick }: { tick: number }) {
  const [list, setList] = useState<MediaAsset[]>([]);
  const [cat, setCat] = useState('all');
  const [uploadCat, setUploadCat] = useState('goods');
  const [keyword, setKeyword] = useState('');
  const [uploading, setUploading] = useState(false);

  const load = async () => {
    const q = new URLSearchParams();
    if (cat !== 'all') q.set('category', cat);
    if (keyword.trim()) q.set('keyword', keyword.trim());
    const j = await api<MediaAsset[]>(`/media/assets?${q.toString()}`);
    if (j.code === 0) setList(j.data);
  };

  useEffect(() => {
    load();
  }, [tick, cat]);

  const onUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) return toast('图片不能超过 2MB', 'warning');
    const reader = new FileReader();
    reader.onload = async () => {
      setUploading(true);
      const j = await api('/media/assets', {
        method: 'POST',
        body: { name: file.name, category: uploadCat, data: String(reader.result || '') }
      });
      setUploading(false);
      if (j.code !== 0) return toast(j.message, 'error');
      toast('素材已上传入库', 'success');
      load();
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const copyUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast('图片链接已复制', 'success');
    } catch {
      toast(url, 'info');
    }
  };

  const remove = async (a: MediaAsset) => {
    const j = await api(`/media/assets/${a.id}`, { method: 'DELETE' });
    if (j.code !== 0) return toast(j.message, 'error');
    toast('素材已删除', 'info');
    load();
  };

  return (
    <div className="space-y-4">
      <div className={CARD + ' space-y-3'}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">媒体素材库（PRD 4.15）</h3>
            <p className="text-xs text-slate-500 mt-0.5">统一管理商品主图、轮播图与分类图标；删除前自动检测商品与店面引用，防止误删断图。</p>
          </div>
          <div className="flex items-center gap-2">
            <select value={uploadCat} onChange={e => setUploadCat(e.target.value)} className={INPUT + ' !w-auto'}>
              {CATS.filter(c => c.k !== 'all').map(c => <option key={c.k} value={c.k}>{c.label}</option>)}
            </select>
            <label className={BTN.primary + ' cursor-pointer'}>
              {uploading ? '上传中…' : '+ 上传图片素材'}
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={onUpload} className="hidden" />
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap gap-1.5">
            {CATS.map(c => (
              <button
                key={c.k}
                onClick={() => setCat(c.k)}
                className={`px-3 py-1 rounded-lg text-xs border ${
                  cat === c.k ? 'bg-sky-50 border-sky-300 text-sky-700 font-semibold' : 'bg-white border-slate-200 text-slate-600'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
          <div className="flex gap-1.5">
            <input value={keyword} onChange={e => setKeyword(e.target.value)} placeholder="搜索素材名…" className={INPUT + ' !w-44'} />
            <button onClick={load} className={BTN.ghost}>搜索</button>
          </div>
        </div>
      </div>

      {!list.length ? (
        <Empty text="素材库为空，点击右上角上传图片" />
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {list.map(a => (
            <div key={a.id} className="bg-white rounded-xl border border-slate-200/80 overflow-hidden flex flex-col">
              <div className="aspect-square bg-slate-100 flex items-center justify-center overflow-hidden">
                <img src={a.url} alt={a.name} className="w-full h-full object-cover" />
              </div>
              <div className="p-2.5 space-y-1.5 flex-1 flex flex-col justify-between">
                <div>
                  <div className="text-xs font-semibold text-slate-800 truncate" title={a.name}>{a.name}</div>
                  <div className="flex items-center justify-between mt-1">
                    <Tag cls="bg-slate-50 text-slate-600 border-slate-200">{a.category}</Tag>
                    <span className="text-[10px] text-slate-400">{Math.max(1, Math.round(a.sizeBytes / 1024))} KB</span>
                  </div>
                </div>
                <div className="flex gap-1.5 pt-1">
                  <button onClick={() => copyUrl(a.url)} className={BTN.ghost + ' flex-1 !py-1 !px-2'}>复制链接</button>
                  <button onClick={() => remove(a)} className={BTN.danger + ' !py-1 !px-2'}>删除</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
