import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const USERS_FILE = path.resolve('users.json');

const usersById = new Map();
const sessions = new Map(); // token -> userId

function loadUsers() {
  try {
    if (fs.existsSync(USERS_FILE)) {
      const arr = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
      if (Array.isArray(arr)) {
        for (const u of arr) {
          if (u?.id) usersById.set(u.id, u);
        }
      }
    }
  } catch (err) {
    console.warn('⚠️ users.json oxunarkən xəta:', err?.message || err);
  }
}

function saveUsers() {
  try {
    const arr = Array.from(usersById.values());
    fs.writeFileSync(USERS_FILE, JSON.stringify(arr, null, 2), 'utf8');
  } catch (err) {
    console.warn('⚠️ users.json yazılarkən xəta:', err?.message || err);
  }
}

loadUsers();

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(derived, 'hex'));
}

function normalizePhone(phone = '') {
  return String(phone).replace(/[^\d+]/g, '').trim();
}

function normalizeEmail(email = '') {
  return String(email).trim().toLowerCase();
}

function createSession(user) {
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, user.id);
  return token;
}

export function sanitizeUser(user) {
  return {
    id: user.id,
    nickname: user.nickname,
    email: user.email || null,
    phone: user.phone || null,
    avatar: user.avatar || null,
    provider: user.provider || 'local',
  };
}

export function getUserByToken(token) {
  if (!token) return null;
  const userId = sessions.get(token);
  if (!userId) return null;
  const user = usersById.get(userId);
  return user ? sanitizeUser(user) : null;
}

export function registerLocalUser({ method, identifier, nickname, password }) {
  const cleanNick = String(nickname || '').trim().slice(0, 18);
  const cleanPass = String(password || '');

  if (cleanNick.length < 2) {
    return { error: 'Nickname ən azı 2 hərf olmalıdır.' };
  }
  if (cleanPass.length < 4) {
    return { error: 'Parol ən azı 4 simvol olmalıdır.' };
  }

  let email = null;
  let phone = null;

  if (method === 'phone') {
    phone = normalizePhone(identifier);
    if (phone.length < 7) return { error: 'Düzgün telefon nömrəsi daxil edin (məs: +994501234567).' };
  } else {
    email = normalizeEmail(identifier);
    if (!email.includes('@') || !email.includes('.')) {
      return { error: 'Düzgün Gmail / e-poçt ünvanı daxil edin.' };
    }
  }

  for (const u of usersById.values()) {
    if (email && u.email && u.email === email) {
      return { error: 'Bu Gmail artıq qeydiyyatdan keçib. Daxil ol bölməsindən girin.' };
    }
    if (phone && u.phone && u.phone === phone) {
      return { error: 'Bu nömrə artıq qeydiyyatdan keçib. Daxil ol bölməsindən girin.' };
    }
    if (u.nickname.toLowerCase() === cleanNick.toLowerCase()) {
      return { error: 'Bu nickname artıq istifadə olunur, başqasını seçin.' };
    }
  }

  const user = {
    id: `usr-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    nickname: cleanNick,
    email,
    phone,
    passwordHash: hashPassword(cleanPass),
    provider: method === 'phone' ? 'phone' : 'email',
    avatar: null,
    createdAt: new Date().toISOString(),
  };

  usersById.set(user.id, user);
  saveUsers();

  const token = createSession(user);
  return { ok: true, token, user: sanitizeUser(user) };
}

export function loginLocalUser({ identifier, password }) {
  const raw = String(identifier || '').trim();
  const cleanPass = String(password || '');
  if (!raw || !cleanPass) {
    return { error: 'Nömrə/Gmail və parolu daxil edin.' };
  }

  const asEmail = normalizeEmail(raw);
  const asPhone = normalizePhone(raw);

  const user = Array.from(usersById.values()).find(
    (u) => (u.email && u.email === asEmail) || (u.phone && u.phone === asPhone)
  );

  if (!user || !verifyPassword(cleanPass, user.passwordHash)) {
    return { error: 'Nömrə/Gmail və ya parol yanlışdır.' };
  }

  const token = createSession(user);
  return { ok: true, token, user: sanitizeUser(user) };
}

export async function loginWithGoogleCredential(credential) {
  if (!credential) return { error: 'Google token tapılmadı.' };

  const clientId = process.env.GOOGLE_CLIENT_ID || '';

  try {
    const res = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
    );
    if (!res.ok) {
      return { error: 'Google hesabı təsdiqlənə bilmədi.' };
    }

    const payload = await res.json();
    if (clientId && payload.aud !== clientId) {
      return { error: 'Google Client ID uyğun gəlmir.' };
    }

    const email = normalizeEmail(payload.email || '');
    if (!email) return { error: 'Google hesabından e-poçt alınmadı.' };

    let user = Array.from(usersById.values()).find((u) => u.email === email);

    if (!user) {
      let baseNick = String(payload.given_name || payload.name || email.split('@')[0])
        .replace(/[^a-zA-Z0-9əöüğçşıƏÖÜĞÇŞI_ ]/g, '')
        .trim()
        .slice(0, 15);
      if (baseNick.length < 2) baseNick = 'Player';

      let finalNick = baseNick;
      let suffix = 1;
      while (
        Array.from(usersById.values()).some(
          (u) => u.nickname.toLowerCase() === finalNick.toLowerCase()
        )
      ) {
        finalNick = `${baseNick}${suffix++}`;
      }

      user = {
        id: `g-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        nickname: finalNick,
        email,
        phone: null,
        passwordHash: null,
        provider: 'google',
        avatar: payload.picture || null,
        createdAt: new Date().toISOString(),
      };
      usersById.set(user.id, user);
      saveUsers();
    } else if (payload.picture && user.avatar !== payload.picture) {
      user.avatar = payload.picture;
      saveUsers();
    }

    const token = createSession(user);
    return { ok: true, token, user: sanitizeUser(user) };
  } catch (err) {
    console.error('❌ Google auth xətası:', err?.message || err);
    return { error: 'Google ilə bağlantı xətası baş verdi.' };
  }
}
