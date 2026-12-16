"use client";
import { BookmarkPlus, GitFork, Moon, PanelLeftClose, Pencil, Plus, ScrollText, Search, Sun, Trash2 } from "lucide-react";
import { useState } from "react";
import { useChat } from "@/lib/store";
import { Mark } from "./Mark";

export function Sidebar() {
  const { conversations, activeId, open, remove, rename, search, setSearch, sidebarOpen, toggleSidebar, dark, toggleTheme, memories, setMemoryOpen, setLogOpen, forkChat } = useChat();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  return (
    <>
      {sidebarOpen && <div className="fixed inset-0 z-20 bg-black/40 md:hidden" onClick={toggleSidebar} />}
      <aside
        className={`fixed inset-y-0 left-0 z-30 flex w-72 shrink-0 flex-col border-r border-line bg-surface/60 transition-transform md:static md:transition-[margin] ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full md:-ml-72 md:translate-x-0"
        }`}
      >
        <div className="flex items-center gap-2 px-4 py-3.5">
          <Mark size={22} />
          <span className="font-display text-lg font-bold tracking-tight">Deep Crew AI</span>
          <button aria-label="Close sidebar" onClick={toggleSidebar} className="ml-auto rounded-lg p-2 text-muted hover:bg-hover hover:text-fg">
            <PanelLeftClose size={18} />
          </button>
        </div>
        <div className="space-y-2 px-3">
          <button
            onClick={() => {
              open(null);
              if (window.innerWidth < 768) toggleSidebar();
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-accent hover:bg-accentsoft"
          >
            <Plus size={17} /> New chat
          </button>
          <div className="relative">
            <Search size={14} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search chats"
              className="w-full rounded-lg border border-line bg-bg py-1.5 pr-3 pl-8 text-sm outline-none placeholder:text-muted focus:border-muted/60"
            />
          </div>
        </div>

        <div className="mt-4 px-5 text-[11px] font-medium tracking-wide text-muted uppercase">Recents</div>
        <nav className="mt-1 min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
          {conversations.length === 0 && <div className="px-3 py-2 text-sm text-muted">No chats yet</div>}
          {conversations.map((c) => (
            <div key={c.id} className={`group flex items-center rounded-lg pr-1 ${activeId === c.id ? "bg-hover" : "hover:bg-hover/70"}`}>
              {renaming === c.id ? (
                <input
                  autoFocus
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onBlur={() => setRenaming(null)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && draft.trim()) {
                      rename(c.id, draft.trim());
                      setRenaming(null);
                    }
                    if (e.key === "Escape") setRenaming(null);
                  }}
                  className="mx-1 my-1 w-full rounded-md border border-line bg-bg px-2.5 py-1 text-sm outline-none"
                />
              ) : (
                <>
                  <button
                    onClick={() => {
                      open(c.id);
                      if (window.innerWidth < 768) toggleSidebar();
                    }}
                    className="min-w-0 flex-1 truncate px-3 py-2 text-left text-sm"
                  >
                    {c.title || "New chat"}
                  </button>
                  <button
                    aria-label="Rename chat"
                    onClick={() => {
                      setDraft(c.title ?? "");
                      setRenaming(c.id);
                    }}
                    className="hidden rounded-md p-1.5 text-muted group-hover:block hover:text-fg"
                  >
                    <Pencil size={13} />
                  </button>
                  <button
                    aria-label="Fork chat"
                    title="Fork chat"
                    onClick={() => forkChat(c)}
                    className="hidden rounded-md p-1.5 text-muted group-hover:block hover:text-fg"
                  >
                    <GitFork size={13} />
                  </button>
                  <button
                    aria-label="Delete chat"
                    onClick={() => confirm("Delete this chat?") && remove(c.id)}
                    className="hidden rounded-md p-1.5 text-muted group-hover:block hover:text-red-500"
                  >
                    <Trash2 size={13} />
                  </button>
                </>
              )}
            </div>
          ))}
        </nav>
        <div className="space-y-0.5 border-t border-line p-2">
          <button onClick={() => setMemoryOpen(true)} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-muted hover:bg-hover hover:text-fg">
            <BookmarkPlus size={16} /> Memory
            <span className="ml-auto rounded bg-surface2 px-1.5 text-[11px] tabular-nums">{memories.length}</span>
          </button>
          <button onClick={() => setLogOpen(true)} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-muted hover:bg-hover hover:text-fg">
            <ScrollText size={16} /> Activity log
          </button>
          <button onClick={toggleTheme} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-muted hover:bg-hover hover:text-fg">
            {dark ? <Sun size={16} /> : <Moon size={16} />} {dark ? "Light theme" : "Dark theme"}
          </button>
        </div>
      </aside>
    </>
  );
}
