# CareNexus 架构说明

## 定位

面向多租户院内商城的 SaaS 系统：同一个后端同时服务 Web 管理端、患者小程序、骑手工作台、静默打印服务和外部配送服务商。所有业务数据落在单个 SQLite 库，所有写请求都经过服务端租户与角色校验。

## 分层与目录

| 层         | 目录                          | 职责                                                        | 依赖方向                          |
| ---------- | ----------------------------- | ----------------------------------------------------------- | --------------------------------- |
| 启动入口   | `server/index.js`             | 仅加载应用，保持既有部署命令不变                            | → `src/app.js`                    |
| 应用装配   | `server/src/app.js`           | Express 中间件、28 个领域路由注册、错误处理、定时任务、监听 | → `core.js`、`routes/`            |
| 运行配置   | `server/src/config.js`        | 读取 `.env` 与环境变量，派生支付/登录开关                   | 无业务依赖                        |
| 核心上下文 | `server/src/core.js`          | 认证授权、租户范围、库存台账、审计、支付流水、通用工具      | → `db.js`、`external-delivery.js` |
| 领域路由   | `server/src/routes/*.js`      | 按业务域承载 150 个 API，从 `ctx` 注入依赖                  | → `core.js`（仅通过注入）         |
| 数据层     | `server/db.js`                | 建表、幂等补列、历史迁移、种子数据                          | 无上层依赖                        |
| 外部配送   | `server/external-delivery.js` | 签名、HMAC 回调校验、指数退避重试                           | 无上层依赖                        |

客户端侧：`web/` 是 React + TypeScript 管理端，`miniprogram/` 是微信原生患者/骑手端，`printer-service/` 是独立常驻进程。

## 请求链路

1. 客户端携带 `Authorization: Bearer <token>`，管理端额外携带 `X-Tenant-Id`。
2. `auth` 验签并回查员工状态、角色与租户归属；员工停用、改角色或转租户后，旧 token 立即失效。
3. `tenant` 解析租户：平台可切换（含 `ALL`），其余角色强制自身租户。
4. `requireRole` 做角色白名单；医院/运营再按 `PERM_PATHS` 做模块读写下发校验。
5. `scopeOf` 把运营/配送员的病区范围转成 SQL 条件，患者按 openid 或手机号归属过滤。
6. 领域路由调用 `core.js` 的库存、审计、支付等能力，事务性写入 SQLite。
7. 需要外部履约时，通过 `external-delivery.js` 签名下发；回调按 `event_id` 幂等。
8. 统一 `{ code, message, data, timestamp }` 响应；404 与 500 在 `app.js` 收口。

## 领域路由模块

| 文件                | 领域           | 文件                   | 领域          |
| ------------------- | -------------- | ---------------------- | ------------- |
| `health.js`         | 健康检查       | `dashboard.js`         | 运营看板      |
| `auth.js`           | 登录与密码     | `reports.js`           | 科室业绩      |
| `location.js`       | 定位与院区匹配 | `prd-extras.js`        | PRD 补齐接口  |
| `permissions.js`    | 权限下发       | `audience.js`          | 人群/职工专区 |
| `tenants.js`        | 租户与配置     | `recommendations.js`   | 病区推荐      |
| `campuses.js`       | 院区与病区     | `mini-program.js`      | 小程序业务    |
| `categories.js`     | 商品类目       | `merchants.js`         | 多商户与结算  |
| `products.js`       | 商品与库存     | `supply.js`            | 供应链        |
| `orders.js`         | 订单履约       | `messages.js`          | 订阅消息      |
| `payments.js`       | 支付与回调     | `storefront-common.js` | 统一店面装修共享逻辑 |
| `returns.js`        | 退货售后       | `storefront.js`        | 统一入口与兼容别名 |
| `staff.js`          | 白名单授权     | `coupons.js`           | 优惠券营销    |
|                     |                | `decoration.js`        | 旧装修兼容别名 |
| `rider.js`          | 骑手端         | `billing.js`           | 租户计费      |
| `service-orders.js` | 服务包履约     | `delivery-provider.js` | 外部配送对接  |

完整路径清单见 [API.md](API.md)。

## 核心不变式

- **租户隔离**：任何跨租户读写只可能来自平台角色；其余角色的 `tenant_id` 由 `tenant` 中间件强制。
- **范围优先**：院感限制与病区上架范围优先于商品配送标签；没上架到该病区即不可售。
- **订单八态**：`pending_payment → pending_print → printed → prepared → assigned → delivering → delivered → completed`，只许顺序推进；快递订单不进入院内骑手流程。
- **三维库存**：`inventory.total_qty = sold_qty + 未售出量`，`locked_qty` 是下单预占；每一次锁、放、售、退都写 `stock_logs`。
- **时间口径**：业务时间统一按北京时间（UTC+8），SQL 用 `+8 hours`，不依赖服务器本地时区。
- **幂等**：订单用 `tenant_id + idempotency_key` 唯一索引；外部配送回调用 `event_id` 去重。

## 新增功能的约定

1. 在 `server/src/routes/` 新建领域模块，导出 `function registerXxxRoutes(app, ctx)`。
2. 只从 `ctx` 解构需要的依赖；通用能力放 `core.js`，不要在各路由里重复实现。
3. 在 `server/src/app.js` 按业务顺序注册，并同步更新 `docs/API.md`。
4. 需要跨领域复用时，把函数上提到 `core.js` 并加入 `module.exports`，同时补一条回归用例。
5. Web 新增页面时，在 `web/src/App.tsx` 的 `MENU` 中使用独立权限键，并在 `CONFIG_MODULES` 中登记。

## 外部集成

- **微信支付 v3**：未配置商户凭据时自动降级为演示支付；回调验签后更新支付流水与订单状态。
- **外部配送**：服务方配置存于数据库；下发失败指数退避重试，回调验签 + nonce 去重 + event_id 幂等。
- **静默打印**：独立进程轮询 `pending_print`，`lp` 直发打印机后回写状态；Web 端不轮询打印。
