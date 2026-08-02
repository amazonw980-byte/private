/**
 * Lightweight admin analytics + course management (candidate JWT with admin emails).
 */
import { Router } from 'express';
import { coursesDb } from '../courses/routes.js';

export function createAdminRouter({ requireAuth, requireAdmin }) {
  const router = Router();
  router.use(requireAuth, requireAdmin);

  router.get('/dashboard', (_req, res) => {
    const courses = coursesDb.prepare('SELECT COUNT(*) AS c FROM courses').get().c;
    const enrollments = coursesDb.prepare(`SELECT COUNT(*) AS c FROM enrollments WHERE status = 'active'`).get().c;
    const paid = coursesDb.prepare(`SELECT COUNT(*) AS c, COALESCE(SUM(amount_paise),0) AS revenue FROM payments WHERE status = 'paid'`).get();
    const pending = coursesDb.prepare(`SELECT COUNT(*) AS c FROM payments WHERE status IN ('created','pending','failed')`).get().c;
    const coupons = coursesDb.prepare(`SELECT code, used_count, max_uses FROM coupons`).all();
    const recent = coursesDb.prepare(`
      SELECT p.id, p.invoice_no, p.amount_paise, p.status, p.created_at, c.title
      FROM payments p JOIN courses c ON c.id = p.course_id
      ORDER BY p.id DESC LIMIT 12
    `).all();
    const popular = coursesDb.prepare(`
      SELECT c.title, COUNT(e.id) AS sales FROM enrollments e
      JOIN courses c ON c.id = e.course_id GROUP BY c.id ORDER BY sales DESC LIMIT 5
    `).all();
    res.json({
      stats: {
        courses,
        active_enrollments: enrollments,
        payments_paid: paid.c,
        revenue_paise: paid.revenue,
        pending_payments: pending,
      },
      coupons,
      recent_payments: recent,
      popular_courses: popular,
    });
  });

  router.get('/courses', (_req, res) => {
    res.json({ courses: coursesDb.prepare('SELECT * FROM courses ORDER BY id DESC').all() });
  });

  router.post('/courses', (req, res) => {
    const d = req.body || {};
    if (!d.slug || !d.title) return res.status(400).json({ error: 'slug and title required' });
    try {
      const info = coursesDb.prepare(`
        INSERT INTO courses (slug, title, subtitle, description, category_id, price_paise, discount_paise, level, duration_hours, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        d.slug, d.title, d.subtitle || '', d.description || '', d.category_id || 1,
        Number(d.price_paise) || 0, Number(d.discount_paise) || 0,
        d.level || 'All levels', Number(d.duration_hours) || 0, d.status || 'draft'
      );
      res.json({ ok: true, id: info.lastInsertRowid });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.patch('/courses/:id', (req, res) => {
    const id = req.params.id;
    const d = req.body || {};
    const row = coursesDb.prepare('SELECT * FROM courses WHERE id = ?').get(id);
    if (!row) return res.status(404).json({ error: 'Not found' });
    coursesDb.prepare(`
      UPDATE courses SET title=?, subtitle=?, description=?, price_paise=?, discount_paise=?, status=?, level=?
      WHERE id=?
    `).run(
      d.title ?? row.title,
      d.subtitle ?? row.subtitle,
      d.description ?? row.description,
      d.price_paise ?? row.price_paise,
      d.discount_paise ?? row.discount_paise,
      d.status ?? row.status,
      d.level ?? row.level,
      id
    );
    res.json({ ok: true });
  });

  router.delete('/courses/:id', (req, res) => {
    coursesDb.prepare(`UPDATE courses SET status = 'archived' WHERE id = ?`).run(req.params.id);
    res.json({ ok: true });
  });

  return router;
}
