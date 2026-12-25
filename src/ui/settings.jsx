import { useState } from 'react';
import { formatDate, getLibrary, countSessions, loadUndoPoint } from '../data.js';
import { getRule, normalizeRule } from '../progress.js';
import { useApp, Page, Sheet, Icon, Segmented, Switch, formatClock, count } from './core.jsx';
import { RuleFields } from './lifts.jsx';

export const THEMES = [{ value: 'system', label: 'Automatic' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }];

function Toggle({ title, note, checked, onChange }) {
  return (
    <li className="row"><span className="grow"><span className="strong" style={{ display: 'block' }}>{title}</span>{note && <span className="small muted" style={{ display: 'block' }}>{note}</span>}</span>
      <Switch label={title} checked={checked} onChange={onChange} /></li>
  );
}

function Action({ icon, title, note, onClick, danger }) {
  return (
    <li><button className="row" onClick={onClick} style={danger ? { color: 'var(--danger)' } : null}><Icon name={icon} size={20} />
      <span className="grow"><span className="strong" style={{ display: 'block' }}>{title}</span>{note && <span className="small muted" style={{ display: 'block' }}>{note}</span>}</span></button></li>
  );
}

// Ask the server for a newer build now, instead of waiting for the app to notice one on its own.
async function fetchUpdate(toast) {
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) throw new Error('no worker');
    await reg.update();
    const next = reg.installing || reg.waiting;
    if (next) {
      toast('Getting the new version');
      await new Promise(done => {
        next.addEventListener('statechange', () => { if (next.state === 'activated' || next.state === 'redundant') done(); });
        setTimeout(done, 15000);
      });
      if (next.state === 'activated') location.reload();
      else toast('The new version is not ready yet. Try again in a minute.');
      return;
    }
    const builds = (await caches.keys()).filter(k => /^gym-[0-9a-f]{10}$/.test(k));
    if (builds.length && builds[builds.length - 1] !== `gym-${__BUILD__}`) location.reload();
    else toast('This is the latest version');
  } catch (e) {
    toast('Could not check. Are you online?');
  }
}

export function SettingsPage() {
  const { data, close, settings, saveSettings, theme, setTheme, exportBackup, importBackup, resetAll, undoBigChange, toast } = useApp();
  const checkForUpdate = () => fetchUpdate(toast);
  const rule = getRule(data);
  const supported = 'Notification' in window;
  const [alerts, setAlerts] = useState(() => supported && Notification.permission === 'granted' && localStorage.getItem('gym_notif') === 'true');
  const undo = loadUndoPoint();

  const toggleAlerts = async on => {
    if (on && Notification.permission !== 'granted') {
      const answer = Notification.permission === 'denied' ? 'denied' : await Notification.requestPermission();
      if (answer !== 'granted') { toast('Alerts are blocked. Allow them for Gym in your phone settings.'); return; }
    }
    localStorage.setItem('gym_notif', String(on));
    setAlerts(on);
  };

  return (
    <Page title="Settings" onBack={() => close()}>
      <section>
        <header style={{ margin: '4px 4px 10px' }}><h2 style={{ fontSize: 18 }}>Progression</h2>
          <p className="small muted" style={{ marginTop: 4 }}>Sets your goals and what counts as progress. Any lift can have its own rule under Edit lift.</p></header>
        <div className="card">
          <RuleFields rule={rule} onChange={r => saveSettings({ rule: normalizeRule(r) })} />
          <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
            <span style={{ flex: 1 }}><span className="strong" style={{ display: 'block' }}>Repeat hard sets before going up</span>
              <span className="small muted">Holds the weight until every set at {rule.target} is marked Clean.</span></span>
            <Switch label="Repeat hard sets before going up" checked={rule.cleanOnly} onChange={cleanOnly => saveSettings({ rule: { ...rule, cleanOnly } })} />
          </div>
        </div>
      </section>

      <section className="section">
        <header><h2>During a workout</h2></header>
        <ul className="list">
          <Toggle title="Start rest after each set" checked={settings.rest.auto} onChange={auto => saveSettings({ rest: { ...settings.rest, auto } })} />
          <li style={{ padding: '12px 16px 16px' }}>
            <div className="strong" style={{ marginBottom: 8 }}>Rest length</div>
            <Segmented label="Rest length" value={settings.rest.seconds} onChange={seconds => saveSettings({ rest: { ...settings.rest, seconds } })} options={[60, 90, 120, 150, 180].map(s => ({ value: s, label: formatClock(s) }))} />
          </li>
          <Toggle title="Keep the screen on" note="The rest timer can't ring once your phone locks." checked={settings.awake} onChange={awake => saveSettings({ awake })} />
          {supported && <Toggle title="Alert when rest ends" note="For when you switch to another app. iPhones may still hold it back." checked={alerts} onChange={toggleAlerts} />}
        </ul>
      </section>

      <section className="section">
        <header><h2>Appearance</h2></header>
        <div className="card"><Segmented label="Theme" value={theme} onChange={setTheme} options={THEMES} /></div>
      </section>

      <section className="section">
        <header><h2>Your data</h2></header>
        <p className="small muted" style={{ margin: '0 4px 10px' }}>{count(getLibrary(data).length, 'lift')} and {count(countSessions(data), 'session')}, stored only on this phone. Save a backup before you remove or reinstall the app.</p>
        <ul className="list">
          <Action icon="upload" title="Save a backup" note={data._lastExport ? `Last saved ${formatDate(data._lastExport)}` : 'Never saved'} onClick={exportBackup} />
          <Action icon="download" title="Restore from a backup" onClick={importBackup} />
          {undo && <Action icon="undo-2" title={`Undo the last ${undo.reason}`} note={`Goes back to ${new Date(undo.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`} onClick={undoBigChange} />}
          <Action icon="trash-2" danger title="Erase everything" onClick={resetAll} />
        </ul>
      </section>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '24px 4px 0' }}>
        <span className="tiny muted grow">Version {__BUILD__}</span>
        <button className="btn compact" onClick={checkForUpdate}>Check for updates</button>
      </div>
    </Page>
  );
}

export function CoachSheet({ text }) {
  const { close, toast } = useApp();
  return (
    <Sheet title="Coach prompt" tall footer={<button className="btn primary" onClick={() => {
      navigator.clipboard.writeText(text).then(() => close(1, () => toast('Copied')), () => toast('Could not copy. Select the text and copy it by hand.'));
    }}><Icon name="copy" size={18} /> Copy</button>}>
      <pre className="coach" style={{ userSelect: 'text', WebkitUserSelect: 'text' }}>{text}</pre>
    </Sheet>
  );
}
