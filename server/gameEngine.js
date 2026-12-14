import {
  BOARD_TILES,
  CHANCE_CARDS,
  CHEST_CARDS,
  PLAYER_COLORS,
  PLAYER_TOKENS,
} from '../shared/boardData.js';

export function createInitialRoom(code, hostSocketId, hostNickname, options = {}) {
  const maxPlayers = Math.min(6, Math.max(2, Number(options.maxPlayers) || 4));
  const password = String(options.password || '').trim().slice(0, 20);

  return {
    code,
    hostId: hostSocketId,
    maxPlayers,
    password,
    status: 'lobby', // 'lobby' | 'playing' | 'finished'
    players: [
      createPlayer(hostSocketId, hostNickname, 0, false),
    ],
    properties: {}, // tileId -> { ownerId, houses: 0..5, mortgaged: false }
    currentTurnIndex: 0,
    turnPhase: 'roll', // 'roll' | 'draw_card' | 'action' | 'debt' | 'done'
    lastDice: [1, 1],
    doublesCount: 0,
    pendingTileId: null,
    pendingCardType: null, // 'chance' | 'chest' | null
    pendingDebt: null, // { debtorId, creditorId, amount, reason }
    pendingTrade: null, // { id, fromId, toId, offerTiles, offerMoney, requestTiles, requestMoney }
    parkingPot: 0, // Pulsuz Park fondu (vergilər və cərimələr bura yığılır)
    lastDrawnCard: null, // { id, type, playerNickname, text }
    winnerId: null,
    logs: [`🏠 Otaq yaradıldı (${code} · maks ${maxPlayers} nəfər${password ? ' · 🔒 Parollu' : ''}). Oyunçular gözlənilir...`],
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
    jailFreeCards: 0,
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

export function getMortgageValue(tile) {
  if (!tile || !tile.price) return 0;
  return Math.floor(tile.price / 2);
}

export function calculateRent(room, tile, diceSum) {
  const prop = room.properties[tile.id];
  if (!prop || prop.mortgaged) return 0;

  if (tile.type === 'metro') {
    const ownedMetros = BOARD_TILES.filter(
      (t) =>
        t.type === 'metro' &&
        room.properties[t.id]?.ownerId === prop.ownerId &&
        !room.properties[t.id]?.mortgaged
    ).length;
    return tile.rent[Math.max(0, ownedMetros - 1)] || 25;
  }

  if (tile.type === 'utility') {
    const ownedUtils = BOARD_TILES.filter(
      (t) =>
        t.type === 'utility' &&
        room.properties[t.id]?.ownerId === prop.ownerId &&
        !room.properties[t.id]?.mortgaged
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

function getPotentialMortgageCash(room, playerId) {
  let total = 0;
  for (const [tid, prop] of Object.entries(room.properties)) {
    if (prop.ownerId === playerId && !prop.mortgaged) {
      const tile = BOARD_TILES[Number(tid)];
      total += getMortgageValue(tile);
      if (prop.houses > 0 && tile.houseCost) {
        total += Math.floor((prop.houses * tile.houseCost) / 2);
      }
    }
  }
  return total;
}

function declareBankruptcy(room, player, creditor = null) {
  if (player.bankrupt) return;

  if (creditor && player.money > 0) {
    creditor.money += player.money;
  }
  player.money = 0;
  player.bankrupt = true;
  room.pendingDebt = null;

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

function transferMoney(room, fromPlayer, toPlayer, amount, reason = 'Ödəniş') {
  if (fromPlayer.money >= amount) {
    fromPlayer.money -= amount;
    if (toPlayer) {
      toPlayer.money += amount;
    } else {
      room.parkingPot = (room.parkingPot || 0) + amount;
    }
    return true;
  }

  // Pulu çatmır — girov potensialını yoxla
  const potential = fromPlayer.money + getPotentialMortgageCash(room, fromPlayer.id);
  if (potential < amount) {
    declareBankruptcy(room, fromPlayer, toPlayer);
    return true;
  }

  // Botdursa avtomatik girov qoyub ödəsin
  if (fromPlayer.isBot) {
    for (const [tid, prop] of Object.entries(room.properties)) {
      if (fromPlayer.money >= amount) break;
      if (prop.ownerId === fromPlayer.id && !prop.mortgaged) {
        performMortgageProperty(room, fromPlayer.id, Number(tid));
      }
    }
    if (fromPlayer.money >= amount) {
      fromPlayer.money -= amount;
      if (toPlayer) toPlayer.money += amount;
      return true;
    }
    declareBankruptcy(room, fromPlayer, toPlayer);
    return true;
  }

  // İnsan oyunçudursa — girov qoyub borcu ödəməsi üçün 'debt' fazasına keçiririk
  room.pendingDebt = {
    debtorId: fromPlayer.id,
    creditorId: toPlayer ? toPlayer.id : null,
    amount,
    reason,
  };
  room.turnPhase = 'debt';
  addLog(
    room,
    `⚠️ ${fromPlayer.nickname} balansında kifayət qədər pul yoxdur (${amount} ₼ lazımdır). Kartlarını girov qoymalıdır!`
  );
  return false;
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

  if (tile.type === 'start' || tile.type === 'jail') {
    room.turnPhase = 'done';
    return;
  }

  if (tile.type === 'parking') {
    if (room.parkingPot > 0) {
      const won = room.parkingPot;
      player.money += won;
      room.parkingPot = 0;
      addLog(room, `🎉 ${player.nickname} Pulsuz Park fondunu uddu: +${won} ₼!`);
    } else {
      addLog(room, `🅿️ ${player.nickname} Pulsuz Parkda dincəlir.`);
    }
    room.turnPhase = 'done';
    return;
  }

  if (tile.type === 'go_to_jail') {
    sendToJail(room, player);
    return;
  }

  if (tile.type === 'tax') {
    addLog(room, `🏛️ ${player.nickname} "${tile.name}" ödəməlidir: ${tile.amount} ₼`);
    const paid = transferMoney(room, player, null, tile.amount, tile.name);
    if (paid) room.turnPhase = 'done';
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
    if (existing.mortgaged) {
      addLog(room, `🔒 "${tile.name}" girovda olduğu üçün ${player.nickname} kirayə ödəmədi.`);
      room.turnPhase = 'done';
      return;
    }
    const rent = calculateRent(room, tile, diceSum);
    addLog(room, `💵 ${player.nickname} → ${owner.nickname} (${tile.name} kirayəsi): ${rent} ₼`);
    const paid = transferMoney(room, player, owner, rent, `${tile.name} kirayəsi`);
    if (paid) room.turnPhase = 'done';
    return;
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
      room.turnPhase = 'done';
    } else {
      const paid = transferMoney(room, player, null, Math.abs(card.amount), label);
      if (paid) room.turnPhase = 'done';
    }
  } else if (card.action === 'jail') {
    sendToJail(room, player);
  } else if (card.action === 'jail_free') {
    player.jailFreeCards = (player.jailFreeCards || 0) + 1;
    room.turnPhase = 'done';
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

export function performUseJailFreeCard(room, playerId) {
  if (room.status !== 'playing') return { error: 'Oyun aktiv deyil.' };
  const player = getCurrentPlayer(room);
  if (!player || player.id !== playerId) return { error: 'Sənin növbən deyil.' };
  if (!player.inJail || room.turnPhase !== 'roll') return { error: 'Hazırda istifadə etmək olmaz.' };
  if (!player.jailFreeCards || player.jailFreeCards < 1) {
    return { error: 'Pulsuz çıxış kartın yoxdur.' };
  }

  player.jailFreeCards -= 1;
  player.inJail = false;
  player.jailTurns = 0;
  addLog(room, `🎟️ ${player.nickname} "Həbsxanadan Pulsuz Çıx" kartını istifadə etdi!`);
  return { ok: true };
}

export function performProposeTrade(
  room,
  fromId,
  { toId, offerTiles = [], offerMoney = 0, requestTiles = [], requestMoney = 0 }
) {
  if (room.status !== 'playing') return { error: 'Oyun aktiv deyil.' };
  if (room.pendingTrade) return { error: 'Artıq gözləyən bir ticarət təklifi var.' };

  const from = room.players.find((p) => p.id === fromId && !p.bankrupt);
  const to = room.players.find((p) => p.id === toId && !p.bankrupt);
  if (!from || !to || from.id === to.id) return { error: 'Düzgün oyunçu seçin.' };

  const oMoney = Math.max(0, Math.floor(Number(offerMoney) || 0));
  const rMoney = Math.max(0, Math.floor(Number(requestMoney) || 0));
  if (from.money < oMoney) return { error: 'Təklif etdiyin pul balansından çoxdur.' };
  if (to.money < rMoney) return { error: `${to.nickname} balansında bu qədər pul yoxdur.` };

  const cleanOffer = offerTiles.map(Number).filter((id) => room.properties[id]?.ownerId === from.id);
  const cleanRequest = requestTiles.map(Number).filter((id) => room.properties[id]?.ownerId === to.id);

  if (cleanOffer.length === 0 && oMoney === 0 && cleanRequest.length === 0 && rMoney === 0) {
    return { error: 'Ən azı bir əmlak və ya pul seçməlisən.' };
  }

  const trade = {
    id: `tr-${Date.now()}`,
    fromId: from.id,
    fromNickname: from.nickname,
    toId: to.id,
    toNickname: to.nickname,
    offerTiles: cleanOffer,
    offerMoney: oMoney,
    requestTiles: cleanRequest,
    requestMoney: rMoney,
  };

  // Əgər qarşı tərəf AI botdursa dərhal dəyəri hesablayıb qəbul/rədd edir
  if (to.isBot) {
    const offeredValue =
      oMoney +
      cleanOffer.reduce((sum, tid) => sum + (BOARD_TILES[tid]?.price || 0), 0);
    const requestedValue =
      rMoney +
      cleanRequest.reduce((sum, tid) => sum + (BOARD_TILES[tid]?.price || 0), 0);

    if (offeredValue >= requestedValue * 0.95) {
      executeTrade(room, trade);
      return { ok: true, botDecision: 'accepted' };
    }
    addLog(room, `🤝 ${to.nickname} (Bot) ${from.nickname}-in ticarət təklifini rədd etdi.`);
    return { ok: true, botDecision: 'declined' };
  }

  room.pendingTrade = trade;
  addLog(room, `🤝 ${from.nickname} → ${to.nickname} ticarət təklifi göndərdi!`);
  return { ok: true };
}

function executeTrade(room, trade) {
  const from = room.players.find((p) => p.id === trade.fromId);
  const to = room.players.find((p) => p.id === trade.toId);
  if (!from || !to) return;

  from.money = from.money - trade.offerMoney + trade.requestMoney;
  to.money = to.money + trade.offerMoney - trade.requestMoney;

  for (const tid of trade.offerTiles) {
    if (room.properties[tid]) room.properties[tid].ownerId = to.id;
  }
  for (const tid of trade.requestTiles) {
    if (room.properties[tid]) room.properties[tid].ownerId = from.id;
  }

  room.pendingTrade = null;
  addLog(room, `🤝 Uğurlu ticarət! ${from.nickname} ↔ ${to.nickname} razılaşdı!`);
}

export function performRespondTrade(room, playerId, accept) {
  const trade = room.pendingTrade;
  if (!trade || trade.toId !== playerId) return { error: 'Sənin üçün aktiv təklif yoxdur.' };

  if (!accept) {
    room.pendingTrade = null;
    addLog(room, `❌ ${trade.toNickname} ticarət təklifini rədd etdi.`);
    return { ok: true };
  }

  executeTrade(room, trade);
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
  room.properties[tile.id] = { ownerId: player.id, houses: 0, mortgaged: false };
  room.pendingTileId = null;
  room.turnPhase = 'done';
  addLog(room, `🏠 ${player.nickname} "${tile.name}" əmlakını ${tile.price} ₼-ə aldı!`);
  return { ok: true };
}

export function performMortgageProperty(room, playerId, tileId) {
  if (room.status !== 'playing') return { error: 'Oyun aktiv deyil.' };
  const player = room.players.find((p) => p.id === playerId);
  if (!player || player.bankrupt) return { error: 'Oyunçu tapılmadı.' };

  const current = getCurrentPlayer(room);
  const isDebtor = room.pendingDebt?.debtorId === playerId;
  if (current?.id !== playerId && !isDebtor) {
    return { error: 'Yalnız öz növbəndə və ya borc ödəyərkən girov qoya bilərsən.' };
  }

  const tile = BOARD_TILES[tileId];
  const prop = room.properties[tileId];
  if (!tile || !prop || prop.ownerId !== playerId) return { error: 'Bu əmlak sənə aid deyil.' };
  if (prop.mortgaged) return { error: 'Bu əmlak artıq girovdadır.' };

  let gained = getMortgageValue(tile);
  if (prop.houses > 0 && tile.houseCost) {
    gained += Math.floor((prop.houses * tile.houseCost) / 2);
    prop.houses = 0;
  }

  prop.mortgaged = true;
  player.money += gained;
  addLog(room, `🏦 ${player.nickname} "${tile.name}" kartını girov qoydu (+${gained} ₼).`);

  // Əgər borc gözləyirdisə və artıq pulu çatdısa, avtomatik ödə!
  if (room.pendingDebt && room.pendingDebt.debtorId === playerId) {
    if (player.money >= room.pendingDebt.amount) {
      const creditor = room.pendingDebt.creditorId
        ? room.players.find((p) => p.id === room.pendingDebt.creditorId)
        : null;
      const amt = room.pendingDebt.amount;
      const reason = room.pendingDebt.reason;
      player.money -= amt;
      if (creditor) creditor.money += amt;
      room.pendingDebt = null;
      room.turnPhase = 'done';
      addLog(
        room,
        `✅ ${player.nickname} girov hesabına ${amt} ₼ (${reason}) borcunu ödədi${creditor ? ` → ${creditor.nickname}` : ''}!`
      );
    }
  }

  return { ok: true };
}

export function performRedeemProperty(room, playerId, tileId) {
  if (room.status !== 'playing') return { error: 'Oyun aktiv deyil.' };
  const player = getCurrentPlayer(room);
  if (!player || player.id !== playerId) return { error: 'Yalnız öz növbəndə girovdan çıxara bilərsən.' };

  const tile = BOARD_TILES[tileId];
  const prop = room.properties[tileId];
  if (!tile || !prop || prop.ownerId !== playerId) return { error: 'Bu əmlak sənə aid deyil.' };
  if (!prop.mortgaged) return { error: 'Bu əmlak girovda deyil.' };

  const cost = getMortgageValue(tile);
  if (player.money < cost) return { error: `Girovdan çıxarmaq üçün ${cost} ₼ lazımdır.` };

  player.money -= cost;
  prop.mortgaged = false;
  addLog(room, `🔓 ${player.nickname} "${tile.name}" kartını girovdan çıxardı (-${cost} ₼)!`);
  return { ok: true };
}

export function performDeclareBankrupt(room, playerId) {
  if (room.status !== 'playing') return { error: 'Oyun aktiv deyil.' };
  if (!room.pendingDebt || room.pendingDebt.debtorId !== playerId) {
    return { error: 'Hazırda iflas vəziyyəti yoxdur.' };
  }
  const player = room.players.find((p) => p.id === playerId);
  const creditor = room.pendingDebt.creditorId
    ? room.players.find((p) => p.id === room.pendingDebt.creditorId)
    : null;
  declareBankruptcy(room, player, creditor);
  if (room.status === 'playing') {
    advanceTurn(room);
  }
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
  if (prop.mortgaged) return { error: 'Girovda olan əmlakda ev tikmək olmaz.' };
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
  if (room.turnPhase === 'debt') return { error: 'Əvvəlcə kart girov qoyub borcunu ödəməlisən!' };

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
    maxPlayers: room.maxPlayers || 4,
    hasPassword: Boolean(room.password),
    status: room.status,
    players: room.players,
    properties: room.properties,
    currentTurnIndex: room.currentTurnIndex,
    turnPhase: room.turnPhase,
    lastDice: room.lastDice,
    pendingTileId: room.pendingTileId,
    pendingCardType: room.pendingCardType,
    pendingDebt: room.pendingDebt,
    pendingTrade: room.pendingTrade,
    parkingPot: room.parkingPot || 0,
    lastDrawnCard: room.lastDrawnCard,
    winnerId: room.winnerId,
    logs: room.logs,
    chat: room.chat.slice(-30),
  };
}
