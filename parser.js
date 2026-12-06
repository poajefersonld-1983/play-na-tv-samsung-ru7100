'use strict';

(function (root) {
  function sanitizeSeroval(raw) {
    return raw
      .replace(/:\s*u\b(?=[,}\]])/g, ':null')
      .replace(/:\s*[$@]\d+\b(?=[,}\]])/g, ':null')
      .replace(/([\[,])\s*(?:u|[$@]\d+)\b(?=[,\]])/g, '$1null');
  }

  function decodeNrStrings(html) {
    var results = [];
    var marker = '_n.ctx.s["nr"].q("';
    var idx = 0;
    while (true) {
      var start = html.indexOf(marker, idx);
      if (start === -1) break;
      var i = start + marker.length;
      var escaped = false;
      var end = -1;
      while (i < html.length) {
        var ch = html.charAt(i);
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          end = i;
          break;
        }
        i++;
      }
      if (end === -1) break;
      var jsonLiteral = html.slice(start + marker.length - 1, end + 1);
      try {
        results.push(JSON.parse(jsonLiteral));
      } catch (e) {}
      idx = end + 1;
    }
    return results;
  }

  function parseNrBlocks(html) {
    var strings = decodeNrStrings(html);
    var parsed = [];
    for (var i = 0; i < strings.length; i++) {
      var raw = strings[i].replace(/^\d+:/, '');
      try {
        parsed.push(JSON.parse(sanitizeSeroval(raw)));
      } catch (e) {}
    }
    return parsed;
  }

  function extractJsonObject(str, keyToken) {
    var pos = str.indexOf(keyToken);
    if (pos === -1) return null;
    var braceStart = str.indexOf('{', pos);
    if (braceStart === -1) return null;
    var depth = 0;
    var inString = false;
    var escaped = false;
    for (var i = braceStart; i < str.length; i++) {
      var ch = str.charAt(i);
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
      } else {
        if (ch === '"') inString = true;
        else if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) {
            var slice = str.slice(braceStart, i + 1);
            return JSON.parse(sanitizeSeroval(slice));
          }
        }
      }
    }
    return null;
  }

  function pickImageUrl(imgField) {
    if (!imgField) return '';
    if (typeof imgField === 'string') return imgField;
    if (imgField.poster) return imgField.poster;
    if (imgField.poster_alt) return imgField.poster_alt;
    if (imgField.backdrop) return imgField.backdrop;
    if (imgField.miniature) return imgField.miniature;
    if (Array.isArray(imgField)) {
      var i;
      for (i = 0; i < imgField.length; i++) {
        if (imgField[i] && imgField[i].type === 'POSTER' && imgField[i].url) return imgField[i].url;
      }
      for (i = 0; i < imgField.length; i++) {
        if (imgField[i] && imgField[i].url) return imgField[i].url;
      }
    }
    return '';
  }

  function slugFromLink(link, fallbackName) {
    if (link) {
      var m = link.match(/\/assistir\/([^/?#]+)\//);
      if (m && m[1]) return m[1];
    }
    if (fallbackName) {
      return String(fallbackName)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'titulo';
    }
    return 'titulo';
  }

  function normalizeCatalogItem(it) {
    if (!it || !it.id) return null;
    var link = it.link || it.href || '';
    if (!link && it.id) {
      link = '/assistir/' + slugFromLink(null, it.title || it.name) + '/' + it.id + '?origin=mplay_home';
    }
    if (link.indexOf('/assistir/') === -1) return null;
    var title = it.title || it.name || '';
    if (!title) return null;

    var rating = it.rating && it.rating.ageClassification ? String(it.rating.ageClassification) : '';
    var monetization = it.monetizationTypes || it.monetization_types || [];
    var isPaid = false;
    var badge = '';
    if (it.footer && it.footer.icon === 'dollar') {
      isPaid = true;
      badge = 'Aluguel / Assinatura';
    } else if (Array.isArray(monetization) && monetization.length > 0) {
      if (monetization.indexOf('AVOD') !== -1 || monetization.indexOf('FREE') !== -1) {
        badge = 'Grátis';
      } else if (monetization.indexOf('TVOD') !== -1) {
        isPaid = true;
        badge = 'Aluguel';
      } else if (monetization.indexOf('SVOD') !== -1) {
        isPaid = true;
        badge = 'Assinatura';
      }
    } else if (rating) {
      badge = rating === 'L' ? 'Livre' : rating + '+';
    }

    var restrictedBy = it.restrictedBy || it.restricted_by || [];
    var requiresLogin = Array.isArray(restrictedBy) && restrictedBy.indexOf('not_atp_user_guest_mlb') !== -1;

    return {
      id: String(it.id),
      slug: slugFromLink(link, title),
      title: title,
      description: it.description || it.overview || '',
      type: it.type === 'SHOW' ? 'SHOW' : 'MOVIE',
      year: it.year || '',
      rating: rating,
      posterUrl: it.imageUrl || pickImageUrl(it.images),
      backdropUrl: (it.images && it.images.backdrop) || it.imageUrl || pickImageUrl(it.images),
      url: link.charAt(0) === '/' ? 'https://play.mercadolivre.com.br' + link : link,
      badge: badge,
      isPaid: isPaid,
      requiresLogin: requiresLogin
    };
  }

  function extractUserLogged(blocks) {
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      if (b && b.sharedState && typeof b.sharedState.userLogged !== 'undefined') {
        return !!b.sharedState.userLogged;
      }
    }
    return false;
  }

  function extractCatalog(html) {
    if (!html || html.length < 10000) {
      return { ok: false, reason: 'short_html', userLogged: false, sections: [], items: [] };
    }
    var blocks = parseNrBlocks(html);
    var userLogged = extractUserLogged(blocks);
    var sections = [];
    var items = [];
    var seen = {};

    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      if (!b || typeof b !== 'object') continue;

      if (Array.isArray(b.data)) {
        for (var c = 0; c < b.data.length; c++) {
          var car = b.data[c];
          if (!car || !Array.isArray(car.items) || car.items.length === 0) continue;
          var secItems = [];
          for (var k = 0; k < car.items.length; k++) {
            var norm = normalizeCatalogItem(car.items[k]);
            if (norm) {
              secItems.push(norm);
              if (!seen[norm.id]) {
                seen[norm.id] = true;
                items.push(norm);
              }
            }
          }
          if (secItems.length > 0) {
            sections.push({
              title: car.title || 'Catálogo',
              items: secItems
            });
          }
        }
      } else if (Array.isArray(b.items)) {
        var searchItems = [];
        for (var s = 0; s < b.items.length; s++) {
          var sNorm = normalizeCatalogItem(b.items[s]);
          if (sNorm) {
            searchItems.push(sNorm);
            if (!seen[sNorm.id]) {
              seen[sNorm.id] = true;
              items.push(sNorm);
            }
          }
        }
        if (searchItems.length > 0) {
          sections.push({
            title: b.title || 'Resultados da busca',
            items: searchItems
          });
        }
      }
    }

    return {
      ok: items.length > 0,
      userLogged: userLogged,
      sections: sections,
      items: items
    };
  }

  function mapEpisodesList(rawEpisodes, seasonIndex, showSlug) {
    if (!Array.isArray(rawEpisodes)) return [];
    var out = [];
    for (var i = 0; i < rawEpisodes.length; i++) {
      var ep = rawEpisodes[i];
      if (!ep || !ep.id) continue;
      var epLabel = ep.episode_label || ep.episodeLabel || String(i + 1);
      var durMin = ep.duration ? Math.round(ep.duration / 60) + ' min' : '';
      out.push({
        id: String(ep.id),
        number: epLabel,
        seasonIndex: seasonIndex || 1,
        name: ep.name || ('Episódio ' + epLabel),
        description: ep.description || ep.overview || '',
        durationLabel: durMin,
        imageUrl: pickImageUrl(ep.images),
        playerUrl: 'https://play.mercadolivre.com.br/assistir/' + (showSlug || 'serie') + '/' + ep.id + '/player?origin=mplay_home'
      });
    }
    return out;
  }

  function extractDetail(html, fallbackItem) {
    var blocks = parseNrBlocks(html || '');
    var userLogged = extractUserLogged(blocks);
    var data = null;
    var seasonContent = null;

    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      if (!b || typeof b !== 'object') continue;
      if (b.pageProps && b.pageProps.data && b.pageProps.data.id) {
        data = b.pageProps.data;
      }
      if (b.content && Array.isArray(b.content.episodes)) {
        seasonContent = b.content;
      }
    }

    var base = fallbackItem || {};
    var id = (data && data.id) || base.id || '';
    var title = (data && (data.title || data.fullTitle)) || base.title || '';
    var slug = slugFromLink(base.url, title) || base.slug || 'titulo';
    var type = (data && data.type) || base.type || 'MOVIE';
    var metadata = (data && Array.isArray(data.metadata)) ? data.metadata : [];
    var rating = (data && data.rating && data.rating.ageClassification) ? data.rating.ageClassification : (base.rating || '');
    var posterUrl = (data && data.images && (data.images.miniature || data.images.backdrop)) || base.posterUrl || '';
    var backdropUrl = (data && data.images && (data.images.backdrop || data.images.miniature)) || base.backdropUrl || posterUrl;
    var restriction = (data && data.restriction) || null;
    var seasons = (data && Array.isArray(data.seasons)) ? data.seasons : [];
    var currentSeasonIdx = (seasonContent && seasonContent.index) || 1;
    var episodes = seasonContent ? mapEpisodesList(seasonContent.episodes, currentSeasonIdx, slug) : [];

    var playerUrl = '';
    if (type === 'SHOW' && episodes.length > 0) {
      playerUrl = episodes[0].playerUrl;
    } else if (id) {
      playerUrl = 'https://play.mercadolivre.com.br/assistir/' + slug + '/' + id + '/player?origin=mplay_home';
    }

    return {
      ok: !!(id && title),
      userLogged: userLogged,
      id: id,
      slug: slug,
      title: title,
      description: (data && data.description) || base.description || '',
      metadata: metadata,
      rating: rating,
      type: type,
      posterUrl: posterUrl,
      backdropUrl: backdropUrl,
      restriction: restriction,
      seasons: seasons,
      currentSeasonIndex: currentSeasonIdx,
      episodes: episodes,
      playerUrl: playerUrl
    };
  }

  function extractSeasonEpisodes(jsonText, showSlug) {
    var obj = typeof jsonText === 'string' ? JSON.parse(jsonText) : jsonText;
    var content = obj && obj.content;
    if (!content) return [];
    return mapEpisodesList(content.episodes || [], content.index || 1, showSlug);
  }

  function extractPlayerPayload(html) {
    if (!html || html.length < 15000) {
      return { ok: false, reason: 'outdated_or_short_html', htmlLength: html ? html.length : 0 };
    }
    if (html.indexOf('sessionInitUrl') === -1) {
      if (html.indexOf('not_atp_user_guest') !== -1 || /Crie a sua conta|Entre na sua conta/i.test(html)) {
        return { ok: false, reason: 'login_required', htmlLength: html.length };
      }
      if (/alugar|assinatura|assinar|tvod|svod|indispon/i.test(html)) {
        return { ok: false, reason: 'subscription_or_rental_required', htmlLength: html.length };
      }
      return { ok: false, reason: 'no_playback_data', htmlLength: html.length };
    }

    var blocks = decodeNrStrings(html);
    var target = null;
    for (var i = 0; i < blocks.length; i++) {
      if (blocks[i].indexOf('"sessionInitUrl"') !== -1) {
        target = blocks[i];
        break;
      }
    }
    if (!target) {
      target = html.replace(/\\u002F/g, '/').replace(/\\"/g, '"');
    }

    var parsed = null;
    try {
      parsed = JSON.parse(sanitizeSeroval(target));
    } catch (e) {
      parsed = null;
    }

    var playbackContent = null;
    var sourceObj = null;
    if (parsed && parsed.pageProps && parsed.pageProps.dehydratedState && parsed.pageProps.dehydratedState.queries) {
      var queries = parsed.pageProps.dehydratedState.queries;
      for (var q = 0; q < queries.length; q++) {
        var data = queries[q] && queries[q].state && queries[q].state.data;
        if (data && data.playbackContent && data.playbackContent.source && data.playbackContent.source.sessionInitUrl) {
          playbackContent = data.playbackContent;
          sourceObj = data.playbackContent.source;
          break;
        }
      }
    }

    if (!sourceObj) {
      sourceObj = extractJsonObject(target, '"source":');
      playbackContent = extractJsonObject(target, '"playbackContent":');
    }

    if (!sourceObj || !sourceObj.sessionInitUrl) {
      return { ok: false, reason: 'missing_mediatailor', htmlLength: html.length };
    }

    return {
      ok: true,
      sessionInitUrl: sourceObj.sessionInitUrl,
      bodyPayload: sourceObj.bodyPayload || {},
      drm: sourceObj.drm || {},
      poster: sourceObj.poster || (playbackContent && playbackContent.posterUrl) || '',
      playbackContent: playbackContent,
      audioTracks: (playbackContent && playbackContent.audios) || [],
      subtitleTracks: (playbackContent && playbackContent.subtitles) || []
    };
  }

  root.MPlayParser = {
    extractCatalog: extractCatalog,
    extractDetail: extractDetail,
    extractSeasonEpisodes: extractSeasonEpisodes,
    extractPlayerPayload: extractPlayerPayload
  };
})(typeof window !== 'undefined' ? window : this);
