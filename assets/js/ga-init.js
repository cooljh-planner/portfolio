/* ==========================================================================
   ga-init.js  -  Google Analytics 4 초기화, 유입/SNS/인앱브라우저 판별 및 행동 로그
   --------------------------------------------------------------------------
   - 로컬 미리보기(localhost / 127.0.0.1 / [::1])에서는 GA4로 데이터를 전송하지 않으며,
     window.portfolioAnalytics / window.portfolioTrack 만 로컬 테스트용으로 활성화됩니다.
   - 프로덕션 환경에서 ?ga_debug=1 로 접속하면 GA4 DebugView 및 콘솔 디버그 로그가 켜집니다.
   - _layouts/slides.html 의 엄격한 CSP(script-src 'self')와 호환되는 순수 ES5 자바스크립트입니다.
   ========================================================================== */
(function (root) {
  'use strict';

  var SESSION_KEY = 'portfolio_ga_session_v1';
  var FIRST_TOUCH_KEY = 'portfolio_ga_first_touch_v1';
  var DEBUG_KEY = 'portfolio_ga_debug';
  var RETURNING_GAP_MS = 30 * 60 * 1000;

  /* ---------------------------------------------------------------- 공통 유틸 */
  function truncate(str, maxLen) {
    var limit = maxLen || 100;
    var s = String(str == null ? '' : str).replace(/\s+/g, ' ').trim();
    return s.length > limit ? s.slice(0, limit) : s;
  }

  function sanitizeText(str, maxLen) {
    var s = truncate(str, maxLen || 60);
    if (!s) return '';
    if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(s)) {
      return '[redacted]';
    }
    return s;
  }

  function matchDomain(host, ruleDomain) {
    if (!host || !ruleDomain) return false;
    var h = String(host).toLowerCase().replace(/:\d+$/, '');
    var d = String(ruleDomain).toLowerCase();
    if (h === d) return true;
    return h.length > d.length && h.slice(-d.length - 1) === '.' + d;
  }

  function stripWww(host) {
    return String(host || '').toLowerCase().replace(/^www\./, '');
  }

  function isLocalHost(host) {
    var h = String(host || '').toLowerCase();
    return !h || h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
  }

  function parseQuery(searchStr) {
    var out = {};
    var raw = String(searchStr || '').replace(/^\?/, '');
    if (!raw) return out;
    var parts = raw.split('&');
    for (var i = 0; i < parts.length; i++) {
      if (!parts[i]) continue;
      var eq = parts[i].indexOf('=');
      var k = eq >= 0 ? parts[i].slice(0, eq) : parts[i];
      var v = eq >= 0 ? parts[i].slice(eq + 1) : '';
      try {
        k = decodeURIComponent(k.replace(/\+/g, ' '));
        v = decodeURIComponent(v.replace(/\+/g, ' '));
      } catch (e) { /* 잘못된 인코딩은 원문 유지 */ }
      if (k) out[k] = v;
    }
    return out;
  }

  function parseUrlParts(rawUrl) {
    var s = String(rawUrl || '').trim();
    var res = { href: s, hostname: '', pathname: '/', search: '', params: {} };
    if (!s) return res;
    try {
      var u = new URL(s);
      res.hostname = (u.hostname || '').toLowerCase();
      res.pathname = u.pathname || '/';
      res.search = u.search || '';
      res.params = parseQuery(res.search);
      return res;
    } catch (e) {
      // 구형 WebView 또는 상대 경로 대비 폴백 파싱
      var m = /^(?:https?:\/\/([^\/?#]+))?([^?#]*)(\?[^#]*)?/i.exec(s);
      if (m) {
        res.hostname = String(m[1] || '').toLowerCase().replace(/:\d+$/, '');
        res.pathname = m[2] || '/';
        res.search = m[3] || '';
        res.params = parseQuery(res.search);
      }
      return res;
    }
  }

  function parseReferrer(ref) {
    var raw = String(ref || '').trim();
    if (!raw) {
      return { domain: '', path: '', rawHost: '', isAndroidApp: false };
    }
    var appMatch = /^android-app:\/\/([^\/?#]+)(\/[^?#]*)?/i.exec(raw);
    if (appMatch) {
      var pkg = String(appMatch[1] || '').toLowerCase();
      return {
        domain: pkg,
        path: truncate(appMatch[2] || '/', 100),
        rawHost: pkg,
        isAndroidApp: true
      };
    }
    var parsed = parseUrlParts(raw);
    var rawHost = parsed.hostname || '';
    return {
      domain: stripWww(rawHost),
      path: truncate(parsed.pathname || '/', 100),
      rawHost: rawHost,
      isAndroidApp: false
    };
  }

  function detectDeviceType(ua) {
    var s = String(ua || '');
    if (/iPad|Tablet|PlayBook|Silk|(?:Android(?!.*Mobile))/i.test(s)) return 'tablet';
    if (/Mobile|iPhone|iPod|Android|BlackBerry|IEMobile|Opera Mini|KAKAOTALK|Instagram|FBAN|FBAV|LinkedInApp/i.test(s)) return 'mobile';
    return 'desktop';
  }

  /* ---------------------------------------------------------------- 1. 인앱 브라우저 판별 */
  function detectInAppBrowser(ua) {
    var s = String(ua || '');
    if (!s) return { app: 'none', channel: '', source: '' };

    // Meta 계열 중 구체적인 앱(Instagram/Threads/Messenger)을 일반 FB WebView보다 먼저 판별
    if (/KAKAOTALK/i.test(s)) {
      return { app: 'kakaotalk', channel: 'messenger', source: 'kakaotalk' };
    }
    if (/Instagram/i.test(s)) {
      return { app: 'instagram', channel: 'sns', source: 'instagram' };
    }
    if (/Barcelona|Threads/i.test(s)) {
      return { app: 'threads', channel: 'sns', source: 'threads' };
    }
    if (/LinkedInApp/i.test(s)) {
      return { app: 'linkedin', channel: 'sns', source: 'linkedin' };
    }
    if (
      /(?:Orca-Android|FBAN\/Messenger|FB_IAB\/MESSENGER|MessengerForiOS|MessengerLite|\bMessenger\/)/i.test(s) ||
      (/(?:FBAN|FBAV|FB_IAB|FBIOS|FB4A)/i.test(s) && /LightSpeed|Messenger/i.test(s))
    ) {
      return { app: 'facebook_messenger', channel: 'messenger', source: 'facebook_messenger' };
    }
    if (/FBAN|FBAV|FB_IAB|FBIOS|FB4A/i.test(s)) {
      return { app: 'facebook', channel: 'sns', source: 'facebook' };
    }
    if (/Twitter|TwitterAndroid/i.test(s)) {
      return { app: 'x', channel: 'sns', source: 'x' };
    }
    if (/Line\//i.test(s)) {
      return { app: 'line', channel: 'messenger', source: 'line' };
    }
    if (/NAVER\(/i.test(s)) {
      return { app: 'naver_app', channel: 'community', source: 'naver_app' };
    }
    if (/DaumApps|DaumDevice/i.test(s)) {
      return { app: 'daum_app', channel: 'community', source: 'daum_app' };
    }
    if (/TeamBlind|BlindApp/i.test(s)) {
      return { app: 'blind', channel: 'career', source: 'blind' };
    }
    if (/RememberApp|dramancompany\.remember/i.test(s)) {
      return { app: 'remember', channel: 'career', source: 'remember' };
    }
    if (/Wanted(?:App|Android|iOS)?\//i.test(s)) {
      return { app: 'wanted', channel: 'career', source: 'wanted' };
    }
    if (/Slack\//i.test(s)) {
      return { app: 'slack', channel: 'messenger', source: 'slack' };
    }
    if (/Discord\//i.test(s)) {
      return { app: 'discord', channel: 'messenger', source: 'discord' };
    }
    if (/Telegram/i.test(s)) {
      return { app: 'telegram', channel: 'messenger', source: 'telegram' };
    }
    if (/WhatsApp/i.test(s)) {
      return { app: 'whatsapp', channel: 'messenger', source: 'whatsapp' };
    }
    if (/TikTok|BytedanceWebview|musical_ly/i.test(s)) {
      return { app: 'tiktok', channel: 'sns', source: 'tiktok' };
    }
    if (/Everytime/i.test(s)) {
      return { app: 'everytime', channel: 'community', source: 'everytime' };
    }
    if (/\bBAND\//i.test(s)) {
      return { app: 'naver_band', channel: 'sns', source: 'naver_band' };
    }
    return { app: 'none', channel: '', source: '' };
  }

  /* ---------------------------------------------------------------- 2. 레퍼러 규칙 테이블 */
  // 구체적인 서브도메인 규칙을 반드시 상위 도메인(naver.com, daum.net, google.*, saramin.co.kr)보다 먼저 배치
  var REFERRER_RULES = [
    // AI 검색 / 어시스턴트 (gemini.google.com 을 generic google.* 보다 먼저 평가)
    { domains: ['chatgpt.com', 'chat.openai.com'], channel: 'ai_search', source: 'chatgpt', medium: 'organic' },
    { domains: ['perplexity.ai'], channel: 'ai_search', source: 'perplexity', medium: 'organic' },
    { domains: ['claude.ai'], channel: 'ai_search', source: 'claude', medium: 'organic' },
    { domains: ['gemini.google.com'], channel: 'ai_search', source: 'gemini', medium: 'organic' },
    { domains: ['copilot.microsoft.com'], channel: 'ai_search', source: 'copilot', medium: 'organic' },
    { domains: ['wrtn.ai'], channel: 'ai_search', source: 'wrtn', medium: 'organic' },

    // 이메일 (mail.google.com / mail.naver.com / mail.daum.net 선행)
    { domains: ['mail.google.com'], channel: 'email', source: 'gmail', medium: 'email' },
    { domains: ['mail.naver.com'], channel: 'email', source: 'naver_mail', medium: 'email' },
    { domains: ['mail.daum.net'], channel: 'email', source: 'daum_mail', medium: 'email' },
    { domains: ['outlook.live.com', 'outlook.office.com'], channel: 'email', source: 'outlook', medium: 'email' },

    // 검색 서브도메인 & Google Workspace
    { domains: ['docs.google.com', 'drive.google.com'], channel: 'referral', source: 'google_workspace', medium: 'referral' },
    { domains: ['search.naver.com', 'm.search.naver.com', 'com.nhn.android.search'], channel: 'search', source: 'naver_search', medium: 'organic' },
    { domains: ['search.daum.net', 'm.search.daum.net'], channel: 'search', source: 'daum_search', medium: 'organic' },

    // SNS
    { domains: ['linkedin.com', 'lnkd.in', 'com.linkedin.android'], channel: 'sns', source: 'linkedin', medium: 'social' },
    { domains: ['instagram.com', 'com.instagram.android'], channel: 'sns', source: 'instagram', medium: 'social' },
    { domains: ['threads.net', 'threads.com', 'com.instagram.barcelona'], channel: 'sns', source: 'threads', medium: 'social' },
    { domains: ['x.com', 'twitter.com', 't.co', 'com.twitter.android'], channel: 'sns', source: 'x', medium: 'social' },
    { domains: ['facebook.com', 'fb.com', 'fb.me', 'com.facebook.katana', 'com.facebook.lite'], channel: 'sns', source: 'facebook', medium: 'social' },
    { domains: ['youtube.com', 'youtu.be', 'com.google.android.youtube'], channel: 'sns', source: 'youtube', medium: 'social' },
    { domains: ['tiktok.com'], channel: 'sns', source: 'tiktok', medium: 'social' },
    { domains: ['bsky.app'], channel: 'sns', source: 'bluesky', medium: 'social' },
    { domains: ['reddit.com'], channel: 'sns', source: 'reddit', medium: 'social' },
    { domains: ['pinterest.com', 'pin.it'], channel: 'sns', source: 'pinterest', medium: 'social' },
    { domains: ['story.kakao.com'], channel: 'sns', source: 'kakaostory', medium: 'social' },
    { domains: ['band.us'], channel: 'sns', source: 'naver_band', medium: 'social' },
    { domains: ['mastodon.social'], channel: 'sns', source: 'mastodon', medium: 'social' },

    // 메신저
    { domains: ['talk.kakao.com', 'pf.kakao.com', 'open.kakao.com', 'com.kakao.talk'], channel: 'messenger', source: 'kakaotalk', medium: 'messenger' },
    { domains: ['messenger.com', 'com.facebook.orca'], channel: 'messenger', source: 'facebook_messenger', medium: 'messenger' },
    { domains: ['line.me', 'jp.naver.line.android'], channel: 'messenger', source: 'line', medium: 'messenger' },
    { domains: ['slack.com', 'com.slack'], channel: 'messenger', source: 'slack', medium: 'messenger' },
    { domains: ['discord.com', 'discordapp.com', 'com.discord'], channel: 'messenger', source: 'discord', medium: 'messenger' },
    { domains: ['t.me', 'telegram.org', 'org.telegram.messenger'], channel: 'messenger', source: 'telegram', medium: 'messenger' },
    { domains: ['whatsapp.com', 'wa.me', 'com.whatsapp'], channel: 'messenger', source: 'whatsapp', medium: 'messenger' },
    { domains: ['teams.microsoft.com', 'teams.live.com'], channel: 'messenger', source: 'ms_teams', medium: 'messenger' },

    // 국내 커리어 플랫폼 (jumpit.saramin.co.kr 을 saramin.co.kr 보다 먼저 평가)
    { domains: ['teamblind.com', 'com.teamblind.blind'], channel: 'career', source: 'blind', medium: 'referral' },
    { domains: ['rememberapp.co.kr', 'kr.co.dramancompany.remember'], channel: 'career', source: 'remember', medium: 'referral' },
    { domains: ['wanted.co.kr', 'com.wanted.android.wanted'], channel: 'career', source: 'wanted', medium: 'referral' },
    { domains: ['rocketpunch.com'], channel: 'career', source: 'rocketpunch', medium: 'referral' },
    { domains: ['jumpit.saramin.co.kr', 'jumpit.co.kr'], channel: 'career', source: 'jumpit', medium: 'referral' },
    { domains: ['saramin.co.kr'], channel: 'career', source: 'saramin', medium: 'referral' },
    { domains: ['jobkorea.co.kr'], channel: 'career', source: 'jobkorea', medium: 'referral' },
    { domains: ['rallit.com'], channel: 'career', source: 'rallit', medium: 'referral' },
    { domains: ['groupby.kr'], channel: 'career', source: 'groupby', medium: 'referral' },
    { domains: ['jobplanet.co.kr'], channel: 'career', source: 'jobplanet', medium: 'referral' },
    { domains: ['catch.co.kr'], channel: 'career', source: 'catch', medium: 'referral' },
    { domains: ['jasoseol.com'], channel: 'career', source: 'jasoseol', medium: 'referral' },
    { domains: ['careerly.co.kr'], channel: 'career', source: 'careerly', medium: 'referral' },
    { domains: ['programmers.co.kr'], channel: 'career', source: 'programmers', medium: 'referral' },
    { domains: ['incruit.com'], channel: 'career', source: 'incruit', medium: 'referral' },

    // 국내 IT · 콘텐츠 커뮤니티
    { domains: ['disquiet.io'], channel: 'community', source: 'disquiet', medium: 'referral' },
    { domains: ['hada.io'], channel: 'community', source: 'geeknews', medium: 'referral' },
    { domains: ['velog.io'], channel: 'community', source: 'velog', medium: 'referral' },
    { domains: ['brunch.co.kr'], channel: 'community', source: 'brunch', medium: 'referral' },
    { domains: ['tistory.com'], channel: 'community', source: 'tistory', medium: 'referral' },
    { domains: ['blog.naver.com', 'm.blog.naver.com', 'post.naver.com', 'in.naver.com', 'naver.me'], channel: 'community', source: 'naver_blog', medium: 'referral' },
    { domains: ['cafe.naver.com', 'm.cafe.naver.com'], channel: 'community', source: 'naver_cafe', medium: 'referral' },
    { domains: ['kin.naver.com'], channel: 'community', source: 'naver_kin', medium: 'referral' },
    { domains: ['cafe.daum.net', 'm.cafe.daum.net'], channel: 'community', source: 'daum_cafe', medium: 'referral' },
    { domains: ['surfit.io'], channel: 'community', source: 'surfit', medium: 'referral' },
    { domains: ['yozm.wishket.com'], channel: 'community', source: 'yozm', medium: 'referral' },
    { domains: ['okky.kr'], channel: 'community', source: 'okky', medium: 'referral' },
    { domains: ['eopla.net', 'eoplanet.io'], channel: 'community', source: 'eo', medium: 'referral' },
    { domains: ['inflearn.com'], channel: 'community', source: 'inflearn', medium: 'referral' },
    { domains: ['medium.com'], channel: 'community', source: 'medium', medium: 'referral' },
    { domains: ['substack.com'], channel: 'community', source: 'substack', medium: 'referral' },
    { domains: ['notion.so', 'notion.site'], channel: 'community', source: 'notion', medium: 'referral' },
    { domains: ['clien.net'], channel: 'community', source: 'clien', medium: 'referral' },
    { domains: ['fmkorea.com'], channel: 'community', source: 'fmkorea', medium: 'referral' },
    { domains: ['dcinside.com'], channel: 'community', source: 'dcinside', medium: 'referral' },
    { domains: ['ruliweb.com'], channel: 'community', source: 'ruliweb', medium: 'referral' },
    { domains: ['ppomppu.co.kr'], channel: 'community', source: 'ppomppu', medium: 'referral' },
    { domains: ['everytime.kr'], channel: 'community', source: 'everytime', medium: 'referral' },

    // 개발자 플랫폼
    { domains: ['github.com'], channel: 'developer', source: 'github', medium: 'referral' },
    { domains: ['gitlab.com'], channel: 'developer', source: 'gitlab', medium: 'referral' },
    { domains: ['stackoverflow.com'], channel: 'developer', source: 'stackoverflow', medium: 'referral' },
    { domains: ['dev.to'], channel: 'developer', source: 'devto', medium: 'referral' },
    { domains: ['news.ycombinator.com'], channel: 'developer', source: 'hackernews', medium: 'referral' },

    // 검색엔진 (일반 google.* 포함)
    { domains: ['com.google.android.googlequicksearchbox'], channel: 'search', source: 'google', medium: 'organic' },
    { domains: ['bing.com'], channel: 'search', source: 'bing', medium: 'organic' },
    { domains: ['duckduckgo.com'], channel: 'search', source: 'duckduckgo', medium: 'organic' },
    { domains: ['search.yahoo.com'], channel: 'search', source: 'yahoo', medium: 'organic' },
    { domains: ['search.zum.com', 'zum.com'], channel: 'search', source: 'zum', medium: 'organic' },
    { domains: ['search.nate.com'], channel: 'search', source: 'nate', medium: 'organic' }
  ];

  var KNOWN_SOURCE_CHANNELS = {};
  (function buildSourceChannelMap() {
    for (var i = 0; i < REFERRER_RULES.length; i++) {
      KNOWN_SOURCE_CHANNELS[REFERRER_RULES[i].source] = {
        channel: REFERRER_RULES[i].channel,
        medium: REFERRER_RULES[i].medium
      };
    }
    KNOWN_SOURCE_CHANNELS.kakaotalk = { channel: 'messenger', medium: 'messenger' };
    KNOWN_SOURCE_CHANNELS.facebook_messenger = { channel: 'messenger', medium: 'messenger' };
    KNOWN_SOURCE_CHANNELS.naver_app = { channel: 'community', medium: 'in_app' };
    KNOWN_SOURCE_CHANNELS.daum_app = { channel: 'community', medium: 'in_app' };
    KNOWN_SOURCE_CHANNELS.google = { channel: 'search', medium: 'organic' };
    KNOWN_SOURCE_CHANNELS.naver = { channel: 'referral', medium: 'referral' };
    KNOWN_SOURCE_CHANNELS.daum = { channel: 'referral', medium: 'referral' };
  })();

  var UTM_SOURCE_ALIASES = {
    ig: 'instagram',
    insta: 'instagram',
    li: 'linkedin',
    lnkd: 'linkedin',
    kakao: 'kakaotalk',
    kt: 'kakaotalk',
    twitter: 'x',
    tco: 'x',
    fb: 'facebook',
    yt: 'youtube',
    th: 'threads',
    barcelona: 'threads',
    hada: 'geeknews',
    gh: 'github'
  };

  function normalizeUtmSource(rawSource) {
    var s = String(rawSource || '').toLowerCase().trim();
    if (!s) return '';
    return UTM_SOURCE_ALIASES[s] || s;
  }

  function inferUtmChannel(canonicalSource, rawMedium) {
    var m = String(rawMedium || '').toLowerCase().trim();
    var known = KNOWN_SOURCE_CHANNELS[canonicalSource];
    if (m) {
      if (/^(social|sns|organic_social|paid_social)$/i.test(m)) return 'sns';
      if (/^(messenger|chat|dm|im)$/i.test(m)) return 'messenger';
      if (/^(career|job|recruit|recruiting|talent)$/i.test(m)) return 'career';
      if (/^(community|forum|blog|newsletter_community)$/i.test(m)) return 'community';
      if (/^(email|mail|newsletter)$/i.test(m)) return 'email';
      if (/^(cpc|ppc|paid|paid_search|display|ad)$/i.test(m)) return 'paid';
      if (/^(pdf|resume|cv|doc|document|slide|slides)$/i.test(m)) return 'document';
      if (/^(organic|search|ai_search)$/i.test(m)) return (known && known.channel === 'ai_search') ? 'ai_search' : 'search';
      if (/^(referral|link|profile|bio)$/i.test(m)) return known ? known.channel : 'referral';
    }
    return known ? known.channel : 'campaign';
  }

  function classifyReferrer(refInfo, inAppApp) {
    var host = (refInfo && refInfo.rawHost) || '';
    if (!host) return null;

    for (var i = 0; i < REFERRER_RULES.length; i++) {
      var rule = REFERRER_RULES[i];
      for (var j = 0; j < rule.domains.length; j++) {
        if (matchDomain(host, rule.domains[j])) {
          return {
            channel: rule.channel,
            source: rule.source,
            medium: rule.medium
          };
        }
      }
    }

    // 다국가 Google 검색 도메인 (google.com, google.co.kr, google.co.jp 등)
    if (/^(?:[a-z0-9-]+\.)*google\.[a-z.]{2,}$/i.test(host)) {
      return { channel: 'search', source: 'google', medium: 'organic' };
    }

    // 일반 포털 폴백 (세부 서브도메인 평가 이후)
    if (matchDomain(host, 'naver.com')) {
      return inAppApp === 'naver_app'
        ? { channel: 'community', source: 'naver_app', medium: 'in_app' }
        : { channel: 'referral', source: 'naver', medium: 'referral' };
    }
    if (matchDomain(host, 'daum.net')) {
      return inAppApp === 'daum_app'
        ? { channel: 'community', source: 'daum_app', medium: 'in_app' }
        : { channel: 'referral', source: 'daum', medium: 'referral' };
    }

    return {
      channel: 'referral',
      source: truncate(refInfo.domain || stripWww(host), 100),
      medium: 'referral'
    };
  }

  function detectClickId(params) {
    if (!params) return null;
    if (params.igsh || params.igshid) {
      return { channel: 'sns', source: 'instagram', medium: 'social' };
    }
    if (params.li_fat_id) {
      return { channel: 'sns', source: 'linkedin', medium: 'social' };
    }
    if (params.twclid) {
      return { channel: 'sns', source: 'x', medium: 'social' };
    }
    if (params.ttclid) {
      return { channel: 'sns', source: 'tiktok', medium: 'social' };
    }
    if (params.fbclid) {
      return { channel: 'sns', source: 'facebook', medium: 'social' };
    }
    if (params.gclid || params.gbraid || params.wbraid) {
      return { channel: 'paid_search', source: 'google', medium: 'cpc' };
    }
    if (params.NaPm || params.n_media) {
      return { channel: 'search', source: 'naver', medium: params.n_media ? 'cpc' : 'organic' };
    }
    return null;
  }

  /* ---------------------------------------------------------------- 3. 통합 유입 판별 엔진 */
  function classifyTraffic(input) {
    var cfg = input || {};
    var rawUrl = cfg.url != null ? cfg.url : (typeof window !== 'undefined' && window.location ? window.location.href : '');
    var rawRef = cfg.referrer != null ? cfg.referrer : (typeof document !== 'undefined' ? document.referrer : '');
    var ua = cfg.userAgent != null ? cfg.userAgent : (typeof navigator !== 'undefined' ? navigator.userAgent : '');
    var urlParts = parseUrlParts(rawUrl);
    var curHost = String(cfg.currentHost != null ? cfg.currentHost : (urlParts.hostname || (typeof window !== 'undefined' && window.location ? window.location.hostname : ''))).toLowerCase();

    var params = urlParts.params || {};
    var inApp = detectInAppBrowser(ua);
    var refInfo = parseReferrer(rawRef);
    var isInternalRef = !!(refInfo.rawHost && curHost && !refInfo.isAndroidApp && stripWww(refInfo.rawHost) === stripWww(curHost));
    var hasExternalRef = !!(refInfo.rawHost && !isInternalRef);

    var utmSourceRaw = truncate(params.utm_source || '', 100);
    var utmMediumRaw = truncate(params.utm_medium || '', 100);
    var utmCampaignRaw = truncate(params.utm_campaign || '', 100);
    var utmContentRaw = truncate(params.utm_content || '', 100);

    var channel = 'direct';
    var source = 'direct';
    var medium = 'none';
    var method = 'direct';
    var isInternalNav = false;

    if (utmSourceRaw) {
      source = truncate(normalizeUtmSource(utmSourceRaw), 100);
      channel = inferUtmChannel(source, utmMediumRaw);
      var knownForUtm = KNOWN_SOURCE_CHANNELS[source];
      medium = utmMediumRaw
        ? utmMediumRaw.toLowerCase()
        : (knownForUtm ? knownForUtm.medium : (channel === 'sns' ? 'social' : (channel === 'document' ? 'document' : 'campaign')));
      method = inApp.app !== 'none' ? 'utm+inapp' : 'utm';
    } else if (hasExternalRef) {
      var refClass = classifyReferrer(refInfo, inApp.app);
      channel = refClass.channel;
      source = refClass.source;
      medium = refClass.medium;
      method = inApp.app !== 'none' ? 'referrer+inapp' : 'referrer';
    } else if (inApp.app !== 'none') {
      // 인스타그램/스레드/카카오톡 링크에도 fbclid 가 붙을 수 있으므로 일반 click_id 보다 먼저 판별
      channel = inApp.channel;
      source = inApp.source;
      medium = 'in_app';
      method = 'in_app_ua';
      if (isInternalRef) isInternalNav = true;
    } else {
      var clickMatch = detectClickId(params);
      if (clickMatch) {
        channel = clickMatch.channel;
        source = clickMatch.source;
        medium = clickMatch.medium;
        method = 'click_id';
      } else if (isInternalRef) {
        isInternalNav = true;
      }
    }

    return {
      traffic_channel: truncate(channel, 60),
      traffic_source: truncate(source, 100),
      traffic_medium: truncate(medium, 60),
      in_app_browser: inApp.app,
      detection_method: method,
      referrer_domain: hasExternalRef ? truncate(refInfo.domain, 100) : '',
      referrer_path: hasExternalRef ? truncate(refInfo.path, 100) : '',
      utm_source: utmSourceRaw,
      utm_medium: utmMediumRaw,
      utm_campaign: utmCampaignRaw,
      utm_content: utmContentRaw,
      landing_page: truncate(urlParts.pathname || '/', 100),
      device_type: detectDeviceType(ua),
      is_internal_nav: isInternalNav
    };
  }

  /* ---------------------------------------------------------------- 스토리지 유틸 */
  function storageGet(store, key) {
    try {
      if (!store) return null;
      return store.getItem(key);
    } catch (e) { return null; }
  }

  function storageSet(store, key, value) {
    try {
      if (!store) return;
      store.setItem(key, value);
    } catch (e) { /* 인앱 WebView / 시크릿 모드 저장 차단 시 무시 */ }
  }

  function safeJsonParse(raw) {
    if (!raw) return null;
    try { return JSON.parse(raw); } catch (e) { return null; }
  }

  /* ---------------------------------------------------------------- Node 테스트용 내보내기 */
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      classifyTraffic: classifyTraffic,
      detectInAppBrowser: detectInAppBrowser,
      classifyReferrer: classifyReferrer,
      parseReferrer: parseReferrer,
      matchDomain: matchDomain
    };
  }

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }

  /* ---------------------------------------------------------------- 4. 브라우저 런타임 초기화 */
  var script = document.currentScript;
  var gaId = script && script.getAttribute('data-ga-id');
  var pageLayout = (script && script.getAttribute('data-page-layout')) || 'page';
  var postCategory = (script && script.getAttribute('data-post-category')) || '';
  var postTitle = truncate((script && script.getAttribute('data-post-title')) || '', 100);
  var postPinned = (script && script.getAttribute('data-post-pinned')) || '';

  var host = (window.location && window.location.hostname || '').toLowerCase();
  var isProd = !isLocalHost(host);

  var currentParams = parseQuery(window.location ? window.location.search : '');
  var debugEnabled = false;
  if (currentParams.ga_debug === '1') {
    storageSet(window.sessionStorage, DEBUG_KEY, '1');
    debugEnabled = true;
  } else if (currentParams.ga_debug === '0') {
    storageSet(window.sessionStorage, DEBUG_KEY, '0');
    debugEnabled = false;
  } else {
    debugEnabled = storageGet(window.sessionStorage, DEBUG_KEY) === '1';
  }

  var now = Date.now();
  var currentClassification = classifyTraffic();
  var storedSession = safeJsonParse(storageGet(window.sessionStorage, SESSION_KEY));

  var isNewSession = false;
  var sessionAttribution;

  var isSameAsStoredExternal = !!(
    storedSession &&
    storedSession.detection_method === currentClassification.detection_method &&
    storedSession.traffic_source === currentClassification.traffic_source &&
    storedSession.referrer_domain === currentClassification.referrer_domain &&
    storedSession.utm_source === currentClassification.utm_source &&
    storedSession.utm_campaign === currentClassification.utm_campaign &&
    storedSession.in_app_browser === currentClassification.in_app_browser
  );

  var hasFreshExternalAttribution = (
    !currentClassification.is_internal_nav &&
    currentClassification.detection_method !== 'direct' &&
    !isSameAsStoredExternal
  );

  if (!storedSession || hasFreshExternalAttribution) {
    sessionAttribution = {
      traffic_channel: currentClassification.traffic_channel,
      traffic_source: currentClassification.traffic_source,
      traffic_medium: currentClassification.traffic_medium,
      in_app_browser: currentClassification.in_app_browser,
      detection_method: currentClassification.detection_method,
      referrer_domain: currentClassification.referrer_domain,
      referrer_path: currentClassification.referrer_path,
      utm_source: currentClassification.utm_source,
      utm_medium: currentClassification.utm_medium,
      utm_campaign: currentClassification.utm_campaign,
      utm_content: currentClassification.utm_content,
      landing_page: currentClassification.landing_page,
      device_type: currentClassification.device_type,
      session_started_at: now
    };
    storageSet(window.sessionStorage, SESSION_KEY, JSON.stringify(sessionAttribution));
    isNewSession = true;
  } else {
    sessionAttribution = storedSession;
    if (currentClassification.in_app_browser !== 'none' && sessionAttribution.in_app_browser === 'none') {
      sessionAttribution.in_app_browser = currentClassification.in_app_browser;
      storageSet(window.sessionStorage, SESSION_KEY, JSON.stringify(sessionAttribution));
    }
    isNewSession = false;
  }

  // First-Touch 귀속 보존 (localStorage)
  var storedFirstTouch = safeJsonParse(storageGet(window.localStorage, FIRST_TOUCH_KEY));
  var firstTouch;
  var isReturningVisitor = false;
  if (!storedFirstTouch || !storedFirstTouch.channel) {
    firstTouch = {
      channel: sessionAttribution.traffic_channel,
      source: sessionAttribution.traffic_source,
      medium: sessionAttribution.traffic_medium,
      landing_page: sessionAttribution.landing_page,
      ts: now
    };
    storageSet(window.localStorage, FIRST_TOUCH_KEY, JSON.stringify(firstTouch));
    isReturningVisitor = false;
  } else {
    firstTouch = storedFirstTouch;
    isReturningVisitor = isNewSession || ((now - (storedFirstTouch.ts || now)) > RETURNING_GAP_MS);
  }

  var eventLog = [];

  function dispatchEvent(eventName, params) {
    var payload = {};
    var k;
    if (params) {
      for (k in params) {
        if (Object.prototype.hasOwnProperty.call(params, k) && params[k] !== undefined && params[k] !== '') {
          payload[k] = params[k];
        }
      }
    }
    eventLog.push({ event: eventName, params: payload, ts: Date.now() });
    if (debugEnabled && window.console && typeof window.console.debug === 'function') {
      window.console.debug('[GA4]', eventName, payload);
    }
    if (isProd && gaId && typeof window.gtag === 'function') {
      var gaPayload = {};
      for (k in payload) {
        if (Object.prototype.hasOwnProperty.call(payload, k)) {
          gaPayload[k] = payload[k];
        }
      }
      if (debugEnabled) {
        gaPayload.debug_mode = true;
      }
      window.gtag('event', eventName, gaPayload);
    }
  }

  function portfolioTrack(eventName, extraParams) {
    var merged = {
      traffic_channel: sessionAttribution.traffic_channel,
      traffic_source: sessionAttribution.traffic_source,
      in_app_browser: sessionAttribution.in_app_browser,
      page_type: pageLayout
    };
    if (pageLayout === 'post') {
      if (postCategory) merged.post_category = postCategory;
      if (postTitle) merged.post_title = postTitle;
    }
    if (extraParams) {
      for (var k in extraParams) {
        if (Object.prototype.hasOwnProperty.call(extraParams, k)) {
          merged[k] = extraParams[k];
        }
      }
    }
    dispatchEvent(eventName, merged);
  }

  root.portfolioTrack = portfolioTrack;
  root.portfolioAnalytics = {
    getAttribution: function () {
      var copy = {};
      for (var k in sessionAttribution) {
        if (Object.prototype.hasOwnProperty.call(sessionAttribution, k)) copy[k] = sessionAttribution[k];
      }
      return copy;
    },
    getFirstTouch: function () {
      var copy = {};
      for (var k in firstTouch) {
        if (Object.prototype.hasOwnProperty.call(firstTouch, k)) copy[k] = firstTouch[k];
      }
      return copy;
    },
    getEventLog: function () { return eventLog.slice(); },
    classify: classifyTraffic,
    isProduction: function () { return isProd && !!gaId; }
  };

  /* ---------------------------------------------------------------- 5. GA4 초기화 및 초기 이벤트 발송 */
  if (!isProd && gaId) {
    window['ga-disable-' + gaId] = true;
  }

  if (isProd && gaId) {
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    var globalSet = { send_page_view: false };
    if (debugEnabled) {
      globalSet.debug_mode = true;
    }
    window.gtag('set', globalSet);
    window.gtag('set', 'user_properties', {
      first_touch_channel: firstTouch.channel,
      first_touch_source: firstTouch.source,
      latest_in_app_browser: sessionAttribution.in_app_browser
    });
    window.gtag('js', new Date());
    var configOpts = { send_page_view: false };
    if (debugEnabled) {
      configOpts.debug_mode = true;
    }
    window.gtag('config', gaId, configOpts);
  }

  var pageViewParams = {
    page_type: pageLayout,
    traffic_channel: sessionAttribution.traffic_channel,
    traffic_source: sessionAttribution.traffic_source,
    traffic_medium: sessionAttribution.traffic_medium,
    in_app_browser: sessionAttribution.in_app_browser,
    detection_method: sessionAttribution.detection_method,
    referrer_domain: sessionAttribution.referrer_domain,
    landing_page: sessionAttribution.landing_page
  };
  if (pageLayout === 'post') {
    if (postCategory) pageViewParams.post_category = postCategory;
    if (postTitle) pageViewParams.post_title = postTitle;
    if (postPinned) pageViewParams.post_pinned = postPinned;
  }
  dispatchEvent('page_view', pageViewParams);

  if (isNewSession) {
    dispatchEvent('traffic_landing', {
      traffic_channel: sessionAttribution.traffic_channel,
      traffic_source: sessionAttribution.traffic_source,
      traffic_medium: sessionAttribution.traffic_medium,
      in_app_browser: sessionAttribution.in_app_browser,
      detection_method: sessionAttribution.detection_method,
      referrer_domain: sessionAttribution.referrer_domain,
      referrer_path: sessionAttribution.referrer_path,
      utm_source: sessionAttribution.utm_source,
      utm_medium: sessionAttribution.utm_medium,
      utm_campaign: sessionAttribution.utm_campaign,
      utm_content: sessionAttribution.utm_content,
      landing_page: sessionAttribution.landing_page,
      device_type: sessionAttribution.device_type,
      is_returning_visitor: isReturningVisitor
    });
  }

  /* ---------------------------------------------------------------- 6. DOM 행동 로그 리스너 */
  function closestElement(el, selector) {
    var cur = el;
    while (cur && cur.nodeType === 1) {
      if (cur.matches && cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  function findAnchor(el) {
    var cur = el;
    while (cur && cur.nodeType === 1) {
      if (cur.tagName === 'A' && cur.hasAttribute('href')) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  function initDomTracking() {
    var activeMs = 0;
    var visibleStart = document.visibilityState === 'hidden' ? null : Date.now();
    var maxScrollPct = 0;
    var firedThresholds = {};
    var engagedFired = false;
    var engageTimer = null;

    function getReadTimeSec() {
      var live = visibleStart ? (Date.now() - visibleStart) : 0;
      return Math.max(0, Math.round((activeMs + live) / 1000));
    }

    function getDocMetrics() {
      var docEl = document.documentElement;
      var body = document.body;
      var scrollTop = window.pageYOffset || (docEl && docEl.scrollTop) || (body && body.scrollTop) || 0;
      var docH = Math.max(docEl ? docEl.scrollHeight : 0, body ? body.scrollHeight : 0);
      var winH = window.innerHeight || (docEl && docEl.clientHeight) || 0;
      var pct = docH <= 0 ? 0 : (docH <= winH ? 100 : Math.min(100, Math.round(((scrollTop + winH) / docH) * 100)));
      return { pct: pct, docH: docH, winH: winH };
    }

    function checkEngagedRead() {
      if (engagedFired || (pageLayout !== 'home' && pageLayout !== 'post')) return;
      var m = getDocMetrics();
      if (m.pct > maxScrollPct) maxScrollPct = m.pct;
      var readSec = getReadTimeSec();
      var shortPage = m.winH > 0 && m.docH <= (1.25 * m.winH);
      if (readSec >= 15 && (maxScrollPct >= 50 || shortPage)) {
        engagedFired = true;
        if (engageTimer) { clearInterval(engageTimer); engageTimer = null; }
        portfolioTrack('post_engaged_read', {
          read_time_sec: readSec,
          max_scroll_percent: maxScrollPct
        });
      }
    }

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') {
        if (visibleStart) {
          activeMs += Date.now() - visibleStart;
          visibleStart = null;
        }
      } else {
        if (!visibleStart) visibleStart = Date.now();
        checkEngagedRead();
      }
    });

    if (pageLayout === 'home' || pageLayout === 'post') {
      var thresholds = [25, 50, 75, 90];
      var scrollScheduled = false;

      var handleScroll = function () {
        scrollScheduled = false;
        var m = getDocMetrics();
        if (m.pct > maxScrollPct) maxScrollPct = m.pct;
        for (var i = 0; i < thresholds.length; i++) {
          var th = thresholds[i];
          if (m.pct >= th && !firedThresholds[th]) {
            firedThresholds[th] = true;
            portfolioTrack('post_read_progress', {
              scroll_percent: th,
              read_time_sec: getReadTimeSec()
            });
          }
        }
        checkEngagedRead();
      };

      window.addEventListener('scroll', function () {
        if (scrollScheduled) return;
        scrollScheduled = true;
        if (typeof window.requestAnimationFrame === 'function') {
          window.requestAnimationFrame(handleScroll);
        } else {
          setTimeout(handleScroll, 250);
        }
      }, { passive: true });

      engageTimer = setInterval(checkEngagedRead, 1000);
    }

    document.addEventListener('click', function (e) {
      var a = findAnchor(e.target);
      if (!a) return;
      var href = String(a.getAttribute('href') || '').trim();
      if (!href || href.charAt(0) === '#') return;

      var isMailto = /^mailto:/i.test(href);
      var inContacts = !!closestElement(a, '.profile__contacts');

      // 1) 연락처 클릭 (이메일 PII 전송 금지)
      if (isMailto || inContacts) {
        var contactType = 'external';
        var contactLabel = 'contact_link';
        if (isMailto) {
          contactType = 'email';
          contactLabel = 'email_button';
        } else {
          var cUrl = parseUrlParts(a.href || href);
          if (matchDomain(cUrl.hostname, 'linkedin.com')) contactType = 'linkedin';
          else if (matchDomain(cUrl.hostname, 'github.com')) contactType = 'github';
          else if (cUrl.hostname && curHostMatch(cUrl.hostname, host)) contactType = 'web';
          contactLabel = sanitizeText(a.textContent, 60) || contactType;
        }
        portfolioTrack('contact_click', {
          contact_type: contactType,
          link_label: contactLabel
        });
        return;
      }

      // 2) 슬라이드 PDF 진입 CTA 클릭
      var resolved = parseUrlParts(a.href || href);
      if (
        (!resolved.hostname || curHostMatch(resolved.hostname, host)) &&
        /\/slides(?:\/index\.html)?\/?$/i.test(resolved.pathname)
      ) {
        var ctaLocation = 'other';
        if (a.classList && a.classList.contains('site-nav__link--pdf')) ctaLocation = 'header';
        else if (closestElement(a, '.post__actions')) ctaLocation = 'post_header';
        portfolioTrack('slide_cta_click', {
          cta_location: ctaLocation
        });
        return;
      }

      // 3) 외부 링크 클릭 (.profile__contacts 제외)
      if (/^https?:/i.test(a.href || href) && resolved.hostname && !curHostMatch(resolved.hostname, host)) {
        var linkArea = 'other';
        if (closestElement(a, '.post__header, .meta')) linkArea = 'post_meta';
        else if (closestElement(a, '.post__body')) linkArea = 'post_body';
        else if (closestElement(a, '.profile')) linkArea = 'profile';

        portfolioTrack('outbound_link_click', {
          link_domain: truncate(stripWww(resolved.hostname), 100),
          link_text: sanitizeText(a.textContent, 60) || truncate(stripWww(resolved.hostname), 60),
          link_area: linkArea
        });
      }
    });
  }

  function curHostMatch(aHost, bHost) {
    return !!aHost && !!bHost && stripWww(aHost) === stripWww(bHost);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDomTracking);
  } else {
    initDomTracking();
  }
})(typeof window !== 'undefined' ? window : this);
