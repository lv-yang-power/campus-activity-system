function ok(res, data = null, status = 200) {
  return res.status(status).json({ code: 'OK', message: '成功', data });
}

function fail(res, status, code, message) {
  return res.status(status).json({ code, message, data: null });
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

module.exports = { ok, fail, asyncRoute };
