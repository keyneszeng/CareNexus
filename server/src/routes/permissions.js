'use strict';
/**
 * 配置权逐级下发领域路由。
 * 上级管理员先选定具体下级管理员，再逐项下发读 / 写权限；
 * 角色级配置为默认值，指定到人的配置优先。由 core 层注入依赖。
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
    hasPerm,
    hasConfigPerm,
    requireConfigPerm,
    requireRole,
    tenant,
    genId,
    recordAudit
  } = ctx;

  const staffSelect = `SELECT s.id,s.name,s.phone,s.role,s.status,
    s.tenant_id tenantId,t.name tenantName
    FROM staff s LEFT JOIN tenants t ON t.id=s.tenant_id`;

  // 医院管理员专属模块：院区规划、员工白名单、权限下发、多商户财务结算、操作审计不可转授给运营管理员
  const HOSPITAL_ONLY_MODULES = new Set(['campusManage', 'whitelist', 'grantManage', 'merchants', 'audit']);

  // 当前管理员可给哪些下级管理员下发权限
  function manageableTargets(u) {
    if (u.role === R.PLATFORM)
      return db
        .prepare(`${staffSelect} WHERE s.role=? AND s.status='active' ORDER BY s.tenant_id,s.created_at`)
        .all(R.HOSPITAL);
    if (u.role === R.HOSPITAL)
      return db
        .prepare(`${staffSelect} WHERE s.role=? AND s.tenant_id=? AND s.status='active' ORDER BY s.created_at`)
        .all(R.OPS, u.tenantId);
    return [];
  }

  function findManageableTarget(u, id) {
    if (!id) return null;
    return manageableTargets(u).find(s => s.id === id) || null;
  }

  // ==================== 配置权逐级下发：先选下级管理员，再勾权限 ====================
  app.get('/api/v1/permissions/grants', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const u = req.user;
    const view = u.role === R.PLATFORM ? 'platform' : u.role === R.HOSPITAL ? 'hospital' : 'ops';
    const scope = u.role === R.PLATFORM ? 'ALL' : u.tenantId || '';
    const target = u.role === R.PLATFORM ? R.HOSPITAL : R.OPS;
    const targets = manageableTargets(u);
    const selected = findManageableTarget(u, String(req.query.targetId || ''));
    const targetRoleRows = db
      .prepare('SELECT perm_key,read_enabled,enabled FROM permission_grants WHERE scope_tenant_id=? AND target_role=?')
      .all(scope, target);
    const roleMap = Object.fromEntries(
      targetRoleRows.map(r => [r.perm_key, { read: !!r.read_enabled, write: !!r.enabled }])
    );
    const personalRows = selected
      ? db
          .prepare('SELECT perm_key,read_enabled,enabled FROM staff_permission_grants WHERE staff_id=?')
          .all(selected.id)
      : [];
    const personalMap = Object.fromEntries(
      personalRows.map(r => [r.perm_key, { read: !!r.read_enabled, write: !!r.enabled }])
    );
    const map = { ...roleMap, ...personalMap };
    const visibleModules = u.role === R.HOSPITAL
      ? CONFIG_MODULES.filter(m => !HOSPITAL_ONLY_MODULES.has(m.key))
      : CONFIG_MODULES;
    ok(res, {
      view,
      scope,
      target,
      targets,
      targetId: selected?.id || '',
      targetName: selected?.name || '',
      modules: visibleModules.map(m => ({
        key: m.key,
        label: m.label,
        readEnabled: !!map[m.key]?.read,
        writeEnabled: !!map[m.key]?.write,
        inherited: !personalMap[m.key],
        grantableRead: u.role === R.PLATFORM || hasPerm(u, m.key, 'read'),
        grantableWrite: u.role === R.PLATFORM || hasPerm(u, m.key, 'write')
      })),
      canManage: hasConfigPerm(u, 'grantManage') && !!selected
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
      const targetId = String(req.body?.targetId || '');
      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      const valid = items.filter(it => CONFIG_MODULES.some(m => m.key === String(it?.key || '')));
      if (u.role === R.HOSPITAL) {
        for (const it of valid) {
          const key = String(it.key);
          const wantRead = !!it.read;
          const wantWrite = !!it.write;
          if ((wantRead || wantWrite) && HOSPITAL_ONLY_MODULES.has(key)) {
            return fail(res, `模块【${key}】仅限医院管理员管理，不可下发给运营管理员`, 403);
          }
          if (wantRead && !hasPerm(u, key, 'read')) {
            return fail(res, `不能越权下发自身未拥有的读权限（${key}）`, 403);
          }
          if (wantWrite && !hasPerm(u, key, 'write')) {
            return fail(res, `不能越权下发自身未拥有的写权限（${key}）`, 403);
          }
        }
      }

      // 指定到人：上级管理员勾选具体下级管理员后写入个人授权
      if (targetId) {
        const s = findManageableTarget(u, targetId);
        if (!s) return fail(res, '只能给本角色管辖的下级管理员下发权限', 403);
        const tx = db.transaction(() => {
          valid.forEach(it => {
            const key = String(it.key);
            const read = it.read ? 1 : 0,
              write = it.write ? 1 : 0;
            const exists = db
              .prepare('SELECT id FROM staff_permission_grants WHERE staff_id=? AND perm_key=?')
              .get(s.id, key);
            if (exists) {
              db.prepare('UPDATE staff_permission_grants SET read_enabled=?,enabled=?,granted_by=?,granted_at=? WHERE id=?').run(
                read,
                write,
                u.id,
                fmt(new Date()),
                exists.id
              );
            } else {
              db.prepare(
                `INSERT INTO staff_permission_grants (id,staff_id,perm_key,read_enabled,enabled,granted_by,granted_at)
                VALUES (?,?,?,?,?,?,?)`
              ).run(genId('spg_'), s.id, key, read, write, u.id, fmt(new Date()));
            }
          });
        });
        tx();
        recordAudit(req, 'permission_grant_update', 'permission', `staff:${s.id}:${s.name}`, `更新 ${valid.length} 项指定到人的权限（读/写）`);
        return ok(res, { updated: valid.length, targetId: s.id });
      }

      // 兼容旧调用：未指定员工时仍更新角色级默认配置
      const scope = u.role === R.PLATFORM ? 'ALL' : u.tenantId || '';
      if (!scope || (u.role !== R.PLATFORM && scope === 'ALL')) return fail(res, '请先选择具体租户');
      const target = u.role === R.PLATFORM ? R.HOSPITAL : R.OPS;
      const tx = db.transaction(() => {
        valid.forEach(it => {
          const key = String(it.key);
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
      recordAudit(req, 'permission_grant_update', 'permission', scope + ':' + target, `更新 ${valid.length} 项角色级默认权限（读/写）`);
      ok(res, { updated: valid.length });
    }
  );
};
