# HTTP API 清单

> 由 `server/src/routes/` 源码整理，共 150 个路由，按领域模块分组。

## 健康检查

| 方法 | 路径             |
| ---- | ---------------- |
| GET  | `/api/v1/health` |

## 认证登录

| 方法 | 路径                         |
| ---- | ---------------------------- |
| POST | `/api/v1/auth/login`         |
| POST | `/api/v1/auth/patient-login` |

## 定位与院区

| 方法 | 路径                        |
| ---- | --------------------------- |
| GET  | `/api/v1/mp/nearest-campus` |
| POST | `/api/v1/auth/wx-login`     |
| POST | `/api/v1/auth/sms/send`     |
| POST | `/api/v1/auth/password`     |
| GET  | `/api/v1/auth/me`           |

## 权限下发

| 方法  | 路径                         |
| ----- | ---------------------------- |
| GET   | `/api/v1/permissions/grants` |
| PATCH | `/api/v1/permissions/grants` |

## 租户配置

| 方法  | 路径                           |
| ----- | ------------------------------ |
| GET   | `/api/v1/tenant/resolve`       |
| GET   | `/api/v1/tenant/config`        |
| GET   | `/api/v1/tenants`              |
| POST  | `/api/v1/tenants`              |
| PATCH | `/api/v1/tenant/delivery-fee`  |
| PATCH | `/api/v1/tenant/points-config` |
| PATCH | `/api/v1/tenant/notice`        |
| PATCH | `/api/v1/tenant/ui`            |
| PATCH | `/api/v1/tenant/print-config`  |

## 院区病区

| 方法   | 路径                                          |
| ------ | --------------------------------------------- |
| GET    | `/api/v1/tenant/campuses`                     |
| POST   | `/api/v1/tenant/campuses`                     |
| DELETE | `/api/v1/tenant/campuses/:id`                 |
| POST   | `/api/v1/tenant/departments`                  |
| PATCH  | `/api/v1/tenant/campuses/:campusId/min-order` |
| PATCH  | `/api/v1/tenant/departments/:id`              |

## 商品类目

| 方法  | 路径                     |
| ----- | ------------------------ |
| GET   | `/api/v1/categories`     |
| POST  | `/api/v1/categories`     |
| PATCH | `/api/v1/categories/:id` |

## 商品库存

| 方法  | 路径                            |
| ----- | ------------------------------- |
| POST  | `/api/v1/upload/image`          |
| GET   | `/api/v1/products`              |
| POST  | `/api/v1/products`              |
| PATCH | `/api/v1/products/:id`          |
| POST  | `/api/v1/products/:id/restock`  |
| GET   | `/api/v1/products/:id/listings` |
| PUT   | `/api/v1/products/:id/listings` |
| GET   | `/api/v1/stock-logs`            |

## 订单履约

| 方法 | 路径                 |
| ---- | -------------------- |
| GET  | `/api/v1/orders`     |
| GET  | `/api/v1/orders/:id` |
| POST | `/api/v1/orders`     |

## 支付回调

| 方法 | 路径                                   |
| ---- | -------------------------------------- |
| POST | `/api/v1/orders/:id/pay`               |
| POST | `/api/v1/orders/:id/pay-confirm`       |
| POST | `/api/v1/orders/:id/cancel`            |
| POST | `/api/v1/payments/notify`              |
| POST | `/api/v1/orders/:id/advance`           |
| POST | `/api/v1/orders/:id/print-and-advance` |
| POST | `/api/v1/orders/:id/assign`            |
| POST | `/api/v1/orders/:id/reject`            |
| GET  | `/api/v1/orders/:id/print`             |
| GET  | `/api/v1/riders`                       |

## 退货售后

| 方法 | 路径                                   |
| ---- | -------------------------------------- |
| GET  | `/api/v1/returns`                      |
| POST | `/api/v1/returns`                      |
| POST | `/api/v1/returns/:id/approve`          |
| POST | `/api/v1/returns/:id/reject`           |
| POST | `/api/v1/returns/:id/callback-success` |
| POST | `/api/v1/returns/:id/retry`            |

## 白名单

| 方法   | 路径                       |
| ------ | -------------------------- |
| GET    | `/api/v1/staff`            |
| POST   | `/api/v1/staff`            |
| PATCH  | `/api/v1/staff/:id/scopes` |
| PATCH  | `/api/v1/staff/:id/status` |
| DELETE | `/api/v1/staff/:id`        |

## 运营看板

| 方法 | 路径                                 |
| ---- | ------------------------------------ |
| GET  | `/api/v1/dashboard`                  |
| GET  | `/api/v1/dashboard/revenue`          |
| GET  | `/api/v1/dashboard/orders-dist`      |
| GET  | `/api/v1/dashboard/inventory-ledger` |

## 科室业绩

| 方法 | 路径                       |
| ---- | -------------------------- |
| GET  | `/api/v1/dept-performance` |

## PRD 补齐

| 方法   | 路径                                     |
| ------ | ---------------------------------------- |
| GET    | `/api/v1/inventory`                      |
| GET    | `/api/v1/inventory/alerts`               |
| GET    | `/api/v1/payments/transactions`          |
| GET    | `/api/v1/payments/reconcile`             |
| POST   | `/api/v1/payments/reconcile/:id/resolve` |
| GET    | `/api/v1/recommendation-rules`           |
| POST   | `/api/v1/recommendation-rules`           |
| PATCH  | `/api/v1/recommendation-rules/:id`       |
| DELETE | `/api/v1/recommendation-rules/:id`       |
| PATCH  | `/api/v1/tenant/delivery-notice`         |
| GET    | `/api/v1/rebate-bills`                   |
| POST   | `/api/v1/rebate-bills/generate`          |
| PATCH  | `/api/v1/rebate-bills/:id/review`        |
| PATCH  | `/api/v1/rebate-bills/:id/pay`           |
| PATCH  | `/api/v1/rebate-bills/:id/usage`         |
| POST   | `/api/v1/mp/analytics`                   |
| GET    | `/api/v1/analytics/events`               |
| GET    | `/api/v1/audience/quota`                 |
| GET    | `/api/v1/audit-logs`                     |

## 人群专区

| 方法 | 路径                      |
| ---- | ------------------------- |
| GET  | `/api/v1/audience/list`   |
| POST | `/api/v1/audience/bind`   |
| GET  | `/api/v1/audience/verify` |

## 病区推荐

| 方法 | 路径                         |
| ---- | ---------------------------- |
| GET  | `/api/v1/mp/recommendations` |

## 小程序业务

| 方法 | 路径                  |
| ---- | --------------------- |
| GET  | `/api/v1/mp/products` |
| GET  | `/api/v1/mp/profile`  |
| GET  | `/api/v1/mp/orders`   |

## 多商户结算

| 方法  | 路径                              |
| ----- | --------------------------------- |
| GET   | `/api/v1/merchants`               |
| POST  | `/api/v1/merchants`               |
| PATCH | `/api/v1/merchants/:id`           |
| GET   | `/api/v1/settlements`             |
| POST  | `/api/v1/settlements/generate`    |
| PATCH | `/api/v1/settlements/:id/confirm` |
| PATCH | `/api/v1/settlements/:id/pay`     |

## 供应链

| 方法 | 路径                                  |
| ---- | ------------------------------------- |
| GET  | `/api/v1/suppliers`                   |
| POST | `/api/v1/suppliers`                   |
| GET  | `/api/v1/purchase-orders`             |
| POST | `/api/v1/purchase-orders`             |
| POST | `/api/v1/purchase-orders/:id/receive` |
| GET  | `/api/v1/stock-checks`                |
| POST | `/api/v1/stock-checks`                |

## 订阅消息

| 方法  | 路径                            |
| ----- | ------------------------------- |
| GET   | `/api/v1/message/templates`     |
| PATCH | `/api/v1/message/templates/:id` |
| GET   | `/api/v1/message/logs`          |

## 可视化装修

| 方法  | 路径                                     |
| ----- | ---------------------------------------- |
| GET   | `/api/v1/decoration/schemas`             |
| POST  | `/api/v1/decoration/schemas`             |
| PATCH | `/api/v1/decoration/schemas/:id`         |
| POST  | `/api/v1/decoration/schemas/:id/publish` |
| POST  | `/api/v1/decoration/schemas/:id/copy`    |
| GET   | `/api/v1/mp/decoration`                  |

## 店面管理

| 方法   | 路径                        |
| ------ | --------------------------- |
| GET    | `/api/v1/tenant/storefront` |
| PATCH  | `/api/v1/tenant/storefront` |
| DELETE | `/api/v1/tenant/storefront` |
| GET    | `/api/v1/mp/storefront`     |

## 优惠券

| 方法  | 路径                           |
| ----- | ------------------------------ |
| GET   | `/api/v1/coupons`              |
| POST  | `/api/v1/coupons`              |
| PATCH | `/api/v1/coupons/:id`          |
| GET   | `/api/v1/mp/coupons`           |
| POST  | `/api/v1/mp/coupons/:id/claim` |
| GET   | `/api/v1/mp/my-coupons`        |

## 租户计费

| 方法 | 路径                             |
| ---- | -------------------------------- |
| GET  | `/api/v1/plans`                  |
| GET  | `/api/v1/subscription`           |
| POST | `/api/v1/subscription/subscribe` |
| GET  | `/api/v1/billing-records`        |

## 服务包

| 方法  | 路径                                  |
| ----- | ------------------------------------- |
| GET   | `/api/v1/service/orders`              |
| POST  | `/api/v1/service/orders/:id/activate` |
| GET   | `/api/v1/service/bookings`            |
| POST  | `/api/v1/service/bookings`            |
| PATCH | `/api/v1/service/bookings/:id`        |
| GET   | `/api/v1/service/visits`              |
| POST  | `/api/v1/service/visits`              |
| POST  | `/api/v1/service/agreements`          |
| GET   | `/api/v1/mp/service/orders`           |
| GET   | `/api/v1/mp/service/visits`           |

## 骑手端

| 方法 | 路径                             |
| ---- | -------------------------------- |
| GET  | `/api/v1/rider/available-orders` |
| POST | `/api/v1/orders/:id/accept`      |
| POST | `/api/v1/orders/:id/track`       |
| GET  | `/api/v1/orders/:id/tracks`      |

## 外部配送

| 方法   | 路径                                          |
| ------ | --------------------------------------------- |
| GET    | `/api/v1/delivery/providers`                  |
| POST   | `/api/v1/delivery/providers`                  |
| PATCH  | `/api/v1/delivery/providers/:id`              |
| DELETE | `/api/v1/delivery/providers/:id`              |
| POST   | `/api/v1/delivery/orders/:id/assign-provider` |
| POST   | `/api/v1/orders/:id/dispatch`                 |
| POST   | `/api/v1/delivery/callback/:providerId`       |
| GET    | `/api/v1/orders/:id/delivery-status`          |
