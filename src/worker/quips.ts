// The 9am "check your map" nudge, one new line a day for a year (§11).
//
// The run starts the first morning a quip actually goes out (the push scan
// passes that day in) and lasts RUN_LENGTH days: day N of the run shows
// "day N" as the title. Birthdays and holidays are keyed to the calendar and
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
export const PLAIN_QUIP: Quip = { title: 'good morning', body: 'check your map for the day' };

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
      "it's your partner's birthday. say happy birthday before you open this. they're a clinical psychologist. they'll know which one you did first. they always know",
  ],
  [
    on(1, 6),
    () =>
      "it's your brother's birthday 🎂 text your brother something unhinged. suggestion: 'happy birthday. mom told me you were an accident.' then come back for the map",
  ],
  [
    on(10, 1),
    (c) =>
      `happy birthday 🎂 ${c.y - BIRTH_YEAR} looks insane on you. take the day. the map's there if you want it but honestly? it's your birthday. do whatever you want`,
  ],
  [
    on(12, 25),
    () => "merry christmas 🎄 no bits today. put the phone down. (ok glance at the map first. THEN put the phone down)",
  ],
  [
    on(12, 24),
    () =>
      "christmas eve. santa's postal code is H0H 0H0 and canada post actually answers his letters. he checks his list twice. you could check your map once",
  ],
  [
    on(12, 31),
    () =>
      "last day of the year. tonight everyone's gonna say 'new year new me.' you're gonna say 'new year same map.' honestly the more stable option",
  ],
  [on(1, 1), () => "happy new year 🥂 if you're hungover, the map is being gentle with you today. probably. i didn't check"],
  [on(11, 11), () => 'remembrance day. no bit today. at 11, take a minute. lest we forget'],
  [
    on(7, 1),
    () =>
      "happy canada day / moving day 📦 half of montreal is carrying a couch down a spiral staircase right now. if that's you, i'm so sorry. map's up when you put the couch down",
  ],
  [
    on(6, 24),
    () =>
      "bonne fête nationale ⚜️ go drink in a park and sing songs you only know half the words to. the map can wait till tomorrow. (it can't. but it'll understand)",
  ],
  [
    (c) => c.m === 10 && c.d === nthWeekday(c.y, 10, 1, 2),
    () => "happy thanksgiving 🦃 i'm thankful for you. the map is thankful for you. the turkey is not thankful for anyone",
  ],
  [
    (c) => isEasterOffset(c, 0),
    () => 'happy easter 🐣 jesus came back after three days. you only have to come back to the map after one night. he is risen. are you?',
  ],
  [
    (c) => isEasterOffset(c, -2),
    () =>
      "good friday. everything's closed and you're gonna realize you're out of milk at 4pm. the dep's open though. the dep is always open",
  ],
  [
    on(10, 31),
    () =>
      'happy halloween 🎃 scariest costume: your unopened map. second scariest: someone from toronto at a montreal party',
  ],
  [
    on(2, 14),
    () =>
      "happy valentine's 💌 roses are red, your map is a bubble chart. tell your partner you love them before a clinical psychologist starts interpreting your silence",
  ],
  [
    (c) => c.m === 5 && c.d === victoriaDay(c.y),
    () =>
      "happy journée nationale des patriotes, which is what quebec calls victoria day because quebec said 'no thanks' to the queen. long weekend either way. map's up",
  ],
  [
    (c) => c.m === 7 && c.d === constructionHolidayMonday(c.y),
    () => "construction holiday starts today. the workers are gone for two weeks. the cones stay. the cones are in charge now",
  ],
  [
    (c) => c.m === 2 && c.d === nthWeekday(c.y, 2, 1, 3),
    () => "ontario has the day off today for 'family day.' quebec doesn't. sorry. map's up",
  ],
  [
    (c) => c.m === 8 && c.d === nthWeekday(c.y, 8, 1, 1),
    () => "half the country has a long weekend today. not quebec. we get the map instead. it's basically the same",
  ],
  [
    (c) => c.m === 9 && c.d === nthWeekday(c.y, 9, 1, 1),
    () => "labour day. the one day you're encouraged to do absolutely nothing. check the map, then do nothing on purpose",
  ],
  [
    (c) => c.m === 1 && c.d === nthWeekday(c.y, 1, 1, 3),
    () =>
      "it's blue monday, 'the saddest day of the year,' which a travel company literally made up for an ad in 2005. ask your partner about it, they'll be so mad. map's up",
  ],
  [
    (c) => c.m === 3 && c.d === nthWeekday(c.y, 3, 0, 2),
    () => "the clocks went forward and stole an hour of your sleep. i didn't. i'm still here at 9. map's up, groggy",
  ],
  [
    (c) => c.m === 11 && c.d === nthWeekday(c.y, 11, 0, 1),
    () => "you got an extra hour of sleep last night. you're welcome (i had nothing to do with it). map's up",
  ],
  [on(3, 14), () => "happy pi day 🥧 3.14159… that's all i've got. map's up"],
  [
    on(3, 15),
    () => 'beware the ides of march. caesar got stabbed 23 times by his friends today. your group chat is probably fine. map\'s up',
  ],
  [
    on(3, 17),
    () =>
      "happy st patrick's. montreal's parade is one of the oldest in north america and someone on crescent is already drunk. map's up",
  ],
  [on(4, 1), () => "your map got deleted\n\n\n\njk. happy april fools. it's fine. (go check)"],
  [on(4, 20), () => "happy 4/20 🍃 the SQDC's gonna be packed. map's up for when you need to remember what you were doing"],
  [on(4, 22), () => 'happy earth day 🌍 71% water, 29% land, 100% slightly on fire. your map is in better shape than the planet'],
  [on(5, 4), () => 'may the 4th be with you. these are the tasks you are looking for'],
  [on(5, 25), () => "towel day. don't panic. know where your towel is. know where your map is"],
  [on(6, 21), () => "longest day of the year ☀️ sun's out till like 9pm. no excuses, but also no rush. map's up"],
  [
    on(7, 20),
    (c) =>
      `${c.y - 1969} years ago today people landed on the moon with less computing power than your toaster. you have a phone. map's up`,
  ],
  [
    (c) => dayOfYear(c) === 256,
    () => "happy programmers' day, the 256th day of the year. go merge something without testing it. (don't.) map's up",
  ],
  [on(9, 19), () => "arr it be talk like a pirate day. yer treasure map be ready. x marks yer tasks. arrrr"],
  [
    on(10, 10),
    () =>
      "world mental health day. it's your partner's super bowl. tell them they're doing amazing. then be nice to your own brain: let the map do the remembering",
  ],
  [
    (c) => c.m === 11 && c.d === nthWeekday(c.y, 11, 3, 3),
    () => "it's GIS day, which is a real holiday for maps. it's basically the map's birthday. go say hi",
  ],
  [on(12, 21), () => "shortest day of the year. the sun sets at like 4. your map is the brightest thing you'll see today, sadly"],
  [on(12, 26), () => "boxing day. go buy a tv you don't need. or don't. map's up either way"],
  [
    on(2, 2),
    () => "groundhog day. so i'll be sending you this exact notification tomorrow. and the day after. and the day after that. (jk. map's up)",
  ],
  [
    (c) => c.d === 13 && c.dow === 5,
    () => "friday the 13th. the fear of today is called paraskevidekatriaphobia. the map isn't scared. be like the map",
  ],
];

export function dateSpecial(day: number): string | null {
  const c = civil(day);
  for (const [matches, body] of DATE_SPECIALS) if (matches(c)) return body(c);
  return null;
}

// ---------- Run milestones, keyed by 0-based index into the run ----------

export const INDEX_SPECIALS: Record<number, string> = {
  0: "ok so here's the deal. every morning for a year, something new. you won't see any of them coming. this is day one. map's up",
  6: "one week streak 🔥 if i were duolingo i'd be threatening your family by now. i'm not. yet",
  41: "the answer to life, the universe and everything. turns out the question was 'what's on my map.' we're so back",
  68: 'nice',
  99: "100 days. we've talked every single day for 100 days. this is the longest relationship i've ever been in 💯",
  182: 'halfway. 182 down, 182 to go. i have so many left. they get worse. (better)',
  255: "that's 2⁸. a full byte of notifications. you're a developer, you get it. nobody else would get it. map's up",
  299: 'THIS. IS. DAY. 300.',
  313: "i wanted to do a pi joke today but i'm saving my energy. map's up",
  359: "360 degrees. full circle. five left. i'm getting emotional",
  364: 'last one. a whole year. thank you for opening the map (most days). tomorrow… you\'ll see',
};

export const FINALE =
  "ok so. i'm out. that was 365. i have nothing left, i gave you everything. from tomorrow it's just 'check your map for the day' like an animal. it's been an honour. open the map one last time for me 🫡";

// ---------- The pool: one per ordinary day, in order, never repeated ----------
//
// Roughly seasonal for a run that starts mid-December: winter lines first,
// then spring, summer and fall. Running bits (the raccoon, the map's love
// life, my therapist, the map's influencer career) are spread through it.

export const QUIPS: string[] = [
  // winter
  'it would be so funny if you opened the map right now',
  'your day has requested to follow you. accept?',
  'the map said your name in its sleep',
  "we need to talk. (about the map) (it's ready) (we're fine)",
  "i'm in your walls. jk i'm in your phone. same thing. map's up",
  "montreal in january: grey sky, grey snow, grey slush. your map's in colour though",
  "your map is wearing your hoodie and pretending it's not waiting for you",
  "today's notification is sponsored by your map. use code MAP for 0% off your responsibilities",
  "the snow removal trucks were beeping at 3am so i figured you were up anyway. map's ready",
  'you look like someone who opens the map on the first date',
  "your map texted me asking if you're mad at it. are you? it's spiralling",
  "the 'i'll remember it' to 'oh shit' pipeline is real. the map breaks the pipeline",
  'missed call from: your responsibilities (3)',
  "there's a raccoon on your fire escape. he's not doing anything. just know he's there. map's up",
  "i just learned wombats poop cubes and i need someone else to carry this with me. also map's up",
  "it's -24 with the windchill. stay inside. the map is the outdoors now",
  '3am you remembered something. 9am you forgot it again. the map remembered both times',
  "bonjour-hi. map's ready. merci-bye",
  'your partner would call this avoidance. honestly so would i',
  'dopamine hit incoming in 3… 2…',
  'the hottest thing a person can do is know what their day looks like before 10am',
  "small update: your map and your calendar app have been texting. i'm not supposed to say anything",
  'seasonal depression is real and so is your map. one of them needs a SAD lamp, the other just needs a tap',
  'your brain has 47 tabs open. the map is one tab. close the others',
  'your responsibilities would like to connect on linkedin',
  "pov: the map has one thing on it and it's the thing you've been avoiding for a week",
  'Yo, my dude, check your map.',
  "the sidewalks are a skating rink today. the map isn't. watch your step out there",
  "i'd tell you what's on the map but that'd be a spoiler",
  'variable reward schedules are what slot machines use. and me. good morning',
  'per my last notification 🙂',
  'you are the universe experiencing itself and the universe has a dentist appointment',
  "if you slip on the ice today at least you'll know what you were supposed to do next",
  'aura +1000 if you open the map before 9:05',
  'they found the body.\n\n\njk they found your map. it was in the app the whole time',
  "your partner is a clinical psychologist, so i'm legally required to ask: how does it make you feel that you haven't opened your map yet?",
  "dear diary, the human still hasn't opened the map. it's 9:01. thinking about taking up smoking",
  "i started seeing a therapist. not your partner, that'd be weird. anyway map's up",
  "igloofest people are just people who refuse to admit it's cold. you can admit it. stay in. check the map",
  "the map isn't a to-do list. it's a lifestyle",
  "the dep's open, the coffee's hot, the map's up. what else do you need",
  "your map started a tiktok. it's 40 seconds of it just sitting there. 2 million views",
  "your future self left you a voice memo. it's just them screaming 'THE MAP.' they seem fine",
  'red flag: never checks the map. green flag: you, in about four seconds',
  "the raccoon is back. he has a bagel now. map's up",
  'hydrate. moisturize. check map. mind your business',
  'i have your map. if you ever want to see it again, tap this notification. no cops',
  "the stuff you're avoiding gets louder when you don't look at it. that's not a threat, it's psychology",
  'SAD lamp on, coffee in hand, map open. the holy trinity of a montreal february',
  "can't stop thinking about how cleopatra lived closer in time to the iphone than to the pyramids. anyway. map",
  "your map's been edging since 5am. put it out of its misery",
  "it's been winter for eleven months. that's not a stat, it's a feeling. map's up",
  'no thoughts just map',
  "the calendar and the map got coffee. the map wore your hoodie. it's going well i think",
  "you said 'i'll do it tomorrow' yesterday. it's tomorrow. it's on the map",
  "i'm not your mom. i'm worse. i'm a push notification with nothing else going on in my life",
  "your ancestors fought bears so you could lie in bed reading push notifications. honour them. or don't, they're dead",
  'just bumping this to the top of your inbox 🙂',
  "your map posted a story. it's a pic of your tasks with a sad song on it",
  'jira ticket MAP-1: user has not opened map. priority: highest. assignee: you',
  "bet you $5 there's something on the map you forgot about. i can't pay. but i'd win",
  "the void stared back and said 'have you checked your map'",
  "dating a clinical psychologist means every 'i'm fine' gets peer reviewed. the map believes you though",
  "you've been added to the group chat 'today.' 1 unread map",
  "-500 aura for every minute this sits unread. i don't make the rules",
  "nothing kinkier than knowing what you're doing at 2pm",
  "schrödinger's day: fine and a disaster until you look",
  'screenshot this and send it to the group chat with zero context',
  "bananas are berries and strawberries aren't and i've never fully recovered. map's up",
  'I got 40 ccs of map for you right here.',
  'the map has been sitting there since 5am like a dog at the door. go pet the dog',
  "your nervous system thinks that email is a sabretooth tiger. show it the map. it's just an email",
  "you're a 10 but you don't open the map",
  'thinking about you. and your map. mostly the map. jk. (half jk)',
  "ask your partner what it means that you need a notification to open the app you built so you'd stop forgetting things. actually don't. they'll answer",
  "map's up. what you do with this information is between you and god",
  "winter's almost over. (it's not. it's montreal. but the map's up)",
  'doomscroll later. map now. the world will still be ending in five minutes',
  'the map: 🥺👉👈',
  "sending you good vibes and also a list of things you said you'd do",

  // spring
  "thaw season: the whole city smells like dog poop that's been frozen since november. welcome back. map's up",
  'spring in montreal is just winter with potholes. the map is smoother than your street',
  'your map got a brand deal with a meal kit company. i told it to stay humble',
  'the bixis are back. the map never left',
  'Born too late to explore the Earth, born too early to explore the galaxy, born just in time to explore your map.',
  "it's the first 9-degree day so half the city's in shorts. the map's dressed appropriately",
  "the raccoon figured out the green bin. he's unstoppable now. honestly inspiring",
  "my therapist says i have 'boundary issues' because i text you every morning at 9. i said it's literally my job",
  "the cones on your street are multiplying. it's mating season",
  "your landlord's figuring out how much to raise your rent. you can figure out your day. map's up",
  "if the map were a person it'd be the friend who remembers everyone's birthday and is a little smug about it",
  "the calendar left the map on read. the map's pretending it's fine. it's not fine. go be there for it",
  "first terrasse day is coming. you need to be ready. the map can't plan that for you but i believe in you",
  "the REM is down again. the map isn't. one of these cost billions",
  "you have so much going on and i say that with love. map's up",
  "pretty sure today's the day. for what? no clue. check the map",
  'your map is fully exposed and waiting for you. (rendered. i meant rendered)',
  "it's not that deep. it's just a map. but also it's kind of deep. go look",
  "your producer asked for an update. tell them 'it's on the map.' it's not an answer but it buys you an hour",
  'the robot that builds your map read everything you wrote and it has OPINIONS',
  'past you and future you are fighting again. the map is the mediator',
  "i would simply not ignore the map. but that's me",
  'ok but what if today you opened the map before instagram. revolutionary. unheard of',
  "the playtesters walked past the giant glowing door again. anyway how's your map",
  "there's a town in newfoundland called dildo and i think about it at least once a week. map's up",
  'i know where you live (downtown montreal). i know what you have to do today (map). i know everything',
  'pothole season. your street has more craters than the moon. stay home and check the map',
  "your map's in its soft era today. be gentle with it",
  'life is short. the map is shorter. read it',
  'Map that shit, Miss Annabella.',
  'manifesting you opening the map before your coffee gets cold',
  "if you're hungover, the map's in dark mode emotionally",
  "the build is broken. the map isn't. one out of two",
  "the raccoon brought friends. there are four of them now. they've formed a government",
  'your inbox can wait. emails are just tasks wearing a trench coat anyway',
  "you're not behind. you're on a side quest. the map has the main one",
  "text your partner 'we need to talk' and then follow up with 'about my map.' i dare you",
  "i'd let your map hit me with a car",
  'you vs. the version of you who opened the map at 9:00:01. they have abs',
  "there's a place in ontario called punkeydoodles corners and i have nothing to add. map's up",
  'friendly reminder 🙂🙂🙂',
  'the map is a bottom. it just lies there waiting for you to make the first move',
  "a pigeon on ste-catherine just looked me dead in the eye and said 'map.' i don't make the rules",
  "your partner's out there helping people process trauma and you're out here processing one notification. you've got this",
  'rating your map before you even see it: 7/10. solid. has range',
  "the map? in this economy? yes. it's free",
  'the news is bad. the map is fine. choose your fighter',
  'it would be so crazy if you had stuff to do today. anyway. map',
  "the map is seeing the weather app now. it's a rebound. we all know it's a rebound",
  'every task you ignore gets a little stronger. not a threat. biology',
  'speedrun strats: wake up, open map, any%',
  'update: still a notification. still telling you about the map. still hot',
  "if you look at the map in the next minute i'll stop being weird. (i won't. but you'll know what to do)",
  'hot take: the map is better than your horoscope because you actually wrote it',
  "one coffee and the map. that's the whole personality today",
  "brain: 'we should do the thing.' also brain: 'we should forget the thing.' map: 'i got you'",
  "the map's been refreshing its own page all morning. it's fine. it's normal",
  'zeigarnik effect: unfinished stuff lives in your head rent free. the map evicts it',
  "pov: you open the map and it's actually chill today. (no guarantees)",
  "i asked the map how it's doing and it said 'ready.' that's all it ever says. kind of like you before coffee",
  'missed connection: you, in bed, swiping me away at 9am. me, the notification. i felt something. did you?',
  "this is your sign. (i'm a notification. i am literally the sign)",
  'cortisol peaks in the morning anyway. might as well spend it on the map',
  'the map is ready. the vibes are immaculate. the coffee is your problem',
  "your map got cancelled for something it posted in 2019. it's laying low",
  "save scumming doesn't work in real life but the map is basically a quicksave",
  "if anyone asks, you spent the morning 'aligning on priorities.' you opened the map. same thing",
  "the sun's going to eat the earth in about five billion years so no pressure on today",
  "i'm literally just a cron job but i believe in you in a way that's honestly unhinged",
  "the map's apology video is up. grey hoodie, grey wall, 'taking some time to reflect.' it's still ready though",
  'the map has no loading screen tips because it respects you',
  "this could've been an email. it's a push notification. it's worse. map's ready",
  'honey never expires. your map expires at 5am. just something to think about',
  "something on the map is going to be mildly annoying today and i'd rather you hear it from me",
  "the map has 'main quest' energy and you have 'one more episode' energy. respect both",
  "you're so hot when you're organized. just saying",
  "dare: tell someone 'it's on the map' with total confidence today and walk away",
  'your day in one word: pending',
  'your map is lowkey the only thing in your life with its shit together right now. go hang out with it',
  "the bubbles on your map are vibrating today. not sure if that's a feature",
  'spoiler: you survive today. details on the map',

  // summer
  "terrasse season. you're legally required to sit outside and pretend you're in europe. map first",
  "it's 34 with the humidex and your apartment has no AC. the map is the only cool thing in your life right now",
  'Wake and bake?',
  "the raccoon government passed its first law: everyone has to check their map. it's out of my hands",
  "jazz fest is on and someone's playing saxophone outside at 9am. sorry about the saxophone. map's up",
  "nobody in this city has AC and everyone's on a balcony. you're on your phone. use it well",
  'summer in montreal is three months of making up for nine months of winter. touch grass. after the map',
  "a goose bit a man in parc la fontaine. unrelated. map's up",
  'the dep has ice cream. the map has your day. both are right there',
  "just for laughs is in town and i'm trying my best here, give me a break. map's up",
  "schwartz's has a 40-person line already. the map has no line. walk right in",
  "someone on the plateau is doing a photoshoot on a spiral staircase right now. you're doing great. map's up",
  'the SQDC opens at 10. the map opened at 5. priorities',
  "if you're high, the map hits different. trust",
  'the map and the calendar are back together and honestly they\'re better this time. healthy communication. your partner would approve',
  "you live in a city where people argue about bagels like it's religion. you can handle a map",
  "st-viateur or fairmount. doesn't matter. open the map while the bagel's warm",
  "parc la fontaine is full of people pretending to read. you're pretending you don't need the map. we're all pretending",
  'the cones on your street have their own instagram. 40k followers. more than the map. help the map out',
  "drink water. it's hot. you know what you did last night. the map does too",
  "you're a skeleton wearing a meat suit and you have stuff to do today",
  'la map est prête. ça va être correct',
  "the map is not the territory. but it's a pretty good trailer",
  "if we're in a simulation, the devs gave you a quest log and you keep ignoring it. they can see the telemetry. they're sad",
  "you have the energy of someone who skipped the tutorial. respect. the map's there if you want it",
  'doing my little 9am ritual where i yell into the void that your map is ready',
  'the map has entered the chat',
  "beige flag: opens the map, says 'huh,' closes the map",
  "if a map gets opened and nobody posts about it, did it happen? yes. please don't post about it",
  'the map has a 100% day-one retention rate among people who are you',
  "a cutscene is starting. it's you, opening the map. slow motion. epic music",
  "your map has better UX than half the menus you've shipped. (sorry.) (not sorry)",
  "osheaga weekend energy. either you're going or you're annoyed about it. either way: map",
  'we are all just meat piloting skeletons through a city full of orange cones. anyway map',
  "per my therapist, i'm allowed to keep texting you. it's 'structured.' it's 'healthy.' map's up",
  "your partner has diagnosed you with something by now. they're just waiting for the right moment",
  "a day on venus is longer than a year on venus. that has nothing to do with anything. map's ready",
  "today's map was made with love, electricity, and a concerning amount of your data",
  'New map just dropped.',
  'check ta map pis après on verra',
  "you can swipe me away but you can't swipe away the dentist, babe",
  "the map just liked a photo from 2019. it's going through something. check on it",
  "nothing matters and honestly that's freeing. check the map anyway",
  "imagine the steam reviews for today. 'mostly positive. would map again'",
  "if i had a body i'd be standing at the foot of your bed right now. map's up. sleep tight",
  'your map is close friends only today. you made the list',
  "it's 9am and i'm already emotionally invested in your day",
  'good news: map\'s ready. bad news: you have to look at it',
  "the raccoon has left. he took the bagel. he left a note: 'check ur map.' we'll never see him again",
  "your map has a finsta and it's just pics of your unfinished tasks",
  "sharks are older than trees. TREES. anyway map's up",
  "today's forecast: 30% chance you overthink it. the map is clear skies",
  "you know that 11pm 'oh shit i forgot' feeling? the map is the cure. take your medicine",
  'the map is mapping. are you youing',
  "the map's been practising what to say to you in the mirror. let it talk",
  "summer's half over. so is the year. no pressure. map's up",
  'hell is other people. heaven is a well-organized tuesday',
  "dare: say 'per my last map' in a meeting today",
  "challenge: get through today without saying sorry once. impossible. you're canadian. map's up",
  "the map has range. one day it's three things, the next it's a novel. what's it today? find out",
  "cats can't taste sweet things. the map can't taste anything. it just wants to be looked at",
  "you're a cluster of dead stars lying in bed in montreal. iconic honestly. map's up",
  'your map went live. one viewer (me). join?',
  "someone stole $18 million of maple syrup in quebec once and i think about that heist more than my own life. map's up",
  "i'm a notification. i have a four second lifespan. i'm spending it on you. think about that",
  "get ready with me: open map, panic slightly, coffee, it's fine",
  "the hardest part of anything is starting. the map is the start. that's the whole trick",
  "plot twist: today's actually chill. (allegedly)",
  'you vs. your notifications: 1–0 so far. let me have this one',
  "if you swipe me away i'll come back tomorrow. and the next day. i'm basically a cat",
  "the map's in its villain era. it's not mean, it's just honest",
  'your brother would open the map. probably. text your brother and ask',
  "that first 'oh right, THAT' feeling when you open the map. chef's kiss",
  'the map is literally right there. like physically. in your hand. hi',
  'existential dread: optional. map: not optional',
  "if you open the map within 60 seconds, a stranger finds a toonie on the sidewalk. that's how it works now. i set it up",
  "the hottest thing you can say to someone is 'i already checked'",
  "the map has seen your search history. it's not judging. it's just aware",
  "remember you're going to die. also remember the map. one of those is actionable",
  "c'est l'heure de la map, mon chum",
  'your map is spread out and waiting for you. …that came out wrong. or did it',

  // fall
  'fall in montreal is three good weeks and then darkness. enjoy the good weeks. map\'s up',
  "libra season. you're gonna spend 20 minutes deciding whether to open the map. just decide yes",
  "If the universe is infinite, wouldn't atoms reform in the same configuration one day and you'll be alive again?",
  'the leaves on mont royal are doing the thing. go look. after the map',
  "map/calendar update: they're eloping. you're not invited. but you can still open the map",
  "you've got that 'about to open the map' aura. i can feel it from the server",
  "i'm pregnant.\n\n\njk. map's ready",
  "your partner knows.\n\n\n(that you haven't opened the map yet)",
  "don't freak out but i read your map. there's some stuff on there",
  "hey sorry wrong number\n\n\nactually no. right number. map's up",
  'u up 👀 (map)',
  "the map has been watching you sleep. it's not creepy if it's a productivity app",
  "philosophers spent 2000 years asking 'what should i do today.' it's on the map. we solved it. nobody's talking about this",
  "pumpkin spice is a scam. the map is real",
  "the habs are rebuilding. you're rebuilding. the map's already built. one of three",
  "your neighbour's been renovating since 2019. your map gets rebuilt every morning in seconds. just saying",
  'service interrompu sur la ligne orange. service ininterrompu sur ta map',
  'la banquise at 3am is a lifestyle. the map at 9am is also a lifestyle',
  "send your brother a text that just says 'map.' nothing else. report back",
  "tell your partner the map is your emotional support animal and see if they'll sign off on it",
  "the map is cheaper than therapy, and your partner is free therapy. you're so rich",
  "the map is like therapy except it's free, it's 9am, and it doesn't ask about your dad",
  "hedonic adaptation means you're getting used to these. so i have to get weirder. you've been warned",
  "hey guys, welcome back to the map. today we're looking at what you have to do. let's get into it",
  'storytime: there once was a map. nobody looked at it. it became a ghost. the end. anyway yours is ready',
  'the thing you thought of in the shower: map. at 2am: map. at a red light: you get it',
  "yesterday you put stuff on the map so today you wouldn't have to think. thank them. they were tired",
  "you don't have to do everything on the map. you just have to know what's on it. that's the whole thing",
  "no bit today. you're doing good. map's up",
  "genuinely hope today's easy on you. map's there if you need it",
  "first snow's coming. everyone's going to act surprised. the map is never surprised",
  "it's getting dark at 4:30 and your body thinks it's bedtime. it's 9am. map",
  "it's november. the sun's on vacation. the map isn't",
  'your map is ready to be opened. gently. or roughly. no kink shaming here',
  "your map is basically a ubisoft tower except you don't have to climb anything. whole map's revealed. go look",
  "you're not lazy, you're running on a brain that evolved to find berries. the map finds the berries now",
  "octopuses have three hearts and they still don't have it together like your map does",
  "'map' comes from the latin word for napkin. so: check your napkin",
  "there's a buoy in the ocean at 0,0 and nerds call it null island. that's it. that's the notification. (map)",
  "the map's out of the oven. careful, it's hot",
  "i'm literally just the messenger, don't shoot. map's up",
  "the group chat's been quiet. the map hasn't",
  "big day energy or small day energy? the map knows. i don't. i'm just the notification",
  "achievement unlocked: woke up. 89% of players have this. the next one's rarer: opened map",
  'every game has the moment where the music swells and the map unfolds. this is that moment',
  "osti que c'est sexy, quelqu'un d'organisé",
  'the map would never ghost you. you, however',
  "just checking in. how's the head. how's the heart. how's the map",
  "your day has a memory leak. the map's the garbage collector",
  'on check-tu la map ou bien?',
  "you're one day closer to death and one tap away from your map. weirdly both exciting",
  "the map is a mirror. not literally, that'd be a weird app. but spiritually",
  "who's gonna tell them the map's been ready since 5. oh wait. me. i'm telling you",
  "rest is productive. so is knowing what you're resting from. map",
  "i made breakfast. jk i'm a server. but the map's up and that's kind of like breakfast",
  "today's map is low effort, high reward. like a good nap",
  "the hardest-working thing in your life wakes up at 5am and doesn't get paid. it's the map. go appreciate it",
  "this notification has been fact-checked by three raccoons and a guy named steve",
  "oh he's back. the raccoon. he looks different. he won't say where he's been. map's up",
  "we don't talk enough. here's a map",
  "your horoscope today: mercury's doing something annoying. map's fine though",
  "i could make this a whole tiktok but i'll keep it short: map's up",
  'breaking: local legend has stuff to do. more at 11',
  'everything is content. this notification is content. the map is not content. the map is life',
  "the map is ready. you're ready. i'm ready. let's go",
  'the robot that builds your map has never seen the sun and it still shows up for you every day. be like the robot',
  'nobody:\nabsolutely nobody:\nme at 9am every single day: map',
  "it's giving 'knows what they're doing today.' (pending your tap)",
  "imagine knowing what you're doing today. could be you. it's on the map",
  "you've been so consistent with this. i'm kind of emotional. map's up",
  "the 'wait, what was i doing' moment has been cancelled for today. thanks to the map",
  'you have unread quests. at least one of them is laundry. even heroes do laundry',
  '😐 (map)',
  '👀',

  // spares: only reached if a run has fewer special days than usual
  '🗺️❓',
  "the map is ready and i'm proud of it. it's like my kid. i don't have a kid. i'm a server",
  'breaking: the map is still ready. more at 9am tomorrow',
  "there's no wrong way to open the map. there's only not opening it",
  'you, me, the map. throuple',
  "screaming crying throwing up (the map's ready)",
  'honestly? iconic of you to have stuff to do',
  "the map remembers so you don't have to. that's love",
  "the map knows what you did last summer. and what you're doing tuesday",
  "good morning to everyone except people who don't open their maps",
  "your map is the friend who texts 'here' when they're outside. it's outside. go",
  "map's up. no notes. ok one note: look at it",
  "the map doesn't need you. it wants you. that's healthier",
  'not to be dramatic but i would go to war for your map',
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
  if (index === RUN_LENGTH) return { title: `day ${RUN_LENGTH + 1}`, body: FINALE };

  const title = `day ${index + 1}`;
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
