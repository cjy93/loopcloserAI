import React from "react";

export interface EODAgendaData {
  half_done_tasks: { task: string; app: string; last_seen: string }[];
  whatsapp_missed_and_todos: {
    missed_messages: { sender: string; snippet: string }[];
    knowledge_and_task_todos: string[];
  };
  card_removal_reminders: { domain: string; reason: string; captured_at: string }[];
  quick_skims_to_revisit: { title: string; url: string; dwell_seconds: number }[];
  daily_accomplishments_summary: string[];
}

export default function AgendaNotebook({ data }: { data: EODAgendaData }) {
  return (
    <div className="max-w-5xl mx-auto p-6 space-y-6 bg-slate-50 min-h-screen text-slate-900">
      <header className="flex justify-between items-center border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold">Session Wrap-Up Cognitive Agenda</h1>
          <p className="text-sm text-slate-500">
            Powered by Gemini 4 • Auto-Tracked Since Wake/Startup • Zero-Knowledge Card Shield Active
          </p>
        </div>
      </header>

      <div className="grid md:grid-cols-2 gap-6">
        {/* 1. Half-Done Tasks */}
        <section className="bg-white p-5 rounded-xl shadow-sm border border-amber-200">
          <h2 className="font-semibold text-amber-800 mb-3">⏳ Left Half-Way (Return to These)</h2>
          <ul className="space-y-2 text-sm">
            {data.half_done_tasks.map((item, i) => (
              <li key={i} className="p-2 bg-amber-50 rounded">
                <span className="font-medium">{item.task}</span> ({item.app}) —{" "}
                <span className="text-slate-500">{item.last_seen}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* 2. WhatsApp Missed & Knowledge To-Dos */}
        <section className="bg-white p-5 rounded-xl shadow-sm border border-emerald-200">
          <h2 className="font-semibold text-emerald-800 mb-3">💬 WhatsApp Fast-Scroll & To-Dos</h2>
          <div className="mb-3">
            <h3 className="text-xs font-bold uppercase text-slate-400 mb-1">
              Potentially Missed (Scrolled Fast)
            </h3>
            <ul className="space-y-1 text-sm">
              {data.whatsapp_missed_and_todos.missed_messages.map((m, i) => (
                <li key={i} className="p-2 bg-emerald-50 rounded">
                  <strong>{m.sender}:</strong> {m.snippet}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="text-xs font-bold uppercase text-slate-400 mb-1">
              Extracted Knowledge / Task To-Dos
            </h3>
            <ul className="list-disc pl-5 text-sm space-y-1">
              {data.whatsapp_missed_and_todos.knowledge_and_task_todos.map((todo, i) => (
                <li key={i}>{todo}</li>
              ))}
            </ul>
          </div>
        </section>

        {/* 3. Credit Card Cleanup Reminders */}
        <section className="bg-white p-5 rounded-xl shadow-sm border border-rose-200">
          <h2 className="font-semibold text-rose-800 mb-3">💳 Remove Card / Cancel Trial Reminders</h2>
          <p className="text-xs text-slate-400 mb-2">
            Card digits were locally blacked out and never stored.
          </p>
          <ul className="space-y-2 text-sm">
            {data.card_removal_reminders.map((c, i) => (
              <li key={i} className="p-2 bg-rose-50 rounded flex justify-between">
                <span>
                  <strong>{c.domain}</strong> — {c.reason}
                </span>
                <span className="text-xs text-slate-500">{c.captured_at}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* 4. Clicked Away Too Quickly */}
        <section className="bg-white p-5 rounded-xl shadow-sm border border-indigo-200">
          <h2 className="font-semibold text-indigo-800 mb-3">⚡ Skimmed Too Fast (&lt;25s Dwell)</h2>
          <ul className="space-y-2 text-sm">
            {data.quick_skims_to_revisit.map((link, i) => (
              <li key={i} className="p-2 bg-indigo-50 rounded">
                <a
                  href={link.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-indigo-700 underline font-medium"
                >
                  {link.title}
                </a>{" "}
                <span className="text-xs text-slate-500">({link.dwell_seconds}s)</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      {/* 5. Completed Across Session Summary */}
      <section className="bg-white p-5 rounded-xl shadow-sm border border-slate-200">
        <h2 className="font-semibold text-slate-800 mb-3">
          ✅ Completed Across Session (Full Reads & Finished Work)
        </h2>
        <ul className="list-disc pl-5 text-sm space-y-1 text-slate-700">
          {data.daily_accomplishments_summary.map((done, i) => (
            <li key={i}>{done}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
