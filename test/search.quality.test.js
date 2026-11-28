/* node test/search.quality.test.js — web_search answers the QUERY, not where the PC appears to be (2026-11-20).

   Live-found: the reader's first engine, headless Bing, geolocated this PC as Mexico City and ignored the place in the
   query. "plumbers Manchester book online" came back as hymn lyrics, Mexico City plumbers, then WhatsApp threads — ten
   rows, so "first non-empty engine wins" took them, DuckDuckGo (real Manchester plumbers) never ran, and the market's
   CLIENT OUTREACH kit found 0 leads twice. DuckDuckGo's own page also mixes in ads whose links bounce through
   duckduckgo.com/y.js. This test pins, with fixture result lists and no network:
     A. the ad filter (searchquality.isSearchAd / dropAds, and the DDG HTML + lite parsers in web.js);
     B. the relevance gate (searchquality.judgeRelevance) on the live-captured result lists;
     C. the reader's engine loop: an off-topic engine is passed over and the next engine answers;
     D. the conservative edges: unjudgeable queries pass, and when nothing passes the best engine answers in full;
     E. web_search hands those rows to the agent with one line saying they may be loose, never as "throttling";
     F. the release hunt's queries (2026-11-27): a typo, another language, an inflected or respelled place name.

   D to F (release hunt 2026-11-27): the relevance verdict was also used as a FILTER. It matches words, so it kept 0 or
   1 rows where v0.15.4 returned 4 to 8 for "pyhton", "Cologne emergency dentist", "погода Москва завтра" and more, and
   web_search told the agent the engines were throttled. The verdict now only chooses between engines: no row is
   dropped for topic, and an engine that returned rows always has them returned. Only ads are dropped. */
'use strict';
const A = require('./_assert.js');
const Q = require('../sidecar/tools/builtin/searchquality.js');
const { makeWebReader } = require('../sidecar/tools/builtin/webreader.js');
const { makeWebTools } = require('../sidecar/tools/builtin/web.js');

const QUERY = 'plumbers Manchester book online';

// live capture 2026-11-20, headless Bing on this PC, forced as the only engine
const BING_LIVE = [
  { title: 'WhatsApp Web', url: 'https://web.whatsapp.com/', snippet: 'Log in to WhatsApp Web for simple, reliable and private messaging on your desktop.' },
  { title: 'Is Whatsapp web down? - Lowyat.NET', url: 'https://forum.lowyat.net/topic/5538738', snippet: 'Is Whatsapp web down? Kopitiam' },
  { title: 'Whatsapps hacked - Lowyat.NET', url: 'https://forum.lowyat.net/topic/5519898', snippet: '' },
  { title: 'Microsoft Community', url: 'https://www.answers.microsoft.com/ja-jp/windows/forum/all/x', snippet: '' },
  { title: 'WhatsApp malware - Lowyat.NET', url: 'https://forum.lowyat.net/topic/5580272', snippet: '' },
  { title: 'those use ipon watsapp web browser - Lowyat.NET', url: 'https://forum.lowyat.net/topic/5556449', snippet: '' },
  { title: 'Change WhatsApp number without notifying - Lowyat.NET', url: 'https://forum.lowyat.net/topic/5543187', snippet: '' },
  { title: 'Back up all whatsapp chat history with media to PC - Lowyat.NET', url: 'https://forum.lowyat.net/topic/5543382', snippet: '' },
  { title: 'FB, IG & Whatsapp Subscriptions Are Here! - Lowyat.NET', url: 'https://forum.lowyat.net/topic/5566080', snippet: '' }
];
// the shapes the earlier live runs reported: hymn lyrics, then the right trade in the wrong city (&cc=US / &mkt=en-US)
const BING_HYMNS = [
  { title: 'Himnos y Cánticos del Evangelio - Letras', url: 'https://himnos.example.mx/letras', snippet: 'Letra del himno: Cuán grande es Él, alabanza y adoración.' },
  { title: 'Himnario Bautista — 100 himnos', url: 'https://himnario.example.mx/', snippet: 'Cantos para la iglesia, letras y acordes.' },
  { title: 'Alabanzas cristianas letras', url: 'https://alabanzas.example.mx/', snippet: 'Las mejores alabanzas con letra.' }
];
const BING_WRONG_CITY = [
  { title: 'Plumbers in Mexico City — Book Online', url: 'https://plomeros-cdmx.example.mx/', snippet: 'Licensed plumbers in Ciudad de México. Book online today.' },
  { title: 'Plomeros CDMX 24 horas', url: 'https://plomeria.example.mx/cdmx', snippet: 'Plumbers available across Mexico City, book an appointment online.' },
  { title: 'Best plumbers near Polanco', url: 'https://polanco.example.mx/plumbers', snippet: 'Find plumbers in Polanco and book online.' }
];
// live capture 2026-11-20, duckduckgo.com (the JS app), headless — 3 ads first, then organic rows
const DDG_LIVE = [
  { title: 'Manchester Plumbing Services - Save Time & Money', url: 'https://duckduckgo.com/y.js?ad_domain=myjobquote.co.uk&ad_provider=bingv7aa&ad_type=txad&click_metadata=x', snippet: 'Compare quotes from Manchester plumbers.' },
  { title: 'Get Free Quotes - Free, Easy Quotes On MyWorkman', url: 'https://duckduckgo.com/y.js?ad_domain=myworkman.co.uk&ad_provider=bingv7aa&ad_type=txad', snippet: '' },
  { title: 'Fast Emergency Plumber - Day or Night Heating', url: 'https://duckduckgo.com/y.js?ad_domain=emergencyplumberbath.com&ad_provider=bingv7aa&ad_type=txad', snippet: '' },
  { title: 'manchesterplumbers.online', url: 'https://manchesterplumbers.online/', snippet: '' },
  { title: 'Plumbers in Manchester - Book Online in Minutes | JustFix', url: 'https://www.justfix.app/plumbers-in-manchester', snippet: '' },
  { title: 'Local Plumber Manchester', url: 'https://localplumbermanchester.co.uk/', snippet: '' },
  { title: 'Plumber in Manchester | Central Heat Plumb', url: 'https://centralheatplumbhub.com/', snippet: '' },
  { title: 'Plumber Manchester | Find Plumbers Near Me | 24/7 Emergency Plumber', url: 'https://housekeep.com/tradespeople/plumber/regions-city/manchester/', snippet: '' },
  { title: 'Find 42+ Trusted Plumbers in Manchester - Checkatrade', url: 'https://www.checkatrade.com/Search/Plumber/in/Manchester', snippet: '' },
  { title: 'Expert Local Plumbers in Manchester & The North West | SR Plumbing', url: 'https://www.sr-plumbing.co.uk/', snippet: '' },
  { title: 'Best Plumber Service in Manchester', url: 'https://fastplumbermanchester.online/', snippet: '' },
  { title: 'Manchester Plumbers', url: 'https://manchesterplumbers.net/', snippet: '' }
];

(async () => {
  // ---- A. the ad filter ----
  {
    A.ok(Q.isSearchAd(DDG_LIVE[0].url), 'A: a duckduckgo.com/y.js bounce is an ad');
    A.ok(Q.isSearchAd('https://www.bing.com/aclick?ld=e8x&u=aHR0cHM6Ly9leGFtcGxlLmNvbQ'), 'A: a bing /aclick bounce is an ad');
    A.ok(!Q.isSearchAd('https://manchesterplumbers.online/'), 'A: an organic link is not an ad');
    A.ok(!Q.isSearchAd('https://example.com/y.js'), 'A: a y.js on any other host is not an ad');
    A.ok(!Q.isSearchAd('https://duckduckgo.com/about'), 'A: duckduckgo itself is not an ad');
    const kept = Q.dropAds(DDG_LIVE);
    A.eq(kept.length, 9, 'A: the 3 ad rows of the live DDG page are dropped, the 9 organic rows kept');
    A.ok(kept.every(r => !/duckduckgo\.com\/y\.js/.test(r.url)), 'A: no y.js link survives');
    // the HTTP DuckDuckGo parsers (html + lite endpoints) drop the same bounce
    const { parseDDGHtml, parseDDGLite } = makeWebTools({ fetchImpl: async () => ({ status: 200, text: async () => '', headers: { get: () => '' } }), lookup: null })._internals;
    const html = '<a class="result__a" href="https://duckduckgo.com/y.js?ad_domain=ad.example&amp;ad_type=txad">Ad Plumber</a><a class="result__snippet">ad</a>'
      + '<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.justfix.app%2Fplumbers-in-manchester">Plumbers in Manchester</a><a class="result__snippet">book</a>';
    const hrows = parseDDGHtml(html);
    A.eq(hrows.map(r => r.url), ['https://www.justfix.app/plumbers-in-manchester'], 'A: parseDDGHtml drops the y.js ad and keeps the organic row');
    const lite = '<a class="result-link" href="https://duckduckgo.com/y.js?ad_domain=ad.example">Ad</a><td class="result-snippet">ad</td>'
      + '<a class="result-link" href="https://localplumbermanchester.co.uk/">Local Plumber Manchester</a><td class="result-snippet">x</td>';
    A.eq(parseDDGLite(lite).map(r => r.url), ['https://localplumbermanchester.co.uk/'], 'A: parseDDGLite drops the y.js ad too');
    // the in-page extractors carry the same test (they cap at 12 rows, so an ad must not take an organic row's slot)
    const R = makeWebReader({ makeDriver: () => ({}), idleMs: 3600000 });
    A.ok(/y\\\\\.js/.test(R._internals.EXTRACT_DDG_MAIN) && /aclick/.test(R._internals.EXTRACT_BING), 'A: both in-page extractors skip ad links');
    R.close();
  }

  // ---- B. the relevance gate on the live-captured lists ----
  {
    const terms = Q.queryTerms(QUERY);
    A.eq(terms.terms, ['plumber', 'manchester', 'book'], 'B: distinctive words: filler ("online") dropped, plurals stemmed');
    A.eq(terms.anchors, ['manchester'], 'B: the capitalised place is the anchor');
    A.eq(Q.queryTerms('Plumbers in Manchester').anchors, ['manchester'], 'B: a sentence-case first word does not anchor when a name follows');
    A.eq(Q.queryTerms('Manchester plumbers').anchors, ['manchester'], 'B: a capitalised first word anchors when it is the only capital');

    const bing = Q.judgeRelevance(QUERY, BING_LIVE);
    A.ok(bing.judged && !bing.pass && bing.onTopic.length === 0, 'B: the live Bing WhatsApp list is off-topic: ' + JSON.stringify({ pass: bing.pass, on: bing.onTopic.length }));
    A.ok(!Q.judgeRelevance(QUERY, BING_HYMNS).pass, 'B: hymn lyrics are off-topic');
    const wrongCity = Q.judgeRelevance(QUERY, BING_WRONG_CITY);
    A.ok(!wrongCity.pass && wrongCity.onTopic.length === 0, 'B: plumbers in the WRONG city are off-topic (the anchor is missing)');
    const ddg = Q.judgeRelevance(QUERY, Q.dropAds(DDG_LIVE));
    A.ok(ddg.pass && ddg.onTopic.length === 9, 'B: the live DDG organic list passes, every row on-topic: ' + ddg.onTopic.length);
    // a mostly-relevant list with a little noise still passes; one stray hit in ten does not
    const mixed = Q.dropAds(DDG_LIVE).slice(0, 3).concat(BING_LIVE.slice(0, 6));
    A.ok(Q.judgeRelevance(QUERY, mixed).pass, 'B: 3 on-topic rows of 9 pass (>= 30%)');
    A.ok(!Q.judgeRelevance(QUERY, Q.dropAds(DDG_LIVE).slice(0, 1).concat(BING_LIVE)).pass, 'B: 1 on-topic row of 10 does not');
    // accents fold, other scripts match as substrings
    A.ok(Q.judgeRelevance('café München', [{ title: 'Cafe Munchen Altstadt', url: 'https://x.example/', snippet: '' }]).pass, 'B: accents fold both ways');
    A.ok(Q.judgeRelevance('東京 ラーメン', [{ title: '東京のおすすめラーメン10選', url: 'https://x.example/', snippet: '' }]).pass, 'B: CJK words match as substrings');
  }

  // ---- C. the reader: an off-topic engine is passed over for one that is on-topic ----
  const fakeReader = (pages) => {
    const navigations = [];
    const driver = {
      navigate: async (url) => { navigations.push(url); },
      lastResponse: () => ({ status: 200 }),
      evalPublic: async () => {
        const url = navigations[navigations.length - 1];
        return { value: /bing/.test(url) ? pages.bing : pages.ddg };
      },
      getText: async () => '',
      close: async () => {}
    };
    return { r: makeWebReader({ makeDriver: () => driver, idleMs: 3600000 }), navigations };
  };
  {
    const { r, navigations } = fakeReader({ bing: BING_LIVE, ddg: DDG_LIVE });
    const out = await r.search(QUERY);
    A.eq(out.engine, 'duckduckgo', 'C: Bing\'s off-topic rows are passed over, DuckDuckGo answers');
    A.eq(out.results.length, 9, 'C: with its 9 organic rows (ads dropped)');
    A.ok(out.results.every(x => /manchester/i.test(x.title + x.url)), 'C: every row is about Manchester');
    A.eq(out.offTopic, ['bing'], 'C: and the answer names the engine it passed over');
    A.eq(navigations.length, 2, 'C: one navigation per engine');
    r.close();
  }
  {
    const { r, navigations } = fakeReader({ bing: Q.dropAds(DDG_LIVE), ddg: [] });
    const out = await r.search(QUERY);
    A.ok(out.engine === 'bing' && !out.offTopic && !out.loose && navigations.length === 1, 'C: an on-topic first engine still wins at once, no second navigation, not marked loose');
    r.close();
  }

  // ---- D. conservative edges ----
  {
    // nothing passes: the engine with the best on-topic share answers with ALL its rows (no row is dropped for topic)
    const oneOfTen = Q.dropAds(DDG_LIVE).slice(0, 1).concat(BING_LIVE);
    const { r } = fakeReader({ bing: oneOfTen, ddg: BING_HYMNS });
    const out = await r.search(QUERY);
    A.eq([out.engine, out.results.length], ['bing', 10], 'D: no engine passes -> the better engine answers with every row it returned');
    A.eq(out.results.map(x => x.url), oneOfTen.map(x => x.url), 'D: the same rows in the same order, as v0.15.4 returned them');
    A.eq(out.offTopic, ['bing', 'duckduckgo'], 'D: both engines named as below the bar');
    A.eq(out.loose, true, 'D: and the answer is marked loose, so web_search can say so');
    r.close();
    // nothing on-topic anywhere: the first engine's rows stand (an equal share keeps the earlier engine), never zero rows
    const { r: r2 } = fakeReader({ bing: BING_LIVE, ddg: BING_HYMNS });
    const out2 = await r2.search(QUERY);
    A.eq([out2.engine, out2.results.length, out2.loose], ['bing', 9, true], 'D: all below the bar -> the first engine\'s rows, marked loose, never zero rows');
    A.eq(out2.offTopic, ['bing', 'duckduckgo'], 'D: with both engines named');
    r2.close();
    // the share decides, not the order: 1 on-topic row of 4 beats 1 of 10 (neither passes: 4 rows need 2)
    const oneOfFour = Q.dropAds(DDG_LIVE).slice(1, 2).concat(BING_HYMNS);
    const { r: r3 } = fakeReader({ bing: oneOfTen, ddg: oneOfFour });
    const out3 = await r3.search(QUERY);
    A.eq([out3.engine, out3.results.length, out3.loose], ['duckduckgo', 4, true], 'D: no engine passes -> the better on-topic share answers, whole');
    r3.close();
    // ads stay dropped whichever engine answers: a paid placement is never a row
    const ads = [DDG_LIVE[0], { title: 'Plumbers ad', url: 'https://www.bing.com/aclick?ld=e8x&u=aHR0cHM6Ly9leGFtcGxlLmNvbQ', snippet: '' }];
    const { r: r4 } = fakeReader({ bing: ads.concat(BING_HYMNS), ddg: ads.concat(BING_LIVE) });
    const out4 = await r4.search(QUERY);
    A.eq(out4.results.map(x => x.url), BING_HYMNS.map(x => x.url), 'D: a loose answer still carries no ad link');
    r4.close();
    // the browser dies on the way to the second engine: the rows the first engine returned still answer
    const dying = {
      navigate: async (url) => { if (!/bing/.test(url)) throw new Error('browser unavailable: could not attach to Chromium on port 0'); },
      lastResponse: () => ({ status: 200 }), evalPublic: async () => ({ value: BING_LIVE }), getText: async () => '', close: async () => {}
    };
    const r5 = makeWebReader({ makeDriver: () => dying, idleMs: 3600000 });
    const out5 = await r5.search(QUERY);
    A.eq([out5.engine, out5.results.length, out5.loose, !!out5.launchFailed], ['bing', 9, true, false], 'D: a browser lost before the second engine still hands back the first engine\'s rows');
    const down = r5.available();
    A.ok(down.ok === false && down.launchFailed === true, 'D: and the dead browser is held down and named for the next search');
    r5.close();
    A.eq([Q.judgeRelevance(QUERY, oneOfTen).share, Q.judgeRelevance(QUERY, BING_HYMNS).share, Q.judgeRelevance('q', BING_LIVE).share, Q.judgeRelevance(QUERY, []).share], [0.1, 0, 1, 0],
      'D: the verdict carries the on-topic share that ranks the engines');
    // a query with no distinctive words cannot be judged: the first engine's rows stand, as before
    for (const q of ['q', 'how to', 'site:example.com', '-spam']) {
      const v = Q.judgeRelevance(q, BING_LIVE);
      A.ok(!v.judged && v.pass, 'D: "' + q + '" is not judged');
    }
    A.ok(!Q.judgeRelevance(QUERY, []).pass, 'D: an empty list never passes');
  }

  // ---- E. web_search: rows from an engine below the bar reach the agent, with one honest line; "throttling" is for engines that gave nothing ----
  const stubFetch = async () => ({ status: 500, text: async () => '', headers: { get: () => '' } });
  const LOOSE_LINE = 'Note: these results may be only loosely related to the query. If they miss, reword it and search again.\n';
  {
    const { r } = fakeReader({ bing: BING_LIVE, ddg: BING_HYMNS });
    const w = makeWebTools({ fetchImpl: stubFetch, lookup: null, reader: r });
    let res = null, err = null;
    try { res = await w.webSearch(QUERY); } catch (e) { err = e; }
    A.ok(!err && res && res.source === 'browser' && res.results.length === 8, 'E: no engine passes -> the search still answers from the browser rung (8 of its 9 rows, the tool\'s limit): ' + (err ? JSON.stringify(err.__errors) : JSON.stringify(res && [res.source, res.results.length])));
    A.ok(res && /loosely related/.test(res.looseNote || ''), 'E: and says the rows may be loose');
    const out = await w.searchTool.run({ query: QUERY }, {});
    A.eq(out.summary, '8 result(s) via browser', 'E: the tool summary keeps its shape');
    A.ok(String(out.content).indexOf(LOOSE_LINE + '[BEGIN EXTERNAL WEB CONTENT') === 0, 'E: one station line ahead of the fenced results tells the agent they may be loose and to reword: ' + String(out.content).slice(0, 140));
    A.ok(!/throttl|declined|No results/i.test(String(out.content)) && /WhatsApp Web/.test(String(out.content)), 'E: the rows are in the answer, and nothing calls it throttling');
    r.close();
  }
  {
    // an engine that clears the bar answers with no such line (the Manchester case stays as it was)
    const { r } = fakeReader({ bing: BING_LIVE, ddg: DDG_LIVE });
    const w = makeWebTools({ fetchImpl: stubFetch, lookup: null, reader: r });
    const out = await w.searchTool.run({ query: QUERY }, {});
    A.ok(out.summary === '8 result(s) via browser' && !/loosely related/.test(String(out.content)) && /manchester/i.test(String(out.content)), 'E: an on-topic engine\'s answer carries no loose line: ' + out.summary);
    r.close();
  }
  {
    // engines that really gave nothing: the throttling answer is unchanged (a reader double: no rows from any engine)
    const dry = { available: () => ({ ok: true }), search: async () => ({ engine: '', results: [] }), close: () => {} };
    const w = makeWebTools({ fetchImpl: stubFetch, lookup: null, reader: dry });
    const out = await w.searchTool.run({ query: QUERY }, {});
    A.eq(out.summary, 'engines throttled — no results', 'E: with no rows from any engine the answer is still the throttling one');
    A.ok(/browser: 0 results/.test(String(out.content)) && !/loosely related/.test(String(out.content)), 'E: and it names the browser rung as empty: ' + String(out.content).slice(0, 200));
  }

  // ---- F. the release hunt's queries: the engine understood the query, its rows just do not repeat the words ----
  {
    const row = (title, url, snippet) => ({ title, url, snippet: snippet || '' });
    const HUNT = [
      ['pyhton', 'the engine corrected a typo', [
        row('Welcome to Python.org', 'https://www.python.org/', 'The official home of the Python Programming Language.'),
        row('Python Tutorial', 'https://www.w3schools.com/python/', 'Well organized tutorials.'),
        row('Download Python', 'https://www.python.org/downloads/', 'Download the latest version of Python.')]],
      ['Cologne emergency dentist', 'rows in the place\'s own language', [
        row('Zahnärztlicher Notdienst Köln', 'https://www.zahnaerztlicher-notdienst-koeln.de/', 'Notdienst der Kölner Zahnärzte.'),
        row('Zahnarzt Notdienst Köln', 'https://www.av-notdienst.de/koeln', 'Den diensthabenden Zahnarzt in Köln finden.'),
        row('Zahnklinik Köln - Notfallsprechstunde', 'https://www.uk-koeln.de/zahnklinik/notfall', 'Notfallsprechstunde der Uniklinik Köln.')]],
      ['погода Москва завтра', 'an inflected place name', [
        row('Погода в Москве на завтра', 'https://yandex.ru/pogoda/moscow/details/tomorrow', 'Подробный прогноз погоды в Москве на завтра.'),
        row('Прогноз погоды в Москве на завтра', 'https://meteoinfo.ru/forecasts/russia/moscow-area/moscow', 'Погода в Москве завтра: температура, осадки.'),
        row('Погода в Москве завтра', 'https://weather.rambler.ru/v-moskve/tomorrow/', 'Точный прогноз на завтра в Москве.')]],
      ['restauracje Warszawa', 'an inflected place name, one row in four spelling it as asked', [
        row('Najlepsze restauracje w Warszawie', 'https://pl.tripadvisor.com/Restaurants-g274856-Warsaw.html', 'Restauracje w Warszawie: zobacz opinie.'),
        row('Restauracje w Warszawie | Top 50', 'https://www.gdziezjesc.pl/restauracje-w-warszawie', 'Ranking restauracji w Warszawie.'),
        row('Gdzie zjeść w Warszawie?', 'https://kukbuk.pl/gdzie-zjesc-w-warszawie', 'Polecane restauracje w stolicy.'),
        row('Restauracje warszawskie z gwiazdką Michelin', 'https://guide.michelin.com/pl/pl/mazowieckie/warszawa/restaurants', 'Warszawa: restauracje w przewodniku MICHELIN.')]],
      ['Kiev restaurants open late', 'a place spelled another way', [
        row('THE 10 BEST Late Night Restaurants in Kyiv', 'https://www.tripadvisor.com/Restaurants-g294474-zfp8-Kyiv.html', 'Best late night restaurants in Kyiv, Ukraine.'),
        row('Where to eat late in Kyiv', 'https://kyivindependent.com/where-to-eat-late-kyiv/', 'Restaurants open after midnight.'),
        row('24-hour restaurants in Kyiv', 'https://destinations.com.ua/eat/24-hour-restaurants-kyiv', 'Round-the-clock places to eat.')]]
    ];
    for (const [query, why, rows] of HUNT) {
      const { r } = fakeReader({ bing: rows, ddg: rows });
      const out = await r.search(query);
      A.eq([out.engine, out.results.map(x => x.url), out.loose], ['bing', rows.map(x => x.url), true], 'F: "' + query + '" (' + why + ') returns every row of the first engine, marked loose');
      r.close();
    }
  }

  A.report('search.quality.test');
})().catch(e => { console.error(e); process.exit(1); });
