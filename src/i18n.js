// Turkish and English. Keys are shared; `{name}` placeholders are filled by t().
// Names are never followed by a Turkish suffix: sentences are built around them.
const TR = {
  tagline: 'Bir kelime, bir sayı. İki takım, kendi kelimelerini ilk bulan kazanır.',
  playNow: 'Hemen oyna', playFriends: 'Arkadaşlarla oyna', howTo: 'Nasıl oynanır?', iGuess: 'Ben tahmin edeyim', iGive: 'Ben ipucu vereyim',
  soloNote: 'Sen ve üç bot · 5×5 tahta', friendsNote: '2–8 kişi · bağlantıyla katıl, boş yerlere bot oturur',
  orange: 'Turuncu', blue: 'Mavi', orangeTeam: 'Turuncu takım', blueTeam: 'Mavi takım', neutral: 'Tarafsız', bomb: 'Bomba',
  giver: 'İpucu veren', guessers: 'Tahminciler', guesser: 'Tahminci', you: 'sen', bot: 'bot', away: 'bağlantı yok', host: 'kurucu',
  // turn line
  yourClue: 'Sıra sende: bir kelime ve bir sayı ver', yourGuess: 'Sıra sende: kartlarınızı bulun', yourGuessMore: 'Devam edebilir ya da tahmini bitirebilirsin',
  waitClue: '{name} ipucunu düşünüyor', waitTeamGuess: 'Takımın tahmin ediyor', waitOtherClue: '{team} takım ipucu düşünüyor', waitOtherGuess: '{team} takım tahmin ediyor',
  starts: '{team} takım başlıyor', markHint: 'Karta dokun, işaretle; emin olunca ✓ ile aç', confirm: 'Aç',
  endGuessing: 'Tahmini bitir', guessesLeft: '{n} tahmin hakkı', guessLeftOne: '1 tahmin hakkı', noLimit: 'Sınırsız tahmin', clueLabel: 'İpucu', cluePlaceholder: 'Tek kelime', giveClue: 'İpucunu ver', pickNumber: 'Kaç kart?',
  unlimited: 'Sınırsız', timeUp: 'Süre doldu', leftToFind: '{n} kart kaldı',
  // reveals and log
  revealOwn: 'Doğru!', revealOther: '{team} takımın kartı', revealNeutral: 'Tarafsız', revealBomb: 'Bomba!',
  log: 'Oyun kaydı', logEmpty: 'Henüz ipucu yok.', noClue: 'ipucu yok',
  endTime: 'süre doldu', endPass: 'tahmini bitirdi', endNeutral: 'tarafsız kart', endMiss: 'rakibin kartı', endDone: 'hak bitti', endBomb: 'bomba', endWon: 'kazandı', endGift: 'rakibin son kartı',
  // result
  youWin: 'Kazandınız!', youLose: 'Kaybettiniz', teamWins: '{team} takım kazandı', draw: 'Berabere',
  whyFound: '{team} takım bütün kartlarını buldu', whyGift: 'Rakip, {team} takımın son kartını açtı', whyBomb: '{team} takım bombayı açtı', whyForfeit: 'Rakip takım ayrıldı', whyAbandoned: 'Oyuncular ayrıldı',
  playAgain: 'Yeniden oyna', nextGive: 'Bu sefer ben ipucu vereyim', nextGuess: 'Bu sefer ben tahmin edeyim', rematch: 'Rövanş', rematchWait: 'Hazır ({n}/{m})', seeBoard: 'Tahtaya bak', toLobby: 'Lobiye dön',
  partyNext: 'Sonuç partiye gitti. Parti birazdan devam eder.', keyShown: 'Bütün kartlar açıldı',
  // lobby
  lobby: 'Oda', invite: 'Arkadaşlarını çağır', copy: 'Kopyala', share: 'Paylaş', copied: 'Bağlantı kopyalandı', start: 'Oyunu başlat', waitHost: 'Kurucu oyunu başlatacak',
  joinGiver: 'İpucu ver', joinGuess: 'Tahmin et', emptyBot: 'bot oynar', shuffle: 'Takımları karıştır', hostSettings: 'Oda ayarları',
  settings: 'Ayarlar', timer: 'Süre', timerOff: 'Yok', timerQuick: 'Hızlı', timerRelaxed: 'Rahat', timerQuickNote: 'İpucu 90 sn (ilki +30) · tahmin 60 sn', timerRelaxedNote: 'İpucu 3 dk (ilki +2 dk) · tahmin 90 sn',
  words: 'Kelimeler', botLevel: 'Bot seviyesi', easy: 'Kolay', normal: 'Orta', hard: 'Zor', turkish: 'Türkçe', english: 'English',
  // menu
  menu: 'Menü', name: 'Adın', colour: 'Rengin', sound: 'Ses', soundOn: 'Açık', soundOff: 'Kapalı', language: 'Dil', leave: 'Odadan çık', newGame: 'Yeni oyun',
  signIn: 'Giriş yap', signOut: 'Çıkış yap', signedIn: '{name} olarak girdin', close: 'Kapat', help: 'Nasıl oynanır', gotIt: 'Anladım',
  voice: 'Sesli sohbet', voiceJoin: 'Sese katıl', voiceLeave: 'Sesten çık', mute: 'Mikrofonu kapat', unmute: 'Mikrofonu aç', voiceFailed: 'Mikrofon açılamadı', voiceUnavailable: 'Sesli sohbet şu an açılamıyor',
  // connection
  connecting: 'Bağlanıyor…', reconnecting: 'Yeniden bağlanıyor…', tryAgain: 'Tekrar dene', slow: 'Bağlantı yavaş, bekliyoruz…', replaced: 'Bu oyun başka bir sekmede açıldı.', backHome: 'Ana ekran',
  // errors
  ONE_WORD: 'Tek bir kelime yaz (boşluksuz, yalnız harf).', COUNT: 'Bir sayı seç.', ON_BOARD: 'Bu kelime tahtada, ya da tahtadaki bir kelimenin bir hâli ya da parçası. Başka bir kelime dene.',
  UNKNOWN_WORD: 'Botlar bu kelimeyi tanımıyor. Daha bilinen bir kelime dene.', NOT_YOUR_TURN: 'Sıra sende değil.', NOT_NOW: 'Şimdi olmaz.', TAKEN: 'Bu kart zaten açıldı.',
  PICK_FIRST: 'Önce en az bir kart aç.', ROOM_FULL: 'Bu oda dolu.', ROOM_GONE: 'Bu oda artık yok.', SEAT_EXPIRED: 'Yerinin süresi doldu. Yeni bir oyun başlat.', roomWins: 'bu odada {n} galibiyet', CLIENT_VERSION: 'Murmur güncellendi. Sayfayı yenile.',
  NOT_HOST: 'Bunu odayı kuran yapar.', TEAM_FULL: 'Bu takım dolu.', RATE: 'Biraz yavaş.', PARTY: 'Bu maçı parti yönetiyor.', STALE: 'Bu zaten oldu.', ACCOUNT: 'Hesap oturumu doğrulanamadı.', UNKNOWN: 'Bir şeyler ters gitti.',
  NOT_GIVER: 'İpucu veren sen değilsin.', NOT_GUESSER: 'İpucu veren tahmin edemez.', NO_SEAT: 'Bağlantı yenileniyor…', VOICE_UNAVAILABLE: 'Sesli sohbet şu an açılamıyor.', NO_TILE: 'Bu kart seçilemez.', TIMEOUT: 'Sunucu yanıt vermedi. Tekrar dene.',
  // help
  helpHtml: `<p><b>İki takım:</b> <span class="t-orange">Turuncu</span> ve <span class="t-blue">Mavi</span>. Her takımda bir <b>ipucu veren</b>, gerisi <b>tahminci</b>.</p>
<p>Tahtada 25 kelime var. Başlayan takımın 9 kartı, öbür takımın 8 kartı var; 7 kart <span class="t-neutral">tarafsız</span>, 1 kart <span class="t-bomb">bomba</span>. Hangi kartın ne olduğunu yalnız ipucu verenler görür.</p>
<p><b>İpucu:</b> tek bir kelime ve bir sayı, ör. “DENİZ 2”. Tahtada görünen bir kelime, onun bir hâli ya da parçası olamaz. Sayı 0 ya da sınırsız da olabilir.</p>
<p><b>Tahmin:</b> en az bir kart açmalısınız; en fazla sayının bir fazlası kadar (0 ve sınırsızda sınır yok). İlk tahminden sonra istediğiniz an bitirebilirsiniz. Karta dokunup işaretleyin, ✓ ile açın.</p>
<p>Kendi kartınız: devam. Tarafsız kart ya da rakibin kartı sırayı bitirir (rakibin kartı onlara sayılır). <b>Bomba</b>yı açan takım o anda kaybeder.</p>
<p>Bütün kartları açılan takım kazanır, son kartını rakip açsa bile.</p>`,
  keysHelp: 'Klavye: oklar kartlar arasında gezer · Boşluk işaretler · Enter işaretli kartı açar · E tahmini bitirir · ipucu yazarken rakamlar sayıyı seçer',
};
const EN = {
  tagline: 'One word, one number. Two teams race to find their words first.',
  playNow: 'Play now', playFriends: 'Play with friends', howTo: 'How to play', iGuess: 'I’ll guess', iGive: 'I’ll give clues',
  soloNote: 'You and three bots · 5×5 board', friendsNote: '2–8 people · join by link, bots take empty seats',
  orange: 'Orange', blue: 'Blue', orangeTeam: 'Orange team', blueTeam: 'Blue team', neutral: 'Neutral', bomb: 'Bomb',
  giver: 'Clue giver', guessers: 'Guessers', guesser: 'Guesser', you: 'you', bot: 'bot', away: 'offline', host: 'host',
  yourClue: 'Your turn: give one word and a number', yourGuess: 'Your turn: find your team’s cards', yourGuessMore: 'Keep going, or end guessing',
  waitClue: '{name} is thinking of a clue', waitTeamGuess: 'Your team is guessing', waitOtherClue: '{team} team is thinking of a clue', waitOtherGuess: '{team} team is guessing',
  starts: '{team} team starts', markHint: 'Tap a card to mark it, then ✓ to reveal it', confirm: 'Reveal',
  endGuessing: 'End guessing', guessesLeft: '{n} guesses left', guessLeftOne: '1 guess left', noLimit: 'No guess limit', clueLabel: 'Clue', cluePlaceholder: 'One word', giveClue: 'Give clue', pickNumber: 'How many cards?',
  unlimited: 'Unlimited', timeUp: 'Time is up', leftToFind: '{n} cards left',
  revealOwn: 'Correct!', revealOther: '{team} card', revealNeutral: 'Neutral', revealBomb: 'Bomb!',
  log: 'Game log', logEmpty: 'No clues yet.', noClue: 'no clue',
  endTime: 'out of time', endPass: 'ended guessing', endNeutral: 'neutral card', endMiss: 'their card', endDone: 'no guesses left', endBomb: 'bomb', endWon: 'won', endGift: 'their last card',
  youWin: 'You win!', youLose: 'You lose', teamWins: '{team} team wins', draw: 'Draw',
  whyFound: '{team} team found all its cards', whyGift: 'The other team revealed {team} team’s last card', whyBomb: '{team} team revealed the bomb', whyForfeit: 'The other team left', whyAbandoned: 'The players left',
  playAgain: 'Play again', nextGive: 'Let me give clues this time', nextGuess: 'Let me guess this time', rematch: 'Rematch', rematchWait: 'Ready ({n}/{m})', seeBoard: 'See the board', toLobby: 'Back to the room',
  partyNext: 'The result went to the party. The party carries on shortly.', keyShown: 'All cards revealed',
  lobby: 'Room', invite: 'Invite your friends', copy: 'Copy', share: 'Share', copied: 'Link copied', start: 'Start game', waitHost: 'The host starts the game',
  joinGiver: 'Give clues', joinGuess: 'Guess', emptyBot: 'a bot plays', shuffle: 'Shuffle teams', hostSettings: 'Room settings',
  settings: 'Settings', timer: 'Timer', timerOff: 'Off', timerQuick: 'Quick', timerRelaxed: 'Relaxed', timerQuickNote: 'Clue 90 s (first +30) · guessing 60 s', timerRelaxedNote: 'Clue 3 min (first +2 min) · guessing 90 s',
  words: 'Words', botLevel: 'Bot level', easy: 'Easy', normal: 'Normal', hard: 'Hard', turkish: 'Türkçe', english: 'English',
  menu: 'Menu', name: 'Your name', colour: 'Your colour', sound: 'Sound', soundOn: 'On', soundOff: 'Off', language: 'Language', leave: 'Leave the room', newGame: 'New game',
  signIn: 'Sign in', signOut: 'Sign out', signedIn: 'Signed in as {name}', close: 'Close', help: 'How to play', gotIt: 'Got it',
  voice: 'Voice chat', voiceJoin: 'Join voice', voiceLeave: 'Leave voice', mute: 'Mute', unmute: 'Unmute', voiceFailed: 'Could not open the microphone', voiceUnavailable: 'Voice chat is unavailable right now',
  connecting: 'Connecting…', reconnecting: 'Reconnecting…', tryAgain: 'Try again', slow: 'Slow connection, still trying…', replaced: 'This game was opened in another tab.', backHome: 'Home',
  ONE_WORD: 'Type a single word (letters only, no spaces).', COUNT: 'Pick a number.', ON_BOARD: 'That word is on the board, or is a form or part of a word on the board. Try another.',
  UNKNOWN_WORD: 'The bots do not know that word. Try a more common one.', NOT_YOUR_TURN: 'It is not your turn.', NOT_NOW: 'Not now.', TAKEN: 'That card is already revealed.',
  PICK_FIRST: 'Reveal at least one card first.', ROOM_FULL: 'This room is full.', ROOM_GONE: 'This room no longer exists.', SEAT_EXPIRED: 'Your seat has expired. Start a new game.', roomWins: '{n} won in this room', CLIENT_VERSION: 'Murmur was updated. Reload the page.',
  NOT_HOST: 'Only the host can do that.', TEAM_FULL: 'That team is full.', RATE: 'Slow down a little.', PARTY: 'The party runs this match.', STALE: 'That already happened.', ACCOUNT: 'Could not check your account session.', UNKNOWN: 'Something went wrong.',
  NOT_GIVER: 'You are not the clue giver.', NOT_GUESSER: 'Clue givers do not guess.', NO_SEAT: 'Reconnecting…', VOICE_UNAVAILABLE: 'Voice chat is unavailable right now.', NO_TILE: 'That card cannot be chosen.', TIMEOUT: 'The server did not answer. Try again.',
  helpHtml: `<p><b>Two teams:</b> <span class="t-orange">Orange</span> and <span class="t-blue">Blue</span>. Each has one <b>clue giver</b>; everyone else <b>guesses</b>.</p>
<p>The board has 25 words. The starting team has 9 cards and the other team 8; 7 cards are <span class="t-neutral">neutral</span> and 1 is the <span class="t-bomb">bomb</span>. Only the clue givers see which card is which.</p>
<p><b>The clue:</b> one word and a number, like “OCEAN 2”. It may not be a word showing on the board, or a form or part of one. The number may also be 0 or unlimited.</p>
<p><b>Guessing:</b> you must reveal at least one card, and at most the number plus one (no limit after 0 or unlimited). After the first guess you may end guessing at any time. Tap a card to mark it, then ✓ to reveal it.</p>
<p>Your own card: keep going. A neutral card or the other team’s card ends your turn (their card counts for them). Reveal the <b>bomb</b> and your team loses at once.</p>
<p>A team wins when all its cards are revealed, even if the other team revealed the last one.</p>`,
  keysHelp: 'Keyboard: arrows move over the cards · Space marks · Enter reveals a marked card · E ends guessing · while typing a clue, digits pick the number',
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
