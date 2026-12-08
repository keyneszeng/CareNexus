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

const EXPORT_TARGETS = [
  { key: 'orders', label: '订单履约明细' },
  { key: 'products', label: '商品与合规台账' },
  { key: 'inventory', label: '院区三维库存表' },
  { key: 'returns', label: '退货与退款记录' }
];

function downloadCsv(filename: string, csv: string) {
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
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

  const loadLogs = async () => {
    const j = await api<ImportExportLog[]>('/import-export/logs');
    if (j.code === 0) setLogs(j.data);
  };

  useEffect(() => {
    loadLogs();
  }, [tick]);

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

  const runExport = async (expTarget: string) => {
    const j = await api<{ filename: string; csv: string; rowCount: number; watermark: string }>('/import-export/export', {
      method: 'POST',
      body: { target: expTarget }
    });
    if (j.code !== 0) return toast(j.message, 'error');
    downloadCsv(j.data.filename, j.data.csv);
    toast(`已导出 ${j.data.rowCount} 行（含操作人安全水印）`, 'success');
    loadLogs();
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* 批量导入：独立一级类目时独占整行 */}
        {mode !== 'export' && (
          <div className={CARD + ' ' + (mode === 'import' ? 'lg:col-span-3' : 'lg:col-span-2') + ' space-y-3'}>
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

        {/* 数据导出：独立一级类目时独占整行 */}
        {mode !== 'import' && (
          <div className={CARD + ' ' + (mode === 'export' ? 'lg:col-span-3' : '') + ' space-y-3'}>
            <div>
              <h3 className="text-sm font-bold text-slate-900">带水印数据导出（FR-EXP-001）</h3>
              <p className="text-xs text-slate-500 mt-0.5">严格按当前账号权限与管辖范围过滤，文件首行自动嵌入操作人、租户与时间戳水印并写审计日志。</p>
            </div>
            <div className="space-y-2 pt-1">
              {EXPORT_TARGETS.map(t => (
                <div key={t.key} className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200/80 hover:bg-slate-50">
                  <span className="text-xs font-medium text-slate-700">{t.label}</span>
                  <button onClick={() => runExport(t.key)} className={BTN.ghost}>导出 CSV</button>
                </div>
              ))}
            </div>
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
