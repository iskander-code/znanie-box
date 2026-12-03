import { getLang } from './i18n.js';
// Наставник «Сова» без нейросети: поиск по библиотеке + сократические шаблоны.
// Используется на статическом сайте (GitHub Pages) и как запасной режим,
// когда на коробке не запущена модель.

const STOP = new Set('и в во не что он на я с со как а то все она так его но да ты к у же вы за бы по только ее мне было вот от меня еще нет о из ему теперь когда даже ну вдруг ли если уже или ни быть был него до вас нибудь опять уж вам ведь там потом себя ничего ей может они тут где есть надо ней для мы тебя их чем была сам чтоб без будто чего раз тоже себе под будет ж тогда кто этот того потому этого какой совсем ним здесь этом один почти мой тем чтобы нее сейчас были куда зачем всех никогда можно при наконец два об другой хоть после над больше тот через эти нас про всего них какая много разве три эту моя впрочем хорошо свою этой перед иногда лучше чуть том нельзя такой им более всегда конечно всю между почему зачем расскажи объясни скажи такое это сколько какой какая какие каким каков такие такая тому будут равна равно равен бывает значит делать нужно хочу знать'.split(' '));

export function stem(word) {
  const w = word.toLowerCase().replace(/ё/g, 'е');
  return w.length > 6 ? w.slice(0, 6) : w.length > 4 ? w.slice(0, w.length - 1) : w;
}

export function tokens(text) {
  return (text.toLowerCase().replace(/ё/g, 'е').match(/[а-яa-z0-9]+/g) || []).filter((w) => w.length > 2 && !STOP.has(w)).map(stem);
}

export function splitSentences(text) {
  return text.match(/[^.!?]+[.!?]+(\s|$)/g)?.map((s) => s.trim()) || [text];
}

export class Library {
  constructor(docs) {
    this.docs = docs;
    this.chunks = [];
    for (const d of docs) {
      const sents = splitSentences(d.text);
      for (let i = 0; i < sents.length; i += 2) {
        const text = sents.slice(i, i + 2).join(' ');
        this.chunks.push({ doc: d, text, toks: tokens(text + ' ' + d.title) });
      }
    }
    const df = new Map();
    this.chunks.forEach((c) => new Set(c.toks).forEach((t) => df.set(t, (df.get(t) || 0) + 1)));
    const N = this.chunks.length;
    this.idf = new Map([...df].map(([t, n]) => [t, Math.log(1 + (N - n + 0.5) / (n + 0.5))]));
    // Слово, которого нет нигде в библиотеке, — сильный знак, что тема не покрыта.
    this.unknownIdf = 1.5 * Math.log(1 + (N + 0.5) / 0.5);
    this.avgLen = this.chunks.reduce((a, c) => a + c.toks.length, 0) / N;
  }

  // BM25 по фрагментам из двух предложений.
  search(query, k = 4) {
    const q = [...new Set(tokens(query))];
    if (!q.length) return [];
    const w = (t) => this.idf.get(t) ?? this.unknownIdf;
    const totalW = q.reduce((a, t) => a + w(t), 0);
    const scored = this.chunks.map((c) => {
      let s = 0;
      for (const t of q) {
        const tf = c.toks.filter((x) => x === t).length;
        if (!tf) continue;
        s += this.idf.get(t) * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * c.toks.length / this.avgLen));
      }
      // matched — доля «веса» слов вопроса, найденных во фрагменте (редкие слова важнее).
      return { ...c, score: s, matched: q.filter((t) => c.toks.includes(t)).reduce((a, t) => a + w(t), 0) / totalW };
    });
    return scored.filter((c) => c.score > 0).sort((a, b) => b.score - a.score).slice(0, k)
      .map(({ doc, text, score, matched }) => ({ title: doc.title, docId: doc.id, graph: doc.graph || null, text, score, matched }));
  }
}

export const RELEVANT = (f) => f.length > 0 && (f[0].relevant ?? (f[0].score >= 1.5 && f[0].matched >= 0.45));

function questionKind(msg) {
  const m = msg.toLowerCase();
  if (/почему|зачем|из-за чего|причин/.test(m)) return 'why';
  if (/что будет|что если|что произойд|если .*то|как изменит|к чему привед/.test(m)) return 'whatif';
  if (/что такое|кто такой|что значит|определени/.test(m)) return 'define';
  return 'other';
}


// ---------- тексты встроенного движка на трёх языках ----------
// Язык берётся из интерфейса (ҚАЗ / РУС / ENG). Фрагменты библиотеки цитируются на языке оригинала.
const TXT = {
  ru: {
    lead: {
      why: 'Давай найдём причину вместе. В этом фрагменте она названа прямо — какие слова на неё указывают?',
      whatif: 'Попробуй сначала предсказать сам: что изменится первым, а что — потом? А затем проверь себя на схеме «Что будет, если…».',
      define: 'Как бы ты объяснил это своими словами младшему брату или сестре? Начни с того, что уже знаешь, и сверься с фрагментом.',
      other: 'Что ты уже знаешь об этом? Прочитай фрагмент и подумай, какая мысль в нём главная.',
    },
    notFound: 'В моей библиотеке нет ответа на этот вопрос. Попробуй сказать иначе или спроси учителя. В библиотеке 700 тем по 7 предметам. А если включить нейросеть (ссылка «как включить» в шапке), я смогу отвечать и на другие вопросы.',
    retell: 'Проверь себя: перескажи это одним предложением своими словами.',
    short: 'Если коротко:',
    hint: (t, b) => `Подсказка в источнике «${t}»: «${b}»`,
    whole: (x) => `Вот фрагмент целиком: «${x}»\n\nКакая связь между тем, что здесь написано, и твоим вопросом? Попробуй ответить сам, а потом нажми «Покажи ответ».`,
    quizOk: (a) => `Верно! Правильное слово — «${a}». Можешь объяснить, почему именно оно?`,
    quizNo: (a, q) => `Пока не то. Правильный ответ — «${a}». Полное предложение: «${q}»`,
    word: { up: 'растёт', down: 'уменьшается', same: 'не меняется' },
    thought: { up: 'вырастет', down: 'уменьшится' },
    noFactors: 'Я не нашла в твоём прогнозе названий факторов из схемы. Попробуй написать так: «*уровень моря упадёт, потому что…*» — тогда я смогу сравнить прогноз с результатом.',
    right: (x) => `**Верно!** Ты правильно предсказал: ${x}.`,
    wrong: (l, a, d, c) => `**Посмотри ещё раз:** «${l}» на схеме ${a}, а ты думал, что ${d}. ${c ? `Цепочка: ${c}.` : ''}`,
    still: (l) => `«${l}» по схеме не меняется: изменение до него не дошло или оказалось слишком слабым.`,
    noDir: (x) => `Ты упомянул ${x}, но не написал, вырастет это или уменьшится.`,
    missed: (x) => `**Ты не упомянул:** ${x}.`,
    askWhy: (l) => `**Вопрос:** почему, по-твоему, меняется «${l}», хотя ты его не трогал?`,
    askLink: '**Вопрос:** какое звено цепочки здесь самое важное — и что будет, если его убрать?',
  },
  kk: {
    lead: {
      why: 'Себебін бірге табайық. Бұл үзіндіде ол тікелей айтылған — оны қандай сөздер көрсетеді?',
      whatif: 'Алдымен өзің болжап көр: ең алдымен не өзгереді, содан кейін не? Сосын «Егер… не болады?» сызбасында өзіңді тексер.',
      define: 'Мұны інің не қарындасыңа өз сөзіңмен қалай түсіндірер едің? Білетініңнен баста да, үзіндімен салыстыр.',
      other: 'Бұл туралы не білесің? Үзіндіні оқып, ондағы негізгі ой қандай екенін ойлан.',
    },
    notFound: 'Менің кітапханамда бұл сұраққа жауап жоқ. Басқаша сұрап көр немесе мұғалімнен сұра. Кітапханада 7 пән бойынша 700 тақырып бар. Нейрожелі қосылса (шапкадағы «қалай қосу керек» сілтемесі), басқа сұрақтарға да жауап бере аламын.',
    retell: 'Өзіңді тексер: мұны бір сөйлеммен өз сөзіңмен айтып бер.',
    short: 'Қысқаша айтқанда:',
    hint: (t, b) => `«${t}» дереккөзіндегі кеңес: «${b}»`,
    whole: (x) => `Міне, үзінді толығымен: «${x}»\n\nМұнда жазылғанның сенің сұрағыңа қандай байланысы бар? Алдымен өзің жауап беріп көр, содан кейін «Жауапты көрсет» батырмасын бас.`,
    quizOk: (a) => `Дұрыс! Дұрыс сөз — «${a}». Неге дәл осы сөз екенін түсіндіре аласың ба?`,
    quizNo: (a, q) => `Әзірге дұрыс емес. Дұрыс жауап — «${a}». Толық сөйлем: «${q}»`,
    word: { up: 'өседі', down: 'азаяды', same: 'өзгермейді' },
    thought: { up: 'өседі', down: 'азаяды' },
    noFactors: 'Болжамыңнан сызбадағы факторлардың атауын таппадым. Былай жазып көр: «*теңіз деңгейі төмендейді, себебі…*» — сонда болжамыңды нәтижемен салыстыра аламын.',
    right: (x) => `**Дұрыс!** Сен дұрыс болжадың: ${x}.`,
    wrong: (l, a, d, c) => `**Тағы бір қара:** сызбада «${l}» ${a}, ал сен ${d} деп ойладың. ${c ? `Тізбек: ${c}.` : ''}`,
    still: (l) => `Сызба бойынша «${l}» өзгермейді: өзгеріс оған жетпеді немесе тым әлсіз болды.`,
    noDir: (x) => `Сен ${x} туралы айттың, бірақ оның өсетінін не азаятынын жазбадың.`,
    missed: (x) => `**Сен мынаны айтпадың:** ${x}.`,
    askWhy: (l) => `**Сұрақ:** сен оны өзгертпесең де, «${l}» неге өзгереді деп ойлайсың?`,
    askLink: '**Сұрақ:** мұндағы тізбектің ең маңызды буыны қайсы — және оны алып тастаса не болады?',
  },
  en: {
    lead: {
      why: "Let's find the cause together. This fragment names it directly — which words point to it?",
      whatif: 'First try to predict it yourself: what changes first, and what next? Then check yourself on the "What if…" schema.',
      define: 'How would you explain this in your own words to a younger brother or sister? Start with what you already know and check against the fragment.',
      other: 'What do you already know about this? Read the fragment and think about its main idea.',
    },
    notFound: 'My library has no answer to this question. Try asking differently or ask your teacher. The library has 700 topics in 7 subjects. If the neural network is switched on ("how to turn on" link in the header), I can answer other questions too.',
    retell: 'Check yourself: retell this in one sentence in your own words.',
    short: 'In short:',
    hint: (t, b) => `Hint in the source "${t}": "${b}"`,
    whole: (x) => `Here is the whole fragment: "${x}"\n\nHow is what's written here connected to your question? Try to answer yourself first, then press "Show the answer".`,
    quizOk: (a) => `Correct! The right word is "${a}". Can you explain why it is this word?`,
    quizNo: (a, q) => `Not yet. The right answer is "${a}". The full sentence: "${q}"`,
    word: { up: 'increases', down: 'decreases', same: "doesn't change" },
    thought: { up: 'increase', down: 'decrease' },
    noFactors: "I didn't find the names of schema factors in your prediction. Try writing like this: \"*the sea level will fall because…*\" — then I can compare your prediction with the result.",
    right: (x) => `**Correct!** You predicted right: ${x}.`,
    wrong: (l, a, d, c) => `**Look again:** on the schema "${l}" ${a}, but you thought it would ${d}. ${c ? `Chain: ${c}.` : ''}`,
    still: (l) => `"${l}" doesn't change on the schema: the change didn't reach it or was too weak.`,
    noDir: (x) => `You mentioned ${x} but didn't say whether it will increase or decrease.`,
    missed: (x) => `**You didn't mention:** ${x}.`,
    askWhy: (l) => `**Question:** why do you think "${l}" changes even though you didn't touch it?`,
    askLink: '**Question:** which link of the chain matters most here — and what happens if you remove it?',
  },
};
const tx = () => TXT[getLang()] || TXT.ru;
const q = (s) => (getLang() === 'en' ? `"${s}"` : `«${s}»`);

/**
 * Ответ без нейросети. level: 0 — подсказка, 1 — наводящий вопрос с фрагментом, 2 — полный ответ.
 * Возвращает { text, sources, graph }.
 */
export function localAnswer({ message, mode, level, fragments }) {
  if (!RELEVANT(fragments)) {
    return {
      text: tx().notFound,
      sources: [], graph: null,
    };
  }
  const top = fragments[0];
  const graph = fragments.find((f) => f.graph)?.graph || null;
  const sources = [...new Map(fragments.slice(0, 2).map((f) => [f.title, f])).values()];

  if (mode === 'explain' || level >= 2) {
    const body = fragments.slice(0, 2).map((f) => f.text).join(' ');
    return { text: `${body}\n\n${tx().retell}`, sources, graph };
  }
  if (mode === 'simpler') {
    const sents = fragments.slice(0, 2).flatMap((f) => splitSentences(f.text)).sort((a, b) => a.length - b.length);
    return { text: `${tx().short} ${sents[0]}`, sources: [top], graph };
  }
  const kind = questionKind(message);
  if (level === 0) {
    const q = new Set(tokens(message));
    const best = splitSentences(top.text)
      .map((s) => ({ s, hit: tokens(s).filter((t) => q.has(t)).length }))
      .sort((a, b) => b.hit - a.hit)[0].s;
    return { text: `${tx().lead[kind]}\n\n${tx().hint(top.title, best)}`, sources: [top], graph };
  }
  return {
    text: tx().whole(top.text),
    sources: [top], graph,
  };
}

// Режим «Проверь меня»: вопрос с пропуском ключевого слова.
export function makeQuiz(fragments) {
  if (!RELEVANT(fragments)) return null;
  const sents = fragments.flatMap((f) => splitSentences(f.text).map((s) => ({ s, f })));
  const cands = sents.map(({ s, f }) => {
    const words = s.match(/[А-Яа-яЁё]{7,}/g) || [];
    return { s, f, word: words.sort((a, b) => b.length - a.length)[0] };
  }).filter((c) => c.word);
  if (!cands.length) return null;
  const c = cands[0];
  return { question: c.s.replace(c.word, '_____'), answer: c.word, source: c.f };
}

export function checkQuiz(quiz, reply) {
  const ok = tokens(reply).includes(stem(quiz.answer));
  return ok ? tx().quizOk(quiz.answer) : tx().quizNo(quiz.answer, quiz.question.replace('_____', quiz.answer));
}

// ---------- проверка прогноза словами без нейросети («Что будет, если…») ----------
// Слова роста и уменьшения: русский, казахский, английский.
const UP_WORDS = /^(вырас|выраст|увелич|больш|рост|подним|усил|повыс|прибав|расш|ускор|улучш|прибыв|өс|арт|көбей|жоғарыл|күшей|ұлғай|increas|grow|rise|rais|more|higher|bigger|boost)/;
const DOWN_WORDS = /^(упад|упаде|уменьш|меньш|сократ|погиб|исчез|умр|сниз|нечег|пересох|обмел|высох|ослаб|разруш|пропад|сокращ|ухудш|паден|снижен|гибел|азай|кеми|төменде|жойыл|құрға|тарт|әлсіре|өл|decreas|fall|fell|drop|less|lower|shrink|die|disappear|dry|declin|reduc)/;
const wordStem = (w) => w.slice(0, Math.max(4, Math.min(5, w.length - 2)));

/**
 * Сравнивает прогноз ученика, написанный словами, с результатом симуляции.
 * graph — схема, total — {узел: изменение}, changes — что ученик изменил сам,
 * chain(id) — цепочка «почему» для узла (строка). Возвращает разбор в Markdown.
 */
export function checkPredictionText(text, graph, total, changes, chain = () => '') {
  const words = (String(text).toLowerCase().replace(/ё/g, 'е').match(/[а-яәғқңөұүһіa-z0-9]+/g) || []);
  const trendOf = (id) => ((total[id] || 0) > 0.05 ? 'up' : (total[id] || 0) < -0.05 ? 'down' : 'same');
  const found = [];
  const used = new Set();
  for (const n of graph.nodes) {
    if (n.id in changes) continue;
    const ns = new Set((n.label.toLowerCase().replace(/ё/g, 'е').match(/[а-яәғқңөұүһіa-z0-9]+/g) || []).filter((w) => w.length > 3).map(wordStem));
    const hit = words.findIndex((w, i) => !used.has(i) && w.length > 3 && ns.has(wordStem(w)));
    if (hit < 0) continue;
    used.add(hit);
    // направление — ближайшее слово «вырастет / упадёт / погибнут…» в окне вокруг названия фактора
    let dir = null;
    for (let d = 1; d <= 4 && !dir; d++) {
      for (const j of [hit + d, hit - d]) {
        const w = words[j];
        if (!w || dir) continue;
        if (DOWN_WORDS.test(w)) dir = 'down';
        else if (UP_WORDS.test(w)) dir = 'up';
      }
    }
    found.push({ id: n.id, label: n.label, dir, actual: trendOf(n.id) });
  }
  const label = (id) => graph.nodes.find((n) => n.id === id)?.label || id;
  const right = found.filter((f) => f.dir && f.dir === f.actual);
  const wrong = found.filter((f) => f.dir && f.actual !== 'same' && f.dir !== f.actual);
  const still = found.filter((f) => f.dir && f.actual === 'same');
  const L = tx();
  const changed = Object.keys(total).filter((id) => !(id in changes) && trendOf(id) !== 'same')
    .sort((a, b) => Math.abs(total[b]) - Math.abs(total[a]));
  const missed = changed.filter((id) => !found.some((f) => f.id === id));
  const out = [];
  if (!found.length) {
    out.push(L.noFactors);
  } else {
    if (right.length) out.push(L.right(right.map((f) => `${f.dir === 'up' ? '▲' : '▼'} ${q(f.label)}`).join(', ')));
    for (const f of wrong.slice(0, 2)) out.push(L.wrong(f.label, L.word[f.actual], L.thought[f.dir], chain(f.id)));
    for (const f of still.slice(0, 1)) out.push(L.still(f.label));
    const noDir = found.filter((f) => !f.dir);
    if (noDir.length) out.push(L.noDir(noDir.map((f) => q(f.label)).join(', ')));
  }
  if (missed.length) out.push(L.missed(missed.slice(0, 3).map((id) => `${trendOf(id) === 'up' ? '▲' : '▼'} ${q(label(id))}`).join(', ')));
  const ask = missed[0] || wrong[0]?.id;
  out.push(ask ? L.askWhy(label(ask)) : L.askLink);
  return out.join('\n\n');
}
