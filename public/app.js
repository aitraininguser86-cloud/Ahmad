import { BOARD_TILES } from '/shared/boardData.js';

const socket = io();

let mySocketId = null;
let myNickname = '';
let currentRoom = null;
let pendingInviteCode = null;
let selectedTileId = null;

// URL-də ?room=BAKU-1234 varsa yadda saxla
const urlParams = new URLSearchParams(window.location.search);
let autoJoinRoomCode = urlParams.get('room') || '';

const el = (id) => document.getElementById(id);

function showToast(msg) {
  const t = el('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.add('hidden'), 3200);
}

function showScreen(name) {
  el('loginScreen').classList.toggle('hidden', name !== 'login');
  el('lobbyScreen').classList.toggle('hidden', name !== 'lobby');
  el('gameScreen').classList.toggle('hidden', name !== 'game');
}

// 11x11 Monopoly lövhəsində xananın (row, col) koordinatını hesablayır
function getTileGridPos(tileId) {
  if (tileId >= 0 && tileId <= 10) {
    return { row: 11, col: 11 - tileId };
  }
  if (tileId >= 11 && tileId <= 20) {
    return { row: 11 - (tileId - 10), col: 1 };
  }
  if (tileId >= 21 && tileId <= 30) {
    return { row: 1, col: 1 + (tileId - 20) };
  }
  return { row: 1 + (tileId - 30), col: 11 };
}

function buildBoardTilesOnce() {
  const board = el('monopolyBoard');
  if (board.dataset.built) return;
  board.dataset.built = '1';

  for (const tile of BOARD_TILES) {
    const { row, col } = getTileGridPos(tile.id);
    const div = document.createElement('div');
    div.className = 'tile';
    if ([0, 10, 20, 30].includes(tile.id)) div.classList.add('corner');
    div.style.gridRow = row;
    div.style.gridColumn = col;
    div.dataset.tileId = tile.id;

    div.innerHTML = `
      ${tile.color ? `<div class="tile-color" style="background:${tile.color}"></div>` : ''}
      <div class="tile-name">${tile.name}</div>
      <div class="tile-houses" id="houses-${tile.id}"></div>
      <div class="tile-tokens" id="tokens-${tile.id}"></div>
      ${tile.price ? `<div class="tile-price">${tile.price} ₼</div>` : ''}
      ${tile.amount ? `<div class="tile-price">-${tile.amount} ₼</div>` : ''}
      <div class="tile-owner-dot hidden" id="owner-${tile.id}"></div>
    `;

    div.addEventListener('click', () => openTileDetail(tile.id));
    board.appendChild(div);
  }
}

function openTileDetail(tileId) {
  if (!currentRoom) return;
  selectedTileId = tileId;
  const tile = BOARD_TILES[tileId];
  const prop = currentRoom.properties[tileId];

  el('tileDetailBar').style.background = tile.color || '#334155';
  el('tileDetailName').textContent = tile.name;

  const lines = [];
  if (tile.price) lines.push(`💰 Qiymət: <strong>${tile.price} ₼</strong>`);
  if (tile.type === 'property') {
    lines.push(`🏠 Ev tikinti qiyməti: <strong>${tile.houseCost} ₼</strong>`);
    lines.push(`💵 Kirayə (0–4 ev / Otel): ${tile.rent.join(' / ')} ₼`);
  } else if (tile.type === 'metro') {
    lines.push(`🚇 Metro kirayəsi (1–4 metro): 25 / 50 / 100 / 200 ₼`);
  } else if (tile.type === 'utility') {
    lines.push(`⚡ 1 kommunal: zər × 4 | 2 kommunal: zər × 10`);
  } else if (tile.amount) {
    lines.push(`🏛️ Vergi: ${tile.amount} ₼`);
  }

  if (prop) {
    const owner = currentRoom.players.find((p) => p.id === prop.ownerId);
    lines.push(`👤 Sahibi: <strong>${owner?.nickname || 'Naməlum'}</strong>`);
    if (tile.type === 'property') {
      lines.push(`🏗️ Tikili: ${prop.houses === 5 ? 'Otel 🏨' : `${prop.houses} ev`}`);
    }
  } else if (tile.price) {
    lines.push(`🏷️ Status: Satışdadır`);
  }

  el('tileDetailBody').innerHTML = lines.map((l) => `<div>${l}</div>`).join('');

  const curPlayer = currentRoom.players[currentRoom.currentTurnIndex];
  const canBuild =
    currentRoom.status === 'playing' &&
    curPlayer?.id === mySocketId &&
    tile.type === 'property' &&
    prop?.ownerId === mySocketId &&
    prop.houses < 5;

  const buildBtn = el('buildHouseBtn');
  buildBtn.classList.toggle('hidden', !canBuild);
  if (canBuild) {
    buildBtn.textContent = `🏗️ ${prop.houses === 4 ? 'Otel tik' : 'Ev tik'} (${tile.houseCost} ₼)`;
  }

  el('tileModal').classList.remove('hidden');
}

function renderLobby(room) {
  if (!room) {
    el('noRoomPanel').classList.remove('hidden');
    el('inRoomPanel').classList.add('hidden');
    return;
  }

  el('noRoomPanel').classList.add('hidden');
  el('inRoomPanel').classList.remove('hidden');
  el('roomCodeDisplay').textContent = room.code;
  el('roomPlayerCount').textContent = room.players.length;

  el('roomPlayersList').innerHTML = room.players
    .map(
      (p) => `
      <div class="player-row">
        <div>
          <span>${p.token}</span>
          <strong style="color:${p.color}">${p.nickname}</strong>
          ${p.id === room.hostId ? '<span class="muted">(Sahib)</span>' : ''}
        </div>
        <span class="muted">${p.isBot ? 'AI Bot' : 'Oyunçu'}</span>
      </div>
    `
    )
    .join('');

  const isHost = room.hostId === mySocketId;
  el('hostControls').classList.toggle('hidden', !isHost);
  el('waitHostMsg').classList.toggle('hidden', isHost);
}

function renderGame(room) {
  buildBoardTilesOnce();
  el('gameRoomCode').textContent = room.code;

  const currentPlayer = room.players[room.currentTurnIndex];
  const isMyTurn = currentPlayer?.id === mySocketId && room.status === 'playing';

  el('turnIndicator').textContent =
    room.status === 'finished'
      ? '🏆 Oyun bitdi'
      : `Növbə: ${currentPlayer?.token || ''} ${currentPlayer?.nickname || ''}`;

  el('die1').textContent = room.lastDice[0];
  el('die2').textContent = room.lastDice[1];

  // Xanaları yenilə
  for (const tile of BOARD_TILES) {
    const tokensEl = el(`tokens-${tile.id}`);
    const housesEl = el(`houses-${tile.id}`);
    const ownerEl = el(`owner-${tile.id}`);

    const here = room.players.filter((p) => !p.bankrupt && p.position === tile.id);
    tokensEl.textContent = here.map((p) => p.token).join('');

    const prop = room.properties[tile.id];
    if (prop) {
      const owner = room.players.find((p) => p.id === prop.ownerId);
      ownerEl.style.background = owner?.color || '#fff';
      ownerEl.classList.remove('hidden');
      housesEl.textContent =
        prop.houses === 5 ? '🏨' : prop.houses > 0 ? '🏠'.repeat(prop.houses) : '';
    } else {
      ownerEl.classList.add('hidden');
      housesEl.textContent = '';
    }
  }

  // Düymələr
  const rollBtn = el('rollBtn');
  const payJailBtn = el('payJailBtn');
  const buyBtn = el('buyBtn');
  const endTurnBtn = el('endTurnBtn');

  rollBtn.classList.toggle('hidden', !(isMyTurn && room.turnPhase === 'roll'));
  payJailBtn.classList.toggle(
    'hidden',
    !(isMyTurn && room.turnPhase === 'roll' && currentPlayer?.inJail && currentPlayer.money >= 50)
  );

  const showBuy = isMyTurn && room.turnPhase === 'action' && room.pendingTileId !== null;
  buyBtn.classList.toggle('hidden', !showBuy);
  if (showBuy) {
    const t = BOARD_TILES[room.pendingTileId];
    buyBtn.textContent = `🏠 Al: ${t.name} (${t.price} ₼)`;
  }

  endTurnBtn.classList.toggle(
    'hidden',
    !(isMyTurn && (room.turnPhase === 'action' || room.turnPhase === 'done'))
  );

  // Qalib
  const winnerBanner = el('winnerBanner');
  if (room.status === 'finished' && room.winnerId) {
    const winner = room.players.find((p) => p.id === room.winnerId);
    winnerBanner.textContent = `🏆 Qalib: ${winner?.token || ''} ${winner?.nickname || ''}!`;
    winnerBanner.classList.remove('hidden');
  } else {
    winnerBanner.classList.add('hidden');
  }

  // Loqlar
  el('gameLogs').innerHTML = room.logs
    .map((l) => `<div class="log-item">${l}</div>`)
    .join('');

  // Oyunçular paneli
  el('gamePlayersList').innerHTML = room.players
    .map((p, idx) => {
      const ownedCount = Object.values(room.properties).filter((pr) => pr.ownerId === p.id).length;
      const tileName = BOARD_TILES[p.position]?.name || '';
      return `
        <div class="player-row ${idx === room.currentTurnIndex ? 'active-turn' : ''} ${p.bankrupt ? 'bankrupt' : ''}">
          <div>
            <span>${p.token}</span>
            <strong style="color:${p.color}">${p.nickname}</strong>
            ${p.inJail ? '🚔' : ''}
            <div class="muted">${tileName} · ${ownedCount} əmlak</div>
          </div>
          <strong>${p.money} ₼</strong>
        </div>
      `;
    })
    .join('');

  // Çat
  const chatBox = el('chatMessages');
  chatBox.innerHTML = room.chat
    .map((m) => `<div class="chat-msg"><strong>${m.sender}:</strong> ${m.text} <span class="muted">${m.time}</span></div>`)
    .join('');
  chatBox.scrollTop = chatBox.scrollHeight;
}

// --- EVENT HANDLERS ---
const savedNick = localStorage.getItem('baku_monopoly_nick');
if (savedNick) el('nicknameInput').value = savedNick;

function doLogin() {
  const nickname = el('nicknameInput').value.trim();
  socket.emit('register_nickname', { nickname }, (res) => {
    if (res?.error) return showToast(res.error);
    myNickname = res.nickname;
    mySocketId = res.socketId;
    localStorage.setItem('baku_monopoly_nick', myNickname);
    el('myNicknameLabel').textContent = myNickname;
    showScreen('lobby');

    if (autoJoinRoomCode) {
      const code = autoJoinRoomCode;
      autoJoinRoomCode = '';
      socket.emit('join_room', { code }, (jRes) => {
        if (jRes?.error) showToast(jRes.error);
      });
    }
  });
}

el('enterBtn').addEventListener('click', doLogin);
el('nicknameInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') doLogin();
});

el('createRoomBtn').addEventListener('click', () => {
  socket.emit('create_room', {}, (res) => {
    if (res?.error) showToast(res.error);
  });
});

el('joinRoomBtn').addEventListener('click', () => {
  const code = el('joinCodeInput').value.trim();
  if (!code) return showToast('Otaq kodunu daxil et.');
  socket.emit('join_room', { code }, (res) => {
    if (res?.error) showToast(res.error);
  });
});

function sendInvite(targetNickname) {
  if (!targetNickname) return showToast('Nickname yaz.');
  socket.emit('invite_player', { targetNickname }, (res) => {
    if (res?.error) return showToast(res.error);
    showToast(`📩 ${res.target} otağa (${res.code}) dəvət olundu!`);
  });
}

el('quickInviteBtn').addEventListener('click', () => {
  sendInvite(el('quickInviteInput').value.trim());
  el('quickInviteInput').value = '';
});

el('roomInviteBtn').addEventListener('click', () => {
  sendInvite(el('roomInviteInput').value.trim());
  el('roomInviteInput').value = '';
});

el('copyLinkBtn').addEventListener('click', async () => {
  if (!currentRoom) return;
  const url = `${window.location.origin}/?room=${currentRoom.code}`;
  try {
    await navigator.clipboard.writeText(url);
    showToast(`🔗 Dəvət linki kopyalandı: ${currentRoom.code}`);
  } catch {
    showToast(`Otaq kodu: ${currentRoom.code}`);
  }
});

el('addBotBtn').addEventListener('click', () => {
  socket.emit('add_bot', {}, (res) => {
    if (res?.error) showToast(res.error);
  });
});

el('startGameBtn').addEventListener('click', () => {
  socket.emit('start_game', {}, (res) => {
    if (res?.error) showToast(res.error);
  });
});

function leaveRoom() {
  socket.emit('leave_room');
  currentRoom = null;
  renderLobby(null);
  showScreen('lobby');
}

el('leaveRoomBtn').addEventListener('click', leaveRoom);
el('exitGameBtn').addEventListener('click', leaveRoom);

el('rollBtn').addEventListener('click', () => {
  socket.emit('roll_dice', {}, (res) => res?.error && showToast(res.error));
});

el('payJailBtn').addEventListener('click', () => {
  socket.emit('pay_jail', {}, (res) => res?.error && showToast(res.error));
});

el('buyBtn').addEventListener('click', () => {
  socket.emit('buy_property', {}, (res) => res?.error && showToast(res.error));
});

el('endTurnBtn').addEventListener('click', () => {
  socket.emit('end_turn', {}, (res) => res?.error && showToast(res.error));
});

el('buildHouseBtn').addEventListener('click', () => {
  if (selectedTileId === null) return;
  socket.emit('build_house', { tileId: selectedTileId }, (res) => {
    if (res?.error) return showToast(res.error);
    el('tileModal').classList.add('hidden');
  });
});

el('closeTileModalBtn').addEventListener('click', () => {
  el('tileModal').classList.add('hidden');
});

function sendChat() {
  const input = el('chatInput');
  const text = input.value.trim();
  if (!text) return;
  socket.emit('room_chat', { text });
  input.value = '';
}

el('sendChatBtn').addEventListener('click', sendChat);
el('chatInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') sendChat();
});

// Dəvət modalı
el('acceptInviteBtn').addEventListener('click', () => {
  if (!pendingInviteCode) return;
  const code = pendingInviteCode;
  pendingInviteCode = null;
  el('inviteModal').classList.add('hidden');
  socket.emit('join_room', { code }, (res) => {
    if (res?.error) showToast(res.error);
  });
});

el('declineInviteBtn').addEventListener('click', () => {
  pendingInviteCode = null;
  el('inviteModal').classList.add('hidden');
});

// --- SOCKET LISTENERS ---
socket.on('online_users', (users) => {
  const others = users.filter((u) => u.nickname !== myNickname);
  el('onlineCount').textContent = users.length;

  if (others.length === 0) {
    el('onlineUsersList').innerHTML =
      '<div class="muted">Hazırda başqa onlayn oyunçu yoxdur. Dostuna linki göndər!</div>';
    return;
  }

  el('onlineUsersList').innerHTML = others
    .map(
      (u) => `
      <div class="online-row">
        <div>
          <strong>${u.nickname}</strong>
          <div class="muted">${u.inRoom ? 'Otaqdadır' : 'Lobbidədir'}</div>
        </div>
        <button class="btn btn-accent btn-sm" data-invite="${u.nickname}">Dəvət et</button>
      </div>
    `
    )
    .join('');

  el('onlineUsersList').querySelectorAll('[data-invite]').forEach((btn) => {
    btn.addEventListener('click', () => sendInvite(btn.dataset.invite));
  });
});

socket.on('room_invite', ({ fromNickname, roomCode }) => {
  pendingInviteCode = roomCode;
  el('inviteText').textContent = `${fromNickname} səni ${roomCode} otağına dəvət etdi!`;
  el('inviteModal').classList.remove('hidden');
});

socket.on('room_state', (room) => {
  currentRoom = room;
  if (room.status === 'lobby') {
    showScreen('lobby');
    renderLobby(room);
  } else {
    showScreen('game');
    renderGame(room);
  }
});
