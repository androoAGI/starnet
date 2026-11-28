/* sidecar/tools/builtin/searchquality.js — one truthful definition of "these search results answer this query".

   WHY (live-found 2026-11-20, the workflow market's CLIENT OUTREACH kit found 0 leads twice): the reader's first
   engine, headless Bing, geolocates the machine and ignores the place in the query. On this PC it answered
   "plumbers Manchester book online" with Spanish hymn lyrics, Mexico City plumbers, then WhatsApp forum threads —
   ten rows, so the engine loop took them as an answer and DuckDuckGo (real Manchester plumbers) never ran.
   A result list that barely mentions the query is a reason to ASK THE NEXT ENGINE.

   Two pure pieces, shared by the reader (webreader.js) and the HTTP DuckDuckGo parsers (web.js):
     · isSearchAd(url)  — a paid placement is never a result (DuckDuckGo's duckduckgo.com/y.js ad bounces,
                          Bing's /aclick ad bounces).
     · judgeRelevance(query, rows) -> { judged, pass, share, terms, anchors, onTopic: rows[] }
                        — an engine passes when enough of its rows mention the query's distinctive words.

   THE VERDICT CHOOSES BETWEEN ENGINES. IT NEVER REMOVES A ROW (release hunt 2026-11-27). The test is word for word,
   and real answers often do not repeat the query's words: the engine corrected a typo ("pyhton" -> Python pages),
   the rows are in the place's own language ("Cologne emergency dentist" -> Zahnarzt Notdienst Köln), a name is
   inflected (Москва -> в Москве, Warszawa -> w Warszawie) or spelled another way (Kiev -> Kyiv), or the page says
   faucet where the query said tap. Used as a filter, the verdict left 0 or 1 rows for 9 of the hunt's 27 fixture
   queries where v0.15.4 returned 4 to 8, and web_search called the empty answer engine throttling. So the reader
   only PREFERS an engine that passes; when none does, the engine with the best share answers with every row it
   returned, and web_search tells the agent they may be loosely related. Only ads are ever dropped.

   POSTURE (keep it conservative): a false "off-topic" passes over a real answer, so the judge only judges what it
   can — a query with no distinctive words (one letter, all filler, operators only) is never judged, and a row
   counts as on-topic on two distinctive words (one for a one-word query) found anywhere in its title, snippet
   or URL. Capitalised words (places, names, products) are ANCHORS: when the query has any, an on-topic row must
   mention at least one, because "the right trade in the wrong city" is exactly the geolocation failure. */
'use strict';

// function words + search filler: present in almost any page, so they prove nothing about relevance
const STOP = new Set((
  'a an and any are as at be been best but by can could did do does for from get got had has have how i if in into is it its ' +
  'me my near no nor not of off on onto or our out over own per so than that the their them then there these they this those ' +
  'to top too up us vs versus via was we were what when where which while who whom why will with within without would you your ' +
  'about above after again all also am before below between both each few more most other same should some such under until ' +
  'very just only free online official website site web page pages www com http https html list guide find use using'
).split(/\s+/));

const fold = s => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();

// "plumbers" -> "plumber", "companies" -> "compan" (matches company/companies): a substring stem, never shorter than 3
function stem(t) {
  if (!/^[a-z]+$/.test(t) || t.length <= 4) return t;
  const s = t.replace(/(?:ies|es|s)$/, '');
  return s.length >= 3 ? s : t;
}

function keepToken(t) {
  if (!t || STOP.has(t)) return false;
  if (/^\d+$/.test(t)) return t.length >= 2;            // a year, a model number, a postcode district
  if (/^[a-z0-9]+$/.test(t)) return t.length >= 3;      // latin words (after accent folding)
  return t.length >= 2;                                  // other scripts: 東京, москва
}

/* queryTerms(query) -> { terms:[stem], anchors:[stem] }. Search operators carry no words to match
   (site:, filetype:, -exclusions), and quotes only group words that are judged one by one anyway. */
function queryTerms(query) {
  const raw = String(query || '').split(/\s+/).filter(w => w && w.indexOf(':') < 0 && w[0] !== '-');
  const terms = [];
  let anchors = [], leadCapital = '';
  raw.forEach((word, wi) => {
    for (const piece of word.split(/[^\p{L}\p{N}]+/u)) {
      const t = fold(piece);
      if (!keepToken(t)) continue;
      const st = stem(t);
      if (terms.indexOf(st) < 0) terms.push(st);
      if (/^\p{Lu}/u.test(piece) && anchors.indexOf(st) < 0) {
        anchors.push(st);
        if (wi === 0) leadCapital = st;
      }
    }
  });
  // a capitalised FIRST word is usually sentence case, not a name: it anchors only when it is the only capital
  if (leadCapital && anchors.length > 1) anchors = anchors.filter(a => a !== leadCapital);
  return { terms: terms.slice(0, 12), anchors };
}

function rowText(r) {
  let u = String((r && r.url) || '');
  try { u = decodeURIComponent(u); } catch (e) { u = String((r && r.url) || ''); }   // a malformed %-escape: match the raw URL
  return fold([r && r.title, r && r.snippet, u].join(' \n '));
}

/* judgeRelevance(query, rows) -> { judged, pass, share, terms, anchors, onTopic }
     judged=false: the query has no distinctive words, so every row is taken as-is (pass=true).
     pass: at least 30% of the rows (and at least one) are on-topic.
     share: on-topic rows / rows (0 for no rows). It ranks the engines when none passes; onTopic is for that count
            and for tests, never a list to return in place of the engine's rows. */
const PASS_SHARE = 0.3;
function judgeRelevance(query, rows) {
  rows = Array.isArray(rows) ? rows : [];
  const { terms, anchors } = queryTerms(query);
  if (!terms.length) return { judged: false, pass: rows.length > 0, share: rows.length ? 1 : 0, terms, anchors, onTopic: rows.slice() };
  const need = Math.min(2, terms.length);
  const onTopic = rows.filter(r => {
    const text = rowText(r);
    let hits = 0;
    for (const t of terms) if (text.indexOf(t) >= 0) hits++;
    if (hits < need) return false;
    return !anchors.length || anchors.some(a => text.indexOf(a) >= 0);
  });
  const pass = onTopic.length >= Math.max(1, Math.ceil(rows.length * PASS_SHARE));
  return { judged: true, pass, share: rows.length ? onTopic.length / rows.length : 0, terms, anchors, onTopic };
}

// A paid placement is not a search result: DuckDuckGo routes its ads through duckduckgo.com/y.js, Bing through /aclick.
const AD_URL = /^https?:\/\/(?:[\w-]+\.)*(?:duckduckgo\.com\/y\.js|bing\.com\/aclick)(?:[?#/]|$)/i;
function isSearchAd(url) { return AD_URL.test(String(url || '')); }
function dropAds(rows) { return (Array.isArray(rows) ? rows : []).filter(r => r && !isSearchAd(r.url)); }

module.exports = { judgeRelevance, queryTerms, isSearchAd, dropAds, AD_URL_SOURCE: AD_URL.source, PASS_SHARE };
