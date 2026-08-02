/**
 * IndusCadre frontend config — used when frontend and backend are hosted separately.
 *
 * Local (same origin): leave API_BASE empty → requests go to /api/...
 * Split deploy: set API_BASE to your backend URL (no trailing slash), e.g.
 *   https://induscadre-api.onrender.com
 *
 * Override without editing code:
 *   localStorage.setItem('ic_api_base', 'https://your-api.onrender.com')
 * Or add before this script:
 *   <script>window.IC_CONFIG = { API_BASE: 'https://...' }</script>
 */
(function (w) {
  var fromStorage = '';
  try { fromStorage = localStorage.getItem('ic_api_base') || ''; } catch (e) {}

  var params = {};
  try {
    params = Object.fromEntries(new URLSearchParams(w.location.search).entries());
  } catch (e) {}

  if (params.api_base) {
    try { localStorage.setItem('ic_api_base', params.api_base.replace(/\/$/, '')); } catch (e) {}
    fromStorage = params.api_base.replace(/\/$/, '');
  }

  var cfg = Object.assign(
    { API_BASE: '' },
    w.IC_CONFIG || {},
    fromStorage ? { API_BASE: fromStorage.replace(/\/$/, '') } : {}
  );

  w.IC_CONFIG = cfg;

  w.icApiUrl = function (path) {
    var base = (w.IC_CONFIG && w.IC_CONFIG.API_BASE) || '';
    if (!path) return base;
    if (/^https?:\/\//i.test(path)) return path;
    return base + (path.charAt(0) === '/' ? path : '/' + path);
  };

  w.icApiFetch = function (path, opts) {
    return fetch(w.icApiUrl(path), opts || {});
  };
})(window);
