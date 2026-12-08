import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { ImportExportLog } from '../types';
import { BTN, CARD, Empty, INPUT, LABEL, Tag, toast } from '../ui';

const IMPORT_TARGETS = [
  { key: 'products', label: '商品档案（导入默认待审核）' },
  { key: 'inventory', label: '院区库存与批号' },
  { key: 'departments', label: '科室 / 病区目录' },
  { key: 'staff', label: '员工与配送员白名单' }
];

type Cell = string | number;
type ExportColumn = { key: string; label: string };
type ExportFilterOption = { value: string; label: string };
type ExportFilterDef = {
  type: 'dateRange' | 'multiSelect';
  key: string;
  label: string;
  hint: string;
  options?: ExportFilterOption[];
};
type ExportFilterValue = Record<string, string | string[]>;
type ExportOption = { key: string; label: string; columns: ExportColumn[]; filter: ExportFilterDef | null };
type ExportRecordOption = { id: string; cells: Cell[]; meta?: Record<string, string> };
type ExportPreview = {
  snapshotId: string;
  target: string;
  targetLabel: string;
  filter: { type: string; value: ExportFilterValue; summary: string };
  columns: ExportColumn[];
  records: { id: string; cells: Cell[] }[];
  rowCount: number;
  watermark: string;
  csv: string;
  checksum: string;
  filename: string;
  expiresInSeconds: number;
};
type ExportMeta = {
  watermarkFormat: string;
  watermarkPosition: string;
  consistencyRule: string;
};

const DEFAULT_EXPORT_META: ExportMeta = {
  watermarkFormat: '医院名称 + 操作者信息 + 时间',
  watermarkPosition: '预览顶部水印横幅 + 表格首行 + CSV 首行「# 水印标签：...」',
  consistencyRule: '预览与下载复用同一服务端快照：数据标签、记录行、列顺序、水印标签、CSV 原文与 SHA-256 校验值完全一致。'
};

function downloadCsv(filename: string, csv: string) {
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// 按 UTC+8 生成自然日，避免浏览器时区导致日期偏移
function bjDate(offsetDays = 0) {
  const d = new Date(Date.now() + 8 * 3600000 + offsetDays * 86400000);
  return d.toISOString().slice(0, 10);
}

function makeDefaultFilter(def: ExportFilterDef | null): ExportFilterValue {
  if (!def) return {};
  if (def.type === 'dateRange') return { startDate: bjDate(-29), endDate: bjDate(0) };
  return { [def.key]: [] };
}

export default function ImportExport({ tick, mode = 'both' }: { tick: number; mode?: 'import' | 'export' | 'both' }) {
  const [target, setTarget] = useState('products');
  const [filename, setFilename] = useState('manual_import.csv');
  const [csvText, setCsvText] = useState('');
  const [precheck, setPrecheck] = useState<{
    totalRows: number;
    validRows: number;
    errorRows: number;
    errors: { row: number; field: string; message: string }[];
  } | null>(null);
  const [logs, setLogs] = useState<ImportExportLog[]>([]);
  const [busy, setBusy] = useState(false);

  const [exportMeta, setExportMeta] = useState<ExportMeta>(DEFAULT_EXPORT_META);
  const [exportOptions, setExportOptions] = useState<ExportOption[]>([]);
  const [openTarget, setOpenTarget] = useState('');
  const [filters, setFilters] = useState<Record<string, ExportFilterValue>>({});
  const [selectedTags, setSelectedTags] = useState<Record<string, string[]>>({});
  const [recordOptions, setRecordOptions] = useState<Record<string, ExportRecordOption[]>>({});
  const [selectedRecords, setSelectedRecords] = useState<Record<string, string[]>>({});
  const [previews, setPreviews] = useState<Record<string, ExportPreview>>({});
  const [exportBusy, setExportBusy] = useState(false);

  const loadLogs = async () => {
    const j = await api<ImportExportLog[]>('/import-export/logs');
    if (j.code === 0) setLogs(j.data);
  };

  async function loadExportRecords(key: string, filterOverride?: ExportFilterValue) {
    const j = await api<{
      target: string;
      label: string;
      filterSummary: string;
      total: number;
      summaryColumns: string[];
      records: ExportRecordOption[];
    }>('/import-export/export-records', {
      method: 'POST',
      body: { target: key, filters: filterOverride || filters[key] || {} }
    });
    if (j.code !== 0) {
      setRecordOptions(prev => ({ ...prev, [key]: [] }));
      return toast(j.message, 'error');
    }
    setRecordOptions(prev => ({ ...prev, [key]: j.data.records }));
  }

  async function loadExportOptions() {
    const j = await api<ExportMeta & { targets: ExportOption[] }>('/import-export/export-options');
    if (j.code !== 0) return toast(j.message, 'error');
    setExportMeta({
      watermarkFormat: j.data.watermarkFormat || DEFAULT_EXPORT_META.watermarkFormat,
      watermarkPosition: j.data.watermarkPosition || DEFAULT_EXPORT_META.watermarkPosition,
      consistencyRule: j.data.consistencyRule || DEFAULT_EXPORT_META.consistencyRule
    });
    setExportOptions(j.data.targets);
    const defaults: Record<string, ExportFilterValue> = {};
    j.data.targets.forEach(t => {
      defaults[t.key] = makeDefaultFilter(t.filter);
    });
    setFilters(defaults);
    setSelectedTags(prev => {
      const next = { ...prev };
      j.data.targets.forEach(t => {
        if (!next[t.key]) next[t.key] = t.columns.map(c => c.key);
      });
      return next;
    });
    if (!openTarget && j.data.targets.length) {
      const first = j.data.targets[0].key;
      setOpenTarget(first);
      await loadExportRecords(first, defaults[first] || {});
    }
  }

  useEffect(() => {
    loadLogs();
    if (mode !== 'import') loadExportOptions();
    // tick 变化时只刷新日志；导出选项在首次进入时加载即可
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, mode]);

  const clearPreview = (key: string) => {
    setPreviews(prev => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const toggleTarget = (key: string) => {
    const next = openTarget === key ? '' : key;
    setOpenTarget(next);
    if (next && !recordOptions[key]) loadExportRecords(key, filters[key] || {});
  };

  const allTagKeys = (key: string) => exportOptions.find(t => t.key === key)?.columns.map(c => c.key) || [];

  const toggleTag = (key: string, colKey: string) => {
    setSelectedTags(prev => {
      const cur = prev[key] || allTagKeys(key);
      const exists = cur.includes(colKey);
      return { ...prev, [key]: exists ? cur.filter(x => x !== colKey) : [...cur, colKey] };
    });
    clearPreview(key);
  };

  const selectAllTags = (key: string) => {
    setSelectedTags(prev => ({ ...prev, [key]: allTagKeys(key) }));
    clearPreview(key);
  };

  const toggleRecord = (key: string, id: string) => {
    setSelectedRecords(prev => {
      const cur = prev[key] || [];
      return { ...prev, [key]: cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id] };
    });
    clearPreview(key);
  };

  const selectAllRecords = (key: string) => {
    setSelectedRecords(prev => ({ ...prev, [key]: (recordOptions[key] || []).map(r => r.id) }));
    clearPreview(key);
  };

  const clearRecords = (key: string) => {
    setSelectedRecords(prev => ({ ...prev, [key]: [] }));
    clearPreview(key);
  };

  const changeFilter = (key: string, next: ExportFilterValue) => {
    setFilters(prev => ({ ...prev, [key]: next }));
    setSelectedRecords(prev => ({ ...prev, [key]: [] }));
    clearPreview(key);
    loadExportRecords(key, next);
  };

  const setQuickRange = (key: string, days: number) => {
    changeFilter(key, { startDate: bjDate(-(days - 1)), endDate: bjDate(0) });
  };

  const toggleFilterValue = (key: string, filterKey: string, value: string) => {
    const cur = (filters[key]?.[filterKey] as string[]) || [];
    const nextVals = cur.includes(value) ? cur.filter(x => x !== value) : [...cur, value];
    changeFilter(key, { ...(filters[key] || {}), [filterKey]: nextVals });
  };

  const toggleAllFilterValues = (key: string, def: ExportFilterDef) => {
    const all = (def.options || []).map(o => o.value);
    const cur = (filters[key]?.[def.key] as string[]) || [];
    const nextVals = cur.length === all.length ? [] : all;
    changeFilter(key, { ...(filters[key] || {}), [def.key]: nextVals });
  };

  const fetchTemplate = async (download: boolean) => {
    const j = await api<{ filename: string; csv: string }>(`/import-export/templates/${target}`);
    if (j.code !== 0) return toast(j.message, 'error');
    if (download) {
      downloadCsv(j.data.filename, j.data.csv);
      toast(`已下载模板 ${j.data.filename}`, 'success');
    } else {
      setCsvText(j.data.csv);
      setFilename(j.data.filename);
      setPrecheck(null);
      toast('已填充标准模板示例到编辑框', 'info');
    }
  };

  const onFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFilename(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      setCsvText(String(reader.result || ''));
      setPrecheck(null);
    };
    reader.readAsText(file, 'utf-8');
  };

  const runPrecheck = async () => {
    if (!csvText.trim()) return toast('请先上传或粘贴 CSV 内容', 'warning');
    setBusy(true);
    const j = await api<NonNullable<typeof precheck>>('/import-export/precheck', {
      method: 'POST',
      body: { target, filename, csvText }
    });
    setBusy(false);
    if (j.code !== 0) return toast(j.message, 'error');
    setPrecheck(j.data);
    toast(`预校验完成：有效 ${j.data.validRows} 行，错误 ${j.data.errorRows} 行`, j.data.errorRows ? 'warning' : 'success');
  };

  const runCommit = async () => {
    if (!csvText.trim()) return toast('请先预校验 CSV 数据', 'warning');
    setBusy(true);
    const j = await api<{ inserted: number; updated: number; successRows: number }>('/import-export/commit', {
      method: 'POST',
      body: { target, filename, csvText }
    });
    setBusy(false);
    if (j.code !== 0) return toast(j.message, 'error');
    toast(`导入成功：新增 ${j.data.inserted} 条，更新 ${j.data.updated} 条`, 'success');
    loadLogs();
  };

  const runExportPreview = async (key: string) => {
    const tagKeys = selectedTags[key] || allTagKeys(key);
    const recordIds = selectedRecords[key] || [];
    if (!tagKeys.length) return toast('请至少勾选一个数据标签', 'warning');
    if (!recordIds.length) return toast('请至少勾选一条需要导出的数据', 'warning');
    setExportBusy(true);
    const j = await api<ExportPreview>('/import-export/export-preview', {
      method: 'POST',
      body: { target: key, tagKeys, recordIds, filters: filters[key] || {} }
    });
    setExportBusy(false);
    if (j.code !== 0) return toast(j.message, 'error');
    setPreviews(prev => ({ ...prev, [key]: j.data }));
    toast(`预览已生成：${j.data.rowCount} 行，请先核对水印与数据`, 'success');
  };

  const confirmDownload = async (key: string) => {
    const pv = previews[key];
    if (!pv) return toast('请先生成并核对预览', 'warning');
    setExportBusy(true);
    const j = await api<{
      filename: string;
      csv: string;
      checksum: string;
      rowCount: number;
      watermark: string;
    }>('/import-export/export', {
      method: 'POST',
      body: { snapshotId: pv.snapshotId }
    });
    setExportBusy(false);
    if (j.code !== 0) {
      if (j.code === 410) clearPreview(key);
      return toast(j.message, 'error');
    }
    if (j.data.csv !== pv.csv || j.data.checksum !== pv.checksum) {
      return toast('下载内容与预览不一致，已阻止下载，请重新预览', 'error');
    }
    downloadCsv(j.data.filename, j.data.csv);
    toast(`已下载 ${j.data.rowCount} 行（水印与预览一致）`, 'success');
    loadLogs();
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* 批量导入 */}
        {mode !== 'export' && (
          <div className={CARD + ' lg:col-span-3 space-y-3'}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">批量数据导入（PRD 4.13 上线前置能力）</h3>
                <p className="text-xs text-slate-500 mt-0.5">支持带版本号 CSV 模板、先预校验（不写库）后幂等提交；导入商品默认进入「待审核」状态。</p>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={() => fetchTemplate(false)} className={BTN.ghost}>填入示例</button>
                <button onClick={() => fetchTemplate(true)} className={BTN.ghost}>下载标准模板</button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={LABEL}>导入业务类型</label>
                <select value={target} onChange={e => { setTarget(e.target.value); setPrecheck(null); }} className={INPUT}>
                  {IMPORT_TARGETS.map(t => <option key={t.key} value={t.key}>{t.label}</option>)}
                </select>
              </div>
              <div>
                <label className={LABEL}>选择本地 CSV 文件</label>
                <input type="file" accept=".csv,text/csv" onChange={onFilePick} className={INPUT} />
              </div>
            </div>

            <div>
              <label className={LABEL}>CSV 数据预览 / 直接粘贴编辑（{filename}）</label>
              <textarea
                rows={7}
                value={csvText}
                onChange={e => { setCsvText(e.target.value); setPrecheck(null); }}
                placeholder="点击上方「填入示例」或上传 CSV 文件…"
                className={INPUT + ' font-mono text-[11px]'}
              />
            </div>

            <div className="flex items-center gap-2">
              <button onClick={runPrecheck} disabled={busy} className={BTN.ghost}>1. 预校验（不写库）</button>
              <button onClick={runCommit} disabled={busy} className={BTN.primary}>2. 确认幂等导入</button>
            </div>

            {precheck && (
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2 text-xs">
                <div className="flex items-center gap-3 font-semibold">
                  <span>总行数：{precheck.totalRows}</span>
                  <span className="text-emerald-700">通过：{precheck.validRows}</span>
                  <span className="text-rose-600">错误：{precheck.errorRows}</span>
                </div>
                {precheck.errors.length > 0 && (
                  <div className="max-h-36 overflow-y-auto space-y-1 text-[11px] text-rose-700">
                    {precheck.errors.map((e, i) => (
                      <div key={i}>第 {e.row} 行 [{e.field}]：{e.message}</div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* 带水印数据导出 */}
        {mode !== 'import' && (
          <div className={CARD + ' lg:col-span-3 space-y-4'}>
            <div>
              <h3 className="text-sm font-bold text-slate-900">带水印数据导出（FR-EXP-001）</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                严格按当前账号权限与管辖范围过滤。水印标签格式：<span className="font-semibold text-slate-700">{exportMeta.watermarkFormat}</span>。
                {exportMeta.consistencyRule}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">水印呈现位置：{exportMeta.watermarkPosition}</p>
            </div>

            {!exportOptions.length ? (
              <Empty text="暂无可用的导出类目" />
            ) : (
              <div className="space-y-3">
                {exportOptions.map(opt => {
                  const isOpen = openTarget === opt.key;
                  const tags = selectedTags[opt.key] || opt.columns.map(c => c.key);
                  const recs = recordOptions[opt.key] || [];
                  const selRecs = selectedRecords[opt.key] || [];
                  const pv = previews[opt.key];
                  return (
                    <div key={opt.key} className="rounded-xl border border-slate-200/90 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => toggleTarget(opt.key)}
                        className="w-full flex items-center justify-between px-3.5 py-2.5 bg-slate-50/70 hover:bg-slate-50 text-left"
                      >
                        <span className="flex items-center gap-2">
                          <span className="text-xs font-bold text-slate-800">{opt.label}</span>
                          <Tag cls="bg-indigo-50 text-indigo-700 border-indigo-200">可选标签 {opt.columns.length} 项</Tag>
                          <span className="text-[11px] text-slate-500">当前权限内 {recs.length} 条</span>
                        </span>
                        <svg className={`w-3.5 h-3.5 text-slate-400 transition-transform ${isOpen ? 'rotate-90' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                        </svg>
                      </button>

                      {isOpen && (
                        <div className="border-t border-slate-200/80 p-3.5 space-y-3.5">
                          {/* 0. 数据量选择范围：每个二级类目互相独立 */}
                          {opt.filter && (
                            <div className="rounded-lg border border-slate-200/80 bg-slate-50/60 p-2.5">
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <label className={LABEL + ' mb-1'}>① 选择数据范围 · {opt.filter.label}</label>
                                <span className="text-[10px] text-slate-400">{opt.filter.hint}</span>
                              </div>
                              {opt.filter.type === 'dateRange' ? (
                                <div className="flex flex-wrap items-end gap-2">
                                  <div>
                                    <span className="text-[10px] text-slate-500">开始日期</span>
                                    <input
                                      type="date"
                                      value={String(filters[opt.key]?.startDate || '')}
                                      onChange={e => changeFilter(opt.key, {
                                        ...(filters[opt.key] || {}),
                                        startDate: e.target.value,
                                        endDate: String(filters[opt.key]?.endDate || '')
                                      })}
                                      className={INPUT + ' w-40 !py-1.5'}
                                    />
                                  </div>
                                  <div>
                                    <span className="text-[10px] text-slate-500">结束日期</span>
                                    <input
                                      type="date"
                                      value={String(filters[opt.key]?.endDate || '')}
                                      onChange={e => changeFilter(opt.key, {
                                        ...(filters[opt.key] || {}),
                                        startDate: String(filters[opt.key]?.startDate || ''),
                                        endDate: e.target.value
                                      })}
                                      className={INPUT + ' w-40 !py-1.5'}
                                    />
                                  </div>
                                  <button type="button" onClick={() => setQuickRange(opt.key, 7)} className="text-[11px] font-medium text-sky-700 hover:text-sky-900">近 7 天</button>
                                  <button type="button" onClick={() => setQuickRange(opt.key, 30)} className="text-[11px] font-medium text-sky-700 hover:text-sky-900">近 30 天</button>
                                  <button type="button" onClick={() => changeFilter(opt.key, { startDate: '', endDate: '' })} className="text-[11px] font-medium text-slate-500 hover:text-slate-800">不限时间</button>
                                  <span className="text-[11px] text-slate-500 tabular-nums">当前范围 {recs.length} 条</span>
                                </div>
                              ) : (
                                <div className="space-y-1.5">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[11px] text-slate-500 tabular-nums">
                                      已选 {((filters[opt.key]?.[opt.filter.key] as string[]) || []).length} / {(opt.filter.options || []).length} 项 · 命中 {recs.length} 条
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => toggleAllFilterValues(opt.key, opt.filter!)}
                                      className="text-[11px] font-medium text-sky-700 hover:text-sky-900"
                                    >
                                      全选 / 清空
                                    </button>
                                  </div>
                                  <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                                    {(opt.filter.options || []).map(o => {
                                      const cur = (filters[opt.key]?.[opt.filter!.key] as string[]) || [];
                                      const checked = cur.includes(o.value);
                                      return (
                                        <label
                                          key={o.value}
                                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[10px] cursor-pointer transition ${
                                            checked ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                                          }`}
                                        >
                                          <input
                                            type="checkbox"
                                            checked={checked}
                                            onChange={() => toggleFilterValue(opt.key, opt.filter!.key, o.value)}
                                            className="accent-emerald-600"
                                          />
                                          {o.label}
                                        </label>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}

                          {/* 1. 数据标签 */}
                          <div>
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <label className={LABEL + ' mb-1'}>② 选择数据标签（决定导出列与列顺序）</label>
                              <button type="button" onClick={() => selectAllTags(opt.key)} className="text-[11px] font-medium text-sky-700 hover:text-sky-900">全选标签</button>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {opt.columns.map(c => {
                                const checked = tags.includes(c.key);
                                return (
                                  <label
                                    key={c.key}
                                    className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] cursor-pointer transition ${
                                      checked ? 'bg-sky-50 border-sky-200 text-sky-700' : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                                    }`}
                                  >
                                    <input type="checkbox" checked={checked} onChange={() => toggleTag(opt.key, c.key)} className="accent-sky-600" />
                                    {c.label}
                                  </label>
                                );
                              })}
                            </div>
                          </div>

                          {/* 2. 数据记录 */}
                          <div>
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <label className={LABEL + ' mb-1'}>③ 勾选需要导出的数据记录</label>
                              <div className="flex items-center gap-2.5 text-[11px] text-slate-500">
                                <button type="button" onClick={() => selectAllRecords(opt.key)} className="font-medium text-sky-700 hover:text-sky-900">全选当前结果</button>
                                <button type="button" onClick={() => clearRecords(opt.key)} className="font-medium text-slate-500 hover:text-slate-800">清空</button>
                                <span className="tabular-nums">已选 {selRecs.length} / {recs.length}</span>
                              </div>
                            </div>
                            <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200/90 divide-y divide-slate-100">
                              {!recs.length ? (
                                <div className="p-3 text-xs text-slate-400">当前筛选范围与权限内暂无可导出数据，请调整范围后重试</div>
                              ) : (
                                recs.map(r => (
                                  <label key={r.id} className="flex items-center gap-2 px-2.5 py-1.5 text-[11px] hover:bg-slate-50 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={selRecs.includes(r.id)}
                                      onChange={() => toggleRecord(opt.key, r.id)}
                                      className="accent-sky-600"
                                    />
                                    <span className="font-mono text-slate-500 shrink-0">{r.id}</span>
                                    <span className="truncate text-slate-700">{r.cells.join(' · ')}</span>
                                  </label>
                                ))
                              )}
                            </div>
                          </div>

                          {/* 3. 预览与确认 */}
                          <div className="flex flex-wrap items-center gap-2">
                            <button onClick={() => runExportPreview(opt.key)} disabled={exportBusy} className={BTN.ghost}>④ 预览所选数据</button>
                            {pv && (
                              <button onClick={() => confirmDownload(opt.key)} disabled={exportBusy} className={BTN.primary}>
                                确认带水印下载
                              </button>
                            )}
                            {pv && <span className="text-[11px] text-slate-400">预览快照有效期 {pv.expiresInSeconds} 秒，过期需重新预览</span>}
                          </div>

                          {pv && (
                            <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 space-y-3">
                              <div className="rounded-lg bg-white border border-indigo-200 px-3 py-2">
                                <div className="text-[11px] font-bold text-indigo-800">水印标签 · 预览顶部横幅</div>
                                <div className="text-[11px] font-mono text-slate-700 break-all mt-0.5">{pv.watermark}</div>
                                <div className="text-[10px] text-slate-500 mt-1">下载文件首行：# 水印标签：{pv.watermark}</div>
                              </div>

                              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600">
                                <span className="font-semibold text-slate-800">范围：{pv.filter?.summary || '全部'}</span>
                                <span>数据标签：{pv.columns.map(c => c.label).join(' / ')}</span>
                                <span className="font-semibold text-indigo-700">记录 {pv.rowCount} 条</span>
                                <span className="font-mono text-slate-400">SHA-256 {pv.checksum.slice(0, 16)}…</span>
                              </div>

                              <div className="overflow-x-auto rounded-lg border border-slate-200/80 bg-white">
                                <table className="w-full text-[11px]">
                                  <thead>
                                    <tr className="border-b border-slate-200 text-left text-slate-500">
                                      <th className="px-2 py-1.5">#</th>
                                      {pv.columns.map(c => <th key={c.key} className="px-2 py-1.5 whitespace-nowrap">{c.label}</th>)}
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    <tr className="bg-indigo-50/60">
                                      <td colSpan={pv.columns.length + 1} className="px-2 py-1.5 font-mono text-indigo-700">
                                        水印标签：{pv.watermark}
                                      </td>
                                    </tr>
                                    {pv.records.map((r, idx) => (
                                      <tr key={r.id}>
                                        <td className="px-2 py-1.5 text-slate-400 tabular-nums">{idx + 1}</td>
                                        {r.cells.map((v, i) => <td key={i} className="px-2 py-1.5 text-slate-700 whitespace-nowrap">{String(v ?? '')}</td>)}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>

                              <div>
                                <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1">
                                  <span className="font-semibold">CSV 原文预览（与下载文件完全一致）</span>
                                  <span className="font-mono truncate max-w-[60%]" title={pv.filename}>{pv.filename}</span>
                                </div>
                                <pre className="max-h-64 overflow-auto rounded-lg bg-slate-900 text-slate-100 p-3 text-[10px] leading-relaxed whitespace-pre">
{pv.csv}
                                </pre>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 导入导出审计日志 */}
      <div className={CARD + ' space-y-3'}>
        <h3 className="text-sm font-bold text-slate-900">导入与导出审计台账</h3>
        {!logs.length ? (
          <Empty text="暂无导入导出操作记录" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-left text-slate-500">
                  <th className="py-2 pr-3">时间</th>
                  <th className="py-2 pr-3">动作 / 类型</th>
                  <th className="py-2 pr-3">文件名</th>
                  <th className="py-2 pr-3">行数统计</th>
                  <th className="py-2 pr-3">操作人</th>
                  <th className="py-2">安全水印</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map(l => (
                  <tr key={l.id}>
                    <td className="py-2 pr-3 text-slate-500 tabular-nums whitespace-nowrap">{l.createdAt}</td>
                    <td className="py-2 pr-3">
                      <Tag cls={l.actionType === 'import' ? 'bg-sky-50 text-sky-700 border-sky-200' : 'bg-indigo-50 text-indigo-700 border-indigo-200'}>
                        {l.actionType === 'import' ? '导入' : '导出'} · {l.target}
                      </Tag>
                    </td>
                    <td className="py-2 pr-3 font-mono text-[11px]">{l.filename}</td>
                    <td className="py-2 pr-3 tabular-nums">共 {l.totalRows} / 成 {l.successRows} / 败 {l.failRows}</td>
                    <td className="py-2 pr-3">{l.operator}</td>
                    <td className="py-2 text-[11px] text-slate-400 truncate max-w-[260px]" title={l.watermark}>{l.watermark || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
