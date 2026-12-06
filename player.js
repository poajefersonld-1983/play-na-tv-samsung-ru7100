'use strict';

(function (root) {
  var TAILOR_BASE = 'https://tailor-ssai-vod.play.mlstatic.com';

  function base64ToUint8Array(b64) {
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  function arrayBufferToBase64(buf) {
    var bytes = new Uint8Array(buf);
    var chunk = 8192;
    var parts = [];
    for (var i = 0; i < bytes.length; i += chunk) {
      var sub = bytes.subarray(i, Math.min(i + chunk, bytes.length));
      parts.push(String.fromCharCode.apply(null, sub));
    }
    return btoa(parts.join(''));
  }

  function parseExtraJson(extraStr) {
    if (!extraStr) return {};
    try {
      return JSON.parse(extraStr);
    } catch (e) {
      return {};
    }
  }

  function createPlayer(callbacks) {
    var cb = callbacks || {};
    var active = false;
    var currentMode = 'widevine';
    var currentPayload = null;
    var prepareTimer = null;
    var watchdogTimer = null;
    var trackRefreshTimer = null;
    var lastTimeMs = -1;
    var stallSeconds = 0;
    var lastNudgeAt = 0;
    var audioTracks = [];
    var textTracks = [];
    var activeAudioIdx = -1;
    var activeTextIdx = -1; // -1 means off
    var preferredPtApplied = false;

    function getAvPlay() {
      return window.webapis && window.webapis.avplay ? window.webapis.avplay : null;
    }

    function clearTimers() {
      if (prepareTimer) { clearTimeout(prepareTimer); prepareTimer = null; }
      if (watchdogTimer) { clearInterval(watchdogTimer); watchdogTimer = null; }
      if (trackRefreshTimer) { clearTimeout(trackRefreshTimer); trackRefreshTimer = null; }
    }

    function safeClose() {
      var avplay = getAvPlay();
      if (!avplay) return;
      try { avplay.setSilentSubtitle(true); } catch (e0) {}
      try { avplay.stop(); } catch (e1) {}
      try { avplay.close(); } catch (e2) {}
    }

    function refreshTracks() {
      var avplay = getAvPlay();
      if (!avplay || !active) return;
      try {
        var all = avplay.getTotalTrackInfo() || [];
        var audios = [];
        var texts = [];
        for (var i = 0; i < all.length; i++) {
          var t = all[i];
          var info = parseExtraJson(t.extra_info);
          if (t.type === 'AUDIO') {
            audios.push({
              index: t.index,
              lang: String(info.language || 'und'),
              channels: info.channels || '',
              label: formatLang(info.language)
            });
          } else if (t.type === 'TEXT') {
            texts.push({
              index: t.index,
              lang: String(info.track_lang || info.language || 'und'),
              label: formatLang(info.track_lang || info.language)
            });
          }
        }
        audioTracks = audios;
        textTracks = texts;

        if (!preferredPtApplied && audios.length > 1) {
          for (var a = 0; a < audios.length; a++) {
            var lc = audios[a].lang.toLowerCase();
            if (lc === 'pt' || lc === 'por' || lc === 'pt-br') {
              try {
                avplay.setSelectTrack('AUDIO', audios[a].index);
                activeAudioIdx = audios[a].index;
                preferredPtApplied = true;
              } catch (se) {}
              break;
            }
          }
        }
        if (activeAudioIdx === -1 && audios.length > 0) {
          activeAudioIdx = audios[0].index;
        }
        notifyTracks();
      } catch (e) {}
    }

    function formatLang(code) {
      var c = String(code || '').toLowerCase();
      if (c === 'pt' || c === 'por' || c === 'pt-br') return 'Português';
      if (c === 'en' || c === 'eng') return 'Inglês';
      if (c === 'es' || c === 'spa' || c === 'es-mx' || c === 'es-419') return 'Espanhol';
      return c ? c.toUpperCase() : 'Padrão';
    }

    function notifyTracks() {
      if (cb.onTracks) {
        cb.onTracks({
          audioTracks: audioTracks,
          textTracks: textTracks,
          activeAudioIdx: activeAudioIdx,
          activeTextIdx: activeTextIdx
        });
      }
    }

    function stop() {
      active = false;
      clearTimers();
      safeClose();
      audioTracks = [];
      textTracks = [];
      activeAudioIdx = -1;
      activeTextIdx = -1;
      preferredPtApplied = false;
      if (cb.onSubtitle) cb.onSubtitle('');
    }

    function requestMediaTailorManifest(payload, done) {
      var xhr = new XMLHttpRequest();
      xhr.open('POST', payload.sessionInitUrl, true);
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.onreadystatechange = function () {
        if (xhr.readyState !== 4) return;
        if (xhr.status < 200 || xhr.status >= 300) {
          done(new Error('Falha ao iniciar sessão de vídeo (HTTP ' + xhr.status + ')'));
          return;
        }
        try {
          var mt = JSON.parse(xhr.responseText);
          var url = mt.manifestUrl || '';
          if (url.charAt(0) === '/') url = TAILOR_BASE + url;
          done(null, url);
        } catch (e) {
          done(new Error('Resposta inválida do servidor de vídeo'));
        }
      };
      xhr.onerror = function () {
        done(new Error('Erro de rede ao conectar ao servidor de vídeo'));
      };
      xhr.send(JSON.stringify(payload.bodyPayload || {}));
    }

    function startWithManifest(manifestUrl, payload, mode, allowFallback) {
      var avplay = getAvPlay();
      if (!avplay) {
        if (cb.onError) cb.onError('Player nativo (AVPlay) indisponível neste dispositivo.');
        return;
      }

      clearTimers();
      safeClose();
      active = true;
      currentMode = mode;
      lastTimeMs = -1;
      stallSeconds = 0;
      lastNudgeAt = 0;
      preferredPtApplied = false;
      activeAudioIdx = -1;
      activeTextIdx = -1;

      var drm = payload.drm || {};
      var failed = false;
      var prepared = false;
      var wvQueue = [];
      var wvBusy = false;

      function handleFailure(reason) {
        if (failed || !active) return;
        failed = true;
        wvQueue = [];
        clearTimers();
        safeClose();

        if (allowFallback && mode === 'widevine' && drm.playready && drm.playready.LA_URL) {
          if (cb.onStatus) cb.onStatus('Tentando licença alternativa (PlayReady)...');
          requestMediaTailorManifest(payload, function (mtErr, freshUrl) {
            if (!active) return;
            if (mtErr || !freshUrl) {
              active = false;
              if (cb.onError) cb.onError('Não foi possível reproduzir este título (' + reason + ').');
              return;
            }
            startWithManifest(freshUrl, payload, 'playready', false);
          });
          return;
        }

        active = false;
        if (cb.onError) cb.onError('Não foi possível reproduzir este título (' + reason + ').');
      }

      function processNextWidevine() {
        if (wvBusy || failed || !active || wvQueue.length === 0) return;
        wvBusy = true;

        var drmData = wvQueue.shift();
        var sessionId = String(drmData.session_id || '');
        var challengeBytes;
        try {
          challengeBytes = base64ToUint8Array(drmData.challenge);
        } catch (e) {
          wvBusy = false;
          handleFailure('challenge_decode');
          return;
        }

        var token = (drm.widevine && drm.widevine.headers && drm.widevine.headers['x-dt-auth-token']) || '';
        var xhr = new XMLHttpRequest();
        xhr.open('POST', drm.widevine.LA_URL, true);
        xhr.responseType = 'arraybuffer';
        xhr.setRequestHeader('Content-Type', 'application/octet-stream');
        if (token) xhr.setRequestHeader('x-dt-auth-token', token);
        xhr.onreadystatechange = function () {
          if (xhr.readyState !== 4) return;
          if (failed || !active) { wvBusy = false; return; }
          var bytes = xhr.response ? xhr.response.byteLength : 0;
          if (xhr.status >= 200 && xhr.status < 300 && bytes > 0) {
            try {
              var licenseB64 = arrayBufferToBase64(xhr.response);
              var param = sessionId + 'PARAM_START_POSITION' + licenseB64 + 'PARAM_START_POSITION';
              avplay.setDrm('WIDEVINE_CDM', 'widevine_license_data', param);
            } catch (instErr) {
              wvBusy = false;
              handleFailure('widevine_install');
              return;
            }
            wvBusy = false;
            processNextWidevine();
          } else {
            wvBusy = false;
            handleFailure('widevine_http_' + xhr.status);
          }
        };
        xhr.onerror = function () {
          wvBusy = false;
          handleFailure('widevine_network');
        };
        xhr.send(challengeBytes);
      }

      function sendPlayReadyLicense(drmData) {
        var challengeBytes;
        try {
          challengeBytes = base64ToUint8Array(drmData.challenge);
        } catch (e) {
          handleFailure('playready_decode');
          return;
        }
        var token = (drm.playready && drm.playready.headers && drm.playready.headers['x-dt-auth-token']) || '';
        var xhr = new XMLHttpRequest();
        xhr.open('POST', drm.playready.LA_URL, true);
        xhr.responseType = 'arraybuffer';
        xhr.setRequestHeader('Content-Type', 'text/xml; charset=utf-8');
        xhr.setRequestHeader('SOAPAction', '"http://schemas.microsoft.com/DRM/2007/03/protocols/AcquireLicense"');
        if (token) xhr.setRequestHeader('x-dt-auth-token', token);
        xhr.onreadystatechange = function () {
          if (xhr.readyState !== 4 || failed || !active) return;
          var bytes = xhr.response ? xhr.response.byteLength : 0;
          if (xhr.status >= 200 && xhr.status < 300 && bytes > 0) {
            try {
              avplay.setDrm('PLAYREADY', 'InstallLicense', arrayBufferToBase64(xhr.response));
            } catch (instErr) {
              handleFailure('playready_install');
            }
          } else {
            handleFailure('playready_http_' + xhr.status);
          }
        };
        xhr.onerror = function () {
          handleFailure('playready_network');
        };
        xhr.send(challengeBytes);
      }

      try {
        avplay.open(manifestUrl);
        avplay.setDisplayRect(0, 0, 1920, 1080);
        avplay.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX');
        try {
          avplay.setStreamingProperty('ADAPTIVE_INFO', 'STARTBITRATE=HIGHEST|SKIPBITRATE=LOWEST');
        } catch (propErr) {}

        if (mode === 'playready') {
          avplay.setDrm('PLAYREADY', 'SetProperties', JSON.stringify({
            DeleteLicenseAfterUse: true,
            GetChallenge: true,
            LicenseServer: drm.playready.LA_URL
          }));
        } else {
          avplay.setDrm('WIDEVINE_CDM', 'SetProperties', JSON.stringify({
            AppSession: 'mplay-' + Date.now(),
            DataType: 'MPEG-DASH'
          }));
        }

        avplay.setListener({
          onbufferingstart: function () {
            if (cb.onBuffering) cb.onBuffering(true);
          },
          onbufferingcomplete: function () {
            if (cb.onBuffering) cb.onBuffering(false);
            refreshTracks();
          },
          ondrmevent: function (drmEvent, drmData) {
            if (drmEvent === 'WIDEVINE_CDM' && drmData && drmData.name === 'Challenge' && drmData.challenge) {
              wvQueue.push(drmData);
              processNextWidevine();
            } else if (drmEvent === 'PLAYREADY' && drmData && drmData.name === 'Challenge' && drmData.challenge) {
              sendPlayReadyLicense(drmData);
            }
          },
          onsubtitlechange: function (duration, text) {
            if (cb.onSubtitle) {
              var cleanText = String(text || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
              cb.onSubtitle(activeTextIdx === -1 ? '' : cleanText);
            }
          },
          oncurrentplaytime: function (ms) {
            if (!active) return;
            var dur = 0;
            try { dur = avplay.getDuration() || 0; } catch (e) {}
            if (cb.onProgress) cb.onProgress(ms, dur, avplay.getState());
          },
          onstreamcompleted: function () {
            if (cb.onEnded) cb.onEnded();
          },
          onerror: function (err) {
            handleFailure(String(err));
          }
        });

        prepareTimer = setTimeout(function () {
          if (!prepared && !failed && active) {
            handleFailure('timeout_prepare');
          }
        }, 16000);

        if (cb.onStatus) cb.onStatus('Autenticando reprodução protegida...');
        avplay.prepareAsync(function () {
          if (failed || !active) return;
          prepared = true;
          if (prepareTimer) { clearTimeout(prepareTimer); prepareTimer = null; }
          try {
            try { avplay.setSilentSubtitle(true); } catch (se) {}
            refreshTracks();
            avplay.play();
            if (cb.onStarted) cb.onStarted(avplay.getDuration() || 0);

            // Re-scan tracks after pre-roll ad period (~22s) so movie tracks (PT audio / subtitles) are picked up
            trackRefreshTimer = setTimeout(function () {
              refreshTracks();
            }, 22000);

            // Stall watchdog for multi-period SSAI transitions
            watchdogTimer = setInterval(function () {
              if (!active) return;
              var st = '';
              var nowMs = 0;
              try {
                st = avplay.getState();
                nowMs = avplay.getCurrentTime();
              } catch (e) { return; }

              if (st === 'PLAYING') {
                if (nowMs === lastTimeMs) {
                  stallSeconds++;
                  var nowTs = Date.now();
                  if (stallSeconds >= 9 && (nowTs - lastNudgeAt) > 20000) {
                    lastNudgeAt = nowTs;
                    stallSeconds = 0;
                    try { avplay.seekTo(nowMs + 1500); } catch (je) {}
                  }
                } else {
                  stallSeconds = 0;
                  lastTimeMs = nowMs;
                }
              } else {
                stallSeconds = 0;
              }
            }, 1000);
          } catch (playErr) {
            handleFailure(playErr && playErr.message ? playErr.message : String(playErr));
          }
        }, function (prepErr) {
          if (prepareTimer) { clearTimeout(prepareTimer); prepareTimer = null; }
          handleFailure(prepErr && prepErr.message ? prepErr.message : String(prepErr));
        });
      } catch (outerErr) {
        handleFailure(outerErr && outerErr.message ? outerErr.message : String(outerErr));
      }
    }

    function playPayload(payload) {
      stop();
      currentPayload = payload;
      active = true;
      if (cb.onStatus) cb.onStatus('Iniciando sessão de streaming...');
      requestMediaTailorManifest(payload, function (err, manifestUrl) {
        if (!active) return;
        if (err || !manifestUrl) {
          active = false;
          if (cb.onError) cb.onError(err ? err.message : 'Manifesto indisponível');
          return;
        }
        startWithManifest(manifestUrl, payload, 'widevine', true);
      });
    }

    function togglePlayPause() {
      var avplay = getAvPlay();
      if (!avplay || !active) return '';
      try {
        var st = avplay.getState();
        if (st === 'PLAYING') {
          avplay.pause();
          return 'PAUSED';
        } else if (st === 'PAUSED' || st === 'READY') {
          avplay.play();
          return 'PLAYING';
        }
      } catch (e) {}
      return '';
    }

    function seekRelative(deltaMs) {
      var avplay = getAvPlay();
      if (!avplay || !active) return;
      try {
        var cur = avplay.getCurrentTime() || 0;
        var dur = avplay.getDuration() || 0;
        var target = cur + deltaMs;
        if (target < 0) target = 0;
        if (dur > 0 && target > dur - 3000) target = Math.max(0, dur - 3000);
        avplay.seekTo(target);
      } catch (e) {}
    }

    function cycleAudio() {
      var avplay = getAvPlay();
      if (!avplay || !active) return 'Áudio padrão';
      refreshTracks();
      if (audioTracks.length === 0) return 'Áudio padrão';
      var pos = -1;
      for (var i = 0; i < audioTracks.length; i++) {
        if (audioTracks[i].index === activeAudioIdx) { pos = i; break; }
      }
      var next = audioTracks[(pos + 1) % audioTracks.length];
      try {
        avplay.setSelectTrack('AUDIO', next.index);
        activeAudioIdx = next.index;
        notifyTracks();
        return 'Áudio: ' + next.label;
      } catch (e) {
        return 'Áudio: ' + next.label;
      }
    }

    function cycleSubtitle() {
      var avplay = getAvPlay();
      if (!avplay || !active) return 'Legenda: Desligada';
      refreshTracks();
      if (textTracks.length === 0) return 'Sem legendas no vídeo';
      if (activeTextIdx === -1) {
        var first = textTracks[0];
        try {
          avplay.setSilentSubtitle(false);
          avplay.setSelectTrack('TEXT', first.index);
          activeTextIdx = first.index;
          notifyTracks();
          return 'Legenda: ' + first.label;
        } catch (e) {}
      } else {
        var pos = -1;
        for (var i = 0; i < textTracks.length; i++) {
          if (textTracks[i].index === activeTextIdx) { pos = i; break; }
        }
        if (pos + 1 < textTracks.length) {
          var nxt = textTracks[pos + 1];
          try {
            avplay.setSilentSubtitle(false);
            avplay.setSelectTrack('TEXT', nxt.index);
            activeTextIdx = nxt.index;
            notifyTracks();
            return 'Legenda: ' + nxt.label;
          } catch (e2) {}
        } else {
          try { avplay.setSilentSubtitle(true); } catch (e3) {}
          activeTextIdx = -1;
          if (cb.onSubtitle) cb.onSubtitle('');
          notifyTracks();
          return 'Legenda: Desligada';
        }
      }
      return 'Legenda: Desligada';
    }

    return {
      playPayload: playPayload,
      stop: stop,
      togglePlayPause: togglePlayPause,
      seekRelative: seekRelative,
      cycleAudio: cycleAudio,
      cycleSubtitle: cycleSubtitle
    };
  }

  root.MPlayPlayer = {
    createPlayer: createPlayer
  };
})(typeof window !== 'undefined' ? window : this);
