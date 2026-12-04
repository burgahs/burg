import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Globe, Loader2, Mic, MicOff, Play, RefreshCw, Search, Wand2, X } from 'lucide-react';
import { AdSlotBanner } from '@/src/components/AdSlotBanner';
import { AnimeCard } from '@/src/components/AnimeShelf';
import { searchAnimeByMood, type MoodSearchRecommendation } from '@/src/services/ai';
import { searchAllAnimeApis } from '@/src/services/search';
import type { MediaTitle } from '@/src/types';
import {
  getSuggestedTitle,
  getTitleAutoSuggestions,
  runFuzzySearch,
  scoreTitleMatch,
  type FuzzyScoredTitle,
} from '@/src/utils/fuzzySearch';

interface SpeechRecognitionAlternativeLike {
  transcript?: string;
}

interface SpeechRecognitionResultLike {
  isFinal?: boolean;
  length: number;
  0?: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex?: number;
  results?: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error?: string;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

interface SearchOverlayProps {
  catalog: MediaTitle[];
  onClose: () => void;
  onSelectTitle: (title: MediaTitle) => void;
}

interface AniPmPartnerTitle {
  id?: string | number;
  anilist_id?: number;
  anilistId?: number;
  mal_id?: number;
  slug?: string;
  title?: string;
  english_title?: string;
  poster?: string;
  type?: string;
  year?: number;
  episodes?:
    | number
    | {
        total?: number;
        sub?: number;
        dub?: number;
      };
  total_episodes?: number;
  embed_url?: string;
  embedUrl?: string;
}

interface AniPmEpisodeItem {
  number: number;
  title?: string | null;
  thumbnail?: string | null;
  aired?: string | number | null;
}

interface AniPmSeriesData {
  poster?: string;
  title?: string;
  episodeList?: AniPmEpisodeItem[];
}

const GENRE_FILTERS = [
  'All',
  'Action',
  'Adventure',
  'Comedy',
  'Cyberpunk',
  'Dark Fantasy',
  'Demons',
  'Drama',
  'Ecchi',
  'Fantasy',
  'Game',
  'Harem',
  'Historical',
  'Horror',
  'Isekai',
  'Josei',
  'Magic',
  'Mahou Shoujo',
  'Martial Arts',
  'Mecha',
  'Military',
  'Music',
  'Mystery',
  'Parody',
  'Psychological',
  'Reincarnation',
  'Romance',
  'Samurai',
  'School',
  'Sci-Fi',
  'Seinen',
  'Shoujo',
  'Shounen',
  'Slice of Life',
  'Space',
  'Sports',
  'Super Power',
  'Supernatural',
  'Suspense',
  'Thriller',
  'Time Travel',
  'Vampire',
];

function resolveAniPmEmbedSrc(
  item: AniPmPartnerTitle,
  episode: number,
  lang: 'sub' | 'dub'
): string {
  const customEmbed = item.embed_url || item.embedUrl;
  if (typeof customEmbed === 'string' && customEmbed.startsWith('http')) {
    return customEmbed;
  }
  const aniId = item.anilist_id ?? item.anilistId ?? item.id;
  if (aniId !== undefined && aniId !== null && String(aniId).trim()) {
    return `https://ani.pm/embed/ani/${encodeURIComponent(String(aniId).trim())}/${episode}/${lang}`;
  }
  if (item.slug) {
    return `https://ani.pm/embed/${encodeURIComponent(item.slug)}/${episode}/${lang}`;
  }
  return '';
}

function getAniPmEpisodeCount(item: AniPmPartnerTitle): number | null {
  if (typeof item.episodes === 'number' && Number.isFinite(item.episodes) && item.episodes > 0) {
    return item.episodes;
  }
  if (item.episodes && typeof item.episodes === 'object') {
    const nested = item.episodes.total ?? item.episodes.sub ?? item.episodes.dub;
    if (typeof nested === 'number' && Number.isFinite(nested) && nested > 0) {
      return nested;
    }
  }
  if (typeof item.total_episodes === 'number' && Number.isFinite(item.total_episodes) && item.total_episodes > 0) {
    return item.total_episodes;
  }
  return null;
}

function mapAniPmItemToMediaTitle(
  item: AniPmPartnerTitle,
  episodeList: AniPmEpisodeItem[] = []
): MediaTitle {
  const rawAniId = item.anilist_id ?? item.anilistId ?? item.id;
  const cleanId =
    rawAniId !== undefined && rawAniId !== null && String(rawAniId).trim()
      ? `anilist-${String(rawAniId).trim()}`
      : `anipm-${item.slug || Date.now()}`;
  const rawCount = episodeList.length || getAniPmEpisodeCount(item) || 0;
  const isMovie = item.type?.toLowerCase() === 'movie';
  const epCount = isMovie ? 1 : rawCount > 0 ? rawCount : 1;
  const hasUnknownEpisodeCount = !isMovie && rawCount === 0;
  const titleText = item.title || item.english_title || 'Anime Title';

  const mappedEpisodes =
    episodeList.length > 0
      ? episodeList.map((ep) => ({
          id: `${cleanId}-ep-${ep.number}`,
          season: 1,
          number: ep.number,
          title: ep.title?.trim() || `Episode ${ep.number}`,
          durationMinutes: 24,
          synopsis: `Episode ${ep.number} of ${titleText}`,
          thumbnail: '',
          fileSizeMb: 280,
        }))
      : Array.from({ length: epCount }, (_, idx) => ({
          id: `${cleanId}-ep-${idx + 1}`,
          season: 1,
          number: idx + 1,
          title: isMovie ? titleText : `Episode ${idx + 1}`,
          durationMinutes: isMovie ? 105 : 24,
          synopsis: `Episode ${idx + 1} of ${titleText}`,
          thumbnail: '',
          fileSizeMb: 280,
        }));

  return {
    id: cleanId,
    malId: Number(item.mal_id) > 0 ? Number(item.mal_id) : undefined,
    title: titleText,
    englishTitle: item.english_title,
    category: isMovie ? 'Movie' : 'Series',
    rating: '8.0',
    year: Number(item.year) || 2024,
    seasonsCount: 1,
    episodesCount: epCount,
    hasUnknownEpisodeCount,
    genres: ['Anime'],
    synopsis: `Watch ${titleText} episodes.`,
    poster: item.poster || '',
    backdrop: item.poster || '',
    section: 'trending',
    episodes: mappedEpisodes,
    isLiveAniList: true,
  };
}

function formatAniPmAiredDate(aired?: string | number | null): string {
  if (!aired) return 'Available';
  const parsed = new Date(aired);
  if (Number.isNaN(parsed.getTime())) return 'Available';
  return parsed.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function SearchOverlay({ catalog, onClose, onSelectTitle }: SearchOverlayProps) {
  const [searchSource, setSearchSource] = useState<'anilist' | 'mood' | 'anipm'>('anilist');
  const [query, setQuery] = useState('');
  const [genre, setGenre] = useState('All');
  const [liveResults, setLiveResults] = useState<MediaTitle[] | null>(null);
  const [liveSourcesUsed, setLiveSourcesUsed] = useState<string[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isWorldwide, setIsWorldwide] = useState(false);
  const liveSearchAbortRef = useRef<AbortController | null>(null);

  // Gemini natural-language Mood Search state
  const [moodResults, setMoodResults] = useState<MoodSearchRecommendation[]>([]);
  const [moodSummary, setMoodSummary] = useState('');
  const [isSearchingMood, setIsSearchingMood] = useState(false);
  const [moodError, setMoodError] = useState<string | null>(null);
  const [moodSearchedQuery, setMoodSearchedQuery] = useState('');
  const moodAbortRef = useRef<AbortController | null>(null);

  // AniPM Partner search + series episodes state
  const [aniPmResults, setAniPmResults] = useState<AniPmPartnerTitle[]>([]);
  const [isSearchingAniPm, setIsSearchingAniPm] = useState(false);
  const [aniPmError, setAniPmError] = useState<string | null>(null);
  const [aniPmSearchedQuery, setAniPmSearchedQuery] = useState('');
  const [selectedAniPm, setSelectedAniPm] = useState<AniPmPartnerTitle | null>(null);
  const [aniPmEpisode, setAniPmEpisode] = useState(1);
  const [aniPmLang, setAniPmLang] = useState<'sub' | 'dub'>('sub');
  const [aniPmSeriesData, setAniPmSeriesData] = useState<AniPmSeriesData | null>(null);
  const [aniPmEpisodes, setAniPmEpisodes] = useState<AniPmEpisodeItem[]>([]);
  const [isLoadingAniPmEpisodes, setIsLoadingAniPmEpisodes] = useState(false);
  const [aniPmEpisodesError, setAniPmEpisodesError] = useState<string | null>(null);
  const [myLoaderVisible, setMyLoaderVisible] = useState(false);
  const [myPlayerInstanceKey, setMyPlayerInstanceKey] = useState(0);
  const overlayScrollRef = useRef<HTMLDivElement>(null);
  const myPlayerRef = useRef<HTMLIFrameElement>(null);
  const episodesAbortRef = useRef<AbortController | null>(null);
  const myLoaderDelayTimerRef = useRef<number | null>(null);
  const myLoaderFallbackTimerRef = useRef<number | null>(null);
  const myReloadTimerRef = useRef<number | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const [isListening, setIsListening] = useState(false);
  const [micStatusText, setMicStatusText] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const searchSourceRef = useRef(searchSource);
  searchSourceRef.current = searchSource;

  const clearMyPlayerTimers = useCallback(() => {
    if (myLoaderDelayTimerRef.current) {
      window.clearTimeout(myLoaderDelayTimerRef.current);
      myLoaderDelayTimerRef.current = null;
    }
    if (myLoaderFallbackTimerRef.current) {
      window.clearTimeout(myLoaderFallbackTimerRef.current);
      myLoaderFallbackTimerRef.current = null;
    }
    if (myReloadTimerRef.current) {
      window.clearTimeout(myReloadTimerRef.current);
      myReloadTimerRef.current = null;
    }
  }, []);

  const showMyLoader = useCallback(() => {
    if (myLoaderDelayTimerRef.current) {
      window.clearTimeout(myLoaderDelayTimerRef.current);
      myLoaderDelayTimerRef.current = null;
    }
    if (myLoaderFallbackTimerRef.current) {
      window.clearTimeout(myLoaderFallbackTimerRef.current);
      myLoaderFallbackTimerRef.current = null;
    }
    setMyLoaderVisible(true);
    myLoaderFallbackTimerRef.current = window.setTimeout(() => {
      myLoaderFallbackTimerRef.current = null;
      setMyLoaderVisible(false);
    }, 5000);
  }, []);

  const hideMyLoaderAfterDelay = useCallback(() => {
    if (myLoaderDelayTimerRef.current) {
      window.clearTimeout(myLoaderDelayTimerRef.current);
    }
    if (myLoaderFallbackTimerRef.current) {
      window.clearTimeout(myLoaderFallbackTimerRef.current);
      myLoaderFallbackTimerRef.current = null;
    }
    myLoaderDelayTimerRef.current = window.setTimeout(() => {
      myLoaderDelayTimerRef.current = null;
      setMyLoaderVisible(false);
    }, 500);
  }, []);

  useEffect(() => {
    inputRef.current?.focus();
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('keydown', handleKey);
      clearMyPlayerTimers();
    };
  }, [onClose, clearMyPlayerTimers]);

  const [suggestionsDismissed, setSuggestionsDismissed] = useState(false);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(-1);

  const trimmed = query.trim();

  const localResults = useMemo<FuzzyScoredTitle[]>(() => {
    return runFuzzySearch(catalog, trimmed, genre, 30);
  }, [catalog, genre, trimmed]);

  useEffect(() => {
    setActiveSuggestionIdx(-1);
  }, [trimmed, searchSource]);

  const runImmediateAllSourceSearch = useCallback(
    async (explicitQuery?: string, explicitGenre?: string) => {
      const q = (explicitQuery ?? query).trim();
      const g = explicitGenre ?? genre;
      if (!q && g === 'All') {
        setLiveResults(null);
        setLiveSourcesUsed([]);
        setIsSearching(false);
        setIsWorldwide(false);
        return;
      }

      liveSearchAbortRef.current?.abort();
      const controller = new AbortController();
      liveSearchAbortRef.current = controller;

      setIsSearching(true);
      setIsWorldwide(false);
      try {
        const { results: fetched, sourcesUsed } = await searchAllAnimeApis(
          q,
          controller.signal,
          g,
          (updated) => {
            if (!controller.signal.aborted) {
              setLiveResults(updated.results);
              setLiveSourcesUsed(updated.sourcesUsed);
              setIsWorldwide(true);
            }
          }
        );
        if (!controller.signal.aborted) {
          setLiveResults(fetched);
          setLiveSourcesUsed(sourcesUsed);
          setIsWorldwide(true);
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError' && !controller.signal.aborted) {
          setLiveResults(null);
          setLiveSourcesUsed([]);
          setIsWorldwide(false);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsSearching(false);
        }
      }
    },
    [query, genre]
  );

  useEffect(() => {
    if (searchSource !== 'anilist') {
      return;
    }

    if (trimmed.length === 0 && genre === 'All') {
      liveSearchAbortRef.current?.abort();
      setLiveResults(null);
      setLiveSourcesUsed([]);
      setIsSearching(false);
      setIsWorldwide(false);
      return;
    }

    liveSearchAbortRef.current?.abort();
    const controller = new AbortController();
    liveSearchAbortRef.current = controller;
    setIsSearching(true);
    setIsWorldwide(false);

    const timer = window.setTimeout(async () => {
      try {
        const { results: fetched, sourcesUsed } = await searchAllAnimeApis(
          trimmed,
          controller.signal,
          genre,
          (updated) => {
            if (!controller.signal.aborted) {
              setLiveResults(updated.results);
              setLiveSourcesUsed(updated.sourcesUsed);
              setIsWorldwide(true);
            }
          }
        );
        if (!controller.signal.aborted) {
          setLiveResults(fetched);
          setLiveSourcesUsed(sourcesUsed);
          setIsWorldwide(true);
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError' && !controller.signal.aborted) {
          setLiveResults(null);
          setLiveSourcesUsed([]);
          setIsWorldwide(false);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsSearching(false);
        }
      }
    }, trimmed.length >= 2 ? 150 : 90);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [searchSource, trimmed, genre]);

  const stopVoiceSearch = useCallback((abort = false) => {
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      try {
        if (abort) {
          rec.abort();
        } else {
          rec.stop();
        }
      } catch {
        // Ignore speech recognition stop errors
      }
    }
    setIsListening(false);
  }, []);

  useEffect(() => {
    return () => {
      stopVoiceSearch(true);
      liveSearchAbortRef.current?.abort();
      episodesAbortRef.current?.abort();
      moodAbortRef.current?.abort();
    };
  }, [stopVoiceSearch]);

  const runMoodSearch = useCallback(
    async (rawMoodQuery?: string) => {
      const q = (rawMoodQuery ?? query).trim();
      if (!q) {
        setMoodResults([]);
        setMoodSummary('');
        setMoodError(null);
        setMoodSearchedQuery('');
        return;
      }

      moodAbortRef.current?.abort();
      const controller = new AbortController();
      moodAbortRef.current = controller;

      setIsSearchingMood(true);
      setMoodError(null);
      setMoodSearchedQuery(q);

      try {
        const res = await searchAnimeByMood(q, [], controller.signal);
        if (!controller.signal.aborted) {
          setMoodResults(res.recommendations);
          setMoodSummary(res.moodSummary);
          setIsSearchingMood(false);
        }
      } catch (err) {
        if (controller.signal.aborted || (err as Error).name === 'AbortError') return;
        setMoodError((err as Error).message || 'Mood search failed. Please try again.');
        setMoodResults([]);
        setIsSearchingMood(false);
      }
    },
    [query]
  );

  const searchAniPmTitles = async (rawQuery?: string) => {
    const q = (rawQuery ?? query).trim();
    if (!q) {
      setAniPmResults([]);
      setAniPmSearchedQuery('');
      setAniPmError(null);
      return;
    }
    setIsSearchingAniPm(true);
    setAniPmError(null);
    setAniPmSearchedQuery(q);

    try {
      let json: { data?: AniPmPartnerTitle[] } | null = null;
      try {
        const proxyRes = await fetch(
          `/api/anipm/titles?q=${encodeURIComponent(q)}&limit=25`
        );
        if (proxyRes.ok) {
          json = (await proxyRes.json()) as { data?: AniPmPartnerTitle[] };
        }
      } catch {
        json = null;
      }

      if (!json || !Array.isArray(json.data) || json.data.length === 0) {
        const directRes = await fetch(
          `https://ani.pm/api/partner/v1/titles?q=${encodeURIComponent(q)}&limit=20`
        );
        if (directRes.ok) {
          json = (await directRes.json()) as { data?: AniPmPartnerTitle[] };
        }
      }

      const items = Array.isArray(json?.data) ? json.data : [];
      setAniPmResults(items);
    } catch {
      setAniPmResults([]);
      setAniPmError('AniPM search failed. Please try again.');
    } finally {
      setIsSearchingAniPm(false);
    }
  };

  const showEpisodes = async (anime: AniPmPartnerTitle) => {
    const anilistId = anime.anilist_id ?? anime.anilistId ?? anime.id;
    episodesAbortRef.current?.abort();
    const controller = new AbortController();
    episodesAbortRef.current = controller;

    setAniPmSeriesData(null);
    setAniPmEpisodes([]);
    setAniPmEpisodesError(null);

    if (anilistId === undefined || anilistId === null || !String(anilistId).trim()) {
      return;
    }

    setIsLoadingAniPmEpisodes(true);
    try {
      let json: { data?: AniPmSeriesData } | null = null;
      try {
        const directRes = await fetch(
          `https://ani.pm/api/partner/v1/series/${encodeURIComponent(String(anilistId).trim())}`,
          { signal: controller.signal }
        );
        if (directRes.ok) {
          json = (await directRes.json()) as { data?: AniPmSeriesData };
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        json = null;
      }

      if (!json && !controller.signal.aborted) {
        const proxyRes = await fetch(
          `/api/anipm/series/${encodeURIComponent(String(anilistId).trim())}`,
          { signal: controller.signal }
        );
        if (proxyRes.ok) {
          json = (await proxyRes.json()) as { data?: AniPmSeriesData };
        }
      }

      if (controller.signal.aborted) return;

      const data = json?.data ?? null;
      const list = Array.isArray(data?.episodeList) ? data.episodeList : [];
      setAniPmSeriesData(data);
      setAniPmEpisodes(list);
      if (list.length > 0) {
        setAniPmEpisode(list[0].number || 1);
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setAniPmEpisodesError('Could not load AniPM episodes.');
    } finally {
      if (!controller.signal.aborted) {
        setIsLoadingAniPmEpisodes(false);
      }
    }
  };

  const playEpisode = (epNum: number) => {
    showMyLoader();
    setAniPmEpisode(epNum);
    myPlayerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const reloadCurrentAniPm = () => {
    if (!selectedAniPm) return;
    showMyLoader();
    if (myReloadTimerRef.current) {
      window.clearTimeout(myReloadTimerRef.current);
      myReloadTimerRef.current = null;
    }
    const oldSrc = myPlayerRef.current?.src || activeAniPmSrc;
    if (myPlayerRef.current) {
      try {
        myPlayerRef.current.src = '';
      } catch {
        // Ignore cross-origin iframe reset restrictions
      }
    }
    myReloadTimerRef.current = window.setTimeout(() => {
      myReloadTimerRef.current = null;
      setMyPlayerInstanceKey((k) => k + 1);
      if (myPlayerRef.current && oldSrc) {
        try {
          myPlayerRef.current.src = oldSrc;
        } catch {
          // React key remount will restore src cleanly
        }
      }
    }, 100);
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    stopVoiceSearch();
    setMicStatusText(null);
    setSuggestionsDismissed(true);
    if (searchSource === 'anipm') {
      void searchAniPmTitles();
    } else if (searchSource === 'mood') {
      void runMoodSearch();
    } else {
      void runImmediateAllSourceSearch();
    }
  };

  const handleToggleVoiceSearch = useCallback(async () => {
    if (isListening) {
      stopVoiceSearch();
      setMicStatusText(null);
      return;
    }

    setMicStatusText(null);

    if (typeof window === 'undefined') return;
    const win = window as Window & {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRec) {
      setMicStatusText('Voice search is not supported on this device/browser. Please type to search.');
      return;
    }

    // Request explicit microphone permission upfront (and release track immediately so SpeechRecognition has clean access)
    if (navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        for (const track of stream.getTracks()) {
          track.stop();
        }
      } catch (err) {
        const name = (err as { name?: string })?.name || '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
          setMicStatusText('Microphone access denied. Enable mic permission in browser/device settings to search by voice.');
          return;
        }
        if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setMicStatusText('No microphone found on this device.');
          return;
        }
        // For transient device lock errors (e.g. NotReadableError), let SpeechRecognition attempt direct mic capture
      }
    }

    stopVoiceSearch(true);

    try {
      const recognition = new SpeechRec();
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = navigator.language || 'en-US';
      recognition.maxAlternatives = 1;
      recognitionRef.current = recognition;

      let latestTranscript = '';

      recognition.onstart = () => {
        setIsListening(true);
        setMicStatusText('Listening... speak an anime title or mood');
      };

      recognition.onresult = (event) => {
        const resultsList = event.results;
        if (!resultsList) return;
        let combined = '';
        let hasFinal = false;
        for (let i = 0; i < resultsList.length; i += 1) {
          const entry = resultsList[i];
          const text = String(entry?.[0]?.transcript || '').trim();
          if (text) {
            combined = combined ? `${combined} ${text}` : text;
          }
          if (entry?.isFinal) {
            hasFinal = true;
          }
        }
        const cleaned = combined.trim();
        if (!cleaned) return;
        latestTranscript = cleaned;
        setQuery(cleaned);
        setSuggestionsDismissed(false);

        if (hasFinal) {
          setIsListening(false);
          setMicStatusText(null);
          setSuggestionsDismissed(true);
          const activeTab = searchSourceRef.current;
          if (activeTab === 'anipm') {
            void searchAniPmTitles(cleaned);
          } else if (activeTab === 'mood') {
            void runMoodSearch(cleaned);
          } else {
            void runImmediateAllSourceSearch(cleaned);
          }
        }
      };

      recognition.onerror = (event) => {
        const errCode = String(event?.error || '');
        if (errCode === 'aborted') {
          setIsListening(false);
          return;
        }
        if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
          setMicStatusText('Microphone permission denied. Enable mic access in settings.');
        } else if (errCode === 'no-speech') {
          setMicStatusText('No voice heard. Tap the mic and speak clearly.');
        } else if (errCode === 'audio-capture') {
          setMicStatusText('No working microphone detected.');
        } else if (errCode === 'network') {
          setMicStatusText('Voice recognition needs an internet connection.');
        } else {
          setMicStatusText('Voice search interrupted. Try tapping the mic again.');
        }
        setIsListening(false);
      };

      recognition.onend = () => {
        recognitionRef.current = null;
        setIsListening(false);
        setMicStatusText((prev) => (prev?.startsWith('Listening') ? null : prev));
        if (latestTranscript && searchSourceRef.current === 'anilist') {
          void runImmediateAllSourceSearch(latestTranscript);
        }
      };

      setIsListening(true);
      setMicStatusText('Listening... speak an anime title or mood');
      recognition.start();
    } catch {
      setIsListening(false);
      setMicStatusText('Unable to start voice search right now.');
    }
  }, [isListening, stopVoiceSearch, runImmediateAllSourceSearch, runMoodSearch]);

  const results = useMemo<FuzzyScoredTitle[]>(() => {
    if (liveResults && liveResults.length > 0 && (trimmed.length >= 1 || genre !== 'All')) {
      const seenIds = new Set<string>();
      const seenMalIds = new Set<number>();
      const seenTitleYearKeys = new Set<string>();
      const mergedItems: MediaTitle[] = [];

      const pushUnique = (item: MediaTitle) => {
        const tKey = item.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
        const tYearKey = tKey ? `${tKey}::${item.year || ''}` : '';
        if (seenIds.has(item.id)) return;
        if (item.malId && seenMalIds.has(item.malId)) return;
        if (tYearKey && seenTitleYearKeys.has(tYearKey)) return;
        seenIds.add(item.id);
        if (item.malId) seenMalIds.add(item.malId);
        if (tYearKey) seenTitleYearKeys.add(tYearKey);
        mergedItems.push(item);
      };

      for (const item of liveResults) pushUnique(item);
      for (const r of localResults) pushUnique(r.item);

      const genreScoped =
        genre === 'All'
          ? mergedItems
          : (() => {
              const gLower = genre.toLowerCase();
              const aliases =
                gLower === 'time travel'
                  ? ['time travel', 'time manipulation']
                  : gLower === 'game'
                    ? ['game', 'video games', 'virtual world', 'board game']
                    : gLower === 'suspense'
                      ? ['suspense', 'thriller', 'mystery']
                      : [gLower];
              return mergedItems.filter((item) =>
                item.genres.some((g) => {
                  const gl = g.toLowerCase();
                  return aliases.some((alias) => gl.includes(alias));
                })
              );
            })();

      return genreScoped
        .map((item) => ({
          item,
          score: trimmed.length >= 1 ? Math.max(scoreTitleMatch(trimmed, item), trimmed.length === 1 ? 65 : 55) : 100,
        }))
        .sort(
          (a, b) =>
            b.score - a.score || (b.item.popularity ?? 0) - (a.item.popularity ?? 0)
        )
        .slice(0, 120);
    }
    return localResults;
  }, [trimmed, localResults, liveResults, genre]);

  const autoSuggestions = useMemo(() => {
    if (!trimmed || suggestionsDismissed || searchSource === 'mood') return [];
    const pool = Array.from(
      new Map(
        [...catalog, ...(liveResults ?? [])].map((item) => [item.id, item])
      ).values()
    );
    return getTitleAutoSuggestions(trimmed, pool, genre, 7);
  }, [trimmed, suggestionsDismissed, searchSource, catalog, liveResults, genre]);

  const suggestedTitle = useMemo(() => {
    if (trimmed.length < 1 || results.length > 0) return 'Naruto';
    return getSuggestedTitle(trimmed, catalog);
  }, [trimmed, results.length, catalog]);

  const showMatchBadges = trimmed.length >= 2;
  const activeAniPmSrc = selectedAniPm
    ? resolveAniPmEmbedSrc(selectedAniPm, aniPmEpisode, aniPmLang)
    : '';

  return (
    <div
      ref={overlayScrollRef}
      role="dialog"
      aria-modal="true"
      aria-label="Search anime catalog"
      className="fixed inset-0 z-50 bg-[#09090b]/98 overflow-y-auto"
    >
      <div className="max-w-5xl mx-auto px-2.5 md:px-6 py-5">
        {/* Source Toggle */}
        <div className="flex items-center justify-between gap-2 mb-3 overflow-x-auto no-scrollbar">
          <div className="inline-flex items-center p-1 rounded-full bg-[#141519] border border-zinc-800 shrink-0">
            <button
              type="button"
              onClick={() => setSearchSource('anilist')}
              className={`min-h-[32px] px-3.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                searchSource === 'anilist'
                  ? 'bg-[#f47521] text-black font-bold'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              All Sources (AniList · MAL · Kitsu · Jikan)
            </button>
            <button
              type="button"
              onClick={() => setSearchSource('mood')}
              className={`min-h-[32px] px-3.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer ${
                searchSource === 'mood'
                  ? 'bg-[#f47521] text-black font-bold'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>AI Mood Search</span>
            </button>
            <button
              type="button"
              onClick={() => setSearchSource('anipm')}
              className={`min-h-[32px] px-3.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                searchSource === 'anipm'
                  ? 'bg-white text-black font-bold'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              AniPM Player Search
            </button>
          </div>
        </div>

        {/* Search Input Header + Live Title Auto-Suggestions */}
        <form onSubmit={handleFormSubmit} className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-5 h-5 text-[#f47521] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={inputRef}
              id="search"
              type="search"
              value={query}
              onFocus={() => setSuggestionsDismissed(false)}
              onChange={(e) => {
                setQuery(e.target.value);
                setSuggestionsDismissed(false);
              }}
              onKeyDown={(e) => {
                if (autoSuggestions.length === 0) return;
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActiveSuggestionIdx((idx) => (idx + 1) % autoSuggestions.length);
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActiveSuggestionIdx((idx) =>
                    idx <= 0 ? autoSuggestions.length - 1 : idx - 1
                  );
                } else if (e.key === 'Enter' && activeSuggestionIdx >= 0) {
                  const chosen = autoSuggestions[activeSuggestionIdx];
                  if (chosen) {
                    e.preventDefault();
                    if (searchSource === 'anipm') {
                      setQuery(chosen.title);
                      setSuggestionsDismissed(true);
                      void searchAniPmTitles(chosen.title);
                    } else if (chosen.item) {
                      onSelectTitle(chosen.item);
                      onClose();
                    } else {
                      setQuery(chosen.title);
                      setSuggestionsDismissed(true);
                      void runImmediateAllSourceSearch(chosen.title);
                    }
                  }
                }
              }}
              placeholder={
                searchSource === 'mood'
                  ? 'Describe a mood: "I want a sad romance with a happy ending"...'
                  : searchSource === 'anipm'
                    ? 'Search any anime... e.g. Naruto, One Piece, Bleach'
                    : 'Search any anime across AniList, MAL, Kitsu & Jikan...'
              }
              autoComplete="off"
              className="w-full h-12 pl-12 pr-20 rounded-2xl bg-[#111218] border border-zinc-700/90 text-sm md:text-base text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f47521]"
            />
            <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
              {(isSearching || isSearchingAniPm || isSearchingMood) && (
                <Loader2 className="w-4 h-4 text-[#f47521] animate-spin" />
              )}
              <button
                type="button"
                onClick={() => void handleToggleVoiceSearch()}
                aria-label={isListening ? 'Stop voice search' : 'Search by voice'}
                aria-pressed={isListening}
                title={isListening ? 'Stop listening' : 'Search by voice'}
                className={`w-8 h-8 rounded-xl flex items-center justify-center border transition-all cursor-pointer ${
                  isListening
                    ? 'bg-red-500/20 border-red-500/60 text-red-400 animate-pulse'
                    : 'bg-[#1a1c24] hover:bg-[#232632] border-zinc-700/80 text-zinc-300 hover:text-[#f47521]'
                }`}
              >
                {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={
              searchSource === 'anipm'
                ? isSearchingAniPm
                : searchSource === 'mood'
                  ? isSearchingMood
                  : isSearching
            }
            className="app-press h-12 px-4 sm:px-5 rounded-2xl bg-[#f47521] hover:bg-[#ff8638] text-black font-extrabold text-sm inline-flex items-center gap-2 transition-colors shrink-0 cursor-pointer disabled:opacity-60 shadow-lg shadow-[#f47521]/20"
          >
            <Search className="w-4 h-4 shrink-0" strokeWidth={2.5} />
            <span className="hidden sm:inline">
              {searchSource === 'mood' ? 'Find Anime' : 'Search'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              stopVoiceSearch(true);
              onClose();
            }}
            aria-label="Close search"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-2xl bg-[#111218] hover:bg-[#1c1e24] border border-zinc-800 text-zinc-200 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </form>

        {micStatusText && (
          <div
            role="status"
            aria-live="polite"
            className={`mt-2 px-3.5 py-2 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
              isListening
                ? 'bg-[#f47521]/10 border-[#f47521]/35 text-[#ffaa72]'
                : 'bg-[#141519] border-zinc-800 text-zinc-300'
            }`}
          >
            <span className="inline-flex items-center gap-2">
              <Mic className={`w-3.5 h-3.5 shrink-0 ${isListening ? 'text-[#f47521] animate-pulse' : 'text-zinc-400'}`} />
              <span>{micStatusText}</span>
            </span>
            <button
              type="button"
              onClick={() => {
                if (isListening) stopVoiceSearch();
                setMicStatusText(null);
              }}
              className="text-zinc-400 hover:text-white text-[11px] font-semibold cursor-pointer shrink-0"
            >
              {isListening ? 'Stop' : 'Dismiss'}
            </button>
          </div>
        )}

        {autoSuggestions.length > 0 && (
          <div
            role="listbox"
            aria-label="Similar anime title suggestions"
            className="mt-2 bg-[#141519] border border-zinc-800/90 rounded-2xl overflow-hidden divide-y divide-zinc-800/70"
          >
            <div className="px-3.5 py-2 flex items-center justify-between text-[11px] font-semibold text-zinc-400">
              <span>Suggestions for &ldquo;{trimmed}&rdquo;</span>
              <button
                type="button"
                onClick={() => setSuggestionsDismissed(true)}
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                Hide
              </button>
            </div>
            {autoSuggestions.map((suggestion, idx) => {
              const isHighlighted = idx === activeSuggestionIdx;
              return (
                <div
                  key={`${suggestion.title}-${idx}`}
                  role="option"
                  aria-selected={isHighlighted}
                  className={`flex items-center justify-between gap-2 px-3.5 py-2 transition-colors ${
                    isHighlighted ? 'bg-[#1c1e26]' : 'hover:bg-[#1a1c22]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (searchSource === 'anipm') {
                        setQuery(suggestion.title);
                        setSuggestionsDismissed(true);
                        void searchAniPmTitles(suggestion.title);
                      } else if (suggestion.item) {
                        onSelectTitle(suggestion.item);
                        onClose();
                      } else {
                        setQuery(suggestion.title);
                        setSuggestionsDismissed(true);
                      }
                    }}
                    className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer min-h-[40px]"
                  >
                    {suggestion.item?.poster ? (
                      <img
                        src={suggestion.item.poster}
                        alt=""
                        className="w-8 h-10 rounded-md object-cover bg-zinc-900 shrink-0"
                        loading="lazy"
                      />
                    ) : (
                      <span className="w-8 h-8 rounded-lg bg-[#1c1e24] flex items-center justify-center text-zinc-400 shrink-0">
                        <Search className="w-3.5 h-3.5" />
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-white truncate">
                        {suggestion.title}
                      </p>
                      {suggestion.subtitle && (
                        <p className="text-xs text-zinc-400 truncate">
                          {suggestion.subtitle}
                        </p>
                      )}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQuery(suggestion.title);
                      setSuggestionsDismissed(true);
                      if (searchSource === 'anipm') {
                        void searchAniPmTitles(suggestion.title);
                      }
                    }}
                    aria-label={`Search ${suggestion.title}`}
                    className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-zinc-400 hover:text-white hover:bg-zinc-800 inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <span>Search</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        <AdSlotBanner placement="search" className="mt-3" />

        {searchSource === 'mood' ? (
          <div className="mt-4 space-y-5 pb-10">
            <div className="space-y-2">
              <p className="text-xs font-medium text-zinc-400">
                Try a natural-language mood, trope, or ending vibe:
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {[
                  'I want a sad romance with a happy ending',
                  'A dark fantasy with an overpowered main character',
                  'Cozy slice of life for a rainy night',
                  'Mind-bending psychological thriller with plot twists',
                ].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => {
                      setQuery(sample);
                      void runMoodSearch(sample);
                    }}
                    className="min-h-[36px] px-3.5 rounded-full bg-[#141519] hover:bg-[#1e2028] border border-zinc-800 hover:border-[#f47521]/60 text-xs text-zinc-200 transition-colors cursor-pointer text-left"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>

            {isSearchingMood ? (
              <div className="bg-[#141519] border border-zinc-800/80 rounded-2xl p-10 text-center space-y-3">
                <Loader2 className="w-7 h-7 text-[#f47521] animate-spin mx-auto" />
                <p className="text-base font-semibold text-white">
                  Matching anime to your mood...
                </p>
                <p className="text-xs text-zinc-400">
                  Analyzing tone, themes, and endings without spoilers
                </p>
              </div>
            ) : moodError ? (
              <div className="bg-[#141519] border border-red-900/50 rounded-2xl p-6 text-center space-y-3">
                <p className="text-sm font-semibold text-red-300">{moodError}</p>
                <button
                  type="button"
                  onClick={() => void runMoodSearch()}
                  className="min-h-[40px] px-4 rounded-full bg-[#f47521] text-black text-xs font-bold cursor-pointer"
                >
                  Retry Mood Search
                </button>
              </div>
            ) : moodResults.length > 0 ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs sm:text-sm font-semibold text-zinc-200">
                    Mood match: <span className="text-[#f47521]">{moodSummary}</span>
                  </p>
                  <p className="text-xs text-zinc-400 tabular-nums">
                    {moodResults.length} recommendations
                  </p>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 md:gap-4">
                  {moodResults.map(({ title: matchedTitle, reason, vibe }) => (
                    <div
                      key={matchedTitle.id}
                      className="flex flex-col bg-[#121318] border border-zinc-800/80 rounded-2xl p-2.5 space-y-2"
                    >
                      <AnimeCard
                        item={matchedTitle}
                        onSelect={(selected) => {
                          onSelectTitle(selected);
                          onClose();
                        }}
                      />
                      <div className="pt-1 border-t border-zinc-800/70 space-y-1">
                        <p className="text-[11px] font-semibold text-[#f47521] truncate">
                          {vibe}
                        </p>
                        <p className="text-xs text-zinc-300 leading-snug line-clamp-3">
                          {reason}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : moodSearchedQuery ? (
              <div className="bg-[#141519] border border-zinc-800/80 rounded-2xl p-8 text-center">
                <p className="text-sm text-zinc-300">
                  No catalog matches came back for &ldquo;{moodSearchedQuery}&rdquo;. Try describing another genre or mood.
                </p>
              </div>
            ) : null}
          </div>
        ) : searchSource === 'anipm' ? (
          <div className="mt-4 space-y-4 pb-10">
            {/* AniPM Embedded Player (Hidden until a result is selected) */}
            {selectedAniPm && activeAniPmSrc && (
              <div className="space-y-2.5 bg-[#141519] border border-zinc-800 rounded-2xl p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-white truncate">
                      {selectedAniPm.title || selectedAniPm.english_title}
                    </p>
                    <p className="text-[11px] text-zinc-400">
                      Episode {aniPmEpisode} · {aniPmLang.toUpperCase()} · AniPM Embed
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={reloadCurrentAniPm}
                      className="px-2.5 py-1 rounded-lg bg-[#222222] hover:bg-[#2c2c2c] text-xs font-semibold text-white inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Reload</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        showMyLoader();
                        setAniPmLang((l) => (l === 'sub' ? 'dub' : 'sub'));
                      }}
                      className="px-2.5 py-1 rounded-lg bg-zinc-800 text-xs font-bold text-white uppercase cursor-pointer"
                    >
                      {aniPmLang}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectTitle(mapAniPmItemToMediaTitle(selectedAniPm, aniPmEpisodes));
                        onClose();
                      }}
                      className="px-3 py-1 rounded-lg bg-[#f47521] text-black text-xs font-bold cursor-pointer"
                    >
                      Open Details
                    </button>
                  </div>
                </div>

                <div
                  id="playerWrap"
                  className="relative w-full aspect-video bg-black rounded-xl overflow-hidden"
                >
                  <iframe
                    ref={(node) => {
                      if (node) node.removeAttribute('sandbox');
                      myPlayerRef.current = node;
                    }}
                    id="myPlayer"
                    key={myPlayerInstanceKey}
                    src={activeAniPmSrc}
                    title={selectedAniPm.title || 'AniPM Player'}
                    onLoad={hideMyLoaderAfterDelay}
                    className="w-full h-full border-0 block bg-black"
                    allow="autoplay; fullscreen; picture-in-picture; encrypted-media; screen-wake-lock"
                    allowFullScreen
                  />
                  {myLoaderVisible && (
                    <div
                      id="myLoader"
                      className="absolute inset-0 z-10 bg-[#09090b]/95 flex flex-col items-center justify-center text-white pointer-events-none"
                    >
                      <div className="w-[44px] h-[44px] rounded-full border-4 border-zinc-800 border-t-[#f47521] animate-spin" />
                      <p className="mt-2.5 text-xs font-semibold text-zinc-200">
                        Loading in BURG · Episode {aniPmEpisode}
                      </p>
                    </div>
                  )}
                </div>

                {/* AniPM Series Episode List (#episodes) */}
                <div id="episodes" className="pt-1 space-y-2">
                  <div className="flex items-center justify-between px-0.5">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-300">
                      Episodes {aniPmEpisodes.length > 0 ? `(${aniPmEpisodes.length})` : ''}
                    </h4>
                  </div>

                  {isLoadingAniPmEpisodes ? (
                    <div className="flex items-center gap-2 py-4 px-2 text-xs text-zinc-400">
                      <Loader2 className="w-4 h-4 animate-spin text-[#f47521]" />
                      <span>Loading episode list...</span>
                    </div>
                  ) : aniPmEpisodesError ? (
                    <p className="text-xs text-red-400 px-1">{aniPmEpisodesError}</p>
                  ) : aniPmEpisodes.length > 0 ? (
                    <div className="space-y-2 max-h-[320px] overflow-y-auto pr-0.5">
                      {aniPmEpisodes.map((ep) => {
                        const thumb =
                          ep.thumbnail || aniPmSeriesData?.poster || selectedAniPm.poster || '';
                        const date = formatAniPmAiredDate(ep.aired);
                        const isPlayingEp = ep.number === aniPmEpisode;

                        return (
                          <div
                            key={`${ep.number}-${ep.title ?? ''}`}
                            role="button"
                            tabIndex={0}
                            onClick={() => playEpisode(ep.number)}
                            onKeyDown={(e) => {
                              if (
                                e.key === 'Enter' ||
                                e.key === ' ' ||
                                e.key === 'NumpadEnter' ||
                                e.key === 'Select' ||
                                e.keyCode === 23 ||
                                e.keyCode === 13 ||
                                e.keyCode === 66
                              ) {
                                e.preventDefault();
                                playEpisode(ep.number);
                              }
                            }}
                            className={`flex items-center gap-3 p-2.5 rounded-xl cursor-pointer transition-colors border ${
                              isPlayingEp
                                ? 'bg-[#1f1f24] border-[#f47521]'
                                : 'bg-[#111111] hover:bg-[#1a1a1f] border-zinc-800/80'
                            }`}
                          >
                            {thumb ? (
                              <img
                                src={thumb}
                                alt={ep.title || `Episode ${ep.number}`}
                                loading="lazy"
                                className="w-[120px] h-[70px] object-cover rounded-[10px] bg-zinc-900 shrink-0"
                              />
                            ) : (
                              <div className="w-[120px] h-[70px] rounded-[10px] bg-zinc-900 flex items-center justify-center shrink-0">
                                <Play className="w-5 h-5 text-zinc-400" />
                              </div>
                            )}

                            <div className="min-w-0 flex-1 text-white">
                              <p className="text-sm font-bold leading-snug">
                                Episode {ep.number}
                              </p>
                              <p className="text-xs text-[#aaaaaa] mt-0.5">{date}</p>
                              {ep.title ? (
                                <p className="text-xs text-zinc-300 mt-0.5 line-clamp-1">
                                  {ep.title}
                                </p>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              </div>
            )}

            {/* AniPM Partner Results */}
            <div id="results" className="space-y-2.5">
              {aniPmError && (
                <p className="text-xs text-red-400 px-1">{aniPmError}</p>
              )}

              {isSearchingAniPm ? (
                <div className="bg-[#141519] border border-zinc-800/80 rounded-2xl p-8 text-center space-y-2">
                  <Loader2 className="w-6 h-6 text-white animate-spin mx-auto" />
                  <p className="text-sm text-zinc-300">Searching AniPM catalog...</p>
                </div>
              ) : aniPmSearchedQuery && aniPmResults.length === 0 ? (
                <div className="bg-[#141519] border border-zinc-800/80 rounded-2xl p-8 text-center">
                  <p className="text-sm text-zinc-400">
                    No AniPM titles found for &ldquo;{aniPmSearchedQuery}&rdquo;.
                  </p>
                </div>
              ) : (
                aniPmResults.map((anime, idx) => {
                  const keyId = String(anime.anilistId ?? anime.anilist_id ?? anime.id ?? idx);
                  const epTotal = getAniPmEpisodeCount(anime);
                  const isActive =
                    selectedAniPm &&
                    String(
                      selectedAniPm.anilistId ??
                        selectedAniPm.anilist_id ??
                        selectedAniPm.id ??
                        ''
                    ) === keyId;

                  return (
                    <div
                      key={keyId}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        showMyLoader();
                        setSelectedAniPm(anime);
                        setAniPmEpisode(1);
                        overlayScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                        void showEpisodes(anime);
                      }}
                      onKeyDown={(e) => {
                        if (
                          e.key === 'Enter' ||
                          e.key === ' ' ||
                          e.key === 'NumpadEnter' ||
                          e.key === 'Select' ||
                          e.keyCode === 23 ||
                          e.keyCode === 13 ||
                          e.keyCode === 66
                        ) {
                          e.preventDefault();
                          showMyLoader();
                          setSelectedAniPm(anime);
                          setAniPmEpisode(1);
                          overlayScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                          void showEpisodes(anime);
                        }
                      }}
                      className={`p-2.5 rounded-xl flex items-center gap-3 cursor-pointer transition-colors border ${
                        isActive
                          ? 'bg-[#26262a] border-[#f47521]'
                          : 'bg-[#1a1a1a] hover:bg-[#222226] border-zinc-800/80'
                      }`}
                    >
                      {anime.poster ? (
                        <img
                          src={anime.poster}
                          alt={anime.title || 'Anime'}
                          className="w-[50px] h-[70px] object-cover rounded-lg bg-zinc-900 shrink-0"
                        />
                      ) : (
                        <div className="w-[50px] h-[70px] rounded-lg bg-zinc-800 flex items-center justify-center shrink-0">
                          <Play className="w-4 h-4 text-zinc-400" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-sm text-white truncate">
                          {anime.title || anime.english_title || 'Untitled'}
                        </p>
                        <p className="text-xs text-zinc-400 mt-0.5 truncate">
                          {[
                            anime.year ? String(anime.year) : null,
                            epTotal ? `${epTotal} Episodes` : null,
                            anime.type || null,
                          ]
                            .filter(Boolean)
                            .join(' • ') || 'Tap to play on AniPM'}
                        </p>
                      </div>
                      <span className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center text-white shrink-0">
                        <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Genre Filter Buttons */}
            <div
              data-tv-row="true"
              className="flex items-center gap-2 overflow-x-auto no-scrollbar py-4"
            >
              {GENRE_FILTERS.map((item) => {
                const active = genre === item;
                return (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setGenre(item)}
                    className={`min-h-[40px] px-4 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-[#f47521] text-white'
                        : 'bg-[#141519] text-zinc-300 border border-zinc-800 hover:border-zinc-600'
                    }`}
                  >
                    {item}
                  </button>
                );
              })}
            </div>

            {/* Results */}
            <div id="searchResults" className="mt-2">
              <p className="text-xs font-medium text-zinc-400 mb-4 tabular-nums">
                {isSearching
                  ? `Searching AniList, MAL, Jikan, Kitsu & AniPM for "${trimmed}"...`
                  : `${results.length} ${results.length === 1 ? 'title' : 'titles'} found${
                      isWorldwide && liveSourcesUsed.length > 0
                        ? ` · ${liveSourcesUsed.join(' · ')}`
                        : isWorldwide
                          ? ' worldwide'
                          : ''
                    }`}
              </p>

              {isSearching && results.length === 0 ? (
                <div className="bg-[#141519] border border-zinc-800/80 rounded-2xl p-10 text-center space-y-3">
                  <Globe className="w-7 h-7 text-[#f47521] mx-auto animate-pulse" />
                  <p className="text-base font-semibold text-white">
                    Searching Worldwide for &ldquo;{trimmed}&rdquo;...
                  </p>
                  <p className="text-sm text-zinc-400">
                    Searching AniList, MyAnimeList &amp; Kitsu databases
                  </p>
                </div>
              ) : results.length === 0 ? (
                <div className="bg-[#141519] border border-zinc-800/80 rounded-2xl p-10 text-center space-y-3">
                  <p className="text-base font-semibold text-white">
                    &ldquo;{trimmed}&rdquo; not found
                  </p>
                  <p className="text-sm text-zinc-400">
                    Did you mean{' '}
                    <button
                      type="button"
                      onClick={() => setQuery(suggestedTitle)}
                      className="text-[#f47521] font-bold hover:underline cursor-pointer"
                    >
                      {suggestedTitle}
                    </button>
                    ?
                  </p>
                  <div>
                    <button
                      type="button"
                      onClick={() => {
                        setQuery('');
                        setGenre('All');
                        setLiveResults(null);
                      }}
                      className="mt-2 min-h-[44px] px-5 rounded-full bg-[#f47521] text-white text-sm font-semibold cursor-pointer"
                    >
                      Reset Search
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2 md:gap-4 pb-10 grid-optimize">
                  {results.map(({ item, score }) => (
                    <AnimeCard
                      key={item.id}
                      item={item}
                      matchScore={showMatchBadges ? score : undefined}
                      onSelect={(selected) => {
                        onSelectTitle(selected);
                        onClose();
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
