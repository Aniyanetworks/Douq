import { useCallback, useEffect, useRef, useState } from 'react';
import { getPartnerReminders, sendPartnerReminders, sendPartnerReminderTest, AuthError } from '../../bar-app/src/api.js';
import { dateTime } from '../../bar-app/src/format.js';

const DEFAULT_TEST = { email: 'test.user01@mail.com', phone: '+1 437-529-3053' };
const readable = (err, fallback) => (err && err.message && !/^Server error|Unexpected/.test(err.message) ? err.message : fallback);

// What each member's row says, and whether they can be reminded
const STATUS = {
  due: { pill: 'mug-ordered', text: 'Can be reminded' },
  limit: { pill: 'mug-requested', text: 'All reminders sent' },
  'no-reply': { pill: 'mug-requested', text: 'No reply after the last reminder' },
  registered: { pill: 'mug-delivered', text: 'Partner registered' },
  'no-email': { pill: 'mug-cancelled', text: 'No email address' },
};

// Partner details reminders (workflow 16): members who paid for the partner add-on but never registered their partner.
// Sending tags the member partner-details-reminder, which starts the GHL email "Partner Details Reminder - Email".
export default function PartnerReminders({ pin, onAuthError, reload }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const live = useRef(true);

  const sendDialog = useRef(null);
  const [sending, setSending] = useState(null); // the members waiting for "Yes, send"
  const [sendBusy, setSendBusy] = useState(false);
  const [sendError, setSendError] = useState('');
  const [testTo, setTestTo] = useState(DEFAULT_TEST);
  const [testBusy, setTestBusy] = useState(false);
  const [testError, setTestError] = useState('');
  const [testDone, setTestDone] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getPartnerReminders(pin);
      if (!live.current) return;
      setData(res);
      setError('');
    } catch (err) {
      if (err instanceof AuthError) return onAuthError();
      if (live.current) setError("Couldn't reach the server right now. Try Refresh in a moment.");
    } finally {
      if (live.current) setLoading(false);
    }
  }, [pin, onAuthError]);

  useEffect(() => {
    live.current = true;
    load();
    return () => { live.current = false; };
  }, [load, reload]);

  const members = data ? data.members : [];
  const max = (data && data.max) || 4;
  const due = members.filter((m) => m.status === 'due');

  const runTest = async () => {
    if (!testTo.email.trim()) { setTestError('Enter a test email first.'); return; }
    setTestBusy(true);
    setTestError('');
    setTestDone('');
    try {
      const res = await sendPartnerReminderTest(pin, testTo);
      setTestDone(`The test reminder email is on its way to ${(res.tested || []).join(', ') || testTo.email}.`);
    } catch (err) {
      if (err instanceof AuthError) return onAuthError();
      setTestError(readable(err, 'Could not send the test. Please try again.'));
    } finally {
      setTestBusy(false);
    }
  };

  const askSend = (list) => {
    setSending(list);
    setSendError('');
    sendDialog.current.showModal();
  };
  const send = async () => {
    setSendBusy(true);
    setSendError('');
    try {
      const res = await sendPartnerReminders(pin, sending.map((m) => m.contactId));
      sendDialog.current.close();
      setNotice(res.count
        ? `Reminder sent to ${res.count === 1 ? res.sent[0] || '1 member' : `${res.count} members`}. GHL sends the email within a minute.${res.skipped ? ` ${res.skipped} could not be reminded and were skipped.` : ''}`
        : 'Nobody was reminded: their status changed. Check the list below.');
      await load();
    } catch (err) {
      if (err instanceof AuthError) return onAuthError();
      setSendError(readable(err, "Couldn't send the reminder. Press Refresh before trying again."));
      load();
    } finally {
      setSendBusy(false);
    }
  };

  return (
    <>
      {loading && data && <p className="muted">Refreshing…<span className="spinner" /></p>}
      {error && <p className="error">{error}</p>}
      {notice && <div className="notice">{notice}</div>}
      {!data && !error && <p className="muted">Loading…<span className="spinner" /></p>}

      {data && (
        <>
          <div className="summary">
            <div className="mini"><strong>{members.length}</strong><span className="label">Members waiting on partner details</span></div>
            <div className="mini"><strong>{due.length}</strong><span className="label">Can be reminded now</span></div>
            <div className="mini"><strong>{members.filter((m) => m.status === 'registered').length}</strong><span className="label">Partner registered</span></div>
          </div>

          <div className="step-grid">
            <div className="step-card">
              <div className="step-title"><span className="step-num">1</span><h3>Send a test</h3></div>
              <p className="label">Sends the reminder email to one contact only. Use an email whose owner agreed to get it.</p>
              <div className="test-fields">
                <label>Test email
                  <input type="email" value={testTo.email} disabled={testBusy} onChange={(e) => setTestTo({ ...testTo, email: e.target.value })} />
                </label>
                <label>Test phone (optional)
                  <input type="tel" value={testTo.phone} disabled={testBusy} placeholder="+1 555 123 4567" onChange={(e) => setTestTo({ ...testTo, phone: e.target.value })} />
                </label>
              </div>
              <div className="test-buttons">
                <button disabled={testBusy} onClick={runTest}>{testBusy ? <>Sending…<span className="spinner" /></> : 'Send test email'}</button>
              </div>
              {testError && <p className="error">{testError}</p>}
              {testDone && <p className="ok-text">{testDone}</p>}
            </div>

            <div className="step-card">
              <div className="step-title"><span className="step-num">2</span><h3>Remind members</h3></div>
              <p className="label">Emails each member a link to the partner details form. Up to {max} reminders each; members whose partner has registered are skipped.</p>
              <button onClick={() => askSend(due)} disabled={!due.length}>{due.length ? `Send to all ${due.length} who can be reminded` : 'Nobody to remind'}</button>
            </div>
          </div>

          <div className="table-scroll">
            <table className="log-table partner-table">
              <thead>
                <tr><th>Member</th><th>Reminders sent</th><th>Status</th><th /></tr>
              </thead>
              <tbody>
                {members.map((m) => {
                  const st = STATUS[m.status] || STATUS.due;
                  return (
                    <tr key={m.contactId}>
                      <td>{m.name}{m.partner ? <span className="label"> · partner {m.partner}</span> : null}</td>
                      <td className="nowrap">{m.sent} of {max}</td>
                      <td><span className={`pill ${st.pill}`}>{st.text}</span></td>
                      <td className="nowrap">
                        {m.status === 'due' && <button className="secondary" onClick={() => askSend([m])}>Send reminder</button>}
                      </td>
                    </tr>
                  );
                })}
                {!members.length && <tr><td colSpan="4" className="muted">Nobody is waiting on partner details. Members get the tag partner-details-needed in GHL.</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="label">Updated {dateTime(data.updatedAt)}. The list is everyone tagged partner-details-needed in GHL.</p>
        </>
      )}

      <dialog ref={sendDialog} className="member-dialog" onClose={() => setSending(null)}>
        <div className="member-edit">
          <h2>{sending && sending.length === 1 ? `Remind ${sending[0].name}?` : `Remind ${sending ? sending.length : 0} members?`}</h2>
          <p>
            This emails {sending && sending.length === 1 ? <b>{sending[0].name}</b> : <b>{sending ? sending.length : 0} members</b>} now, asking for their partner&apos;s details.
            {sending && sending.length === 1 ? ` It will be reminder ${sending[0].sent + 1} of ${max}.` : ''} It cannot be undone.
          </p>
          {sending && sending.length > 1 && <p className="label">{sending.map((m) => m.name).join(', ')}</p>}
          {sendError && <p className="error">{sendError}</p>}
          <div className="row">
            <button type="button" className="secondary" disabled={sendBusy} onClick={() => sendDialog.current.close()}>Cancel</button>
            <button type="button" disabled={sendBusy} onClick={send}>{sendBusy ? <>Sending…<span className="spinner" /></> : 'Yes, send'}</button>
          </div>
        </div>
      </dialog>
    </>
  );
}
