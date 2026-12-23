// Turkish and English. Keys are shared; `{name}` placeholders are filled by t().
// Names are never followed by a Turkish suffix: sentences are built around them.
const TR = {
  tagline: 'Bir kelime, bir sayı. Kendi kartlarını ilk bulan takım kazanır.',
  playNow: 'Hemen oyna', playFriends: 'Arkadaşlarla oyna', howTo: 'Nasıl oynanır?', iGuess: 'Tahmin edeyim', iGive: 'İpucu vereyim',
  soloNote: 'Sen ve üç bot', friendsNote: '2–10 kişi, bağlantıyla katılır. Boş yerlere bot oturur.',
  orange: 'Turuncu', blue: 'Mavi', neutral: 'Tarafsız kart', cat: 'Kara kedi', orangeCard: 'Turuncu kart', blueCard: 'Mavi kart',
  giver: 'İpucu veren', guesser: 'Tahminci', you: 'sen', away: 'bağlantı yok', host: 'kurucu', bot: 'bot',
  coach: 'Basılı tut, kart açılsın.', coachTouch: 'Kısa dokunuş yalnızca işaretler.', coachMouse: 'Tıklamak yalnızca işaretler; işaretli kartı düğmesiyle ya da Enter tuşunu basılı tutarak da açarsın.',
  planned: 'Önceden gören: {name}', planOpen: '{word} ipucundan {n} kart hâlâ kapalı. Bulursan işaretle, yalnız takımın görür.', planOpen1: '{word} ipucundan bir kart hâlâ kapalı. Bulursan işaretle, yalnız takımın görür.', nextClue: 'Sonraki ipucun', handOver: 'İpucunu {name} versin',
  // the banner
  yourClue: 'İpucu sende', waitClue: '{name} ipucu düşünüyor', notClue: '{team} ipucu bekliyor',
  starts: '{team} başlıyor', saidOwn: 'Bildiniz!', saidOwnOther: '{team} bildi', saidNeutral: 'Tarafsız. Sıra geçti.', saidOther: 'O kart {team} takımınındı!', saidTime: 'Süre doldu', saidPass: '{team} bıraktı', saidCat: 'Kara kedi!',
  // the dock
  holdHint: 'Emin olduğun karta basılı tut, açılsın', holdHintMouse: 'Emin olduğun karta basılı tut, açılsın. Tıklarsan işaretlenir.', mustPick: 'Önce en az bir kart açın', morePicks: '{n} hakkınız var', lastPick: 'Son hakkınız', anyPicks: 'İstediğiniz kadar açabilirsiniz',
  turnOver: '{word}: aç', putDown: 'Bırak', endGuessing: 'Bitir', planHint: 'Sıra sizde değil. Kart işaretle, planı yalnız takımın görür.', planWait: 'İpucu gelene kadar kartlara göz atın',
  pokerFace: 'Takımın tahmin ediyor: renk verme! Sonraki ipucunu yazabilirsin.', aheadHint: 'Sonraki ipucunu şimdiden yaz, sıra gelince kendiliğinden söylenir.', clueHint: 'Kartlarını seç, onları birleştiren tek bir kelime yaz.',
  cluePlaceholder: 'Tek kelime', giveClue: 'Söyle', setReady: 'Hazırla', readyLabel: 'Hazır: {word} {n}', change: 'Değiştir', clueReady: 'ipucu hazır', unready: '{word}: seçtiğin kartlardan biri açıldı, ipucunu yeniden düşün',
  unlimited: 'sınırsız', say: 'Bir şey söyle', sayTeam: 'Takımına söyle', throwHint: 'Atmak için bir karta ya da oyuncuya dokun', throwIt: 'Bir şey fırlat', send: 'Gönder', teamOnly: 'yalnız takım',
  // lines
  line_this: 'Bence bu', line_no: 'Yok, o değil', line_wait: 'Dur dur dur!', line_trust: 'Bana güvenin', line_sure: 'Kesin bu', line_lost: 'Hiç anlamadım', line_risky: 'Riskli…', line_stop: 'Bırakalım',
  // clues so far
  cluesSoFar: 'Verilen ipuçları', noClues: 'Henüz ipucu yok', noClue: 'ipucu verilmedi', cardsLeft: '{n} kart kaldı', cardLeft: 'Son kart', cardsNone: 'Hepsi bulundu', meant: 'Aklındaki: {words}',
  // result
  youWon: 'Kazandınız!', youLost: 'Kaybettiniz', theyFound: '{winner} bütün kartlarını buldu', theyGift: '{winner} takımının son kartını {team} açtı',
  wins: '{team} kazandı', draw: 'Berabere', whyFound: 'Bütün kartlarını buldu', whyGift: 'Son kartını rakibi açtı', whyCat: 'Kara kediyi {team} açtı', whyForfeit: 'Karşı takım ayrıldı', whyAbandoned: 'Oyuncular ayrıldı',
  rematch: 'Rövanş', rematchWait: 'Bekleniyor: {n}/{m}', rotate: 'İpucu veren değişsin', toLobby: 'Takımları değiştir', playAgain: 'Tekrar oyna', nextGive: 'İpucu vereyim', nextGuess: 'Tahmin edeyim', partyNext: 'Birazdan partiye dönülüyor',
  bestClue: 'En iyi ipucu: {word} {n}, {name}', trap: 'En çok kandıran kart: {word}', rounds: 'Kazanılan eller',
  // lobby
  invite: 'Bağlantıyı gönder, gelsinler', copy: 'Kopyala', share: 'Paylaş', copied: 'Bağlantı kopyalandı', sitGive: 'İpucu ver', sitGuess: 'Buraya geç', botSeat: 'Bot oturacak', shuffle: 'Karıştır', start: 'Başlat', waitHost: 'Kurucu başlatacak',
  timer: 'Süre', timerOff: 'Yok', timerQuick: 'Hızlı', timerNormal: 'Normal', timerRelaxed: 'Rahat', timerNote: 'İpucu {clue} sn, tahmin {guess} sn, her doğru kart +{bonus} sn', timerOffNote: 'Kimse acele etmez', words: 'Kelimeler', botLevel: 'Botlar', easy: 'Kolay', normal: 'Orta', hard: 'Zor', turkish: 'Türkçe', english: 'English',
  // menu
  menu: 'Menü', name: 'Adın', colour: 'Rengin', language: 'Dil', sound: 'Ses', soundOn: 'açık', soundOff: 'kapalı', leave: 'Oyundan çık', close: 'Kapat', signIn: 'Giriş yap', signOut: 'Çıkış', signedIn: '{name} olarak giriş yaptın', voiceJoin: 'Sesli sohbete katıl', mute: 'Mikrofonu kapat', unmute: 'Mikrofonu aç',
  gotIt: 'Anladım',
  helpHtml: `<ol><li><b>25 kelime, iki takım.</b> Başlayan takımın 9, ötekinin 8 kartı var. 7 kart tarafsız, 1 kart kara kedi. Hangisinin kimin olduğunu yalnız ipucu verenler görür.</li>
<li><b>Tek kelime, bir sayı.</b> İpucu veren, takımının kartlarını birleştiren bir kelime ve kaç kart olduğunu söyler: <i>OKYANUS 2</i>. Tahtadaki kelimeler ve onların türevleri olmaz.</li>
<li><b>Tahmin edin.</b> Karta dokunursan işaretlenir, herkes görür. Basılı tutarsan açılır. En az bir, en çok sayının bir fazlası kadar kart açabilirsiniz.</li>
<li><b>Sizin kartınızsa</b> devam edersiniz. Tarafsızsa ya da rakibinse sıra geçer. <b>Kara kedi çıkarsa oyunu hemen kaybedersiniz.</b></li></ol>`,
  keysHelp: 'Klavye: oklar gezer, boşluk işaretler, Enter basılı tutulunca açar, E bitirir.',
  // connection and errors
  connecting: 'Bağlanıyor', reconnecting: 'Yeniden bağlanıyor', slow: 'Bağlantı yavaş', line: 'Bağlantı {ms} ms', tryAgain: 'Tekrar dene', replaced: 'Oyun başka bir sekmede açıldı',
  ONE_WORD: 'Tek bir kelime yaz, sadece harflerle', COUNT: 'Bir sayı seç', ON_BOARD: 'Bu kelime tahtada var ya da oradaki bir kelimeye çok benziyor', UNKNOWN_WORD: 'Botlar bu kelimeyi bilmiyor, başka bir kelime dene',
  ROOM_GONE: 'Bu oda artık yok', ROOM_FULL: 'Oda dolu: en çok 10 kişi', SEAT_EXPIRED: 'Bu oyundaki yerin kapandı', ACCOUNT: 'Bu yer başka bir hesaba ait', CLIENT_VERSION: 'Yeni sürüm çıktı, sayfayı yenile', NOT_YOUR_TURN: 'Sıra sizde değil', NOT_NOW: 'Şu an olmaz', NOT_HOST: 'Bunu yalnız kurucu yapabilir', NOT_GIVER: 'İpucunu ipucu veren söyler', NOT_GUESSER: 'Kartları tahminciler açar', TAKEN: 'Orası dolu', TEAM_FULL: 'Takım dolu: en çok 5 kişi', PICK_FIRST: 'Önce en az bir kart açın', POKER_FACE: 'İpucu veren renk vermez', RATE: 'Biraz yavaş', TIMEOUT: 'Yanıt gelmedi, tekrar dene', NO_SEAT: 'Bağlantı koptu', NO_TILE: 'Bu kart açılmış', PARTY: 'Bu bir parti oyunu', UNKNOWN: 'Olmadı, tekrar dene', STALE: '', voiceUnavailable: 'Sesli sohbet şu an açılamıyor', voiceFailed: 'Mikrofon açılamadı', VOICE_UNAVAILABLE: 'Sesli sohbet açılamadı', VOICE_FULL: 'Sesli sohbet dolu', MIC_DENIED: 'Mikrofona izin verilmedi',
};
const EN = {
  tagline: 'One word, one number. First team to find all its cards wins.',
  playNow: 'Play now', playFriends: 'Play with friends', howTo: 'How to play', iGuess: 'I’ll guess', iGive: 'I’ll give clues',
  soloNote: 'You and three bots', friendsNote: '2–10 people join by link. Bots take empty seats.',
  orange: 'Orange', blue: 'Blue', neutral: 'Neutral card', cat: 'The black cat', orangeCard: 'Orange card', blueCard: 'Blue card',
  giver: 'Clue giver', guesser: 'Guesser', you: 'you', away: 'away', host: 'host', bot: 'bot',
  coach: 'Hold a card to turn it over.', coachTouch: 'A short tap only marks it.', coachMouse: 'A click only marks it; a marked card also turns with its button, or hold Enter.',
  planned: '{name} saw it coming', planOpen: '{word} still has {n} cards out. Mark your guess: only your team sees it.', planOpen1: '{word} still has a card out. Mark your guess: only your team sees it.', nextClue: 'Next clue', handOver: '{name} gives the clues',
  yourClue: 'Your clue', waitClue: '{name} is thinking of a clue', notClue: '{team} is waiting for a clue',
  starts: '{team} starts', saidOwn: 'Yes!', saidOwnOther: '{team} got it', saidNeutral: 'Neutral. Turn over.', saidOther: 'That one was {team}’s!', saidTime: 'Out of time', saidPass: '{team} stopped there', saidCat: 'The black cat!',
  holdHint: 'Hold a card to turn it over', holdHintMouse: 'Hold a card to turn it over. A click marks it.', mustPick: 'Turn over at least one card', morePicks: '{n} guesses left', lastPick: 'Last guess', anyPicks: 'As many as you like',
  turnOver: 'Turn over {word}', putDown: 'Put it down', endGuessing: 'Stop here', planHint: 'Not your turn. Mark cards to plan: only your team sees it.', planWait: 'Look around while the clue is coming',
  pokerFace: 'Your team is guessing: keep a straight face! You can write the next clue.', aheadHint: 'Write your next clue now and it is said the moment your turn starts.', clueHint: 'Pick your cards, then one word that links them.',
  cluePlaceholder: 'One word', giveClue: 'Say it', setReady: 'Get it ready', readyLabel: 'Ready: {word} {n}', change: 'Change', clueReady: 'clue ready', unready: '{word}: one of its cards was turned over, so think again',
  unlimited: 'unlimited', say: 'Say something', sayTeam: 'Tell your team', throwHint: 'Tap a card or a player to throw it', throwIt: 'Throw something', send: 'Send', teamOnly: 'team only',
  line_this: 'This one', line_no: 'Not that one', line_wait: 'Wait wait wait!', line_trust: 'Trust me', line_sure: 'It has to be', line_lost: 'I’m lost', line_risky: 'Risky…', line_stop: 'Let’s stop',
  cluesSoFar: 'Clues so far', noClues: 'No clues yet', noClue: 'no clue given', cardsLeft: '{n} cards left', cardLeft: 'Last card', cardsNone: 'All found', meant: 'Meant: {words}',
  youWon: 'You won!', youLost: 'You lost', theyFound: '{winner} found all its cards', theyGift: '{team} turned over {winner}’s last card',
  wins: '{team} wins', draw: 'A draw', whyFound: 'Found all its cards', whyGift: 'The other team turned over its last card', whyCat: '{team} woke the black cat', whyForfeit: 'The other team left', whyAbandoned: 'The players left',
  rematch: 'Rematch', rematchWait: 'Waiting: {n}/{m}', rotate: 'New clue givers', toLobby: 'Change teams', playAgain: 'Play again', nextGive: 'I’ll give clues', nextGuess: 'I’ll guess', partyNext: 'Back to the party in a moment',
  bestClue: 'Best clue: {word} {n}, {name}', trap: 'The card that fooled you: {word}', rounds: 'Rounds won',
  invite: 'Send the link, they’re in', copy: 'Copy', share: 'Share', copied: 'Link copied', sitGive: 'Give clues', sitGuess: 'Sit here', botSeat: 'A bot sits here', shuffle: 'Shuffle', start: 'Start', waitHost: 'The host starts the game',
  timer: 'Clock', timerOff: 'None', timerQuick: 'Quick', timerNormal: 'Normal', timerRelaxed: 'Relaxed', timerNote: 'Clue {clue} s, guesses {guess} s, +{bonus} s for every right card', timerOffNote: 'Nobody is in a hurry', words: 'Words', botLevel: 'Bots', easy: 'Easy', normal: 'Normal', hard: 'Hard', turkish: 'Türkçe', english: 'English',
  menu: 'Menu', name: 'Your name', colour: 'Your colour', language: 'Language', sound: 'Sound', soundOn: 'on', soundOff: 'off', leave: 'Leave the game', close: 'Close', signIn: 'Sign in', signOut: 'Sign out', signedIn: 'Signed in as {name}', voiceJoin: 'Join voice chat', mute: 'Mute', unmute: 'Unmute',
  gotIt: 'Got it',
  helpHtml: `<ol><li><b>25 words, two teams.</b> The team that starts has 9 cards, the other 8. 7 cards are neutral and 1 is the black cat. Only the two clue givers see whose is whose.</li>
<li><b>One word, one number.</b> The clue giver says a word that links some of the team’s cards, and how many: <i>OCEAN 2</i>. No words on the board, or forms of them.</li>
<li><b>Guess.</b> Tap a card to mark it; everyone sees it. Hold it to turn it over. At least one card, at most one more than the number.</li>
<li><b>Your own card:</b> keep going. A neutral card or the other team’s: your turn ends. <b>The black cat: you lose at once.</b></li></ol>`,
  keysHelp: 'Keyboard: arrows move, Space marks, holding Enter turns a card over, E stops.',
  connecting: 'Connecting', reconnecting: 'Reconnecting', slow: 'The connection is slow', line: 'Connection {ms} ms', tryAgain: 'Try again', replaced: 'The game is open in another tab',
  ONE_WORD: 'One word, letters only', COUNT: 'Pick a number', ON_BOARD: 'That word is on the board, or too close to one that is', UNKNOWN_WORD: 'The bots don’t know that word, try another',
  ROOM_GONE: 'That room is gone', ROOM_FULL: 'The room is full: 10 people at most', SEAT_EXPIRED: 'Your seat in that game is gone', ACCOUNT: 'That seat belongs to another account', CLIENT_VERSION: 'There is a new version, reload the page', NOT_YOUR_TURN: 'It is not your turn', NOT_NOW: 'Not right now', NOT_HOST: 'Only the host can do that', NOT_GIVER: 'The clue giver says the clue', NOT_GUESSER: 'The guessers turn over the cards', TAKEN: 'That seat is taken', TEAM_FULL: 'That team is full: 5 at most', PICK_FIRST: 'Turn over at least one card first', POKER_FACE: 'The clue giver keeps a straight face', RATE: 'A little slower', TIMEOUT: 'No answer, try again', NO_SEAT: 'The connection dropped', NO_TILE: 'That card is already turned over', PARTY: 'This is a party match', UNKNOWN: 'That didn’t work, try again', STALE: '', voiceUnavailable: 'Voice chat is unavailable right now', voiceFailed: 'Could not open the microphone', VOICE_UNAVAILABLE: 'Voice chat is unavailable', VOICE_FULL: 'Voice chat is full', MIC_DENIED: 'The microphone is blocked',
};
export const TEXT = { tr: TR, en: EN };
export const translator = lang => (key, values = {}) => (TEXT[lang]?.[key] ?? EN[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => values[k] ?? '');
