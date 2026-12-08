# CareNexus

> 多租户院内商城 SaaS：统一后端 + Web 管理端 + 患者/骑手小程序 + 静默打印 + 外部配送对接

CareNexus 是一套**真实可运行**的院内物资商城系统，不是静态原型。服务端强制租户隔离、角色与病区范围校验，所有业务数据持久化在 SQLite；管理端、患者端、骑手端与打印服务共用同一套订单状态机。

仓库：<https://github.com/keyneszeng/CareNexus>

## 技术栈

| 层          | 选型                                        | 说明                                     |
| ----------- | ------------------------------------------- | ---------------------------------------- |
| 后端        | Node 22 + Express 5 + better-sqlite3        | 单体部署，源码按领域模块拆分             |
| Web 管理端  | React 18 + Vite 6 + TypeScript + Tailwind 3 | 租户切换、五级角色菜单、全业务后台       |
| 微信小程序  | 微信原生 WXML/WXSS/JS                       | 患者商城与骑手工作台                     |
| 认证        | JWT + scrypt                                | 员工白名单登录；患者微信授权登录         |
| 打印 / 配送 | `lp` + Express 回调                         | 静默打印服务；外部配送签名下发与回调幂等 |

## 快速开始

```bash
npm --prefix server install
npm --prefix web install
cp server/.env.example server/.env   # 本地演示可直接用默认值

# 终端 1：API（自动开启演示患者登录）
npm run dev:server
# 终端 2：Web 管理端
npm run dev:web
```

- Web：<http://127.0.0.1:5173>
- API：<http://127.0.0.1:8090/api/v1/health>
- 小程序：微信开发者工具导入 `miniprogram/`

详细配置、演示账号、常见问题与生产部署提示见 [运行手册](docs/RUNBOOK.md)。

## 目录结构

```
.
├── package.json                 # 根脚本：安装/启动/构建/测试入口
├── .editorconfig                # 统一缩进、换行与字符编码
├── .prettierrc.json             # 统一 JS/TS/JSON/Markdown 风格
├── server/
│   ├── index.js                 # 启动入口（薄入口）
│   ├── src/
│   │   ├── config.js            # 环境变量与 .env 加载
│   │   ├── core.js              # 认证/权限/库存/审计等共享能力
│   │   ├── app.js               # Express 装配、错误处理、定时任务
│   │   └── routes/              # 28 个领域路由模块（150 个 API）
│   ├── db.js                    # 表结构、迁移与种子数据
│   ├── external-delivery.js     # 外部配送签名/重试/回调校验
│   ├── test/                    # 单元测试
│   └── .env.example             # 环境变量示例
├── web/
│   ├── src/App.tsx              # 登录态、角色菜单、租户切换
│   ├── src/api.ts               # 请求封装（token / X-Tenant-Id）
│   ├── src/pages/               # 按业务域划分的管理页面
│   └── src/ui.tsx               # 通用 UI 组件
├── miniprogram/
│   ├── app.js                   # 请求封装、微信登录与定位
│   └── pages/                   # index / login / workbench
├── printer-service/             # 静默打印服务
├── scripts/                     # 黑盒回归脚本（可重复运行）
└── docs/                        # 架构、运行、API 与历史分析报告
```

## 核心能力

- **五级角色与数据范围**：平台、医院管理员、运营管理员、配送员、患者；上级先勾选具体下级管理员，再按模块逐项下发读 / 写权限，回收即时生效。
- **订单八态履约**：待支付 → 待打印 → 已打印 → 配货完成 → 已指派 → 配送中 → 已送达 → 已完成，严格顺序流转。
- **配送三分流**：配送到病床（院内骑手）、快递到家（外部配送）、到店自取；按商品配送标签与病区范围校验。
- **退货原路退款**：审核、库存回补、渠道回调、失败重试，全程留审计。
- **三维库存台账**：总量 / 预占 / 已售分离，锁、放、售、退都有流水。
- **支付双模式**：未配置微信商户凭据时自动演示支付；配置后走微信支付 v3 真实收银台与回调验签。
- **静默打印**：独立进程轮询、`lp` 直发；Web 不轮询，避免重复出纸。

## 验证

```bash
npm run check       # 单元测试 + Web 生产构建
npm run test:all    # 单测 + 三套多角色黑盒回归（自动启动 API）
```

当前 CI 实测基线：单测 15/15、核心回归 38/38、角色路径 53/53、专项回归 18/18；黑盒合计 109/109，Web 生产构建通过。三套黑盒分别在独立临时数据库运行并自动清理。

## 文档

- [架构说明](docs/ARCHITECTURE.md) —— 分层、依赖方向、请求链路、核心不变式、扩展约定
- [运行手册](docs/RUNBOOK.md) —— 安装、配置、启动、账号、验证、排错、生产提示
- [API 清单](docs/API.md) —— 150 个接口按领域模块分组
- [已修复问题分析](docs/已修复问题分析.md) / [压缩包修复分析](docs/压缩包修复分析.md) / [验证报告](docs/验证报告.md)
