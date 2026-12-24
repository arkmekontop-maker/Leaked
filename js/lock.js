/* LeakedWiki.site — password lock for notes (AES-256-GCM + PBKDF2-SHA256, Web Crypto) */
(function () {
  'use strict';
  const A = (window.Atlas = window.Atlas || {});
  const LOCKED_ALG = 'aes-256-gcm';
  const KDF = 'PBKDF2-SHA256';
  const ITER = 210000;
  const MIN_PASSWORD = 4;
  const unlocked = new Map(); // note.id -> { attrs, body } (memory only, never persisted)

  function subtle() {
    if (!(window.crypto && window.crypto.subtle)) {
      throw new Error('Web Crypto is not available here — open the app via http://127.0.0.1:8765/ (disk vault)');
    }
    return window.crypto.subtle;
  }

  function b64(bytes) {
    const u = new Uint8Array(bytes);
    let s = '';
    for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
    return btoa(s);
  }

  function unb64(text) {
    const bin = atob(String(text || ''));
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }

  const enc = new TextEncoder();
  const dec = new TextDecoder();

  async function deriveKey(password, salt, iterations) {
    const base = await subtle().importKey('raw', enc.encode(String(password)), 'PBKDF2', false, ['deriveKey']);
    return subtle().deriveKey(
      { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
      base,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function encryptObj(obj, password) {
    if (!password || String(password).length < MIN_PASSWORD) {
      throw new Error('Password must be at least ' + MIN_PASSWORD + ' characters');
    }
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(password, salt, ITER);
    const ct = await subtle().encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
    return { v: 1, alg: 'AES-256-GCM', kdf: KDF, iter: ITER, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
  }

  async function decryptObj(env, password) {
    if (!env || env.v !== 1 || !env.salt || !env.iv || !env.ct) throw new Error('Unsupported lock format');
    const key = await deriveKey(password, unb64(env.salt), Number(env.iter) || ITER);
    let plain;
    try {
      plain = await subtle().decrypt({ name: 'AES-GCM', iv: unb64(env.iv) }, key, unb64(env.ct));
    } catch (err) {
      throw new Error('Wrong password (or damaged ciphertext)');
    }
    return JSON.parse(dec.decode(plain));
  }

  const START = '```lw-locked\n';
  const END = '\n```';

  function envelopeToBody(env) {
    return START + JSON.stringify(env) + END + '\n';
  }

  function bodyToEnvelope(body) {
    const m = String(body || '').match(/^```lw-locked\s*\n([\s\S]*?)\n```\s*$/);
    if (!m) return null;
    try { return JSON.parse(m[1]); } catch (err) { return null; }
  }

  function isLocked(note) {
    return !!(note && note.attrs && note.attrs.locked === LOCKED_ALG && bodyToEnvelope(note.body));
  }

  function isUnlocked(id) { return unlocked.has(id); }
  function getUnlocked(id) { return unlocked.get(id) || null; }
  function setUnlocked(id, data) { unlocked.set(id, data); }
  function relock(id) { unlocked.delete(id); }

  /* Encrypt { attrs, body } of an existing note and mutate it into its locked form. */
  async function lockNote(note, password, hint) {
    const payload = { attrs: Object.assign({}, note.attrs || {}), body: String(note.body || '') };
    delete payload.attrs.locked;
    delete payload.attrs.lockHint;
    const env = await encryptObj(payload, password);
    note.attrs = { locked: LOCKED_ALG };
    if (hint) note.attrs.lockHint = String(hint).slice(0, 120);
    note.body = envelopeToBody(env);
    return note;
  }

  async function unlockNote(note, password) {
    const env = bodyToEnvelope(note.body);
    if (!env) throw new Error('No lock envelope found in this note');
    const payload = await decryptObj(env, password);
    if (!payload || typeof payload.body !== 'string' || typeof payload.attrs !== 'object') {
      throw new Error('Lock payload is malformed');
    }
    return payload;
  }

  /* Standalone helpers for creating a locked note from scratch (used by the phone scanner). */
  async function sealPayload(attrs, body, password, hint) {
    const payload = { attrs: Object.assign({}, attrs || {}), body: String(body || '') };
    delete payload.attrs.locked;
    delete payload.attrs.lockHint;
    const env = await encryptObj(payload, password);
    const outAttrs = { locked: LOCKED_ALG };
    if (hint) outAttrs.lockHint = String(hint).slice(0, 120);
    return { attrs: outAttrs, body: envelopeToBody(env) };
  }

  async function openPayload(note, password) {
    return unlockNote(note, password);
  }

  A.NoteLock = {
    LOCKED_ALG, KDF, ITER, MIN_PASSWORD,
    isLocked, isUnlocked, getUnlocked, setUnlocked, relock,
    lockNote, unlockNote, sealPayload, openPayload
  };
})();
