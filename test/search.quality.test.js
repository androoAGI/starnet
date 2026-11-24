/* node test/search.quality.test.js — web_search answers the QUERY, not where the PC appears to be (2026-11-20).

   Live-found: the reader's first engine, headless Bing, geolocated this PC as Mexico City and ignored the place in the
   query. "plumbers Manchester book online" came back as hymn lyrics, Mexico City plumbers, then WhatsApp threads — ten
   rows, so "first non-empty engine wins" took them, DuckDuckGo (real Manchester plumbers) never ran, and the market's
   CLIENT OUTREACH kit found 0 leads twice. DuckDuckGo's own page also mixes in ads whose links bounce through
   duckduckgo.com/y.js. This test pins, with fixture result lists and no network:
     A. the ad filter (searchquality.isSearchAd / dropAds, and the DDG HTML + lite parsers in web.js);
     B. the relevance gate (searchquality.judgeRelevance) on the live-captured result lists;
     C. the reader's engine loop: an off-topic engine counts as dry and the next engine answers;
     D. the conservative edges: unjudgeable queries pass, and when nothing passes only on-topic rows survive. */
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

  // ---- C. the reader: an off-topic engine is a dry engine ----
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
    A.ok(out.engine === 'bing' && !out.offTopic && navigations.length === 1, 'C: an on-topic first engine still wins at once, no second navigation');
    r.close();
  }

  // ---- D. conservative edges ----
  {
    // nothing passes: the engine with the most on-topic rows answers with ONLY those rows
    const { r } = fakeReader({ bing: Q.dropAds(DDG_LIVE).slice(0, 1).concat(BING_LIVE), ddg: BING_HYMNS });
    const out = await r.search(QUERY);
    A.ok(out.engine === 'bing' && out.results.length === 1 && /manchester/i.test(out.results[0].url), 'D: no engine passes -> only the on-topic row survives: ' + JSON.stringify(out.results.map(x => x.url)));
    A.eq(out.offTopic, ['bing', 'duckduckgo'], 'D: both engines named as off-topic');
    r.close();
    // nothing on-topic anywhere: no results, and the engines are named (web.js turns that into a stated reason)
    const { r: r2 } = fakeReader({ bing: BING_LIVE, ddg: BING_HYMNS });
    const out2 = await r2.search(QUERY);
    A.ok(out2.results.length === 0 && out2.offTopic.length === 2, 'D: all off-topic -> no rows, never the junk');
    r2.close();
    // a query with no distinctive words cannot be judged: the first engine's rows stand, as before
    for (const q of ['q', 'how to', 'site:example.com', '-spam']) {
      const v = Q.judgeRelevance(q, BING_LIVE);
      A.ok(!v.judged && v.pass, 'D: "' + q + '" is not judged');
    }
    A.ok(!Q.judgeRelevance(QUERY, []).pass, 'D: an empty list never passes');
  }

  // ---- E. web_search states why the browser rung came back empty ----
  {
    const stubFetch = async () => ({ status: 500, text: async () => '', headers: { get: () => '' } });
    const { r } = fakeReader({ bing: BING_LIVE, ddg: BING_HYMNS });
    const w = makeWebTools({ fetchImpl: stubFetch, lookup: null, reader: r });
    let err = null;
    try { await w.webSearch(QUERY); } catch (e) { err = e; }
    A.ok(err && (err.__errors || []).some(m => /^browser: results from bing, duckduckgo were off-topic for the query$/.test(m)), 'E: the failure names the off-topic engines: ' + (err && JSON.stringify(err.__errors)));
    r.close();
  }

  A.report('search.quality.test');
})().catch(e => { console.error(e); process.exit(1); });
