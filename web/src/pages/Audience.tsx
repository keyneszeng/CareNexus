import { useEffect, useState } from 'react';
import { api } from '../api';
import { BTN, CARD, Tag, toast } from '../ui';

/**
 * 职工专区：人群维度，不属于商品分类。
 * 本期前台不展示，只保留后台入口、数据模型与接口——评审文档 10.5。
 */
export default function Audience() {
  const [audiences, setAudiences] = useState<{ code: string; name: string; enabled: boolean }[]>([]);

  useEffect(() => {
    (async () => {
      const j = await api<{ enabled: boolean; items: { code: string; name: string; enabled: boolean }[]; message: string }>(
        '/audience/list'
      );
      if (j.code === 0) setAudiences(j.data.items);
    })();
  }, []);

  const callReserved = async (path: string, method: string) => {
    const j = await api(path, { method });
    toast(`${path}：${j.message || '已预留，本期未开放'}`, j.code === 501 ? 'warning' : 'info');
  };

  const endpoints = [
    ['GET /api/v1/audience/list', '人群/身份标签列表，供后台配置与前台入口判断'],
    ['POST /api/v1/audience/bind', '用户身份绑定（工号/手机号/院内账号），需考虑与 HIS 账号映射'],
    ['GET /api/v1/audience/verify', '职工身份校验（工号 + 姓名/手机号），返回是否职工及所属科室'],
    ['GET /api/v1/goods?audience=', '商品列表按人群过滤，现有查询接口直接加 audience 参数'],
    ['GET /api/v1/order?audience=', '订单查询预留人群维度，便于统计职工消费'],
    ['POST /api/v1/audience/quota', '（可选）职工额度/福利配置']
  ];

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">人群管理与职工专区（接口预留）</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            本期前台不展示职工专区；后台入口、数据模型与接口先留好，上线时只加入口与可见性配置
          </p>
        </div>
        <Tag cls="bg-amber-50 text-amber-700 border-amber-200">本期不开放前台</Tag>
      </div>

      <div className={CARD}>
        <div className="text-xs font-bold text-slate-800 mb-3">身份标签</div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          {audiences.map(a => (
            <div key={a.code} className="p-3 rounded-lg border border-slate-200 bg-slate-50/60 flex items-center justify-between">
              <div className="text-xs font-semibold text-slate-800">{a.name}</div>
              <Tag cls={a.enabled ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-500 border-slate-200'}>
                {a.enabled ? '已启用' : '预留'}
              </Tag>
            </div>
          ))}
        </div>
        <div className="text-[11px] text-slate-500 mt-3">默认只启用患者与家属；职工、医护标签已建模但默认关闭。</div>
      </div>

      <div className={CARD}>
        <div className="text-xs font-bold text-slate-800 mb-3">已预留接口（先定义，暂不实现）</div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs min-w-[760px]">
            <thead className="bg-sky-50 text-sky-700">
              <tr>
                <th className="text-left px-3 py-2 border-b border-slate-200">接口</th>
                <th className="text-left px-3 py-2 border-b border-slate-200">用途与预留要点</th>
                <th className="text-left px-3 py-2 border-b border-slate-200 w-24">探活</th>
              </tr>
            </thead>
            <tbody>
              {endpoints.map(([path, desc]) => (
                <tr key={path}>
                  <td className="px-3 py-2 border-b border-slate-100 font-mono text-[11px] text-slate-700">{path}</td>
                  <td className="px-3 py-2 border-b border-slate-100 text-slate-600">{desc}</td>
                  <td className="px-3 py-2 border-b border-slate-100">
                    <button
                      onClick={() =>
                        callReserved(
                          path.startsWith('GET') ? path.replace('/api/v1', '') : path.replace('/api/v1', ''),
                          path.startsWith('GET') ? 'GET' : 'POST'
                        )
                      }
                      className={BTN.ghost}
                    >
                      测试
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className={CARD}>
        <div className="text-xs font-bold text-slate-800 mb-2">数据模型已预留字段</div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px]">
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 font-mono text-slate-700">
            user：identity_type / staff_no / staff_dept_id / verified_at
          </div>
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 font-mono text-slate-700">
            goods / category：audience_scope（可见人群）
          </div>
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 font-mono text-slate-700">
            order：audience_type（下单时快照）
          </div>
        </div>
        <div className="mt-3 p-3 rounded-lg border border-sky-200 bg-sky-50 text-[11px] text-sky-900 leading-relaxed">
          <strong>两条原则：</strong>① 职工与患者共用一套账号与订单体系，只靠身份标签区分，不做成两套系统； ②
          职工专区上线时只加入口与可见性配置，不改商品与订单模型。
        </div>
      </div>
    </div>
  );
}
