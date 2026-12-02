"use client";
import { Pause, Play, Timer } from "lucide-react";
import { useEffect, useState } from "react";
import { money } from "@/lib/format.ts";
import { maxExtraHours, overtime } from "@/lib/pricing.ts";
import { DEMO, useApp } from "@/lib/store.tsx";
import type { Booking, Estimate } from "@/lib/types.ts";
import { Slide } from "./ui.tsx";

/** The extra-time rule in plain words, shown before booking and before work starts. */
export function OvertimeNote({ estimate }: { estimate: Estimate }) {
  if (!estimate.hourlyRate) return null;
  return <p className="muted">This job is estimated at {estimate.hours} {estimate.hours === 1 ? "hour" : "hours"} of work. If it takes longer, each extra hour started costs {money(estimate.hourlyRate)}. The first 15 extra minutes are free, and no more than {maxExtraHours(estimate.hours)} extra hours can be charged.</p>;
}

const clock = (s: number) => [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, "0")).join(":");

export default function WorkTimer({ b }: { b: Booking }) {
  const { state, act } = useApp();
  const isWorker = state!.me!.role === "worker";
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const worked = b.workedSeconds + (b.timerFrom ? Math.max(0, Math.floor((now - Date.parse(b.timerFrom)) / 1000)) : 0);
  const extra = overtime(worked, b.estimate);
  const go = (action: string, ok?: string) => act(action, { booking_id: b.id }, ok);

  if (!b.workStartedAt) return (
    <section className="card">
      <h3>{isWorker ? "Ready to start?" : "Waiting for work to start"}</h3>
      <OvertimeNote estimate={b.estimate} />
      {isWorker && <Slide label="Slide to start work" onDone={() => go("start_work", "Timer started")} />}
    </section>
  );
  return (
    <>
      <section className={`card paybox${extra.amount ? " due" : ""}`}>
        <div className="who"><Timer /><span><b>{b.timerFrom ? "Work in progress" : "Work paused"}</b><small>Estimated {b.estimate.hours} {b.estimate.hours === 1 ? "hour" : "hours"}</small></span></div>
        <strong className="timer" role="timer">{clock(worked)}</strong>
        <p>{extra.amount ? `Extra time so far: ${money(extra.amount)} (${extra.hours} ${extra.hours === 1 ? "hour" : "hours"})` : "No extra charge so far."}</p>
        {isWorker && <>
          <button className="btn soft wide" onClick={() => go(b.timerFrom ? "pause_work" : "start_work")}>{b.timerFrom ? <><Pause />Pause for a break</> : <><Play />Resume work</>}</button>
          <small>Pause whenever you are not working, including overnight.</small>
          {DEMO && <button className="btn ghost wide" onClick={() => go("demo_add_time")}>Add 1 hour (test)</button>}
        </>}
        {!isWorker && <OvertimeNote estimate={b.estimate} />}
      </section>
      {isWorker && <Slide label="Slide to mark completed" onDone={() => go("mark_completed", "Job marked as completed")} />}
    </>
  );
}
