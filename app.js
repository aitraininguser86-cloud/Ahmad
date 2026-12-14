import { BOARD_TILES } from '/shared/boardData.js';

const socket = io();

let mySocketId = null;
let myNickname = '';
let currentRoom = null;
let pendingInviteCode = null;
let selectedTileId = null;
let is3DView = true;
let cardsFilter = 'mine'; // 'mine' | 'all'
let lastRenderedDiceKey = '';
let lastTopLogText = '';
let lastShownCardId = '';

function openGiftBoxPrompt(cardType) {
  const modal = el('giftCardModal');
  const box = el('giftCardBox');
  const isChest = cardType === 'chest';

  box.classList.toggle('type-chest', isChest);
  el('giftBadge').textContent = isChest ? '🎁 İCMA SANDIĞI' : '❓ ŞANS KARTI';
  el('giftEmoji').textContent = isChest ? '🎁' : '🎁';
  el('giftTapHint').textContent = isChest
    ? 'İcma Sandığını açmaq üçün qutuya kliklə!'
    : 'Şans kartını açmaq üçün hədiyyə qutusuna kliklə!';

  el('giftBoxClickArea').classList.remove('hidden');
  el('giftRevealArea').classList.add('hidden');
  modal.classList.remove('hidden');
}

function showGiftCardReveal(card) {
  const modal = el('giftCardModal');
  const box = el('giftCardBox');
  const isChest = card.type === 'chest';

  box.classList.toggle('type-chest', isChest);
  el('giftBadge').textContent = isChest ? '🎁 İCMA SANDIĞI AÇILDI!' : '✨ ŞANS KARTI AÇILDI!';
  el('giftPlayerName').textContent = `👤 ${card.playerNickname}`;
  el('giftCardText').textContent = card.text;

  el('giftBoxClickArea').classList.add('hidden');
  el('giftRevealArea').classList.remove('hidden');
  modal.classList.remove('hidden');
}

function triggerJailOverlay(message) {
  const overlay = el('jailOverlay');
  if (!overlay) return;
  const sub = el('jailOverlayText');
  if (sub) sub.textContent = message.replace('🚔 ', '');
  overlay.classList.remove('hidden');
  overlay.style.animation = 'none';
  void overlay.offsetWidth;
  overlay.style.animation = '';
  clearTimeout(overlay._timer);
  overlay._timer = setTimeout(() => overlay.classList.add('hidden'), 3050);
}

const urlParams = new URLSearchParams(window.location.search);
let autoJoinRoomCode = urlParams.get('room') || '';

const el = (id) => document.getElementById(id);

const PIP_MAP = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

function renderDiePips(dieEl, value, animate = false) {
  const pips = PIP_MAP[value] || [4];
  let html = '';
  for (let i = 0; i < 9; i++) {
    html += pips.includes(i) ? '<span class="pip"></span>' : '<span></span>';
  }
  dieEl.innerHTML = html;

  if (animate) {
    dieEl.classList.remove('rolling');
    void dieEl.offsetWidth;
    dieEl.classList.add('rolling');
  }
}

function getTileIcon(tile) {
  if (tile.type === 'start') return '🚩';
  if (tile.type === 'jail') return '🚔';
  if (tile.type === 'parking') return '🅿️';
  if (tile.type === 'go_to_jail') return '👮';
  if (tile.type === 'metro') return '🚇';
  if (tile.type === 'chance') return '❓';
  if (tile.type === 'chest') return '🎁';
  if (tile.type === 'tax') return '💎';
  if (tile.id === 12) return '💡';
  if (tile.id === 28) return '💧';
  return '';
}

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

function getTileGridPos(tileId) {
  if (tileId >= 0 && tileId <= 10) return { row: 11, col: 11 - tileId };
  if (tileId >= 11 && tileId <= 20) return { row: 11 - (tileId - 10), col: 1 };
  if (tileId >= 21 && tileId <= 30) return { row: 1, col: 1 + (tileId - 20) };
  return { row: 1 + (tileId - 30), col: 11 };
}

function ownsFullGroupClient(room, playerId, group) {
  if (!group) return false;
  const groupTiles = BOARD_TILES.filter((t) => t.group === group);
  return groupTiles.every((t) => room.properties[t.id]?.ownerId === playerId);
}

function buildBoardTilesOnce() {
  const board = el('monopolyBoard');
  if (board.dataset.built) return;
  board.dataset.built = '1';

  for (const tile of BOARD_TILES) {
    const { row, col } = getTileGridPos(tile.id);
    const div = document.createElement('div');
    div.className = 'tile';
    if ([0, 10, 20, 30].includes(tile.id)) {
      div.classList.add('corner');
    } else if (tile.id > 0 && tile.id < 10) {
      div.classList.add('side-bottom');
    } else if (tile.id > 10 && tile.id < 20) {
      div.classList.add('side-left');
    } else if (tile.id > 20 && tile.id < 30) {
      div.classList.add('side-top');
    } else if (tile.id > 30 && tile.id < 40) {
      div.classList.add('side-right');
    }
    div.style.gridRow = row;
    div.style.gridColumn = col;
    div.dataset.tileId = tile.id;

    const icon = getTileIcon(tile);

    div.innerHTML = `
      <div class="tile-owner-bar" id="owner-${tile.id}"></div>
      <div class="tile-owner-tag hidden" id="ownertag-${tile.id}"></div>
      ${
        tile.color
          ? `<div class="tile-color" style="background:${tile.color}"><span class="tile-houses" id="houses-${tile.id}"></span></div>`
          : `<div class="tile-houses" id="houses-${tile.id}"></div>`
      }
      ${icon ? `<div class="tile-icon">${icon}</div>` : ''}
      <div class="tile-name">${tile.name}</div>
      ${tile.price ? `<div class="tile-price">${tile.price} ₼</div>` : ''}
      ${tile.amount ? `<div class="tile-price">-${tile.amount} ₼</div>` : ''}
      <div class="tile-tokens" id="tokens-${tile.id}"></div>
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

  const headerColor =
    tile.color ||
    (tile.type === 'metro' ? '#0f172a' : tile.type === 'utility' ? '#0284c7' : '#334155');
  el('tileDetailBar').style.background = headerColor;
  el('tileDetailName').textContent = tile.name;

  const lines = [];
  if (tile.price) lines.push(`💰 Alış qiyməti: <strong>${tile.price} ₼</strong>`);
  if (tile.type === 'property') {
    lines.push(`🏠 Ev / Otel qiyməti: <strong>${tile.houseCost} ₼</strong>`);
    lines.push(`💵 Əsas kirayə: <strong>${tile.rent[0]} ₼</strong> (tam rəngdə ${tile.rent[0] * 2} ₼)`);
    lines.push(`🏠 1–4 Ev: ${tile.rent[1]} / ${tile.rent[2]} / ${tile.rent[3]} / ${tile.rent[4]} ₼`);
    lines.push(`🏨 Otel kirayəsi: <strong>${tile.rent[5]} ₼</strong>`);
  } else if (tile.type === 'metro') {
    lines.push(`🚇 1 / 2 / 3 / 4 metro: <strong>25 / 50 / 100 / 200 ₼</strong>`);
  } else if (tile.type === 'utility') {
    lines.push(`⚡ 1 kommunal: zər × 4 | 2 kommunal: zər × 10`);
  } else if (tile.amount) {
    lines.push(`💎 Vergi: <strong>${tile.amount} ₼</strong>`);
  } else if (tile.desc) {
    lines.push(`ℹ️ ${tile.desc}`);
  }

  if (prop) {
    const owner = currentRoom.players.find((p) => p.id === prop.ownerId);
    lines.push(`👤 Sahibi: <strong>${owner?.nickname || 'Naməlum'}</strong>`);
    if (tile.type === 'property') {
      lines.push(`🏗️ Tikili: <strong>${prop.houses === 5 ? 'Otel 🏨' : `${prop.houses} ev`}</strong>`);
    }
  } else if (tile.price) {
    lines.push(`🏷️ Status: <strong>Satışdadır</strong>`);
  }

  el('tileDetailBody').innerHTML = lines.map((l) => `<div>${l}</div>`).join('');

  const curPlayer = currentRoom.players[currentRoom.currentTurnIndex];
  const canBuild =
    currentRoom.status === 'playing' &&
    curPlayer?.id === mySocketId &&
    tile.type === 'property' &&
    prop?.ownerId === mySocketId &&
    prop.houses < 5 &&
    ownsFullGroupClient(currentRoom, mySocketId, tile.group);

  const buildBtn = el('buildHouseBtn');
  buildBtn.classList.toggle('hidden', !canBuild);
  if (canBuild) {
    buildBtn.textContent = `🏗️ ${prop.houses === 4 ? 'Otel tik' : 'Ev tik'} (${tile.houseCost} ₼)`;
  }

  el('tileModal').classList.remove('hidden');
}

function renderMyDeedCards(room) {
  const container = el('myDeedCards');
  const allOwned = Object.entries(room.properties)
    .map(([tileId, prop]) => ({
      tile: BOARD_TILES[Number(tileId)],
      prop,
      owner: room.players.find((p) => p.id === prop.ownerId),
    }))
    .sort((a, b) => a.tile.id - b.tile.id);

  const myProps = allOwned.filter((x) => x.prop.ownerId === mySocketId);
  el('myCardsCount').textContent = myProps.length;

  const listToShow = cardsFilter === 'all' ? allOwned : myProps;

  const filterHtml = `
    <div class="cards-filter-bar" style="grid-column: 1 / -1;">
      <button class="filter-pill ${cardsFilter === 'mine' ? 'active' : ''}" data-cfilter="mine">🃏 Mənim (${myProps.length})</button>
      <button class="filter-pill ${cardsFilter === 'all' ? 'active' : ''}" data-cfilter="all">🌍 Hamısı (${allOwned.length})</button>
    </div>
  `;

  if (listToShow.length === 0) {
    container.innerHTML =
      filterHtml +
      `<div class="empty-cards">🃏 ${
        cardsFilter === 'mine'
          ? 'Hələ əmlak almamısan.<br/>Zər at və Bakı küçələrini topla!'
          : 'Hələ heç kim əmlak almayıb.'
      }</div>`;
    bindCardFilterButtons(room);
    return;
  }

  const curPlayer = room.players[room.currentTurnIndex];
  const isMyTurn = curPlayer?.id === mySocketId && room.status === 'playing';

  const cardsHtml = listToShow
    .map(({ tile, prop, owner }) => {
      const headBg =
        tile.color || (tile.type === 'metro' ? '#0f172a' : '#0284c7');
      const isMine = prop.ownerId === mySocketId;
      const fullSet = tile.type === 'property' && ownsFullGroupClient(room, prop.ownerId, tile.group);

      let currentRentText = '';
      if (tile.type === 'property') {
        const rentVal =
          prop.houses > 0
            ? tile.rent[prop.houses]
            : fullSet
            ? tile.rent[0] * 2
            : tile.rent[0];
        currentRentText = `${rentVal} ₼`;
      } else if (tile.type === 'metro') {
        const mCount = allOwned.filter(
          (x) => x.prop.ownerId === prop.ownerId && x.tile.type === 'metro'
        ).length;
        currentRentText = `${tile.rent[Math.max(0, mCount - 1)]} ₼`;
      } else {
        const uCount = allOwned.filter(
          (x) => x.prop.ownerId === prop.ownerId && x.tile.type === 'utility'
        ).length;
        currentRentText = uCount >= 2 ? 'Zər × 10' : 'Zər × 4';
      }

      const houseLabel =
        tile.type === 'property'
          ? prop.houses === 5
            ? '🏨 Otel'
            : prop.houses > 0
            ? `🏠 ×${prop.houses}`
            : fullSet
            ? 'Tam dəst ✓'
            : '0 ev'
          : tile.type === 'metro'
          ? '🚇 Metro'
          : '⚡ Kommunal';

      const canBuildHere = isMine && isMyTurn && fullSet && prop.houses < 5;

      return `
        <div class="deed-card" data-card-tile="${tile.id}">
          <div class="deed-card-head" style="background:${headBg}">${tile.name}</div>
          <div class="deed-card-body">
            <div class="deed-owner-pill" style="background:${owner?.color || '#475569'}">
              ${owner?.token || '👤'} ${owner?.nickname || 'Naməlum'}
            </div>
            <div class="deed-row"><span>Kirayə:</span><strong>${currentRentText}</strong></div>
            <div class="deed-row"><span>Tikili:</span><strong>${houseLabel}</strong></div>
            ${
              canBuildHere
                ? `<button class="deed-build-btn" data-build-tile="${tile.id}">🏗️ ${prop.houses === 4 ? 'Otel' : 'Ev'} tik (${tile.houseCost} ₼)</button>`
                : ''
            }
          </div>
        </div>
      `;
    })
    .join('');

  container.innerHTML = filterHtml + cardsHtml;
  bindCardFilterButtons(room);

  container.querySelectorAll('[data-card-tile]').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('[data-build-tile]')) return;
      openTileDetail(Number(card.dataset.cardTile));
    });
  });

  container.querySelectorAll('[data-build-tile]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const tileId = Number(btn.dataset.buildTile);
      socket.emit('build_house', { tileId }, (res) => {
        if (res?.error) showToast(res.error);
      });
    });
  });
}

function bindCardFilterButtons(room) {
  document.querySelectorAll('[data-cfilter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      cardsFilter = btn.dataset.cfilter;
      renderMyDeedCards(room);
    });
  });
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

  // 3D Zərlər
  const diceKey = `${room.lastDice[0]}-${room.lastDice[1]}-${room.logs[0] || ''}`;
  const shouldAnimate = Boolean(lastRenderedDiceKey && lastRenderedDiceKey !== diceKey && room.logs[0]?.includes('🎲'));
  lastRenderedDiceKey = diceKey;
  renderDiePips(el('die1'), room.lastDice[0], shouldAnimate);
  renderDiePips(el('die2'), room.lastDice[1], shouldAnimate);

  // Böyük mərkəzi məlumatlandırma xanası (son 4 hadisə)
  const topLog = room.logs[0] || '🎲 Oyun başladı! Zər atmaq üçün düyməyə bas.';
  if (el('lastEventBanner')) el('lastEventBanner').textContent = topLog;
  if (el('recentEventsList')) {
    el('recentEventsList').innerHTML = room.logs
      .slice(1, 4)
      .map((l) => `<div class="recent-event-line">${l}</div>`)
      .join('');
  }

  const feedBox = el('centerFeedBox');
  if (feedBox) {
    feedBox.classList.toggle('highlight-build', topLog.startsWith('🏗️'));
    feedBox.classList.toggle('highlight-jail', topLog.startsWith('🚔'));
  }

  // Yeni həbsxana hadisəsi baş veribsə 3 saniyəlik türmə ekranı göstər
  if (topLog !== lastTopLogText) {
    lastTopLogText = topLog;
    if (topLog.includes('Həbsxanaya göndərildi')) {
      triggerJailOverlay(topLog);
    }
  }

  // Xanaları yenilə
  for (const tile of BOARD_TILES) {
    const tokensEl = el(`tokens-${tile.id}`);
    const housesEl = el(`houses-${tile.id}`);
    const ownerEl = el(`owner-${tile.id}`);

    const here = room.players.filter((p) => !p.bankrupt && p.position === tile.id);
    tokensEl.innerHTML = here
      .map((p) => {
        const isActive = p.id === currentPlayer?.id && room.status === 'playing';
        return `<span class="pawn-3d ${isActive ? 'active-pawn' : ''}" style="background:${p.color}" title="${p.nickname}">${p.token}</span>`;
      })
      .join('');

    const prop = room.properties[tile.id];
    const ownerTagEl = el(`ownertag-${tile.id}`);
    if (prop) {
      const owner = room.players.find((p) => p.id === prop.ownerId);
      ownerEl.style.borderColor = owner?.color || '#fff';

      ownerTagEl.textContent = owner?.nickname || '';
      ownerTagEl.style.background = owner?.color || '#334155';
      ownerTagEl.classList.remove('hidden');

      if (prop.houses === 5) {
        housesEl.textContent = '🏨 OTEL';
        housesEl.classList.add('is-hotel');
      } else if (prop.houses > 0) {
        housesEl.textContent = `🏠×${prop.houses}`;
        housesEl.classList.remove('is-hotel');
      } else {
        housesEl.textContent = '';
        housesEl.classList.remove('is-hotel');
      }
    } else {
      ownerEl.style.borderColor = 'transparent';
      ownerTagEl.textContent = '';
      ownerTagEl.classList.add('hidden');
      housesEl.textContent = '';
      housesEl.classList.remove('is-hotel');
    }
  }

  // Düymələr
  el('rollBtn').classList.toggle('hidden', !(isMyTurn && room.turnPhase === 'roll'));

  const showDrawCard = isMyTurn && room.turnPhase === 'draw_card' && Boolean(room.pendingCardType);
  const drawBtn = el('drawCardBtn');
  if (drawBtn) {
    drawBtn.classList.toggle('hidden', !showDrawCard);
    if (showDrawCard) {
      drawBtn.textContent =
        room.pendingCardType === 'chest' ? '🎁 İcma Sandığını Aç!' : '🎁 Şans Kartını Aç!';
    }
  }

  // Öz növbəmdə Şans / İcma Sandığına düşmüşəmsə, hədiyyə qutusunu ekrana çıxar
  if (showDrawCard) {
    openGiftBoxPrompt(room.pendingCardType);
  }

  // Yeni kart açılıbsa, hamıya açılan hədiyyə kartını göstər
  if (room.lastDrawnCard && room.lastDrawnCard.id !== lastShownCardId) {
    lastShownCardId = room.lastDrawnCard.id;
    showGiftCardReveal(room.lastDrawnCard);
  }

  el('payJailBtn').classList.toggle(
    'hidden',
    !(isMyTurn && room.turnPhase === 'roll' && currentPlayer?.inJail && currentPlayer.money >= 50)
  );

  const showBuy = isMyTurn && room.turnPhase === 'action' && room.pendingTileId !== null;
  const buyBtn = el('buyBtn');
  buyBtn.classList.toggle('hidden', !showBuy);
  if (showBuy) {
    const t = BOARD_TILES[room.pendingTileId];
    buyBtn.textContent = `🏠 Al: ${t.name} (${t.price} ₼)`;
  }

  el('endTurnBtn').classList.toggle(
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

  // Sağ panel: Oyunçular (və aldıqları yerlər)
  el('gamePlayersList').innerHTML = room.players
    .map((p, idx) => {
      const ownedTiles = Object.entries(room.properties)
        .filter(([, pr]) => pr.ownerId === p.id)
        .map(([tid, pr]) => ({ tile: BOARD_TILES[Number(tid)], houses: pr.houses }));
      const tileName = BOARD_TILES[p.position]?.name || '';
      const propsHtml = ownedTiles.length
        ? `<div class="player-props-tags">${ownedTiles
            .map(({ tile, houses }) => {
              const bg = tile.color || (tile.type === 'metro' ? '#0f172a' : '#0284c7');
              const hBadge = houses === 5 ? ' 🏨' : houses > 0 ? ` 🏠×${houses}` : '';
              return `<span class="mini-prop-tag" style="background:${bg}">${tile.name}${hBadge}</span>`;
            })
            .join('')}</div>`
        : '';

      return `
        <div class="player-row ${idx === room.currentTurnIndex ? 'active-turn' : ''} ${p.bankrupt ? 'bankrupt' : ''}" style="flex-direction:column; align-items:stretch;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
            <div>
              <span>${p.token}</span>
              <strong style="color:${p.color}">${p.nickname}</strong>
              ${p.id === mySocketId ? '<span class="muted">(Sən)</span>' : ''}
              ${p.inJail ? '🚔' : ''}
              <div class="muted">${tileName} · ${ownedTiles.length} kart</div>
            </div>
            <span class="player-money">${p.money} ₼</span>
          </div>
          ${propsHtml}
        </div>
      `;
    })
    .join('');

  // Sağ panel: Mənim Kartlarım
  renderMyDeedCards(room);

  // Sağ panel: Tarixçə
  el('gameLogs').innerHTML = room.logs
    .map((l) => `<div class="log-item">${l}</div>`)
    .join('');

  // Sağ panel: Çat
  const chatBox = el('chatMessages');
  chatBox.innerHTML = room.chat
    .map((m) => `<div class="chat-msg"><strong>${m.sender}:</strong> ${m.text} <span class="muted">${m.time}</span></div>`)
    .join('');
  chatBox.scrollTop = chatBox.scrollHeight;
}

// --- TAB SWITCHING ---
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.tab;
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.tab-content').forEach((c) => {
      c.classList.toggle('hidden', c.id !== `tab-${tab}`);
    });
  });
});

// --- 3D / 2D TOGGLE ---
el('toggle3DBtn').addEventListener('click', () => {
  is3DView = !is3DView;
  el('board3DWrapper').classList.toggle('view-3d', is3DView);
  el('toggle3DBtn').textContent = is3DView ? '🎥 3D: Açıq' : '🎥 3D: Bağlı';
});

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
  socket.emit('create_room', {}, (res) => res?.error && showToast(res.error));
});

el('joinRoomBtn').addEventListener('click', () => {
  const code = el('joinCodeInput').value.trim();
  if (!code) return showToast('Otaq kodunu daxil et.');
  socket.emit('join_room', { code }, (res) => res?.error && showToast(res.error));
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
  socket.emit('add_bot', {}, (res) => res?.error && showToast(res.error));
});

el('startGameBtn').addEventListener('click', () => {
  socket.emit('start_game', {}, (res) => res?.error && showToast(res.error));
});

function leaveRoom() {
  socket.emit('leave_room');
  currentRoom = null;
  lastRenderedDiceKey = '';
  renderLobby(null);
  showScreen('lobby');
}

el('leaveRoomBtn').addEventListener('click', leaveRoom);
el('exitGameBtn').addEventListener('click', leaveRoom);

el('rollBtn').addEventListener('click', () => {
  socket.emit('roll_dice', {}, (res) => res?.error && showToast(res.error));
});

function doDrawCard() {
  socket.emit('draw_card', {}, (res) => res?.error && showToast(res.error));
}

if (el('drawCardBtn')) {
  el('drawCardBtn').addEventListener('click', doDrawCard);
}
if (el('giftBoxClickArea')) {
  el('giftBoxClickArea').addEventListener('click', doDrawCard);
}
if (el('closeGiftModalBtn')) {
  el('closeGiftModalBtn').addEventListener('click', () => {
    el('giftCardModal').classList.add('hidden');
  });
}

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

el('acceptInviteBtn').addEventListener('click', () => {
  if (!pendingInviteCode) return;
  const code = pendingInviteCode;
  pendingInviteCode = null;
  el('inviteModal').classList.add('hidden');
  socket.emit('join_room', { code }, (res) => res?.error && showToast(res.error));
});

el('declineInviteBtn').addEventListener('click', () => {
  pendingInviteCode = null;
  el('inviteModal').classList.add('hidden');
});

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

socket.on('disconnect', () => {
  showToast('⚠️ Serverlə əlaqə kəsildi, yenidən qoşulur...');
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
