import { strict as assert } from 'assert';
import { describe, it } from 'node:test';
import { formatAgo, formatDuration, shortEngineVersion } from '../src/format';

describe('format', () => {
  const now = Date.UTC(2026, 0, 10, 12, 0, 0);

  it('formats relative times', () => {
    assert.equal(formatAgo(now - 5_000, now), 'just now');
    assert.equal(formatAgo(now + 5_000, now), 'just now');
    assert.equal(formatAgo(now - 12 * 60_000, now), '12m ago');
    assert.equal(formatAgo(now - 3 * 3_600_000, now), '3h ago');
    assert.equal(formatAgo(now - 2 * 86_400_000, now), '2d ago');
    assert.equal(formatAgo(now - 30 * 86_400_000, now), new Date(now - 30 * 86_400_000).toLocaleDateString());
  });

  it('formats durations', () => {
    assert.equal(formatDuration(45_200), '45s');
    assert.equal(formatDuration(187_000), '3m 07s');
    assert.equal(formatDuration(3_720_000), '1h 02m');
  });

  it('shortens engine versions', () => {
    assert.equal(shortEngineVersion('5.7'), '5.7');
    assert.equal(shortEngineVersion('{GUID}', '5.6.1'), '5.6');
    assert.equal(shortEngineVersion('{GUID}'), undefined);
  });
});
