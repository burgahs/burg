import type { AppSettings, Episode, MediaTitle } from '@/src/types';

/**
 * Known canonical filler episode numbers/ranges keyed by AniList ID (numeric string)
 * and lowercase title fragments so "Skip filler episodes" works accurately on major series.
 */
const KNOWN_FILLER_RANGES: Record<string, Array<number | [number, number]>> = {
  // Naruto (AniList 20)
  '20': [26, 97, [101, 106], [136, 140], [143, 219]],
  // Naruto Shippuden (AniList 1735)
  '1735': [
    [57, 71],
    [91, 111],
    [144, 151],
    [170, 171],
    [176, 196],
    [223, 242],
    [257, 260],
    271,
    [279, 281],
    [284, 295],
    [303, 320],
    [347, 361],
    [376, 377],
    [388, 390],
    [394, 413],
    [416, 417],
    [422, 423],
    [427, 450],
    [464, 468],
    [480, 483],
  ],
  // Bleach (AniList 269)
  '269': [
    33,
    50,
    [64, 108],
    [128, 137],
    [147, 149],
    [168, 189],
    [204, 205],
    [213, 214],
    [228, 266],
    287,
    [298, 299],
    [303, 305],
    [311, 341],
    355,
  ],
  // One Piece (AniList 21)
  '21': [
    [54, 60],
    [98, 99],
    102,
    [131, 143],
    [196, 206],
    [220, 225],
    [279, 283],
    [291, 292],
    303,
    [317, 319],
    [326, 335],
    [382, 384],
    [406, 407],
    [426, 429],
    [457, 458],
    492,
    542,
    [575, 578],
    590,
    [626, 627],
    [747, 750],
    [780, 782],
    [895, 896],
    [907, 907],
    [1029, 1030],
  ],
  // Boruto (AniList 97938)
  '97938': [
    [16, 17],
    [40, 41],
    [48, 50],
    [67, 69],
    [96, 97],
    [104, 105],
    [112, 119],
    [138, 140],
    [152, 156],
    [256, 260],
  ],
  // Dragon Ball Z (AniList 813)
  '813': [
    [9, 16],
    [39, 44],
    [108, 117],
    124,
    125,
    170,
    171,
    174,
    [195, 199],
    [274, 274],
    288,
  ],
  // Black Clover (AniList 97940)
  '97940': [29, 66, 68, 82, 123, 124, 125, [130, 157]],
  // Fairy Tail (AniList 6702)
  '6702': [
    9,
    19,
    [69, 75],
    [125, 150],
    [202, 226],
  ],
};

const TITLE_TO_ANILIST_ID: Record<string, string> = {
  'naruto shippuden': '1735',
  'naruto: shippuden': '1735',
  naruto: '20',
  bleach: '269',
  'one piece': '21',
  boruto: '97938',
  'dragon ball z': '813',
  'black clover': '97940',
  'fairy tail': '6702',
};

export function parseWatchedThresholdPercent(
  threshold?: AppSettings['watchedThreshold']
): number {
  const num = parseInt(String(threshold || '80%'), 10);
  if (num === 50 || num === 80 || num === 90 || num === 100) return num;
  return 80;
}

export function isFillerEpisode(
  title: Pick<MediaTitle, 'id' | 'title' | 'englishTitle'>,
  episodeNumber: number,
  episodeTitle?: string,
  synopsis?: string
): boolean {
  const text = `${episodeTitle || ''} ${synopsis || ''}`.toLowerCase();
  if (
    /\b(filler|recap|summary episode|special recap|omake)\b/i.test(text)
  ) {
    return true;
  }

  const rawId = String(title.id || '').replace(/^anilist-/i, '').trim();
  const titleNorm = `${title.title || ''} ${title.englishTitle || ''}`.toLowerCase();
  let matchedKey = KNOWN_FILLER_RANGES[rawId] ? rawId : '';
  if (!matchedKey) {
    for (const [frag, idKey] of Object.entries(TITLE_TO_ANILIST_ID)) {
      if (titleNorm.includes(frag)) {
        matchedKey = idKey;
        break;
      }
    }
  }
  if (!matchedKey) return false;

  const ranges = KNOWN_FILLER_RANGES[matchedKey] || [];
  return ranges.some((entry) =>
    Array.isArray(entry)
      ? episodeNumber >= entry[0] && episodeNumber <= entry[1]
      : episodeNumber === entry
  );
}

export function getNextPlayableEpisode(
  title: MediaTitle,
  currentEpisodeId: string,
  skipFiller: boolean
): { episode: Episode | null; skippedFillersCount: number } {
  const episodes = Array.isArray(title.episodes) ? title.episodes : [];
  const currentIdx = episodes.findIndex((ep) => ep.id === currentEpisodeId);
  if (currentIdx < 0 || currentIdx + 1 >= episodes.length) {
    return { episode: null, skippedFillersCount: 0 };
  }

  if (!skipFiller) {
    return { episode: episodes[currentIdx + 1], skippedFillersCount: 0 };
  }

  let skipped = 0;
  for (let i = currentIdx + 1; i < episodes.length; i += 1) {
    const candidate = episodes[i];
    if (!isFillerEpisode(title, candidate.number, candidate.title, candidate.synopsis)) {
      return { episode: candidate, skippedFillersCount: skipped };
    }
    skipped += 1;
  }

  return { episode: episodes[currentIdx + 1], skippedFillersCount: 0 };
}

export function buildExternalPlayerUrl(
  app: Exclude<AppSettings['externalPlayerApp'], 'Ask every time'>,
  streamUrl: string,
  label: string,
  platform: 'ios' | 'windows' | 'android' | 'other' = 'other'
): string {
  const cleanUrl = String(streamUrl || '').trim();
  if (!cleanUrl) return '#';

  if (app === 'VLC') {
    return platform === 'ios'
      ? `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent(cleanUrl)}`
      : `vlc://${cleanUrl}`;
  }
  if (app === 'Infuse') {
    return `infuse://x-callback-url/play?url=${encodeURIComponent(cleanUrl)}`;
  }
  if (app === 'Outplayer') {
    return `outplayer://${cleanUrl}`;
  }
  if (app === 'nPlayer') {
    return `nplayer-${cleanUrl}`;
  }
  if (app === 'PotPlayer') {
    return `potplayer://${cleanUrl}`;
  }
  if (app === 'MPC-HC') {
    return `mpc-hc://${cleanUrl}`;
  }
  if (app === 'MPV') {
    return `mpv://${cleanUrl}`;
  }
  // MX Player Android Intent URI
  const withoutScheme = cleanUrl.replace(/^https?:\/\//i, '');
  const scheme = /^http:\/\//i.test(cleanUrl) ? 'http' : 'https';
  return `intent://${withoutScheme}#Intent;scheme=${scheme};type=video/*;package=com.mxtech.videoplayer.ad;S.title=${encodeURIComponent(label)};end`;
}
