# CareNexus 静默打印服务

完全无人值守的订单自动打印：**不依赖浏览器、不需要人工点打印对话框**。服务常驻轮询后端待打印订单，生成配货单 PDF 后直接调用系统 `lp` 命令发到打印机，打印成功即把订单推进到「已打印·待配货」。

## 前置条件

1. 系统已添加打印机并设为默认（或配置 `printer` 指定）：

```bash
lpstat -p -d          # 查看打印机列表和默认打印机
lpadmin -p <名称> -E -v <设备URI> -m <PPD>   # 如需添加
```

2. 后端服务正在运行（默认 `http://127.0.0.1:8090`）
3. Web 后台里已开启该租户的「新订单自动打印」（`PATCH /tenant/print-config`）

## 配置

```bash
cp config.example.json config.json
```

```json
{
  "apiBase": "http://127.0.0.1:8090/api/v1",
  "tenantId": "t_01",
  "phone": "13910001002",
  "password": "123456",
  "printer": "",
  "intervalMs": 6000,
  "logFile": "printer.log"
}
```

| 字段 | 说明 |
|---|---|
| `tenantId` | 要服务的医院租户；多医院各起一个实例，分别配不同账号 |
| `phone` / `password` | 运营管理员或医院管理员账号（需有本租户订单与打印权限） |
| `printer` | 留空用系统默认打印机；填 `lpstat -p` 里的名称可指定 |
| `intervalMs` | 轮询间隔，默认 6 秒 |
| `logFile` | 日志文件，写在服务目录 |

## 运行

```bash
# 常驻（生产用法）
node index.js

# 只扫一次
node index.js --once

# 验证链路：生成 PDF 但不真正打印（无需打印机也能测）
node index.js --once --dry-run

# 指定配置
node index.js --config /path/to/config.json
```

建议用 `pm2` 或 macOS `launchd` 托管常驻进程。

## 工作流程

1. 用配置账号登录后端，拿 JWT
2. 读取租户配置，确认 `autoPrint` 已开启
3. 每 6 秒拉取 `status=pending_print` 的订单
4. 对每笔新订单：生成纯文本配货单 → `cupsfilter` 转 A4 PDF → `lp -n 份数` 发到打印机
5. 打印成功后调 `print-and-advance`，订单进入「已打印·待配货」
6. 打印失败（如无打印机/缺纸/离线）记录日志，**不推进订单状态**；连续失败 3 次后跳过该单，等人工处理

## 与 Web 自动打印的区别

| | Web 端自动打印 | 本静默打印服务 |
|---|---|---|
| 打印触发 | 浏览器隐藏 iframe + `window.print()` | 系统 `lp` 直发打印机 |
| 人工介入 | 需在打印对话框点「打印」 | **完全无人值守** |
| 依赖 | 管理后台页面保持打开 | 常驻进程，浏览器可关 |
| 适用 | 快速演示 / 临时使用 | 生产环境正式使用 |

两者共用同一份租户开关（`autoPrint`），不会重复打印：订单一旦被任一方打印成功就进入 `printed`，另一方不再看到。

## 平台适配

- **macOS / Linux**：`lp`、`cupsfilter` 为系统自带，开箱即用
- **Windows**：需改用 PowerShell `Print-PSDocument` 或安装 CUPS，代码里 `sendToPrinter` / `makePdf` 两个函数替换即可
