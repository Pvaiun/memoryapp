// The 8am "check the app" nudge, one new line a day for a year (§11).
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
// 5-minute scan inside the 8am window always picks the same line.

export interface Quip {
  title: string;
  body: string;
}

export const RUN_LENGTH = 365;
export const PLAIN_BODY = 'Check the app for the day';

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
      "It's your brother's birthday 🎂 text your brother something unhinged. Suggestion: 'happy birthday. Mom told me you were an accident.' Then come back for the app",
  ],
  [
    on(10, 1),
    (c) =>
      `Happy birthday 🎂 ${c.y - BIRTH_YEAR} looks insane on you. Take the day. The app's there if you want it but honestly? It's your birthday. Do whatever you want`,
  ],
  [
    on(12, 25),
    () => "Merry Christmas 🎄 no bits today. Put the phone down. (Ok glance at the app first. THEN put the phone down)",
  ],
  [
    on(12, 24),
    () =>
      "Christmas eve. Santa's postal code is H0H 0H0 and Canada Post actually answers his letters. He checks his list twice. You could check your app once",
  ],
  [
    on(12, 31),
    () =>
      "Last day of the year. Tonight everyone's gonna say 'new year new me.' You're gonna say 'new year same app.' Honestly the more stable option",
  ],
  [on(1, 1), () => "Happy New Year 🥂 if you're hungover, the app is being gentle with you today. Probably. I didn't check"],
  [on(11, 11), () => 'Remembrance Day. No bit today. At 11, take a minute. Lest we forget'],
  [
    on(7, 1),
    () =>
      "Happy Canada Day / moving day 📦 half of Montreal is carrying a couch down a spiral staircase right now. If that's you, I'm so sorry. App's up when you put the couch down",
  ],
  [
    on(6, 24),
    () =>
      "Bonne Fête nationale ⚜️ go drink in a park and sing songs you only know half the words to. The app can wait till tomorrow. (It can't. But it'll understand)",
  ],
  [
    (c) => c.m === 10 && c.d === nthWeekday(c.y, 10, 1, 2),
    () => "Happy Thanksgiving 🦃 I'm thankful for you. The app is thankful for you. The turkey is not thankful for anyone",
  ],
  [
    (c) => isEasterOffset(c, 0),
    () => 'Happy Easter 🐣 Jesus came back after three days. You only have to come back to the app after one night. He is risen. Are you?',
  ],
  [
    (c) => isEasterOffset(c, -2),
    () =>
      "Good Friday. Everything's closed and you're gonna realize you're out of milk at 4pm. The dep's open though. The dep is always open",
  ],
  [
    on(10, 31),
    () =>
      'Happy Halloween 🎃 scariest costume: your unopened app. Second scariest: someone from Toronto at a Montreal party',
  ],
  [
    on(2, 14),
    () =>
      "Happy Valentine's 💌 roses are red, your app is a bubble chart. Tell your partner you love them before a clinical psychologist starts interpreting your silence",
  ],
  [
    (c) => c.m === 5 && c.d === victoriaDay(c.y),
    () =>
      "Happy Journée nationale des patriotes, which is what Quebec calls Victoria Day because Quebec said 'no thanks' to the queen. Long weekend either way. App's up",
  ],
  [
    (c) => c.m === 7 && c.d === constructionHolidayMonday(c.y),
    () => "Construction holiday starts today. The workers are gone for two weeks. The cones stay. The cones are in charge now",
  ],
  [
    (c) => c.m === 2 && c.d === nthWeekday(c.y, 2, 1, 3),
    () => "Ontario has the day off today for 'Family Day.' Quebec doesn't. Sorry. App's up",
  ],
  [
    (c) => c.m === 8 && c.d === nthWeekday(c.y, 8, 1, 1),
    () => "Half the country has a long weekend today. Not Quebec. We get the app instead. It's basically the same",
  ],
  [
    (c) => c.m === 9 && c.d === nthWeekday(c.y, 9, 1, 1),
    () => "Labour Day. The one day you're encouraged to do absolutely nothing. Check the app, then do nothing on purpose",
  ],
  [
    (c) => c.m === 1 && c.d === nthWeekday(c.y, 1, 1, 3),
    () =>
      "It's Blue Monday, 'the saddest day of the year,' which a travel company literally made up for an ad in 2005. Ask your partner about it, they'll be so mad. App's up",
  ],
  [
    (c) => c.m === 3 && c.d === nthWeekday(c.y, 3, 0, 2),
    () => "The clocks went forward and stole an hour of your sleep. I didn't. I'm still here at 8. App's up, groggy",
  ],
  [
    (c) => c.m === 11 && c.d === nthWeekday(c.y, 11, 0, 1),
    () => "You got an extra hour of sleep last night. You're welcome (I had nothing to do with it). App's up",
  ],
  [on(3, 14), () => "Happy Pi Day 🥧 3.14159… that's all I've got. App's up"],
  [
    on(3, 15),
    () => 'Beware the Ides of March. Caesar got stabbed 23 times by his friends today. Your group chat is probably fine. App\'s up',
  ],
  [
    on(3, 17),
    () =>
      "Happy St Patrick's. Montreal's parade is one of the oldest in North America and someone on Crescent is already drunk. App's up",
  ],
  [on(4, 1), () => "Your app got deleted\n\n\n\nJk. Happy April Fools. It's fine. (Go check)"],
  [on(4, 20), () => "Happy 4/20 🍃 the SQDC's gonna be packed. App's up for when you need to remember what you were doing"],
  [on(4, 22), () => 'Happy Earth Day 🌍 71% water, 29% land, 100% slightly on fire. Your app is in better shape than the planet'],
  [on(5, 4), () => 'May the 4th be with you. These are the tasks you are looking for'],
  [on(5, 25), () => "Towel Day. Don't panic. Know where your towel is. Know where your app is"],
  [on(6, 21), () => "Longest day of the year ☀️ sun's out till like 9pm. No excuses, but also no rush. App's up"],
  [
    on(7, 20),
    (c) =>
      `${c.y - 1969} years ago today people landed on the moon with less computing power than your toaster. You have a phone. App's up`,
  ],
  [
    (c) => dayOfYear(c) === 256,
    () => "Happy Programmers' Day, the 256th day of the year. Go merge something without testing it. (Don't.) App's up",
  ],
  [on(9, 19), () => "Arr it be Talk Like a Pirate Day. Yer treasure be in the app. X marks yer tasks. Arrrr"],
  [
    on(10, 10),
    () =>
      "World Mental Health Day. It's your partner's super bowl. Tell them they're doing amazing. Then be nice to your own brain: let the app do the remembering",
  ],
  [
    (c) => c.m === 11 && c.d === nthWeekday(c.y, 11, 3, 3),
    () => "It's GIS Day, which is a real holiday for people who love maps. There's no holiday for apps. Go say hi to yours, it's a little hurt",
  ],
  [on(12, 21), () => "Shortest day of the year. The sun sets at like 4. Your app is the brightest thing you'll see today, sadly"],
  [on(12, 26), () => "Boxing Day. Go buy a tv you don't need. Or don't. App's up either way"],
  [
    on(2, 2),
    () => "Groundhog Day. So I'll be sending you this exact notification tomorrow. And the day after. And the day after that. (Jk. App's up)",
  ],
  [
    (c) => c.d === 13 && c.dow === 5,
    () => "Friday the 13th. The fear of today is called paraskevidekatriaphobia. The app isn't scared. Be like the app",
  ],
];

export function dateSpecial(day: number): string | null {
  const c = civil(day);
  for (const [matches, body] of DATE_SPECIALS) if (matches(c)) return body(c);
  return null;
}

// ---------- Run milestones, keyed by 0-based index into the run ----------

export const INDEX_SPECIALS: Record<number, string> = {
  0: "Ok so here's the deal. Every morning for a year, something new. You won't see any of them coming. This is day one. App's up",
  6: "One week streak 🔥 if I were Duolingo I'd be threatening your family by now. I'm not. Yet",
  41: "Day 42. The answer to life, the universe and everything. Turns out the question was 'what's in my app.' We're so back",
  68: 'Day 69. Nice',
  99: "100 days. We've talked every single day for 100 days. This is the longest relationship I've ever been in 💯",
  182: 'Halfway. 182 down, 182 to go. I have so many left. They get worse. (Better)',
  255: "Day 256. That's 2⁸. A full byte of notifications. You're a developer, you get it. Nobody else would get it. App's up",
  299: 'THIS. IS. DAY. 300.',
  313: "Day 314. I wanted to do a pi joke today but I'm saving my energy. App's up",
  359: "Day 360. Full circle. Five left. I'm getting emotional",
  364: 'Last one. A whole year. Thank you for opening the app (most days). Tomorrow… you\'ll see',
};

export const FINALE =
  "Ok so. I'm out. That was 365. I have nothing left, I gave you everything. From tomorrow it's just 'check the app for the day' like an animal. It's been an honour. Open the app one last time for me 🫡";

// ---------- The pool: one per ordinary day, in order, never repeated ----------
//
// Roughly seasonal for a run that starts mid-December: winter lines first,
// then spring, summer and fall. Running bits (the raccoon, the app's love
// life, my therapist, the app's influencer career) are spread through it.

export const QUIPS: string[] = [
  // winter
  'It would be so funny if you opened the app right now',
  'Your day has requested to follow you. Accept?',
  'The app said your name in its sleep',
  "We need to talk. (About the app) (it's ready) (we're fine)",
  "I'm in your walls. Jk I'm in your phone. Same thing. App's up",
  "Montreal in January: grey sky, grey snow, grey slush. Your app's in colour though",
  "Your app is wearing your hoodie and pretending it's not waiting for you",
  "Today's notification is sponsored by your app. Use code APP for 0% off your responsibilities",
  "The snow removal trucks were beeping at 3am so I figured you were up anyway. App's ready",
  'You look like someone who opens the app on the first date',
  "Your app texted me asking if you're mad at it. Are you? It's spiralling",
  "The 'i'll remember it' to 'oh shit' pipeline is real. The app breaks the pipeline",
  'Missed call from: your responsibilities (3)',
  "There's a raccoon on your fire escape. He's not doing anything. Just know he's there. App's up",
  "I just learned wombats poop cubes and I need someone else to carry this with me. Also app's up",
  "It's -24 with the windchill. Stay inside. The app is the outdoors now",
  '3am you remembered something. 8am you forgot it again. The app remembered both times',
  "Bonjour-hi. App's ready. Merci-bye",
  'Your partner would call this avoidance. Honestly so would I',
  'Dopamine hit incoming in 3… 2…',
  'The hottest thing a person can do is know what their day looks like before 10am',
  "Small update: your app and your calendar have been texting. I'm not supposed to say anything",
  'Seasonal depression is real and so is your app. One of them needs a SAD lamp, the other just needs a tap',
  'Your brain has 47 tabs open. The app is one tab. Close the others',
  'Your responsibilities would like to connect on LinkedIn',
  "Pov: the app has one thing in it and it's the thing you've been avoiding for a week",
  'Yo, my dude, check your app.',
  "The sidewalks are a skating rink today. The app isn't. Watch your step out there",
  "I'd tell you what's in the app but that'd be a spoiler",
  'Variable reward schedules are what slot machines use. And me. Good morning',
  'Per my last notification 🙂',
  'You are the universe experiencing itself and the universe has a dentist appointment',
  "If you slip on the ice today at least you'll know what you were supposed to do next",
  'Aura +1000 if you open the app before 8:05',
  'They found the body.\n\n\nJk they found your app. It was on your phone the whole time',
  "Your partner is a clinical psychologist, so I'm legally required to ask: how does it make you feel that you haven't opened your app yet?",
  "Dear diary, the human still hasn't opened the app. It's 8:01. Thinking about taking up smoking",
  "I started seeing a therapist. Not your partner, that'd be weird. Anyway app's up",
  "Igloofest people are just people who refuse to admit it's cold. You can admit it. Stay in. Check the app",
  "The dep's open, the coffee's hot, the app's up. What else do you need",
  "Your app started a TikTok. It's 40 seconds of it just sitting there. 2 million views",
  "Your future self left you a voice memo. It's just them screaming 'THE APP.' They seem fine",
  'Red flag: never checks the app. Green flag: you, in about four seconds',
  "The raccoon is back. He has a bagel now. App's up",
  'Hydrate. Moisturize. Check app. Mind your business',
  'I have your app. If you ever want to see it again, tap this notification. No cops',
  "The stuff you're avoiding gets louder when you don't look at it. That's not a threat, it's psychology",
  'SAD lamp on, coffee in hand, app open. The holy trinity of a Montreal February',
  "Can't stop thinking about how Cleopatra lived closer in time to the iPhone than to the pyramids. Anyway. App",
  "Your app's been edging since 5am. Put it out of its misery",
  "It's been winter for eleven months. That's not a stat, it's a feeling. App's up",
  'No thoughts just app',
  "The calendar and the app got coffee. The app wore your hoodie. It's going well I think",
  "You said 'i'll do it tomorrow' yesterday. It's tomorrow. It's in the app",
  "I'm not your mom. I'm worse. I'm a push notification with nothing else going on in my life",
  "Your ancestors fought bears so you could lie in bed reading push notifications. Honour them. Or don't, they're dead",
  'Just bumping this to the top of your inbox 🙂',
  "Your app posted a story. It's a pic of your tasks with a sad song on it",
  'Jira ticket APP-1: user has not opened app. Priority: highest. Assignee: you',
  "Bet you $5 there's something in the app you forgot about. I can't pay. But I'd win",
  "The void stared back and said 'have you checked your app'",
  "Dating a clinical psychologist means every 'i'm fine' gets peer reviewed. The app believes you though",
  "You've been added to the group chat 'today.' It's in the app. 1 unread",
  "-500 aura for every minute this sits unread. I don't make the rules",
  "Nothing kinkier than knowing what you're doing at 2pm",
  "Schrödinger's day: fine and a disaster until you look",
  'Screenshot this and send it to the group chat with zero context',
  "Bananas are berries and strawberries aren't and I've never fully recovered. App's up",
  'I got 40 ccs of app for you right here.',
  'The app has been sitting there since 5am like a dog at the door. Go pet the dog',
  "Your nervous system thinks that email is a sabretooth tiger. Show it the app. It's just an email",
  'The app is an attention slut and honestly? Give it what it wants',
  "You're a 10 but you don't open the app",
  'Thinking about you. And your app. Mostly the app. Jk. (Half jk)',
  "Ask your partner what it means that you need a notification to open the app you built so you'd stop forgetting things. Actually don't. They'll answer",
  "App's up. What you do with this information is between you and god",
  "Winter's almost over. (It's not. It's Montreal. But the app's up)",
  'Doomscroll later. App now. The world will still be ending in five minutes',
  'The app: 🥺👉👈',
  "Sending you good vibes and also a list of things you said you'd do",

  // spring
  "Thaw season: the whole city smells like dog poop that's been frozen since November. Welcome back. App's up",
  'Spring in Montreal is just winter with potholes. The app is smoother than your street',
  'Your app got a brand deal with a meal kit company. I told it to stay humble',
  'The Bixis are back. The app never left',
  'Born too late to explore the Earth, born too early to explore the galaxy, born just in time to explore your app.',
  "It's the first 9-degree day so half the city's in shorts. The app's dressed appropriately",
  "The raccoon figured out the green bin. He's unstoppable now. Honestly inspiring",
  "My therapist says I have 'boundary issues' because I text you every morning at 8. I said it's literally my job",
  "The cones on your street are multiplying. It's mating season",
  "Your landlord's figuring out how much to raise your rent. You can figure out your day. App's up",
  "If the app were a person it'd be the friend who remembers everyone's birthday and is a little smug about it",
  "The calendar left the app on read. The app's pretending it's fine. It's not fine. Go be there for it",
  "First terrasse day is coming. You need to be ready. The app can't plan that for you but I believe in you",
  "The REM is down again. The app isn't. One of these cost billions",
  "You have so much going on and I say that with love. App's up",
  "Pretty sure today's the day. For what? No clue. Check the app",
  'Your app is fully exposed and waiting for you. (Rendered. I meant rendered)',
  "It's not that deep. It's just an app. But also it's kind of deep. Go look",
  "Your producer asked for an update. Tell them 'it's in the app.' It's not an answer but it buys you an hour",
  'The robot that runs your app read everything you wrote and it has OPINIONS',
  'Past you and future you are fighting again. The app is the mediator',
  "I would simply not ignore the app. But that's me",
  'Ok but what if today you opened the app before Instagram. Revolutionary. Unheard of',
  "The playtesters walked past the giant glowing door again. Anyway how's your app",
  "There's a town in Newfoundland called Dildo and I think about it at least once a week. App's up",
  'I know where you live (downtown Montreal). I know what you have to do today (app). I know everything',
  'Pothole season. Your street has more craters than the moon. Stay home and check the app',
  "Your app's in its soft era today. Be gentle with it",
  'Life is short. The list in your app is shorter. Read it',
  'App that shit, Miss Annabella.',
  'Manifesting you opening the app before your coffee gets cold',
  "If you're hungover, the app's in dark mode emotionally",
  "The build is broken. The app isn't. One out of two",
  "The raccoon brought friends. There are four of them now. They've formed a government",
  'Your inbox can wait. Emails are just tasks wearing a trench coat anyway',
  "You're not behind. You're on a side quest. The app has the main one",
  "Text your partner 'we need to talk' and then follow up with 'about my app.' I dare you",
  "I'd let your app hit me with a car",
  'You vs. the version of you who opened the app at 8:00:01. They have abs',
  "There's a place in Ontario called Punkeydoodles Corners and I have nothing to add. App's up",
  'Friendly reminder 🙂🙂🙂',
  'The app is a bottom. It just lies there waiting for you to make the first move',
  "A pigeon on Ste-Catherine just looked me dead in the eye and said 'app.' I don't make the rules",
  "Your partner's out there helping people process trauma and you're out here processing one notification. You've got this",
  'Rating your day before you even open the app: 7/10. Solid. Has range',
  "The app? In this economy? Yes. It's free",
  'The news is bad. The app is fine. Choose your fighter',
  'It would be so crazy if you had stuff to do today. Anyway. App',
  "The app is seeing someone new. It's the weather app. It's a rebound. We all know it's a rebound",
  'Every task you ignore gets a little stronger. Not a threat. Biology',
  'Speedrun strats: wake up, open app, any%',
  'Update: still a notification. Still telling you about the app. Still hot',
  "If you look at the app in the next minute I'll stop being weird. (I won't. But you'll know what to do)",
  'Hot take: the app is better than your horoscope because you actually wrote it',
  "One coffee and the app. That's the whole personality today",
  "Brain: 'we should do the thing.' Also brain: 'we should forget the thing.' App: 'i got you'",
  "The app's been refreshing its own page all morning. It's fine. It's normal",
  'Zeigarnik effect: unfinished stuff lives in your head rent free. The app evicts it',
  "Pov: you open the app and it's actually chill today. (No guarantees)",
  "I asked the app how it's doing and it said 'ready.' That's all it ever says. Kind of like you before coffee",
  'Missed connection: you, in bed, swiping me away at 8am. Me, the notification. I felt something. Did you?',
  "This is your sign. (I'm a notification. I am literally the sign)",
  'Cortisol peaks in the morning anyway. Might as well spend it in the app',
  'The app is ready. The vibes are immaculate. The coffee is your problem',
  "Your app got cancelled for something it posted in 2019. It's laying low",
  "Save scumming doesn't work in real life but the app is basically a quicksave",
  "If anyone asks, you spent the morning 'aligning on priorities.' You opened the app. Same thing",
  "The sun's going to eat the earth in about five billion years so no pressure on today",
  "I'm literally just a cron job but I believe in you in a way that's honestly unhinged",
  "The app's apology video is up. Grey hoodie, grey wall, 'taking some time to reflect.' It's still ready though",
  'The app has no loading screen tips because it respects you',
  "This could've been an email. It's a push notification. It's worse. App's ready",
  "Honey never expires. Today expires at 5am. Just something to think about. App's up",
  "Something in the app is going to be mildly annoying today and I'd rather you hear it from me",
  "The app has 'main quest' energy and you have 'one more episode' energy. Respect both",
  "You're so hot when you're organized. Just saying",
  "Dare: tell someone 'it's in the app' with total confidence today and walk away",
  'Your day in one word: pending',
  'Your app is lowkey the only thing in your life with its shit together right now. Go hang out with it',
  "The bubbles in your app are vibrating today. Not sure if that's a feature",
  'Spoiler: you survive today. Details in the app',

  // summer
  "Terrasse season. You're legally required to sit outside and pretend you're in Europe. App first",
  "It's 34 with the humidex and your apartment has no AC. The app is the only cool thing in your life right now",
  'Wake and bake?',
  "The raccoon government passed its first law: everyone has to check their app. It's out of my hands",
  "Jazz Fest is on and someone's playing saxophone outside at 8am. Sorry about the saxophone. App's up",
  "Nobody in this city has AC and everyone's on a balcony. You're on your phone. Use it well",
  'Summer in Montreal is three months of making up for nine months of winter. Touch grass. After the app',
  "A goose bit a man in Parc La Fontaine. Unrelated. App's up",
  'The dep has ice cream. The app has your day. Both are right there',
  "Just for Laughs is in town and I'm trying my best here, give me a break. App's up",
  "Schwartz's has a 40-person line already. The app has no line. Walk right in",
  "Someone on the Plateau is doing a photoshoot on a spiral staircase right now. You're doing great. App's up",
  'The SQDC opens at 10. The app opened at 5. Priorities',
  "If you're high, the app hits different. Trust",
  'The app and the calendar are back together and honestly they\'re better this time. Healthy communication. Your partner would approve',
  "You live in a city where people argue about bagels like it's religion. You can handle an app",
  "St-Viateur or Fairmount. Doesn't matter. Open the app while the bagel's warm",
  "Parc La Fontaine is full of people pretending to read. You're pretending you don't need the app. We're all pretending",
  'The cones on your street have their own Instagram. 40k followers. More than the app. Help the app out',
  "Drink water. It's hot. You know what you did last night. The app does too",
  "You're a skeleton wearing a meat suit and you have stuff to do today",
  "L'app est prête. Ça va être correct",
  "The app is not the day. But it's a pretty good trailer",
  "If we're in a simulation, the devs gave you a quest log and you keep ignoring it. They can see the telemetry. They're sad",
  "You have the energy of someone who skipped the tutorial. Respect. The app's there if you want it",
  'Doing my little 8am ritual where I yell into the void that your app is ready',
  "Beige flag: opens the app, says 'huh,' closes the app",
  "If an app gets opened and nobody posts about it, did it happen? Yes. Please don't post about it",
  'The app has a 100% day-one retention rate among people who are you',
  "A cutscene is starting. It's you, opening the app. Slow motion. Epic music",
  "Your app has better UX than half the menus you've shipped. (Sorry.) (Not sorry)",
  "Osheaga weekend energy. Either you're going or you're annoyed about it. Either way: app",
  'We are all just meat piloting skeletons through a city full of orange cones. Anyway app',
  "Per my therapist, I'm allowed to keep texting you. It's 'structured.' It's 'healthy.' App's up",
  "Your partner has diagnosed you with something by now. They're just waiting for the right moment",
  "A day on Venus is longer than a year on Venus. That has nothing to do with anything. App's ready",
  "Today's lineup in the app was made with love, electricity, and a concerning amount of your data",
  "New day just dropped. It's in the app",
  'Check ton app pis après on verra',
  "You can swipe me away but you can't swipe away the dentist, babe",
  "The app just liked a photo from 2019. It's going through something. Check on it",
  "Nothing matters and honestly that's freeing. Check the app anyway",
  "Imagine the Steam reviews for today. 'Mostly positive. Would open again'",
  "If I had a body I'd be standing at the foot of your bed right now. App's up. Sleep tight",
  'Your app is close friends only today. You made the list',
  "It's 8am and I'm already emotionally invested in your day",
  'Good news: app\'s ready. Bad news: you have to look at it',
  "The raccoon has left. He took the bagel. He left a note: 'check ur app.' We'll never see him again",
  "Your app has a finsta and it's just pics of your unfinished tasks",
  "Sharks are older than trees. TREES. Anyway app's up",
  "Today's forecast: 30% chance you overthink it. The app is clear skies",
  "You know that 11pm 'oh shit I forgot' feeling? The app is the cure. Take your medicine",
  'The app is apping. Are you youing',
  "The app's been practising what to say to you in the mirror. Let it talk",
  "Summer's half over. So is the year. No pressure. App's up",
  'Hell is other people. Heaven is a well-organized Tuesday',
  "Dare: say 'per my app' in a meeting today",
  "Challenge: get through today without saying sorry once. Impossible. You're Canadian. App's up",
  "I'm such a slut for a well-organized morning. App's up",
  "The app has range. One day it's three things, the next it's a novel. What's it today? Find out",
  "Cats can't taste sweet things. The app can't taste anything. It just wants to be looked at",
  "You're a cluster of dead stars lying in bed in Montreal. Iconic honestly. App's up",
  'Your app went live. One viewer (me). Join?',
  "Someone stole $18 million of maple syrup in Quebec once and I think about that heist more than my own life. App's up",
  "I'm a notification. I have a four second lifespan. I'm spending it on you. Think about that",
  "Get ready with me: open app, panic slightly, coffee, it's fine",
  "The hardest part of anything is starting. The app is the start. That's the whole trick",
  "Plot twist: today's actually chill. (Allegedly)",
  'You vs. your notifications: 1–0 so far. Let me have this one',
  "If you swipe me away I'll come back tomorrow. And the next day. I'm basically a cat",
  "Being a slut for your app isn't a phase. It's a lifestyle",
  "The app's in its villain era. It's not mean, it's just honest",
  'Your brother would open the app. Probably. Text your brother and ask',
  "That first 'oh right, THAT' feeling when you open the app. Chef's kiss",
  'The app is literally right there. Like physically. In your hand. Hi',
  'Existential dread: optional. App: not optional',
  "If you open the app within 60 seconds, a stranger finds a toonie on the sidewalk. That's how it works now. I set it up",
  "The hottest thing you can say to someone is 'i already checked'",
  "The app has seen your search history. It's not judging. It's just aware",
  "Remember you're going to die. Also remember the app. One of those is actionable",
  "C'est l'heure de l'app, mon chum",
  'Your app is spread out and waiting for you. …that came out wrong. Or did it',

  // fall
  'Fall in Montreal is three good weeks and then darkness. Enjoy the good weeks. App\'s up',
  "Libra season. You're gonna spend 20 minutes deciding whether to open the app. Just decide yes",
  "If the universe is infinite, wouldn't atoms reform in the same configuration one day and you'll be alive again?",
  'The leaves on Mont Royal are doing the thing. Go look. After the app',
  "App/calendar update: they're eloping. You're not invited. But you can still open the app",
  "You've got that 'about to open the app' aura. I can feel it from the server",
  "I'm pregnant.\n\n\nJk. App's ready",
  "Your partner knows.\n\n\n(That you haven't opened the app yet)",
  "Don't freak out but I read your app. There's some stuff in there",
  "Hey sorry wrong number\n\n\nActually no. Right number. App's up",
  'U up 👀 (app)',
  "The app has been watching you sleep. It's not creepy if it's a productivity app",
  "Philosophers spent 2000 years asking 'what should I do today.' It's in the app. We solved it. Nobody's talking about this",
  "Pumpkin spice is a scam. The app is real",
  "The Habs are rebuilding. You're rebuilding. The app's already built. One of three",
  "Your neighbour's been renovating since 2019. Your app redoes your whole day every morning in seconds. Just saying",
  'Service interrompu sur la ligne orange. Service ininterrompu dans ton app',
  'La Banquise at 3am is a lifestyle. The app at 8am is also a lifestyle',
  "Send your brother a text that just says 'app.' Nothing else. Report back",
  "Tell your partner the app is your emotional support animal and see if they'll sign off on it",
  "The app is cheaper than therapy, and your partner is free therapy. You're so rich",
  "The app is like therapy except it's free, it's 8am, and it doesn't ask about your dad",
  "Hedonic adaptation means you're getting used to these. So I have to get weirder. You've been warned",
  "Hey guys, welcome back to the app. Today we're looking at what you have to do. Let's get into it",
  'Storytime: there once was an app. Nobody looked at it. It became a ghost. The end. Anyway yours is ready',
  'The thing you thought of in the shower: app. At 2am: app. At a red light: you get it',
  "Yesterday you put stuff in the app so today you wouldn't have to think. Thank them. They were tired",
  "You don't have to do everything in the app. You just have to know what's in it. That's the whole thing",
  "No bit today. You're doing good. App's up",
  "Genuinely hope today's easy on you. App's there if you need it",
  "First snow's coming. Everyone's going to act surprised. The app is never surprised",
  "It's getting dark at 4:30 and your body thinks it's bedtime. It's 8am. App",
  "It's November. The sun's on vacation. The app isn't",
  'Your app is ready to be opened. Gently. Or roughly. No kink shaming here',
  "Your app is basically a Ubisoft tower except you don't have to climb anything. Whole day's revealed. Go look",
  "You're not lazy, you're running on a brain that evolved to find berries. The app finds the berries now",
  "Octopuses have three hearts and they still don't have it together like your app does",
  "'App' is short for application, which means at some point you applied for this. Congrats, you got the job. You start today",
  "There's a buoy in the ocean at 0,0 and nerds call it Null Island. That's it. That's the notification. (App)",
  "The app's out of the oven. Careful, it's hot",
  "I'm literally just the messenger, don't shoot. App's up",
  "The group chat's been quiet. The app hasn't",
  "Big day energy or small day energy? The app knows. I don't. I'm just the notification",
  "Achievement unlocked: woke up. 89% of players have this. The next one's rarer: opened app",
  'Every game has the moment where the music swells and the whole world opens up. This is that moment. Open the app',
  "Osti que c'est sexy, quelqu'un d'organisé",
  'The app would never ghost you. You, however',
  "Just checking in. How's the head. How's the heart. How's the app",
  "Your day has a memory leak. The app's the garbage collector",
  "On check-tu l'app ou bien?",
  "You're one day closer to death and one tap away from your app. Weirdly both exciting",
  "The app is a mirror. Not literally, that's your camera. But spiritually",
  "Who's gonna tell them the app's been ready since 5. Oh wait. Me. I'm telling you",
  "Rest is productive. So is knowing what you're resting from. App",
  "I made breakfast. Jk I'm a server. But the app's up and that's kind of like breakfast",
  "The hardest-working thing in your life wakes up at 5am and doesn't get paid. It's the app. Go appreciate it",
  "This notification has been fact-checked by three raccoons and a guy named Steve",
  "Oh he's back. The raccoon. He looks different. He won't say where he's been. App's up",
  "We don't talk enough. Meet me in the app",
  "Your horoscope today: Mercury's doing something annoying. App's fine though",
  "I could make this a whole TikTok but I'll keep it short: app's up",
  'Breaking: local legend has stuff to do. More at 11',
  'Everything is content. This notification is content. The app is not content. The app is life',
  "The app is ready. You're ready. I'm ready. Let's go",
  'The robot that runs your app has never seen the sun and it still shows up for you every day. Be like the robot',
  'Nobody:\nAbsolutely nobody:\nMe at 8am every single day: app',
  "It's giving 'knows what they're doing today.' (Pending your tap)",
  "Imagine knowing what you're doing today. Could be you. It's in the app",
  "You've been so consistent with this. I'm kind of emotional. App's up",
  "The 'wait, what was I doing' moment has been cancelled for today. Thanks to the app",
  'You have unread quests. At least one of them is laundry. Even heroes do laundry',
  '😐 (app)',
  '👀',

  // spares: only reached if a run has fewer special days than usual
  '📱❓',
  "The app is ready and I'm proud of it. It's like my kid. I don't have a kid. I'm a server",
  'Breaking: the app is still ready. More at 8am tomorrow',
  "There's no wrong way to open the app. There's only not opening it",
  'You, me, the app. Throuple',
  "Screaming crying throwing up (the app's ready)",
  'Honestly? Iconic of you to have stuff to do',
  "The app remembers so you don't have to. That's love",
  "The app knows what you did last summer. And what you're doing Tuesday",
  "Good morning to everyone except people who don't open the app",
  "Your app is the friend who texts 'here' when they're outside. It's outside. Go",
  "App's up. No notes. Ok one note: look at it",
  "The app doesn't need you. It wants you. That's healthier",
  'Not to be dramatic but I would go to war for your app',
];

// ---------- Picking today's line ----------

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// "December 17"
export function dateTitle(day: number): string {
  const c = civil(day);
  return `${MONTHS[c.m - 1]} ${c.d}`;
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
