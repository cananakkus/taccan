import { describe, expect, it } from 'vitest';

import { formatCardWord, formatClue, normalizeLanguage, translate } from '../translations';

describe('translations', () => {
  it('falls back to English when the language is unsupported', () => {
    expect(normalizeLanguage('xx')).toBe('en');
    expect(translate('xx', 'join_room')).toBe('Join Room');
  });

  it('formats translated board words for Turkish', () => {
    expect(formatCardWord('tr', 'apple')).toBe('ELMA');
    expect(formatCardWord('tr', 'brain')).toBe('BEYİN');
    expect(formatCardWord('tr', 'light')).toBe('IŞIK');
  });

  it('shows a bot clue by the Turkish name the server sends, a person\'s clue as typed', () => {
    expect(formatClue('tr', { word: 'DESERT', bot: true, tr: 'çöl' })).toBe('ÇÖL');
    expect(formatClue('tr', { word: 'APPLE', bot: true })).toBe('ELMA');
    expect(formatClue('tr', { word: 'deniz', bot: false, tr: 'ignored' })).toBe('DENİZ');
    expect(formatClue('en', { word: 'desert', bot: true, tr: 'çöl' })).toBe('DESERT');
  });
});
