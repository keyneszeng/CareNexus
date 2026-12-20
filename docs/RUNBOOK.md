# 运行手册

## 环境要求

- Node.js 22.x 与 npm 10+（项目使用 Express 5、better-sqlite3 13）
- 微信小程序开发者工具（仅运行患者/骑手端时需要）
- 系统 `lp` 打印命令（仅运行静默打印服务时需要）

## 安装

```bash
git clone https://github.com/keyneszeng/CareNexus.git
cd CareNexus
npm --prefix server install
npm --prefix web install
```

## 配置

复制示例配置并按需要修改：

```bash
cp server/.env.example server/.env
```

`server/src/config.js` 会自动读取 `server/.env`；shell 中已导出的变量优先。常用项：

| 变量                 | 作用                          | 默认                     |
| -------------------- | ----------------------------- | ------------------------ |
| `PORT`               | API 监听端口                  | `8090`                   |
| `JWT_SECRET`         | token 签名密钥                | 开发用固定值，生产必须改 |
| `DEMO_PATIENT_LOGIN` | 是否开放手机号+姓名免验证登录 | `false`                  |
| `WECHAT_*`           | 微信支付/登录凭据             | 留空走演示模式           |

完整说明见 `server/.env.example`。

演示环境未配置短信验证码通道：所有白名单账号初始密码统一为 `123456`，`POST /api/v1/auth/sms/send` 固定下发演练验证码 `654321`（响应中的 `demoCode` 直接回显，前端也会展示），员工可在「个人中心」凭原密码 + 验证码自行改密。接入真实短信网关后需改为网关下发并移除 `demoCode`。

权限下发按「上级 → 具体下级管理员」配置：平台管理员在「权限下发配置」先勾选某位医院管理员，医院管理员先勾选本院某位运营管理员，再逐项勾选该人的读 / 写权限。个人配置优先于角色级默认配置，未单独配置的模块沿用默认值。接口为 `GET/PATCH /api/v1/permissions/grants`，带 `targetId` 时读写指定员工，不传时兼容旧的角色级配置。

## 本地启动

需要两个终端：

```bash
# 终端 1：API（root 的 dev:server 会开启 DEMO_PATIENT_LOGIN=true）
npm run dev:server

# 终端 2：Web 管理端
npm run dev:web
```

- Web 管理端：<http://127.0.0.1:5173>
- API 健康检查：<http://127.0.0.1:8090/api/v1/health>
- 小程序：用微信开发者工具导入 `miniprogram/` 目录
- 静默打印：见 `printer-service/README.md`

首次启动自动建库、建表、补列并写入演示数据。删除 `server/saas-mall.db` 后重启可恢复初始数据（同时删除 `-wal` / `-shm` 文件）。

## 演示账号

员工密码统一为 `123456`：

| 角色               | 手机号      | 范围               |
| ------------------ | ----------- | ------------------ |
| 系统总管理员       | 13800000001 | 全平台，可切换租户 |
| 医院管理员（协和） | 13910001001 | 本租户全部         |
| 运营管理员（东院） | 13910001002 | 管辖病区           |
| 配送员（东院）     | 13910002001 | 指派给自己的订单   |
| 医院管理员（省立） | 13920001001 | t_02 租户          |

患者端可用 `wx.login` 授权，或在本地演示模式下用手机号 `13900139000` + 姓名登录。

> 医院管理员与运营管理员初始为**零权限**，需先由平台在「权限下发配置」中开通模块读写；这是设计行为，不是故障。

## 验证

```bash
# 单元测试 + Web 生产构建
npm run check

# 全部测试：自动启动 API，每套黑盒用例使用独立临时 SQLite 数据库
npm run test:all
```

三套黑盒回归分别覆盖：核心交易链路、多角色路径与边界、压缩包修复专项。脚本会自动清理测试数据；报告输出在 `scripts/*-report.json`（已 gitignore）。

## 常见问题

| 现象                        | 原因与处理                                                                    |
| --------------------------- | ----------------------------------------------------------------------------- |
| 患者手机号登录返回 403      | 未开启演示登录；本地用 `npm run dev:server`，或设置 `DEMO_PATIENT_LOGIN=true` |
| 医院/运营管理员菜单全空     | 平台尚未下发模块权限，先在「权限下发配置」开通                                |
| `8090` 端口被占用           | 结束旧进程后重启；`lsof -nP -iTCP:8090 -sTCP:LISTEN` 可查 PID                 |
| 支付进入演示模式            | 未配齐 `WECHAT_*` 凭据；补齐后重启即走真实微信支付                            |
| 静默打印服务空转            | token 过期会自动重登；确认后台「静默打印服务」开关已开启                      |
| 报表数据与本地时间差 8 小时 | 业务时间统一 UTC+8；检查是否用系统 `localtime` 自行二次转换                   |

## 生产部署提示

### 上线前必做清单

1. `server/.env` 中 `DEMO_MODE=false`、`DEMO_PATIENT_LOGIN=false`（未设置也按生产处理）。切换后固定验证码 `654321`、共享演示 openid、免验证患者登录、模拟支付全部失效。
2. `JWT_SECRET` 必须是 ≥32 位随机字符串，且不能是仓库默认值；否则服务拒绝启动。
3. 初始引导阶段（未接入短信网关）：白名单账号初始密码为 `123456`，短信演练验证码为 `654321`，且验证码仅对白名单手机号开放。种子账号在生产管理界面中隐藏，仅保留在库中供回归测试。接入短信网关后自动进入严格模式：初始密码禁止登录，演练码失效，必须通过 `POST /api/v1/auth/password/bootstrap` 或登录后自助改密。
4. 患者端登录二选一：配置 `WECHAT_APPID` + `WECHAT_SECRET` 走微信手机号一键登录；或配置 `SMS_GATEWAY_URL` + `SMS_GATEWAY_TOKEN` 走短信验证码。两者都没有时患者端无法登录，短信接口对非白名单手机号返回 503。
5. 支付如需启用，必须配齐 `WECHAT_*` 商户凭据和 `WECHAT_PLATFORM_PUBLIC_KEY`；未配置时支付接口返回 503，模拟支付被永久禁用。
6. 跨站访问才需要设置 `ALLOWED_ORIGINS`；同源部署留空。反向代理后方设 `TRUST_PROXY=true`，让认证限流按真实客户端 IP 统计。

### 生产安全机制

- 启动门禁：弱密钥、微信配置不全、短信网关配置不全时拒绝启动。
- 短信验证码：生产随机生成、一次性使用、输错即作废，响应不回传验证码；认证接口每 IP 每分钟限流 60 次。
- 安全响应头：`X-Content-Type-Options`、`X-Frame-Options`、`Referrer-Policy`、`Permissions-Policy`，API 响应 `Cache-Control: no-store`。
- 支付回调：无平台公钥直接拒绝并验签失败返回 401；重复回调幂等，不重复转库存。

### 运维

- 使用 HTTPS，并把上传域名、图片域名配置进小程序 `downloadFile` 白名单。
- 定期备份 `server/saas-mall.db` 与 `server/uploads/`；SQLite 文件需在服务停止或 WAL 检查点后备份。
- Web 用 `npm run build:web` 产出静态文件，由 Nginx/对象存储托管；API 单独部署。
