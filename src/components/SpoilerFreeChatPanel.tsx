import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Loader2, RotateCcw, Send, ShieldCheck } from 'lucide-react';
import { sendEpisodeChatMessage, type EpisodeChatMessage } from '@/src/services/ai';
import type { Episode, MediaTitle } from '@/src/types';

interface SpoilerFreeChatPanelProps {
  title: MediaTitle;
  episode: Episode;
  compact?: boolean;
}

export function SpoilerFreeChatPanel({
  title,
  episode,
  compact = false,
}: SpoilerFreeChatPanelProps) {
  const [messages, setMessages] = useState<EpisodeChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setMessages([]);
    setDraft('');
    setError(null);
    setIsSending(false);
  }, [title.id, episode.id]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isSending]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const starterPrompts = [
    `What stood out in Episode ${episode.number}?`,
    'Explain the characters and factions so far without spoilers',
    `Any subtle clues in Episode ${episode.number} I might have missed?`,
  ];

  const handleSend = async (textOverride?: string, reuseHistory?: EpisodeChatMessage[]) => {
    const content = (textOverride ?? draft).trim();
    if ((!content && !reuseHistory) || isSending) return;

    const nextHistory =
      reuseHistory ??
      [
        ...messages,
        {
          id: `u-${Date.now()}`,
          role: 'user' as const,
          text: content,
        },
      ];
    if (!reuseHistory) {
      setMessages(nextHistory);
      if (!textOverride) setDraft('');
    }
    setError(null);
    setIsSending(true);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const reply = await sendEpisodeChatMessage(
        {
          animeId: title.id,
          malId: title.malId,
          animeTitle: title.title,
          englishTitle: title.englishTitle,
          genres: title.genres,
          episodeNumber: episode.number,
          episodeTitle: episode.title,
          totalEpisodes: title.episodesCount > 0 ? title.episodesCount : undefined,
          episodeSynopsis: episode.synopsis,
          seriesSynopsis: title.synopsis,
          messages: nextHistory.map((m) => ({ role: m.role, text: m.text })),
        },
        controller.signal
      );

      if (!controller.signal.aborted) {
        setMessages((prev) => [
          ...prev,
          {
            id: `m-${Date.now()}`,
            role: 'model',
            text: reply,
          },
        ]);
        setIsSending(false);
      }
    } catch (err) {
      if (controller.signal.aborted || (err as Error).name === 'AbortError') return;
      setError((err as Error).message || 'Unable to send message right now.');
      setIsSending(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void handleSend();
  };

  return (
    <div className="flex flex-col rounded-2xl bg-[#111216] border border-zinc-800/90 overflow-hidden">
      {/* Header */}
      <div className="px-3.5 py-2.5 border-b border-zinc-800/80 flex items-center justify-between gap-2 bg-[#16171d]">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-bold text-white">
            <ShieldCheck className="w-4 h-4 text-[#f47521] shrink-0" />
            <span className="truncate">
              Episode Chat · Episode {episode.number}
            </span>
          </div>
          <p className="text-[11px] text-zinc-400 truncate mt-0.5">
            Powered by Google AI · Locked to Ep 1–{episode.number}
          </p>
        </div>

        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => {
              abortRef.current?.abort();
              setMessages([]);
              setError(null);
              setIsSending(false);
            }}
            aria-label="Reset conversation"
            className="min-h-[34px] px-2.5 rounded-lg bg-[#20222a] hover:bg-[#2a2c36] text-[11px] font-semibold text-zinc-300 hover:text-white inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset</span>
          </button>
        )}
      </div>

      {/* Messages */}
      <div
        ref={scrollRef}
        className={`overflow-y-auto p-3.5 space-y-3 ${
          compact ? 'max-h-[220px] min-h-[160px]' : 'max-h-[300px] min-h-[200px]'
        }`}
      >
        {messages.length === 0 ? (
          <div className="space-y-3 py-1">
            <p className="text-xs text-zinc-300 leading-relaxed">
              Ask questions, share reactions, or unpack scenes from{' '}
              <span className="font-semibold text-white">{title.title}</span> up through
              Episode {episode.number}. Future plot spoilers are blocked.
            </p>
            <div className="flex flex-col gap-1.5">
              {starterPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void handleSend(prompt)}
                  className="text-left px-3 py-2 rounded-xl bg-[#191b22] hover:bg-[#22252e] border border-zinc-800 text-xs text-zinc-200 hover:text-white transition-colors cursor-pointer"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-[13px] leading-relaxed whitespace-pre-line ${
                  msg.role === 'user'
                    ? 'bg-[#f47521] text-black font-medium'
                    : 'bg-[#1b1d24] text-zinc-100 border border-zinc-800/80'
                }`}
              >
                {msg.text}
              </div>
            </div>
          ))
        )}

        {isSending && (
          <div className="flex justify-start">
            <div className="inline-flex items-center gap-2 px-3 py-2 rounded-2xl bg-[#1b1d24] border border-zinc-800/80 text-xs text-zinc-300">
              <Loader2 className="w-3.5 h-3.5 text-[#f47521] animate-spin" />
              <span>Google AI is checking Episode {episode.number} context...</span>
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-xl bg-red-950/50 border border-red-800/60 px-3 py-2 text-xs text-red-200 flex items-center justify-between gap-2">
            <span className="min-w-0">{error}</span>
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => void handleSend(undefined, messages)}
                className="px-2.5 py-1 rounded-lg bg-red-900/70 hover:bg-red-800 text-white font-semibold shrink-0 cursor-pointer"
              >
                Retry
              </button>
            )}
          </div>
        )}
      </div>

      {/* Input */}
      <form
        onSubmit={handleSubmit}
        className="p-2.5 border-t border-zinc-800/80 bg-[#14151a] flex items-center gap-2"
      >
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={`Ask Google AI about Episode ${episode.number} (no spoilers)...`}
          maxLength={4000}
          className="flex-1 min-w-0 h-10 px-3.5 rounded-full bg-[#0b0c0f] border border-zinc-800 focus:border-[#f47521] text-xs sm:text-sm text-white placeholder:text-zinc-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={isSending || !draft.trim()}
          aria-label="Send message"
          className="min-h-[40px] min-w-[40px] px-3.5 rounded-full bg-[#f47521] hover:bg-[#ff8638] text-black font-bold text-xs inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
        >
          <Send className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Send</span>
        </button>
      </form>
    </div>
  );
}
