/**
 * GET /api/admin/login-log?uid=&from=YYYY-MM-DD&to=YYYY-MM-DD&page=&perPage=
 * Member portal logins, newest first (V053). Administrator and BOD only: rows carry IP
 * addresses and browser strings, which cashiers do not need.
 */
const express = require('express');
const router = express.Router();
const { adminAuth, adminRights } = require('../../middleware/auth');
const { listMemberLogins } = require('../../services/loginLog');

router.get('/', adminAuth, adminRights([1, 3]), async (req, res) => {
  try {
    const result = await listMemberLogins({
      uid: req.query.uid,
      from: req.query.from,
      to: req.query.to,
      page: req.query.page,
      perPage: req.query.perPage,
    });
    return res.json({ success: true, ...result });
  } catch (error) {
    if (error?.status === 400) return res.status(400).json({ success: false, error: error.message });
    if (error?.code === 'ER_NO_SUCH_TABLE') {
      return res.status(503).json({ success: false, error: 'Login log is not ready. Please run database migrations.', code: 'SCHEMA_NOT_READY' });
    }
    console.error('[Admin Login Log] list error:', error?.code || error?.message);
    return res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

module.exports = router;
