import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const site = readFileSync(new URL('../apps/web/index.html', import.meta.url), 'utf8');
const docs = readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');
const storeURL = 'https://apps.apple.com/tr/app/id6769138297';

function firstAnchor(html, className) {
  return [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].find((match) => {
    const classValue = /\bclass="([^"]*)"/i.exec(match[1])?.[1];
    return classValue?.split(/\s+/).includes(className);
  });
}

test('bilingual hero puts the published iOS app behind the primary CTA', () => {
  const hero = /<header\b[\s\S]+?<\/header>/i.exec(site)[0];
  const anchor = firstAnchor(hero, 'btn-primary');
  assert.ok(anchor);
  assert.ok(anchor[1].includes(`href="${storeURL}"`));
  assert.match(anchor[2], /App Store'dan İndir/);
  assert.match(anchor[2], /Download on the App Store/);
  assert.doesNotMatch(hero, /iOS · (Yakında|Coming Soon)/);
});

test('legacy docs landing CTA targets the same education app', () => {
  const anchor = firstAnchor(docs, 'cta');
  assert.ok(anchor);
  assert.ok(anchor[1].includes(`href="${storeURL}"`));
});

test('placeholder waitlist cannot claim or accept enrollment without a backend', () => {
  assert.match(site, /<input\b[^>]*\bid="email-input"[^>]*\bdisabled\b[^>]*>/i);
  assert.match(site, /<button\b[^>]*\btype="submit"[^>]*\bdisabled\b[^>]*>/i);
  assert.doesNotMatch(site, /You are on the list|listeye eklendin/);
});

test('legal footer links open the available privacy and terms pages', () => {
  const footer = /<footer\b[\s\S]+?<\/footer>/i.exec(site)[0];
  const links = [...footer.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)];
  const privacy = links.find((link) => link[2].includes('Privacy'));
  const terms = links.find((link) => link[2].includes('Terms'));
  assert.ok(privacy?.[1].includes('href="privacy.html"'));
  assert.ok(terms?.[1].includes('href="terms.html"'));
  for (const path of ['privacy.html','terms.html']) {
    assert.ok(readFileSync(new URL('../apps/web/'+path,import.meta.url),'utf8').includes('<html'));
  }
});
