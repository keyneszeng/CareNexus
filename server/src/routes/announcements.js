'use strict';
/**
 * PRD v1.3 事务性公告管理（4.18 FR-NTC-001~002）
 * - 停诊/配送调整/极端天气公告，支持按院区定时投放与顶部条/弹窗模式
 * - 小程序端拉取有效公告接口
 */
module.exports = function announcementRoutes(app, ctx) {
  const { db, fmt, MANAGERS, ok, fail, auth, requireRole, tenant, tenantClause, genId, recordAudit, camel } = ctx;

  app.get('/api/v1/announcements', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid, 'a');
    const rows = db
      .prepare(
        `SELECT a.*, c.name campus_name FROM announcements a
         LEFT JOIN campuses c ON c.id=a.campus_id
         WHERE 1=1 ${tc.sql} ORDER BY a.created_at DESC`
      )
      .all(...tc.args)
      .map(camel);
    ok(res, rows);
  });

  app.post('/api/v1/announcements', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const title = String(b.title || '').trim();
    const content = String(b.content || '').trim();
    if (!title || !content) return fail(res, '请填写公告标题与正文内容');
    const id = genId('ann_');
    const level = ['normal', 'important', 'urgent'].includes(b.level) ? b.level : 'normal';
    const displayMode = ['bar', 'popup'].includes(b.displayMode) ? b.displayMode : 'bar';
    db.prepare(
      `INSERT INTO announcements
       (id,tenant_id,campus_id,title,content,level,display_mode,start_at,end_at,status,created_by,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,'active',?,?)`
    ).run(
      id,
      req.tid,
      String(b.campusId || ''),
      title,
      content,
      level,
      displayMode,
      String(b.startAt || ''),
      String(b.endAt || ''),
      req.user.name || 'system',
      fmt(new Date())
    );
    recordAudit(req, 'announcement_create', 'announcement', id, `发布公告「${title}」（${displayMode}）`);
    ok(res, { id });
  });

  app.patch('/api/v1/announcements/:id', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const row = db.prepare('SELECT * FROM announcements WHERE id=?').get(req.params.id);
    if (!row || (req.tid !== 'ALL' && row.tenant_id !== req.tid)) return fail(res, '公告不存在', 404);
    const b = req.body || {};
    const status = ['active', 'inactive'].includes(b.status) ? b.status : row.status;
    db.prepare(
      `UPDATE announcements SET campus_id=?, title=?, content=?, level=?, display_mode=?, start_at=?, end_at=?, status=? WHERE id=?`
    ).run(
      b.campusId !== undefined ? String(b.campusId) : row.campus_id,
      b.title ? String(b.title).trim() : row.title,
      b.content ? String(b.content).trim() : row.content,
      ['normal', 'important', 'urgent'].includes(b.level) ? b.level : row.level,
      ['bar', 'popup'].includes(b.displayMode) ? b.displayMode : row.display_mode,
      b.startAt !== undefined ? String(b.startAt) : row.start_at,
      b.endAt !== undefined ? String(b.endAt) : row.end_at,
      status,
      row.id
    );
    recordAudit(req, 'announcement_update', 'announcement', row.id, `更新公告「${row.title}」状态→${status}`);
    ok(res, { id: row.id, status });
  });

  app.delete('/api/v1/announcements/:id', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const row = db.prepare('SELECT * FROM announcements WHERE id=?').get(req.params.id);
    if (!row || (req.tid !== 'ALL' && row.tenant_id !== req.tid)) return fail(res, '公告不存在', 404);
    db.prepare('DELETE FROM announcements WHERE id=?').run(row.id);
    recordAudit(req, 'announcement_delete', 'announcement', row.id, `删除公告「${row.title}」`);
    ok(res, { deleted: true });
  });

  // 小程序端按租户 + 院区拉取当前生效公告
  app.get('/api/v1/mp/announcements', (req, res) => {
    const appid = String(req.query.appid || '');
    const campusId = String(req.query.campusId || '');
    const t = db.prepare('SELECT id FROM tenants WHERE appid=? AND status=1').get(appid);
    if (!t) return ok(res, []);
    const now = fmt(new Date());
    const rows = db
      .prepare(
        `SELECT * FROM announcements
         WHERE tenant_id=? AND status='active' AND (campus_id='' OR campus_id=?)
         AND (start_at='' OR start_at<=?) AND (end_at='' OR end_at>=?)
         ORDER BY created_at DESC`
      )
      .all(t.id, campusId, now, now)
      .map(camel);
    ok(res, rows);
  });
};
