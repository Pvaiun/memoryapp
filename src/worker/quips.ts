// The 9am "check your map" nudge, one new line a day for a year (§11).
//
// The run starts the first morning a quip actually goes out (the push scan
// passes that day in) and lasts RUN_LENGTH days. The title is just the date.
// Birthdays and holidays are keyed to the calendar and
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
export const PLAIN_BODY = 'Check your map for the day';

// Lines are written the way people type on a phone: autocorrect capitalizes
// the first letter, the start of each sentence and a lone 'I'; nothing else.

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

// Construction holiday: the last two full weeks of July, starting on the
// second-to-last Sunday. Keyed to the Monday, the first workday nobody works.
function constructionHolidayMonday(y: number): number {
  let lastSunday = nthWeekday(y, 7, 0, 1);
  while (lastSunday + 7 <= 31) lastSunday += 7;
  return lastSunday - 7 + 1;
}

// ---------- Calendar specials, highest priority first ----------
//
// Quebec's calendar, not the rest of Canada's: Fête nationale and Journée
// nationale des patriotes are holidays here; Family Day and the August civic
// holiday aren't (they get a line anyway, about not having them).

const DATE_SPECIALS: [(c: Civil) => boolean, (c: Civil) => string][] = [
  [
    on(1, 13),
    () =>
      "It's your partner's birthday. Say happy birthday before you open this. They're a clinical psychologist. They'll know which one you did first. They always know",
  ],
  [
    on(1, 6),
    () =>
      "It's your brother's birthday 🎂 text your brother something unhinged. Suggestion: 'happy birthday. Mom told me you were an accident.' Then come back for the map",
  ],
  [
    on(10, 1),
    (c) =>
      `Happy birthday 🎂 ${c.y - BIRTH_YEAR} looks insane on you. Take the day. The map's there if you want it but honestly? It's your birthday. Do whatever you want`,
  ],
  [
    on(12, 25),
    () => "Merry Christmas 🎄 no bits today. Put the phone down. (Ok glance at the map first. THEN put the phone down)",
  ],
  [
    on(12, 24),
    () =>
      "Christmas eve. Santa's postal code is H0H 0H0 and Canada Post actually answers his letters. He checks his list twice. You could check your map once",
  ],
  [
    on(12, 31),
    () =>
      "Last day of the year. Tonight everyone's gonna say 'new year new me.' You're gonna say 'new year same map.' Honestly the more stable option",
  ],
  [on(1, 1), () => "Happy New Year 🥂 if you're hungover, the map is being gentle with you today. Probably. I didn't check"],
  [on(11, 11), () => 'Remembrance Day. No bit today. At 11, take a minute. Lest we forget'],
  [
    on(7, 1),
    () =>
      "Happy Canada Day / moving day 📦 half of Montreal is carrying a couch down a spiral staircase right now. If that's you, I'm so sorry. Map's up when you put the couch down",
  ],
  [
    on(6, 24),
    () =>
      "Bonne Fête nationale ⚜️ go drink in a park and sing songs you only know half the words to. The map can wait till tomorrow. (It can't. But it'll understand)",
  ],
  [
    (c) => c.m === 10 && c.d === nthWeekday(c.y, 10, 1, 2),
    () => "Happy Thanksgiving 🦃 I'm thankful for you. The map is thankful for you. The turkey is not thankful for anyone",
  ],
  [
    (c) => isEasterOffset(c, 0),
    () => 'Happy Easter 🐣 Jesus came back after three days. You only have to come back to the map after one night. He is risen. Are you?',
  ],
  [
    (c) => isEasterOffset(c, -2),
    () =>
      "Good Friday. Everything's closed and you're gonna realize you're out of milk at 4pm. The dep's open though. The dep is always open",
  ],
  [
    on(10, 31),
    () =>
      'Happy Halloween 🎃 scariest costume: your unopened map. Second scariest: someone from Toronto at a Montreal party',
  ],
  [
    on(2, 14),
    () =>
      "Happy Valentine's 💌 roses are red, your map is a bubble chart. Tell your partner you love them before a clinical psychologist starts interpreting your silence",
  ],
  [
    (c) => c.m === 5 && c.d === victoriaDay(c.y),
    () =>
      "Happy Journée nationale des patriotes, which is what Quebec calls Victoria Day because Quebec said 'no thanks' to the queen. Long weekend either way. Map's up",
  ],
  [
    (c) => c.m === 7 && c.d === constructionHolidayMonday(c.y),
    () => "Construction holiday starts today. The workers are gone for two weeks. The cones stay. The cones are in charge now",
  ],
  [
    (c) => c.m === 2 && c.d === nthWeekday(c.y, 2, 1, 3),
    () => "Ontario has the day off today for 'Family Day.' Quebec doesn't. Sorry. Map's up",
  ],
  [
    (c) => c.m === 8 && c.d === nthWeekday(c.y, 8, 1, 1),
    () => "Half the country has a long weekend today. Not Quebec. We get the map instead. It's basically the same",
  ],
  [
    (c) => c.m === 9 && c.d === nthWeekday(c.y, 9, 1, 1),
    () => "Labour Day. The one day you're encouraged to do absolutely nothing. Check the map, then do nothing on purpose",
  ],
  [
    (c) => c.m === 1 && c.d === nthWeekday(c.y, 1, 1, 3),
    () =>
      "It's Blue Monday, 'the saddest day of the year,' which a travel company literally made up for an ad in 2005. Ask your partner about it, they'll be so mad. Map's up",
  ],
  [
    (c) => c.m === 3 && c.d === nthWeekday(c.y, 3, 0, 2),
    () => "The clocks went forward and stole an hour of your sleep. I didn't. I'm still here at 9. Map's up, groggy",
  ],
  [
    (c) => c.m === 11 && c.d === nthWeekday(c.y, 11, 0, 1),
    () => "You got an extra hour of sleep last night. You're welcome (I had nothing to do with it). Map's up",
  ],
  [on(3, 14), () => "Happy Pi Day 🥧 3.14159… that's all I've got. Map's up"],
  [
    on(3, 15),
    () => 'Beware the Ides of March. Caesar got stabbed 23 times by his friends today. Your group chat is probably fine. Map\'s up',
  ],
  [
    on(3, 17),
    () =>
      "Happy St Patrick's. Montreal's parade is one of the oldest in North America and someone on Crescent is already drunk. Map's up",
  ],
  [on(4, 1), () => "Your map got deleted\n\n\n\nJk. Happy April Fools. It's fine. (Go check)"],
  [on(4, 20), () => "Happy 4/20 🍃 the SQDC's gonna be packed. Map's up for when you need to remember what you were doing"],
  [on(4, 22), () => 'Happy Earth Day 🌍 71% water, 29% land, 100% slightly on fire. Your map is in better shape than the planet'],
  [on(5, 4), () => 'May the 4th be with you. These are the tasks you are looking for'],
  [on(5, 25), () => "Towel Day. Don't panic. Know where your towel is. Know where your map is"],
  [on(6, 21), () => "Longest day of the year ☀️ sun's out till like 9pm. No excuses, but also no rush. Map's up"],
  [
    on(7, 20),
    (c) =>
      `${c.y - 1969} years ago today people landed on the moon with less computing power than your toaster. You have a phone. Map's up`,
  ],
  [
    (c) => dayOfYear(c) === 256,
    () => "Happy Programmers' Day, the 256th day of the year. Go merge something without testing it. (Don't.) Map's up",
  ],
  [on(9, 19), () => "Arr it be Talk Like a Pirate Day. Yer treasure map be ready. X marks yer tasks. Arrrr"],
  [
    on(10, 10),
    () =>
      "World Mental Health Day. It's your partner's super bowl. Tell them they're doing amazing. Then be nice to your own brain: let the map do the remembering",
  ],
  [
    (c) => c.m === 11 && c.d === nthWeekday(c.y, 11, 3, 3),
    () => "It's GIS Day, which is a real holiday for maps. It's basically the map's birthday. Go say hi",
  ],
  [on(12, 21), () => "Shortest day of the year. The sun sets at like 4. Your map is the brightest thing you'll see today, sadly"],
  [on(12, 26), () => "Boxing Day. Go buy a tv you don't need. Or don't. Map's up either way"],
  [
    on(2, 2),
    () => "Groundhog Day. So I'll be sending you this exact notification tomorrow. And the day after. And the day after that. (Jk. Map's up)",
  ],
  [
    (c) => c.d === 13 && c.dow === 5,
    () => "Friday the 13th. The fear of today is called paraskevidekatriaphobia. The map isn't scared. Be like the map",
  ],
];

export function dateSpecial(day: number): string | null {
  const c = civil(day);
  for (const [matches, body] of DATE_SPECIALS) if (matches(c)) return body(c);
  return null;
}

// ---------- Run milestones, keyed by 0-based index into the run ----------

export const INDEX_SPECIALS: Record<number, string> = {
  0: "Ok so here's the deal. Every morning for a year, something new. You won't see any of them coming. This is day one. Map's up",
  6: "One week streak 🔥 if I were Duolingo I'd be threatening your family by now. I'm not. Yet",
  41: "Day 42. The answer to life, the universe and everything. Turns out the question was 'what's on my map.' We're so back",
  68: 'Day 69. Nice',
  99: "100 days. We've talked every single day for 100 days. This is the longest relationship I've ever been in 💯",
  182: 'Halfway. 182 down, 182 to go. I have so many left. They get worse. (Better)',
  255: "Day 256. That's 2⁸. A full byte of notifications. You're a developer, you get it. Nobody else would get it. Map's up",
  299: 'THIS. IS. DAY. 300.',
  313: "Day 314. I wanted to do a pi joke today but I'm saving my energy. Map's up",
  359: "Day 360. Full circle. Five left. I'm getting emotional",
  364: 'Last one. A whole year. Thank you for opening the map (most days). Tomorrow… you\'ll see',
};

export const FINALE =
  "Ok so. I'm out. That was 365. I have nothing left, I gave you everything. From tomorrow it's just 'check your map for the day' like an animal. It's been an honour. Open the map one last time for me 🫡";

// ---------- The pool: one per ordinary day, in order, never repeated ----------
//
// Roughly seasonal for a run that starts mid-December: winter lines first,
// then spring, summer and fall. Running bits (the raccoon, the map's love
// life, my therapist, the map's influencer career) are spread through it.

export const QUIPS: string[] = [
  // winter
  'It would be so funny if you opened the map right now',
  'Your day has requested to follow you. Accept?',
  'The map said your name in its sleep',
  "We need to talk. (About the map) (it's ready) (we're fine)",
  "I'm in your walls. Jk I'm in your phone. Same thing. Map's up",
  "Montreal in January: grey sky, grey snow, grey slush. Your map's in colour though",
  "Your map is wearing your hoodie and pretending it's not waiting for you",
  "Today's notification is sponsored by your map. Use code MAP for 0% off your responsibilities",
  "The snow removal trucks were beeping at 3am so I figured you were up anyway. Map's ready",
  'You look like someone who opens the map on the first date',
  "Your map texted me asking if you're mad at it. Are you? It's spiralling",
  "The 'i'll remember it' to 'oh shit' pipeline is real. The map breaks the pipeline",
  'Missed call from: your responsibilities (3)',
  "There's a raccoon on your fire escape. He's not doing anything. Just know he's there. Map's up",
  "I just learned wombats poop cubes and I need someone else to carry this with me. Also map's up",
  "It's -24 with the windchill. Stay inside. The map is the outdoors now",
  '3am you remembered something. 9am you forgot it again. The map remembered both times',
  "Bonjour-hi. Map's ready. Merci-bye",
  'Your partner would call this avoidance. Honestly so would I',
  'Dopamine hit incoming in 3… 2…',
  'The hottest thing a person can do is know what their day looks like before 10am',
  "Small update: your map and your calendar app have been texting. I'm not supposed to say anything",
  'Seasonal depression is real and so is your map. One of them needs a SAD lamp, the other just needs a tap',
  'Your brain has 47 tabs open. The map is one tab. Close the others',
  'Your responsibilities would like to connect on LinkedIn',
  "Pov: the map has one thing on it and it's the thing you've been avoiding for a week",
  'Yo, my dude, check your map.',
  "The sidewalks are a skating rink today. The map isn't. Watch your step out there",
  "I'd tell you what's on the map but that'd be a spoiler",
  'Variable reward schedules are what slot machines use. And me. Good morning',
  'Per my last notification 🙂',
  'You are the universe experiencing itself and the universe has a dentist appointment',
  "If you slip on the ice today at least you'll know what you were supposed to do next",
  'Aura +1000 if you open the map before 9:05',
  'They found the body.\n\n\nJk they found your map. It was in the app the whole time',
  "Your partner is a clinical psychologist, so I'm legally required to ask: how does it make you feel that you haven't opened your map yet?",
  "Dear diary, the human still hasn't opened the map. It's 9:01. Thinking about taking up smoking",
  "I started seeing a therapist. Not your partner, that'd be weird. Anyway map's up",
  "Igloofest people are just people who refuse to admit it's cold. You can admit it. Stay in. Check the map",
  "The map isn't a to-do list. It's a lifestyle",
  "The dep's open, the coffee's hot, the map's up. What else do you need",
  "Your map started a TikTok. It's 40 seconds of it just sitting there. 2 million views",
  "Your future self left you a voice memo. It's just them screaming 'THE MAP.' They seem fine",
  'Red flag: never checks the map. Green flag: you, in about four seconds',
  "The raccoon is back. He has a bagel now. Map's up",
  'Hydrate. Moisturize. Check map. Mind your business',
  'I have your map. If you ever want to see it again, tap this notification. No cops',
  "The stuff you're avoiding gets louder when you don't look at it. That's not a threat, it's psychology",
  'SAD lamp on, coffee in hand, map open. The holy trinity of a Montreal February',
  "Can't stop thinking about how Cleopatra lived closer in time to the iPhone than to the pyramids. Anyway. Map",
  "Your map's been edging since 5am. Put it out of its misery",
  "It's been winter for eleven months. That's not a stat, it's a feeling. Map's up",
  'No thoughts just map',
  "The calendar and the map got coffee. The map wore your hoodie. It's going well I think",
  "You said 'i'll do it tomorrow' yesterday. It's tomorrow. It's on the map",
  "I'm not your mom. I'm worse. I'm a push notification with nothing else going on in my life",
  "Your ancestors fought bears so you could lie in bed reading push notifications. Honour them. Or don't, they're dead",
  'Just bumping this to the top of your inbox 🙂',
  "Your map posted a story. It's a pic of your tasks with a sad song on it",
  'Jira ticket MAP-1: user has not opened map. Priority: highest. Assignee: you',
  "Bet you $5 there's something on the map you forgot about. I can't pay. But I'd win",
  "The void stared back and said 'have you checked your map'",
  "Dating a clinical psychologist means every 'i'm fine' gets peer reviewed. The map believes you though",
  "You've been added to the group chat 'today.' 1 unread map",
  "-500 aura for every minute this sits unread. I don't make the rules",
  "Nothing kinkier than knowing what you're doing at 2pm",
  "Schrödinger's day: fine and a disaster until you look",
  'Screenshot this and send it to the group chat with zero context',
  "Bananas are berries and strawberries aren't and I've never fully recovered. Map's up",
  'I got 40 ccs of map for you right here.',
  'The map has been sitting there since 5am like a dog at the door. Go pet the dog',
  "Your nervous system thinks that email is a sabretooth tiger. Show it the map. It's just an email",
  "You're a 10 but you don't open the map",
  'Thinking about you. And your map. Mostly the map. Jk. (Half jk)',
  "Ask your partner what it means that you need a notification to open the app you built so you'd stop forgetting things. Actually don't. They'll answer",
  "Map's up. What you do with this information is between you and god",
  "Winter's almost over. (It's not. It's Montreal. But the map's up)",
  'Doomscroll later. Map now. The world will still be ending in five minutes',
  'The map: 🥺👉👈',
  "Sending you good vibes and also a list of things you said you'd do",

  // spring
  "Thaw season: the whole city smells like dog poop that's been frozen since November. Welcome back. Map's up",
  'Spring in Montreal is just winter with potholes. The map is smoother than your street',
  'Your map got a brand deal with a meal kit company. I told it to stay humble',
  'The Bixis are back. The map never left',
  'Born too late to explore the Earth, born too early to explore the galaxy, born just in time to explore your map.',
  "It's the first 9-degree day so half the city's in shorts. The map's dressed appropriately",
  "The raccoon figured out the green bin. He's unstoppable now. Honestly inspiring",
  "My therapist says I have 'boundary issues' because I text you every morning at 9. I said it's literally my job",
  "The cones on your street are multiplying. It's mating season",
  "Your landlord's figuring out how much to raise your rent. You can figure out your day. Map's up",
  "If the map were a person it'd be the friend who remembers everyone's birthday and is a little smug about it",
  "The calendar left the map on read. The map's pretending it's fine. It's not fine. Go be there for it",
  "First terrasse day is coming. You need to be ready. The map can't plan that for you but I believe in you",
  "The REM is down again. The map isn't. One of these cost billions",
  "You have so much going on and I say that with love. Map's up",
  "Pretty sure today's the day. For what? No clue. Check the map",
  'Your map is fully exposed and waiting for you. (Rendered. I meant rendered)',
  "It's not that deep. It's just a map. But also it's kind of deep. Go look",
  "Your producer asked for an update. Tell them 'it's on the map.' It's not an answer but it buys you an hour",
  'The robot that builds your map read everything you wrote and it has OPINIONS',
  'Past you and future you are fighting again. The map is the mediator',
  "I would simply not ignore the map. But that's me",
  'Ok but what if today you opened the map before Instagram. Revolutionary. Unheard of',
  "The playtesters walked past the giant glowing door again. Anyway how's your map",
  "There's a town in Newfoundland called Dildo and I think about it at least once a week. Map's up",
  'I know where you live (downtown Montreal). I know what you have to do today (map). I know everything',
  'Pothole season. Your street has more craters than the moon. Stay home and check the map',
  "Your map's in its soft era today. Be gentle with it",
  'Life is short. The map is shorter. Read it',
  'Map that shit, Miss Annabella.',
  'Manifesting you opening the map before your coffee gets cold',
  "If you're hungover, the map's in dark mode emotionally",
  "The build is broken. The map isn't. One out of two",
  "The raccoon brought friends. There are four of them now. They've formed a government",
  'Your inbox can wait. Emails are just tasks wearing a trench coat anyway',
  "You're not behind. You're on a side quest. The map has the main one",
  "Text your partner 'we need to talk' and then follow up with 'about my map.' I dare you",
  "I'd let your map hit me with a car",
  'You vs. the version of you who opened the map at 9:00:01. They have abs',
  "There's a place in Ontario called Punkeydoodles Corners and I have nothing to add. Map's up",
  'Friendly reminder 🙂🙂🙂',
  'The map is a bottom. It just lies there waiting for you to make the first move',
  "A pigeon on Ste-Catherine just looked me dead in the eye and said 'map.' I don't make the rules",
  "Your partner's out there helping people process trauma and you're out here processing one notification. You've got this",
  'Rating your map before you even see it: 7/10. Solid. Has range',
  "The map? In this economy? Yes. It's free",
  'The news is bad. The map is fine. Choose your fighter',
  'It would be so crazy if you had stuff to do today. Anyway. Map',
  "The map is seeing the weather app now. It's a rebound. We all know it's a rebound",
  'Every task you ignore gets a little stronger. Not a threat. Biology',
  'Speedrun strats: wake up, open map, any%',
  'Update: still a notification. Still telling you about the map. Still hot',
  "If you look at the map in the next minute I'll stop being weird. (I won't. But you'll know what to do)",
  'Hot take: the map is better than your horoscope because you actually wrote it',
  "One coffee and the map. That's the whole personality today",
  "Brain: 'we should do the thing.' Also brain: 'we should forget the thing.' Map: 'i got you'",
  "The map's been refreshing its own page all morning. It's fine. It's normal",
  'Zeigarnik effect: unfinished stuff lives in your head rent free. The map evicts it',
  "Pov: you open the map and it's actually chill today. (No guarantees)",
  "I asked the map how it's doing and it said 'ready.' That's all it ever says. Kind of like you before coffee",
  'Missed connection: you, in bed, swiping me away at 9am. Me, the notification. I felt something. Did you?',
  "This is your sign. (I'm a notification. I am literally the sign)",
  'Cortisol peaks in the morning anyway. Might as well spend it on the map',
  'The map is ready. The vibes are immaculate. The coffee is your problem',
  "Your map got cancelled for something it posted in 2019. It's laying low",
  "Save scumming doesn't work in real life but the map is basically a quicksave",
  "If anyone asks, you spent the morning 'aligning on priorities.' You opened the map. Same thing",
  "The sun's going to eat the earth in about five billion years so no pressure on today",
  "I'm literally just a cron job but I believe in you in a way that's honestly unhinged",
  "The map's apology video is up. Grey hoodie, grey wall, 'taking some time to reflect.' It's still ready though",
  'The map has no loading screen tips because it respects you',
  "This could've been an email. It's a push notification. It's worse. Map's ready",
  'Honey never expires. Your map expires at 5am. Just something to think about',
  "Something on the map is going to be mildly annoying today and I'd rather you hear it from me",
  "The map has 'main quest' energy and you have 'one more episode' energy. Respect both",
  "You're so hot when you're organized. Just saying",
  "Dare: tell someone 'it's on the map' with total confidence today and walk away",
  'Your day in one word: pending',
  'Your map is lowkey the only thing in your life with its shit together right now. Go hang out with it',
  "The bubbles on your map are vibrating today. Not sure if that's a feature",
  'Spoiler: you survive today. Details on the map',

  // summer
  "Terrasse season. You're legally required to sit outside and pretend you're in Europe. Map first",
  "It's 34 with the humidex and your apartment has no AC. The map is the only cool thing in your life right now",
  'Wake and bake?',
  "The raccoon government passed its first law: everyone has to check their map. It's out of my hands",
  "Jazz Fest is on and someone's playing saxophone outside at 9am. Sorry about the saxophone. Map's up",
  "Nobody in this city has AC and everyone's on a balcony. You're on your phone. Use it well",
  'Summer in Montreal is three months of making up for nine months of winter. Touch grass. After the map',
  "A goose bit a man in Parc La Fontaine. Unrelated. Map's up",
  'The dep has ice cream. The map has your day. Both are right there',
  "Just for Laughs is in town and I'm trying my best here, give me a break. Map's up",
  "Schwartz's has a 40-person line already. The map has no line. Walk right in",
  "Someone on the Plateau is doing a photoshoot on a spiral staircase right now. You're doing great. Map's up",
  'The SQDC opens at 10. The map opened at 5. Priorities',
  "If you're high, the map hits different. Trust",
  'The map and the calendar are back together and honestly they\'re better this time. Healthy communication. Your partner would approve',
  "You live in a city where people argue about bagels like it's religion. You can handle a map",
  "St-Viateur or Fairmount. Doesn't matter. Open the map while the bagel's warm",
  "Parc La Fontaine is full of people pretending to read. You're pretending you don't need the map. We're all pretending",
  'The cones on your street have their own Instagram. 40k followers. More than the map. Help the map out',
  "Drink water. It's hot. You know what you did last night. The map does too",
  "You're a skeleton wearing a meat suit and you have stuff to do today",
  'La map est prête. Ça va être correct',
  "The map is not the territory. But it's a pretty good trailer",
  "If we're in a simulation, the devs gave you a quest log and you keep ignoring it. They can see the telemetry. They're sad",
  "You have the energy of someone who skipped the tutorial. Respect. The map's there if you want it",
  'Doing my little 9am ritual where I yell into the void that your map is ready',
  'The map has entered the chat',
  "Beige flag: opens the map, says 'huh,' closes the map",
  "If a map gets opened and nobody posts about it, did it happen? Yes. Please don't post about it",
  'The map has a 100% day-one retention rate among people who are you',
  "A cutscene is starting. It's you, opening the map. Slow motion. Epic music",
  "Your map has better UX than half the menus you've shipped. (Sorry.) (Not sorry)",
  "Osheaga weekend energy. Either you're going or you're annoyed about it. Either way: map",
  'We are all just meat piloting skeletons through a city full of orange cones. Anyway map',
  "Per my therapist, I'm allowed to keep texting you. It's 'structured.' It's 'healthy.' Map's up",
  "Your partner has diagnosed you with something by now. They're just waiting for the right moment",
  "A day on Venus is longer than a year on Venus. That has nothing to do with anything. Map's ready",
  "Today's map was made with love, electricity, and a concerning amount of your data",
  'New map just dropped.',
  'Check ta map pis après on verra',
  "You can swipe me away but you can't swipe away the dentist, babe",
  "The map just liked a photo from 2019. It's going through something. Check on it",
  "Nothing matters and honestly that's freeing. Check the map anyway",
  "Imagine the Steam reviews for today. 'Mostly positive. Would map again'",
  "If I had a body I'd be standing at the foot of your bed right now. Map's up. Sleep tight",
  'Your map is close friends only today. You made the list',
  "It's 9am and I'm already emotionally invested in your day",
  'Good news: map\'s ready. Bad news: you have to look at it',
  "The raccoon has left. He took the bagel. He left a note: 'check ur map.' We'll never see him again",
  "Your map has a finsta and it's just pics of your unfinished tasks",
  "Sharks are older than trees. TREES. Anyway map's up",
  "Today's forecast: 30% chance you overthink it. The map is clear skies",
  "You know that 11pm 'oh shit I forgot' feeling? The map is the cure. Take your medicine",
  'The map is mapping. Are you youing',
  "The map's been practising what to say to you in the mirror. Let it talk",
  "Summer's half over. So is the year. No pressure. Map's up",
  'Hell is other people. Heaven is a well-organized Tuesday',
  "Dare: say 'per my last map' in a meeting today",
  "Challenge: get through today without saying sorry once. Impossible. You're Canadian. Map's up",
  "The map has range. One day it's three things, the next it's a novel. What's it today? Find out",
  "Cats can't taste sweet things. The map can't taste anything. It just wants to be looked at",
  "You're a cluster of dead stars lying in bed in Montreal. Iconic honestly. Map's up",
  'Your map went live. One viewer (me). Join?',
  "Someone stole $18 million of maple syrup in Quebec once and I think about that heist more than my own life. Map's up",
  "I'm a notification. I have a four second lifespan. I'm spending it on you. Think about that",
  "Get ready with me: open map, panic slightly, coffee, it's fine",
  "The hardest part of anything is starting. The map is the start. That's the whole trick",
  "Plot twist: today's actually chill. (Allegedly)",
  'You vs. your notifications: 1–0 so far. Let me have this one',
  "If you swipe me away I'll come back tomorrow. And the next day. I'm basically a cat",
  "The map's in its villain era. It's not mean, it's just honest",
  'Your brother would open the map. Probably. Text your brother and ask',
  "That first 'oh right, THAT' feeling when you open the map. Chef's kiss",
  'The map is literally right there. Like physically. In your hand. Hi',
  'Existential dread: optional. Map: not optional',
  "If you open the map within 60 seconds, a stranger finds a toonie on the sidewalk. That's how it works now. I set it up",
  "The hottest thing you can say to someone is 'i already checked'",
  "The map has seen your search history. It's not judging. It's just aware",
  "Remember you're going to die. Also remember the map. One of those is actionable",
  "C'est l'heure de la map, mon chum",
  'Your map is spread out and waiting for you. …that came out wrong. Or did it',

  // fall
  'Fall in Montreal is three good weeks and then darkness. Enjoy the good weeks. Map\'s up',
  "Libra season. You're gonna spend 20 minutes deciding whether to open the map. Just decide yes",
  "If the universe is infinite, wouldn't atoms reform in the same configuration one day and you'll be alive again?",
  'The leaves on Mont Royal are doing the thing. Go look. After the map',
  "Map/calendar update: they're eloping. You're not invited. But you can still open the map",
  "You've got that 'about to open the map' aura. I can feel it from the server",
  "I'm pregnant.\n\n\nJk. Map's ready",
  "Your partner knows.\n\n\n(That you haven't opened the map yet)",
  "Don't freak out but I read your map. There's some stuff on there",
  "Hey sorry wrong number\n\n\nActually no. Right number. Map's up",
  'U up 👀 (map)',
  "The map has been watching you sleep. It's not creepy if it's a productivity app",
  "Philosophers spent 2000 years asking 'what should I do today.' It's on the map. We solved it. Nobody's talking about this",
  "Pumpkin spice is a scam. The map is real",
  "The Habs are rebuilding. You're rebuilding. The map's already built. One of three",
  "Your neighbour's been renovating since 2019. Your map gets rebuilt every morning in seconds. Just saying",
  'Service interrompu sur la ligne orange. Service ininterrompu sur ta map',
  'La Banquise at 3am is a lifestyle. The map at 9am is also a lifestyle',
  "Send your brother a text that just says 'map.' Nothing else. Report back",
  "Tell your partner the map is your emotional support animal and see if they'll sign off on it",
  "The map is cheaper than therapy, and your partner is free therapy. You're so rich",
  "The map is like therapy except it's free, it's 9am, and it doesn't ask about your dad",
  "Hedonic adaptation means you're getting used to these. So I have to get weirder. You've been warned",
  "Hey guys, welcome back to the map. Today we're looking at what you have to do. Let's get into it",
  'Storytime: there once was a map. Nobody looked at it. It became a ghost. The end. Anyway yours is ready',
  'The thing you thought of in the shower: map. At 2am: map. At a red light: you get it',
  "Yesterday you put stuff on the map so today you wouldn't have to think. Thank them. They were tired",
  "You don't have to do everything on the map. You just have to know what's on it. That's the whole thing",
  "No bit today. You're doing good. Map's up",
  "Genuinely hope today's easy on you. Map's there if you need it",
  "First snow's coming. Everyone's going to act surprised. The map is never surprised",
  "It's getting dark at 4:30 and your body thinks it's bedtime. It's 9am. Map",
  "It's November. The sun's on vacation. The map isn't",
  'Your map is ready to be opened. Gently. Or roughly. No kink shaming here',
  "Your map is basically a Ubisoft tower except you don't have to climb anything. Whole map's revealed. Go look",
  "You're not lazy, you're running on a brain that evolved to find berries. The map finds the berries now",
  "Octopuses have three hearts and they still don't have it together like your map does",
  "'Map' comes from the Latin word for napkin. So: check your napkin",
  "There's a buoy in the ocean at 0,0 and nerds call it Null Island. That's it. That's the notification. (Map)",
  "The map's out of the oven. Careful, it's hot",
  "I'm literally just the messenger, don't shoot. Map's up",
  "The group chat's been quiet. The map hasn't",
  "Big day energy or small day energy? The map knows. I don't. I'm just the notification",
  "Achievement unlocked: woke up. 89% of players have this. The next one's rarer: opened map",
  'Every game has the moment where the music swells and the map unfolds. This is that moment',
  "Osti que c'est sexy, quelqu'un d'organisé",
  'The map would never ghost you. You, however',
  "Just checking in. How's the head. How's the heart. How's the map",
  "Your day has a memory leak. The map's the garbage collector",
  'On check-tu la map ou bien?',
  "You're one day closer to death and one tap away from your map. Weirdly both exciting",
  "The map is a mirror. Not literally, that'd be a weird app. But spiritually",
  "Who's gonna tell them the map's been ready since 5. Oh wait. Me. I'm telling you",
  "Rest is productive. So is knowing what you're resting from. Map",
  "I made breakfast. Jk I'm a server. But the map's up and that's kind of like breakfast",
  "Today's map is low effort, high reward. Like a good nap",
  "The hardest-working thing in your life wakes up at 5am and doesn't get paid. It's the map. Go appreciate it",
  "This notification has been fact-checked by three raccoons and a guy named Steve",
  "Oh he's back. The raccoon. He looks different. He won't say where he's been. Map's up",
  "We don't talk enough. Here's a map",
  "Your horoscope today: Mercury's doing something annoying. Map's fine though",
  "I could make this a whole TikTok but I'll keep it short: map's up",
  'Breaking: local legend has stuff to do. More at 11',
  'Everything is content. This notification is content. The map is not content. The map is life',
  "The map is ready. You're ready. I'm ready. Let's go",
  'The robot that builds your map has never seen the sun and it still shows up for you every day. Be like the robot',
  'Nobody:\nAbsolutely nobody:\nMe at 9am every single day: map',
  "It's giving 'knows what they're doing today.' (Pending your tap)",
  "Imagine knowing what you're doing today. Could be you. It's on the map",
  "You've been so consistent with this. I'm kind of emotional. Map's up",
  "The 'wait, what was I doing' moment has been cancelled for today. Thanks to the map",
  'You have unread quests. At least one of them is laundry. Even heroes do laundry',
  '😐 (map)',
  '👀',

  // spares: only reached if a run has fewer special days than usual
  '🗺️❓',
  "The map is ready and I'm proud of it. It's like my kid. I don't have a kid. I'm a server",
  'Breaking: the map is still ready. More at 9am tomorrow',
  "There's no wrong way to open the map. There's only not opening it",
  'You, me, the map. Throuple',
  "Screaming crying throwing up (the map's ready)",
  'Honestly? Iconic of you to have stuff to do',
  "The map remembers so you don't have to. That's love",
  "The map knows what you did last summer. And what you're doing Tuesday",
  "Good morning to everyone except people who don't open their maps",
  "Your map is the friend who texts 'here' when they're outside. It's outside. Go",
  "Map's up. No notes. Ok one note: look at it",
  "The map doesn't need you. It wants you. That's healthier",
  'Not to be dramatic but I would go to war for your map',
];

// ---------- Picking today's line ----------

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// "Thursday, December 17"
export function dateTitle(day: number): string {
  const c = civil(day);
  return `${WEEKDAYS[c.dow]}, ${MONTHS[c.m - 1]} ${c.d}`;
}

function special(day: number, index: number): string | null {
  return dateSpecial(day) ?? INDEX_SPECIALS[index] ?? null;
}

// `today` and `startDay` are local epoch days (days since 1970-01-01 in the
// user's own timezone). startDay is the first morning a quip went out.
export function quipFor(today: number, startDay: number): Quip {
  const index = Math.max(0, today - startDay);
  const title = dateTitle(today);
  if (index > RUN_LENGTH) return { title, body: PLAIN_BODY };
  if (index === RUN_LENGTH) return { title, body: FINALE };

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
