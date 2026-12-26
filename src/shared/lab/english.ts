/** School English for the «Английский» tool: irregular verbs (search, groups, checking an answer) and the table of tenses. Pure. */

/** base | past simple | past participle | translation; «/» between equally good forms */
const RAW = `
arise|arose|arisen|возникать
awake|awoke|awoken|просыпаться
be|was/were|been|быть
bear|bore|borne/born|нести, рождать
beat|beat|beaten|бить
become|became|become|становиться
begin|began|begun|начинать
bend|bent|bent|гнуть, наклоняться
bet|bet|bet|держать пари
bind|bound|bound|связывать
bite|bit|bitten|кусать
bleed|bled|bled|кровоточить
blow|blew|blown|дуть
break|broke|broken|ломать
breed|bred|bred|разводить, выращивать
bring|brought|brought|приносить
broadcast|broadcast|broadcast|транслировать
build|built|built|строить
burn|burnt/burned|burnt/burned|гореть, жечь
burst|burst|burst|лопаться, взрываться
buy|bought|bought|покупать
cast|cast|cast|бросать, отливать
catch|caught|caught|ловить
choose|chose|chosen|выбирать
cling|clung|clung|цепляться
come|came|come|приходить
cost|cost|cost|стоить
creep|crept|crept|ползти, красться
cut|cut|cut|резать
deal|dealt|dealt|иметь дело
dig|dug|dug|копать
do|did|done|делать
draw|drew|drawn|рисовать, тянуть
dream|dreamt/dreamed|dreamt/dreamed|мечтать, видеть сны
drink|drank|drunk|пить
drive|drove|driven|водить машину
eat|ate|eaten|есть
fall|fell|fallen|падать
feed|fed|fed|кормить
feel|felt|felt|чувствовать
fight|fought|fought|драться, бороться
find|found|found|находить
flee|fled|fled|убегать, спасаться
fling|flung|flung|швырять
fly|flew|flown|летать
forbid|forbade|forbidden|запрещать
forecast|forecast|forecast|прогнозировать
foresee|foresaw|foreseen|предвидеть
forget|forgot|forgotten|забывать
forgive|forgave|forgiven|прощать
freeze|froze|frozen|замерзать, замораживать
get|got|got/gotten|получать
give|gave|given|давать
go|went|gone|идти, ехать
grind|ground|ground|молоть
grow|grew|grown|расти, выращивать
hang|hung|hung|висеть, вешать
have|had|had|иметь
hear|heard|heard|слышать
hide|hid|hidden|прятать
hit|hit|hit|ударять
hold|held|held|держать
hurt|hurt|hurt|причинять боль
keep|kept|kept|хранить, продолжать
kneel|knelt/kneeled|knelt/kneeled|становиться на колени
know|knew|known|знать
lay|laid|laid|класть
lead|led|led|вести
lean|leant/leaned|leant/leaned|наклоняться, опираться
leap|leapt/leaped|leapt/leaped|прыгать
learn|learnt/learned|learnt/learned|учить, узнавать
leave|left|left|покидать, уезжать
lend|lent|lent|давать взаймы
let|let|let|позволять
lie|lay|lain|лежать
light|lit|lit|зажигать
lose|lost|lost|терять, проигрывать
make|made|made|делать, создавать
mean|meant|meant|значить
meet|met|met|встречать
mislead|misled|misled|вводить в заблуждение
mistake|mistook|mistaken|путать, ошибаться
mow|mowed|mown/mowed|косить
overcome|overcame|overcome|преодолевать
overhear|overheard|overheard|случайно услышать
oversleep|overslept|overslept|проспать
overtake|overtook|overtaken|обгонять
pay|paid|paid|платить
put|put|put|класть, ставить
quit|quit/quitted|quit/quitted|бросать, прекращать
read|read|read|читать
ride|rode|ridden|ехать верхом или на велосипеде
ring|rang|rung|звонить
rise|rose|risen|подниматься
run|ran|run|бежать
saw|sawed|sawn/sawed|пилить
say|said|said|говорить, сказать
see|saw|seen|видеть
seek|sought|sought|искать
sell|sold|sold|продавать
send|sent|sent|посылать
set|set|set|устанавливать
sew|sewed|sewn/sewed|шить
shake|shook|shaken|трясти
shed|shed|shed|сбрасывать, проливать
shine|shone|shone|светить
shoot|shot|shot|стрелять
show|showed|shown|показывать
shrink|shrank|shrunk|сжиматься, садиться
shut|shut|shut|закрывать
sing|sang|sung|петь
sink|sank|sunk|тонуть
sit|sat|sat|сидеть
sleep|slept|slept|спать
slide|slid|slid|скользить
slit|slit|slit|разрезать
smell|smelt/smelled|smelt/smelled|пахнуть, нюхать
sow|sowed|sown/sowed|сеять
speak|spoke|spoken|говорить
speed|sped/speeded|sped/speeded|мчаться
spell|spelt/spelled|spelt/spelled|писать по буквам
spend|spent|spent|тратить, проводить
spill|spilt/spilled|spilt/spilled|проливать
spin|spun|spun|крутить
spit|spat|spat|плевать
split|split|split|раскалывать, делить
spoil|spoilt/spoiled|spoilt/spoiled|портить
spread|spread|spread|распространять, намазывать
spring|sprang|sprung|прыгать, возникать
stand|stood|stood|стоять
steal|stole|stolen|красть
stick|stuck|stuck|приклеивать, застревать
sting|stung|stung|жалить
stink|stank|stunk|вонять
strike|struck|struck|ударять, бастовать
strive|strove|striven|стремиться
swear|swore|sworn|клясться, ругаться
sweep|swept|swept|подметать
swell|swelled|swollen/swelled|опухать
swim|swam|swum|плавать
swing|swung|swung|качаться, размахивать
take|took|taken|брать
teach|taught|taught|преподавать, учить
tear|tore|torn|рвать
tell|told|told|рассказывать, сообщать
think|thought|thought|думать
throw|threw|thrown|бросать
thrust|thrust|thrust|толкать, совать
tread|trod|trodden|ступать
undergo|underwent|undergone|подвергаться
understand|understood|understood|понимать
undertake|undertook|undertaken|предпринимать
upset|upset|upset|расстраивать
wake|woke|woken|будить, просыпаться
wear|wore|worn|носить одежду
weave|wove|woven|ткать, плести
weep|wept|wept|плакать
win|won|won|побеждать, выигрывать
wind|wound|wound|заводить, извиваться
withdraw|withdrew|withdrawn|отзывать, снимать деньги
wring|wrung|wrung|выжимать
write|wrote|written|писать
`;

export interface Verb {
  base: string;
  past: string;
  participle: string;
  ru: string;
}
export const VERBS: Verb[] = RAW.trim()
  .split('\n')
  .map((line) => {
    const [base, past, participle, ru] = line.split('|') as [string, string, string, string];
    return { base, past, participle, ru };
  });

export const GROUPS = [
  { id: 'all', name: 'Все' },
  { id: 'same', name: 'Все три одинаковые' },
  { id: 'abb', name: '2-я = 3-я' },
  { id: 'aba', name: '1-я = 3-я' },
  { id: 'other', name: 'Остальные' },
] as const;
export type GroupId = (typeof GROUPS)[number]['id'];

/** which forms coincide (the first of the variants decides) */
export function group(v: Verb): Exclude<GroupId, 'all'> {
  const [a, b, c] = [v.base, v.past, v.participle].map((f) => f.split('/')[0]!) as [string, string, string];
  if (a === b && b === c) return 'same';
  if (b === c) return 'abb';
  return a === c ? 'aba' : 'other';
}

const plain = (s: string): string => s.toLowerCase().replaceAll('ё', 'е');
/** 0: a whole form or meaning is the query; 1: one starts with it; 2: it is inside; 3: not there */
function rank(v: Verb, q: string): number {
  const parts = [v.base, v.past, v.participle, v.ru].flatMap((s) => plain(s).split(/\/|, /));
  return parts.includes(q) ? 0 : parts.some((p) => p.startsWith(q)) ? 1 : parts.some((p) => p.includes(q)) ? 2 : 3;
}

/** verbs of a group whose forms or translation contain the query, the closest matches first */
export function search(query: string, only: GroupId = 'all'): Verb[] {
  const q = plain(query.trim());
  const list = VERBS.filter((v) => only === 'all' || group(v) === only);
  if (!q) return list;
  return list.map((v) => ({ v, r: rank(v, q) })).filter((x) => x.r < 3).sort((a, b) => a.r - b.r).map((x) => x.v);
}

const clean = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ');
/** Is a typed form right? Any variant is; so is writing them all («was/were», «burnt / burned»). */
export function correct(typed: string, form: string): boolean {
  const variants = form.split('/');
  const given = clean(typed).split(/ ?[/,] ?| /).filter(Boolean);
  return given.length > 0 && given.every((g) => variants.includes(g));
}

/** how the speech synthesiser should be asked to say the three forms («read» is spelt alike and said differently) */
const SPOKEN: Record<string, string> = { read: 'reed, red, red', wind: 'wined, wownd, wownd', tear: 'tare, tore, torn', sow: 'so, sowed, sown' };
export const spoken = (v: Verb): string => SPOKEN[v.base] ?? [v.base, v.past, v.participle].map((f) => f.replace('/', ' or ')).join(', ');

// ── tenses ──────────────────────────────────────────────────────────────────────────────────────────────────────

export const TIMES = ['Present', 'Past', 'Future'] as const;
export const ASPECTS = ['Simple', 'Continuous', 'Perfect', 'Perfect Continuous'] as const;
export interface Tense {
  time: (typeof TIMES)[number];
  aspect: (typeof ASPECTS)[number];
  /** when it is used */
  use: string;
  plus: string;
  minus: string;
  question: string;
  signals: string;
  example: string;
  translation: string;
}

const t = (time: Tense['time'], aspect: Tense['aspect'], use: string, plus: string, minus: string, question: string, signals: string, example: string, translation: string): Tense => ({ time, aspect, use, plus, minus, question, signals, example, translation });

export const TENSES: Tense[] = [
  t('Present', 'Simple', 'Факты, привычки, расписания.', 'V (he, she, it: V-s)', 'do / does not + V', 'Do / Does … + V?', 'always, usually, often, sometimes, never, every day', 'He writes to his grandmother every week.', 'Он пишет бабушке каждую неделю.'),
  t('Present', 'Continuous', 'Действие идёт сейчас или в этот период.', 'am / is / are + V-ing', 'am / is / are not + V-ing', 'Am / Is / Are … + V-ing?', 'now, at the moment, Look!, Listen!', 'He is writing a letter now.', 'Он сейчас пишет письмо.'),
  t('Present', 'Perfect', 'Результат есть сейчас; когда именно — не названо или это время ещё не кончилось.', 'have / has + V3', 'have / has not + V3', 'Have / Has … + V3?', 'already, just, yet, ever, never, today, this week', 'He has written three letters today.', 'Сегодня он написал три письма.'),
  t('Present', 'Perfect Continuous', 'Действие началось раньше и всё ещё идёт: важно, как долго.', 'have / has been + V-ing', 'have / has not been + V-ing', 'Have / Has … been + V-ing?', 'for, since, all day, how long', 'He has been writing since morning.', 'Он пишет с самого утра.'),
  t('Past', 'Simple', 'Законченное действие в прошлом; известно, когда.', 'V2 (вторая форма)', 'did not + V', 'Did … + V?', 'yesterday, ago, last week, in 2010', 'He wrote a letter yesterday.', 'Вчера он написал письмо.'),
  t('Past', 'Continuous', 'Действие шло в какой-то момент прошлого.', 'was / were + V-ing', 'was / were not + V-ing', 'Was / Were … + V-ing?', 'at 5 o’clock yesterday, while, when', 'He was writing when I came in.', 'Он писал, когда я вошёл.'),
  t('Past', 'Perfect', 'Действие закончилось раньше другого момента в прошлом.', 'had + V3', 'had not + V3', 'Had … + V3?', 'before, after, by the time, already', 'He had written the letter before lunch.', 'Он написал письмо ещё до обеда.'),
  t('Past', 'Perfect Continuous', 'Действие уже какое-то время длилось, когда случилось другое.', 'had been + V-ing', 'had not been + V-ing', 'Had … been + V-ing?', 'for, since, before, when', 'He had been writing for an hour when the lights went out.', 'Он писал уже час, когда погас свет.'),
  t('Future', 'Simple', 'Будущее: решение в момент речи, прогноз, обещание.', 'will + V', 'will not + V', 'Will … + V?', 'tomorrow, next week, soon, probably', 'He will write to us soon.', 'Скоро он нам напишет.'),
  t('Future', 'Continuous', 'Действие будет идти в какой-то момент будущего.', 'will be + V-ing', 'will not be + V-ing', 'Will … be + V-ing?', 'at this time tomorrow, at 5 tomorrow', 'At five tomorrow he will be writing an essay.', 'Завтра в пять он будет писать сочинение.'),
  t('Future', 'Perfect', 'Действие закончится к какому-то моменту в будущем.', 'will have + V3', 'will not have + V3', 'Will … have + V3?', 'by Monday, by the end of the year', 'He will have written the essay by Monday.', 'К понедельнику он напишет сочинение.'),
  t('Future', 'Perfect Continuous', 'К моменту в будущем действие будет длиться уже какое-то время.', 'will have been + V-ing', 'will not have been + V-ing', 'Will … have been + V-ing?', 'by … for …', 'By May he will have been writing this book for two years.', 'К маю он будет писать эту книгу уже два года.'),
];

export const tense = (time: Tense['time'], aspect: Tense['aspect']): Tense => TENSES.find((x) => x.time === time && x.aspect === aspect)!;
