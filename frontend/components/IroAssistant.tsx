"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  Activity,
  BookOpen,
  Bot,
  HardDriveUpload,
  Info,
  Layers,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import {
  answerIroQuery,
  readLocalReviews,
  type IroKnowledgeBase,
  type IroKnowledgeResponse,
  type IroLiveMetrics,
} from "@/lib/iroKnowledge";

interface ChatMessage {
  id: string;
  role: "assistant" | "user";
  text: string;
}

interface IroAssistantContextValue {
  isOpen: boolean;
  open: () => void;
  close: () => void;
  toggle: () => void;
}

const IroAssistantContext = createContext<IroAssistantContextValue>({
  isOpen: false,
  open: () => {},
  close: () => {},
  toggle: () => {},
});

const QUICK_TOPICS = [
  {
    label: "About",
    prompt: "Tell me about ScanAndSpeak and the team.",
    icon: Info,
  },
  {
    label: "Tech Stack",
    prompt: "What is the full tech stack and API routes?",
    icon: Layers,
  },
  {
    label: "Backend Terms",
    prompt: "Explain the key backend terms and glossary.",
    icon: BookOpen,
  },
  {
    label: "File Limits",
    prompt: "What are the supported file formats, size limits, and oversize steps?",
    icon: HardDriveUpload,
  },
  {
    label: "Live Stats",
    prompt: "Show me live stats and user ratings right now.",
    icon: Activity,
  },
];

const INITIAL_MESSAGES: ChatMessage[] = [
  {
    id: "welcome",
    role: "assistant",
    text: "Hi! I'm IRO AI — connected to ScanAndSpeak's live knowledge base & database.\n\nAsk me about the team, supported data types, skills, tech stack, backend terms (e.g. warpPerspective, Otsu, diarization), file limits, or real-time stats!",
  },
];

export function IroAssistantProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);

  const open = useCallback(() => setIsOpen(true), []);
  const close = useCallback(() => setIsOpen(false), []);
  const toggle = useCallback(() => setIsOpen((prev) => !prev), []);

  return (
    <IroAssistantContext.Provider value={{ isOpen, open, close, toggle }}>
      {children}
    </IroAssistantContext.Provider>
  );
}

export function useIroAssistant() {
  return useContext(IroAssistantContext);
}

export function IroAssistant() {
  return <IroFloatingWidget />;
}

function IroFloatingWidget() {
  const { isOpen, toggle, close } = useIroAssistant();
  const [messages, setMessages] = useState<ChatMessage[]>(INITIAL_MESSAGES);
  const [input, setInput] = useState("");
  const [knowledge, setKnowledge] = useState<IroKnowledgeBase | null>(null);
  const [liveMetrics, setLiveMetrics] = useState<IroLiveMetrics | null>(null);
  const [kbLoaded, setKbLoaded] = useState(false);
  const [kbError, setKbError] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const counterRef = useRef(0);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;

    async function fetchKnowledge() {
      try {
        const res = await fetch("/api/iro/knowledge", { cache: "no-store" });
        if (!res.ok) throw new Error("Failed to fetch knowledge base");
        const data = (await res.json()) as IroKnowledgeResponse;
        if (!active) return;
        setKnowledge(data.knowledge);
        setLiveMetrics(data.liveMetrics);
        setKbLoaded(true);
        setKbError(false);
      } catch {
        if (active) setKbError(true);
      }
    }

    void fetchKnowledge();
    return () => {
      active = false;
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, isOpen]);

  const sendMessage = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || isSending) return;

    counterRef.current += 1;
    const userId = `u-${counterRef.current}`;
    const replyId = `a-${counterRef.current}`;

    setInput("");
    setIsSending(true);
    setMessages((prev) => [...prev, { id: userId, role: "user", text: trimmed }]);

    let currentKnowledge = knowledge;
    let currentMetrics = liveMetrics;

    const storageKey =
      currentKnowledge?.liveStatsConfig.reviewsStorageKey ??
      "scanandspeak-feedback";
    const localReviews = readLocalReviews(storageKey);

    // Try grounded Gemini route first (falls back cleanly inside /api/iro)
    try {
      const iroRes = await fetch("/api/iro", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: trimmed, localReviews }),
      });

      if (iroRes.ok) {
        const data = (await iroRes.json()) as {
          reply?: string;
          liveMetrics?: IroLiveMetrics;
        };
        if (data.liveMetrics) {
          currentMetrics = data.liveMetrics;
          setLiveMetrics(data.liveMetrics);
        }
        if (data.reply) {
          setMessages((prev) => [
            ...prev,
            { id: replyId, role: "assistant", text: data.reply! },
          ]);
          setIsSending(false);
          return;
        }
      }
    } catch {
      // Fall through to client-side knowledge base fallback
    }

    if (!currentKnowledge) {
      try {
        const res = await fetch("/api/iro/knowledge", { cache: "no-store" });
        if (res.ok) {
          const data = (await res.json()) as IroKnowledgeResponse;
          currentKnowledge = data.knowledge;
          currentMetrics = data.liveMetrics;
          setKnowledge(data.knowledge);
          setLiveMetrics(data.liveMetrics);
          setKbLoaded(true);
          setKbError(false);
        }
      } catch {
        // Answer with whatever knowledge is loaded
      }
    }

    const replyText = answerIroQuery(
      trimmed,
      currentKnowledge,
      currentMetrics,
      localReviews
    );

    setMessages((prev) => [
      ...prev,
      { id: replyId, role: "assistant", text: replyText },
    ]);
    setIsSending(false);
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void sendMessage(input);
  };

  return (
    <div className="fixed right-6 bottom-6 z-[9999] flex flex-col items-end gap-3">
      {isOpen && (
        <section
          aria-label="IRO AI Assistant"
          className="modal-panel-in w-[calc(100vw-2.5rem)] max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white/95 shadow-2xl backdrop-blur-md dark:border-slate-700/80 dark:bg-slate-900/95"
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-slate-200 bg-gradient-to-r from-blue-50 via-indigo-50/70 to-white px-4 py-3 dark:border-slate-800 dark:from-blue-950/60 dark:via-indigo-950/40 dark:to-slate-900">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm">
                <Bot className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-1.5">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    IRO AI
                  </h2>
                  <span
                    className={`inline-flex h-2 w-2 rounded-full ${
                      kbError
                        ? "bg-amber-500"
                        : kbLoaded
                          ? "bg-emerald-500"
                          : "bg-blue-400"
                    }`}
                  />
                  <span className="rounded-full border border-slate-200 bg-white/80 px-1.5 py-0.5 text-[9.5px] font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                    {kbError
                      ? "Offline KB"
                      : kbLoaded
                        ? `${liveMetrics?.totalProcessed ?? 0} DB files`
                        : "Syncing..."}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  ScanAndSpeak Knowledge Assistant
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={close}
              aria-label="Close IRO AI Assistant"
              className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Messages */}
          <div className="max-h-72 space-y-2.5 overflow-y-auto px-4 py-3">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex ${
                  msg.role === "user" ? "justify-end" : "justify-start"
                }`}
              >
                <div
                  className={`max-w-[88%] whitespace-pre-line rounded-2xl px-3.5 py-2 text-xs leading-relaxed ${
                    msg.role === "user"
                      ? "rounded-br-sm bg-blue-600 text-white"
                      : "rounded-bl-sm border border-slate-200/80 bg-slate-50 text-slate-700 dark:border-slate-700/80 dark:bg-slate-800/80 dark:text-slate-200"
                  }`}
                >
                  {msg.text}
                </div>
              </div>
            ))}
            {isSending && (
              <div className="flex justify-start">
                <div className="rounded-2xl rounded-bl-sm border border-slate-200/80 bg-slate-50 px-3.5 py-2 text-xs text-slate-500 dark:border-slate-700/80 dark:bg-slate-800/80 dark:text-slate-400">
                  Thinking...
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Quick Topic Pill Bar */}
          <div className="focus-group-subtle flex flex-wrap gap-1.5 border-t border-slate-100 bg-slate-50/50 px-3.5 py-2.5 dark:border-slate-800/80 dark:bg-slate-900/50">
            {QUICK_TOPICS.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => void sendMessage(item.prompt)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-blue-500/50 dark:hover:bg-blue-500/10 dark:hover:text-blue-300"
                >
                  <Icon className="h-3 w-3" />
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* Input */}
          <form
            onSubmit={handleSubmit}
            className="flex items-center gap-2 border-t border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask IRO AI about ScanAndSpeak..."
              className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 placeholder-slate-400 outline-none transition-colors focus:border-blue-500 focus:bg-white dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder-slate-500 dark:focus:border-blue-400"
            />
            <button
              type="submit"
              aria-label="Send message"
              className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-600 text-white transition-colors hover:bg-blue-700 disabled:opacity-40"
              disabled={!input.trim()}
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </section>
      )}

      {/* Floating Trigger Pill */}
      <button
        type="button"
        onClick={toggle}
        aria-expanded={isOpen}
        aria-label="Toggle Iro AI Assistant"
        className="group inline-flex cursor-pointer items-center gap-2.5 rounded-full border border-emerald-200/90 bg-white/95 py-2 pr-4 pl-2 text-sm font-semibold text-slate-900 shadow-[0_10px_30px_-6px_rgba(16,185,129,0.28),0_4px_16px_-4px_rgba(37,99,235,0.25)] ring-1 ring-blue-500/15 backdrop-blur-md transition-all duration-200 hover:scale-105 hover:border-blue-400/80 hover:shadow-[0_14px_34px_-6px_rgba(37,99,235,0.34),0_6px_18px_-4px_rgba(16,185,129,0.3)] dark:border-emerald-500/40 dark:bg-slate-900/95 dark:text-slate-100"
      >
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-blue-600 via-cyan-500 to-emerald-500 text-white shadow-sm transition-transform duration-200 group-hover:rotate-6">
          <Sparkles className="h-4 w-4" />
        </span>
        <span className="bg-gradient-to-r from-blue-700 to-emerald-600 bg-clip-text font-bold text-transparent dark:from-blue-400 dark:to-emerald-400">
          Iro
        </span>
        <span className="h-2 w-2 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.8)]" />
      </button>
    </div>
  );
}
