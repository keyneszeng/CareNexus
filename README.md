# CareNexus

> 统一院内商城 SaaS 平台 —— 后端 + Web 管理端 + 微信小程序

按 `saas_v1_3.html` 产品原型研发的**真实可运行系统**，非演示原型：后端持久化数据库、服务端强制权限与数据范围隔离、五级角色双端对齐。

仓库：https://github.com/keyneszeng/CareNexus

## 技术栈

| 层 | 选型 | 说明 |
|---|---|---|
| 后端 | Node 22 + Express + better-sqlite3 | 本机无 Java/MySQL/Redis，用 SQLite 落地；业务模型可平移 Spring Boot + MySQL |
| Web 管理端 | React 18 + Vite 6 + TypeScript + Tailwind 3 | 单实例，多租户，视觉沿用原型 |
| 微信小程序 | 微信原生（WXML/WXSS/JS） | 已用接口测试号在开发者工具编译通过 |
| 认证 | JWT + scrypt 密码哈希 | 白名单手机号登录；患者微信授权登录 |

## 安装与启动

首次使用时分别安装后端和 Web 依赖：

```bash
npm --prefix server install
npm --prefix web install
```

在两个终端分别启动 API 和 Web 开发服务器：

```bash
npm run dev:server
npm run dev:web
```

小程序使用微信开发者工具导入 `miniprogram/`；静默打印服务的配置和启动方式见 `printer-service/README.md`。

删除 `server/saas-mall.db` 后重启会自动重建演示数据。

## 演示账号（密码均 `123456`）

| 角色 | 手机号 | 数据范围 |
|---|---|---|
| 系统总管理员 | 13800000001 | 全平台，可切换租户 / 全平台汇总 |
| 医院管理员（协和） | 13910001001 | 协和中心医院全院 |
| 运营管理员（东院） | 13910001002 | 东院区心血管内科一病区、骨科中心病区 |
| 配送员（东院） | 13910002001 | 仅指派给自己的订单 |
| 医院管理员（省立） | 13920001001 | 省立肿瘤与康复医院 |

患者端优先使用微信授权登录（`wx.login` + 定位）。手机号 + 姓名仅供本地演示，需设置 `DEMO_PATIENT_LOGIN=true`；生产环境禁用该免验证入口。

## 核心能力

**五级角色与数据范围**（服务端强制，非前端判断）
- 平台：跨租户切换、全平台汇总、租户开通
- 医院管理员：本租户全部数据、白名单授权（可分配运营/配送员及管辖病区）
- 运营管理员：仅管辖病区内的商品、订单、退货
- 配送员：仅指派给自己的订单，可推进取货/送达
- 患者：仅自己的订单（openid 归属）

**订单八态履约**：`待支付 → 待打印 → 已打印 → 配货完成 → 已指派 → 配送中 → 已送达 → 已完成`，严格顺序流转、跨步被拒、未支付不可履约。

**退货原路退款**：待审核 → 同意（发起原路退款 + 回补库存）→ 渠道回调到账；支持驳回与失败重试。

**患者端**：微信授权登录、按定位自动匹配最近院区（院区选择器显示"已定位"与距离）、病区商品浏览、购物车、结算下单、微信支付、我的订单、退货申请。

**患者档案**：首次下单填写的姓名、联系电话、床号、就诊院区/病区会自动写入患者档案（`patients` 表），下次进入商城时结算表单自动带出；"我的"页可查看档案。不同 openid 的档案互相隔离。

**订单打印（只有两种模式）**：运营管理员在「租户配置与组织 → 静默打印服务」开启开关并设置份数（1-10）：

- **静默打印服务**（推荐/生产）：`printer-service/` 常驻进程，用系统 `lp` 直接发打印机，**完全无人值守**、浏览器可关。打印成功自动推进到「已打印·待配货」。详见 `printer-service/README.md`。
- **手动打印**：在「订单履约调度」页点「打印配货单」，查看配货单详情后点「确认打印并进入配货」，浏览器调起打印对话框，确认出纸后自动推进状态。

Web 后台**不再自动轮询打印**；`autoPrint` 开关只供静默服务读取。两种模式共用订单状态，打印成功即进入 `printed`，不会重复打印。

**微信支付**：后端 JSAPI 统一下单 + RSA 签名、回调验签与 AES-256-GCM 解密、幂等更新；小程序 `wx.requestPayment` 拉起收银台。**未配置商户凭据时自动走演示模式**（订单仍为待支付，可模拟支付或取消）。

### 启用真实微信支付

配置以下环境变量后重启后端，`/orders/:id/pay` 会返回 `mode: "wechat"` 与 `payParams`，小程序即拉起真实收银台：

```bash
export WECHAT_APPID=wx...              # 小程序 AppID
export WECHAT_MCHID=1600000000         # 商户号
export WECHAT_SERIAL_NO=...            # 商户证书序列号
export WECHAT_PRIVATE_KEY="$(cat apiclient_key.pem)"   # 商户私钥
export WECHAT_APIV3_KEY=...            # APIv3 密钥（32 位）
export WECHAT_NOTIFY_URL=https://你的域名/api/v1/payments/notify
export WECHAT_PLATFORM_PUBLIC_KEY="$(cat platform_pub.pem)"  # 可选，用于回调验签
```

同时 `WECHAT_APPID` + `WECHAT_SECRET` 存在时，微信登录会走真实 `jscode2session` 换 openid；否则使用演示 openid。

## 目录

```
./
├── package.json # 根目录开发与验证命令
├── server/
│   ├── db.js        # 表结构 + 种子数据（密码 scrypt 哈希）
│   ├── index.js     # 50+ 接口：认证/租户/商品/订单/支付/退货/白名单/看板
│   └── saas-mall.db # SQLite 数据文件（可删后重建）
├── web/src/
│   ├── App.tsx      # 登录态、角色菜单、租户切换
│   ├── api.ts       # 请求封装（token / X-Tenant-Id）
│   ├── pages/       # 看板/商品/订单/退货/白名单/配置/租户/用户信息
│   └── ui.tsx       # Modal / Toast / 范围选择器
├── miniprogram/
│   ├── app.js       # 请求封装、微信登录（wx.login + 定位）、租户识别
│   └── pages/       # index / login / workbench（三种角色工作台）
└── printer-service/
    ├── index.js     # 静默打印服务：轮询 → 生成 PDF → lp 直发打印机
    └── README.md    # 配置与运行说明
```

## 验证与构建

```bash
npm run test:server
npm run build:web
npm run check
```

自动化测试位于 `server/test/`；小程序需在微信开发者工具中编译验证。既有验收结果见 `验证报告.md`，其中数据反映报告生成时的状态。
