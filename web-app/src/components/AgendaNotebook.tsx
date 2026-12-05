import React from "react";

export interface EODAgendaData {
  half_done_tasks: { task: string; app: string; last_seen: string }[];
  whatsapp_missed_and_todos: {
    missed_messages: { sender: string; snippet: string }[];
    knowledge_and_task_todos: string[];
  };
  quick_skims_to_revisit: { title: string; url: string; dwell_seconds: number }[];
  daily_accomplishments_summary: string[];
}

export default function AgendaNotebook({ data }: { data: EODAgendaData }) {
  return (
    <div className="space-y-6">
      {/* Notebook Header Card */}
      <header className="card-cream p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-1.5">
            <span className="pill bg-[#F2B84B] text-[#5A3A00]">
              ✨ Session Wrap-Up
            </span>
          </div>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#2F4F4B]">
            Cognitive Wrap-Up Agenda
          </h2>
          <p className="text-sm font-semibold text-[#4A6B66] mt-0.5">
            Powered by Gemini 4 (Hydrogen &amp; Neon) • Auto-Tracked Since Wake / Startup
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <div className="pill bg-[#FFFDF8] text-[#2F4F4B] px-3.5 py-1.5">
            <span className="font-script text-[#3E8A82] text-base mr-1">
              open loops:
            </span>
            <span>
              {data.half_done_tasks.length +
                data.whatsapp_missed_and_todos.missed_messages.length +
                data.quick_skims_to_revisit.length}
            </span>
          </div>
          <div className="pill bg-[#6FA66A] text-[#FFFDF8] px-3.5 py-1.5">
            <span>✅ {data.daily_accomplishments_summary.length} closed</span>
          </div>
        </div>
      </header>

      {/* Main 2-Column Tactile Grid */}
      <div className="grid md:grid-cols-2 gap-6">
        {/* 1. Half-Done Tasks */}
        <section className="card-paper p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h3 className="text-lg font-bold text-[#2F4F4B] flex items-center gap-2">
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-[#F2B84B] text-[#5A3A00] shadow-[0_3px_0_#c9912f]">
                ⏳
              </span>
              Left Half-Way
            </h3>
            <span className="pill bg-[#FFF3D6] text-[#5A3A00]">
              Return to These
            </span>
          </div>

          {data.half_done_tasks.length === 0 ? (
            <p className="text-sm text-[#4A6B66] italic py-4 text-center bg-[#FFF7EA] rounded-xl">
              No half-done tasks detected — everything was wrapped up cleanly!
            </p>
          ) : (
            <ul className="space-y-3 text-sm">
              {data.half_done_tasks.map((item, i) => (
                <li
                  key={i}
                  className="p-3.5 rounded-2xl bg-[#FFF7EA] border-2 border-[#F2B84B]/40 flex flex-col gap-1.5"
                >
                  <div className="font-bold text-[#2F4F4B] text-[15px] leading-snug">
                    {item.task}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="pill bg-[#FFFDF8] text-[#2A6A63]">
                      {item.app}
                    </span>
                    <span className="font-semibold text-[#4A6B66]">
                      Last seen {item.last_seen}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* 2. WhatsApp Missed & Knowledge To-Dos */}
        <section className="card-paper p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h3 className="text-lg font-bold text-[#2F4F4B] flex items-center gap-2">
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-[#6FA66A] text-[#FFFDF8] shadow-[0_3px_0_#4e8049]">
                💬
              </span>
              WhatsApp Fast-Scroll & To-Dos
            </h3>
            <span className="pill bg-[#E3F1E3] text-[#2F4F4B]">
              Chat Triage
            </span>
          </div>

          <div className="space-y-4">
            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#4A6B66] mb-2">
                Potentially Missed (Scrolled Fast)
              </h4>
              {data.whatsapp_missed_and_todos.missed_messages.length === 0 ? (
                <p className="text-sm text-[#4A6B66] italic p-3 bg-[#FFF7EA] rounded-xl">
                  No fast-scrolled messages flagged.
                </p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {data.whatsapp_missed_and_todos.missed_messages.map((m, i) => (
                    <li
                      key={i}
                      className="p-3 rounded-2xl bg-[#EEF7EE] border-2 border-[#6FA66A]/35"
                    >
                      <span className="font-bold text-[#2A6A63]">{m.sender}: </span>
                      <span className="text-[#2F4F4B]">{m.snippet}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#4A6B66] mb-2">
                Extracted Knowledge / Task To-Dos
              </h4>
              {data.whatsapp_missed_and_todos.knowledge_and_task_todos.length === 0 ? (
                <p className="text-sm text-[#4A6B66] italic p-3 bg-[#FFF7EA] rounded-xl">
                  No action items extracted.
                </p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {data.whatsapp_missed_and_todos.knowledge_and_task_todos.map(
                    (todo, i) => (
                      <li
                        key={i}
                        className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[#FFF7EA] border border-[#2F4F4B]/10"
                      >
                        <span className="mt-0.5 inline-flex items-center justify-center w-5 h-5 rounded-md bg-[#3E8A82] text-[#FFFDF8] text-xs font-bold shrink-0">
                          ✓
                        </span>
                        <span className="text-[#2F4F4B] font-semibold">
                          {todo}
                        </span>
                      </li>
                    )
                  )}
                </ul>
              )}
            </div>
          </div>
        </section>

        {/* 3. Clicked Away Too Quickly */}
        <section className="card-paper p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h3 className="text-lg font-bold text-[#2F4F4B] flex items-center gap-2">
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-[#3E8A82] text-[#FFFDF8] shadow-[0_3px_0_#2A6A63]">
                ⚡
              </span>
              Skimmed Too Fast
            </h3>
            <span className="pill bg-[#E3F3F1] text-[#2A6A63]">
              &lt;25s Dwell
            </span>
          </div>

          {data.quick_skims_to_revisit.length === 0 ? (
            <p className="text-sm text-[#4A6B66] italic py-4 text-center bg-[#FFF7EA] rounded-xl">
              No quick-skimmed tabs waiting to be revisited.
            </p>
          ) : (
            <ul className="space-y-2.5 text-sm">
              {data.quick_skims_to_revisit.map((link, i) => (
                <li
                  key={i}
                  className="p-3.5 rounded-2xl bg-[#EDF7F6] border-2 border-[#3E8A82]/30 flex items-center justify-between gap-3"
                >
                  <a
                    href={link.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#2A6A63] hover:text-[#3E8A82] underline decoration-2 underline-offset-2 font-bold leading-snug"
                  >
                    {link.title}
                  </a>
                  <span className="pill bg-[#FFFDF8] text-[#2A6A63] shrink-0">
                    {link.dwell_seconds}s
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* 5. Completed Across Session Summary */}
      <section className="card-cream p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h3 className="text-lg font-bold text-[#2F4F4B] flex items-center gap-2">
            <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-[#6FA66A] text-[#FFFDF8] shadow-[0_3px_0_#4e8049]">
              ✅
            </span>
            Completed Across Session
          </h3>
          <span className="font-script text-[#3E8A82] text-lg">
            nicely done today!
          </span>
        </div>

        {data.daily_accomplishments_summary.length === 0 ? (
          <p className="text-sm text-[#4A6B66] italic">
            Completed reads and finished tasks will appear here after synthesis.
          </p>
        ) : (
          <ul className="grid sm:grid-cols-2 gap-2.5 text-sm">
            {data.daily_accomplishments_summary.map((done, i) => (
              <li
                key={i}
                className="p-3 rounded-2xl bg-[#FFFDF8] border border-[#6FA66A]/40 flex items-start gap-2.5 text-[#2F4F4B] font-semibold"
              >
                <span className="text-[#6FA66A] font-extrabold shrink-0">★</span>
                <span>{done}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
