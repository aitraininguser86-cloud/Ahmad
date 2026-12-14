import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { BOARD_TILES } from '../shared/boardData.js';
import {
  getUserByToken,
  loginLocalUser,
  loginWithGoogleCredential,
  registerLocalUser,
} from './auth.js';
import {
  addLog,
  createInitialRoom,
  createPlayer,
  dealStrategyCards,
  getCurrentPlayer,
  getPublicRoomState,
  ownsFullGroup,
  performBidAuction,
  performBuildHouse,
  performBuyProperty,
  performBuyShare,
  performDeclareBankrupt,
  performDrawCard,
  performEndTurn,
  performIssueShare,
  performMortgageProperty,
  performPassAuction,
  performPayJail,
  performProposeTrade,
  performRedeemProperty,
  performRespondTrade,
  performRollDice,
  performSpinWheel,
  performStartAuction,
  performUseJailFreeCard,
  performUseStrategyCard,
} from './gameEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
});

app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use('/shared', express.static(path.join(__dirname, '..', 'shared')));

// --- AUTH API ROUTES ---
app.get('/api/auth/config', (req, res) => {
  res.json({
    googleClientId: process.env.GOOGLE_CLIENT_ID || '',
  });
});

app.post('/api/auth/register', (req, res) => {
  const result = registerLocalUser(req.body || {});
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

app.post('/api/auth/login', (req, res) => {
  const result = loginLocalUser(req.body || {});
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

app.post('/api/auth/google', async (req, res) => {
  const result = await loginWithGoogleCredential(req.body?.credential);
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

app.get('/api/auth/me', (req, res) => {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  const user = getUserByToken(token);
  if (!user) return res.status(401).json({ error: 'Sessiya bitib.' });
  res.json({ ok: true, user });
});

const onlineUsers = new Map(); // socketId -> { socketId, nickname, roomCode }
const rooms = new Map(); // roomCode -> roomState
const disconnectTimers = new Map(); // `${roomCode}:${nickname.toLowerCase()}` -> timeoutId

function generateRoomCode() {
  for (let i = 0; i < 50; i++) {
    const num = Math.floor(1000 + Math.random() * 9000);
    const code = `BAKU-${num}`;
    if (!rooms.has(code)) return code;
  }
  return `BAKU-${Date.now().toString().slice(-4)}`;
}

function broadcastOnlineUsers() {
  const list = Array.from(onlineUsers.values()).map((u) => ({
    nickname: u.nickname,
    inRoom: Boolean(u.roomCode),
  }));
  io.emit('online_users', list);
}

function broadcastRoomsList() {
  const list = Array.from(rooms.values()).map((r) => ({
    code: r.code,
    status: r.status,
    hasPassword: Boolean(r.password),
    maxPlayers: r.maxPlayers || 4,
    playerCount: r.players.length,
    hostNickname: r.players.find((p) => p.id === r.hostId)?.nickname || r.players[0]?.nickname || 'Sahib',
    playerNames: r.players.map((p) => p.nickname),
  }));
  io.emit('rooms_list', list);
}

function broadcastRoom(room) {
  io.to(room.code).emit('room_state', getPublicRoomState(room));
  broadcastRoomsList();
}

function rebindPlayerSocket(room, player, oldId, newSocketId) {
  player.id = newSocketId;
  player.disconnected = false;
  if (room.hostId === oldId) room.hostId = newSocketId;
  for (const prop of Object.values(room.properties)) {
    if (prop.ownerId === oldId) prop.ownerId = newSocketId;
  }
  if (room.pendingDebt) {
    if (room.pendingDebt.debtorId === oldId) room.pendingDebt.debtorId = newSocketId;
    if (room.pendingDebt.creditorId === oldId) room.pendingDebt.creditorId = newSocketId;
  }
  if (room.pendingTrade) {
    if (room.pendingTrade.fromId === oldId) room.pendingTrade.fromId = newSocketId;
    if (room.pendingTrade.toId === oldId) room.pendingTrade.toId = newSocketId;
  }
  if (room.winnerId === oldId) room.winnerId = newSocketId;
}

function finalizePlayerRemoval(roomCode, playerId, nickname) {
  const room = rooms.get(roomCode);
  if (!room) return;

  const player = room.players.find((p) => p.id === playerId);
  if (!player || !player.disconnected) return;

  if (room.status === 'lobby') {
    room.players = room.players.filter((p) => p.id !== playerId);
    addLog(room, `👋 ${nickname} otaqdan çıxdı.`);

    const humanPlayers = room.players.filter((p) => !p.isBot);
    if (humanPlayers.length === 0) {
      rooms.delete(roomCode);
      broadcastRoomsList();
      return;
    }
    if (room.hostId === playerId) {
      room.hostId = humanPlayers[0].id;
    }
    broadcastRoom(room);
  } else if (room.status === 'playing' && !player.bankrupt) {
    player.isBot = true;
    player.disconnected = false;
    player.nickname = `${player.nickname} (Bot)`;
    addLog(room, `🤖 ${nickname} uzun müddət qayıtmadı — oyunu bot davam etdirir.`);
    broadcastRoom(room);
    maybeRunBotTurn(room);
  }
}

function leaveCurrentRoom(socket, isExplicitLeave = true) {
  const user = onlineUsers.get(socket.id);
  if (!user || !user.roomCode) return;

  const room = rooms.get(user.roomCode);
  const oldCode = user.roomCode;
  user.roomCode = null;
  socket.leave(oldCode);

  if (!room) return;

  const player = room.players.find((p) => p.id === socket.id);
  if (!player) return;

  const timerKey = `${oldCode}:${user.nickname.toLowerCase()}`;
  if (disconnectTimers.has(timerKey)) {
    clearTimeout(disconnectTimers.get(timerKey));
    disconnectTimers.delete(timerKey);
  }

  // Səhifə yenilənəndə (F5) 35 saniyə gözləyirik ki, oyunçu öz otağına qayıtsın!
  if (!isExplicitLeave) {
    player.disconnected = true;
    const timer = setTimeout(() => {
      disconnectTimers.delete(timerKey);
      finalizePlayerRemoval(oldCode, player.id, user.nickname);
    }, 35000);
    disconnectTimers.set(timerKey, timer);
    return;
  }

  player.disconnected = true;
  finalizePlayerRemoval(oldCode, player.id, user.nickname);
}

function maybeRunBotAuction(room) {
  if (!room || room.status !== 'playing' || room.turnPhase !== 'auction' || !room.auction) return;
  const auc = room.auction;
  const bots = room.players.filter(
    (p) => p.isBot && !p.bankrupt && !auc.passedIds.includes(p.id) && auc.highestBidderId !== p.id
  );
  if (bots.length === 0) return;

  setTimeout(() => {
    if (!rooms.has(room.code) || room.turnPhase !== 'auction' || !room.auction) return;
    const bot = bots[0];
    const maxWilling = Math.min(bot.money - 150, Math.floor(room.auction.tilePrice * 0.9));
    const nextBid = room.auction.highestBidderId ? room.auction.currentBid + 20 : room.auction.currentBid;
    if (nextBid <= maxWilling) {
      performBidAuction(room, bot.id, 20);
    } else {
      performPassAuction(room, bot.id);
    }
    broadcastRoom(room);
    maybeRunBotAuction(room);
    maybeRunBotTurn(room);
  }, 900);
}

function maybeRunBotTurn(room) {
  if (!room || room.status !== 'playing') return;
  if (room.turnPhase === 'auction') {
    maybeRunBotAuction(room);
    return;
  }
  const current = getCurrentPlayer(room);
  if (!current || !current.isBot || current.bankrupt) return;

  setTimeout(() => {
    if (!rooms.has(room.code) || room.status !== 'playing') return;
    const active = getCurrentPlayer(room);
    if (!active || active.id !== current.id || !active.isBot) return;

    if (room.turnPhase === 'roll') {
      if (active.inJail && active.money >= 200) {
        performPayJail(room, active.id);
      }
      performRollDice(room, active.id);
      broadcastRoom(room);
      maybeRunBotTurn(room);
      return;
    }

    if (room.turnPhase === 'draw_card') {
      performDrawCard(room, active.id);
      broadcastRoom(room);
      maybeRunBotTurn(room);
      return;
    }

    if (room.turnPhase === 'wheel') {
      performSpinWheel(room, active.id);
      broadcastRoom(room);
      maybeRunBotTurn(room);
      return;
    }

    if (room.turnPhase === 'action' && room.pendingTileId !== null) {
      const tile = BOARD_TILES[room.pendingTileId];
      if (tile && active.money >= tile.price + 120) {
        performBuyProperty(room, active.id);
      } else {
        performStartAuction(room, active.id);
      }
      broadcastRoom(room);
      maybeRunBotTurn(room);
      return;
    }

    if (room.turnPhase === 'done') {
      // Ev tikmə fürsəti varsa tiksin
      for (const tile of BOARD_TILES) {
        if (tile.type !== 'property') continue;
        const prop = room.properties[tile.id];
        if (
          prop &&
          prop.ownerId === active.id &&
          prop.houses < 5 &&
          ownsFullGroup(room, active.id, tile.group) &&
          active.money >= tile.houseCost + 250
        ) {
          performBuildHouse(room, active.id, tile.id);
          break;
        }
      }

      performEndTurn(room, active.id);
      broadcastRoom(room);
      maybeRunBotTurn(room);
    }
  }, 1100);
}

io.on('connection', (socket) => {
  socket.on('register_nickname', ({ nickname }, cb = () => {}) => {
    const clean = String(nickname || '').trim().slice(0, 18);
    if (clean.length < 2) {
      return cb({ error: 'Nickname ən azı 2 hərf olmalıdır.' });
    }

    const taken = Array.from(onlineUsers.values()).some(
      (u) => u.socketId !== socket.id && u.nickname.toLowerCase() === clean.toLowerCase()
    );
    if (taken) {
      return cb({ error: 'Bu nickname hazırda onlayndır, başqasını seçin.' });
    }

    const existing = onlineUsers.get(socket.id);
    let restoredRoomCode = existing?.roomCode || null;

    // Əgər bu nickname-li oyunçu yeniləmə (F5) edib geri qayıdıbsa, öz otağına bərpa et!
    if (!restoredRoomCode) {
      for (const room of rooms.values()) {
        const match = room.players.find(
          (p) => !p.isBot && p.nickname.toLowerCase() === clean.toLowerCase() && p.disconnected
        );
        if (match) {
          const timerKey = `${room.code}:${clean.toLowerCase()}`;
          if (disconnectTimers.has(timerKey)) {
            clearTimeout(disconnectTimers.get(timerKey));
            disconnectTimers.delete(timerKey);
          }
          rebindPlayerSocket(room, match, match.id, socket.id);
          restoredRoomCode = room.code;
          socket.join(room.code);
          broadcastRoom(room);
          break;
        }
      }
    }

    onlineUsers.set(socket.id, {
      socketId: socket.id,
      nickname: clean,
      roomCode: restoredRoomCode,
    });

    broadcastOnlineUsers();
    broadcastRoomsList();
    cb({ ok: true, nickname: clean, socketId: socket.id, restoredRoomCode });
  });

  socket.on('create_room', (options = {}, cb = () => {}) => {
    const user = onlineUsers.get(socket.id);
    if (!user) return cb({ error: 'Əvvəlcə nickname daxil edin.' });

    leaveCurrentRoom(socket);

    const code = generateRoomCode();
    const room = createInitialRoom(code, socket.id, user.nickname, options || {});
    rooms.set(code, room);
    user.roomCode = code;
    socket.join(code);

    broadcastOnlineUsers();
    broadcastRoom(room);
    cb({ ok: true, code });
  });

  socket.on('join_room', ({ code, password = '', fromInvite = false }, cb = () => {}) => {
    const user = onlineUsers.get(socket.id);
    if (!user) return cb({ error: 'Əvvəlcə nickname daxil edin.' });

    const cleanCode = String(code || '').trim().toUpperCase();
    const room = rooms.get(cleanCode);
    if (!room) return cb({ error: 'Belə otaq tapılmadı.' });
    if (room.status !== 'lobby') return cb({ error: 'Bu otaqda oyun artıq başlayıb.' });
    if (room.players.length >= (room.maxPlayers || 4)) {
      return cb({ error: `Otaq doludur (maksimum ${room.maxPlayers || 4} oyunçu).` });
    }
    if (room.password && !fromInvite && String(password || '').trim() !== room.password) {
      return cb({ error: 'Otaq parolu yanlışdır!', needPassword: true });
    }

    if (user.roomCode === cleanCode) {
      return cb({ ok: true, code: cleanCode });
    }

    leaveCurrentRoom(socket);

    const newPlayer = createPlayer(socket.id, user.nickname, room.players.length, false);
    room.players.push(newPlayer);
    user.roomCode = cleanCode;
    socket.join(cleanCode);

    addLog(room, `👋 ${user.nickname} otağa qoşuldu!`);
    broadcastOnlineUsers();
    broadcastRoom(room);
    cb({ ok: true, code: cleanCode });
  });

  socket.on('invite_player', ({ targetNickname }, cb = () => {}) => {
    const inviter = onlineUsers.get(socket.id);
    if (!inviter) return cb({ error: 'Əvvəlcə nickname daxil edin.' });

    const cleanTarget = String(targetNickname || '').trim().toLowerCase();
    const targetUser = Array.from(onlineUsers.values()).find(
      (u) => u.nickname.toLowerCase() === cleanTarget
    );

    if (!targetUser) {
      return cb({ error: `"${targetNickname}" hazırda onlayn deyil.` });
    }
    if (targetUser.socketId === socket.id) {
      return cb({ error: 'Özünü dəvət edə bilməzsən.' });
    }

    // Dəvət göndərən hələ otaqda deyilsə, avtomatik otaq yaradırıq!
    if (!inviter.roomCode) {
      const code = generateRoomCode();
      const room = createInitialRoom(code, socket.id, inviter.nickname);
      rooms.set(code, room);
      inviter.roomCode = code;
      socket.join(code);
      broadcastOnlineUsers();
      broadcastRoom(room);
    }

    const room = rooms.get(inviter.roomCode);
    if (!room || room.status !== 'lobby') {
      return cb({ error: 'Yalnız gözləmə otağından dəvət göndərmək olar.' });
    }
    if (room.players.length >= (room.maxPlayers || 4)) {
      return cb({ error: 'Otaq doludur.' });
    }

    io.to(targetUser.socketId).emit('room_invite', {
      fromNickname: inviter.nickname,
      roomCode: room.code,
    });

    cb({ ok: true, code: room.code, target: targetUser.nickname });
  });

  socket.on('add_bot', (_, cb = () => {}) => {
    const user = onlineUsers.get(socket.id);
    const room = user?.roomCode ? rooms.get(user.roomCode) : null;
    if (!room) return cb({ error: 'Otaq tapılmadı.' });
    if (room.hostId !== socket.id) return cb({ error: 'Yalnız otaq sahibi bot əlavə edə bilər.' });
    if (room.status !== 'lobby') return cb({ error: 'Oyun artıq başlayıb.' });
    if (room.players.length >= (room.maxPlayers || 4)) {
      return cb({ error: `Otaq doludur (maks. ${room.maxPlayers || 4} oyunçu).` });
    }

    const botNum = room.players.filter((p) => p.isBot).length + 1;
    const botNames = ['BakıBot', 'XəzərBot', 'AlovBot', 'BulvarBot', 'İçəriBot'];
    const botName = botNames[(botNum - 1) % botNames.length];
    const bot = createPlayer(`bot-${Date.now()}-${botNum}`, botName, room.players.length, true);
    room.players.push(bot);
    addLog(room, `🤖 ${botName} otağa əlavə olundu.`);
    broadcastRoom(room);
    cb({ ok: true });
  });

  socket.on('start_game', (_, cb = () => {}) => {
    const user = onlineUsers.get(socket.id);
    const room = user?.roomCode ? rooms.get(user.roomCode) : null;
    if (!room) return cb({ error: 'Otaq tapılmadı.' });
    if (room.hostId !== socket.id) return cb({ error: 'Yalnız otaq sahibi oyunu başlada bilər.' });
    if (room.players.length < 2) return cb({ error: 'Başlamaq üçün ən azı 2 oyunçu lazımdır (dost dəvət et və ya Bot əlavə et).' });

    room.status = 'playing';
    room.currentTurnIndex = 0;
    room.turnPhase = 'roll';
    dealStrategyCards(room);
    addLog(room, `🚀 Bakı Manapoli başladı! İlk növbə: ${room.players[0].nickname}`);
    broadcastRoom(room);
    maybeRunBotTurn(room);
    cb({ ok: true });
  });

  socket.on('roll_dice', (_, cb = () => {}) => {
    const user = onlineUsers.get(socket.id);
    const room = user?.roomCode ? rooms.get(user.roomCode) : null;
    if (!room) return cb({ error: 'Otaq tapılmadı.' });

    const res = performRollDice(room, socket.id);
    if (res.error) return cb(res);
    broadcastRoom(room);
    maybeRunBotTurn(room);
    cb({ ok: true });
  });

  socket.on('draw_card', (_, cb = () => {}) => {
    const user = onlineUsers.get(socket.id);
    const room = user?.roomCode ? rooms.get(user.roomCode) : null;
    if (!room) return cb({ error: 'Otaq tapılmadı.' });

    const res = performDrawCard(room, socket.id);
    if (res.error) return cb(res);
    broadcastRoom(room);
    maybeRunBotTurn(room);
    cb({ ok: true });
  });

  socket.on('pay_jail', (_, cb = () => {}) => {
    const user = onlineUsers.get(socket.id);
    const room = user?.roomCode ? rooms.get(user.roomCode) : null;
    if (!room) return cb({ error: 'Otaq tapılmadı.' });

    const res = performPayJail(room, socket.id);
    if (res.error) return cb(res);
    broadcastRoom(room);
    cb({ ok: true });
  });

  socket.on('use_jail_free', (_, cb = () => {}) => {
    const user = onlineUsers.get(socket.id);
    const room = user?.roomCode ? rooms.get(user.roomCode) : null;
    if (!room) return cb({ error: 'Otaq tapılmadı.' });

    const res = performUseJailFreeCard(room, socket.id);
    if (res.error) return cb(res);
    broadcastRoom(room);
    cb({ ok: true });
  });

  socket.on('propose_trade', (payload, cb = () => {}) => {
    const user = onlineUsers.get(socket.id);
    const room = user?.roomCode ? rooms.get(user.roomCode) : null;
    if (!room) return cb({ error: 'Otaq tapılmadı.' });

    const res = performProposeTrade(room, socket.id, payload || {});
    if (res.error) return cb(res);
    broadcastRoom(room);
    cb(res);
  });

  socket.on('respond_trade', ({ accept }, cb = () => {}) => {
    const user = onlineUsers.get(socket.id);
    const room = user?.roomCode ? rooms.get(user.roomCode) : null;
    if (!room) return cb({ error: 'Otaq tapılmadı.' });

    const res = performRespondTrade(room, socket.id, Boolean(accept));
    if (res.error) return cb(res);
    broadcastRoom(room);
    cb({ ok: true });
  });

  socket.on('buy_property', (_, cb = () => {}) => {
    const user = onlineUsers.get(socket.id);
    const room = user?.roomCode ? rooms.get(user.roomCode) : null;
    if (!room) return cb({ error: 'Otaq tapılmadı.' });

    const res = performBuyProperty(room, socket.id);
    if (res.error) return cb(res);
    broadcastRoom(room);
    cb({ ok: true });
  });

  socket.on('build_house', ({ tileId }, cb = () => {}) => {
    const user = onlineUsers.get(socket.id);
    const room = user?.roomCode ? rooms.get(user.roomCode) : null;
    if (!room) return cb({ error: 'Otaq tapılmadı.' });

    const res = performBuildHouse(room, socket.id, Number(tileId));
    if (res.error) return cb(res);
    broadcastRoom(room);
    cb({ ok: true });
  });

  socket.on('mortgage_property', ({ tileId }, cb = () => {}) => {
    const user = onlineUsers.get(socket.id);
    const room = user?.roomCode ? rooms.get(user.roomCode) : null;
    if (!room) return cb({ error: 'Otaq tapılmadı.' });

    const res = performMortgageProperty(room, socket.id, Number(tileId));
    if (res.error) return cb(res);
    broadcastRoom(room);
    maybeRunBotTurn(room);
    cb({ ok: true });
  });

  socket.on('redeem_property', ({ tileId }, cb = () => {}) => {
    const user = onlineUsers.get(socket.id);
    const room = user?.roomCode ? rooms.get(user.roomCode) : null;
    if (!room) return cb({ error: 'Otaq tapılmadı.' });

    const res = performRedeemProperty(room, socket.id, Number(tileId));
    if (res.error) return cb(res);
    broadcastRoom(room);
    cb({ ok: true });
  });

  socket.on('declare_bankrupt', (_, cb = () => {}) => {
    const user = onlineUsers.get(socket.id);
    const room = user?.roomCode ? rooms.get(user.roomCode) : null;
    if (!room) return cb({ error: 'Otaq tapılmadı.' });

    const res = performDeclareBankrupt(room, socket.id);
    if (res.error) return cb(res);
    broadcastRoom(room);
    maybeRunBotTurn(room);
    cb({ ok: true });
  });

  socket.on('spin_wheel', (_, cb = () => {}) => {
    const user = onlineUsers.get(socket.id);
    const room = user?.roomCode ? rooms.get(user.roomCode) : null;
    if (!room) return cb({ error: 'Otaq tapılmadı.' });

    const res = performSpinWheel(room, socket.id);
    if (res.error) return cb(res);
    broadcastRoom(room);
    maybeRunBotTurn(room);
    cb({ ok: true });
  });

  socket.on('start_auction', (_, cb = () => {}) => {
    const user = onlineUsers.get(socket.id);
    const room = user?.roomCode ? rooms.get(user.roomCode) : null;
    if (!room) return cb({ error: 'Otaq tapılmadı.' });

    const res = performStartAuction(room, socket.id);
    if (res.error) return cb(res);
    broadcastRoom(room);
    maybeRunBotAuction(room);
    cb({ ok: true });
  });

  socket.on('bid_auction', ({ increment }, cb = () => {}) => {
    const user = onlineUsers.get(socket.id);
    const room = user?.roomCode ? rooms.get(user.roomCode) : null;
    if (!room) return cb({ error: 'Otaq tapılmadı.' });

    const res = performBidAuction(room, socket.id, increment);
    if (res.error) return cb(res);
    broadcastRoom(room);
    maybeRunBotAuction(room);
    maybeRunBotTurn(room);
    cb({ ok: true });
  });

  socket.on('pass_auction', (_, cb = () => {}) => {
    const user = onlineUsers.get(socket.id);
    const room = user?.roomCode ? rooms.get(user.roomCode) : null;
    if (!room) return cb({ error: 'Otaq tapılmadı.' });

    const res = performPassAuction(room, socket.id);
    if (res.error) return cb(res);
    broadcastRoom(room);
    maybeRunBotAuction(room);
    maybeRunBotTurn(room);
    cb({ ok: true });
  });

  socket.on('use_strategy_card', ({ cardId }, cb = () => {}) => {
    const user = onlineUsers.get(socket.id);
    const room = user?.roomCode ? rooms.get(user.roomCode) : null;
    if (!room) return cb({ error: 'Otaq tapılmadı.' });

    const res = performUseStrategyCard(room, socket.id, cardId);
    if (res.error) return cb(res);
    broadcastRoom(room);
    cb({ ok: true });
  });

  socket.on('issue_share', ({ tileId }, cb = () => {}) => {
    const user = onlineUsers.get(socket.id);
    const room = user?.roomCode ? rooms.get(user.roomCode) : null;
    if (!room) return cb({ error: 'Otaq tapılmadı.' });

    const res = performIssueShare(room, socket.id, Number(tileId));
    if (res.error) return cb(res);
    broadcastRoom(room);
    cb({ ok: true });
  });

  socket.on('buy_share', ({ shareId }, cb = () => {}) => {
    const user = onlineUsers.get(socket.id);
    const room = user?.roomCode ? rooms.get(user.roomCode) : null;
    if (!room) return cb({ error: 'Otaq tapılmadı.' });

    const res = performBuyShare(room, socket.id, shareId);
    if (res.error) return cb(res);
    broadcastRoom(room);
    cb({ ok: true });
  });

  socket.on('end_turn', (_, cb = () => {}) => {
    const user = onlineUsers.get(socket.id);
    const room = user?.roomCode ? rooms.get(user.roomCode) : null;
    if (!room) return cb({ error: 'Otaq tapılmadı.' });

    const res = performEndTurn(room, socket.id);
    if (res.error) return cb(res);
    broadcastRoom(room);
    maybeRunBotTurn(room);
    cb({ ok: true });
  });

  socket.on('room_chat', ({ text }) => {
    const user = onlineUsers.get(socket.id);
    const room = user?.roomCode ? rooms.get(user.roomCode) : null;
    const clean = String(text || '').trim().slice(0, 160);
    if (!room || !clean) return;

    room.chat.push({
      sender: user.nickname,
      text: clean,
      time: new Date().toLocaleTimeString('az-AZ', { hour: '2-digit', minute: '2-digit' }),
    });
    if (room.chat.length > 50) room.chat = room.chat.slice(-50);
    broadcastRoom(room);
  });

  socket.on('leave_room', () => {
    leaveCurrentRoom(socket, true);
    broadcastOnlineUsers();
  });

  socket.on('disconnect', () => {
    leaveCurrentRoom(socket, false);
    onlineUsers.delete(socket.id);
    broadcastOnlineUsers();
  });
});

const PORT = Number(process.env.PORT || 3000);
server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n🎲 Bakı Manapoli serveri işə düşdü: http://localhost:${PORT}\n`);
});
