// Sound, alerts and the screen lock around the rest timer.
import { useEffect } from 'react';

const REST_KEY = 'gym_rest';

export function loadRest() {
  try {
    const r = JSON.parse(localStorage.getItem(REST_KEY));
    return r && r.endAt > Date.now() - 60000 ? r : null;
  } catch (e) { return null; }
}
export function storeRest(rest) {
  try {
    if (rest) localStorage.setItem(REST_KEY, JSON.stringify(rest));
    else localStorage.removeItem(REST_KEY);
  } catch (e) { /* the timer still runs, it just will not survive a restart */ }
}

// Phones only allow sound that a tap has unlocked, so every tap that may lead to a beep opens the audio context.
let audio = null;
export function unlockSound() {
  try {
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state !== 'running') audio.resume();
  } catch (e) { audio = null; }
}

function beep() {
  if (!audio || audio.state !== 'running') return;
  [0, 0.22, 0.44].forEach((delay, i) => {
    const at = audio.currentTime + delay;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = i === 2 ? 1175 : 880;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.5, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.18);
    osc.connect(gain).connect(audio.destination);
    osc.start(at);
    osc.stop(at + 0.2);
  });
}

export function announceRestOver() {
  if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
  beep();
  if (localStorage.getItem('gym_notif') !== 'true' || !('Notification' in window) || Notification.permission !== 'granted') return;
  if (document.visibilityState === 'visible' || !navigator.serviceWorker) return;
  navigator.serviceWorker.ready.then(reg => reg.showNotification('Rest is over', { body: 'Time for your next set.', tag: 'rest-timer' })).catch(() => {});
}

// Keep the screen on. iOS stops a web app the moment the phone locks, so this is what lets the rest timer ring at all.
export function useWakeLock(on) {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return undefined;
    let lock = null;
    let active = true;
    const acquire = async () => {
      if (!active || document.visibilityState !== 'visible') return;
      try {
        const got = await navigator.wakeLock.request('screen');
        if (active) lock = got; else got.release();
      } catch (e) { /* low battery, or not allowed: the phone locks as usual */ }
    };
    acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', acquire);
      if (lock) lock.release().catch(() => {});
    };
  }, [on]);
}
