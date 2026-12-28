import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectChannels } from '../src/channels.mjs';

const id = 'UCX6OQ3DkcsbYNE6H8uQQuVA';

function youtubeResponse(source, handle = '@TeSt') {
  return Response.json({ items: [{id: source, title: 'YouTube test', handle}] });
}

test('existing YouTube handles and unlisted public Telegram channels get statistics without keys', async () => {
  const requested = [];
  const result = await collectChannels([
    { platform: 'youtube', source: '@test', name: '' },
    { platform: 'youtube', source: id, name: '' },
    { platform: 'telegram', source: '@unlisted', name: '' },
  ], {}, async (url, options) => {
    const address = new URL(url);
    requested.push([address.hostname, address.pathname, address.searchParams.get('input'), options.method ?? 'GET']);
    if (address.pathname.includes('/search/')) return youtubeResponse(id);
    if (address.hostname === 'api.socialcounts.org') return Response.json({
      counters: {api: {subscriberCount: 505, viewCount: 492887}, estimation: {subscriberCount: 999}},
    });
    return new Response('<div class="tgme_page_extra">1&nbsp;878 subscribers</div><p>19 views</p>');
  });
  assert.deepEqual(requested, [
    ['api.socialcounts.org', '/youtube-live-subscriber-count/search/test', null, 'GET'],
    ['api.socialcounts.org', '/youtube-live-subscriber-count/' + id, null, 'GET'],
    ['t.me', '/unlisted', null, 'GET'],
    ['api.socialcounts.org', '/youtube-live-subscriber-count/' + id, null, 'GET'],
  ]);
  assert.deepEqual(result.map(({ stats }) => [stats.subscribers, stats.views, stats.provider]), [
    [505, 492887, 'SocialCounts'], [505, 492887, 'SocialCounts'], [1878, null, 't.me'],
  ]);
  assert.equal(result[2].stats.providerUrl, 'https://t.me/unlisted');
});

test('does not assign stats from a different YouTube handle or interpret other numbers as subscribers', async () => {
  let attempts = 0;
  const results = await collectChannels([
    { platform: 'youtube', source: '@test', name: '' },
    { platform: 'telegram', source: '@group', name: '' },
    { platform: 'telegram', source: '-1001234567', name: '' },
  ], {}, async (url) => {
    attempts++;
    if (new URL(url).hostname === 'api.socialcounts.org') return youtubeResponse(id, '@other');
    return new Response('<div class="tgme_page_extra">42 members</div><p>1,000 subscribers</p>');
  });
  assert.equal(attempts, 2);
  assert.match(results[0].error, /нет точного совпадения/);
  assert.match(results[1].error, /подписчиков/);
  assert.match(results[2].error, /@имя/);
});

