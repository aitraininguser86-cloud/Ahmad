import {
  BOARD_TILES,
  CHANCE_CARDS,
  CHEST_CARDS,
  PLAYER_COLORS,
  PLAYER_TOKENS,
} from '../shared/boardData.js';

export function createInitialRoom(code, hostSocketId, hostNickname) {
  return {
    code,
    hostId: hostSocketId,
    status: 'lobby', // 'lobby' | 'playing' | 'finished'
    players: [
      createPlayer(hostSocketId, hostNickname, 0, false),
    ],
    properties: {}, // tileId -> { ownerId, houses: 0..5 }
    currentTurnIndex: 0,
    turnPhase: 'roll', // 'roll' | 'draw_card' | 'action' | 'done'
    lastDice: [1, 1],
    doublesCount: 0,
    pendingTileId: null,
    pendingCardType: null, // 'chance' | 'chest' | null
    lastDrawnCard: null, // { id, type, playerNickname, text }
    winnerId: null,
    logs: [`🏠 Otaq yaradıldı (${code}). Oyunçular gözlənilir...`],
    chat: [],
  };
}

export function createPlayer(id, nickname, index, isBot = false) {
  return {
    id,
    nickname,
    isBot,
    color: PLAYER_COLORS[index % PLAYER_COLORS.length],
    token: PLAYER_TOKENS[index % PLAYER_TOKENS.length],
    money: 1500,
    position: 0,
    inJail: false,
    jailTurns: 0,
    bankrupt: false,
  };
}

export function addLog(room, text) {
  room.logs.unshift(text);
  if (room.logs.length > 40) {
    room.logs = room.logs.slice(0, 40);
  }
}

export function getCurrentPlayer(room) {
  return room.players[room.currentTurnIndex];
}

export function ownsFullGroup(room, playerId, group) {
  const groupTiles = BOARD_TILES.filter((t) => t.group === group);
  return groupTiles.every((t) => room.properties[t.id]?.ownerId === playerId);
}

export function calculateRent(room, tile, diceSum) {
  const prop = room.properties[tile.id];
  if (!prop) return 0;

  if (tile.type === 'metro') {
    const ownedMetros = BOARD_TILES.filter(
      (t) => t.type === 'metro' && room.properties[t.id]?.ownerId === prop.ownerId
    ).length;
    return tile.rent[Math.max(0, ownedMetros - 1)] || 25;
  }

  if (tile.type === 'utility') {
    const ownedUtils = BOARD_TILES.filter(
      (t) => t.type === 'utility' && room.properties[t.id]?.ownerId === prop.ownerId
    ).length;
    return (ownedUtils >= 2 ? 10 : 4) * diceSum;
  }

  if (tile.type === 'property') {
    if (prop.houses > 0) {
      return tile.rent[prop.houses] || tile.rent[0];
    }
    const fullSet = ownsFullGroup(room, prop.ownerId, tile.group);
    return fullSet ? tile.rent[0] * 2 : tile.rent[0];
  }

  return 0;
}

function transferMoney(room, fromPlayer, toPlayer, amount) {
  fromPlayer.money -= amount;
  if (toPlayer) {
    toPlayer.money += amount;
  }
  checkBankruptcy(room, fromPlayer);
}

function checkBankruptcy(room, player) {
  if (player.money >= 0 || player.bankrupt) return;

  player.bankrupt = true;
  // Release player's properties back to bank
  for (const [tileId, prop] of Object.entries(room.properties)) {
    if (prop.ownerId === player.id) {
      delete room.properties[tileId];
    }
  }
  addLog(room, `💸 ${player.nickname} iflas etdi və oyundan çıxdı!`);

  const alive = room.players.filter((p) => !p.bankrupt);
  if (alive.length === 1) {
    room.status = 'finished';
    room.winnerId = alive[0].id;
    addLog(room, `🏆 ${alive[0].nickname} Bakı Manapoli qalibi oldu!`);
  }
}

function sendToJail(room, player) {
  player.position = 10;
  player.inJail = true;
  player.jailTurns = 0;
  room.doublesCount = 0;
  room.turnPhase = 'done';
  room.pendingTileId = null;
  addLog(room, `🚔 ${player.nickname} Həbsxanaya göndərildi!`);
}

function handleTileLanding(room, player, diceSum) {
  const tile = BOARD_TILES[player.position];
  room.pendingTileId = null;

  if (tile.type === 'start' || tile.type === 'parking' || tile.type === 'jail') {
    room.turnPhase = 'done';
    return;
  }

  if (tile.type === 'go_to_jail') {
    sendToJail(room, player);
    return;
  }

  if (tile.type === 'tax') {
    addLog(room, `🏛️ ${player.nickname} "${tile.name}" ödədi: -${tile.amount} ₼`);
    transferMoney(room, player, null, tile.amount);
    room.turnPhase = 'done';
    return;
  }

  if (tile.type === 'chance' || tile.type === 'chest') {
    room.pendingCardType = tile.type;
    room.turnPhase = 'draw_card';
    const label = tile.type === 'chance' ? '❓ Şans' : '🎁 İcma Sandığı';
    addLog(room, `${label} — ${player.nickname} kartı açmaq üçün hazırdır!`);
    return;
  }

  // Buyable: property, metro, utility
  const existing = room.properties[tile.id];
  if (!existing) {
    if (player.money >= tile.price) {
      room.pendingTileId = tile.id;
      room.turnPhase = 'action';
    } else {
      addLog(room, `ℹ️ ${player.nickname} "${tile.name}" (${tile.price} ₼) üçün kifayət qədər pulu yoxdur.`);
      room.turnPhase = 'done';
    }
    return;
  }

  if (existing.ownerId === player.id) {
    room.turnPhase = 'done';
    return;
  }

  const owner = room.players.find((p) => p.id === existing.ownerId);
  if (owner && !owner.bankrupt) {
    const rent = calculateRent(room, tile, diceSum);
    addLog(room, `💵 ${player.nickname} → ${owner.nickname} (${tile.name} kirayəsi): ${rent} ₼`);
    transferMoney(room, player, owner, rent);
  }
  room.turnPhase = 'done';
}

export function performRollDice(room, playerId) {
  if (room.status !== 'playing') return { error: 'Oyun aktiv deyil.' };
  const player = getCurrentPlayer(room);
  if (!player || player.id !== playerId) return { error: 'Sənin növbən deyil.' };
  if (room.turnPhase !== 'roll') return { error: 'Artıq zər atmısan.' };

  const d1 = Math.floor(Math.random() * 6) + 1;
  const d2 = Math.floor(Math.random() * 6) + 1;
  const sum = d1 + d2;
  const isDouble = d1 === d2;
  room.lastDice = [d1, d2];

  if (player.inJail) {
    if (isDouble) {
      player.inJail = false;
      player.jailTurns = 0;
      addLog(room, `🎲 ${player.nickname} qoşa (${d1}+${d2}) atıb Həbsxanadan çıxdı!`);
    } else {
      player.jailTurns += 1;
      if (player.jailTurns >= 3) {
        player.inJail = false;
        player.jailTurns = 0;
        addLog(room, `🔓 ${player.nickname} 50 ₼ girov ödəyib Həbsxanadan çıxdı.`);
        transferMoney(room, player, null, 50);
        if (player.bankrupt) {
          advanceTurn(room);
          return { ok: true };
        }
      } else {
        addLog(room, `🎲 ${player.nickname} (${d1}+${d2}) atdı — hələ Həbsxanadadır (${player.jailTurns}/3).`);
        room.turnPhase = 'done';
        return { ok: true };
      }
    }
  } else if (isDouble) {
    room.doublesCount += 1;
    if (room.doublesCount >= 3) {
      addLog(room, `🎲 ${player.nickname} 3 dəfə ardıcıl qoşa atdı!`);
      sendToJail(room, player);
      return { ok: true };
    }
  } else {
    room.doublesCount = 0;
  }

  const prevPos = player.position;
  player.position = (player.position + sum) % 40;
  const tile = BOARD_TILES[player.position];

  if (player.position < prevPos) {
    player.money += 200;
    addLog(room, `💰 ${player.nickname} BAŞLA-dan keçdi: +200 ₼`);
  }

  addLog(room, `🎲 ${player.nickname} ${d1}+${d2}=${sum} atdı → "${tile.name}"`);
  handleTileLanding(room, player, sum);

  return { ok: true };
}

export function performDrawCard(room, playerId) {
  if (room.status !== 'playing') return { error: 'Oyun aktiv deyil.' };
  const player = getCurrentPlayer(room);
  if (!player || player.id !== playerId) return { error: 'Sənin növbən deyil.' };
  if (room.turnPhase !== 'draw_card' || !room.pendingCardType) {
    return { error: 'Açılacaq kart yoxdur.' };
  }

  const cardType = room.pendingCardType;
  const deck = cardType === 'chance' ? CHANCE_CARDS : CHEST_CARDS;
  const card = deck[Math.floor(Math.random() * deck.length)];
  const label = cardType === 'chance' ? '❓ Şans' : '🎁 İcma Sandığı';

  room.pendingCardType = null;
  room.lastDrawnCard = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    type: cardType,
    playerNickname: player.nickname,
    text: card.text,
  };

  addLog(room, `${label} (${player.nickname}): ${card.text}`);

  const diceSum = (room.lastDice?.[0] || 1) + (room.lastDice?.[1] || 1);

  if (card.action === 'money') {
    if (card.amount >= 0) {
      player.money += card.amount;
    } else {
      transferMoney(room, player, null, Math.abs(card.amount));
    }
    room.turnPhase = 'done';
  } else if (card.action === 'jail') {
    sendToJail(room, player);
  } else if (card.action === 'collect_all') {
    for (const other of room.players) {
      if (other.id !== player.id && !other.bankrupt) {
        transferMoney(room, other, player, card.amount);
      }
    }
    room.turnPhase = 'done';
  } else if (card.action === 'move') {
    if (card.target < player.position || card.target === 0) {
      player.money += 200;
      addLog(room, `💰 ${player.nickname} BAŞLA-dan keçdi: +200 ₼`);
    }
    player.position = card.target;
    handleTileLanding(room, player, diceSum);
  } else if (card.action === 'move_rel') {
    player.position = (player.position + card.delta + 40) % 40;
    handleTileLanding(room, player, diceSum);
  } else {
    room.turnPhase = 'done';
  }

  return { ok: true };
}

export function performPayJail(room, playerId) {
  if (room.status !== 'playing') return { error: 'Oyun aktiv deyil.' };
  const player = getCurrentPlayer(room);
  if (!player || player.id !== playerId) return { error: 'Sənin növbən deyil.' };
  if (!player.inJail || room.turnPhase !== 'roll') return { error: 'Hazırda girov ödəmək olmaz.' };
  if (player.money < 50) return { error: '50 ₼ kifayət etmir.' };

  player.money -= 50;
  player.inJail = false;
  player.jailTurns = 0;
  addLog(room, `🔓 ${player.nickname} 50 ₼ ödəyib Həbsxanadan çıxdı!`);
  return { ok: true };
}

export function performBuyProperty(room, playerId) {
  if (room.status !== 'playing') return { error: 'Oyun aktiv deyil.' };
  const player = getCurrentPlayer(room);
  if (!player || player.id !== playerId) return { error: 'Sənin növbən deyil.' };
  if (room.turnPhase !== 'action' || room.pendingTileId === null) {
    return { error: 'Alınacaq əmlak yoxdur.' };
  }

  const tile = BOARD_TILES[room.pendingTileId];
  if (!tile || room.properties[tile.id]) return { error: 'Bu əmlak artıq alınıb.' };
  if (player.money < tile.price) return { error: 'Pulun çatmır.' };

  player.money -= tile.price;
  room.properties[tile.id] = { ownerId: player.id, houses: 0 };
  room.pendingTileId = null;
  room.turnPhase = 'done';
  addLog(room, `🏠 ${player.nickname} "${tile.name}" əmlakını ${tile.price} ₼-ə aldı!`);
  return { ok: true };
}

export function performBuildHouse(room, playerId, tileId) {
  if (room.status !== 'playing') return { error: 'Oyun aktiv deyil.' };
  const player = getCurrentPlayer(room);
  if (!player || player.id !== playerId) return { error: 'Sənin növbən deyil.' };

  const tile = BOARD_TILES[tileId];
  if (!tile || tile.type !== 'property') return { error: 'Burada ev tikmək olmaz.' };

  const prop = room.properties[tileId];
  if (!prop || prop.ownerId !== player.id) return { error: 'Bu əmlak sənə aid deyil.' };
  if (!ownsFullGroup(room, player.id, tile.group)) {
    return { error: 'Ev tikmək üçün bu rəngdəki bütün küçələr səndə olmalıdır.' };
  }
  if (prop.houses >= 5) return { error: 'Artıq Otel tikilib (maksimum).' };
  if (player.money < tile.houseCost) return { error: `Pulun çatmır (${tile.houseCost} ₼ lazımdır).` };

  player.money -= tile.houseCost;
  prop.houses += 1;
  const builtName = prop.houses === 5 ? 'Otel 🏨' : `${prop.houses}-ci Ev 🏠`;
  const newRent = tile.rent[prop.houses] || tile.rent[0];
  addLog(
    room,
    `🏗️ ${player.nickname} "${tile.name}" üzərində ${builtName} tikdi! Artıq buraya düşsəniz ${newRent} ₼ kirayə ödəyəcəksiniz!`
  );
  return { ok: true };
}

export function performEndTurn(room, playerId) {
  if (room.status !== 'playing') return { error: 'Oyun aktiv deyil.' };
  const player = getCurrentPlayer(room);
  if (!player || player.id !== playerId) return { error: 'Sənin növbən deyil.' };
  if (room.turnPhase === 'roll') return { error: 'Əvvəlcə zər atmalısan.' };
  if (room.turnPhase === 'draw_card') return { error: 'Əvvəlcə Şans / Sandıq kartını açmalısan!' };

  room.pendingTileId = null;

  // Qoşa atıbsa və həbsxanada deyilsə əlavə növbə
  if (room.doublesCount > 0 && !player.inJail && !player.bankrupt) {
    room.turnPhase = 'roll';
    addLog(room, `✨ ${player.nickname} qoşa atdığı üçün yenidən zər atır!`);
    return { ok: true };
  }

  advanceTurn(room);
  return { ok: true };
}

export function advanceTurn(room) {
  if (room.status !== 'playing') return;

  room.doublesCount = 0;
  room.pendingTileId = null;
  room.turnPhase = 'roll';

  const total = room.players.length;
  for (let i = 1; i <= total; i++) {
    const nextIdx = (room.currentTurnIndex + i) % total;
    if (!room.players[nextIdx].bankrupt) {
      room.currentTurnIndex = nextIdx;
      return;
    }
  }
}

export function getPublicRoomState(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    status: room.status,
    players: room.players,
    properties: room.properties,
    currentTurnIndex: room.currentTurnIndex,
    turnPhase: room.turnPhase,
    lastDice: room.lastDice,
    pendingTileId: room.pendingTileId,
    pendingCardType: room.pendingCardType,
    lastDrawnCard: room.lastDrawnCard,
    winnerId: room.winnerId,
    logs: room.logs,
    chat: room.chat.slice(-30),
  };
}
