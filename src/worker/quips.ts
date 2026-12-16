// The 9am "check your map" nudge, one new line a day for a year (§11).
//
// The run starts the first morning a quip actually goes out (the push scan
// passes that day in) and lasts RUN_LENGTH days: day N of the run shows
// "Day N" as the title. Birthdays and holidays are keyed to the calendar and
// always win their day; a few run milestones (day 69, day 100, the halfway
// point...) are keyed to the count. Every other day takes the next unused
// line from QUIPS, in order, so nothing repeats. The morning after the last
// day says we're out; after that it's the plain reminder.
//
// Everything here is a pure function of (today, startDay), so a re-run of the
// 5-minute scan inside the 9am window always picks the same line.

export interface Quip {
  title: string;
  body: string;
}

export const RUN_LENGTH = 365;
export const PLAIN_QUIP: Quip = { title: 'Good morning', body: 'Check your map for the day' };

const DAY_MS = 86_400_000;
const BIRTH_YEAR = 1992; // 34 in December 2026, birthday October 1

// ---------- Calendar helpers (epoch-day based, no timezones: `day` is already local) ----------

interface Civil {
  y: number;
  m: number; // 1-12
  d: number;
  dow: number; // 0 = Sunday
}

function civil(day: number): Civil {
  const t = new Date(day * DAY_MS);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), dow: t.getUTCDay() };
}

// Day-of-month of the nth (1-based) `dow` in month m.
function nthWeekday(y: number, m: number, dow: number, n: number): number {
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  return 1 + ((dow - first + 7) % 7) + (n - 1) * 7;
}

// Victoria Day: the Monday on or before May 24.
function victoriaDay(y: number): number {
  const may24 = new Date(Date.UTC(y, 4, 24)).getUTCDay();
  return 24 - ((may24 - 1 + 7) % 7);
}

// Gregorian Easter (anonymous algorithm). Returns [month, day].
function easter(y: number): [number, number] {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return [month, day];
}

function dayOfYear(c: Civil): number {
  return Math.round((Date.UTC(c.y, c.m - 1, c.d) - Date.UTC(c.y, 0, 1)) / DAY_MS) + 1;
}

function isEasterOffset(c: Civil, offsetDays: number): boolean {
  const [em, ed] = easter(c.y);
  const target = new Date(Date.UTC(c.y, em - 1, ed) + offsetDays * DAY_MS);
  return target.getUTCMonth() + 1 === c.m && target.getUTCDate() === c.d;
}

const on = (m: number, d: number) => (c: Civil) => c.m === m && c.d === d;

// ---------- Calendar specials, highest priority first ----------

const DATE_SPECIALS: [(c: Civil) => boolean, (c: Civil) => string][] = [
  [
    on(1, 13),
    () =>
      "🎂 IT'S YOUR PARTNER'S BIRTHDAY. Say happy birthday before you open this map. They're a clinical psychologist. They'll know if you checked the map first. They always know.",
  ],
  [
    on(1, 6),
    () =>
      "🎂 It's your brother's birthday! It's also Epiphany, the day three wise men showed up with gifts after following a star. You don't need a star. Text your brother something unhinged. Suggested: 'Happy birthday. You're adopted. Mom told me.' Then open your map.",
  ],
  [
    on(10, 1),
    (c) => {
      const age = c.y - BIRTH_YEAR;
      return `🎂 HAPPY BIRTHDAY! ${age} years. Roughly ${(age * 365).toLocaleString('en-CA')} mornings, and only a handful came with a notification this good. You're a Libra, so you'll spend all day deciding whether to open the map. Decide yes. Then eat cake.`;
    },
  ],
  [
    on(12, 25),
    () =>
      'Merry Christmas 🎄 My gift to you: no task talk today. Okay, one: open the map, then put the phone down and go be with your people.',
  ],
  [
    on(12, 24),
    () =>
      "Christmas Eve. Santa's postal code is H0H 0H0, and Canada Post really does answer his mail. Santa has a list and checks it twice. You have a map. Check it once. Low bar.",
  ],
  [
    on(12, 31),
    () =>
      "Last day of the year. Tonight everyone pretends they'll be different next year. You WILL be different: you'll still be opening your map. Consistency is the most underrated flex. Happy New Year's Eve.",
  ],
  [
    on(1, 1),
    () =>
      'Happy New Year! You just finished a 940-million-kilometre lap around the sun, and you did none of the work. Take one step on your own: open the map.',
  ],
  [
    on(11, 11),
    () =>
      "Remembrance Day. 'In Flanders Fields' was written by a Canadian, Lt.-Col. John McCrae, in 1915. At 11am, take a moment. No jokes today. Lest we forget.",
  ],
  [
    on(7, 1),
    () =>
      "Happy Canada Day! 🇨🇦 Today we celebrate 41 million people who apologize to furniture when they bump into it. Stand on guard for thee, and also for your map.",
  ],
  [
    (c) => c.m === 10 && c.d === nthWeekday(c.y, 10, 1, 2),
    () =>
      "Happy Thanksgiving! The Canadian one: earlier, politer, and with fewer Black Friday stampedes. I'm thankful for you. You're thankful for the map. The map is thankful for nothing. It's a map.",
  ],
  [
    (c) => isEasterOffset(c, 0),
    () =>
      'Happy Easter. Jesus came back after three days. You only have to come back to your map after one night. He is risen. Are you?',
  ],
  [
    (c) => isEasterOffset(c, -2),
    () =>
      "Good Friday. A statutory holiday, which means everything is closed and you WILL discover you're out of milk at 4pm. Check the map now.",
  ],
  [
    on(10, 31),
    () =>
      'Happy Halloween 🎃 Scariest costume idea: a calendar of everything you forgot this year. Less scary: open your map and go as someone who remembers things.',
  ],
  [
    on(2, 14),
    () =>
      "Happy Valentine's Day ❤️ Roses are red, your map is a bubble chart. Tell your partner you love them before a clinical psychologist starts interpreting your silence.",
  ],
  [
    (c) => c.m === 5 && c.d === victoriaDay(c.y),
    () =>
      "Happy Victoria Day, a.k.a. May Two-Four: a long weekend named after a queen who died in 1901 and a 24-pack of beer. Canada's priorities are perfect. Map's open. (Is it? Open it.)",
  ],
  [
    (c) => c.m === 2 && c.d === nthWeekday(c.y, 2, 1, 3),
    () =>
      "Happy Family Day! (Or Louis Riel Day, or Islander Day, or Heritage Day, or just Monday if you're in Quebec.) Spend it with family. Spend four seconds with your map first.",
  ],
  [
    (c) => c.m === 8 && c.d === nthWeekday(c.y, 8, 1, 1),
    () =>
      "August long weekend: a holiday so undefined every province names it something else. Civic Holiday. Simcoe Day. Natal Day. Terry Fox Day. Your map, at least, knows what it's called.",
  ],
  [
    (c) => c.m === 9 && c.d === nthWeekday(c.y, 9, 1, 1),
    () => 'Happy Labour Day. The one day you are nationally encouraged to do nothing. Check the map, then do nothing with intent.',
  ],
  [
    (c) => c.m === 1 && c.d === nthWeekday(c.y, 1, 1, 3),
    () =>
      "It's Blue Monday, 'the most depressing day of the year,' a formula invented for a travel company's PR campaign in 2005. Your partner can confirm it's pseudoscience. Your map can give you something better to do than be sad.",
  ],
  [
    (c) => c.m === 3 && c.d === nthWeekday(c.y, 3, 0, 2),
    () =>
      "Daylight saving time. You lost an hour of sleep last night. The government stole it. I didn't. I'm still here at 9. (Unless you're in Saskatchewan, in which case: you're the only sane ones.)",
  ],
  [
    (c) => c.m === 11 && c.d === nthWeekday(c.y, 11, 0, 1),
    () =>
      "The clocks fell back. You got a whole extra hour of sleep and used it to sleep. That's fine. That's what it's for. Now open the map.",
  ],
  [
    on(3, 14),
    () =>
      'Happy Pi Day. 3.14159265358979323846… Your map has no circles that perfect, but the bubbles are trying. Open the map, then eat pie. Set your own π-orities.',
  ],
  [
    on(3, 15),
    () =>
      'Beware the Ides of March. On this day, over 2,000 years ago, Julius Caesar was stabbed 23 times by his friends. Your day can only go up from there. Check the map.',
  ],
  [
    on(3, 17),
    () =>
      "Happy St. Patrick's Day. Legend says St. Patrick drove the snakes out of Ireland. Ireland never had snakes. He just took the credit. Take credit for something today. Open the map.",
  ],
  [on(4, 1), () => 'Your map has been deleted.\n\n…\n\nApril Fools. It\'s fine. Or is it? Only one way to find out.'],
  [
    on(4, 20),
    () =>
      'Happy 4/20. Today your map is a memory aid in the most literal sense. You are going to need it. Light it up 🍃 (The app. Open the app.)',
  ],
  [
    on(4, 22),
    () =>
      "Happy Earth Day. The planet's map: 71% water, 29% land, 100% slightly on fire. Your map: much more manageable. Open it.",
  ],
  [on(5, 4), () => 'May the 4th be with you. These are the tasks you are looking for. Open the map, you must.'],
  [
    on(5, 25),
    () => "It's Towel Day. Don't panic. Know where your towel is. Know where your map is. (It's in the app.)",
  ],
  [
    on(6, 21),
    () =>
      "Summer solstice: the longest day of the year. Maximum daylight. Maximum time to do the stuff on your map. The sun showed up. Your turn.",
  ],
  [
    on(7, 20),
    () =>
      'On this day in 1969, humans landed on the moon using a computer weaker than a pocket calculator. You are holding a supercomputer. Use it to open a map. One small tap.',
  ],
  [
    (c) => dayOfYear(c) === 256,
    () =>
      "Happy Programmers' Day: the 256th day of the year, because 2⁸. Celebrate by deploying on a Friday. (Don't.) Map first.",
  ],
  [
    on(9, 19),
    () =>
      "Arrr, 'tis Talk Like a Pirate Day! Every pirate needs a treasure map. Yours be in the app, ye scallywag. X marks the tasks. Open it or walk the plank.",
  ],
  [
    on(10, 10),
    () =>
      "It's World Mental Health Day: your partner's Super Bowl. Thank them for their service. Then do one nice thing for your own brain: let the map do the remembering.",
  ],
  [
    (c) => c.m === 11 && c.d === nthWeekday(c.y, 11, 3, 3),
    () =>
      "It's GIS Day, a real international day celebrating maps and geographic information systems. This is our Christmas. Open the map like it's Christmas morning.",
  ],
  [
    on(12, 21),
    () =>
      "Winter solstice. The shortest day of the year. The sun is barely phoning it in today. Be better than the sun. Open the map.",
  ],
  [
    on(12, 26),
    () =>
      "Boxing Day. Nobody remembers why it's called that (something about giving boxes to servants). Today you box up leftovers and open the map.",
  ],
  [
    on(2, 2),
    () =>
      "Happy Groundhog Day. Wiarton Willie did or didn't see his shadow. Either way it's Groundhog Day, so I'll send you this exact notification again tomorrow. And the next day. And— (I won't. Open the map.)",
  ],
  [
    (c) => c.d === 13 && c.dow === 5,
    () =>
      'Friday the 13th. There is a word for fearing this day: paraskevidekatriaphobia. Your map is cursed too, with tasks. Open it, if you dare.',
  ],
];

export function dateSpecial(day: number): string | null {
  const c = civil(day);
  for (const [matches, body] of DATE_SPECIALS) if (matches(c)) return body(c);
  return null;
}

// ---------- Run milestones, keyed by 0-based index into the run ----------

export const INDEX_SPECIALS: Record<number, string> = {
  0: "This is the first of 365. A new one every morning for a year. Some are smart, most are stupid, a few are deranged. You won't know which until 9am. Now open your map.",
  6: "One-week streak! 🔥 If this were Duolingo, a green owl would be threatening your family by now. I'm nicer. Open the map.",
  41: "The answer to life, the universe, and everything. The question, it turns out, was 'what's on my map today?' Deep Thought was a productivity app all along.",
  68: 'Nice. Open the map. Nice.',
  99: "One hundred mornings. If you've opened the map every one of them, you're a machine. If not, I've been talking to myself for 100 days like a lunatic. Either way: 💯",
  182: 'Halfway. 182 down, 182 to go. I am running low on material. I am lying. I have so much more. It gets weirder. Open the map.',
  255: "That's 2⁸: one full byte of notifications. Tomorrow I overflow and need a ninth bit. Do not worry about it. Open the map.",
  299: 'THIS. IS. DAY 300! *kicks you into the map pit*',
  313: "Day 314, the hundredfold Pi Day. Your days are irrational and never-ending. The map makes them repeat less. Circle back to it.",
  359: "360 degrees. Full circle. You've turned all the way around and you're facing exactly where you started: the map. Five left.",
  364: "The last one. A whole year of these. I hope at least one made you laugh out loud on the toilet. Thank you for opening the map. Tomorrow… well. You'll see.",
};

export const FINALE =
  "That's it. I'm out. 365 mornings, 365 notifications, and I have nothing left. I gave you everything I had. From tomorrow it's just 'Check your map.' Like an animal. It's been an honour. Open the map one last time, for me. 🫡";

// ---------- The pool: one per ordinary day, in order, never repeated ----------

export const QUIPS: string[] = [
  "Your map has been ready since 5am. It's been waiting. Watching. It knows what you did. Open it.",
  "This notification is a Pavlovian experiment and you are the dog. Ding. Open the map. Who's a good test subject?",
  'I have your map. If you ever want to see it again, tap this notification. No cops.',
  "Schrödinger's map: until you open it, your day is simultaneously fine and a complete disaster.",
  "Hey, you. You're finally awake. You were trying to cross the border, right? Walked right into that map, same as us.",
  "Fun fact: wombats poop cubes. Your map is less impressive than that, but it's yours. Open it.",
  "BREAKING: Local game developer still hasn't opened map. Experts baffled. Map reportedly 'hurt, but not surprised.'",
  "I'm a push notification. I live for about four seconds on your lock screen, then I die. Make my short life mean something. Open the map.",
  'Wild MAP appeared!\n▸ FIGHT   ▸ BAG\n▸ OPEN    ▸ RUN\n(RUN is greyed out.)',
  'Cleopatra lived closer in time to the iPhone than to the building of the Great Pyramid. You live one tap from your map. Close the gap.',
  "Players don't read tutorials. You know this. You've made games. You've cursed players for it. Read the map, player.",
  "Ceci n'est pas une carte. This is not a map. It's a notification. The map is in the app. Magritte would want you to open it.",
  'Craigslist Missed Connections: You, in bed at 9am, glowing rectangle in hand. Me, your map. We locked eyes. Then you swiped me away. Call me.',
  "Hedonic adaptation means you'll get used to these, so I have to keep escalating. You have no idea what's coming. Open the map.",
  "Your future self sent a message back in time. It just says 'open the map, dipshit.' Time travel is expensive. They didn't waste words.",
  "Greenland isn't big, it's just close to the camera. Africa is 14 times bigger. Mercator lied to you your whole life. Your map won't.",
  'Variable-ratio reinforcement: the most addictive reward schedule known to psychology. Slot machines use it. Loot boxes use it. I use it. Open the map.',
  "Hinterland Who's Who: the Lesser Spotted Map-Checker. A shy creature, rarely seen before 9:05. [haunting flute music]",
  "If you open the map in the next 60 seconds, a stranger somewhere will find a toonie on the sidewalk. That's how the universe works now. I set it up.",
  'Narrator (Ron Howard): It would be another 40 minutes before the map was opened.',
  'Canadian neurosurgeon Wilder Penfield mapped the human brain by poking it while patients were awake. I smell burnt toast. Your map only needs one poke.',
  'Roughly 117 billion humans have ever lived, and every single one died without opening your map. Be the first to do it while alive.',
  "Are you a map? Because I keep getting lost in your— no. You're a person in bed. Open the actual map.",
  "Choose your own adventure: if you open the map, turn to page 47. If you don't, turn to page 12, where you are eaten by a grue.",
  'Yo, my dude, check your map.',
  'Your map is like an IKEA manual. Nobody wants to read it. Everyone needs it. Skip it and you get a wobbly day and three extra screws.',
  "Ricky would say: worst case Ontario, you open the map. Get two birds stoned at once. It's not rocket appliances.",
  'Sharks are older than trees. Your map is older than this notification. Respect your elders.',
  "Somewhere in Ontario there is a place called Punkeydoodles Corners. That's not a map joke. I just needed you to know. Open your map.",
  "Today's map has been reviewed by a panel of nine raccoons. Seven approved. Two ate the panel.",
  "Your producer wants an ETA on opening the map. Say 'two weeks.' Then do it in two seconds. Watch them cry.",
  "Rorschach test: what do you see in today's map? If you said 'tasks,' congrats, you're well-adjusted. If you said 'two moths fighting,' tell your partner.",
  "Fun fact: 'map' comes from the Latin 'mappa,' meaning napkin. So technically I'm reminding you to check your napkin. Do it.",
  "You miss 100% of the maps you don't open.\n— Wayne Gretzky\n— Michael Scott\n— Me, a cron job",
  "Your day has no navmesh. The map is the navmesh. Without it you'll walk into a wall forever like a 2004 NPC.",
  'Sex.\n\n…Now that I have your attention: open your map.',
  "Your partner is a clinical psychologist, so I'm legally required to ask: how does it make you feel that you haven't opened your map yet?",
  "The Milgram experiment showed people will do almost anything an authority figure tells them. I'm a push notification in a lab coat. Open the map.",
  "Two truths and a lie: 1) Octopuses taste with their arms. 2) Sloths can hold their breath for 40 minutes. 3) You've already opened your map today.",
  "Somewhere in Canada right now, a goose is chasing a man in a business suit across a parking lot. You're safe in bed. Use that privilege. Open the map.",
  "Your map: 'u up?'\n(It's 9am. You're up. Answer it.)",
  "Remember Neopets? Your Neopet is dead. It's been dead since 2009. Don't let your map go the same way.",
  'Your map was patched overnight. Patch notes: nerfed procrastination, buffed coffee, fixed a bug where the player forgets to open the map.',
  "Every atom in your body was forged in a dying star. Now those atoms are lying in bed ignoring a map. The stars are watching. They're embarrassed.",
  'Loading screen tip: the map can be opened at any time by tapping it. Most players never discover this.',
  'Error 404: Excuse Not Found. Open your map.',
  'Borges wrote about an empire whose map was so detailed it was the size of the empire itself. Yours fits in your pocket. Progress. Open it.',
  "There's a weather buoy at 0°N 0°E. Cartographers call it Null Island: it's where broken data goes to live. Don't be broken data. Open the map.",
  "Thorin's map had moon-letters you could only read under the right moon. Yours is readable right now. No dwarves required.",
  'The Toronto Maple Leafs last won the Stanley Cup in 1967. Your map wins every single day. Be on the winning team.',
  'Microdosing productivity: open the map for three seconds. Close it. Feel it kick in around lunch.',
  "As a game dev you know: if the waypoint isn't glowing, nobody goes there. Consider this your glowing waypoint. ✨",
  "I'm not saying it was aliens. But your map was generated at 5am by something no human has ever seen. Open it.",
  'Your map is the closest thing you have to a Horcrux. You put a piece of your soul in it every time you capture something. Protect it.',
  'Sisyphus pushed a boulder uphill for eternity. You have to tap a phone once a day. One must imagine you happy. Open the map.',
  "A moose can run 55 km/h and swim for kilometres without stopping. You can't open an app. Be more moose.",
  'Your map is spread out on the table, waiting for you.\n\n…That came out wrong. Or did it? Open it.',
  'Per my last notification, please open your map.\n\nBest regards,\nCron',
  'Rubber duck debugging works because explaining the problem out loud solves it. Your map is a rubber duck that already knows the answer.',
  'Born too late to explore the Earth, born too early to explore the galaxy, born just in time to explore your map.',
  "Your back hurts. Your knee clicks. You made a noise getting out of bed. The mid-thirties are a hell of a drug. Map's ready though.",
  "Somewhere in the multiverse there's a version of you who opened the map at 9:00:01. That version of you has abs. Just saying.",
  "Betteridge's law: any headline ending in a question mark can be answered 'no.' Will you open your map today? Break the law.",
  'The Kingdom Hearts timeline is easier to follow than your day without a map. Open it.',
  "Gordon Ramsay voice: This map is PERFECT. It's YOU that's raw. Open it, you donkey.",
  'There is a giant perogy in Glendon, Alberta and a giant nickel in Sudbury. Canada builds monuments to weird things. Build one to yourself: open the map.',
  "Fortune cookie: 'You will open a map today. Then you will eat a cookie. In bed.'",
  "Hit the map. Inhale those tasks. Hold it. Hold it. Exhale. You're productive now.",
  "Your brain is 2% of your body weight and burns 20% of your energy. Stop wasting it on remembering things. That's the map's job.",
  "Mission passed! Respect +\n(You'll see this once you open the map.)",
  "Ah shit, here we go again. Map's ready.",
  "Dear diary: today I sent a notification. I don't know if it was read. I live in a server in a dark room. I've never seen a map. Please open it for me.",
  "Microtransaction offer! Unlock today's map for just $0.00. Limited time only. Expires 5am.",
  "Zeno's paradox: to open the map you must first get halfway to opening it. Then halfway again. Mathematically you never arrive. Prove Zeno wrong.",
  'Dating a clinical psychologist is like having a free therapist, except you pay for it by being understood way too well. Anyway, map.',
  'Every great journey begins with a single step. Yours begins with a single tap. Lower bar. Clear it.',
  "Remember MapQuest? You'd print 14 pages of directions and the last page just said 'You have arrived.' Your map is better. Probably.",
  'Your map has i-frames. Nothing can hurt you while it is open. (This is not medically accurate.)',
  "A Toronto raccoon figured out how to open a 'raccoon-proof' green bin. You can figure out how to open your map.",
  'Haiku:\nMorning light arrives\nThe map waits, it does not judge\n(It judges a bit)',
  'The first rule of Map Club is you open the map. The second rule of Map Club is YOU OPEN THE MAP.',
  'There is a UFO landing pad in St. Paul, Alberta, built in 1967. No aliens ever came. They probably checked their map first and saw Alberta.',
  "Life moves pretty fast. If you don't stop and look at your map once in a while, you could miss it.",
  "Not to be dramatic, but if you don't open the map today I'll simply perish.",
  'Would you kindly open your map?',
  "Your day has entered Early Access. Expect bugs. The map is the roadmap. Don't refund it.",
  "Plato's cave: you've been staring at shadows on the wall (your lock screen). Turn around. The map is the light. Go.",
  'There is a town in Quebec called Saint-Louis-du-Ha! Ha!, exclamation marks and all. Your map has none. Bring the excitement it lacks.',
  "Your map has been aged in oak barrels since 5am. Notes of urgency, a hint of dentist, a long finish of 'oh right, that thing.'",
  "Today's quest: Open Map. Reward: 50 XP and a mild sense of control over your life.",
  "Fermi paradox: where is everybody? They all opened their maps and left. You're the last one.",
  "I see dead tasks. They don't know they're dead. Open the map and help them pass on.",
  "Freud would say your reluctance to open the map is about your mother. It's not. It's that your phone is across the room. Or is it?",
  'Remember the Bop It? Bop it. Twist it. Pull it. Map it.',
  'A Canada goose has been assigned to your case. Open your map before it finds you.',
  "Geese don't have teeth. They have serrated beaks and spiked tongues instead, which is worse. Nature gave them knives. Respect the goose. Check the map.",
  "If you're reading this, you're awake. If you're awake, you can open the map. Logic. Airtight. Socrates is clapping.",
  'Half-Life 3 will come out before you open your map at this rate.',
  "Coyote time: the few frames after you run off a ledge where you can still jump. You're in coyote time right now. Jump. Open the map.",
  'Hot take: maps are just spreadsheets that went to art school.',
  "Treasure maps never said 'X marks the spot where you do your laundry,' and that's why pirates were broke and smelled bad.",
  'Two-factor authentication:\n1) You exist ✅\n2) You opened the map ❌',
  "There are more trees on Earth than stars in the Milky Way. There's only one of today's map. Check it.",
  'It works on my machine. Does it work on yours? Open the map and find out.',
  "Hofstadter's law: everything takes longer than you expect, even when you account for Hofstadter's law. Except opening this map. That takes a second.",
  'Your Tamagotchi died because you went to school. Your map is more forgiving. Barely.',
  'Every RPG starts with the hero waking up in bed. The next step is always: open the map. You know the genre. Play your part.',
  "Imagine being a medieval cartographer: you don't know what's over there, so you draw a sea monster and go to lunch. Living the dream. Anyway, map.",
  'Dora had to sing to her map to make it work. You just have to tap it. Easiest quest in history.',
  'I got 40 ccs of map for you right here.',
  "This morning's map pairs well with coffee, regret, and a bottle of wine you shouldn't open at 9am.",
  'Choice paralysis: too many things to do, so you do none. The map already picked for you at 5am. Just follow the bubbles.',
  "Your map is made of bubbles. Pop one. Feel the dopamine. You're welcome.",
  "There's a polar bear jail in Churchill, Manitoba. Bears that cause trouble get locked up. You're one unopened map away.",
  "Is that a map in your pocket or are you just happy to see me?\n(It's a phone. With a map. Open it.)",
  "Your map is load-bearing. Don't ask what it's holding up. Just open it.",
  'Learned helplessness: when you stop trying because nothing works. Opening the map works. Every time. Unlearn it.',
  "Voyager 1 is over 24 billion kilometres away and still phoning home on 1977 tech. You're in bed with a supercomputer. Report to the map.",
  "It's dangerous to go alone. Take this: 🗺️",
  "Do you get to the Cloud District very often? Oh, what am I saying, of course you don't. Open the map.",
  "Ope. Sorry. Didn't see you there. Since you're here, could you maybe check your map? Sorry. Sorry. Sorry.",
  'Your day has a memory leak. The map is the garbage collector.',
  'CONFLICT (content): Merge conflict in today.\n<<<<<<< YOU\n=======\n>>>>>>> YOUR PLANS\nResolve in map.',
  "Your ancestors survived plagues, wars, and winters without central heating so you could lie in bed ignoring a map. Honestly? They'd relate. Open it anyway.",
  "Maslow's hierarchy of needs: food, shelter, safety, belonging, esteem, self-actualization, opening the map. Maslow missed the top tier.",
  "The best time to check your map was 20 years ago. The second best time is now. (The app didn't exist 20 years ago. So, now.)",
  "Your map is the main quest. Everything else is Gwent. Wind's howling.",
  "The mitochondria is the powerhouse of the cell. The map is the powerhouse of your morning. That's all you remember from Grade 9 bio and now there's this.",
  "You've been alive for over 12,000 days. This is the first time you've seen today's map. Make it count.",
  "Season Pass: 365 days of map. Every tier's reward is cosmetic. You're grinding it anyway. Open it.",
  'Do it. Open the map. Do it for the Vine.',
  'Road work ahead? Uh, yeah, I sure hope it does. Map ahead? Open it.',
  "Look at all those tasks. That's a lot of tasks. 🐔",
  "Your map is a love letter from yesterday-you to today-you. It's a little needy. Open it.",
  'Pathfinding solved: A* from bed to map. Cost: one tap. Heuristic: you know you want to.',
  "Stop right there, criminal scum! You've violated the law. Pay the court a fine or open your map.",
  'Your map is legally distinct from a to-do list. Our lawyers made us say that.',
  'Light from the sun takes eight minutes to reach you. This notification took milliseconds. You are the bottleneck.',
  "A dog would've opened the map by now. A dog. Dogs don't even have thumbs.",
  'Peak-end rule: people remember an experience by its best moment and its end. Make the best moment of this morning opening the map. Low bar. Fine.',
  'Your map: as reliable as a Canadian apologizing, as punctual as a Swiss train, as majestic as a moose in a Costco parking lot. Open it.',
  'Leeeeroy Jenkins! No plan, no map, just vibes. You know how that ended. Check the map.',
  "Indiana Jones had to stand in the Map Room at exactly the right time of day for the light to hit. It's 9am. This is the right time of day.",
  'Your partner knows the five stages of grief. Here are the five stages of map: denial, snooze, bargaining, Reddit, acceptance. Skip to five.',
  "The Stanley Cup has been used as a cereal bowl, a flower pot, and a baby's bathtub. Your phone has one job right now. The map.",
  'Nature documentary voice: Here we see the human in its natural habitat. It reaches for the glowing rectangle. Will it open the map… or Reddit? Nature is cruel.',
  "Chekhov's gun: if a task appears on the map in Act 1, it must go off by Act 3. Open the map. Find the gun.",
  "Remember blowing on N64 cartridges to make them work? It never actually helped. Your map works first try. Don't blow on your phone.",
  'Your map is like a sourdough starter. Check it every day or it gets weird. Feed it eyeballs.',
  'Map that shit, Miss Annabella.',
  "Newfoundland runs half an hour off from everyone else. If you're late opening the map, just say you're on Newfoundland time.",
  "Dildo, Newfoundland is a real town. So is Come By Chance, not far from Conception Bay. Newfoundland's map is a romance novel. Yours is just tasks. Open it anyway.",
  'Unity changed its pricing once and the whole industry rioted. Your map is free, forever. Calm down. Open it.',
  "You've spent 40 hours tuning a jump arc. You can spend four seconds on your map.",
  "Your morning is a cutscene you can't skip. The map is 'Press A to continue.' Press A.",
  "BREAKING: Scientists have discovered a new colour. It's the colour of you opening your map. They're calling it 'Finally.'",
  "You can lead a horse to water but you can't make it open its map. You're the horse in this one.",
  'Your map is a Libra too: balanced, charming, and slightly indecisive about what to put first. Help it out. Open it.',
  'Atlas had to hold up the entire sky. You just have to hold up your phone. Weak.',
  'Wake and bake?',
  'The trolley problem, except the trolley is your day and the lever is the map. Pull it.',
  "Ship of Theseus: if every task on your map gets replaced, is it still your map? Yes. It's rebuilt from scratch every morning. Open it.",
  "Coffee is a drug. Sugar is a drug. Dopamine is a drug. This notification is your dealer. First map's free. They're all free.",
  'Your save file is ready.\n▸ Continue\n▸ Open map\n▸ Both (recommended)',
  "Pascal's Wager for maps: open it and there's nothing important, you lose four seconds. Don't, and there is, you lose everything. Open it.",
  "You have about 16,000 mornings left, if you're lucky. This is one of them. Spend four seconds of it on the map.",
  'Your map has been rendered at 4K 120fps. No shader compilation stutter. Cherish this.',
  "Somewhere, someone just said 'it's a quick fix.' That person is now in hell. You're not. You have a map. Open it.",
  'Known issue: user does not open map.\nWorkaround: this notification.\nFix ETA: never.',
  "Occam's razor: the simplest explanation for why you forgot that thing is that you didn't open the map.",
  'Back in my day we had to rewind VHS tapes before returning them to Blockbuster. You can tap one (1) map.',
  'Bluetooth is named after a Viking king who allegedly had a dead tooth. Your map is named after a napkin. Respect both. Open one.',
  'Limerick:\nA dev in the Great White North\nbuilt a map to help sort things forth\nbut forgot it each day\nso a bot had to say:\nOPEN THE MAP (I ran out of rhymes)',
  'Your map:\n✅ built\n✅ ranked\n✅ waiting\n❌ opened\nOne checkbox to go.',
  'In space, no one can hear you scream. In bed, everyone can hear you groan. Open the map.',
  "Columbus didn't have an accurate map, thought he was in India, and named everybody wrong. Five hundred years of consequences. Check your map.",
  'The X-Files was right. The truth is out there. Specifically: on your map.',
  'Your map was assembled by a robot with no hands, no eyes, and a deep understanding of your neuroses. Treat it kindly.',
  "Stockholm syndrome: when you start to love the notification that wakes you every morning. We're getting there, aren't we? Open the map.",
  "Juice it. Add screen shake. Particles. A satisfying little 'pop.' No? It's just a map? Still open it.",
  "North-up maps are just a convention. There's no 'up' in space, and Australians sell maps with the south on top. Your map has no up. It's bubbles. Be free.",
  'The Flat Earth Society has members all around the globe. Your map has tasks all around the screen. Check them.',
  "Heisenberg says you can't know exactly where you are and how fast you're going. The map says: you're in bed, going nowhere. Uncertainty resolved.",
  'There is a full-size Starship Enterprise replica in Vulcan, Alberta. Beam me up. To the map.',
  "Today's forecast: 100% chance of map. Scattered tasks in the afternoon. Mild existential dread clearing by evening.",
  'Hey! Listen! Hey! Listen! Hey! Map! Hey! Listen!',
  'New map just dropped.',
  "Your morning has been procedurally generated. Seed: 9AM. Map's ready.",
  'A group of crows is a murder. A group of owls is a parliament. A group of tasks is your map. Address the parliament.',
  'A group of flamingos is called a flamboyance. Today your tasks are a flamboyance. They dressed up for you. Go see.',
  "The Ebbinghaus forgetting curve says you've already forgotten most of yesterday. Your map hasn't. Smug little thing.",
  'The Zeigarnik effect: unfinished tasks haunt you more than finished ones. Your map is a ghost detector. Who you gonna call?',
  "Hi, it's the map. I'm not mad. I'm just disappointed. I'm also a little mad.",
  'Your partner can read your mind. Your map can read your calendar. Between the two of them, you have nowhere left to hide.',
  'A wizard is never late, nor is he early. He arrives precisely when he means to. Your map arrived at 5am. You, however—',
  "Press F to pay respects to everyone who didn't check their map today.",
  'All your base are belong to us. All your tasks are belong to map.',
  "Kept you waiting, huh? (Since 5am. The map. It's been waiting.)",
  "Thank you Mario! But your map is in another castle.\n\nJust kidding. It's right here. Tap.",
  'Praise the sun. Then open the map.',
  'Rip and tear, until it is done. (Your tasks. The map has the list.)',
  'Stay a while, and listen. To your map.',
  'You must gather your party before venturing forth. Party: you, coffee, the map.',
  'OBJECTION! To you not opening the map.',
  "Every game dev's nightmare: the player ignores the main quest to pet a dog for 40 minutes. Fine. Pet the dog. Then open the map.",
  "Playtesters can't find the obvious door. You can't find the obvious app. We're all playtesters in someone else's game.",
  "Level design 101: if the player doesn't know where to go, that's a design problem. The map is your level design. Fix it.",
  "Scope creep alert: you've added 14 things to today in your head. The map has the real list.",
  'QA found 437 bugs in your day. The map has them sorted by severity.',
  'Silksong came out. Anything is possible. Even you opening your map on time.',
  "Unreal can push billions of polygons. Your map is a dozen bubbles. And it's still the most important scene you'll render today.",
  "This notification's lighting was pre-baked at 5am. Real-time decisions are on you. Open the map.",
  "New Game+: same day, harder difficulty, but you've got a map now.",
  'You died.\nRespawn at map?\n[YES]   [ALSO YES]',
  'Tutorial: Press [THUMB] to open map. Hold [THUMB] to skip cutscene. Mash [THUMB] to scroll Reddit instead. (Don\'t.)',
  "Steam reviews for your day so far: Mixed. Most common complaint: 'player never opened the map.'",
  "Ping! Ping! Ping! Ping! That's me spamming the minimap. Open it.",
  'Fog of war is lifting. Open the map before the enemy AI rushes you.',
  'You are being invaded by Dark Spirit: Your Responsibilities. Check the map.',
  'Loading screen tip: geese cannot be killed. Avoid geese.',
  'Loading screen tip: eating breakfast restores 30% stamina. Opening the map restores 100% of the things you forgot.',
  "Snake? Snake?! SNAAAAAKE!\n…he didn't check his map.",
  'War. War never changes. Your map does, though. Every single day.',
  'The cake is a lie. The map is not.',
  'One does not simply walk into Mordor. One does, however, simply open the map.',
  "Your map is a mirror. Not literally, that would be a weird app. But spiritually.",
  "Today is the youngest you'll ever be again. Also the oldest you've ever been. Open the map, you ageless enigma.",
  'In five billion years the sun will swallow the Earth and your map will be gone. Check it while you can.',
  "Memento mori. Memento mappa. (Remember you'll die. Remember the napkin. I mean the map.)",
  "Socrates said the unexamined life is not worth living. He didn't mention the unexamined map, but he'd hate that too.",
  'Descartes: I think, therefore I am. You: I map, therefore I remember. Open it, philosopher.',
  'Nietzsche: if you gaze long into the abyss, the abyss gazes back. If you gaze into the map, it shows you your dentist appointment.',
  "Jung (allegedly): until you make the unconscious conscious, it will direct your life and you'll call it fate. Until you open the map, it'll direct your day and you'll call it 'oh shit.'",
  'Boltzmann brains: hypothetical minds that flicker into existence for an instant out of random noise. You might be one. Better check the map while you exist.',
  "Simulation theory: if we're in a simulation, this notification was placed here by a dev. I'm the dev. Open the map.",
  "Bananas are berries. Strawberries aren't. Nothing is real. Your map is real. Hold onto it.",
  "A day on Venus is longer than its year. On Venus you'd have more time to open your map. You're not on Venus. Go.",
  'Honey never spoils. Your map spoils every day at 5am. Eat it fresh.',
  "Napoleon wasn't short. He was average height; British cartoonists just hated him. Your map doesn't hate you. Open it.",
  'Fold a piece of paper 42 times and it would reach the moon. Tap your phone once and it opens your map. Pick your battles.',
  'Octopuses have three hearts and, arguably, nine brains, and none of them are as conflicted as you about opening a map.',
  'Tardigrades can survive the vacuum of space. You can survive opening a productivity app.',
  'The shortest war in history, Britain vs. Zanzibar, lasted under 45 minutes. Your hesitation is now longer than a war. Open the map.',
  "Kangaroos can't walk backward. Neither can time. Open the map and hop forward.",
  "Scotland's national animal is the unicorn. Canada's is the beaver. Yours is whatever creature opens its map before 9:05.",
  'Canada has more lakes than the rest of the world combined. And yet: one map. One person. Zero opens so far.',
  "Lake Superior holds about 10% of the world's surface fresh water. Your map holds 100% of your plans. Hydrate your brain.",
  "Hawaiian pizza was invented in Chatham, Ontario, by a Greek immigrant. Nothing is what it seems. Except your map. Your map is exactly what it seems.",
  "Insulin: discovered in Toronto. Basketball: invented by a Canadian. The Canadarm: went to space. You: haven't opened one map. Shame on the nation.",
  'Superman was co-created by a guy from Toronto, and the Daily Planet started out as the Daily Star, after the Toronto Star. Look! Up in the sky! No, at your phone. The map.',
  "Canada and Denmark spent decades 'fighting' over a rock in the Arctic by leaving each other bottles of booze. Diplomacy is a map with liquor. Open yours.",
  'Thieves once stole about $18 million worth of maple syrup from a strategic reserve in Quebec. You can\'t steal four seconds for your map?',
  'Alberta has been officially rat-free since the 1950s. Dream big. You can be map-checked by 9:05.',
  "Flin Flon, Manitoba is named after a character in a pulpy sci-fi novel. Your map is named after a napkin. We've been over this. Open it.",
  'Wawa, Ontario has a 28-foot steel goose. It sees everything. Open the map.',
  "Drake started from the bottom, now he's here. You started from the bed, now you're… still in bed. Open the map.",
  "Celine Dion's heart will go on. Will your day? Check the map.",
  'Poutine is just fries with a gravy-and-cheese DLC. Your map is your day with a clarity DLC. Install it.',
  'Ketchup chips taste like a vinegar ambush and Canadians love them anyway. Your map is much easier to love. Open it.',
  'Nanaimo bars. Butter tarts. Your map. Three Canadian treats. Only one has zero calories.',
  "Sorry to bother you, eh. Just a quick wee map check if that's alright. No pressure. (There's a little pressure.)",
  'Vérifiez votre carte. Check your map. Federal bilingualism requirements met. Open it.',
  'Your toque is on. Your map is open. Pick at least one.',
  "The Wow! signal: in 1977 a radio telescope caught a 72-second burst from space that's never been explained. This notification is less mysterious. Answer it.",
  'Heat death of the universe: roughly 10¹⁰⁰ years away. Your map expires at 5am. Prioritize.',
  'Right now about 30 trillion cells in your body are cooperating so you can ignore this notification. Show them some respect. Open the map.',
  "You're moving at over 1,000 km/h right now just from the Earth spinning. And yet you can't move your thumb two centimetres to open the map.",
  'This meeting could have been an email. This email could have been a map. Open the map.',
  "Just circling back on that map. Let's take this offline, by opening the app. Synergy.",
  "Quick sync? It's about your map. Five seconds. Cameras optional. Pants optional.",
  "This message will self-destruct in five seconds. The map won't. Open it.",
  "Good morning to everyone except people who don't open their maps.",
  'Hello from the other side. I must have called a thousand times. To tell you to open your map.',
  'Life is meaningless and then you die. But before that: a map. Check it.',
  "No joke today. Just: I'm proud of you. Now open the map, nerd.",
  "Wholesome one: you are loved, you are capable, and your map is ready. Go get 'em.",
  "Your map has a secret on it today. (It doesn't. But now you're going to look. Gotcha. Classic operant conditioning.)",
  'Every time you open the map, a goose somewhere loses its will to fight. Save humanity.',
  'Would you rather fight one horse-sized goose or open your map? Correct answer: map. That goose would end you.',
  "Would you rather know the exact date of your death, or what's on today's map? Only one is currently available. Tap.",
  "Scientists agree: 10 out of 10 people who opened their map are no longer people who haven't opened their map.",
  "Knock knock.\nWho's there?\nAtlas.\nAtlas who?\nAt-las you're awake! Open the map.",
  "What did the map say to the compass? 'You're so direct. I love it.' Open the map.",
  "I've been mapping these jokes for weeks. Some are plain bad. Some just plateau. Today has its ups and downs, but contour-y to popular belief, you'll be fine. Map.",
  "Map puns, rated: 'I'm not lost, I'm on an unexplored route.' 6/10. 'Legend has it you opened the map.' 9/10. Make the legend true.",
  'Latitude: unknown. Longitude: unknown. Attitude: open the map, please.',
  "My compass points north. My map points at your tasks. My moral compass points at 'maybe open the map, champ.'",
  'Mercator walked so your bubble map could run.',
  'If the universe is infinite, wouldn\'t atoms reform in the same configuration one day and you\'ll be alive again?',
  "Your liver wants you to know it's doing its best. Your map is also doing its best. Everyone's trying. Open it.",
  "Your map knows what you did last summer. And what you're doing Tuesday. Check it.",
  'Microwave ding, but it is your brain. 🛎️ The map is hot. Grab it.',
  'Ancient Romans read the future in animal guts. You have an app. Embrace modernity. Open the map.',
  'Medieval monks spent years illuminating a single manuscript. A machine wrote your map at 5am in seconds. Show it some reverence anyway.',
  'Vikings believed you had to die in battle to reach Valhalla. You just have to open the map to reach 9:01. Much easier afterlife.',
  'Your inner child wants to open the map. Your inner teen thinks maps are cringe. Your inner thirty-something has a sore knee. Majority rules.',
  'Saturn is less dense than water. It would float in a big enough bathtub. Your tasks would sink. Fish them out. Map.',
  'The Eiffel Tower grows about 15 cm in the summer heat. Your to-do list grows faster. Map.',
  "Remember LimeWire? Downloading 'linkin_park_numb_REAL.mp3' and getting a virus? This map is safe. Open it.",
  'You once spent six hours mining iron in RuneScape. You can spend six seconds on your map.',
  "Remember sneaking Flash games at school when the teacher wasn't looking? Your map is like that, except productive and allowed.",
  "Your MSN status is set to Away. It's not 2006. Come back. Open the map.",
  "Y2K didn't end the world. Neither will opening your map. Low stakes. Do it.",
  'Harambe died for this. Open the map.',
  "Your map is like a horoscope, except it's based on stuff you actually told it. Mercury is in retrograde. Your dentist is Tuesday.",
  "Today's map contains zero jump scares. (Unless something's overdue. Then one jump scare.)",
  "Your map is in your phone. Your phone is in your hand. Your hand is attached to you. You're so close. You're SO close.",
  'You have unread quests. At least one of them is laundry. Even heroes do laundry.',
  "Plot twist: the map was inside you all along.\n\nNo it wasn't. It's in the app. Open the app.",
  'Sun\'s up. Map\'s up. Is anything else up? Your blood pressure, I mean. Open the map and calm down.',
  'Your map is gluten-free, sugar-free, and actually free. Unlike therapy. (Unless you sleep next to the therapist.)',
  "Ask your partner whether 'compulsively checking a map every morning' is in the DSM. If it is, great: we did it. A diagnosis.",
  "Cognitive distortion: 'I'll remember it.' Evidence against: you needed a notification to remember to check the thing you built to remember things.",
  "Dunning–Kruger check: if you're confident you don't need the map today, you definitely need the map today.",
  "Marshmallow test: wait 15 minutes and you get two maps. (You don't. There's one map. Open it now.)",
  "Impostor syndrome says you don't deserve this map. The map says: shut up and open me.",
  "Little Albert was conditioned to fear white rats. You're being conditioned to love 9am. Stop resisting.",
  'Decision fatigue is real. Your map made dozens of decisions for you at 5am while you slept. Free labour. Use it.',
  "Baader-Meinhof phenomenon: now that you've read this, you'll notice maps everywhere today. Start with yours.",
  "Parkinson's law: work expands to fill the time available. The map shrinks it back. Open it.",
  "Murphy's law: anything that can go wrong will. Map's law: anything on the map gets remembered. Choose your law.",
  "Sturgeon's law: 90% of everything is crap. The 10% that isn't is on your map.",
  'The Overview Effect: astronauts who see Earth from orbit come back changed, everything suddenly connected. You can see your whole day from bed. Basically the same.',
  'Your map is a Psychic-type Pokémon. It knows things. Open it before it evolves.',
  "Somewhere in the world it's already tomorrow. Somewhere it's still yesterday. Here, it's map o'clock.",
  "Space is cold. Bed is warm. The map is right there. You don't even have to leave the warm.",
  'Your map has been blessed by a priest, a rabbi, and a goose. The goose was the most aggressive about it.',
  "Today's map: 100% organic, free-range, ethically sourced from your own brain.",
  'Drink water. Stretch. Open the map. In that order, or reverse. Just do all three.',
  "Congratulations! You've been selected to receive ONE (1) FREE MAP. No catch. Just tap. (The only legit version of this message you'll ever get.)",
  "The irony that you need a reminder to open your reminder app is not lost on me. I'm a reminder for a reminder. It's reminders all the way down.",
  'Your map is ready. Your coffee is hopefully ready. Your partner is analyzing why you checked the map before saying good morning. Say good morning first.',
  'Nobody:\nAbsolutely nobody:\nMe, at 9am, every single day: OPEN THE MAP',
  "Today's map has been fact-checked by a team of moose. They found nothing wrong. They're moose. They can't read. Open it anyway.",
  "Act 1: you open the map. Act 2: complications. Act 3: triumph. We can't get to Act 2 without Act 1.",
  "In medias res: we're starting in the middle of your day. Here's the map to catch you up.",
  "To map, or not to map. Whether 'tis nobler to suffer the slings and arrows of forgotten tasks, or— no. Map.",
  "Roses are red, violets are blue, I am a cron job, and I'm awake before you.",
  'Your map is crispy, warm, and ready, like a BeaverTail. Except with tasks instead of cinnamon sugar. Sorry.',
  "Milk comes in bags in parts of Canada and nobody outside Canada believes it. Nobody believes you'll open the map either. Prove them all wrong.",
  "Your day is a Jenga tower. The map shows which blocks are load-bearing. Don't pull the dentist.",
  "Cost of not opening the map: unknown. Cost of opening it: one tap. Expected value says tap. I did the math. I'm a computer.",
  'Every morning I compete with Reddit, Instagram, and your email for your first tap. I have no algorithm. Just love. Pick me.',
  'Lewis and Clark drew their map as they went. You have a finished one. They would be so jealous.',
  "Magellan's expedition was the first to sail around the world. Magellan himself died halfway. Don't be Magellan. Check the map.",
  'The Bermuda Triangle is statistically no more dangerous than any other busy stretch of ocean. Your memory, however, is a Bermuda Triangle. Map.',
  'Somewhere right now, someone is playing a game you worked on with no idea you exist. That is beautiful. Anyway. Map.',
  'Your map is like a fine cheese: best enjoyed in the morning, at room temperature, alone, in your underwear.',
  'The real treasure was the tasks we forgot along the way. Open the map so you stop forgetting them.',
  "Every mall in Canada has a 'You Are Here' dot, and you've still never felt more lost than right now. Open the map.",
  'The Doomsday Clock is closer to midnight than it has ever been. Your map is about two seconds from being opened. Close one of those gaps.',
  "You're a cluster of stardust running on caffeine and spite. Open the map, stardust.",
  'You are the main character. The map is your quest log. Some NPCs are waiting and they are getting visibly annoyed.',
  "That side quest you've been ignoring grew legs. It's on the map now. It's walking.",
  "If a tree falls in a forest and nobody checks the map, does it make a sound? Yes. And now it's on your map as 'deal with tree.'",
  "Tell your partner 'I'm just checking my map' in a really suspicious voice. Watch them try not to analyze it.",
  'Screenshot this and send it to someone with zero context. Then open your map.',
  "Send your brother a text that just says 'map.' Nothing else. Just 'map.' Then open your map.",
  "Tell your partner you've developed a parasocial relationship with a push notification. Report back on what they say. Then open the map.",
  "Today's challenge: use the word 'cartography' in a sentence at work. Then open the map. Mostly the second one.",
];

// ---------- Picking today's line ----------

function special(day: number, index: number): string | null {
  return dateSpecial(day) ?? INDEX_SPECIALS[index] ?? null;
}

// `today` and `startDay` are local epoch days (days since 1970-01-01 in the
// user's own timezone). startDay is the first morning a quip went out.
export function quipFor(today: number, startDay: number): Quip {
  const index = Math.max(0, today - startDay);
  if (index > RUN_LENGTH) return PLAIN_QUIP;
  if (index === RUN_LENGTH) return { title: `Day ${RUN_LENGTH + 1}`, body: FINALE };

  const title = `Day ${index + 1}`;
  const s = special(today, index);
  if (s) return { title, body: s };

  // Ordinary day: the next line nobody has seen yet.
  let used = 0;
  for (let i = 0; i < index; i++) if (!special(startDay + i, i)) used++;
  return { title, body: QUIPS[used % QUIPS.length] };
}

// How many pool lines a run starting on `startDay` uses. For the tests: the
// pool must never wrap inside a run, whatever day it starts on.
export function poolLinesUsed(startDay: number): number {
  let used = 0;
  for (let i = 0; i < RUN_LENGTH; i++) if (!special(startDay + i, i)) used++;
  return used;
}
