import { PrintData, deliveryModeText } from './types';

// 生成 A4 配货单 HTML，按份数重复排版
function buildPrintHtml(o: PrintData, copies: number): string {
  const items = o.items
    .map(
      it => `
    <tr>
      <td style="padding:7px 8px;border-bottom:1px solid #ddd;">${escapeHtml(it.name)}</td>
      <td style="padding:7px 8px;border-bottom:1px solid #ddd;text-align:center;">${it.qty}</td>
      <td style="padding:7px 8px;border-bottom:1px solid #ddd;text-align:right;">¥${(Number(it.price) * it.qty).toFixed(2)}</td>
    </tr>`
    )
    .join('');

  const one = `
    <div class="sheet">
      <div class="brand">${escapeHtml(o.brand)} · 院内配货单</div>
      <div class="meta">
        <span>订单号：${escapeHtml(o.orderNo)}</span>
        <span>打印时间：${escapeHtml(o.printTime)}</span>
      </div>
      <div class="field"><b>送达病区床号：</b>${escapeHtml(o.location)} · ${escapeHtml(o.bedNo)}</div>
      <div class="field"><b>收货人：</b>${escapeHtml(o.patientName)} · ${escapeHtml(o.contactPhone)}</div>
      <div class="field"><b>履约方式：</b>${deliveryModeText(o.deliveryMode)}</div>
      <table>
        <thead><tr>
          <th style="text-align:left;padding:7px 8px;background:#f3f4f6;">商品</th>
          <th style="text-align:center;padding:7px 8px;background:#f3f4f6;">数量</th>
          <th style="text-align:right;padding:7px 8px;background:#f3f4f6;">小计</th>
        </tr></thead>
        <tbody>${items}</tbody>
      </table>
      <div class="total">
        商品 ¥${Number(o.goodsAmount).toFixed(2)} + 配送费 ¥${Number(o.deliveryFee).toFixed(2)} =
        <strong>实付 ¥${Number(o.totalAmount).toFixed(2)}</strong>
      </div>
      <div class="sign">配货人签字：________________　　复核人：________________</div>
    </div>`;

  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8" />
<title>配货单 ${escapeHtml(o.orderNo)}</title>
<style>
  @page { size: A4; margin: 12mm; }
  body { font-family: "PingFang SC", "Microsoft YaHei", Arial, sans-serif; color: #111; font-size: 13px; margin: 0; }
  .sheet { page-break-after: always; }
  .sheet:last-child { page-break-after: auto; }
  .brand { font-size: 18px; font-weight: 700; text-align: center; padding-bottom: 10px; border-bottom: 2px solid #111; margin-bottom: 12px; }
  .meta { display: flex; justify-content: space-between; font-size: 12px; color: #444; margin-bottom: 14px; }
  .field { margin: 6px 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; }
  th, td { font-size: 12px; }
  .total { margin-top: 16px; text-align: right; font-size: 14px; }
  .sign { margin-top: 50px; font-size: 12px; color: #444; }
</style></head><body>${Array.from({ length: Math.max(1, Math.min(10, copies)) }, () => one).join('')}</body></html>`;
}

function escapeHtml(s: unknown): string {
  if (s === null || s === undefined) return '';
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * 在隐藏 iframe 中打印配货单。
 * 浏览器会弹出打印对话框，用户点「打印」或「取消」后触发 onafterprint，
 * 随后回调（调用方据此把订单推进到待配货）。
 */
export function printInHiddenFrame(o: PrintData, copies: number, onAfterPrint: () => void): void {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;border:0;';
  document.body.appendChild(iframe);

  const w = iframe.contentWindow;
  if (!w) {
    iframe.remove();
    onAfterPrint();
    return;
  }

  w.document.open();
  w.document.write(buildPrintHtml(o, copies));
  w.document.close();

  let done = false;
  let timer: ReturnType<typeof setTimeout>;
  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    w.onafterprint = null;
    setTimeout(() => iframe.remove(), 800);
    onAfterPrint();
  };

  w.onafterprint = finish;
  // 某些浏览器不触发 onafterprint，兜底自动推进
  timer = setTimeout(finish, 25000);

  w.focus();
  w.print();
}
