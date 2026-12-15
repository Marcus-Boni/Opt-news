// ⌘K / Ctrl+K: jump to any area, start a frequent task, or send what was typed to the unified search.
import { CornerDownLeft, Newspaper, Sparkles } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import { Kbd } from "@/components/ui/kbd";
import { useApi } from "@/api";
import { hrefFor } from "@/format";
import { BookOpen, CalendarDays, Search, MotionButton } from "@/components/animate-ui/icons";

const HIT_ICON = { story: Newspaper, insight: BookOpen, meetup: CalendarDays } as const;
const HIT_KIND = { story: "Notícia", insight: "Insight", meetup: "Meetup" } as const;

/** The query, once typing pauses for a beat (no request per keystroke). */
function useSettled(value: string, ms = 250) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return settled;
}

export interface NavEntry {
  to: string;
  label: string;
  icon: typeof Search;
}

/** A task the palette can start: open a page in a given state, or act in place (the theme). */
export interface CommandAction {
  label: string;
  icon: ReactNode;
  to?: string;
  run?: () => void;
}

export function CommandMenu({ entries, actions = [] }: { entries: NavEntry[]; actions?: CommandAction[] }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const navigate = useNavigate();
  const returnFocus = useRef<HTMLElement | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        if (e.repeat) return;
        if (!open) {
          const active = document.activeElement;
          returnFocus.current = active instanceof HTMLElement && active !== document.body ? active : trigger.current;
        }
        setOpen(!open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const go = (to: string) => {
    // The shell moves focus to the new page. Dismissing the palette should instead restore its invoker.
    if (new URL(to, window.location.href).pathname !== window.location.pathname) returnFocus.current = null;
    setOpen(false);
    setQuery("");
    navigate(to);
  };
  const q = query.trim();
  const settled = useSettled(q);
  const results = useApi("search", { query: { q: settled } }, open && settled.length >= 2);
  const hits = settled === q ? (results.data?.hits.slice(0, 6) ?? []) : [];

  return (
    <>
      <MotionButton
        ref={trigger}
        aria-label="Buscar no Opt News"
        aria-description="Notícias, insights e meetups"
        aria-keyshortcuts="Control+k Meta+k"
        aria-haspopup="dialog"
        aria-expanded={open}
        variant="outline"
        className="h-9 min-w-0 max-w-sm flex-1 shrink justify-start gap-2 text-muted-foreground sm:w-72 sm:flex-none"
        onClick={(event) => {
          returnFocus.current = event.currentTarget;
          setOpen(true);
        }}
      >
        <Search data-icon="inline-start" />
        <span className="sm:hidden">Buscar…</span>
        <span className="hidden sm:inline">Buscar no Opt News</span>
        <Kbd className="ml-auto hidden sm:inline-flex">Ctrl K</Kbd>
      </MotionButton>
      <CommandDialog
        className="max-sm:top-[max(1rem,env(safe-area-inset-top))]"
        open={open}
        onOpenChange={setOpen}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus.current?.focus({ preventScroll: true });
        }}
        title="Busca rápida"
        description="Vá para uma área ou pesquise em todo o Opt News"
      >
        <Command>
          <CommandInput placeholder="Digite um termo ou uma área…" value={query} onValueChange={setQuery} />
          <CommandList className="max-sm:max-h-[min(22rem,calc(100dvh-7rem))] [&_[cmdk-item]]:min-h-9 max-sm:[&_[cmdk-item]]:min-h-10">
            <CommandEmpty>Nada encontrado.</CommandEmpty>
            {hits.length > 0 && (
              <CommandGroup heading="Conteúdo">
                {hits.map((h) => {
                  const Glyph = HIT_ICON[h.type];
                  return (
                    // The query is part of the value, so cmdk's own filter keeps the server's results.
                    <CommandItem
                      key={`${h.type}-${h.id}`}
                      value={`${h.title} ${h.id} ${q}`}
                      onSelect={() => go(hrefFor(h.type, h.id))}
                    >
                      <Glyph />
                      <span className="min-w-0 flex-1 truncate">{h.title}</span>
                      {h.aiGenerated && <Sparkles aria-label="resumo gerado por IA" className="text-ai" />}
                      <span className="text-xs text-muted-foreground">{HIT_KIND[h.type]}</span>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            )}
            {q.length >= 2 && (
              <CommandGroup heading="Pesquisar">
                <CommandItem value={`buscar ${q}`} onSelect={() => go(`/busca?q=${encodeURIComponent(q)}`)}>
                  <Search />
                  Buscar “{q}” em notícias, insights e meetups
                  <CommandShortcut>
                    <CornerDownLeft className="size-3.5" />
                  </CommandShortcut>
                </CommandItem>
              </CommandGroup>
            )}
            {actions.length > 0 && (
              <CommandGroup heading="Ações">
                {actions.map((a) => (
                  <CommandItem
                    key={a.label}
                    value={a.label}
                    onSelect={() => {
                      if (a.to) go(a.to);
                      else {
                        setOpen(false);
                        a.run?.();
                      }
                    }}
                  >
                    {a.icon}
                    {a.label}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            <CommandGroup heading="Ir para">
              {entries.map((e) => (
                <CommandItem key={e.to} value={e.label} onSelect={() => go(e.to)}>
                  <e.icon />
                  {e.label}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  );
}
