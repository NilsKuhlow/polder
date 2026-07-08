/* ============================================================
   Polder — typing.js
   Pure functions for the writing exercise: normalisation,
   Levenshtein distance, answer comparison with article check.
   Testable standalone via tools/test_typing.html.
   ============================================================ */
'use strict';

window.PolderTyping = (function () {

  /* lowercase, trim, drop punctuation, fold diacritics (café -> cafe),
     fold ij -> y (dijk == dyk), collapse whitespace */
  function normalizeNl(s) {
    return String(s || '')
      .toLowerCase()
      .normalize('NFC')
      .replace(/[áàäâã]/g, 'a')
      .replace(/[éèëê]/g, 'e')
      .replace(/[íìïî]/g, 'i')
      .replace(/[óòöô]/g, 'o')
      .replace(/[úùüû]/g, 'u')
      .replace(/ç/g, 'c')
      .replace(/[.,!?;:'"()’„“”…]/g, '')
      .replace(/ij/g, 'y')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    const m = a.length, n = b.length;
    if (!m) return n;
    if (!n) return m;
    let prev = new Array(n + 1);
    let cur = new Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      cur[0] = i;
      for (let j = 1; j <= n; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      }
      const tmp = prev; prev = cur; cur = tmp;
    }
    return prev[n];
  }

  /* distance tolerance: 1 from 5 chars, 2 from 12 chars */
  function toleratedDistance(len) {
    if (len >= 12) return 2;
    if (len >= 5) return 1;
    return 0;
  }

  /* Compare typed input against a card.
     card: { nl, type, article? }  (nouns are asked "met lidwoord")
     Returns { verdict: 'right'|'almost'|'wrong', expected }
     - exact (normalised) match: right
     - within Levenshtein tolerance: almost (counts as right, shows spelling)
     - noun without article: almost; wrong article: wrong */
  function checkAnswer(input, card) {
    const isNoun = card.type === 'noun' && (card.article === 'de' || card.article === 'het');
    const expected = isNoun ? `${card.article} ${card.nl}` : card.nl;

    let rest = normalizeNl(input);
    let articleState = 'na'; // na | ok | missing | wrong
    if (isNoun) {
      const m = rest.match(/^(de|het)\s+(.*)$/);
      if (m) {
        articleState = (m[1] === card.article) ? 'ok' : 'wrong';
        rest = m[2];
      } else {
        articleState = 'missing';
      }
    }

    const target = normalizeNl(card.nl);
    const dist = levenshtein(rest, target);
    let base;
    if (dist === 0) base = 'right';
    else if (dist <= toleratedDistance(target.length)) base = 'almost';
    else base = 'wrong';

    let verdict = base;
    if (base !== 'wrong') {
      if (articleState === 'wrong') verdict = 'wrong';
      else if (articleState === 'missing') verdict = 'almost';
    }
    return { verdict, expected };
  }

  return { normalizeNl, levenshtein, toleratedDistance, checkAnswer };
})();
