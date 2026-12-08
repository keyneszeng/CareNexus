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

- 使用 HTTPS，并把上传域名、图片域名配置进小程序 `downloadFile` 白名单。
- 修改 `JWT_SECRET`，关闭 `DEMO_PATIENT_LOGIN`，不要使用仓库内的演示数据库。
- 定期备份 `server/saas-mall.db` 与 `server/uploads/`；SQLite 文件需在服务停止或 WAL 检查点后备份。
- Web 用 `npm run build:web` 产出静态文件，由 Nginx/对象存储托管；API 单独部署。
