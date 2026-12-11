// Turkish and English. Keys are shared; `{name}` placeholders are filled by t().
// Names are never followed by a Turkish suffix: sentences are built around them.
const TR = {
  tagline: 'Bir kelime, bir sayı. Gerisini takımın fısıltından çözsün.',
  playNow: 'Hemen oyna', playFriends: 'Arkadaşlarla oyna', howTo: 'Nasıl oynanır?', iGuess: 'Ben bulayım', iWhisper: 'Ben fısıldayayım',
  soloNote: 'Sen ve üç bot · 2–4 dakika', friendsNote: '2–8 kişi · bağlantıyla katıl, boş yerlere bot oturur',
  sun: 'Güneş', moon: 'Ay', sunTeam: 'Güneş takımı', moonTeam: 'Ay takımı', cloud: 'Bulut', eclipse: 'Tutulma',
  whisperer: 'Fısıldayan', listeners: 'Dinleyenler', listener: 'Dinleyen', you: 'sen', bot: 'bot', away: 'bağlantı yok', host: 'kurucu',
  // turn line
  yourWhisper: 'Sıra sende: bir kelime ve sayı fısılda', yourGuess: 'Sıra sende: kelimeleri bul', yourGuessMore: 'Bir tane daha bulabilirsin, ya da sırayı bitir',
  waitWhisper: '{name} fısıltıyı düşünüyor…', waitTeamGuess: 'Takımın arıyor', waitOtherWhisper: '{team} fısıldayanı düşünüyor…',
  waitOtherGuess: '{team} arıyor', botsGuess: 'Botlar arıyor: {word} · {count}',
  tapAgain: '{word} için bir daha dokun', pointHint: 'Bir kelimeye dokun, emin olunca bir daha dokun',
  endTurn: 'Sırayı bitir', guessesLeft: '{n} hak', whisperPlaceholder: 'Tek kelime', whisperSend: 'Fısılda', count: 'Kaç kelime?',
  keyHint: 'Renkleri yalnız fısıldayanlar görür', timeUp: 'Süre doldu',
  // reveals and log
  revealSun: 'Güneş!', revealMoon: 'Ay!', revealCloud: 'Bulut: sıra geçti', revealEclipse: 'Tutulma!',
  logTime: 'süre doldu', logPass: 'bitirdi', logCloud: 'buluta çarptı', logMiss: 'rakibe gitti', logDone: 'hak bitti',
  puzzled: '{name} bu kelimeyi bilmiyor, sırayı bitirdi',
  // result
  youWin: 'Kazandınız!', youLose: 'Kaybettiniz', teamWins: '{team} kazandı', draw: 'Berabere',
  whyFound: '{team} bütün kelimelerini buldu', whyEclipse: 'Tutulma açıldı', whyEclipseThem: 'Rakip Tutulma’yı açtı', whyTurns: 'Tur sınırı: daha çok bulan kazanır', whyForfeit: 'Rakip takım ayrıldı', whyAbandoned: 'Oyuncular ayrıldı',
  playAgain: 'Yeniden oyna', nextWhisper: 'Bu sefer ben fısıldayayım', nextGuess: 'Bu sefer ben bulayım', rematch: 'Rövanş', rematchWait: 'Hazır ({n}/{m})', seeBoard: 'Tahtaya bak', toLobby: 'Lobiye dön',
  partyNext: 'Sonuç partiye gitti. Parti birazdan devam eder.', rounds: 'Turlar',
  // lobby
  lobby: 'Oda', invite: 'Arkadaşlarını çağır', copy: 'Kopyala', share: 'Paylaş', copied: 'Bağlantı kopyalandı', start: 'Başlat', waitHost: 'Kurucu oyunu başlatacak',
  sitWhisper: 'Fısılda', sitListen: 'Buraya geç', emptyBot: 'bot oynar', seatTaken: 'Bu yer dolu', teamFull: 'Bu takım dolu',
  settings: 'Ayarlar', board: 'Tahta', quick: 'Hızlı 4×4', classic: 'Klasik 5×5', timer: 'Süre', off: 'Yok', words: 'Kelimeler', botLevel: 'Bot seviyesi',
  easy: 'Kolay', normal: 'Orta', hard: 'Zor', turkish: 'Türkçe', english: 'English', secs: '{n} sn',
  // menu
  menu: 'Menü', name: 'Adın', colour: 'Rengin', sound: 'Ses', soundOn: 'Açık', soundOff: 'Kapalı', language: 'Dil', leave: 'Odadan çık', newGame: 'Yeni oyun',
  signIn: 'Giriş yap', signOut: 'Çıkış yap', signedIn: '{name} olarak girdin', close: 'Kapat', help: 'Nasıl oynanır', gotIt: 'Anladım',
  voice: 'Sesli sohbet', voiceJoin: 'Sese katıl', voiceLeave: 'Sesten çık', mute: 'Mikrofonu kapat', unmute: 'Mikrofonu aç', voiceFailed: 'Mikrofon açılamadı', voiceUnavailable: 'Sesli sohbet şu an açılamıyor',
  // connection
  connecting: 'Bağlanıyor…', reconnecting: 'Yeniden bağlanıyor…', tryAgain: 'Tekrar dene', slow: 'Bağlantı yavaş, bekliyoruz…', replaced: 'Bu oyun başka bir sekmede açıldı.', backHome: 'Ana ekran',
  // errors
  ONE_WORD: 'Tek bir kelime yaz (boşluksuz, yalnız harf).', COUNT: 'Bir sayı seç.', ON_BOARD: 'Bu kelime tahtada (ya da tahtadaki bir kelimenin bir hâli).',
  UNKNOWN_WORD: 'Botlar bu kelimeyi tanımıyor. Daha bilinen bir kelime dene.', NOT_YOUR_TURN: 'Sıra sende değil.', NOT_NOW: 'Şimdi olmaz.', TAKEN: 'Bu kelime zaten açıldı.',
  PICK_FIRST: 'Önce en az bir kelime seç.', ROOM_FULL: 'Bu oda dolu.', ROOM_GONE: 'Bu oda artık yok.', SEAT_GONE: 'Yerin artık yok. Yeni bir oyun başlat.', CLIENT_VERSION: 'Murmur güncellendi. Sayfayı yenile.',
  NOT_HOST: 'Bunu odayı kuran yapar.', TEAM_FULL: 'Bu takım dolu.', RATE: 'Biraz yavaş.', PARTY: 'Bu maçı parti yönetiyor.', STALE: 'Bu zaten oldu.', ACCOUNT: 'Hesap oturumu doğrulanamadı.', UNKNOWN: 'Bir şeyler ters gitti.',
  NOT_WHISPERER: 'Fısıldayan sen değilsin.', NOT_LISTENER: 'Fısıldayan tahmin edemez.', NO_SEAT: 'Bağlantı yenileniyor…', VOICE_UNAVAILABLE: 'Sesli sohbet şu an açılamıyor.',
  // help
  helpHtml: `<p><b>İki takım:</b> <span class="t-sun">Güneş</span> ve <span class="t-moon">Ay</span>. Her takımda bir <b>fısıldayan</b>, gerisi <b>dinleyen</b>.</p>
<p><b>Fısıldayan</b> hangi kelimenin hangi takımın olduğunu görür. Sırası gelince <b>tek bir kelime ve bir sayı</b> söyler: “DENİZ 2” = tahtada denizle ilgili iki kelimemiz var.</p>
<p><b>Dinleyenler</b> kelimeye dokunur, emin olunca bir daha dokunur. Doğru bulursanız devam: sayının bir fazlasına kadar hakkınız var.</p>
<p><span class="t-cloud">Bulut</span> ya da rakibin kelimesi sırayı bitirir. <span class="t-eclipse">Tutulma</span>’yı açan takım o anda kaybeder.</p>
<p>Kendi kelimelerinin hepsini ilk bulan takım kazanır.</p>`,
  keysHelp: 'Klavye: oklar kelimeler arasında gezer · Boşluk/Enter seçer · E sırayı bitirir',
};
const EN = {
  tagline: 'One word, one number. Your team works out the rest from your whisper.',
  playNow: 'Play now', playFriends: 'Play with friends', howTo: 'How to play', iGuess: 'I’ll guess', iWhisper: 'I’ll whisper',
  soloNote: 'You and three bots · 2–4 minutes', friendsNote: '2–8 people · join by link, bots take empty seats',
  sun: 'Sun', moon: 'Moon', sunTeam: 'Team Sun', moonTeam: 'Team Moon', cloud: 'Cloud', eclipse: 'Eclipse',
  whisperer: 'Whisperer', listeners: 'Listeners', listener: 'Listener', you: 'you', bot: 'bot', away: 'offline', host: 'host',
  yourWhisper: 'Your turn: whisper one word and a number', yourGuess: 'Your turn: find the words', yourGuessMore: 'You may try one more, or end the turn',
  waitWhisper: '{name} is thinking of a whisper…', waitTeamGuess: 'Your team is looking', waitOtherWhisper: '{team} whisperer is thinking…',
  waitOtherGuess: '{team} is looking', botsGuess: 'Bots are looking for: {word} · {count}',
  tapAgain: 'Tap {word} again to pick it', pointHint: 'Tap a word, tap again when you are sure',
  endTurn: 'End turn', guessesLeft: '{n} left', whisperPlaceholder: 'One word', whisperSend: 'Whisper', count: 'How many?',
  keyHint: 'Only whisperers see the colours', timeUp: 'Time is up',
  revealSun: 'Sun!', revealMoon: 'Moon!', revealCloud: 'Cloud: turn over', revealEclipse: 'Eclipse!',
  logTime: 'out of time', logPass: 'stopped', logCloud: 'hit a cloud', logMiss: 'hit theirs', logDone: 'all used',
  puzzled: '{name} does not know that word and ends the turn',
  youWin: 'You win!', youLose: 'You lose', teamWins: '{team} wins', draw: 'Draw',
  whyFound: '{team} found all its words', whyEclipse: 'The Eclipse was revealed', whyEclipseThem: 'They revealed the Eclipse', whyTurns: 'Out of turns: most words found wins', whyForfeit: 'The other team left', whyAbandoned: 'The players left',
  playAgain: 'Play again', nextWhisper: 'Let me whisper this time', nextGuess: 'Let me guess this time', rematch: 'Rematch', rematchWait: 'Ready ({n}/{m})', seeBoard: 'See the board', toLobby: 'Back to the room',
  partyNext: 'The result went to the party. The party carries on shortly.', rounds: 'Rounds',
  lobby: 'Room', invite: 'Invite your friends', copy: 'Copy', share: 'Share', copied: 'Link copied', start: 'Start', waitHost: 'The host starts the game',
  sitWhisper: 'Whisper', sitListen: 'Sit here', emptyBot: 'a bot plays', seatTaken: 'That seat is taken', teamFull: 'That team is full',
  settings: 'Settings', board: 'Board', quick: 'Quick 4×4', classic: 'Classic 5×5', timer: 'Timer', off: 'Off', words: 'Words', botLevel: 'Bot level',
  easy: 'Easy', normal: 'Normal', hard: 'Hard', turkish: 'Türkçe', english: 'English', secs: '{n} s',
  menu: 'Menu', name: 'Your name', colour: 'Your colour', sound: 'Sound', soundOn: 'On', soundOff: 'Off', language: 'Language', leave: 'Leave the room', newGame: 'New game',
  signIn: 'Sign in', signOut: 'Sign out', signedIn: 'Signed in as {name}', close: 'Close', help: 'How to play', gotIt: 'Got it',
  voice: 'Voice chat', voiceJoin: 'Join voice', voiceLeave: 'Leave voice', mute: 'Mute', unmute: 'Unmute', voiceFailed: 'Could not open the microphone', voiceUnavailable: 'Voice chat is unavailable right now',
  connecting: 'Connecting…', reconnecting: 'Reconnecting…', tryAgain: 'Try again', slow: 'Slow connection, still trying…', replaced: 'This game was opened in another tab.', backHome: 'Home',
  ONE_WORD: 'Type a single word (letters only, no spaces).', COUNT: 'Pick a number.', ON_BOARD: 'That word is on the board (or a form of one).',
  UNKNOWN_WORD: 'The bots do not know that word. Try a more common one.', NOT_YOUR_TURN: 'It is not your turn.', NOT_NOW: 'Not now.', TAKEN: 'That word is already revealed.',
  PICK_FIRST: 'Pick at least one word first.', ROOM_FULL: 'This room is full.', ROOM_GONE: 'This room no longer exists.', SEAT_GONE: 'Your seat is gone. Start a new game.', CLIENT_VERSION: 'Murmur was updated. Reload the page.',
  NOT_HOST: 'Only the host can do that.', TEAM_FULL: 'That team is full.', RATE: 'Slow down a little.', PARTY: 'The party runs this match.', STALE: 'That already happened.', ACCOUNT: 'Could not check your account session.', UNKNOWN: 'Something went wrong.',
  NOT_WHISPERER: 'You are not the whisperer.', NOT_LISTENER: 'Whisperers do not guess.', NO_SEAT: 'Reconnecting…', VOICE_UNAVAILABLE: 'Voice chat is unavailable right now.',
  helpHtml: `<p><b>Two teams:</b> <span class="t-sun">Sun</span> and <span class="t-moon">Moon</span>. Each has one <b>whisperer</b>; everyone else <b>listens</b>.</p>
<p>The <b>whisperer</b> sees which word belongs to which team. On their turn they say <b>one word and a number</b>: “OCEAN 2” = two of our words go with ocean.</p>
<p><b>Listeners</b> tap a word, and tap again when sure. Right, and you go on: up to one more than the number.</p>
<p>A <span class="t-cloud">Cloud</span> or the other team’s word ends the turn. Reveal the <span class="t-eclipse">Eclipse</span> and your team loses at once.</p>
<p>The first team to find all its words wins.</p>`,
  keysHelp: 'Keyboard: arrows move over the words · Space/Enter picks · E ends the turn',
};
export const STRINGS = { tr: TR, en: EN };
export function translator(lang) {
  const table = STRINGS[lang] || TR;
  return (key, vars) => {
    let text = table[key] ?? TR[key] ?? key;
    if (vars) text = text.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
    return text;
  };
}
