import { useCallback, useEffect, useRef, useState } from 'react';
import { getCampaign, sendCampaignBatch, sendCampaignTest, newCampaignBatch, sendCampaignEmail, AuthError } from '../../bar-app/src/api.js';
import { dateTime } from '../../bar-app/src/format.js';
import EmailSchedule, { EmailMinis } from './EmailSchedule.jsx';
import PartnerReminders from './PartnerReminders.jsx';
import { CHRISTMAS_EMAILS } from './christmasEmails.js';

const POLL_MS = 15_000;
const DEFAULT_TEST = { email: 'test.user01@mail.com', phone: '+1 437-529-3053' };

// The campaigns this tab can run. Both use the same batches (founders-batch-1, 2, ...); each campaign keeps its own progress.
const CAMPAIGNS = {
  christmas: {
    label: 'Christmas Special',
    title: 'Christmas Special campaign',
    workflow: 'Christmas 3 - Campaign',
    intro: 'Members get the $7.99 partner offer; everyone else gets Essentials for $15.99, or $23.98 with a spouse or partner. Emails go out automatically on the schedule below (Mountain time); send yourself a test any time. People who already joined are skipped. Texts are off for now.',
    testNote: 'Sends the Christmas email to one contact only.',
    texts: false, // text batches hidden for now (email only); set to true to show them again
  },
  founders: {
    hidden: true, // text-only campaign, hidden while texts are off
    label: 'Founders',
    title: 'Founders text campaign',
    workflow: 'Founders Essential Text Blast',
    intro: 'Starting a batch queues its texts in GHL (Founders Essential Text Blast). Start one batch a day; the account sends at most 500 texts a day.',
    testNote: 'Starts the same texts for one test contact only.',
  },
  partner: {
    label: 'Partner details',
    title: 'Partner details reminders',
    intro: 'Members who paid for the partner add-on but never sent their partner\'s details. Sending a reminder emails them the partner details form (GHL "Partner Details Reminder - Email"). Nothing is sent automatically.',
  },
};

const pct = (n, total) => (total ? Math.min(100, Math.round((n / total) * 100)) : 0);
const readable = (err, fallback) => (err && err.message && !/^Server error|Unexpected/.test(err.message) ? err.message : fallback);
const niceDate = (iso) => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '');

// Text campaigns: the audience is split into batches; starting a batch tags its contacts, which starts the GHL texts.
// Only one batch a day can be started across campaigns (the account sends at most 500 texts a day); the server enforces it too.
export default function Campaign({ pin, onAuthError }) {
  const [campaign, setCampaign] = useState('christmas');
  const cc = CAMPAIGNS[campaign];
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const live = useRef(true);
  const current = useRef(campaign);

  // popups
  const freshDialog = useRef(null);
  const startDialog = useRef(null);
  const emailDialog = useRef(null);
  const [testTo, setTestTo] = useState(DEFAULT_TEST);
  const [otherTo, setOtherTo] = useState(false);   // typing an address not in the list
  const [emailKind, setEmailKind] = useState('first');   // which Christmas email the test sends
  const [version, setVersion] = useState('other');       // preview only: member or everyone-else version
  const [testBusy, setTestBusy] = useState(''); // the channel being tested
  const [testError, setTestError] = useState('');
  const [testDone, setTestDone] = useState('');
  const [fresh, setFresh] = useState(null); // { checking } | { available, max, size } | { creating, available, max, size }
  const [freshError, setFreshError] = useState('');
  const [starting, setStarting] = useState(null); // the batch waiting for "Yes, start"
  const [startBusy, setStartBusy] = useState(false);
  const [startError, setStartError] = useState('');
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailError, setEmailError] = useState('');
  const [partnerReload, setPartnerReload] = useState(0); // the header's Refresh button reloads the partner list

  const load = useCallback(async () => {
    const asked = campaign;
    if (asked === 'partner') return; // the partner list loads itself (PartnerReminders)
    setLoading(true);
    try {
      const res = await getCampaign(pin, asked);
      if (!live.current || current.current !== asked) return;
      if (!res || !Array.isArray(res.batches)) throw new Error('Unexpected answer from the server');
      // a server that does not know this campaign answers for Founders: never show those numbers as another campaign's
      if ((res.campaign || 'founders') !== asked) {
        setData(null);
        setError(`The server answered for the ${res.campaign || 'founders'} campaign instead of ${CAMPAIGNS[asked].label}. Refresh in a minute; if it stays, the n8n workflows need updating.`);
        return;
      }
      setData(res);
      setError('');
    } catch (err) {
      if (err instanceof AuthError) return onAuthError();
      if (live.current && current.current === asked) setError("Couldn't reach the server right now. Try Refresh in a moment.");
    } finally {
      if (live.current && current.current === asked) setLoading(false);
    }
  }, [pin, onAuthError, campaign]);

  useEffect(() => {
    live.current = true;
    current.current = campaign;
    setData(null);
    setError('');
    setNotice('');
    setTestDone('');
    setTestError('');
    load();
    return () => { live.current = false; };
  }, [load, campaign]);

  // while a batch or the email is being started, keep the numbers fresh
  const busy = !!(data && (data.batches.some((b) => b.sending) || (data.email && (data.email.sending || (data.email.schedule || []).some((x) => x.sending)))));
  useEffect(() => {
    if (!busy) return undefined;
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [busy, load]);

  // ----- send a test (inline card, by channel)
  const runTest = async (channel) => {
    if (!testTo.email.trim() || (channel !== 'email' && !testTo.phone.trim())) { setTestError(channel === 'email' ? 'Enter a test email first.' : 'Enter a test email and phone first.'); return; }
    setTestBusy(channel);
    setTestError('');
    setTestDone('');
    try {
      const res = await sendCampaignTest(pin, { email: testTo.email, phone: channel === 'email' ? '' : testTo.phone, channel, emailKind: campaign === 'christmas' && channel === 'email' ? emailKind : 'first' }, campaign);
      const who = (res.tested || []).join(', ') || 'the test contact';
      const what = channel === 'email' ? 'The test email' : channel === 'text' ? 'The test text' : 'The test email and text';
      setTestDone(campaign === 'christmas'
        ? `${what} is on its way to ${who}.`
        : `Test started for ${who}. Text 1 goes out now; the next texts follow the workflow's schedule.`);
    } catch (err) {
      if (err instanceof AuthError) return onAuthError();
      setTestError(readable(err, 'Could not send the test. Please try again.'));
    } finally {
      setTestBusy('');
    }
  };

  // ----- new batch
  const openFresh = async () => {
    setFresh({ checking: true });
    setFreshError('');
    freshDialog.current.showModal();
    try {
      const res = await newCampaignBatch(pin, { preview: true }, campaign);
      const max = res.max || 490;
      setFresh({ available: res.available, max, size: Math.min(res.available, 480) });
    } catch (err) {
      if (err instanceof AuthError) return onAuthError();
      setFresh(null);
      setFreshError(readable(err, 'Could not check for new contacts. Please try again.'));
    }
  };
  const createFresh = async (e) => {
    e.preventDefault();
    const size = Math.max(1, Math.min(fresh.size, fresh.available, fresh.max));
    setFresh({ ...fresh, creating: true });
    setFreshError('');
    try {
      const res = await newCampaignBatch(pin, { size }, campaign);
      freshDialog.current.close();
      setNotice(res.created ? `Batch ${res.batch} created with ${res.count} people. Tagging takes a minute or two; press Refresh to see the final count.` : 'No contacts were available for a new batch.');
      await load();
    } catch (err) {
      if (err instanceof AuthError) return onAuthError();
      setFresh({ available: fresh.available, max: fresh.max, size: fresh.size });
      setFreshError(readable(err, 'Could not create the batch. Please try again.'));
    }
  };

  // ----- start a batch
  const askStart = (b) => {
    setStarting(b);
    setStartError('');
    startDialog.current.showModal();
  };
  const start = async () => {
    setStartBusy(true);
    setStartError('');
    try {
      await sendCampaignBatch(pin, starting.batch, campaign);
      startDialog.current.close();
      setNotice(`Batch ${starting.batch} is starting. The texts go out from GHL; the numbers below update as they are sent.`);
      await load();
    } catch (err) {
      if (err instanceof AuthError) return onAuthError();
      setStartError(readable(err, "Couldn't start the batch. Check the numbers before trying again."));
      load();
    } finally {
      setStartBusy(false);
    }
  };

  // ----- email everyone (Christmas)
  const askEmail = () => {
    setEmailError('');
    emailDialog.current.showModal();
  };
  const startEmail = async () => {
    setEmailBusy(true);
    setEmailError('');
    try {
      const res = await sendCampaignEmail(pin, campaign);
      emailDialog.current.close();
      setNotice(res.count ? `The email is going to ${res.count.toLocaleString('en-US')} people. Tagging takes several minutes; the numbers update as GHL sends.` : 'Nobody was left to email.');
      await load();
    } catch (err) {
      if (err instanceof AuthError) return onAuthError();
      setEmailError(readable(err, "Couldn't start the email. Press Refresh before trying again."));
      load();
    } finally {
      setEmailBusy(false);
    }
  };

  const batches = data ? data.batches : [];
  const labels = (data && data.textLabels) || ['Text 1', 'Text 2', 'Text 3'];
  const people = batches.reduce((a, b) => a + b.total, 0);
  const startedCount = batches.filter((b) => b.started).length;
  const today = data ? data.today : '';
  // one batch a day across campaigns (older servers only report this campaign)
  const startedToday = data && (data.startedToday !== undefined
    ? data.startedToday
    : (() => { const b = batches.find((x) => x.started && x.startedDate === today); return b ? { campaign, batch: b.batch } : null; })());
  const notYet = !!(data && data.startDate && today && today < data.startDate);
  const over = !!(data && data.endDate && today && today > data.endDate);
  const email = data && data.email;
  // Quick picks: the scheduled test addresses (workflow 12 TEST_SENDS) and the default test contact
  const testPicks = [...new Set([...((email && email.schedule && email.schedule[0] && email.schedule[0].tests) || []).map((t) => String(t.email).toLowerCase()), DEFAULT_TEST.email])];
  const schedule = email && Array.isArray(email.schedule) && email.schedule.length ? email.schedule : null;

  const textsOn = cc.texts !== false;
  const testButtons = campaign !== 'christmas' ? [['text', 'Send test text']]
    : textsOn ? [['email', 'Test email'], ['text', 'Test text'], ['both', 'Test both']]
    : [['email', `Send test: ${CHRISTMAS_EMAILS[emailKind].label}`]];
  const pickEmails = campaign === 'christmas' && !textsOn;
  const preview = CHRISTMAS_EMAILS[emailKind][version];
  const firstName = '[First name]';

  return (
    <section className="panel campaign">
      <div className="row campaign-head">
        <div>
          <h2>{cc.title}</h2>
          <p className="muted">{cc.intro}</p>
        </div>
        <div className="row campaign-actions">
          <div className="campaign-switch" role="tablist" aria-label="Campaign">
            {Object.entries(CAMPAIGNS).filter(([key, c]) => !c.hidden || key === campaign).map(([key, c]) => (
              <button key={key} role="tab" aria-selected={campaign === key} className={campaign === key ? '' : 'secondary'} onClick={() => setCampaign(key)}>{c.label}</button>
            ))}
          </div>
          <button className="secondary" onClick={campaign === 'partner' ? () => setPartnerReload((n) => n + 1) : load} disabled={campaign !== 'partner' && loading}>{campaign !== 'partner' && loading ? <>Loading…<span className="spinner" /></> : 'Refresh'}</button>
        </div>
      </div>

      {campaign === 'partner' && <PartnerReminders key="partner" pin={pin} onAuthError={onAuthError} reload={partnerReload} />}

      {campaign !== 'partner' && error && <p className="error">{error}</p>}
      {campaign !== 'partner' && notice && <div className="notice">{notice}</div>}
      {campaign !== 'partner' && !data && !error && <p className="muted">Loading…<span className="spinner" /></p>}

      {campaign !== 'partner' && data && (
        <>
          {notYet && <p className="warn-text">Real sends open on {niceDate(data.startDate)}. Tests work any time.</p>}
          {over && <p className="warn-text">This campaign ended on {niceDate(data.endDate)}.</p>}

          <div className="summary">
            {textsOn ? <>
              <div className="mini"><strong>{people.toLocaleString('en-US')}</strong><span className="label">People in the text batches</span></div>
              <div className="mini"><strong>{startedCount} of {batches.length}</strong><span className="label">Batches started</span></div>
            </> : schedule ? <EmailMinis schedule={schedule} /> : email && <>
              <div className="mini"><strong>{email.started ? email.queued.toLocaleString('en-US') : '–'}</strong><span className="label">People emailed</span></div>
              <div className="mini"><strong>{(email.sent[0] || 0).toLocaleString('en-US')}</strong><span className="label">First email sent</span></div>
            </>}
            {data.enrolled != null
              ? <div className="mini"><strong>{data.enrolled.toLocaleString('en-US')}</strong><span className="label">Joined so far</span></div>
              : <div className="mini"><strong>{batches.reduce((a, b) => a + (b.texts[0] || 0), 0).toLocaleString('en-US')}</strong><span className="label">Texted so far</span></div>}
          </div>

          <div className={`step-grid${email ? '' : ' one'}`}>
            {/* Step 1: test */}
            <div className={`step-card${pickEmails ? ' ctest-card' : ''}`}>
              <div className="step-title"><span className="step-num">1</span><h3>Send a test</h3></div>
              {pickEmails ? <div className="ctest">
                <p className="label">Sends one Christmas email to one address.</p>
                <div className="ctest-row">
                  <span className="ctest-label">To</span>
                  <select value={testPicks.includes(testTo.email.trim().toLowerCase()) && !otherTo ? testTo.email.trim().toLowerCase() : '__other'} disabled={!!testBusy}
                    onChange={(e) => { const v = e.target.value; setTestError(''); setTestDone('');
                      if (v === '__other') { setOtherTo(true); setTestTo({ ...testTo, email: '' }); } else { setOtherTo(false); setTestTo({ ...testTo, email: v }); } }}>
                    {testPicks.map((e) => <option key={e} value={e}>{e}</option>)}
                    <option value="__other">Other address…</option>
                  </select>
                </div>
                {(otherTo || !testPicks.includes(testTo.email.trim().toLowerCase())) && <div className="ctest-row">
                  <span className="ctest-label" />
                  <input type="email" placeholder="name@example.com" value={testTo.email} disabled={!!testBusy} onChange={(e) => setTestTo({ ...testTo, email: e.target.value })} />
                </div>}
                <div className="ctest-row">
                  <span className="ctest-label">Email</span>
                  <div className="seg compact" role="group" aria-label="Email to test">
                    {Object.entries(CHRISTMAS_EMAILS).map(([k, e]) => (
                      <button key={k} type="button" title={e.sends} className={emailKind === k ? 'on' : ''} disabled={!!testBusy}
                        onClick={() => { setEmailKind(k); setTestDone(''); setTestError(''); }}>{e.label} <small>({e.sends.toLowerCase()})</small></button>
                    ))}
                  </div>
                </div>
                <div className="email-preview">
                  <div className="email-preview-head"><span className="ctest-label">Subject</span><span className="email-preview-subj">{preview.subject}</span></div>
                  <div className="email-preview-top">
                    <div className="seg small" role="group" aria-label="Preview version">
                      <button type="button" className={version === 'other' ? 'on' : ''} onClick={() => setVersion('other')}>Not a member</button>
                      <button type="button" className={version === 'member' ? 'on' : ''} onClick={() => setVersion('member')}>Member</button>
                    </div>
                    <span className="small-note">Members (mug-club-member) get the Member version.</span>
                  </div>
                  <div className="email-preview-body">{preview.body.replace(/\{\{first_name\}\}/g, firstName)}</div>
                </div>
              </div> : <>
              <p className="label">{cc.testNote} Use {textsOn ? 'an email and number' : 'an email address'} whose owner agreed to get them.</p>
              <div className="test-fields">
                <label>Test email
                  <input type="email" value={testTo.email} disabled={!!testBusy} onChange={(e) => setTestTo({ ...testTo, email: e.target.value })} />
                </label>
                {textsOn && <label>Test phone
                  <input type="tel" value={testTo.phone} disabled={!!testBusy} placeholder="+1 555 123 4567" onChange={(e) => setTestTo({ ...testTo, phone: e.target.value })} />
                </label>}
              </div>
              </>}
              <div className="test-buttons">
                {testButtons.map(([ch, label], i) => (
                  <button key={ch} className={i === testButtons.length - 1 ? '' : 'secondary'} disabled={!!testBusy} onClick={() => runTest(ch)}>
                    {testBusy === ch ? <>Sending…<span className="spinner" /></> : label}
                  </button>
                ))}
              </div>
              {testError && <p className="error">{testError}</p>}
              {testDone && <p className="ok-text">{testDone}</p>}
            </div>

            {/* Step 2: the scheduled email sends (newer server), or "email everyone" once (older server) */}
            {schedule && <EmailSchedule schedule={schedule} />}
            {email && !schedule && (
              <div className={`step-card${email.started ? ' started' : ''}`}>
                <div className="step-title">
                  <span className="step-num">2</span><h3>Email everyone</h3>
                  <span className={`pill ${email.started ? (email.sending ? 'mug-requested' : 'mug-delivered') : 'mug-ordered'}`}>
                    {email.started ? (email.sending ? 'Starting…' : 'Started') : 'Not started'}
                  </span>
                </div>
                <p className="label">
                  {email.started ? `${email.queued.toLocaleString('en-US')} people · started ${dateTime(email.startedAt)}` : 'Everyone with an email address who has not joined yet. Sent once, with a last-chance email on Dec 23.'}
                </p>
                {['First email', 'Last chance · Dec 23'].map((label, i) => (
                  <div key={label} className="bar-row wide-label">
                    <span className="label">{label}</span>
                    <div className="bar" aria-label={`${label} sent to ${email.sent[i] || 0} of ${email.queued}`}><div style={{ width: `${pct(email.sent[i] || 0, email.queued)}%` }} /></div>
                    <span className="label nowrap">{email.sent[i] || 0}</span>
                  </div>
                ))}
                {!email.started && <button onClick={askEmail} disabled={notYet || over}>{notYet ? `Opens ${niceDate(data.startDate)}` : over ? 'Campaign ended' : 'Send the email'}</button>}
              </div>
            )}
          </div>

          {/* Step 3: text batches (hidden while texts are off) */}
          {textsOn && <>
          <div className="row step-head">
            <div className="step-title"><span className="step-num">{email ? 3 : 2}</span><h3>Text batches · one a day</h3></div>
            <button className="secondary" onClick={openFresh}>New batch</button>
          </div>
          {startedToday && (
            <p className="muted">
              Batch {startedToday.batch}{startedToday.campaign !== campaign ? ` of the ${CAMPAIGNS[startedToday.campaign] ? CAMPAIGNS[startedToday.campaign].label : startedToday.campaign} campaign` : ''} was started today, so the next batch can start tomorrow.
            </p>
          )}

          <div className="batch-grid">
            {batches.map((b) => {
              const already = !b.started && b.texts[0] > 0;
              const locked = !b.started && (!!startedToday || notYet || over);
              return (
                <div key={b.batch} className={`batch-card${b.started ? ' started' : ''}`}>
                  <div className="row">
                    <h3>Batch {b.batch}</h3>
                    <span className={`pill ${b.started ? (b.sending ? 'mug-requested' : 'mug-delivered') : 'mug-ordered'}`}>
                      {b.started ? (b.sending ? 'Starting…' : 'Started') : 'Not started'}
                    </span>
                  </div>
                  <p className="label">{b.total.toLocaleString('en-US')} people{b.started && b.startedAt ? ` · started ${dateTime(b.startedAt)}` : ''}</p>

                  {labels.map((label, i) => (
                    <div key={label} className="bar-row">
                      <span className="label">{label}</span>
                      <div className="bar" aria-label={`${label} sent to ${b.texts[i] || 0} of ${b.total}`}><div style={{ width: `${pct(b.texts[i] || 0, b.total)}%` }} /></div>
                      <span className="label nowrap">{b.texts[i] || 0}</span>
                    </div>
                  ))}

                  {already && <p className="warn-text">{b.texts[0]} of these people already received {labels[0]} in an earlier send.</p>}

                  {!b.started && (
                    <button className={locked ? 'secondary' : ''} onClick={() => askStart(b)} disabled={locked || b.total === 0}>
                      {notYet ? `Opens ${niceDate(data.startDate)}` : over ? 'Campaign ended' : startedToday ? 'Available tomorrow' : `Start batch ${b.batch}`}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          </>}
          <p className="label">Updated {dateTime(data.updatedAt)}.{textsOn ? ' The bars count people the GHL workflows have already messaged.' : ''}</p>
        </>
      )}

      {/* New batch */}
      <dialog ref={freshDialog} className="member-dialog" onClose={() => { setFresh(null); setFreshError(''); }}>
        <form className="member-edit" onSubmit={createFresh}>
          <h2>New batch</h2>
          <p className="label">Makes a batch from people who are not in a batch yet, for example new signups. Batches are shared by all campaigns.</p>
          {fresh && fresh.checking && <p className="muted">Checking for new contacts…<span className="spinner" /></p>}
          {fresh && fresh.available === 0 && <p>Everyone who can be texted is already in a batch.</p>}
          {fresh && fresh.available > 0 && (
            <>
              <p><b>{fresh.available.toLocaleString('en-US')}</b> people are not in a batch yet.</p>
              <label>People in the new batch (up to {Math.min(fresh.available, fresh.max)})
                <input type="number" min="1" max={Math.min(fresh.available, fresh.max)} value={fresh.size} disabled={!!fresh.creating} onChange={(e) => setFresh({ ...fresh, size: Number(e.target.value) })} />
              </label>
            </>
          )}
          {freshError && <p className="error">{freshError}</p>}
          <div className="row">
            <button type="button" className="secondary" disabled={!!(fresh && fresh.creating)} onClick={() => freshDialog.current.close()}>{fresh && fresh.available > 0 ? 'Cancel' : 'Close'}</button>
            {fresh && fresh.available > 0 && (
              <button type="submit" disabled={!!fresh.creating || !(fresh.size >= 1)}>{fresh.creating ? <>Creating…<span className="spinner" /></> : 'Create batch'}</button>
            )}
          </div>
        </form>
      </dialog>

      {/* Start a batch */}
      <dialog ref={startDialog} className="member-dialog" onClose={() => setStarting(null)}>
        <div className="member-edit">
          <h2>Start batch {starting ? starting.batch : ''}?</h2>
          <p>This texts <b>{starting ? starting.total.toLocaleString('en-US') : 0} people</b> now ({cc.workflow}). It cannot be undone.</p>
          {starting && starting.texts[0] > 0 && <p className="warn-text">{starting.texts[0]} of these people already received {labels[0]} in an earlier send. Starting this batch texts them again.</p>}
          {startError && <p className="error">{startError}</p>}
          <div className="row">
            <button type="button" className="secondary" disabled={startBusy} onClick={() => startDialog.current.close()}>Cancel</button>
            <button type="button" disabled={startBusy} onClick={start}>{startBusy ? <>Starting…<span className="spinner" /></> : 'Yes, start'}</button>
          </div>
        </div>
      </dialog>

      {/* Email everyone */}
      <dialog ref={emailDialog} className="member-dialog">
        <div className="member-edit">
          <h2>Send the email to everyone?</h2>
          <p>This emails <b>every contact with an email address</b> who has not joined yet, now. A last-chance email follows on Dec 23. It cannot be undone and can only be sent once.</p>
          {emailError && <p className="error">{emailError}</p>}
          <div className="row">
            <button type="button" className="secondary" disabled={emailBusy} onClick={() => emailDialog.current.close()}>Cancel</button>
            <button type="button" disabled={emailBusy} onClick={startEmail}>{emailBusy ? <>Starting…<span className="spinner" /></> : 'Yes, send'}</button>
          </div>
        </div>
      </dialog>
    </section>
  );
}
