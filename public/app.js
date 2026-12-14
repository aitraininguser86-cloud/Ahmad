import { BOARD_TILES } from '/shared/boardData.js';

const socket = io();

let mySocketId = null;
let myNickname = '';
let currentRoom = null;
let pendingInviteCode = null;
let pendingPasswordRoomCode = null;
let selectedTileId = null;
let is3DView = true;
let soundEnabled = true;
let inspectedPlayerId = null; // null = öz kartlarım, başqa oyunçunun id-si = onun kartları
let lastRenderedDiceKey = '';
let lastTopLogText = '';
let lastShownCardId = '';
let lastWheelSpinId = '';
let currentWheelDeg = 0;

let audioCtx = null;
function playSound(kind) {
  if (!soundEnabled) return;
  try {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    if (!audioCtx) audioCtx = new AudioCtor();
    if (audioCtx.state === 'suspended') audioCtx.resume();

    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);

    if (kind === 'dice') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(240, now);
      osc.frequency.exponentialRampToValueAtTime(520, now + 0.08);
      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.start(now);
      osc.stop(now + 0.14);
    } else if (kind === 'buy' || kind === 'build') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523, now);
      osc.frequency.setValueAtTime(659, now + 0.07);
      osc.frequency.setValueAtTime(784, now + 0.14);
      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      osc.start(now);
      osc.stop(now + 0.28);
    } else if (kind === 'jail') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(420, now);
      osc.frequency.linearRampToValueAtTime(220, now + 0.35);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
      osc.start(now);
      osc.stop(now + 0.4);
    } else if (kind === 'gift') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587, now);
      osc.frequency.setValueAtTime(880, now + 0.09);
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
      osc.start(now);
      osc.stop(now + 0.25);
    } else if (kind === 'win') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(523, now);
      osc.frequency.setValueAtTime(659, now + 0.1);
      osc.frequency.setValueAtTime(784, now + 0.2);
      osc.frequency.setValueAtTime(1046, now + 0.3);
      gain.gain.setValueAtTime(0.16, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
      osc.start(now);
      osc.stop(now + 0.55);
    }
  } catch {
    // ignore audio errors
  }
}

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
  if (tile.price) {
    const mVal = Math.floor(tile.price / 2);
    lines.push(`💰 Alış qiyməti: <strong>${tile.price} ₼</strong>`);
    lines.push(`🏦 Girov dəyəri: <strong>${mVal} ₼</strong>`);
  }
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
    if (prop.mortgaged) {
      lines.push(`🔒 Status: <strong style="color:#dc2626">GİROVDA (kirayə yığılmır)</strong>`);
    } else if (tile.type === 'property') {
      lines.push(`🏗️ Tikili: <strong>${prop.houses === 5 ? 'Otel 🏨' : `${prop.houses} ev`}</strong>`);
    }
  } else if (tile.price) {
    lines.push(`🏷️ Status: <strong>Satışdadır</strong>`);
  }

  el('tileDetailBody').innerHTML = lines.map((l) => `<div>${l}</div>`).join('');

  const curPlayer = currentRoom.players[currentRoom.currentTurnIndex];
  const isMyTurn = currentRoom.status === 'playing' && curPlayer?.id === mySocketId;
  const isMyProp = prop?.ownerId === mySocketId;
  const mVal = tile.price ? Math.floor(tile.price / 2) : 0;

  const canBuild =
    isMyTurn &&
    isMyProp &&
    !prop.mortgaged &&
    tile.type === 'property' &&
    prop.houses < 5 &&
    ownsFullGroupClient(currentRoom, mySocketId, tile.group);

  const buildBtn = el('buildHouseBtn');
  buildBtn.classList.toggle('hidden', !canBuild);
  if (canBuild) {
    buildBtn.textContent = `🏗️ ${prop.houses === 4 ? 'Otel tik' : 'Ev tik'} (${tile.houseCost} ₼)`;
  }

  const canMortgage =
    (isMyTurn || currentRoom.pendingDebt?.debtorId === mySocketId) &&
    isMyProp &&
    !prop.mortgaged;
  const mortgageBtn = el('mortgageTileBtn');
  if (mortgageBtn) {
    mortgageBtn.classList.toggle('hidden', !canMortgage);
    if (canMortgage) mortgageBtn.textContent = `🏦 Girov qoy (+${mVal} ₼)`;
  }

  const canRedeem = isMyTurn && isMyProp && prop.mortgaged;
  const redeemBtn = el('redeemTileBtn');
  if (redeemBtn) {
    redeemBtn.classList.toggle('hidden', !canRedeem);
    if (canRedeem) redeemBtn.textContent = `🔓 Girovdan çıxar (-${mVal} ₼)`;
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

  const targetId = inspectedPlayerId || mySocketId;
  const targetPlayer = room.players.find((p) => p.id === targetId);
  const isInspectingOther = Boolean(inspectedPlayerId && inspectedPlayerId !== mySocketId && targetPlayer);

  const listToShow = allOwned.filter((x) => x.prop.ownerId === targetId);

  const bannerHtml = isInspectingOther
    ? `
      <div class="inspect-banner">
        <span>👁️ <strong>${targetPlayer.token} ${targetPlayer.nickname}</strong> — ${listToShow.length} kart (${targetPlayer.money} ₼)</span>
        <button class="btn btn-ghost btn-sm" id="backToMyCardsBtn">← Öz kartlarım</button>
      </div>
    `
    : '';

  if (listToShow.length === 0) {
    container.innerHTML =
      bannerHtml +
      `<div class="empty-cards" style="width:100%">🃏 ${
        isInspectingOther
          ? `${targetPlayer.nickname} hələ əmlak almayıb.`
          : 'Hələ əmlak almamısan.<br/>Zər at və Bakı küçələrini topla!'
      }</div>`;
    if (el('backToMyCardsBtn')) {
      el('backToMyCardsBtn').addEventListener('click', () => {
        inspectedPlayerId = null;
        renderGame(room);
      });
    }
    return;
  }

  const curPlayer = room.players[room.currentTurnIndex];
  const isMyTurn = curPlayer?.id === mySocketId && room.status === 'playing';

  const GROUP_LABELS = {
    brown: 'Qəhvəyi',
    lightblue: 'Açıq Mavi',
    pink: 'Çəhrayı',
    orange: 'Narıncı',
    red: 'Qırmızı',
    yellow: 'Sarı',
    green: 'Yaşıl',
    darkblue: 'Tünd Göy',
    metro: '🚇 Metro',
    utility: '⚡ Kommunal',
  };

  const groupsMap = new Map();
  for (const item of listToShow) {
    const key = item.tile.group || item.tile.type;
    if (!groupsMap.has(key)) groupsMap.set(key, []);
    groupsMap.get(key).push(item);
  }

  const renderSingleCard = ({ tile, prop }) => {
    const headBg = tile.color || (tile.type === 'metro' ? '#0f172a' : '#0284c7');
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

    const mVal = Math.floor(tile.price / 2);
    const houseLabel = prop.mortgaged
      ? '🔒 GİROVDA'
      : tile.type === 'property'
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

    const canBuildHere = isMine && isMyTurn && !prop.mortgaged && fullSet && prop.houses < 5;
    const canIssueShareHere =
      isMine &&
      isMyTurn &&
      !prop.mortgaged &&
      fullSet &&
      !(room.shares || []).some((s) => s.tileId === tile.id);
    const canMortgageHere =
      isMine && !prop.mortgaged && (isMyTurn || room.pendingDebt?.debtorId === mySocketId);
    const canRedeemHere = isMine && isMyTurn && prop.mortgaged;

    return `
      <div class="deed-card ${prop.mortgaged ? 'is-mortgaged' : ''}" data-card-tile="${tile.id}">
        <div class="deed-card-head" style="background:${headBg}">${tile.name}</div>
        <div class="deed-card-body">
          <div class="deed-row"><span>Kirayə:</span><strong>${prop.mortgaged ? '0 ₼' : currentRentText}</strong></div>
          <div class="deed-row"><span>Girov:</span><strong>${mVal} ₼</strong></div>
          <div class="deed-row"><span>Status:</span><strong>${houseLabel}</strong></div>
          ${
            canBuildHere
              ? `<button class="deed-build-btn" data-build-tile="${tile.id}">🏗️ ${prop.houses === 4 ? 'Otel' : 'Ev'} tik (${tile.houseCost} ₼)</button>`
              : ''
          }
          ${
            canIssueShareHere
              ? `<button class="deed-share-btn" data-share-tile="${tile.id}">📈 Səhm burax (${Math.floor(tile.price * 0.5)} ₼)</button>`
              : ''
          }
          ${
            canMortgageHere
              ? `<button class="deed-mortgage-btn" data-mortgage-tile="${tile.id}">🏦 Girov (+${mVal} ₼)</button>`
              : ''
          }
          ${
            canRedeemHere
              ? `<button class="deed-redeem-btn" data-redeem-tile="${tile.id}">🔓 Çıxar (-${mVal} ₼)</button>`
              : ''
          }
        </div>
      </div>
    `;
  };

  const groupsHtml = Array.from(groupsMap.entries())
    .map(([groupKey, items]) => {
      const dotColor = items[0].tile.color || (groupKey === 'metro' ? '#0f172a' : '#0284c7');
      const stackClass = `stack-${Math.min(items.length, 4)}`;
      return `
        <div class="card-stack-wrap">
          <div class="card-stack-label">
            <span class="card-fan-dot" style="background:${dotColor}"></span>
            <span>${GROUP_LABELS[groupKey] || groupKey} (${items.length})</span>
          </div>
          <div class="card-stack ${stackClass}">
            ${items.map(renderSingleCard).join('')}
          </div>
        </div>
      `;
    })
    .join('');

  container.innerHTML = bannerHtml + groupsHtml;

  if (el('backToMyCardsBtn')) {
    el('backToMyCardsBtn').addEventListener('click', () => {
      inspectedPlayerId = null;
      renderGame(room);
    });
  }

  container.querySelectorAll('[data-card-tile]').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      openTileDetail(Number(card.dataset.cardTile));
    });
  });

  container.querySelectorAll('[data-build-tile]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      socket.emit('build_house', { tileId: Number(btn.dataset.buildTile) }, (res) => {
        if (res?.error) showToast(res.error);
      });
    });
  });

  container.querySelectorAll('[data-mortgage-tile]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      socket.emit('mortgage_property', { tileId: Number(btn.dataset.mortgageTile) }, (res) => {
        if (res?.error) showToast(res.error);
      });
    });
  });

  container.querySelectorAll('[data-redeem-tile]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      socket.emit('redeem_property', { tileId: Number(btn.dataset.redeemTile) }, (res) => {
        if (res?.error) showToast(res.error);
      });
    });
  });

  container.querySelectorAll('[data-share-tile]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      socket.emit('issue_share', { tileId: Number(btn.dataset.shareTile) }, (res) => {
        if (res?.error) showToast(res.error);
      });
    });
  });
}

function renderSharesMarket(room) {
  const box = el('sharesMarketList');
  if (!box) return;
  const shares = room.shares || [];
  if (el('sharesCount')) el('sharesCount').textContent = shares.length;

  if (shares.length === 0) {
    box.innerHTML =
      '<div class="muted" style="text-align:center; padding:18px;">📈 Birjada hələ səhm yoxdur.<br/>Tam rəng dəsti yığan oyunçu səhm buraxa bilər (25% dividend)!</div>';
    return;
  }

  box.innerHTML = shares
    .map((s) => {
      const canBuy = !s.holderId && s.issuerId !== mySocketId && room.status === 'playing';
      return `
        <div class="share-row">
          <div>
            <div><span class="card-fan-dot" style="background:${s.tileColor}"></span> <strong>${s.tileName}</strong> (25% dividend)</div>
            <div class="muted">Buraxan: ${s.issuerName} · ${s.holderId ? `Sahib: ${s.holderName}` : `Qiymət: ${s.price} ₼`}</div>
          </div>
          ${
            canBuy
              ? `<button class="btn btn-primary btn-sm" data-buy-share="${s.id}">Al (${s.price} ₼)</button>`
              : `<span class="muted">${s.holderId ? 'Satılıb' : 'Sənin'}</span>`
          }
        </div>
      `;
    })
    .join('');

  box.querySelectorAll('[data-buy-share]').forEach((btn) => {
    btn.addEventListener('click', () => {
      socket.emit('buy_share', { shareId: btn.dataset.buyShare }, (res) => {
        if (res?.error) showToast(res.error);
      });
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
  if (el('roomMaxPlayers')) el('roomMaxPlayers').textContent = room.maxPlayers || 4;
  if (el('roomLockBadge')) {
    el('roomLockBadge').textContent = room.hasPassword ? '· 🔒 Parollu' : '· 🌐 Açıq';
  }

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

  const speedEl = el('speedDie');
  if (speedEl) {
    const showSpeed = Boolean(room.options?.speedDice);
    speedEl.classList.toggle('hidden', !showSpeed);
    if (showSpeed) {
      speedEl.textContent = room.lastSpeedDie || '⚡';
      if (shouldAnimate) {
        speedEl.classList.remove('rolling');
        void speedEl.offsetWidth;
        speedEl.classList.add('rolling');
      }
    }
  }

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

  // Yeni hadisələrə uyğun səs və animasiyalar
  if (topLog !== lastTopLogText) {
    lastTopLogText = topLog;
    if (topLog.includes('Həbsxanaya göndərildi')) {
      playSound('jail');
      triggerJailOverlay(topLog);
    } else if (topLog.startsWith('🎲')) {
      playSound('dice');
    } else if (topLog.startsWith('🏠') || topLog.startsWith('🏗️')) {
      playSound('build');
    } else if (topLog.startsWith('🏆')) {
      playSound('win');
    }
  }

  if (el('parkingPotChip')) {
    el('parkingPotChip').textContent = `🅿️ Fondu: ${room.parkingPot || 0} ₼`;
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
    const tileDiv = document.querySelector(`.tile[data-tile-id="${tile.id}"]`);
    if (prop) {
      const owner = room.players.find((p) => p.id === prop.ownerId);
      ownerEl.style.borderColor = prop.mortgaged ? '#ef4444' : owner?.color || '#fff';
      tileDiv?.classList.toggle('is-mortgaged', Boolean(prop.mortgaged));

      ownerTagEl.textContent = prop.mortgaged
        ? `🔒 ${owner?.nickname || ''}`
        : owner?.nickname || '';
      ownerTagEl.style.background = prop.mortgaged ? '#475569' : owner?.color || '#334155';
      ownerTagEl.classList.remove('hidden');

      if (prop.mortgaged) {
        housesEl.textContent = '🔒 GİROV';
        housesEl.classList.add('is-hotel');
      } else if (prop.houses === 5) {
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
      tileDiv?.classList.remove('is-mortgaged');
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
    playSound('gift');
    showGiftCardReveal(room.lastDrawnCard);
  }

  const jailFreeBtn = el('useJailFreeBtn');
  if (jailFreeBtn) {
    jailFreeBtn.classList.toggle(
      'hidden',
      !(isMyTurn && room.turnPhase === 'roll' && currentPlayer?.inJail && (currentPlayer.jailFreeCards || 0) > 0)
    );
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

  if (el('startAuctionBtn')) {
    el('startAuctionBtn').classList.toggle('hidden', !showBuy);
  }

  const showWheel = isMyTurn && room.turnPhase === 'wheel';
  if (el('openWheelBtn')) {
    el('openWheelBtn').classList.toggle('hidden', !showWheel);
  }
  if (showWheel && el('wheelModal')?.classList.contains('hidden')) {
    el('wheelResultText').textContent = 'Çarxı fırladıb şansını sına!';
    el('spinWheelBtn').classList.remove('hidden');
    el('closeWheelModalBtn').classList.add('hidden');
    el('wheelModal').classList.remove('hidden');
  }

  if (room.lastWheelSpin && room.lastWheelSpin.id !== lastWheelSpinId) {
    lastWheelSpinId = room.lastWheelSpin.id;
    const w = room.lastWheelSpin;
    const targetSliceDeg = 360 - (w.index * 45 + 22.5);
    currentWheelDeg += 1080 + ((targetSliceDeg - (currentWheelDeg % 360) + 360) % 360);
    if (el('fortuneWheel')) {
      el('fortuneWheel').style.transform = `rotate(${currentWheelDeg}deg)`;
    }
    el('spinWheelBtn')?.classList.add('hidden');
    el('closeWheelModalBtn')?.classList.remove('hidden');
    el('wheelResultText').textContent = `🎉 ${w.playerNickname}: ${w.label}!`;
    el('wheelModal')?.classList.remove('hidden');
    playSound('gift');
  }

  // Canlı Auksion Modalı
  const aucModal = el('auctionModal');
  if (aucModal) {
    const hasAuction = room.status === 'playing' && room.turnPhase === 'auction' && Boolean(room.auction);
    aucModal.classList.toggle('hidden', !hasAuction);
    if (hasAuction) {
      const a = room.auction;
      el('auctionTileName').textContent = `${a.tileName} (Dəyəri: ${a.tilePrice} ₼)`;
      el('auctionCurrentBid').textContent = `${a.currentBid} ₼`;
      el('auctionLeader').textContent = a.highestBidderName
        ? `🏆 Lider: ${a.highestBidderName}`
        : 'İlk təklif gözlənilir...';

      const myPlayer = room.players.find((p) => p.id === mySocketId);
      const passed = a.passedIds.includes(mySocketId) || myPlayer?.bankrupt;
      el('auctionActions').classList.toggle('hidden', passed);
      el('auctionPassedMsg').classList.toggle('hidden', !passed);
    }
  }

  // Strategiya Kartları zolağı
  const stratBar = el('strategyCardsBar');
  if (stratBar) {
    const me = room.players.find((p) => p.id === mySocketId);
    const myCards = me?.strategyCards || [];
    stratBar.classList.toggle('hidden', myCards.length === 0 || room.status !== 'playing');
    if (myCards.length > 0) {
      stratBar.innerHTML = myCards
        .map(
          (c) =>
            `<button type="button" class="strategy-pill" data-strat="${c.id}" title="${c.desc}">${c.name}</button>`
        )
        .join('');
      stratBar.querySelectorAll('[data-strat]').forEach((btn) => {
        btn.addEventListener('click', () => {
          socket.emit('use_strategy_card', { cardId: btn.dataset.strat }, (res) => {
            if (res?.error) showToast(res.error);
          });
        });
      });
    }
  }

  el('endTurnBtn').classList.toggle(
    'hidden',
    !(isMyTurn && (room.turnPhase === 'action' || room.turnPhase === 'done'))
  );

  // Borc / Girov Modalı (yalnız borclu oyunçuya göstər)
  const debtModal = el('debtModal');
  if (debtModal) {
    const isMyDebt =
      room.status === 'playing' &&
      room.turnPhase === 'debt' &&
      room.pendingDebt?.debtorId === mySocketId;

    debtModal.classList.toggle('hidden', !isMyDebt);

    if (isMyDebt) {
      const me = room.players.find((p) => p.id === mySocketId);
      const creditor = room.pendingDebt.creditorId
        ? room.players.find((p) => p.id === room.pendingDebt.creditorId)
        : null;
      const missing = Math.max(0, room.pendingDebt.amount - (me?.money || 0));

      el('debtTitle').textContent = `${room.pendingDebt.reason}: ${room.pendingDebt.amount} ₼`;
      el('debtSummary').textContent =
        `Balansın: ${me?.money || 0} ₼ · Çatışmayan: ${missing} ₼` +
        (creditor ? ` (${creditor.nickname} hesabına ödəniləcək)` : '');

      const mortgageable = Object.entries(room.properties)
        .filter(([, pr]) => pr.ownerId === mySocketId && !pr.mortgaged)
        .map(([tid, pr]) => ({ tile: BOARD_TILES[Number(tid)], prop: pr }));

      const listEl = el('debtCardsList');
      listEl.innerHTML = mortgageable
        .map(({ tile, prop }) => {
          let gain = Math.floor(tile.price / 2);
          if (prop.houses > 0 && tile.houseCost) {
            gain += Math.floor((prop.houses * tile.houseCost) / 2);
          }
          return `
            <div class="debt-card-row">
              <div>
                <strong>${tile.name}</strong>
                <div class="muted">Girov dəyəri: +${gain} ₼</div>
              </div>
              <button class="btn btn-accent btn-sm" data-debt-mortgage="${tile.id}">🏦 Girov qoy (+${gain} ₼)</button>
            </div>
          `;
        })
        .join('');

      listEl.querySelectorAll('[data-debt-mortgage]').forEach((btn) => {
        btn.addEventListener('click', () => {
          socket.emit('mortgage_property', { tileId: Number(btn.dataset.debtMortgage) }, (res) => {
            if (res?.error) showToast(res.error);
          });
        });
      });
    }
  }

  // Gələn Ticarət Təklifi Modalı
  const inTradeModal = el('incomingTradeModal');
  if (inTradeModal) {
    const tr = room.pendingTrade;
    const isForMe = Boolean(tr && tr.toId === mySocketId);
    inTradeModal.classList.toggle('hidden', !isForMe);
    if (isForMe) {
      const offerNames = tr.offerTiles.map((id) => BOARD_TILES[id]?.name).filter(Boolean);
      const reqNames = tr.requestTiles.map((id) => BOARD_TILES[id]?.name).filter(Boolean);
      el('incomingTradeTitle').textContent = `${tr.fromNickname} sənə ticarət təklif edir!`;
      el('incomingTradeDetails').innerHTML = `
        <div><strong>Sənə verir:</strong> ${offerNames.join(', ') || '—'} ${tr.offerMoney ? `(+${tr.offerMoney} ₼)` : ''}</div>
        <div><strong>Səndən istəyir:</strong> ${reqNames.join(', ') || '—'} ${tr.requestMoney ? `(+${tr.requestMoney} ₼)` : ''}</div>
      `;
    }
  }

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

      const isInspected = (inspectedPlayerId || mySocketId) === p.id;
      return `
        <div class="player-row ${idx === room.currentTurnIndex ? 'active-turn' : ''} ${isInspected ? 'inspecting-player' : ''} ${p.bankrupt ? 'bankrupt' : ''}" data-inspect-player="${p.id}" style="flex-direction:column; align-items:stretch;" title="Kartlarına baxmaq üçün kliklə">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
            <div>
              <span>${p.token}</span>
              <strong style="color:${p.color}">${p.nickname}</strong>
              ${room.options?.teamMode ? `<span class="team-badge team-${p.team}">Komanda ${p.team}</span>` : ''}
              ${p.id === mySocketId ? '<span class="muted">(Sən)</span>' : '<span class="muted">👁️</span>'}
              ${p.inJail ? '🚔' : ''}${p.rentShield ? '🛡️' : ''}
              <div class="muted">${tileName} · ${ownedTiles.length} kart${room.options?.winTarget ? ` · Kapital: ${p.netWorth || p.money} ₼` : ''}</div>
            </div>
            <span class="player-money">${p.money} ₼</span>
          </div>
          ${propsHtml}
        </div>
      `;
    })
    .join('');

  el('gamePlayersList').querySelectorAll('[data-inspect-player]').forEach((row) => {
    row.addEventListener('click', () => {
      const pid = row.dataset.inspectPlayer;
      inspectedPlayerId = pid === mySocketId ? null : pid;
      // Kartlar tabına keç
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === 'cards'));
      document.querySelectorAll('.tab-content').forEach((c) => c.classList.toggle('hidden', c.id !== 'tab-cards'));
      renderGame(room);
    });
  });

  // Sağ panel: Mənim Kartlarım & Birja
  renderMyDeedCards(room);
  renderSharesMarket(room);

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

// --- 3D / 2D & SOUND TOGGLE ---
el('toggle3DBtn').addEventListener('click', () => {
  is3DView = !is3DView;
  el('board3DWrapper').classList.toggle('view-3d', is3DView);
  el('toggle3DBtn').textContent = is3DView ? '🎥 3D: Açıq' : '🎥 3D: Bağlı';
});

if (el('toggleSoundBtn')) {
  el('toggleSoundBtn').addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    el('toggleSoundBtn').textContent = soundEnabled ? '🔊 Səs' : '🔇 Səssiz';
  });
}

// --- FULL VIEW / FULLSCREEN TOGGLE ---
function syncFullscreenBtn() {
  const isFull =
    Boolean(document.fullscreenElement) ||
    el('gameScreen')?.classList.contains('full-view');
  if (el('fullscreenBtn')) {
    el('fullscreenBtn').textContent = isFull ? '🗗 Kiçilt' : '⛶ Tam Ekran';
  }
}

if (el('fullscreenBtn')) {
  el('fullscreenBtn').addEventListener('click', async () => {
    const screenEl = el('gameScreen');
    const currentlyFull =
      Boolean(document.fullscreenElement) || screenEl.classList.contains('full-view');

    if (!currentlyFull) {
      screenEl.classList.add('full-view');
      try {
        if (document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen();
        }
      } catch {
        // Fallback: CSS full-view mode still expands across the viewport
      }
    } else {
      screenEl.classList.remove('full-view');
      try {
        if (document.fullscreenElement && document.exitFullscreen) {
          await document.exitFullscreen();
        }
      } catch {
        // ignore
      }
    }
    syncFullscreenBtn();
  });

  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement) {
      el('gameScreen')?.classList.remove('full-view');
    }
    syncFullscreenBtn();
  });
}

// --- TRADE MODAL ---
function renderTradeModalLists() {
  if (!currentRoom) return;
  const targetId = el('tradeTargetSelect').value;

  const myProps = Object.entries(currentRoom.properties)
    .filter(([, pr]) => pr.ownerId === mySocketId)
    .map(([tid]) => BOARD_TILES[Number(tid)]);

  const theirProps = Object.entries(currentRoom.properties)
    .filter(([, pr]) => pr.ownerId === targetId)
    .map(([tid]) => BOARD_TILES[Number(tid)]);

  el('tradeMyProps').innerHTML = myProps.length
    ? myProps
        .map(
          (t) =>
            `<label class="trade-check"><input type="checkbox" value="${t.id}" /> <span>${t.name} (${t.price} ₼)</span></label>`
        )
        .join('')
    : '<div class="muted">Əmlakın yoxdur</div>';

  el('tradeTheirProps').innerHTML = theirProps.length
    ? theirProps
        .map(
          (t) =>
            `<label class="trade-check"><input type="checkbox" value="${t.id}" /> <span>${t.name} (${t.price} ₼)</span></label>`
        )
        .join('')
    : '<div class="muted">Əmlakı yoxdur</div>';
}

if (el('openTradeBtn')) {
  el('openTradeBtn').addEventListener('click', () => {
    if (!currentRoom || currentRoom.status !== 'playing') return;
    const others = currentRoom.players.filter((p) => p.id !== mySocketId && !p.bankrupt);
    if (others.length === 0) return showToast('Ticarət üçün başqa aktiv oyunçu yoxdur.');

    el('tradeTargetSelect').innerHTML = others
      .map((p) => `<option value="${p.id}">${p.token} ${p.nickname} (${p.money} ₼)</option>`)
      .join('');
    el('tradeOfferMoney').value = '';
    el('tradeRequestMoney').value = '';
    renderTradeModalLists();
    el('tradeModal').classList.remove('hidden');
  });
}

if (el('tradeTargetSelect')) {
  el('tradeTargetSelect').addEventListener('change', renderTradeModalLists);
}

if (el('closeTradeModalBtn')) {
  el('closeTradeModalBtn').addEventListener('click', () => {
    el('tradeModal').classList.add('hidden');
  });
}

if (el('sendTradeBtn')) {
  el('sendTradeBtn').addEventListener('click', () => {
    const toId = el('tradeTargetSelect').value;
    const offerTiles = Array.from(el('tradeMyProps').querySelectorAll('input:checked')).map((i) =>
      Number(i.value)
    );
    const requestTiles = Array.from(el('tradeTheirProps').querySelectorAll('input:checked')).map(
      (i) => Number(i.value)
    );
    const offerMoney = Number(el('tradeOfferMoney').value || 0);
    const requestMoney = Number(el('tradeRequestMoney').value || 0);

    socket.emit(
      'propose_trade',
      { toId, offerTiles, offerMoney, requestTiles, requestMoney },
      (res) => {
        if (res?.error) return showToast(res.error);
        el('tradeModal').classList.add('hidden');
        if (res?.botDecision === 'accepted') showToast('🤝 Bot ticarəti qəbul etdi!');
        else if (res?.botDecision === 'declined') showToast('❌ Bot ticarəti rədd etdi.');
        else showToast('🤝 Ticarət təklifi göndərildi!');
      }
    );
  });
}

if (el('acceptTradeBtn')) {
  el('acceptTradeBtn').addEventListener('click', () => {
    socket.emit('respond_trade', { accept: true }, (res) => res?.error && showToast(res.error));
  });
}

if (el('declineTradeBtn')) {
  el('declineTradeBtn').addEventListener('click', () => {
    socket.emit('respond_trade', { accept: false }, (res) => res?.error && showToast(res.error));
  });
}

if (el('useJailFreeBtn')) {
  el('useJailFreeBtn').addEventListener('click', () => {
    socket.emit('use_jail_free', {}, (res) => res?.error && showToast(res.error));
  });
}

// --- AUTH & LOGIN FLOW ---
let regMethod = 'phone'; // 'phone' | 'email'
const AUTH_TOKEN_KEY = 'baku_monopoly_token';

function enterLobbyWithUser(user) {
  socket.emit('register_nickname', { nickname: user.nickname }, (res) => {
    if (res?.error) return showToast(res.error);
    myNickname = res.nickname;
    mySocketId = res.socketId;
    el('myNicknameLabel').textContent = myNickname;

    if (user.avatar && el('myAvatarImg')) {
      el('myAvatarImg').src = user.avatar;
      el('myAvatarImg').classList.remove('hidden');
      el('myAvatarIcon')?.classList.add('hidden');
    } else {
      el('myAvatarImg')?.classList.add('hidden');
      el('myAvatarIcon')?.classList.remove('hidden');
    }

    showScreen('lobby');

    if (res.restoredRoomCode) {
      showToast(`🔄 ${res.restoredRoomCode} otağına yenidən qoşuldun!`);
      return;
    }

    if (autoJoinRoomCode) {
      const code = autoJoinRoomCode;
      autoJoinRoomCode = '';
      attemptJoinRoom(code);
    }
  });
}

// Daxil ol / Qeydiyyat tabları
if (el('authTabLogin') && el('authTabRegister')) {
  el('authTabLogin').addEventListener('click', () => {
    el('authTabLogin').classList.add('active');
    el('authTabRegister').classList.remove('active');
    el('loginFormBox').classList.remove('hidden');
    el('registerFormBox').classList.add('hidden');
  });

  el('authTabRegister').addEventListener('click', () => {
    el('authTabRegister').classList.add('active');
    el('authTabLogin').classList.remove('active');
    el('registerFormBox').classList.remove('hidden');
    el('loginFormBox').classList.add('hidden');
  });
}

// Qeydiyyat üsulu: Nömrə ilə / Gmail ilə
if (el('regMethodPhone') && el('regMethodGmail')) {
  el('regMethodPhone').addEventListener('click', () => {
    regMethod = 'phone';
    el('regMethodPhone').classList.add('active');
    el('regMethodGmail').classList.remove('active');
    el('regIdentifier').type = 'tel';
    el('regIdentifier').placeholder = 'Telefon nömrəsi (+994501234567)';
  });

  el('regMethodGmail').addEventListener('click', () => {
    regMethod = 'email';
    el('regMethodGmail').classList.add('active');
    el('regMethodPhone').classList.remove('active');
    el('regIdentifier').type = 'email';
    el('regIdentifier').placeholder = 'Gmail ünvanı (ad@gmail.com)';
  });
}

// Lokal Daxil ol
async function submitLogin() {
  const identifier = el('loginIdentifier').value.trim();
  const password = el('loginPassword').value;
  if (!identifier || !password) return showToast('Nömrə/Gmail və parolu daxil edin.');

  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password }),
    });
    const data = await res.json();
    if (!res.ok || data.error) return showToast(data.error || 'Giriş xətası.');
    localStorage.setItem(AUTH_TOKEN_KEY, data.token);
    enterLobbyWithUser(data.user);
  } catch {
    showToast('Serverlə əlaqə xətası.');
  }
}

if (el('loginSubmitBtn')) el('loginSubmitBtn').addEventListener('click', submitLogin);
if (el('loginPassword')) {
  el('loginPassword').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitLogin();
  });
}

// Lokal Qeydiyyat (Nömrə və ya Gmail)
async function submitRegister() {
  const nickname = el('regNickname').value.trim();
  const identifier = el('regIdentifier').value.trim();
  const password = el('regPassword').value;

  try {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ method: regMethod, identifier, nickname, password }),
    });
    const data = await res.json();
    if (!res.ok || data.error) return showToast(data.error || 'Qeydiyyat xətası.');
    localStorage.setItem(AUTH_TOKEN_KEY, data.token);
    showToast('✅ Qeydiyyat tamamlandı!');
    enterLobbyWithUser(data.user);
  } catch {
    showToast('Serverlə əlaqə xətası.');
  }
}

if (el('registerSubmitBtn')) el('registerSubmitBtn').addEventListener('click', submitRegister);
if (el('regPassword')) {
  el('regPassword').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitRegister();
  });
}

// Google / Gmail 1-klik inteqrasiya
async function handleGoogleCredential(response) {
  try {
    const res = await fetch('/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: response.credential }),
    });
    const data = await res.json();
    if (!res.ok || data.error) return showToast(data.error || 'Google girişi alınmadı.');
    localStorage.setItem(AUTH_TOKEN_KEY, data.token);
    showToast(`✅ Gmail ilə xoş gəldin, ${data.user.nickname}!`);
    enterLobbyWithUser(data.user);
  } catch {
    showToast('Google girişi zamanı xəta baş verdi.');
  }
}

async function initGoogleAuth() {
  try {
    const res = await fetch('/api/auth/config');
    const cfg = await res.json();
    if (cfg?.googleClientId && window.google?.accounts?.id) {
      window.google.accounts.id.initialize({
        client_id: cfg.googleClientId,
        callback: handleGoogleCredential,
      });
      window.google.accounts.id.renderButton(el('googleSignInDiv'), {
        theme: 'filled_black',
        size: 'large',
        text: 'continue_with',
        shape: 'pill',
        width: 320,
      });
      el('googleFallbackBtn')?.classList.add('hidden');
    } else {
      el('googleFallbackBtn')?.classList.remove('hidden');
    }
  } catch {
    el('googleFallbackBtn')?.classList.remove('hidden');
  }
}

if (el('googleFallbackBtn')) {
  el('googleFallbackBtn').addEventListener('click', () => {
    showToast('Google 1-klik üçün Render-də GOOGLE_CLIENT_ID əlavə edilməlidir (və ya yuxarıda Gmail ilə qeydiyyatdan keç).');
  });
}

window.addEventListener('load', () => {
  initGoogleAuth();
});

// Avtomatik sessiya bərpası
(async function restoreSession() {
  const token = localStorage.getItem(AUTH_TOKEN_KEY);
  if (!token) return;
  try {
    const res = await fetch('/api/auth/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      localStorage.removeItem(AUTH_TOKEN_KEY);
      return;
    }
    const data = await res.json();
    if (data?.user) {
      enterLobbyWithUser(data.user);
    }
  } catch {
    // ignore
  }
})();

// Qonaq girişi
if (el('showGuestBtn')) {
  el('showGuestBtn').addEventListener('click', () => {
    el('guestBox').classList.toggle('hidden');
    el('nicknameInput').focus();
  });
}

const savedNick = localStorage.getItem('baku_monopoly_nick');
if (savedNick && el('nicknameInput')) el('nicknameInput').value = savedNick;

function doGuestLogin() {
  const nickname = el('nicknameInput').value.trim();
  if (nickname.length < 2) return showToast('Nickname ən azı 2 hərf olmalıdır.');
  localStorage.setItem('baku_monopoly_nick', nickname);
  enterLobbyWithUser({ nickname, avatar: null });
}

if (el('enterBtn')) el('enterBtn').addEventListener('click', doGuestLogin);
if (el('nicknameInput')) {
  el('nicknameInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') doGuestLogin();
  });
}

// Çıxış (Logout)
if (el('logoutBtn')) {
  el('logoutBtn').addEventListener('click', () => {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    socket.emit('leave_room');
    currentRoom = null;
    myNickname = '';
    showScreen('login');
    showToast('Hesabdan çıxış edildi.');
  });
}

function attemptJoinRoom(code, password = '', fromInvite = false) {
  socket.emit('join_room', { code, password, fromInvite }, (res) => {
    if (res?.needPassword) {
      pendingPasswordRoomCode = code;
      el('passwordModalTitle').textContent = `${code} otağı parolludur`;
      el('joinPasswordInput').value = '';
      el('passwordModal').classList.remove('hidden');
      el('joinPasswordInput').focus();
      return;
    }
    if (res?.error) showToast(res.error);
  });
}

el('createRoomBtn').addEventListener('click', () => {
  const maxPlayers = Number(el('maxPlayersSelect')?.value || 4);
  const password = el('roomPasswordInput')?.value.trim() || '';
  const winTarget = Number(el('winTargetSelect')?.value || 0);
  const speedDice = el('optSpeedDice') ? el('optSpeedDice').checked : true;
  const strategyCards = el('optStrategyCards') ? el('optStrategyCards').checked : true;
  const teamMode = el('optTeamMode') ? el('optTeamMode').checked : false;
  socket.emit(
    'create_room',
    { maxPlayers, password, winTarget, speedDice, strategyCards, teamMode },
    (res) => res?.error && showToast(res.error)
  );
});

el('joinRoomBtn').addEventListener('click', () => {
  const code = el('joinCodeInput').value.trim();
  if (!code) return showToast('Otaq kodunu daxil et.');
  attemptJoinRoom(code);
});

if (el('confirmPasswordJoinBtn')) {
  el('confirmPasswordJoinBtn').addEventListener('click', () => {
    const code = pendingPasswordRoomCode;
    const password = el('joinPasswordInput').value.trim();
    if (!code) return;
    el('passwordModal').classList.add('hidden');
    attemptJoinRoom(code, password);
  });
}

if (el('cancelPasswordModalBtn')) {
  el('cancelPasswordModalBtn').addEventListener('click', () => {
    pendingPasswordRoomCode = null;
    el('passwordModal').classList.add('hidden');
  });
}

// Qaydalar modalı düymələri (Lobbi, Otaq və Oyun içində)
['lobbyRulesBtn', 'roomRulesBtn', 'gameRulesBtn'].forEach((id) => {
  if (el(id)) {
    el(id).addEventListener('click', () => el('rulesModal').classList.remove('hidden'));
  }
});

if (el('closeRulesModalBtn')) {
  el('closeRulesModalBtn').addEventListener('click', () => {
    el('rulesModal').classList.add('hidden');
  });
}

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

if (el('startAuctionBtn')) {
  el('startAuctionBtn').addEventListener('click', () => {
    socket.emit('start_auction', {}, (res) => res?.error && showToast(res.error));
  });
}

document.querySelectorAll('[data-bid]').forEach((btn) => {
  btn.addEventListener('click', () => {
    socket.emit('bid_auction', { increment: Number(btn.dataset.bid) }, (res) => {
      if (res?.error) showToast(res.error);
    });
  });
});

if (el('passAuctionBtn')) {
  el('passAuctionBtn').addEventListener('click', () => {
    socket.emit('pass_auction', {}, (res) => res?.error && showToast(res.error));
  });
}

if (el('openWheelBtn')) {
  el('openWheelBtn').addEventListener('click', () => {
    el('wheelModal').classList.remove('hidden');
  });
}

if (el('spinWheelBtn')) {
  el('spinWheelBtn').addEventListener('click', () => {
    socket.emit('spin_wheel', {}, (res) => res?.error && showToast(res.error));
  });
}

if (el('closeWheelModalBtn')) {
  el('closeWheelModalBtn').addEventListener('click', () => {
    el('wheelModal').classList.add('hidden');
  });
}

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

if (el('mortgageTileBtn')) {
  el('mortgageTileBtn').addEventListener('click', () => {
    if (selectedTileId === null) return;
    socket.emit('mortgage_property', { tileId: selectedTileId }, (res) => {
      if (res?.error) return showToast(res.error);
      el('tileModal').classList.add('hidden');
    });
  });
}

if (el('redeemTileBtn')) {
  el('redeemTileBtn').addEventListener('click', () => {
    if (selectedTileId === null) return;
    socket.emit('redeem_property', { tileId: selectedTileId }, (res) => {
      if (res?.error) return showToast(res.error);
      el('tileModal').classList.add('hidden');
    });
  });
}

if (el('declareBankruptBtn')) {
  el('declareBankruptBtn').addEventListener('click', () => {
    socket.emit('declare_bankrupt', {}, (res) => {
      if (res?.error) showToast(res.error);
    });
  });
}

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
  attemptJoinRoom(code, '', true);
});

el('declineInviteBtn').addEventListener('click', () => {
  pendingInviteCode = null;
  el('inviteModal').classList.add('hidden');
});

socket.on('rooms_list', (roomsList) => {
  const box = el('roomsList');
  if (!box) return;
  if (el('roomsCount')) el('roomsCount').textContent = roomsList.length;

  if (roomsList.length === 0) {
    box.innerHTML = '<div class="muted">Hazırda aktiv otaq yoxdur. İlk otağı sən yarat!</div>';
    return;
  }

  box.innerHTML = roomsList
    .map((r) => {
      const isPlaying = r.status === 'playing';
      const isFull = r.playerCount >= r.maxPlayers;
      const canJoin = !isPlaying && !isFull && currentRoom?.code !== r.code;
      return `
        <div class="online-row">
          <div>
            <div>
              <strong>${r.code}</strong>
              ${r.hasPassword ? '🔒' : '🌐'}
              <span class="room-status-pill ${isPlaying ? 'playing' : ''}">
                ${isPlaying ? '🎮 Oyun gedir' : '🟢 Gözləyir'}
              </span>
            </div>
            <div class="muted">Sahib: ${r.hostNickname} · ${r.playerCount}/${r.maxPlayers} (${r.playerNames.join(', ')})</div>
          </div>
          ${
            canJoin
              ? `<button class="btn btn-secondary btn-sm" data-join-room="${r.code}" data-locked="${r.hasPassword ? '1' : '0'}">Qoşul</button>`
              : `<span class="muted">${currentRoom?.code === r.code ? 'Sənin otağın' : isFull ? 'Dolu' : 'Başlayıb'}</span>`
          }
        </div>
      `;
    })
    .join('');

  box.querySelectorAll('[data-join-room]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const code = btn.dataset.joinRoom;
      const locked = btn.dataset.locked === '1';
      if (locked) {
        pendingPasswordRoomCode = code;
        el('passwordModalTitle').textContent = `${code} otağı parolludur`;
        el('joinPasswordInput').value = '';
        el('passwordModal').classList.remove('hidden');
        el('joinPasswordInput').focus();
      } else {
        attemptJoinRoom(code);
      }
    });
  });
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
