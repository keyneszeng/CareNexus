'use strict';
/**
 * 配置权逐级下发领域路由。
 * 由 core 层注入依赖；业务行为与原单体入口保持一致。
 */
module.exports = function permissionRoutes(app, ctx) {
  const {
    db,
    fmt,
    R,
    MANAGERS,
    ok,
    fail,
    auth,
    CONFIG_MODULES,
    hasConfigPerm,
    requireConfigPerm,
    requireRole,
    tenant,
    genId,
    recordAudit
  } = ctx;

  // ==================== 配置权逐级下发：平台→医院、医院→运营 ====================
  app.get('/api/v1/permissions/grants', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const u = req.user;
    const view = u.role === R.PLATFORM ? 'platform' : u.role === R.HOSPITAL ? 'hospital' : 'ops';
    const scope = u.role === R.PLATFORM ? 'ALL' : u.tenantId || '';
    const target = u.role === R.PLATFORM ? R.HOSPITAL : R.OPS;
    const rows = db
      .prepare('SELECT perm_key,read_enabled,enabled FROM permission_grants WHERE scope_tenant_id=? AND target_role=?')
      .all(scope, target);
    const map = Object.fromEntries(rows.map(r => [r.perm_key, { read: !!r.read_enabled, write: !!r.enabled }]));
    ok(res, {
      view,
      scope,
      target,
      modules: CONFIG_MODULES.map(m => ({
        key: m.key,
        label: m.label,
        readEnabled: !!map[m.key]?.read,
        writeEnabled: !!map[m.key]?.write
      })),
      canManage: hasConfigPerm(u, 'grantManage')
    });
  });

  app.patch(
    '/api/v1/permissions/grants',
    auth,
    tenant,
    requireRole(R.PLATFORM, R.HOSPITAL),
    requireConfigPerm('grantManage'),
    (req, res) => {
      const u = req.user;
      if (u.role === R.OPS) return fail(res, '运营管理员无权配置权限下发', 403);
      const scope = u.role === R.PLATFORM ? 'ALL' : u.tenantId || '';
      if (!scope || (u.role !== R.PLATFORM && scope === 'ALL')) return fail(res, '请先选择具体租户');
      const target = u.role === R.PLATFORM ? R.HOSPITAL : R.OPS;
      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      const tx = db.transaction(() => {
        items.forEach(it => {
          const key = String(it?.key || '');
          if (!CONFIG_MODULES.some(m => m.key === key)) return;
          const read = it.read ? 1 : 0,
            write = it.write ? 1 : 0;
          const exists = db
            .prepare('SELECT id FROM permission_grants WHERE scope_tenant_id=? AND target_role=? AND perm_key=?')
            .get(scope, target, key);
          if (exists) {
            db.prepare('UPDATE permission_grants SET read_enabled=?,enabled=?,granted_by=?,granted_at=? WHERE id=?').run(
              read,
              write,
              u.id,
              fmt(new Date()),
              exists.id
            );
          } else {
            db.prepare(
              `INSERT INTO permission_grants (id,scope_tenant_id,target_role,perm_key,read_enabled,enabled,granted_by,granted_at)
          VALUES (?,?,?,?,?,?,?,?)`
            ).run(genId('pg_'), scope, target, key, read, write, u.id, fmt(new Date()));
          }
        });
      });
      tx();
      recordAudit(req, 'permission_grant_update', 'permission', scope + ':' + target, `更新 ${items.length} 项权限下发（读/写）`);
      ok(res, { updated: items.length });
    }
  );
};
