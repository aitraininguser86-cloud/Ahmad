export const BOARD_TILES = [
  { id: 0, name: 'BAŞLA', type: 'start', desc: 'Keçəndə +200 ₼' },
  { id: 1, name: 'Biləcəri', type: 'property', group: 'brown', color: '#8B4513', price: 60, houseCost: 50, rent: [2, 10, 30, 90, 160, 250] },
  { id: 2, name: 'İcma Sandığı', type: 'chest' },
  { id: 3, name: 'Sabunçu', type: 'property', group: 'brown', color: '#8B4513', price: 60, houseCost: 50, rent: [4, 20, 60, 180, 320, 450] },
  { id: 4, name: 'Gəlir Vergisi', type: 'tax', amount: 200 },
  { id: 5, name: 'Koroğlu m/s', type: 'metro', price: 200, rent: [25, 50, 100, 200] },
  { id: 6, name: 'Əhmədli', type: 'property', group: 'lightblue', color: '#38BDF8', price: 100, houseCost: 50, rent: [6, 30, 90, 270, 400, 550] },
  { id: 7, name: 'Şans', type: 'chance' },
  { id: 8, name: 'Qara Qarayev', type: 'property', group: 'lightblue', color: '#38BDF8', price: 100, houseCost: 50, rent: [6, 30, 90, 270, 400, 550] },
  { id: 9, name: 'Neftçilər', type: 'property', group: 'lightblue', color: '#38BDF8', price: 120, houseCost: 50, rent: [8, 40, 100, 300, 450, 600] },

  { id: 10, name: 'Həbsxana', type: 'jail', desc: 'Ziyarət' },
  { id: 11, name: 'Nərimanov', type: 'property', group: 'pink', color: '#EC4899', price: 140, houseCost: 100, rent: [10, 50, 150, 450, 625, 750] },
  { id: 12, name: 'Azərişıq', type: 'utility', price: 150 },
  { id: 13, name: 'Gənclik', type: 'property', group: 'pink', color: '#EC4899', price: 140, houseCost: 100, rent: [10, 50, 150, 450, 625, 750] },
  { id: 14, name: 'Elmlər', type: 'property', group: 'pink', color: '#EC4899', price: 160, houseCost: 100, rent: [12, 60, 180, 500, 700, 900] },
  { id: 15, name: '28 May m/s', type: 'metro', price: 200, rent: [25, 50, 100, 200] },
  { id: 16, name: 'Yasamal', type: 'property', group: 'orange', color: '#F97316', price: 180, houseCost: 100, rent: [14, 70, 200, 550, 750, 950] },
  { id: 17, name: 'İcma Sandığı', type: 'chest' },
  { id: 18, name: 'Nizami m/s', type: 'property', group: 'orange', color: '#F97316', price: 180, houseCost: 100, rent: [14, 70, 200, 550, 750, 950] },
  { id: 19, name: 'Bayıl', type: 'property', group: 'orange', color: '#F97316', price: 200, houseCost: 100, rent: [16, 80, 220, 600, 800, 1000] },

  { id: 20, name: 'Pulsuz Park', type: 'parking' },
  { id: 21, name: 'Badamdar', type: 'property', group: 'red', color: '#EF4444', price: 220, houseCost: 150, rent: [18, 90, 250, 700, 875, 1050] },
  { id: 22, name: 'Şans', type: 'chance' },
  { id: 23, name: 'Xətai', type: 'property', group: 'red', color: '#EF4444', price: 220, houseCost: 150, rent: [18, 90, 250, 700, 875, 1050] },
  { id: 24, name: '28 May', type: 'property', group: 'red', color: '#EF4444', price: 240, houseCost: 150, rent: [20, 100, 300, 750, 925, 1100] },
  { id: 25, name: 'Sahil m/s', type: 'metro', price: 200, rent: [25, 50, 100, 200] },
  { id: 26, name: 'Tarqovı', type: 'property', group: 'yellow', color: '#EAB308', price: 260, houseCost: 150, rent: [22, 110, 330, 800, 975, 1150] },
  { id: 27, name: 'Fəvvarələr', type: 'property', group: 'yellow', color: '#EAB308', price: 260, houseCost: 150, rent: [22, 110, 330, 800, 975, 1150] },
  { id: 28, name: 'Azərsu', type: 'utility', price: 150 },
  { id: 29, name: 'Bulvar', type: 'property', group: 'yellow', color: '#EAB308', price: 280, houseCost: 150, rent: [24, 120, 360, 850, 1025, 1200] },

  { id: 30, name: 'Həbsə Get!', type: 'go_to_jail' },
  { id: 31, name: 'Port Baku', type: 'property', group: 'green', color: '#22C55E', price: 300, houseCost: 200, rent: [26, 130, 390, 900, 1100, 1275] },
  { id: 32, name: 'Ağ Şəhər', type: 'property', group: 'green', color: '#22C55E', price: 300, houseCost: 200, rent: [26, 130, 390, 900, 1100, 1275] },
  { id: 33, name: 'İcma Sandığı', type: 'chest' },
  { id: 34, name: 'Crescent Bay', type: 'property', group: 'green', color: '#22C55E', price: 320, houseCost: 200, rent: [28, 150, 450, 1000, 1200, 1400] },
  { id: 35, name: 'İçərişəhər m/s', type: 'metro', price: 200, rent: [25, 50, 100, 200] },
  { id: 36, name: 'Şans', type: 'chance' },
  { id: 37, name: 'İçərişəhər', type: 'property', group: 'darkblue', color: '#2563EB', price: 350, houseCost: 200, rent: [35, 175, 500, 1100, 1300, 1500] },
  { id: 38, name: 'Lüks Vergisi', type: 'tax', amount: 100 },
  { id: 39, name: 'Alov Qüllələri', type: 'property', group: 'darkblue', color: '#2563EB', price: 400, houseCost: 200, rent: [50, 200, 600, 1400, 1700, 2000] },
];

export const CHANCE_CARDS = [
  { text: 'Bakı tıxacından möcüzə ilə qurtuldun! BAŞLA xanasına get (+200 ₼).', action: 'move', target: 0 },
  { text: 'Alov Qüllələrinə dəvət aldın! Ora irəlilə.', action: 'move', target: 39 },
  { text: 'Bakı Kart bonus qazandırdı: +150 ₼.', action: 'money', amount: 150 },
  { text: 'Tarqovıda kofe və şirniyyat: -50 ₼.', action: 'money', amount: -50 },
  { text: 'Radar cəriməsi! -100 ₼ ödə.', action: 'money', amount: -100 },
  { text: 'Ağ Şəhər layihəsindən dividend: +200 ₼.', action: 'money', amount: 200 },
  { text: '3 xana geri çəkil.', action: 'move_rel', delta: -3 },
  { text: 'Qaydanı pozdun — birbaşa Həbsxanaya get!', action: 'jail' },
  { text: '28 May metrosuna get (BAŞLA-dan keçsən +200 ₼).', action: 'move', target: 15 },
  { text: '🎟️ Həbsxanadan Pulsuz Çıxış kartı qazandın! İstədiyin vaxt istifadə edə bilərsən.', action: 'jail_free' },
];

export const CHEST_CARDS = [
  { text: 'Bank səhvi sənin xeyrinə oldu: +200 ₼!', action: 'money', amount: 200 },
  { text: 'Novruz bayramı mükafatı: +100 ₼.', action: 'money', amount: 100 },
  { text: 'Bulvarda ailəvi gəzinti xərci: -50 ₼.', action: 'money', amount: -50 },
  { text: 'Əmlak gəlirindən əlavə qazanc: +150 ₼.', action: 'money', amount: 150 },
  { text: 'Tibb sığortası ödənişi: -100 ₼.', action: 'money', amount: -100 },
  { text: 'Hər oyunçudan ad günü hədiyyəsi olaraq +50 ₼ al!', action: 'collect_all', amount: 50 },
  { text: 'Vergi geri ödənişi: +75 ₼.', action: 'money', amount: 75 },
  { text: 'BAŞLA xanasına qayıt (+200 ₼).', action: 'move', target: 0 },
  { text: '🎟️ Həbsxanadan Pulsuz Çıxış kartı qazandın!', action: 'jail_free' },
];

export const PLAYER_COLORS = ['#EF4444', '#3B82F6', '#10B981', '#F59E0B', '#A855F7', '#EC4899'];
export const PLAYER_TOKENS = ['🚗', '🎩', '🚢', '💎', '🚀', '👑'];

export const WHEEL_SEGMENTS = [
  { id: 0, label: '+300 ₼ Cekpot', color: '#10B981', action: 'money', amount: 300 },
  { id: 1, label: '-100 ₼ Cərimə', color: '#EF4444', action: 'money', amount: -100 },
  { id: 2, label: '🏠 Pulsuz Ev', color: '#3B82F6', action: 'free_house' },
  { id: 3, label: '🚔 Həbsxana', color: '#7F1D1D', action: 'jail' },
  { id: 4, label: '+150 ₼ Bonus', color: '#F59E0B', action: 'money', amount: 150 },
  { id: 5, label: '💸 Hamıdan +50 ₼', color: '#8B5CF6', action: 'collect_all', amount: 50 },
  { id: 6, label: '🎟️ Pulsuz Çıxış', color: '#0EA5E9', action: 'jail_free' },
  { id: 7, label: '✨ Yenidən Zər', color: '#EC4899', action: 'extra_roll' },
];

export const STRATEGY_CARD_POOL = [
  { id: 'shield', name: '🛡️ Kirayə Qalxanı', desc: 'Növbəti 1 dəfə kirayə ödəməkdən yayın!' },
  { id: 'bonus250', name: '💰 Bank Bonusu', desc: 'Dərhal balansına +250 ₼ əlavə et!' },
  { id: 'teleport_start', name: '⚡ BAŞLA Teleportu', desc: 'Dərhal BAŞLA xanasına tullan (+200 ₼)!' },
  { id: 'send_jail', name: '🚔 Rəqibi Həbsə At', desc: 'Lider rəqibi dərhal Həbsxanaya göndər!' },
  { id: 'swap_pos', name: '🔄 Yer Dəyiş', desc: 'Lider rəqiblə lövhədə yerini dəyiş!' },
];

export const SPEED_DIE_FACES = ['1', '2', '3', '⚡', '🔁', '💰'];

