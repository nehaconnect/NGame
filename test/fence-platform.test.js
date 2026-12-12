import test from 'node:test';
import assert from 'node:assert/strict';
import { filterGames, GAME_REGISTRY, getGameById } from '../src/games/registry.js';
import { fenceArtworkSvg, fenceIconSvg } from '../src/icons.js';

test('GAME_REGISTRY places Mix & Match first and Building a Fence second as playable', () => {
  assert.equal(GAME_REGISTRY[0].id, 'mix-match');
  assert.equal(GAME_REGISTRY[1].id, 'building-fence');
  assert.equal(GAME_REGISTRY[1].availability, 'playable');
  assert.equal(GAME_REGISTRY[1].category, 'Logic and Strategy');
  assert.equal(GAME_REGISTRY[1].maxPlayers, 12);
  assert.equal(GAME_REGISTRY[1].roomGameType, 'building_fence');
});

test('Catalogue filters include Building a Fence across guest, solo, multiplayer, and quick play', () => {
  for (const f of ['all', 'guest', 'solo', 'multiplayer', 'quick']) {
    const ids = filterGames(f).map((g) => g.id);
    assert.ok(ids.includes('building-fence'), `Expected building-fence in filter "${f}"`);
    assert.ok(ids.includes('mix-match'), `Expected mix-match in filter "${f}"`);
  }
});

test('Building a Fence artwork renders real Slitherlink puzzle geometry (dots, numbers, loop, X marks)', () => {
  const art = fenceArtworkSvg({ large: true });
  const icon = fenceIconSvg();
  assert.ok(art.includes('viewBox="0 0 340 210"'));
  assert.ok(art.includes('FENCE COMPLETED'));
  assert.ok(art.includes('<circle'));
  assert.ok(art.includes('#F8FAFC'));
  assert.ok(art.includes('<text'));
  assert.ok(icon.includes('<path'));
  assert.ok(getGameById('building-fence').artworkHtml(true).includes('<svg'));
});
