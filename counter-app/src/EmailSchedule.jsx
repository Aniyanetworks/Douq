import { useEffect, useState } from 'react';

// Scheduled Christmas email sends (workflow 12 status, started by workflow 17 at Mountain time).
// Shows the sends as a pipeline with a live countdown to the next one. Nothing here sends anything.
const TZ = 'America/Denver';
const when = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' MT';
const two = (n) => String(n).padStart(2, '0');

export function countdown(ms) {
  if (ms <= 0) return 'now';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h ${two(m)}m` : `${h}h ${two(m)}m ${two(s % 60)}s`;
}

export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

// state of one send: done | sending | due (time passed, not started yet) | next | later
export function sendState(s, now, nextSend) {
  if (s.started) return s.sending ? 'sending' : 'done';
  if (Date.parse(s.at) <= now) return 'due';
  return nextSend && nextSend.send === s.send ? 'next' : 'later';
}

// Summary tiles: countdown to the next send, and how many sends are done.
export function EmailMinis({ schedule }) {
  const now = useNow();
  const next = schedule.find((s) => !s.started && Date.parse(s.at) > now) || null;
  const done = schedule.filter((s) => s.started && !s.sending).length;
  return <>
    <div className="mini"><strong>{next ? countdown(Date.parse(next.at) - now) : '–'}</strong><span className="label">{next ? `Until email ${next.send} · ${when(next.at)}` : 'No more emails scheduled'}</span></div>
    <div className="mini"><strong>{done} of {schedule.length}</strong><span className="label">Emails sent</span></div>
  </>;
}

const timeOnly = (iso) => new Date(iso).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }) + ' MT';

// Test copy 1 hour before a send, to the test addresses only.
function TestLine({ s, now }) {
  const tests = s.tests || [];
  if (!s.testAt || !tests.length) return null;
  const sent = tests.filter((t) => t.sentAt).length;
  const to = tests.map((t) => t.email).join(', ');
  let text, cls;
  if (sent === tests.length) { text = <>✓ Test sent at {timeOnly(tests[0].sentAt)}</>; cls = 'done'; }
  else if (Date.parse(s.testAt) > now) { text = <>Test at {timeOnly(s.testAt)} · in <b>{countdown(Date.parse(s.testAt) - now)}</b></>; cls = 'later'; }
  else if (!s.started) { text = sent ? <>Test sent to {sent} of {tests.length}…</> : <>Test sending…</>; cls = 'sending'; }
  else { text = <>Test not sent ({sent} of {tests.length})</>; cls = 'missed'; }
  return <div className={`send-test ${cls}`}><span>{text}</span><span className="send-test-to">{to}</span></div>;
}

export default function EmailSchedule({ schedule }) {
  const now = useNow();
  const next = schedule.find((s) => !s.started && Date.parse(s.at) > now) || null;
  const label = { done: 'Sent', sending: 'Sending…', due: 'Starting…', next: 'Next', later: 'Scheduled' };
  const pill = { done: 'mug-delivered', sending: 'mug-requested', due: 'mug-requested', next: 'mug-received', later: 'mug-ordered' };

  return (
    <div className="step-card send-schedule">
      <div className="step-title">
        <span className="step-num">2</span><h3>Email schedule · Mountain time</h3>
        {!next && <span className="pill mug-delivered">All sends done</span>}
      </div>
      <p className="label">Goes out automatically to everyone with an email address who has not joined yet. A test copy goes to the test addresses 1 hour before each send. Nobody needs to press anything.</p>
      <ol className="send-pipeline">
        {schedule.map((s) => {
          const st = sendState(s, now, next);
          return (
            <li key={s.send} className={`send-row ${st}`}>
              <div className="send-rail" aria-hidden="true"><span className="send-dot">{st === 'done' ? '✓' : s.send}</span></div>
              <div className="send-body">
                <div className="send-top">
                  <strong>Email {s.send} · {s.email}</strong>
                  <span className={`pill ${pill[st]}`}>{label[st]}</span>
                </div>
                <div className="send-when">{when(s.at)}</div>
                {st === 'next' && <div className="send-countdown">Starts in <b>{countdown(Date.parse(s.at) - now)}</b></div>}
                <TestLine s={s} now={now} />
                {s.started && <div className="send-when">{(s.queued || 0).toLocaleString('en-US')} people{s.sending ? ` · ${(s.reached || 0).toLocaleString('en-US')} tagged so far` : ''}</div>}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
