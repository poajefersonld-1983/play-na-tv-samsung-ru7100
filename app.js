'use strict';

(function () {
  var UA = 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 TV Safari/537.36';
  var LOGIN_UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
  var BASE = 'https://play.mercadolivre.com.br';
  var LOGIN_URL = 'https://www.mercadolivre.com/jms/mlb/lgz/login?platform_id=ML&go=' + encodeURIComponent(BASE + '/') + '&loginType=explicit&client_id=6280072776285528';

  var ROUTES = {
    home: BASE + '/',
    gratis: BASE + '/filtrar/gratuito?origin=mplay_home',
    filmes: BASE + '/filtrar/filmes?origin=mplay_home',
    series: BASE + '/filtrar/series?origin=mplay_home',
    infantil: BASE + '/filtrar/infantil'
  };

  var appState = {
    tab: 'home',
    view: 'browse', // 'browse' | 'search' | 'detail' | 'account' | 'player'
    history: [],
    userLogged: false,
    catalogCache: {},
    searchQuery: '',
    searchResults: null,
    detail: null,
    osdVisible: false,
    osdTimer: null
  };

  var viewBrowse = document.getElementById('view-browse');
  var viewSearch = document.getElementById('view-search');
  var viewDetail = document.getElementById('view-detail');
  var viewAccount = document.getElementById('view-account');
  var userPill = document.getElementById('user-pill');
  var toastEl = document.getElementById('global-toast');
  var mainContent = document.getElementById('main-content');

  var playerOverlay = document.getElementById('player-overlay');
  var playerLoading = document.getElementById('player-loading');
  var playerStatusText = document.getElementById('player-status-text');
  var playerErrorActions = document.getElementById('player-error-actions');
  var btnErrorLogin = document.getElementById('btn-error-login');
  var btnErrorBack = document.getElementById('btn-error-back');
  var subtitleOverlay = document.getElementById('subtitle-overlay');
  var playerOsd = document.getElementById('player-osd');
  var osdTitle = document.getElementById('osd-title');
  var osdState = document.getElementById('osd-state');
  var osdTimeCur = document.getElementById('osd-time-cur');
  var osdTimeDur = document.getElementById('osd-time-dur');
  var osdBarFill = document.getElementById('osd-bar-fill');
  var osdPlay = document.getElementById('osd-play');
  var osdRew = document.getElementById('osd-rew');
  var osdFwd = document.getElementById('osd-fwd');
  var osdAudio = document.getElementById('osd-audio');
  var osdSub = document.getElementById('osd-sub');
  var osdBack = document.getElementById('osd-back');

  var toastTimer = null;
  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.className = 'toast';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.className = 'toast hidden';
    }, 3200);
  }

  function formatMs(ms) {
    var totalSec = Math.max(0, Math.floor((ms || 0) / 1000));
    var h = Math.floor(totalSec / 3600);
    var m = Math.floor((totalSec % 3600) / 60);
    var s = totalSec % 60;
    var mm = m < 10 ? '0' + m : String(m);
    var ss = s < 10 ? '0' + s : String(s);
    return h > 0 ? (h + ':' + mm + ':' + ss) : (mm + ':' + ss);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function httpGet(url, cb) {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.withCredentials = true;
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      if (xhr.status >= 200 && xhr.status < 300) {
        cb(null, xhr.responseText);
      } else {
        cb(new Error('HTTP ' + xhr.status));
      }
    };
    xhr.onerror = function () {
      cb(new Error('Erro de rede'));
    };
    xhr.send();
  }

  function updateUserPill(logged) {
    appState.userLogged = !!logged;
    if (userPill) {
      userPill.textContent = logged ? 'Conta conectada' : 'Visitante (Gratuitos)';
      userPill.className = logged ? 'user-pill logged' : 'user-pill';
    }
  }

  function setNavActive(tab) {
    appState.tab = tab;
    var btns = document.querySelectorAll('#main-nav .nav-btn');
    for (var i = 0; i < btns.length; i++) {
      var isAct = btns[i].getAttribute('data-nav') === tab;
      btns[i].className = isAct ? 'nav-btn focusable active' : 'nav-btn focusable';
    }
  }

  function switchView(viewName) {
    appState.view = viewName;
    var views = {
      browse: viewBrowse,
      search: viewSearch,
      detail: viewDetail,
      account: viewAccount
    };
    var keys = Object.keys(views);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (views[k]) {
        views[k].className = (k === viewName) ? 'view active' : 'view';
      }
    }
    if (viewName === 'player') {
      document.body.className = 'player-active';
      playerOverlay.className = 'player-overlay';
    } else {
      document.body.className = '';
      playerOverlay.className = 'player-overlay hidden';
    }
  }

  function focusElement(el) {
    if (!el) return;
    var prev = document.querySelectorAll('.focused');
    for (var i = 0; i < prev.length; i++) {
      prev[i].className = prev[i].className.replace(/\bfocused\b/g, '').trim();
    }
    if (el.className.indexOf('focused') === -1) {
      el.className = (el.className + ' focused').trim();
    }
    try { el.focus(); } catch (e) {}
    ensureVisible(el);
  }

  function ensureVisible(el) {
    if (!mainContent || !el || appState.view === 'player') return;
    if (el.closest && el.closest('#topbar')) {
      mainContent.scrollTop = 0;
      return;
    }
    var rect = el.getBoundingClientRect();
    var cRect = mainContent.getBoundingClientRect();
    if (rect.top < cRect.top + 20) {
      mainContent.scrollTop -= (cRect.top + 30 - rect.top);
    } else if (rect.bottom > cRect.bottom - 20) {
      mainContent.scrollTop += (rect.bottom - cRect.bottom + 40);
    }
  }

  function getFocusableList() {
    var rootEl = appState.view === 'player' ? playerOverlay : document.getElementById('app-shell');
    var all = rootEl.querySelectorAll('.focusable');
    var visible = [];
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.offsetWidth > 0 && el.offsetHeight > 0 && !el.disabled) {
        visible.push(el);
      }
    }
    return visible;
  }

  function moveFocusDirectional(keyCode) {
    var items = getFocusableList();
    if (items.length === 0) return;

    var cur = document.activeElement;
    if (!cur || items.indexOf(cur) === -1) {
      cur = document.querySelector('.focusable.focused') || items[0];
    }
    var curRect = cur.getBoundingClientRect();
    var cx = curRect.left + curRect.width / 2;
    var cy = curRect.top + curRect.height / 2;

    var best = null;
    var bestScore = Infinity;

    for (var i = 0; i < items.length; i++) {
      var cand = items[i];
      if (cand === cur) continue;
      var r = cand.getBoundingClientRect();
      var nx = r.left + r.width / 2;
      var ny = r.top + r.height / 2;
      var dx = nx - cx;
      var dy = ny - cy;

      if (keyCode === 37 && dx >= -10) continue; // left
      if (keyCode === 39 && dx <= 10) continue;  // right
      if (keyCode === 38 && dy >= -10) continue; // up
      if (keyCode === 40 && dy <= 10) continue;  // down

      var primary = (keyCode === 37 || keyCode === 39) ? Math.abs(dx) : Math.abs(dy);
      var secondary = (keyCode === 37 || keyCode === 39) ? Math.abs(dy) : Math.abs(dx);
      var score = primary + secondary * 2.8;
      if (score < bestScore) {
        bestScore = score;
        best = cand;
      }
    }

    if (best) {
      focusElement(best);
    }
  }

  function renderCatalogCards(items) {
    var html = '<div class="cards-grid">';
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var badgeCls = it.isPaid ? 'card-badge paid' : 'card-badge';
      var typeLabel = it.type === 'SHOW' ? 'Série' : 'Filme';
      var meta = [typeLabel, it.year].filter(Boolean).join(' · ');
      html += '<button class="card focusable" data-action="detail" data-id="' + escapeHtml(it.id) + '">' +
        '<div class="card-img-wrap">' +
        (it.posterUrl ? '<img class="card-img" src="' + escapeHtml(it.posterUrl) + '" alt="' + escapeHtml(it.title) + '">' : '') +
        (it.badge ? '<span class="' + badgeCls + '">' + escapeHtml(it.badge) + '</span>' : '') +
        '</div>' +
        '<div class="card-body">' +
        '<div class="card-title">' + escapeHtml(it.title) + '</div>' +
        '<div class="card-meta">' + escapeHtml(meta) + '</div>' +
        '</div></button>';
    }
    html += '</div>';
    return html;
  }

  var activeItemMap = {};

  function renderBrowse(catalog) {
    activeItemMap = {};
    var allItems = catalog.items || [];
    for (var i = 0; i < allItems.length; i++) {
      activeItemMap[allItems[i].id] = allItems[i];
    }

    var heroItem = null;
    for (var h = 0; h < allItems.length; h++) {
      if (!allItems[h].isPaid && (!allItems[h].rating || allItems[h].rating === 'L')) {
        heroItem = allItems[h];
        break;
      }
    }
    if (!heroItem && allItems.length > 0) heroItem = allItems[0];

    var html = '';
    if (heroItem) {
      html += '<div class="hero">' +
        (heroItem.backdropUrl ? '<img class="hero-bg" src="' + escapeHtml(heroItem.backdropUrl) + '" alt="">' : '') +
        '<div class="hero-scrim"></div>' +
        '<div class="hero-info">' +
        '<span class="hero-kicker">' + (heroItem.badge ? escapeHtml(heroItem.badge) : 'Destaque') + '</span>' +
        '<h1 class="hero-title">' + escapeHtml(heroItem.title) + '</h1>' +
        '<p class="hero-desc">' + escapeHtml(heroItem.description || 'Assista no Mercado Play diretamente na sua TV.') + '</p>' +
        '<button class="btn-primary focusable" data-action="detail" data-id="' + escapeHtml(heroItem.id) + '">▶ Ver título</button>' +
        '</div></div>';
    }

    var sections = catalog.sections || [];
    for (var s = 0; s < sections.length; s++) {
      var sec = sections[s];
      html += '<div class="section-block">' +
        '<h2 class="section-title">' + escapeHtml(sec.title) + '</h2>' +
        renderCatalogCards(sec.items.slice(0, 15)) +
        '</div>';
    }

    viewBrowse.innerHTML = html || '<div class="loading-box">Nenhum título encontrado nesta seção.</div>';
    var firstFocus = viewBrowse.querySelector('.focusable');
    if (firstFocus) focusElement(firstFocus);
  }

  function loadBrowseTab(tabKey, pushHistory) {
    if (pushHistory && appState.view !== 'browse') {
      appState.history.push({ view: appState.view, tab: appState.tab });
    }
    setNavActive(tabKey);
    switchView('browse');
    mainContent.scrollTop = 0;

    if (appState.catalogCache[tabKey]) {
      renderBrowse(appState.catalogCache[tabKey]);
      return;
    }

    viewBrowse.innerHTML = '<div class="loading-box">Carregando catálogo...</div>';
    var url = ROUTES[tabKey] || ROUTES.home;
    httpGet(url, function (err, html) {
      if (err) {
        viewBrowse.innerHTML = '<div class="loading-box">Erro ao carregar catálogo (' + escapeHtml(err.message) + ').</div>';
        return;
      }
      var cat = window.MPlayParser.extractCatalog(html);
      updateUserPill(cat.userLogged);
      if (!cat.ok) {
        viewBrowse.innerHTML = '<div class="loading-box">Não foi possível ler os títulos desta página.</div>';
        return;
      }
      appState.catalogCache[tabKey] = cat;
      if (appState.tab === tabKey && appState.view === 'browse') {
        renderBrowse(cat);
      }
    });
  }

  function renderSearchView() {
    setNavActive('buscar');
    switchView('search');
    mainContent.scrollTop = 0;

    var keys = [
      'A','B','C','D','E','F','G','H','I','J',
      'K','L','M','N','O','P','Q','R','S','T',
      'U','V','W','X','Y','Z','0','1','2','3',
      '4','5','6','7','8','9'
    ];

    var html = '<div class="search-bar-box">' +
      '<div id="search-query-box" class="search-display">' + (appState.searchQuery ? escapeHtml(appState.searchQuery) : 'Digite o nome do filme ou série...') + '</div>' +
      '<button class="btn-primary focusable" data-action="run-search">Buscar</button>' +
      '</div><div class="keyboard-grid">';

    for (var i = 0; i < keys.length; i++) {
      html += '<button class="key-btn focusable" data-key="' + keys[i] + '">' + keys[i] + '</button>';
    }
    html += '<button class="key-btn wide focusable" data-key="SPACE">Espaço</button>' +
      '<button class="key-btn wide focusable" data-key="BACK">Apagar</button>' +
      '<button class="key-btn wide focusable" data-key="CLEAR">Limpar</button>' +
      '<button class="key-btn wide accent focusable" data-action="run-search">Buscar</button>' +
      '</div>';

    if (appState.searchResults) {
      if (appState.searchResults.loading) {
        html += '<div class="loading-box">Buscando "' + escapeHtml(appState.searchQuery) + '"...</div>';
      } else if (appState.searchResults.items && appState.searchResults.items.length > 0) {
        for (var j = 0; j < appState.searchResults.items.length; j++) {
          activeItemMap[appState.searchResults.items[j].id] = appState.searchResults.items[j];
        }
        html += '<h2 class="section-title">Resultados (' + appState.searchResults.items.length + ')</h2>' +
          renderCatalogCards(appState.searchResults.items);
      } else {
        html += '<div class="loading-box">Nenhum título encontrado para "' + escapeHtml(appState.searchQuery) + '".</div>';
      }
    }

    viewSearch.innerHTML = html;
    var firstKey = viewSearch.querySelector('.key-btn');
    if (firstKey) focusElement(firstKey);
  }

  function executeSearch() {
    var q = appState.searchQuery.trim();
    if (!q) {
      showToast('Digite pelo menos uma letra para buscar.');
      return;
    }
    appState.searchResults = { loading: true, items: [] };
    renderSearchView();

    httpGet(BASE + '/buscar/' + encodeURIComponent(q), function (err, html) {
      if (err) {
        appState.searchResults = { loading: false, items: [] };
        showToast('Erro na busca: ' + err.message);
      } else {
        var res = window.MPlayParser.extractCatalog(html);
        updateUserPill(res.userLogged);
        appState.searchResults = { loading: false, items: res.items || [] };
      }
      if (appState.view === 'search') {
        renderSearchView();
        var firstCard = viewSearch.querySelector('.card');
        if (firstCard) focusElement(firstCard);
      }
    });
  }

  function renderDetailView(detail) {
    appState.detail = detail;
    switchView('detail');
    mainContent.scrollTop = 0;

    var metaParts = detail.metadata && detail.metadata.length ? detail.metadata.slice() : [];
    if (detail.rating) metaParts.push('Classificação ' + detail.rating);

    var notice = '';
    if (detail.restriction === 'not_atp_user_guest_mlb' && !detail.userLogged) {
      notice = 'Este título exige login gratuito na sua conta Mercado Livre (classificação ' + escapeHtml(detail.rating) + '+).';
    }

    var html = '<div class="detail-hero">' +
      (detail.posterUrl ? '<img class="detail-poster" src="' + escapeHtml(detail.posterUrl) + '" alt="">' : '') +
      '<div class="detail-info">' +
      '<h1 class="detail-title">' + escapeHtml(detail.title) + '</h1>' +
      '<div class="detail-meta">' + escapeHtml(metaParts.join(' · ')) + '</div>' +
      '<p class="detail-desc">' + escapeHtml(detail.description || 'Sem sinopse disponível.') + '</p>' +
      (notice ? '<div class="detail-notice">' + notice + '</div>' : '') +
      '<div>' +
      (detail.playerUrl ? '<button class="btn-primary focusable" data-action="play-url" data-player-url="' + escapeHtml(detail.playerUrl) + '" data-title="' + escapeHtml(detail.title) + '">▶ Assistir</button>' : '') +
      (notice ? '<button class="btn-secondary focusable" data-action="open-account">Entrar na conta</button>' : '') +
      '<button class="btn-secondary focusable" data-action="go-back">Voltar</button>' +
      '</div></div></div>';

    if (detail.type === 'SHOW' && detail.seasons && detail.seasons.length > 0) {
      html += '<div class="season-tabs">';
      for (var s = 0; s < detail.seasons.length; s++) {
        var sn = detail.seasons[s];
        var activeCls = sn.index === detail.currentSeasonIndex ? 'season-btn focusable active' : 'season-btn focusable';
        html += '<button class="' + activeCls + '" data-action="load-season" data-season-id="' + escapeHtml(sn.id) + '" data-season-idx="' + sn.index + '">Temporada ' + sn.index + '</button>';
      }
      html += '</div><div class="episode-list">';
      for (var e = 0; e < detail.episodes.length; e++) {
        var ep = detail.episodes[e];
        var epTitle = 'T' + ep.seasonIndex + ':E' + ep.number + ' — ' + ep.name;
        html += '<button class="episode-row focusable" data-action="play-url" data-player-url="' + escapeHtml(ep.playerUrl) + '" data-title="' + escapeHtml(detail.title + ' · ' + epTitle) + '">' +
          (ep.imageUrl ? '<img class="episode-thumb" src="' + escapeHtml(ep.imageUrl) + '" alt="">' : '') +
          '<div class="episode-text">' +
          '<div class="episode-name">' + escapeHtml(epTitle) + (ep.durationLabel ? ' (' + escapeHtml(ep.durationLabel) + ')' : '') + '</div>' +
          '<p class="episode-desc">' + escapeHtml(ep.description || '') + '</p>' +
          '</div></button>';
      }
      html += '</div>';
    }

    viewDetail.innerHTML = html;
    var playBtn = viewDetail.querySelector('[data-action="play-url"]') || viewDetail.querySelector('.focusable');
    if (playBtn) focusElement(playBtn);
  }

  function openDetail(item) {
    appState.history.push({ view: appState.view, tab: appState.tab });
    switchView('detail');
    mainContent.scrollTop = 0;
    viewDetail.innerHTML = '<div class="loading-box">Carregando detalhes de "' + escapeHtml(item.title) + '"...</div>';

    httpGet(item.url, function (err, html) {
      if (err) {
        viewDetail.innerHTML = '<div class="loading-box">Erro ao carregar detalhes (' + escapeHtml(err.message) + ').</div>';
        return;
      }
      var detail = window.MPlayParser.extractDetail(html, item);
      updateUserPill(detail.userLogged);
      renderDetailView(detail);
    });
  }

  function loadSeason(seasonId, seasonIdx) {
    if (!appState.detail) return;
    showToast('Carregando Temporada ' + seasonIdx + '...');
    httpGet(BASE + '/api/season/' + encodeURIComponent(seasonId), function (err, jsonText) {
      if (err) {
        showToast('Erro ao carregar temporada: ' + err.message);
        return;
      }
      try {
        var eps = window.MPlayParser.extractSeasonEpisodes(jsonText, appState.detail.slug);
        appState.detail.currentSeasonIndex = seasonIdx;
        appState.detail.episodes = eps;
        if (eps.length > 0) appState.detail.playerUrl = eps[0].playerUrl;
        renderDetailView(appState.detail);
      } catch (pe) {
        showToast('Erro ao processar episódios.');
      }
    });
  }

  function renderAccountView() {
    setNavActive('conta');
    switchView('account');
    mainContent.scrollTop = 0;

    var statusText = appState.userLogged
      ? 'Sua sessão está ativa no navegador interno da TV. Títulos gratuitos com classificação 12+, 14+, 16+ e benefícios da conta estão disponíveis.'
      : 'Você está navegando como visitante. Títulos gratuitos com classificação Livre (L / ATP), como O Segredo dos Animais e The Nanny, reproduzem imediatamente sem login. Títulos 12+/14+/16+ exigem entrar na sua conta gratuita do Mercado Livre.';

    viewAccount.innerHTML = '<div class="account-card">' +
      '<h2>Conta Mercado Play</h2>' +
      '<p>' + escapeHtml(statusText) + '</p>' +
      '<ol class="account-steps">' +
      '<li>Ao clicar em <strong>Entrar no Mercado Livre</strong>, abrirá a página oficial de login em modo móvel compatível com esta TV.</li>' +
      '<li>Digite seu e-mail ou telefone, selecione <strong>Continuar</strong> e conclua a senha/verificação pelo controle remoto.</li>' +
      '<li>Na tela de escolher <strong>SMS</strong> ou <strong>WhatsApp</strong> do Mercado Livre, se as setas do controle não selecionarem a opção, conecte um <strong>mouse USB</strong> (ou teclado USB com <strong>Tab/Enter</strong>) na TV apenas para concluir este login uma única vez.</li>' +
      '<li>Quando terminar e aparecer o Mercado Play, <strong>feche e abra novamente o app Play na TV</strong> (ou pressione <strong>Voltar/Return</strong>) — sua conta ficará salva na TV como <strong>Conta conectada</strong>.</li>' +
      '</ol>' +
      '<button class="btn-primary focusable" data-action="open-login">Entrar no Mercado Livre</button>' +
      '<button class="btn-secondary focusable" data-action="refresh-session">Atualizar status da sessão</button>' +
      '</div>';

    var btn = viewAccount.querySelector('.focusable');
    if (btn) focusElement(btn);
  }

  function openOfficialLogin() {
    var navigated = false;
    function go() {
      if (navigated) return;
      navigated = true;
      window.location.href = LOGIN_URL;
    }
    showToast('Abrindo login oficial do Mercado Livre...');
    var ws = window.tizen && window.tizen.websetting;
    if (ws && ws.setUserAgentString) {
      try {
        setTimeout(go, 1500);
        ws.setUserAgentString(LOGIN_UA, go, go);
        return;
      } catch (e) {}
    }
    go();
  }

  function showOsd(autoHide) {
    appState.osdVisible = true;
    playerOsd.className = 'player-osd';
    if (appState.osdTimer) clearTimeout(appState.osdTimer);
    if (autoHide !== false) {
      appState.osdTimer = setTimeout(function () {
        if (appState.view === 'player') {
          appState.osdVisible = false;
          playerOsd.className = 'player-osd hidden';
        }
      }, 5000);
    }
  }

  var playerController = window.MPlayPlayer.createPlayer({
    onStatus: function (msg) {
      playerLoading.className = 'player-loading';
      playerErrorActions.className = 'player-error-actions hidden';
      playerStatusText.textContent = msg;
    },
    onStarted: function (durMs) {
      playerLoading.className = 'player-loading hidden';
      osdTimeDur.textContent = formatMs(durMs);
      osdPlay.textContent = 'Pausar';
      osdState.textContent = 'Reproduzindo';
      showOsd(true);
      focusElement(osdPlay);
    },
    onBuffering: function (isBuf) {
      osdState.textContent = isBuf ? 'Carregando...' : 'Reproduzindo';
    },
    onProgress: function (curMs, durMs, avState) {
      osdTimeCur.textContent = formatMs(curMs);
      osdTimeDur.textContent = formatMs(durMs);
      var pct = durMs > 0 ? Math.min(100, Math.max(0, (curMs / durMs) * 100)) : 0;
      osdBarFill.style.width = pct.toFixed(2) + '%';
      if (avState === 'PAUSED') {
        osdState.textContent = 'Pausado';
        osdPlay.textContent = 'Reproduzir';
      } else if (avState === 'PLAYING') {
        osdState.textContent = 'Reproduzindo';
        osdPlay.textContent = 'Pausar';
      }
    },
    onTracks: function (info) {
      var audioLabel = 'Áudio';
      for (var i = 0; i < info.audioTracks.length; i++) {
        if (info.audioTracks[i].index === info.activeAudioIdx) {
          audioLabel = 'Áudio: ' + info.audioTracks[i].label;
          break;
        }
      }
      osdAudio.textContent = audioLabel;
      var subLabel = 'Legenda: Off';
      if (info.activeTextIdx !== -1) {
        for (var j = 0; j < info.textTracks.length; j++) {
          if (info.textTracks[j].index === info.activeTextIdx) {
            subLabel = 'Legenda: ' + info.textTracks[j].label;
            break;
          }
        }
      }
      osdSub.textContent = subLabel;
    },
    onSubtitle: function (text) {
      subtitleOverlay.textContent = text || '';
    },
    onEnded: function () {
      exitPlayer();
    },
    onError: function (msg) {
      playerLoading.className = 'player-loading';
      playerStatusText.textContent = msg;
      playerErrorActions.className = 'player-error-actions';
      btnErrorLogin.className = 'btn-primary focusable hidden';
      focusElement(btnErrorBack);
    }
  });

  function startPlayback(playerUrl, title) {
    appState.history.push({ view: appState.view, tab: appState.tab });
    switchView('player');
    osdTitle.textContent = title || 'Mercado Play';
    osdTimeCur.textContent = '00:00';
    osdTimeDur.textContent = '00:00';
    osdBarFill.style.width = '0%';
    subtitleOverlay.textContent = '';
    playerLoading.className = 'player-loading';
    playerErrorActions.className = 'player-error-actions hidden';
    playerStatusText.textContent = 'Obtendo autorização de reprodução...';
    showOsd(false);

    httpGet(playerUrl, function (err, html) {
      if (appState.view !== 'player') return;
      if (err) {
        playerStatusText.textContent = 'Erro ao abrir página de reprodução (' + err.message + ').';
        playerErrorActions.className = 'player-error-actions';
        btnErrorLogin.className = 'btn-primary focusable hidden';
        focusElement(btnErrorBack);
        return;
      }

      var extracted = window.MPlayParser.extractPlayerPayload(html);
      if (!extracted.ok) {
        var msg = 'Não foi possível reproduzir este título.';
        var showLogin = false;
        if (extracted.reason === 'login_required') {
          msg = 'Este título exige entrar na sua conta Mercado Livre para assistir.';
          showLogin = true;
        } else if (extracted.reason === 'subscription_or_rental_required') {
          msg = 'Este título requer aluguel ou assinatura vinculada à sua conta.';
          showLogin = !appState.userLogged;
        }
        playerStatusText.textContent = msg;
        playerErrorActions.className = 'player-error-actions';
        btnErrorLogin.className = showLogin ? 'btn-primary focusable' : 'btn-primary focusable hidden';
        focusElement(showLogin ? btnErrorLogin : btnErrorBack);
        return;
      }

      playerController.playPayload(extracted);
    });
  }

  function exitPlayer() {
    if (appState.osdTimer) {
      clearTimeout(appState.osdTimer);
      appState.osdTimer = null;
    }
    playerController.stop();
    var prev = appState.history.pop();
    if (prev && prev.view === 'detail' && appState.detail) {
      renderDetailView(appState.detail);
    } else if (prev && prev.view === 'search') {
      renderSearchView();
    } else {
      loadBrowseTab((prev && prev.tab) || appState.tab, false);
    }
  }

  function goBack() {
    if (appState.view === 'player') {
      exitPlayer();
      return;
    }
    var prev = appState.history.pop();
    if (prev) {
      if (prev.view === 'search') renderSearchView();
      else if (prev.view === 'account') renderAccountView();
      else loadBrowseTab(prev.tab || 'home', false);
      return;
    }
    if (appState.view !== 'browse' || appState.tab !== 'home') {
      loadBrowseTab('home', false);
      return;
    }
    if (window.tizen && window.tizen.application) {
      window.tizen.application.getCurrentApplication().exit();
    }
  }

  function activateElement(el) {
    if (!el) return;
    var nav = el.getAttribute('data-nav');
    if (nav) {
      if (nav === 'buscar') renderSearchView();
      else if (nav === 'conta') renderAccountView();
      else loadBrowseTab(nav, true);
      return;
    }

    var key = el.getAttribute('data-key');
    if (key) {
      if (key === 'SPACE') appState.searchQuery += ' ';
      else if (key === 'BACK') appState.searchQuery = appState.searchQuery.slice(0, -1);
      else if (key === 'CLEAR') appState.searchQuery = '';
      else appState.searchQuery += key.toLowerCase();
      var qBox = document.getElementById('search-query-box');
      if (qBox) {
        qBox.textContent = appState.searchQuery || 'Digite o nome do filme ou série...';
      }
      return;
    }

    var action = el.getAttribute('data-action');
    if (action === 'detail') {
      var item = activeItemMap[el.getAttribute('data-id')];
      if (item) openDetail(item);
    } else if (action === 'run-search') {
      executeSearch();
    } else if (action === 'play-url') {
      startPlayback(el.getAttribute('data-player-url'), el.getAttribute('data-title'));
    } else if (action === 'load-season') {
      loadSeason(el.getAttribute('data-season-id'), Number(el.getAttribute('data-season-idx') || 1));
    } else if (action === 'open-account') {
      appState.history.push({ view: appState.view, tab: appState.tab });
      renderAccountView();
    } else if (action === 'open-login') {
      openOfficialLogin();
    } else if (action === 'refresh-session') {
      appState.catalogCache = {};
      loadBrowseTab('home', false);
    } else if (action === 'go-back') {
      goBack();
    } else if (el === osdPlay) {
      playerController.togglePlayPause();
      showOsd(true);
    } else if (el === osdRew) {
      playerController.seekRelative(-30000);
      showOsd(true);
    } else if (el === osdFwd) {
      playerController.seekRelative(30000);
      showOsd(true);
    } else if (el === osdAudio) {
      showToast(playerController.cycleAudio());
      showOsd(true);
    } else if (el === osdSub) {
      showToast(playerController.cycleSubtitle());
      showOsd(true);
    } else if (el === osdBack || el === btnErrorBack) {
      exitPlayer();
    } else if (el === btnErrorLogin) {
      exitPlayer();
      renderAccountView();
    }
  }

  document.addEventListener('click', function (ev) {
    var target = ev.target && ev.target.closest ? ev.target.closest('.focusable') : ev.target;
    if (target) {
      focusElement(target);
      activateElement(target);
    }
  });

  document.addEventListener('keydown', function (ev) {
    var code = ev.keyCode;

    if (code === 10009 || code === 27 || code === 461) {
      ev.preventDefault();
      goBack();
      return;
    }

    if (appState.view === 'player') {
      // Samsung Media keys
      if (code === 415 || code === 19 || code === 10252) { // Play / Pause / PlayPause
        ev.preventDefault();
        playerController.togglePlayPause();
        showOsd(true);
        return;
      }
      if (code === 412) { // Rewind
        ev.preventDefault();
        playerController.seekRelative(-30000);
        showOsd(true);
        return;
      }
      if (code === 417) { // FastForward
        ev.preventDefault();
        playerController.seekRelative(30000);
        showOsd(true);
        return;
      }
      if (code === 413) { // Stop
        ev.preventDefault();
        exitPlayer();
        return;
      }
      if (!appState.osdVisible && (code === 13 || (code >= 37 && code <= 40))) {
        ev.preventDefault();
        showOsd(true);
        if (playerLoading.className.indexOf('hidden') !== -1) {
          focusElement(osdPlay);
        }
        return;
      }
      showOsd(true);
    }

    if (code >= 37 && code <= 40) {
      ev.preventDefault();
      moveFocusDirectional(code);
    } else if (code === 13) {
      ev.preventDefault();
      var activeEl = document.querySelector('.focusable.focused') || document.activeElement;
      activateElement(activeEl);
    }
  });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden && appState.view === 'player') {
      exitPlayer();
    }
  });

  function registerMediaKeys() {
    try {
      if (window.tizen && window.tizen.tvinputdevice) {
        window.tizen.tvinputdevice.registerKeyBatch([
          'MediaPlay',
          'MediaPause',
          'MediaPlayPause',
          'MediaRewind',
          'MediaFastForward',
          'MediaStop'
        ]);
      }
    } catch (e) {}
  }

  function initUserAgent(done) {
    var ws = window.tizen && window.tizen.websetting;
    if (!ws || !ws.setUserAgentString) {
      done();
      return;
    }
    try {
      ws.setUserAgentString(UA, done, done);
    } catch (e) {
      done();
    }
  }

  window.addEventListener('pageshow', function (ev) {
    if (ev && ev.persisted) {
      initUserAgent(function () {
        appState.catalogCache = {};
        loadBrowseTab('home', false);
      });
    }
  });

  registerMediaKeys();
  initUserAgent(function () {
    loadBrowseTab('home', false);
  });
})();
