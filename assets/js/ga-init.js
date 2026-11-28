/* Google Analytics 4 (gtag.js) 초기화 — 로컬 미리보기(localhost/127.0.0.1)에서는 전송 생략 */
(function () {
  'use strict';
  var script = document.currentScript;
  var id = script && script.getAttribute('data-ga-id');
  if (!id) return;

  var host = (window.location && window.location.hostname || '').toLowerCase();
  if (!host || host === 'localhost' || host === '127.0.0.1' || host === '[::1]') return;

  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { window.dataLayer.push(arguments); };
  window.gtag('js', new Date());
  window.gtag('config', id);
})();
