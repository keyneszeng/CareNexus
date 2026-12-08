'use strict';
/**
 * PRD v1.3 媒体素材库（4.15 FR-CNT-001~003）
 * - 集中上传与分类管理（商品主图/轮播图/分类图标/公告图）
 * - 删除前引用校验（被商品或店面配置引用时拦截防误删）
 */
module.exports = function mediaRoutes(app, ctx) {
  const {
    db,
    fmt,
    crypto,
    fs,
    path,
    UPLOAD_DIR,
    MANAGERS,
    ok,
    fail,
    auth,
    requireRole,
    tenant,
    tenantClause,
    genId,
    recordAudit,
    camel
  } = ctx;

  app.get('/api/v1/media/assets', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const tc = tenantClause(req.tid);
    let sql = `SELECT * FROM media_assets WHERE 1=1 ${tc.sql}`;
    const args = [...tc.args];
    if (req.query.category && req.query.category !== 'all') {
      sql += ' AND category=?';
      args.push(String(req.query.category));
    }
    const q = String(req.query.keyword || '').trim().toLowerCase();
    let list = db.prepare(sql + ' ORDER BY created_at DESC').all(...args).map(camel);
    if (q) list = list.filter(a => a.name.toLowerCase().includes(q) || a.url.toLowerCase().includes(q));
    ok(res, list);
  });

  app.post('/api/v1/media/assets', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    if (req.tid === 'ALL') return fail(res, '请先选择具体租户');
    const b = req.body || {};
    const name = String(b.name || '').trim() || `素材_${Date.now()}`;
    const category = String(b.category || 'goods').trim();
    const data = String(b.data || '');
    const m = data.match(/^data:image\/(jpeg|jpg|png|webp|gif);base64,([\s\S]+)$/i);
    if (!m) return fail(res, '仅支持 JPG / PNG / WebP / GIF 图片');
    const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length) return fail(res, '图片内容为空');
    if (buf.length > 2 * 1024 * 1024) return fail(res, '单张图片不能超过 2MB');
    const file = `media_${req.tid}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
    fs.writeFileSync(path.join(UPLOAD_DIR, file), buf);
    const baseUrl = (req.protocol || 'http') + '://' + (req.get('host') || '127.0.0.1:8090');
    const url = baseUrl + '/uploads/' + file;
    const id = genId('med_');
    db.prepare(
      `INSERT INTO media_assets (id,tenant_id,name,category,url,size_bytes,mime_type,uploaded_by,created_at)
       VALUES (?,?,?,?,?,?,?,?,?)`
    ).run(id, req.tid, name, category, url, buf.length, `image/${ext === 'jpg' ? 'jpeg' : ext}`, req.user.name || 'system', fmt(new Date()));
    recordAudit(req, 'media_upload', 'media_asset', id, `上传素材「${name}」（${category}，${buf.length} 字节）`);
    ok(res, { id, name, category, url, sizeBytes: buf.length });
  });

  app.delete('/api/v1/media/assets/:id', auth, tenant, requireRole(...MANAGERS), (req, res) => {
    const asset = db.prepare('SELECT * FROM media_assets WHERE id=?').get(req.params.id);
    if (!asset || (req.tid !== 'ALL' && asset.tenant_id !== req.tid)) return fail(res, '素材不存在', 404);
    // FR-CNT-002：删除前校验是否被商品或店面配置引用
    const prodRefs = db
      .prepare('SELECT id, name FROM products WHERE tenant_id=? AND image_url LIKE ?')
      .all(asset.tenant_id, `%${asset.url}%`);
    if (prodRefs.length) {
      return fail(res, `该素材正被商品引用（${prodRefs.map(p => p.name).slice(0, 3).join('、')}），请先替换后再删除`, 400);
    }
    const sfRefs = db
      .prepare(
        `SELECT id, store_name FROM storefront_configs WHERE tenant_id=? AND (logo_url LIKE ? OR banner_image LIKE ? OR categories_json LIKE ?)`
      )
      .all(asset.tenant_id, `%${asset.url}%`, `%${asset.url}%`, `%${asset.url}%`);
    if (sfRefs.length) {
      return fail(res, `该素材正被小程序店面配置引用（${sfRefs[0].store_name || sfRefs[0].id}），请先移除引用后再删除`, 400);
    }
    const schemaRefs = db
      .prepare('SELECT id,name FROM page_schemas WHERE tenant_id=? AND (config_json LIKE ? OR schema_json LIKE ?)')
      .all(asset.tenant_id, `%${asset.url}%`, `%${asset.url}%`);
    if (schemaRefs.length) {
      return fail(res, `该素材正被统一店面装修方案引用（${schemaRefs[0].name || schemaRefs[0].id}），请先移除引用后再删除`, 400);
    }
    db.prepare('DELETE FROM media_assets WHERE id=?').run(asset.id);
    const fname = asset.url.split('/uploads/')[1];
    if (fname) {
      const fp = path.join(UPLOAD_DIR, path.basename(fname));
      if (fs.existsSync(fp)) {
        try {
          fs.unlinkSync(fp);
        } catch {}
      }
    }
    recordAudit(req, 'media_delete', 'media_asset', asset.id, `删除素材「${asset.name}」`);
    ok(res, { deleted: true });
  });
};
